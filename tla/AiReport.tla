---------------------------- MODULE AiReport ----------------------------
\* AI 報告：扣點 → 背景產生 → 完成／失敗退點 的狀態機（單一 Idempotency-Key）
\*
\* 來源檔案與函式：
\*   server/services/aiReport.service.ts
\*     AiReportService.create（交易內 planDeduction + 建 GENERATING 文件）
\*     AiReportService.generate / complete / fail（背景 worker；fail 交易內 planRefund）
\*     AiReportService.list / get / reapStale（isStale → fail(STALE)：讀取時與每日 cron 回收遺失的 worker）
\*     AiReportService.delete（GENERATING 不可刪）
\*   server/services/point.service.ts
\*     PointService.planDeduction（扣點交易 ai_report_{id} 已存在 → alreadyDone，不扣）
\*     PointService.planRefund（退點交易 refund_ai_report_{id} 已存在 → alreadyDone，不退）
\*   server/services/dataExpiry.service.ts
\*     DataExpiryService.run（先 reapStale，再刪到期 aiReports；GENERATING 不刪；點數交易不刪）
\*
\* 抽象：
\*   - Firestore transaction 視為原子步驟（樂觀並行重試後等同序列化）
\*   - 點數交易文件以 deductTx / refundTx 表示（以 id 為 key，永不刪除）
\*   - running 為仍在執行的背景 worker 數；Crash 表示 waitUntil 被砍、程序終止
\*   - Reap 不限制時間：stale 判斷只靠 createdAt，worker 可能仍在跑（非 Vercel 環境）

EXTENDS Naturals

CONSTANTS InitBalance, Cost, MaxCreates

VARIABLES
    doc,          \* users/{uid}/aiReports/{id} 的狀態
    deductTx,     \* points transaction ai_report_{id} 是否存在
    refundTx,     \* points transaction refund_ai_report_{id} 是否存在
    balance,      \* 可用點數
    running,      \* 執行中的背景 worker 數
    creates,      \* create 成功建立文件的次數（界限用）
    generations,  \* 開始產生的報告次數（每次建立 GENERATING 文件 +1）
    charges,      \* 實際扣點次數
    refunds,      \* 實際退點次數
    lostCharge    \* 曾在 GENERATING 時被到期刪除（扣了點但再也不會退）

vars == <<doc, deductTx, refundTx, balance, running, creates, generations, charges, refunds, lostCharge>>

States == {"NONE", "GENERATING", "COMPLETED", "FAILED"}

TypeOK ==
    /\ doc \in States
    /\ deductTx \in BOOLEAN
    /\ refundTx \in BOOLEAN
    /\ balance \in Nat
    /\ running \in 0..MaxCreates
    /\ creates \in 0..MaxCreates
    /\ generations \in Nat
    /\ charges \in Nat
    /\ refunds \in Nat
    /\ lostCharge \in BOOLEAN

Init ==
    /\ doc = "NONE"
    /\ deductTx = FALSE
    /\ refundTx = FALSE
    /\ balance = InitBalance
    /\ running = 0
    /\ creates = 0
    /\ generations = 0
    /\ charges = 0
    /\ refunds = 0
    /\ lostCharge = FALSE

\* create：交易內 tx.get(ref) 不存在 → planDeduction → tx.set(GENERATING) → 啟動背景 worker
\* 扣點交易已存在（報告被刪或到期後重用同一個 key）→ 拋 IDEMPOTENCY_KEY_REUSED，無狀態變化
Create ==
    /\ creates < MaxCreates
    /\ doc = "NONE"
    /\ ~deductTx
    /\ balance >= Cost                     \* 不足則拋 InsufficientPointsError，無狀態變化
    /\ balance' = balance - Cost
    /\ deductTx' = TRUE
    /\ charges' = charges + 1
    /\ doc' = "GENERATING"
    /\ running' = running + 1
    /\ creates' = creates + 1
    /\ generations' = generations + 1
    /\ UNCHANGED <<refundTx, refunds, lostCharge>>

\* fail 的交易：只在 GENERATING 時轉 FAILED，並依 planRefund 退點（至多一次）
FailTx ==
    IF doc = "GENERATING"
    THEN /\ doc' = "FAILED"
         /\ IF deductTx /\ ~refundTx
            THEN /\ refundTx' = TRUE
                 /\ balance' = balance + Cost
                 /\ refunds' = refunds + 1
            ELSE UNCHANGED <<refundTx, balance, refunds>>
    ELSE UNCHANGED <<doc, refundTx, balance, refunds>>

\* generate → complete：只在 GENERATING 時轉 COMPLETED
WorkerComplete ==
    /\ running > 0
    /\ running' = running - 1
    /\ doc' = IF doc = "GENERATING" THEN "COMPLETED" ELSE doc
    /\ UNCHANGED <<deductTx, refundTx, balance, creates, generations, charges, refunds, lostCharge>>

\* generate → fail（逾時、AI 錯誤、品質檢查不過）
WorkerFail ==
    /\ running > 0
    /\ running' = running - 1
    /\ FailTx
    /\ UNCHANGED <<deductTx, creates, generations, charges, lostCharge>>

\* 背景 worker 遺失（maxDuration 到、程序終止），沒有寫任何結果
WorkerCrash ==
    /\ running > 0
    /\ running' = running - 1
    /\ UNCHANGED <<doc, deductTx, refundTx, balance, creates, generations, charges, refunds, lostCharge>>

\* list / get 讀到、或每日 cron（reapStale）找到 stale 的 GENERATING → fail(STALE)
Reap ==
    /\ doc = "GENERATING"
    /\ FailTx
    /\ UNCHANGED <<deductTx, running, creates, generations, charges, lostCharge>>

\* delete：GENERATING 拒絕，其餘刪除文件（點數交易保留）
Delete ==
    /\ doc \in {"COMPLETED", "FAILED"}
    /\ doc' = "NONE"
    /\ UNCHANGED <<deductTx, refundTx, balance, running, creates, generations, charges, refunds, lostCharge>>

\* data-expiry cron：expiresAt 到期即刪，但 GENERATING 留給 reapStale 先退點
Expire ==
    /\ doc \in {"COMPLETED", "FAILED"}
    /\ doc' = "NONE"
    /\ lostCharge' = (lostCharge \/ (doc = "GENERATING" /\ deductTx /\ ~refundTx))
    /\ UNCHANGED <<deductTx, refundTx, balance, running, creates, generations, charges, refunds>>

Next ==
    \/ Create
    \/ WorkerComplete
    \/ WorkerFail
    \/ WorkerCrash
    \/ Reap
    \/ Delete
    \/ Expire

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
\* 應成立的性質（AiReport.cfg）

\* 每次扣點至多退一次
RefundAtMostOnce == refunds <= charges

\* 點數守恆：餘額 = 初始 − 扣點 + 退點
BalanceConserved == balance + Cost * charges = InitBalance + Cost * refunds

\* 失敗的報告，扣過的點一定退了
FailedIsRefunded == (doc = "FAILED" /\ deductTx) => refundTx

\* 終態不再互轉：COMPLETED 不會變 FAILED，反之亦然（只能被刪除）
TerminalStable ==
    [][(doc \in {"COMPLETED", "FAILED"}) => (doc' \in {doc, "NONE"})]_vars

\* 每份開始產生的報告都扣過點（刪除後重用同一個 key 不會免費產生）
EveryGenerationCharged == generations = charges

\* 扣了點的報告不會在 GENERATING 時被到期刪除而不退點
NoChargeLostOnExpiry == ~lostCharge

=============================================================================

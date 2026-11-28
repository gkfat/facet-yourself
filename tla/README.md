# TLA+ 模型

檢測：`~/.claude/scripts/tla-check.sh .`（`X.cfg` 必須通過；`X_Bugs.cfg` 每條 invariant 必須仍被違反）

| 模型 | 狀態機 | 來源檔與函式 |
| --- | --- | --- |
| `AiReport.tla` | AI 報告 `GENERATING → COMPLETED / FAILED`、扣點與退點、stale 回收、刪除與到期 | `server/services/aiReport.service.ts`（`create`、`generate`、`complete`、`fail`、`list`、`get`、`delete`）、`server/services/point.service.ts`（`planDeduction`、`planRefund`）、`server/services/aiReport.service.ts`（`reapStale`）、`server/services/dataExpiry.service.ts`（`run`、`deleteExpired`） |

## 已修正的 bug（性質已移到 `AiReport.cfg`）

| 性質 | 原情境 | 修法 |
| --- | --- | --- |
| `AiReport.EveryGenerationCharged` | 刪除報告後以同一個 Idempotency-Key 再建立，扣點交易已存在 → 不扣點就產生 | `create` 遇到扣點交易已存在而報告不在 → 409 `IDEMPOTENCY_KEY_REUSED` |
| `AiReport.NoChargeLostOnExpiry` | worker 遺失且會員不再開報告，到期刪除 GENERATING 文件，扣的點不退 | 每日 data-expiry 先 `reapStale` 退點；到期刪除時保留 GENERATING |

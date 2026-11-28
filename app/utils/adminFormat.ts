import type { ADMIN_AI_REPORT_UNKNOWN_FAILURE } from '../../shared/schemas/api/adminDashboard.schema';
import type {
    AiReportDoc, AiReportEvent, AiReportFailureReason, AiReportFailureType,
} from '../../shared/schemas/firestore/aiReport.schema';

/** A time shown in the back office: Taipei time, minutes precision. */
export function formatAdminTime(epochMs: number | null): string {
    if (epochMs === null) return '—';

    return new Date(epochMs).toLocaleString('zh-TW', {
        timeZone: 'Asia/Taipei',
        hour12: false,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
    });
}

/** The reason an admin API call failed, as the server gave it when it did. */
export function adminErrorMessage(error: unknown): string {
    if (typeof error === 'object' && error !== null) {
        const data = (error as { data?: { message?: string } }).data;

        if (data?.message) return data.message;
    }

    return error instanceof Error ? error.message : '載入失敗，請稍後再試';
}

/** `2026-11-09` as `11/09`. */
export function shortDate(dateKey: string): string {
    return dateKey.slice(5).replace('-', '/');
}

export const AI_REPORT_STATUS_LABELS: Record<AiReportDoc['status'], string> = {
    COMPLETED: '成功',
    FAILED: '失敗',
    GENERATING: '進行中',
};

export const AI_REPORT_STATUS_COLORS: Record<AiReportDoc['status'], string> = {
    COMPLETED: 'success',
    FAILED: 'error',
    GENERATING: 'warning',
};

const AI_REPORT_FAILURE_LABELS: Record<string, string> = {
    TIMEOUT: '逾時',
    AI_ERROR: 'AI 服務錯誤',
    INVALID_OUTPUT: '未通過品質檢查',
    REFUSED: 'AI 拒絕回答',
    TRUNCATED: '回應過長被截斷',
    UNPARSEABLE: '回應格式無法解析',
    STALE: '背景作業中斷',
    UNKNOWN: '未記錄原因',
} satisfies Record<AiReportFailureReason | typeof ADMIN_AI_REPORT_UNKNOWN_FAILURE, string>;

/** Why an AI report failed, in Chinese; a code not known here (added later) still shows, as itself. */
export function aiReportFailureLabel(reason: string | null): string {
    return AI_REPORT_FAILURE_LABELS[reason ?? 'UNKNOWN'] ?? reason ?? '未記錄原因';
}

/** The steps of the trace of an AI report. */
export const AI_REPORT_EVENT_LABELS: Record<AiReportEvent['action'], string> = {
    CREATED: '建立並扣點',
    LLM_SUCCEEDED: 'AI 回應',
    LLM_FAILED: 'AI 呼叫失敗',
    QUALITY_WARNED: '品質警告',
    QUALITY_REJECTED: '品質檢查未通過',
    COMPLETED: '完成',
    FAILED: '失敗並退點',
};

export const AI_REPORT_EVENT_COLORS: Record<AiReportEvent['action'], string> = {
    CREATED: 'grey',
    LLM_SUCCEEDED: 'info',
    LLM_FAILED: 'error',
    QUALITY_WARNED: 'warning',
    QUALITY_REJECTED: 'error',
    COMPLETED: 'success',
    FAILED: 'error',
};

/** Keyed by any string, since it labels a stored value; the satisfies keeps every type labelled. */
export const AI_REPORT_FAILURE_TYPE_LABELS: Record<string, string> = {
    INFRASTRUCTURE: '服務／連線問題',
    OUTPUT: 'AI 回應內容問題',
} satisfies Record<AiReportFailureType, string>;

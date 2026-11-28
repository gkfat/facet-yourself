<template>
    <div>
        <h1 class="admin-title">
            多維度報告紀錄（近 {{ DAYS }} 天）
        </h1>

        <v-chip-group
            v-model="status"
            mandatory
            selected-class="text-primary"
            class="mb-2"
        >
            <v-chip
                v-for="option in STATUS_OPTIONS"
                :key="option.value"
                :value="option.value"
                variant="outlined"
                size="small"
                filter
            >
                {{ option.label }}
            </v-chip>
        </v-chip-group>

        <v-progress-linear
            v-if="loading"
            indeterminate
        />
        <template v-else-if="list">
            <v-card
                variant="outlined"
                class="mb-4"
            >
                <v-card-text>
                    <div class="summary">
                        <span>成功 <strong>{{ list.totals.completed }}</strong></span>
                        <span>失敗 <strong>{{ list.totals.failed }}</strong></span>
                        <span>進行中 <strong>{{ list.totals.generating }}</strong></span>
                    </div>
                    <div
                        v-if="list.failureReasons.length > 0"
                        class="chips mt-3"
                    >
                        <v-chip
                            v-for="entry in list.failureReasons"
                            :key="entry.reason"
                            color="error"
                            variant="tonal"
                            size="small"
                        >
                            {{ aiReportFailureLabel(entry.reason) }}：{{ entry.count }} 份
                        </v-chip>
                    </div>
                </v-card-text>
            </v-card>

            <p
                v-if="list.items.length === 0"
                class="text-medium-emphasis"
            >
                期間內沒有符合的報告
            </p>
            <v-card
                v-else
                variant="outlined"
            >
                <v-table density="comfortable">
                    <thead>
                        <tr>
                            <th class="text-no-wrap">
                                時間
                            </th>
                            <th class="text-no-wrap">
                                使用者
                            </th>
                            <th class="text-no-wrap">
                                維度
                            </th>
                            <th>提問</th>
                            <th class="text-no-wrap">
                                結果
                            </th>
                            <th />
                        </tr>
                    </thead>
                    <tbody>
                        <template
                            v-for="item in list.items"
                            :key="keyOf(item)"
                        >
                            <tr>
                                <td class="text-no-wrap">
                                    {{ formatAdminTime(item.createdAt) }}
                                </td>
                                <td class="text-no-wrap">
                                    <a
                                        href="#"
                                        class="member"
                                        @click.prevent="openMember(item.uid)"
                                    >
                                        {{ item.email ?? item.uid }}
                                    </a>
                                </td>
                                <td class="systems">
                                    {{ item.systems.join('、') }}
                                </td>
                                <td class="question">
                                    {{ item.question ?? '—' }}
                                </td>
                                <td class="text-no-wrap">
                                    <v-chip
                                        :color="AI_REPORT_STATUS_COLORS[item.status]"
                                        size="small"
                                        variant="tonal"
                                    >
                                        {{ AI_REPORT_STATUS_LABELS[item.status] }}
                                    </v-chip>
                                    <div
                                        v-if="item.failureReason"
                                        class="reason"
                                    >
                                        {{ aiReportFailureLabel(item.failureReason) }}
                                    </div>
                                </td>
                                <td class="text-no-wrap">
                                    <v-btn
                                        variant="text"
                                        size="small"
                                        :append-icon="expanded === keyOf(item) ? 'mdi-chevron-up' : 'mdi-chevron-down'"
                                        :aria-expanded="expanded === keyOf(item)"
                                        @click="toggle(item)"
                                    >
                                        AI log
                                    </v-btn>
                                </td>
                            </tr>
                            <tr
                                v-if="expanded === keyOf(item)"
                                class="trace-row"
                            >
                                <td colspan="6">
                                    <v-progress-linear
                                        v-if="detailLoading"
                                        indeterminate
                                    />
                                    <AdminErrorLine
                                        v-else-if="detailError"
                                        :message="detailError"
                                    />
                                    <AdminAiReportTrace
                                        v-else-if="detail"
                                        :detail="detail"
                                    />
                                </td>
                            </tr>
                        </template>
                    </tbody>
                </v-table>
            </v-card>

            <p class="note">
                含個人資料，僅供管理用途；每次查看都會留下紀錄。報告只保存 3 個月。
                <template v-if="list.matched > list.items.length">
                    符合的 {{ list.matched.toLocaleString('zh-TW') }} 份中只列出最新 {{ list.items.length }} 份。
                </template>
                <template v-if="list.truncated">
                    期間內的報告超過 {{ list.scanned.toLocaleString('zh-TW') }} 筆，只統計最新的這些，較早日期不完整。
                </template>
            </p>
        </template>
        <AdminErrorLine :message="error" />

        <AdminUserDetailDialog
            v-model="memberOpen"
            :user="member"
        />
    </div>
</template>

<script lang="ts" setup>
import type {
    AdminAiReportLogDetail, AdminAiReportLogItem, AdminAiReportLogList,
} from '../../../shared/schemas/api/adminAiReportLogs.schema';
import type { AiReportDoc } from '../../../shared/schemas/firestore/aiReport.schema';
import {
    AI_REPORT_STATUS_COLORS, AI_REPORT_STATUS_LABELS, adminErrorMessage, aiReportFailureLabel, formatAdminTime,
} from '../../utils/adminFormat';

definePageMeta({
    layout: 'admin',
    middleware: 'admin',
});

useHead({ title: '多維度報告紀錄' });

const DAYS = 30;

type StatusFilter = AiReportDoc['status'] | 'ALL';

const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
    {
        value: 'ALL', label: '全部',
    },
    {
        value: 'FAILED', label: '失敗',
    },
    {
        value: 'COMPLETED', label: '成功',
    },
    {
        value: 'GENERATING', label: '進行中',
    },
];

const api = useApi();

const status = ref<StatusFilter>('ALL');
const list = ref<AdminAiReportLogList | null>(null);
const loading = ref(false);
const error = ref<string | null>(null);

const expanded = ref<string | null>(null);
const detail = ref<AdminAiReportLogDetail | null>(null);
const detailLoading = ref(false);
const detailError = ref<string | null>(null);

const memberOpen = ref(false);
const member = ref<{ uid: string } | null>(null);

const keyOf = (item: Pick<AdminAiReportLogItem, 'uid' | 'id'>) => `${item.uid}/${item.id}`;

async function load() {
    loading.value = true;
    error.value = null;
    expanded.value = null;

    try {
        list.value = await api.get<AdminAiReportLogList>('/api/admin/ai-report-logs', { query: {
            days: DAYS, ...(status.value === 'ALL' ? {} : { status: status.value }),
        } });
    } catch (caught) {
        console.error('[ai-report-logs] load failed:', caught);
        error.value = adminErrorMessage(caught);
    } finally {
        loading.value = false;
    }
}

/** Open one report's trace, read fresh each time (a report still being made may have moved on). */
async function toggle(item: AdminAiReportLogItem) {
    const key = keyOf(item);

    if (expanded.value === key) {
        expanded.value = null;

        return;
    }

    expanded.value = key;
    detail.value = null;
    detailError.value = null;
    detailLoading.value = true;

    try {
        const read = await api.get<AdminAiReportLogDetail>(`/api/admin/ai-report-logs/${encodeURIComponent(item.uid)}/${encodeURIComponent(item.id)}`);

        // Another row may have been opened meanwhile
        if (expanded.value === key) detail.value = read;
    } catch (caught) {
        console.error('[ai-report-logs] trace failed:', caught);
        if (expanded.value === key) detailError.value = adminErrorMessage(caught);
    } finally {
        if (expanded.value === key) detailLoading.value = false;
    }
}

function openMember(uid: string) {
    member.value = { uid };
    memberOpen.value = true;
}

watch(status, () => {
    void load();
});

onMounted(() => {
    void load();
});
</script>

<style scoped>
.admin-title {
    font-size: 1.5rem;
    font-weight: 600;
    margin-bottom: 16px;
}

.summary {
    display: flex;
    flex-wrap: wrap;
    gap: 24px;
    font-size: 0.9375rem;
}

.chips {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
}

.member {
    color: rgb(var(--v-theme-primary));
}

.systems {
    min-width: 8rem;
}

.question {
    min-width: 12rem;
    overflow-wrap: anywhere;
}

.reason {
    margin-top: 2px;
    font-size: 0.75rem;
    color: rgb(var(--v-theme-error));
}

.trace-row td {
    padding-top: 8px;
    padding-bottom: 16px;
    background: rgba(var(--v-theme-on-surface), 0.02);
}

.note {
    margin-top: 12px;
    font-size: 0.8125rem;
    line-height: 1.6;
    color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
}
</style>

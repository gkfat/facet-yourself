<template>
    <div class="trace">
        <dl class="facts">
            <div>
                <dt>報告 ID</dt>
                <dd class="mono">
                    {{ detail.id }}
                </dd>
            </div>
            <div>
                <dt>UID</dt>
                <dd class="mono">
                    {{ detail.uid }}
                </dd>
            </div>
            <div>
                <dt>輸入</dt>
                <dd>{{ detail.sources.map((source) => `${source.label}：${source.position}`).join('、') }}</dd>
            </div>
            <div>
                <dt>點數</dt>
                <dd>{{ detail.cost }} 點</dd>
            </div>
            <div>
                <dt>模型</dt>
                <dd>{{ detail.modelName ?? '—' }}<template v-if="detail.promptVersion">（prompt {{ detail.promptVersion }}）</template></dd>
            </div>
        </dl>

        <p
            v-if="detail.events.length === 0"
            class="text-medium-emphasis mb-0"
        >
            這份報告建立於 AI log 開始記錄之前，沒有追蹤紀錄；可用報告 ID 到 server log 查詢。
        </p>
        <ol
            v-else
            class="events"
        >
            <li
                v-for="(event, index) in detail.events"
                :key="index"
                class="event"
            >
                <div class="event__head">
                    <v-chip
                        :color="AI_REPORT_EVENT_COLORS[event.action]"
                        size="x-small"
                        variant="tonal"
                    >
                        {{ AI_REPORT_EVENT_LABELS[event.action] }}
                    </v-chip>
                    <span class="event__time">{{ formatTraceTime(event.at) }}</span>
                    <span class="event__offset">+{{ offset(event.at) }}</span>
                </div>
                <div
                    v-if="event.message"
                    class="event__message"
                >
                    {{ event.message }}
                </div>
                <div
                    v-if="factsOf(event).length > 0"
                    class="event__facts"
                >
                    <span
                        v-for="fact in factsOf(event)"
                        :key="fact.label"
                    >
                        {{ fact.label }}：{{ fact.value }}
                    </span>
                </div>
                <pre
                    v-if="typeof event.data.stack === 'string'"
                    class="stack"
                >{{ event.data.stack }}</pre>
            </li>
        </ol>
    </div>
</template>

<script lang="ts" setup>
import type { AdminAiReportLogDetail } from '../../../shared/schemas/api/adminAiReportLogs.schema';
import type { AiReportEvent } from '../../../shared/schemas/firestore/aiReport.schema';
import {
    AI_REPORT_EVENT_COLORS, AI_REPORT_EVENT_LABELS, AI_REPORT_FAILURE_TYPE_LABELS, aiReportFailureLabel,
} from '../../utils/adminFormat';

const props = defineProps<{ detail: AdminAiReportLogDetail }>();

type Fact = {
    label: string;
    value: string;
};

/** How each known fact of an event reads; the stack is shown on its own, anything else as stored. */
const FACT_LABELS: Record<string, string> = {
    failureType: '類型',
    reason: '原因',
    model: '模型',
    inputTokens: 'Input tokens',
    outputTokens: 'Output tokens',
    latencyMs: '耗時',
    estimatedCost: '估計成本',
    refundedPoints: '退回點數',
    cost: '扣點',
    systems: '維度',
    hasQuestion: '有提問',
    promptVersion: 'Prompt 版本',
};

/** Shown in the message line already */
const HIDDEN = new Set(['stack', 'codes']);

function formatValue(key: string, value: AiReportEvent['data'][string]): string {
    if (value === null) return '—';
    if (key === 'failureType' && typeof value === 'string') return AI_REPORT_FAILURE_TYPE_LABELS[value] ?? value;
    if (key === 'reason' && typeof value === 'string') return aiReportFailureLabel(value);
    if (key === 'latencyMs' && typeof value === 'number') return `${(value / 1000).toFixed(1)} 秒`;
    if (key === 'estimatedCost' && typeof value === 'number') return `US$${value.toFixed(4)}`;
    if (typeof value === 'number') return value.toLocaleString('zh-TW');
    if (typeof value === 'boolean') return value ? '是' : '否';
    if (Array.isArray(value)) return value.join('、');

    return value;
}

function factsOf(event: AiReportEvent): Fact[] {
    return Object.entries(event.data)
        .filter(([key]) => !HIDDEN.has(key))
        .map(([key, value]) => ({
            label: FACT_LABELS[key] ?? key, value: formatValue(key, value),
        }));
}

/** Seconds matter in a trace, so this is finer than the rest of the back office. */
function formatTraceTime(epochMs: number): string {
    return new Date(epochMs).toLocaleString('zh-TW', {
        timeZone: 'Asia/Taipei',
        hour12: false,
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
    });
}

/** Time since the report was created. */
function offset(epochMs: number): string {
    const start = props.detail.events[0]?.at ?? props.detail.createdAt;

    return `${((epochMs - start) / 1000).toFixed(1)}s`;
}
</script>

<style scoped>
.facts {
    display: grid;
    gap: 4px;
    margin: 0 0 12px;
    font-size: 0.8125rem;
}

.facts > div {
    display: flex;
    gap: 12px;
}

.facts dt {
    flex: none;
    width: 4.5em;
    color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
}

.facts dd {
    margin: 0;
    overflow-wrap: anywhere;
}

.events {
    margin: 0;
    padding: 0;
    list-style: none;
    border-left: 2px solid rgba(var(--v-theme-on-surface), 0.12);
}

.event {
    padding: 6px 0 10px 14px;
    font-size: 0.8125rem;
}

.event__head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
}

.event__time,
.event__offset {
    color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
}

.event__offset {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.75rem;
}

.event__message {
    margin-top: 4px;
    overflow-wrap: anywhere;
}

.event__facts {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 16px;
    margin-top: 4px;
    color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
}

.mono,
.stack {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}

.stack {
    margin: 6px 0 0;
    padding: 10px;
    max-height: 280px;
    overflow: auto;
    font-size: 0.75rem;
    line-height: 1.5;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    border-radius: 4px;
    background: rgba(var(--v-theme-on-surface), 0.05);
}
</style>

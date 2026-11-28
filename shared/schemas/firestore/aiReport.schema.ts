import { z } from 'zod';
import {
    snapshotBlockSchema, snapshotSystemSchema,
} from './reportSnapshot.schema';
import { epochMsSchema } from '../common';

export const AI_REPORT_STATUSES = [
    'GENERATING',
    'COMPLETED',
    'FAILED',
] as const;

/** Why an AI report failed: stored on the report, safe to show, never model output. */
/** The most characters of one text in a trace event (an error stack is cut there). */
export const AI_REPORT_EVENT_TEXT_MAX = 4000;

export const AI_REPORT_FAILURE_REASONS = [
    'TIMEOUT',
    'AI_ERROR',
    'INVALID_OUTPUT',
    'REFUSED',
    'TRUNCATED',
    'UNPARSEABLE',
    'STALE',
] as const;

/**
 * What happened to a report, in order, for the back office (after the audit log of orderflow-agent):
 * CREATED (charged) → LLM_SUCCEEDED | LLM_FAILED → QUALITY_WARNED? → QUALITY_REJECTED? → COMPLETED | FAILED (refunded).
 */
export const AI_REPORT_EVENT_ACTIONS = [
    'CREATED',
    'LLM_SUCCEEDED',
    'LLM_FAILED',
    'QUALITY_WARNED',
    'QUALITY_REJECTED',
    'COMPLETED',
    'FAILED',
] as const;

/** Whether the model service could not be used, or it answered with something unusable. */
export const AI_REPORT_FAILURE_TYPES = ['INFRASTRUCTURE', 'OUTPUT'] as const;

const eventValueSchema = z.union([
    z.string().max(AI_REPORT_EVENT_TEXT_MAX),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(z.string()),
]);

export const aiReportEventSchema = z.object({
    at: epochMsSchema,
    action: z.enum(AI_REPORT_EVENT_ACTIONS),
    /** A readable line: the error as the service gave it, the codes that were found... null when the action says it all */
    message: z.string().max(AI_REPORT_EVENT_TEXT_MAX).nullable(),
    /** The facts of the event: model, tokens, latency, failure type, stack... Never model output or the member's identity. */
    data: z.record(z.string(), eventValueSchema),
});

/** One of the single-dimension reports an AI report was made from: where to find it, and where the member stood in it then. */
export const aiReportSourceSchema = z.object({
    system: snapshotSystemSchema,
    snapshotId: z.string().min(1),
    position: z.string().min(1),
});

/**
 * users/{uid}/aiReports/{id}: the one kind of AI report, made from one or more of the member's single-dimension reports
 * and, when they wrote one, a question. The id is the client's Idempotency-Key. It carries its own progress (the points
 * are given back on a failure) and holds what the list needs on its own, so it stays readable when a source report is gone.
 */
export const aiReportDocSchema = z.object({
    sources: z.array(aiReportSourceSchema).min(1),
    /** What the member asked, or null when they only asked for the report */
    question: z.string().min(1).nullable(),
    status: z.enum(AI_REPORT_STATUSES),
    /** Why it failed (the points were given back); null otherwise */
    failureReason: z.string().nullable(),
    /** The trace of what happened, oldest first, for the back office only: never sent to the member. Empty on older reports. */
    events: z.array(aiReportEventSchema).default([]),
    /** Empty until the report is made */
    blocks: z.array(snapshotBlockSchema),
    /** The points it cost */
    cost: z.number().int().positive(),
    modelName: z.string().min(1).nullable(),
    promptVersion: z.string().min(1).nullable(),
    createdAt: epochMsSchema,
    /** createdAt + 3 months; removed by the daily expiry job (no TTL) */
    expiresAt: epochMsSchema,
});

export type AiReportSource = z.infer<typeof aiReportSourceSchema>;
export type AiReportDoc = z.infer<typeof aiReportDocSchema>;
export type AiReportFailureReason = typeof AI_REPORT_FAILURE_REASONS[number];
export type AiReportEvent = z.infer<typeof aiReportEventSchema>;
export type AiReportFailureType = typeof AI_REPORT_FAILURE_TYPES[number];

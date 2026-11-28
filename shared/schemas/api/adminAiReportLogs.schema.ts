import { z } from 'zod';
import { epochMsSchema } from '../common';
import {
    AI_REPORT_STATUSES, aiReportEventSchema, aiReportSourceSchema,
} from '../firestore/aiReport.schema';
import {
    ADMIN_DASHBOARD_DEFAULT_DAYS, ADMIN_DASHBOARD_MAX_DAYS,
} from './adminDashboard.schema';
import { adminUserIdSchema } from './adminUsers.schema';

/** The most reports the log lists at once, newest first. */
export const ADMIN_AI_REPORT_LOG_LIMIT = 200;

export const adminAiReportLogQuerySchema = z.object({
    days: z.coerce.number().int().min(1).max(ADMIN_DASHBOARD_MAX_DAYS).default(ADMIN_DASHBOARD_DEFAULT_DAYS),
    /** Only reports that ended this way; all of them when missing */
    status: z.enum(AI_REPORT_STATUSES).optional(),
});

/** The path of one report: users/{uid}/aiReports/{id}, both taken from the URL. */
export const adminAiReportLogParamsSchema = z.object({
    uid: adminUserIdSchema,
    id: z.string().min(1).max(128),
});

const memberSchema = z.object({
    uid: z.string().min(1),
    /** null when the member document is gone or unreadable */
    email: z.string().nullable(),
});

/** One report in the log: who made it, what went in and how it ended. */
export const adminAiReportLogItemSchema = memberSchema.extend({
    id: z.string().min(1),
    createdAt: epochMsSchema,
    status: z.enum(AI_REPORT_STATUSES),
    /** A stored code (see AI_REPORT_FAILURE_REASONS) for a failed report, UNKNOWN when it kept none; null otherwise */
    failureReason: z.string().nullable(),
    cost: z.number().int().positive(),
    /** The Chinese names of the dimensions. */
    systems: z.array(z.string().min(1)).min(1),
    question: z.string().min(1).nullable(),
});

export const adminAiReportLogListSchema = z.object({
    totals: z.object({
        completed: z.number().int().nonnegative(),
        failed: z.number().int().nonnegative(),
        generating: z.number().int().nonnegative(),
    }),
    /** Failed reports by why they failed, most first. */
    failureReasons: z.array(z.object({
        reason: z.string().min(1),
        count: z.number().int().positive(),
    })),
    /** Newest first, only those of the asked status, at most ADMIN_AI_REPORT_LOG_LIMIT. */
    items: z.array(adminAiReportLogItemSchema),
    /** How many reports matched, of which `items` are the newest. */
    matched: z.number().int().nonnegative(),
    /** How many reports were read to make these figures. */
    scanned: z.number().int().nonnegative(),
    /** True when there were more reports than the scan limit, so the oldest days are incomplete. */
    truncated: z.boolean(),
});

/** One report in full for the back office: its inputs, the model that made it and its trace. Never the report text. */
export const adminAiReportLogDetailSchema = adminAiReportLogItemSchema.extend({
    sources: z.array(aiReportSourceSchema.pick({
        system: true, position: true,
    }).extend({ label: z.string().min(1) })).min(1),
    modelName: z.string().nullable(),
    promptVersion: z.string().nullable(),
    expiresAt: epochMsSchema,
    /** Oldest first; empty for reports made before the trace was kept. */
    events: z.array(aiReportEventSchema),
});

export type AdminAiReportLogQuery = z.infer<typeof adminAiReportLogQuerySchema>;
export type AdminAiReportLogItem = z.infer<typeof adminAiReportLogItemSchema>;
export type AdminAiReportLogList = z.infer<typeof adminAiReportLogListSchema>;
export type AdminAiReportLogDetail = z.infer<typeof adminAiReportLogDetailSchema>;

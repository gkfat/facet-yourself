import { z } from 'zod';

export const dataExpiryResultSchema = z.object({
    deletedAttempts: z.number().int().nonnegative(),
    deletedHumanDesigns: z.number().int().nonnegative(),
    deletedTarotDraws: z.number().int().nonnegative(),
    deletedKinUnlocks: z.number().int().nonnegative(),
    deletedRuneDraws: z.number().int().nonnegative(),
    deletedHexagramDraws: z.number().int().nonnegative(),
    deletedReportSnapshots: z.number().int().nonnegative(),
    deletedAssessmentAttempts: z.number().int().nonnegative(),
    deletedAiReports: z.number().int().nonnegative(),
    /** AI reports whose worker vanished, failed and refunded */
    reapedAiReports: z.number().int().nonnegative(),
    clearedMbti: z.number().int().nonnegative(),
    /** Steps that hit an error; they are retried by the next run (counts only, never content). */
    failed: z.array(z.string()),
});

export type DataExpiryResult = z.infer<typeof dataExpiryResultSchema>;

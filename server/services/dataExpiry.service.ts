import { BaseService } from './base.service';
import { AiReportService } from './aiReport.service';
import { ExpiryRepository } from '../repositories/expiry.repository';
import type { DataExpiryResult } from '../../shared/schemas/api/cron.schema';
import { errorMessage } from '../../shared/types/errors';

const BATCH_SIZE = 400;
/** Bound one run so it cannot outlive the function; leftovers go in the next run. */
const MAX_BATCHES_PER_STEP = 25;

type DataExpiryServiceOptions = {
    repository?: ExpiryRepository;
    aiReports?: Pick<AiReportService, 'reapStale'>;
    clock?: () => number;
};

/** An AI report still being made holds a charge: it is failed and refunded first (by the stale step), never deleted as it is. */
const STILL_CHARGED_AI_REPORT = 'GENERATING';

/** Collection groups whose documents carry an `expiresAt` and are deleted when it passes. */
const EXPIRING_GROUPS = [
    {
        group: 'testAttempts', key: 'deletedAttempts',
    },
    {
        group: 'humanDesign', key: 'deletedHumanDesigns',
    },
    {
        group: 'tarotDraws', key: 'deletedTarotDraws',
    },
    {
        group: 'kinUnlocks', key: 'deletedKinUnlocks',
    },
    {
        group: 'runeDraws', key: 'deletedRuneDraws',
    },
    {
        group: 'hexagramDraws', key: 'deletedHexagramDraws',
    },
    {
        group: 'reportSnapshots', key: 'deletedReportSnapshots',
    },
    {
        group: 'assessmentAttempts', key: 'deletedAssessmentAttempts',
    },
    {
        group: 'aiReports', key: 'deletedAiReports',
    },
] as const;

export class DataExpiryService extends BaseService {
    protected serviceName = 'data-expiry';

    private readonly repository: ExpiryRepository;
    private readonly aiReports: Pick<AiReportService, 'reapStale'>;
    private readonly clock: () => number;

    constructor(options: DataExpiryServiceOptions = {}) {
        super();
        this.repository = options.repository ?? new ExpiryRepository();
        this.clock = options.clock ?? Date.now;
        this.aiReports = options.aiReports ?? new AiReportService({ clock: this.clock });
    }

    /**
     * Delete what has passed its retention (RULE-014, RULE-030) and clear expired MBTI values.
     * Each step is independent: one failing does not stop the others, and the failure
     * is reported so the next run can retry it. Payment records are never touched. A tarot or rune draw with no `expiresAt` (written while draws were kept for good) is not found by the query, so it is kept.
     */
    async run(): Promise<DataExpiryResult> {
        const now = this.clock();
        const result: DataExpiryResult = {
            deletedAttempts: 0,
            deletedHumanDesigns: 0,
            deletedTarotDraws: 0,
            deletedKinUnlocks: 0,
            deletedRuneDraws: 0,
            deletedHexagramDraws: 0,
            deletedReportSnapshots: 0,
            deletedAssessmentAttempts: 0,
            deletedAiReports: 0,
            reapedAiReports: 0,
            clearedMbti: 0,
            failed: [],
        };

        // Before the deletions: a report whose worker vanished is failed and refunded, never deleted still charged
        await this.step('aiReportsStale', result, async () => {
            result.reapedAiReports = await this.aiReports.reapStale(BATCH_SIZE);
        });

        for (const {
            group, key, 
        } of EXPIRING_GROUPS) {
            await this.step(group, result, async () => {
                result[key] = await this.deleteExpired(group, now, group === 'aiReports' ? STILL_CHARGED_AI_REPORT : null);
            });
        }

        await this.step('mbti', result, async () => {
            result.clearedMbti = await this.clearExpiredMbti(now);
        });

        // Counts only: no ids, answers or report content in the log (NFR-006).
        this.logInfo('data expiry finished', {
            action: 'run',
            data: { ...result },
        });

        return result;
    }

    private async step(name: string, result: DataExpiryResult, work: () => Promise<void>): Promise<void> {
        try {
            await work();
        } catch (error) {
            result.failed.push(name);
            this.logError(`data expiry step failed: ${name}`, {
                action: 'run',
                data: { reason: errorMessage(error) },
            });
        }
    }

    /** Delete the expired documents of a group, keeping those whose `status` is `keepStatus` (left for the next run). */
    private async deleteExpired(group: string, now: number, keepStatus: string | null): Promise<number> {
        let deleted = 0;

        for (let i = 0; i < MAX_BATCHES_PER_STEP; i += 1) {
            const snap = await this.repository.expiredIn(group, now, BATCH_SIZE).get();

            if (snap.empty) break;

            const expired = snap.docs.filter((doc) => keepStatus === null || doc.data().status !== keepStatus);

            // Only kept documents are left: fetching again would find the same ones
            if (expired.length === 0) break;

            const batch = this.repository.batch();

            for (const doc of expired) batch.delete(doc.ref);

            await batch.commit();
            deleted += expired.length;

            if (snap.size < BATCH_SIZE) break;
        }

        return deleted;
    }

    private async clearExpiredMbti(now: number): Promise<number> {
        let cleared = 0;

        for (let i = 0; i < MAX_BATCHES_PER_STEP; i += 1) {
            const snap = await this.repository.usersWithExpiredMbti(now, BATCH_SIZE).get();

            if (snap.empty) break;

            const batch = this.repository.batch();

            for (const doc of snap.docs) {
                batch.update(doc.ref, {
                    mbti: null,
                    mbtiExpiresAt: null,
                    updatedAt: now,
                });
            }

            await batch.commit();
            cleared += snap.size;

            if (snap.size < BATCH_SIZE) break;
        }

        return cleared;
    }
}

import {
    beforeEach, describe, expect, it, vi,
} from 'vitest';
import { FakeFirestore } from '../test-utils/fakeFirestore';
import { DataExpiryService } from './dataExpiry.service';
import { ExpiryRepository } from '../repositories/expiry.repository';
import { REPORT_STALE_AFTER_MS } from '../../shared/constants/ai';

const holder = vi.hoisted(() => ({ db: undefined as unknown }));

vi.mock('../utils/firebaseAdmin', () => ({ getAdminFirestore: () => holder.db }));

const NOW = Date.UTC(2026, 6, 1);
const DAY_MS = 24 * 60 * 60 * 1000;
const PAST = NOW - 1000;
const FUTURE = NOW + 1000;

describe('DataExpiryService', () => {
    let db: FakeFirestore;
    let service: DataExpiryService;

    beforeEach(async () => {
        db = new FakeFirestore();
        holder.db = db;
        service = new DataExpiryService({ clock: () => NOW });

        await db.doc('users/u1').set({
            email: 'a@example.com', mbti: 'INTJ', mbtiExpiresAt: PAST, updatedAt: 0,
        });
        await db.doc('users/u2').set({
            email: 'b@example.com', mbti: 'ENFP', mbtiExpiresAt: FUTURE, updatedAt: 0,
        });

        await db.doc('users/u1/testAttempts/old').set({ expiresAt: PAST });
        await db.doc('users/u1/testAttempts/new').set({ expiresAt: FUTURE });
        await db.doc('users/u2/testAttempts/old').set({ expiresAt: PAST });
        await db.doc('users/u1/humanDesign/main').set({ expiresAt: PAST });
        await db.doc('users/u2/humanDesign/main').set({ expiresAt: FUTURE });
        await db.doc('users/u1/tarotDraws/2026-03-01').set({ expiresAt: PAST });
        await db.doc('users/u1/tarotDraws/2026-06-30').set({ expiresAt: FUTURE });
        await db.doc('users/u2/tarotDraws/2026-03-01').set({ expiresAt: PAST });
        await db.doc('users/u1/kinUnlocks/2026-03-01').set({ expiresAt: PAST });
        await db.doc('users/u1/kinUnlocks/2026-06-30').set({ expiresAt: FUTURE });
        await db.doc('users/u2/kinUnlocks/2026-03-01').set({ expiresAt: PAST });
        await db.doc('users/u1/runeDraws/2026-03-01').set({ expiresAt: PAST });
        await db.doc('users/u1/runeDraws/2026-06-30').set({ expiresAt: FUTURE });
        await db.doc('users/u2/runeDraws/2026-03-01').set({ expiresAt: PAST });
        await db.doc('users/u1/hexagramDraws/2026-03-01_0').set({ expiresAt: PAST });
        await db.doc('users/u1/hexagramDraws/2026-03-01_1').set({ expiresAt: PAST });
        await db.doc('users/u1/hexagramDraws/2026-06-30_0').set({ expiresAt: FUTURE });
        await db.doc('users/u2/hexagramDraws/2026-03-01_0').set({ expiresAt: PAST });
        await db.doc('users/u1/reportSnapshots/old').set({ expiresAt: PAST });
        await db.doc('users/u1/reportSnapshots/new').set({ expiresAt: FUTURE });
        await db.doc('users/u2/reportSnapshots/old').set({ expiresAt: PAST });
        await db.doc('users/u1/aiReports/old').set({ expiresAt: PAST });
        await db.doc('users/u1/aiReports/new').set({ expiresAt: FUTURE });
        await db.doc('users/u1/assessmentAttempts/old').set({ expiresAt: PAST });
        await db.doc('users/u1/assessmentAttempts/new').set({ expiresAt: FUTURE });
        await db.doc('users/u2/assessmentAttempts/old').set({ expiresAt: PAST });

        await db.doc('users/u1/payments/p1').set({ status: 'COMPLETED' });
        await db.doc('users/u1/pointBatches/b1').set({
            remaining: 3, expiresAt: PAST,
        });
    });

    it('deletes expired records and keeps unexpired ones', async () => {
        const result = await service.run();

        expect(result).toEqual({
            deletedAttempts: 2,
            deletedHumanDesigns: 1,
            deletedTarotDraws: 2,
            deletedKinUnlocks: 2,
            deletedRuneDraws: 2,
            deletedHexagramDraws: 3,
            deletedReportSnapshots: 2,
            deletedAssessmentAttempts: 2,
            deletedAiReports: 1,
            reapedAiReports: 0,
            clearedMbti: 1,
            failed: [],
        });

        const paths = db.paths();
        expect(paths).not.toContain('users/u1/testAttempts/old');
        expect(paths).not.toContain('users/u2/testAttempts/old');
        expect(paths).toContain('users/u1/testAttempts/new');
        expect(paths).toContain('users/u2/humanDesign/main');
        expect(paths).not.toContain('users/u1/tarotDraws/2026-03-01');
        expect(paths).not.toContain('users/u2/tarotDraws/2026-03-01');
        expect(paths).toContain('users/u1/tarotDraws/2026-06-30');
        expect(paths).not.toContain('users/u1/runeDraws/2026-03-01');
        expect(paths).not.toContain('users/u2/runeDraws/2026-03-01');
        expect(paths).toContain('users/u1/runeDraws/2026-06-30');
        expect(paths).not.toContain('users/u1/hexagramDraws/2026-03-01_0');
        expect(paths).not.toContain('users/u1/hexagramDraws/2026-03-01_1');
        expect(paths).not.toContain('users/u2/hexagramDraws/2026-03-01_0');
        expect(paths).toContain('users/u1/hexagramDraws/2026-06-30_0');
        expect(paths).not.toContain('users/u1/kinUnlocks/2026-03-01');
        expect(paths).not.toContain('users/u2/kinUnlocks/2026-03-01');
        expect(paths).toContain('users/u1/kinUnlocks/2026-06-30');
        expect(paths).not.toContain('users/u1/reportSnapshots/old');
        expect(paths).not.toContain('users/u2/reportSnapshots/old');
        expect(paths).toContain('users/u1/reportSnapshots/new');
        expect(paths).not.toContain('users/u1/aiReports/old');
        expect(paths).toContain('users/u1/aiReports/new');
        expect(paths).not.toContain('users/u1/assessmentAttempts/old');
        expect(paths).not.toContain('users/u2/assessmentAttempts/old');
        expect(paths).toContain('users/u1/assessmentAttempts/new');
    });

    it('keeps a tarot or rune draw that has no expiresAt, as one written while draws were kept for good', async () => {
        await db.doc('users/u1/tarotDraws/2026-01-01').set({ drawnAt: 0 });
        await db.doc('users/u1/runeDraws/2026-01-01').set({ drawnAt: 0 });

        const result = await service.run();

        expect(result).toMatchObject({
            deletedTarotDraws: 2, deletedRuneDraws: 2, deletedHexagramDraws: 3,
        });
        expect(db.paths()).toEqual(expect.arrayContaining(['users/u1/tarotDraws/2026-01-01', 'users/u1/runeDraws/2026-01-01']));
    });

    it('does not touch the draws that have not expired', async () => {
        await service.run();

        expect(db.paths()).toEqual(expect.arrayContaining(['users/u1/tarotDraws/2026-06-30', 'users/u1/runeDraws/2026-06-30']));
    });

    it('clears an expired mbti but leaves a current one alone', async () => {
        await service.run();

        expect((await db.doc('users/u1').get()).data()).toMatchObject({
            mbti: null, mbtiExpiresAt: null, email: 'a@example.com',
        });
        expect((await db.doc('users/u2').get()).data()?.mbti).toBe('ENFP');
    });

    it('never deletes payments, and does not treat point batches as expiring data', async () => {
        await service.run();

        expect(db.paths()).toContain('users/u1/payments/p1');
        expect(db.paths()).toContain('users/u1/pointBatches/b1');
    });

    it('does nothing the second time', async () => {
        await service.run();
        const second = await service.run();

        expect(second).toMatchObject({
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
        });
    });

    it('fails and refunds an AI report whose worker vanished before deleting it, even when it has expired', async () => {
        const report = (createdAt: number, expiresAt: number) => ({
            sources: [
                {
                    system: 'BLOOD', snapshotId: 's1', position: 'A 型',
                },
            ],
            question: null,
            status: 'GENERATING',
            failureReason: null,
            events: [],
            blocks: [],
            cost: 2,
            modelName: null,
            promptVersion: null,
            createdAt,
            expiresAt,
        });

        await db.doc('users/u3/pointBatches/p1').set({
            source: 'PURCHASE', sourceRef: null, granted: 10, remaining: 6, expiresAt: null, createdAt: 0,
        });

        for (const id of ['lost', 'stuck']) {
            await db.doc(`users/u3/pointTransactions/ai_report_${id}`).set({
                type: 'DEDUCT',
                amount: 2,
                reason: 'SINGLE_AI_ANALYSIS',
                batchAllocations: [
                    {
                        batchId: 'p1', amount: 2,
                    },
                ],
                reference: id,
                createdAt: 0,
            });
        }

        // Lost long ago and expired; lost today; still being made
        await db.doc('users/u3/aiReports/lost').set(report(PAST - 100 * DAY_MS, PAST));
        await db.doc('users/u3/aiReports/stuck').set(report(NOW - REPORT_STALE_AFTER_MS, FUTURE));
        await db.doc('users/u3/aiReports/fresh').set(report(NOW - 1000, FUTURE));

        const result = await service.run();

        expect(result).toMatchObject({
            reapedAiReports: 2, deletedAiReports: 2, failed: [],
        });
        expect(db.paths()).not.toContain('users/u3/aiReports/lost');
        expect((await db.doc('users/u3/aiReports/stuck').get()).data()).toMatchObject({
            status: 'FAILED', failureReason: 'STALE',
        });
        expect((await db.doc('users/u3/aiReports/fresh').get()).data()?.status).toBe('GENERATING');
        expect(db.paths()).toEqual(expect.arrayContaining(['users/u3/pointTransactions/refund_ai_report_lost', 'users/u3/pointTransactions/refund_ai_report_stuck']));
        expect((await db.doc('users/u3/pointBatches/p1').get()).data()?.remaining).toBe(10);
    });

    it('keeps an expired AI report still being made when it could not be refunded, for the next run', async () => {
        await db.doc('users/u1/aiReports/charged').set({
            status: 'GENERATING', expiresAt: PAST,
        });

        const result = await new DataExpiryService({
            aiReports: {
                reapStale: async () => {
                    throw new Error('index missing');
                },
            },
            clock: () => NOW,
        }).run();

        expect(result.failed).toEqual(['aiReportsStale']);
        expect(result.deletedAiReports).toBe(1);
        expect(db.paths()).toContain('users/u1/aiReports/charged');
        expect(db.paths()).not.toContain('users/u1/aiReports/old');
    });

    it('keeps going and reports the step when one step fails', async () => {
        const repository = new ExpiryRepository();
        const original = repository.expiredIn.bind(repository);

        repository.expiredIn = (group, now, limit) => {
            if (group === 'humanDesign') throw new Error('index missing');
            return original(group, now, limit);
        };

        const result = await new DataExpiryService({
            repository, clock: () => NOW,
        }).run();

        expect(result.failed).toEqual(['humanDesign']);
        expect(result.deletedAttempts).toBe(2);
        expect(result.deletedReportSnapshots).toBe(2);
        expect(db.paths()).toContain('users/u1/humanDesign/main');

        // The next run retries the failed step.
        const retry = await service.run();
        expect(retry.deletedHumanDesigns).toBe(1);
    });

    it('works through more documents than one batch', async () => {
        for (let i = 0; i < 450; i += 1) {
            await db.doc(`users/u3/testAttempts/a${i}`).set({ expiresAt: PAST });
        }

        const result = await service.run();

        expect(result.deletedAttempts).toBe(452);
        expect(db.paths().filter((p) => p.includes('/testAttempts/') && p.includes('old'))).toEqual([]);
    });
});

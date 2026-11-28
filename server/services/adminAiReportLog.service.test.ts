import {
    beforeEach, describe, expect, it, vi,
} from 'vitest';
import { FakeFirestore } from '../test-utils/fakeFirestore';
import { NotFoundError } from '../../shared/types/errors';
import { ADMIN_AI_REPORT_LOG_LIMIT } from '../../shared/schemas/api/adminAiReportLogs.schema';

const holder = vi.hoisted(() => ({ db: null as unknown }));

vi.mock('../utils/firebaseAdmin', () => ({ getAdminFirestore: () => holder.db }));

const { AdminAiReportLogService } = await import('./adminAiReportLog.service');

const NOW = Date.UTC(2026, 10, 8, 16, 30);
const taipei = (month: number, day: number, hour = 12) => Date.UTC(2026, month - 1, day, hour - 8);
const ADMIN = 'admin1';

describe('AdminAiReportLogService', () => {
    let db: FakeFirestore;
    let service: InstanceType<typeof AdminAiReportLogService>;

    const report = (uid: string, id: string, fields: Record<string, unknown>) => db.doc(`users/${uid}/aiReports/${id}`).set({
        sources: [
            {
                system: 'ZODIAC', snapshotId: 'snap-z', position: '金牛座',
            }, {
                system: 'MBTI', snapshotId: 'snap-m', position: 'INTJ',
            },
        ],
        question: null,
        status: 'COMPLETED',
        failureReason: null,
        blocks: [
            {
                key: 'ai:summary', title: '摘要', segments: [
                    {
                        kind: 'text', text: '報告內文',
                    },
                ],
            },
        ],
        cost: 3,
        modelName: 'gpt-5-mini',
        promptVersion: 'v1',
        createdAt: taipei(11, 8),
        expiresAt: taipei(11, 8) + 1000,
        ...fields,
    });

    beforeEach(async () => {
        db = new FakeFirestore();
        holder.db = db;
        service = new AdminAiReportLogService({ clock: () => NOW });

        await db.doc('users/u1').set({
            email: 'u1@example.com', createdAt: 1,
        });
        await db.doc('users/u2').set({
            email: 'u2@example.com', createdAt: 2,
        });
        await report('u1', 'r1', {
            createdAt: taipei(11, 8, 9), question: '我適合換工作嗎？',
        });
        await report('u2', 'r2', {
            createdAt: taipei(11, 8, 10), status: 'FAILED', failureReason: 'AI_ERROR',
        });
        await report('u1', 'r3', {
            createdAt: taipei(11, 7, 10), status: 'FAILED', failureReason: null,
        });
        await report('u1', 'r4', {
            createdAt: taipei(11, 7, 11), status: 'GENERATING',
        });
        // Before the range
        await report('u1', 'old', { createdAt: taipei(10, 1) });
    });

    describe('list', () => {
        it('lists every report in the range newest first, with its member, inputs and outcome', async () => {
            const result = await service.list(ADMIN, { days: 3 });

            expect(result.items.map((item) => item.id)).toEqual([
                'r2',
                'r1',
                'r4',
                'r3',
            ]);
            expect(result.items[0]).toEqual({
                uid: 'u2',
                email: 'u2@example.com',
                id: 'r2',
                createdAt: taipei(11, 8, 10),
                status: 'FAILED',
                failureReason: 'AI_ERROR',
                cost: 3,
                systems: ['星座', 'MBTI'],
                question: null,
            });
            expect(result.items[1]).toMatchObject({
                uid: 'u1', email: 'u1@example.com', status: 'COMPLETED', failureReason: null, question: '我適合換工作嗎？',
            });
            expect(result.totals).toEqual({
                completed: 1, failed: 2, generating: 1,
            });
            expect(result.failureReasons).toEqual([
                {
                    reason: 'AI_ERROR', count: 1,
                }, {
                    reason: 'UNKNOWN', count: 1,
                },
            ]);
            expect(result).toMatchObject({
                matched: 4, scanned: 4, truncated: false,
            });
            expect(JSON.stringify(result)).not.toMatch(/報告內文/);
        });

        it('lists only the reports that ended the asked way, keeping the totals of all', async () => {
            const result = await service.list(ADMIN, {
                days: 3, status: 'FAILED',
            });

            expect(result.items.map((item) => item.id)).toEqual(['r2', 'r3']);
            expect(result.matched).toBe(2);
            expect(result.totals.completed).toBe(1);
        });

        it('lists a report whose member is gone without an email', async () => {
            await db.doc('users/u2').delete();

            expect((await service.list(ADMIN, { days: 3 })).items[0]).toMatchObject({
                uid: 'u2', email: null,
            });
        });

        it('lists no more than the limit, newest first, and tells how many matched', async () => {
            await Promise.all(Array.from({ length: ADMIN_AI_REPORT_LOG_LIMIT }, (_, index) => report('u1', `many${index}`, { createdAt: taipei(11, 8, 11) + index })));

            const result = await service.list(ADMIN, { days: 3 });

            expect(result.items).toHaveLength(ADMIN_AI_REPORT_LOG_LIMIT);
            expect(result.items[0]?.id).toBe(`many${ADMIN_AI_REPORT_LOG_LIMIT - 1}`);
            expect(result.matched).toBe(ADMIN_AI_REPORT_LOG_LIMIT + 4);
        });
    });

    describe('get', () => {
        it('gives the report with its member, inputs and trace, never its text', async () => {
            const events = [
                {
                    at: 1, action: 'CREATED', message: null, data: { cost: 3 },
                },
                {
                    at: 2, action: 'LLM_FAILED', message: 'AI API error 429: Rate limit reached', data: {
                        failureType: 'INFRASTRUCTURE', latencyMs: 812, stack: 'Error: Rate limit reached\n    at generate',
                    },
                },
                {
                    at: 3, action: 'FAILED', message: 'AI API error 429: Rate limit reached', data: {
                        reason: 'AI_ERROR', refundedPoints: 3,
                    },
                },
            ];

            await report('u2', 'r2', {
                createdAt: taipei(11, 8, 10), status: 'FAILED', failureReason: 'AI_ERROR', modelName: null, promptVersion: null, events,
            });

            const detail = await service.get(ADMIN, 'u2', 'r2');

            expect(detail).toEqual({
                uid: 'u2',
                email: 'u2@example.com',
                id: 'r2',
                createdAt: taipei(11, 8, 10),
                status: 'FAILED',
                failureReason: 'AI_ERROR',
                cost: 3,
                systems: ['星座', 'MBTI'],
                question: null,
                sources: [
                    {
                        system: 'ZODIAC', label: '星座', position: '金牛座',
                    }, {
                        system: 'MBTI', label: 'MBTI', position: 'INTJ',
                    },
                ],
                modelName: null,
                promptVersion: null,
                expiresAt: taipei(11, 8) + 1000,
                events,
            });
            expect(JSON.stringify(detail)).not.toMatch(/報告內文|snap-/);
        });

        it('gives an empty trace for a report made before the trace was kept', async () => {
            expect((await service.get(ADMIN, 'u1', 'r1')).events).toEqual([]);
        });

        it('is not found for a missing report or the id under another member', async () => {
            await expect(service.get(ADMIN, 'u1', 'nope')).rejects.toBeInstanceOf(NotFoundError);
            await expect(service.get(ADMIN, 'u1', 'r2')).rejects.toBeInstanceOf(NotFoundError);
        });

        it('writes nothing', async () => {
            const before = db.paths().sort();

            await service.list(ADMIN, { days: 3 });
            await service.get(ADMIN, 'u1', 'r1');

            expect(db.paths().sort()).toEqual(before);
        });
    });
});

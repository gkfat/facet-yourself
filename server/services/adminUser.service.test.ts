import {
    beforeEach, describe, expect, it, vi,
} from 'vitest';
import { FakeFirestore } from '../test-utils/fakeFirestore';
import { ADMIN_USER_AI_REPORT_LIMIT } from '../../shared/schemas/api/adminUsers.schema';
import {
    BusinessLogicError, NotFoundError, ValidationError,
} from '../../shared/types/errors';
import type {
    AuthAccount, AuthDirectory,
} from '../utils/firebaseAuthDirectory';

const holder = vi.hoisted(() => ({ db: null as unknown }));

vi.mock('../utils/firebaseAdmin', () => ({ getAdminFirestore: () => holder.db }));
vi.mock('./deletion.service', () => ({ DeletionService: vi.fn() }));
vi.mock('./point.service', () => ({ PointService: vi.fn() }));

const { AdminUserService } = await import('./adminUser.service');

const ADMIN = 'admin1';

describe('AdminUserService', () => {
    let db: FakeFirestore;
    let accounts: Map<string, AuthAccount>;
    let emails: Map<string, string>;
    let auth: AuthDirectory;
    let deleteAccount: ReturnType<typeof vi.fn>;
    let getBalance: ReturnType<typeof vi.fn>;
    let service: InstanceType<typeof AdminUserService>;

    const seedUser = async (uid: string, createdAt: number, disabled = false) => {
        await db.doc(`users/${uid}`).set({
            email: `${uid}@example.com`, createdAt, mbti: 'INTJ', birthData: { secret: true },
        });
        accounts.set(uid, {
            uid, disabled, lastSignInAt: createdAt + 1, lastActiveAt: createdAt + 2,
        });
        emails.set(`${uid}@example.com`, uid);
    };

    beforeEach(async () => {
        db = new FakeFirestore();
        holder.db = db;
        accounts = new Map();
        emails = new Map();
        deleteAccount = vi.fn().mockResolvedValue({ deleted: ['ACCOUNT'] });
        getBalance = vi.fn().mockResolvedValue({
            availableBalance: 7, batches: [],
        });
        auth = {
            getAccounts: vi.fn((uids: string[]) => Promise.resolve(uids.flatMap((uid) => accounts.get(uid) ?? []))),
            getAccount: vi.fn((uid: string) => Promise.resolve(accounts.get(uid) ?? null)),
            findUidByEmail: vi.fn((email: string) => Promise.resolve(emails.get(email) ?? null)),
            setDisabled: vi.fn((uid: string, disabled: boolean) => {
                const account = accounts.get(uid);

                if (account) accounts.set(uid, {
                    ...account, disabled,
                });

                return Promise.resolve();
            }),
        };
        service = new AdminUserService({
            auth,
            points: { getBalance } as never,
            deletion: { deleteAccount } as never,
        });

        await seedUser('a', 10);
        await seedUser('b', 20);
        await seedUser('c', 20);
        await seedUser('d', 30, true);
    });

    describe('list', () => {
        it('returns the newest members first with their sign-in state', async () => {
            const page = await service.list({ limit: 10 });

            expect(page.items.map((item) => item.uid)).toEqual([
                'd',
                'c',
                'b',
                'a',
            ]);
            expect(page.items[0]).toEqual({
                uid: 'd', email: 'd@example.com', createdAt: 30, lastSignInAt: 31, lastActiveAt: 32, disabled: true, pointBalance: 7, multiReportCount: 0,
            });
            expect(page.nextCursor).toBeNull();
        });

        it('pages without repeating or skipping members, even with equal createdAt', async () => {
            const first = await service.list({ limit: 2 });
            const second = await service.list({
                limit: 2, cursor: first.nextCursor ?? undefined,
            });

            expect(first.items.map((item) => item.uid)).toEqual(['d', 'c']);
            expect(first.nextCursor).not.toBeNull();
            expect(second.items.map((item) => item.uid)).toEqual(['b', 'a']);
            expect(second.nextCursor).toBeNull();
        });

        it('rejects a cursor that is not one of ours', async () => {
            await expect(service.list({
                limit: 2, cursor: 'not-a-cursor',
            })).rejects.toBeInstanceOf(ValidationError);
            await expect(service.list({
                limit: 2, cursor: Buffer.from(JSON.stringify({ createdAt: 'x' })).toString('base64url'),
            })).rejects.toBeInstanceOf(ValidationError);
        });

        it('finds one member by email, and nobody for an unknown one', async () => {
            const found = await service.list({
                limit: 20, email: 'b@example.com',
            });

            expect(found.items.map((item) => item.uid)).toEqual(['b']);
            expect(found.nextCursor).toBeNull();
            expect((await service.list({
                limit: 20, email: 'nobody@example.com',
            })).items).toEqual([]);
        });

        it('shows an account missing from Firebase Authentication as enabled and never signed in', async () => {
            accounts.delete('a');

            const page = await service.list({ limit: 10 });

            expect(page.items.find((item) => item.uid === 'a')).toMatchObject({
                disabled: false, lastSignInAt: null, lastActiveAt: null,
            });
        });
    });

    describe('what a row shows beyond the member document', () => {
        const aiReport = (uid: string, id: string, status: string) => db.doc(`users/${uid}/aiReports/${id}`).set({
            status, question: null, createdAt: 1,
        });

        it('counts only the member\'s own completed multi-dimension reports', async () => {
            await aiReport('b', 'r1', 'COMPLETED');
            await aiReport('b', 'r2', 'COMPLETED');
            await aiReport('b', 'r3', 'FAILED');
            await aiReport('b', 'r4', 'GENERATING');
            await aiReport('c', 'r5', 'COMPLETED');

            const page = await service.list({ limit: 10 });
            const count = (uid: string) => page.items.find((item) => item.uid === uid)?.multiReportCount;

            expect(count('b')).toBe(2);
            expect(count('c')).toBe(1);
            expect(count('a')).toBe(0);
        });

        it('gives each member their own point balance', async () => {
            getBalance.mockImplementation((uid: string) => Promise.resolve({
                availableBalance: uid === 'b' ? 12 : 0, batches: [],
            }));

            const page = await service.list({ limit: 10 });

            expect(page.items.find((item) => item.uid === 'b')?.pointBalance).toBe(12);
            expect(page.items.find((item) => item.uid === 'a')?.pointBalance).toBe(0);
        });

        it('still lists the member when the balance cannot be read', async () => {
            getBalance.mockRejectedValue(new Error('down'));

            const page = await service.list({ limit: 10 });

            expect(page.items).toHaveLength(4);
            expect(page.items.every((item) => item.pointBalance === null)).toBe(true);
        });

        it('carries the same figures for a member found by email, and nothing of their answers or profile', async () => {
            await aiReport('b', 'r1', 'COMPLETED');

            const found = await service.list({
                limit: 20, email: 'b@example.com',
            });

            expect(found.items[0]).toMatchObject({
                uid: 'b', pointBalance: 7, multiReportCount: 1,
            });
            expect(JSON.stringify(found)).not.toContain('secret');
        });
    });

    describe('getDetail', () => {
        it('adds the profile and the usage counts to the list row', async () => {
            await db.doc('users/a').set({
                email: 'a@example.com',
                createdAt: 10,
                birthData: {
                    birthDate: '1990-05-17', zodiac: 'taurus', birthTime: '08:30', birthPlace: 'tw-taipei',
                },
                bloodType: 'A',
                mbti: 'INTJ',
                gender: 'FEMALE',
                mbtiExpiresAt: 500,
                updatedAt: 99,
            });
            await db.doc('users/a/tarotDraws/2026-11-01').set({ cardIndex: 0 });
            await db.doc('users/a/tarotDraws/2026-11-02').set({ cardIndex: 1 });
            await db.doc('users/a/runeDraws/2026-11-01').set({ symbolIndex: 0 });
            await db.doc('users/b/tarotDraws/2026-11-01').set({ cardIndex: 0 });

            const detail = await service.getDetail(ADMIN, 'a');

            expect(detail).toMatchObject({
                uid: 'a', email: 'a@example.com', disabled: false, pointBalance: 7, lastSignInAt: 11, lastActiveAt: 12,
            });
            expect(detail.profile).toEqual({
                birthDate: '1990-05-17',
                zodiac: 'taurus',
                birthTime: '08:30',
                birthPlace: 'tw-taipei',
                bloodType: 'A',
                mbti: 'INTJ',
                gender: 'FEMALE',
                mbtiExpiresAt: 500,
                profileUpdatedAt: 99,
            });
            expect(detail.usage).toEqual({
                tarotDraws: 2, runeDraws: 1, hexagramDraws: 0, reportSnapshots: 0,
            });
        });

        it('reads a member who has not filled in the profile as all empty', async () => {
            await db.doc('users/a').set({
                email: 'a@example.com', createdAt: 10,
            });

            expect((await service.getDetail(ADMIN, 'a')).profile).toEqual({
                birthDate: null,
                zodiac: null,
                birthTime: null,
                birthPlace: null,
                bloodType: null,
                mbti: null,
                gender: null,
                mbtiExpiresAt: null,
                profileUpdatedAt: null,
            });
        });

        describe('AI reports', () => {
            beforeEach(async () => {
                await db.doc('users/a').set({
                    email: 'a@example.com', createdAt: 10,
                });
            });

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
                        type: 'text', text: '報告內文',
                    },
                ],
                cost: 3,
                modelName: 'model',
                promptVersion: 'v1',
                createdAt: 100,
                expiresAt: 1000,
                ...fields,
            });

            it('lists the member\'s reports newest first, with their inputs and how they ended, never their text', async () => {
                await report('a', 'r1', { createdAt: 100 });
                await report('a', 'r2', {
                    createdAt: 200, status: 'FAILED', failureReason: 'TIMEOUT', question: '我適合換工作嗎？',
                });
                await report('a', 'r3', {
                    createdAt: 300, status: 'GENERATING',
                });
                await report('b', 'other', { createdAt: 400 });

                const detail = await service.getDetail(ADMIN, 'a');

                expect(detail.aiReports?.truncated).toBe(false);
                expect(detail.aiReports?.items.map((item) => [
                    item.id,
                    item.status,
                    item.failureReason,
                ])).toEqual([
                    [
                        'r3',
                        'GENERATING',
                        null,
                    ],
                    [
                        'r2',
                        'FAILED',
                        'TIMEOUT',
                    ],
                    [
                        'r1',
                        'COMPLETED',
                        null,
                    ],
                ]);
                expect(detail.aiReports?.items[1]).toEqual({
                    id: 'r2',
                    createdAt: 200,
                    status: 'FAILED',
                    failureReason: 'TIMEOUT',
                    cost: 3,
                    question: '我適合換工作嗎？',
                    sources: [
                        {
                            system: 'ZODIAC', label: '星座', position: '金牛座',
                        }, {
                            system: 'MBTI', label: 'MBTI', position: 'INTJ',
                        },
                    ],
                });
                expect(JSON.stringify(detail)).not.toMatch(/報告內文|snap-/);
            });

            it('lists only the newest up to the limit and says there are more', async () => {
                await Promise.all(Array.from({ length: ADMIN_USER_AI_REPORT_LIMIT + 1 }, (_, index) => report('a', `r${index}`, { createdAt: index + 1 })));

                const detail = await service.getDetail(ADMIN, 'a');

                expect(detail.aiReports?.items).toHaveLength(ADMIN_USER_AI_REPORT_LIMIT);
                expect(detail.aiReports?.items[0]?.createdAt).toBe(ADMIN_USER_AI_REPORT_LIMIT + 1);
                expect(detail.aiReports?.truncated).toBe(true);
            });

            it('shows the rest of the detail when the reports cannot be read', async () => {
                await db.doc('users/a/aiReports/broken').set({
                    status: 'COMPLETED', createdAt: 100,
                });

                const detail = await service.getDetail(ADMIN, 'a');

                expect(detail.aiReports).toBeNull();
                expect(detail.uid).toBe('a');
            });

            it('is empty for a member with no reports', async () => {
                expect((await service.getDetail(ADMIN, 'a')).aiReports).toEqual({
                    items: [], truncated: false,
                });
            });
        });

        it('is a 404 for a member that does not exist', async () => {
            await expect(service.getDetail(ADMIN, 'nobody')).rejects.toBeInstanceOf(NotFoundError);
        });

        it('writes nothing', async () => {
            await db.doc('users/a').set({
                email: 'a@example.com', createdAt: 10,
            });

            const before = db.paths().sort();

            await service.getDetail(ADMIN, 'a');

            expect(db.paths().sort()).toEqual(before);
        });
    });

    describe('setDisabled', () => {
        it('disables and enables a member', async () => {
            expect(await service.setDisabled(ADMIN, 'b', true)).toEqual({
                uid: 'b', disabled: true,
            });
            expect(accounts.get('b')?.disabled).toBe(true);

            await service.setDisabled(ADMIN, 'b', false);
            expect(accounts.get('b')?.disabled).toBe(false);
        });

        it('refuses to disable the administrator themselves', async () => {
            await seedUser(ADMIN, 5);

            await expect(service.setDisabled(ADMIN, ADMIN, true)).rejects.toMatchObject({ code: 'CANNOT_DISABLE_SELF' });
            expect(auth.setDisabled).not.toHaveBeenCalled();
        });

        it('answers 404 for an unknown member and changes nothing', async () => {
            await expect(service.setDisabled(ADMIN, 'nobody', true)).rejects.toBeInstanceOf(NotFoundError);
            expect(auth.setDisabled).not.toHaveBeenCalled();
        });
    });

    describe('remove', () => {
        it('deletes a disabled member with the account deletion flow', async () => {
            expect(await service.remove(ADMIN, 'd')).toEqual({
                uid: 'd', deleted: true,
            });
            expect(deleteAccount).toHaveBeenCalledWith('d');
        });

        it('refuses a member that is not disabled', async () => {
            await expect(service.remove(ADMIN, 'b')).rejects.toBeInstanceOf(BusinessLogicError);
            await expect(service.remove(ADMIN, 'b')).rejects.toMatchObject({ code: 'MEMBER_NOT_DISABLED' });
            expect(deleteAccount).not.toHaveBeenCalled();
        });

        it('refuses to delete the administrator themselves', async () => {
            await seedUser(ADMIN, 5, true);

            await expect(service.remove(ADMIN, ADMIN)).rejects.toMatchObject({ code: 'CANNOT_DELETE_SELF' });
            expect(deleteAccount).not.toHaveBeenCalled();
        });

        it('answers 404 for an unknown member', async () => {
            await expect(service.remove(ADMIN, 'nobody')).rejects.toBeInstanceOf(NotFoundError);
        });
    });
});

import { z } from 'zod';
import { BaseRepository } from './base.repository';
import {
    toMillis, toOptionalMillis,
} from '../utils/firestoreTime';
import {
    userDocSchema, type UserDoc,
} from '../../shared/schemas/firestore/user.schema';
import { birthDataSchema } from '../../shared/schemas/api/profile.schema';
import {
    aiReportDocSchema, type AiReportDoc,
} from '../../shared/schemas/firestore/aiReport.schema';
import {
    bloodTypeSchema, genderSchema, mbtiTypeSchema,
} from '../../shared/schemas/common';
import { DatabaseError } from '../../shared/types/errors';

/** The part of a member the user list shows. */
export type AdminUserRow = {
    uid: string;
    email: string;
    createdAt: number;
};

/** Where a page of members starts: after the member with this createdAt and uid, newest first. */
export type AdminUserCursor = {
    createdAt: number;
    uid: string;
};

/** The profile fields of a member document; all may be missing in an older or unfinished document. */
const profileSchema = z.object({
    birthData: birthDataSchema.nullish(),
    bloodType: bloodTypeSchema.nullish(),
    mbti: mbtiTypeSchema.nullish(),
    gender: genderSchema.nullish(),
    mbtiExpiresAt: z.number().nullish(),
    updatedAt: z.number().nullish(),
});

export type AdminUserProfile = z.infer<typeof profileSchema>;

/** The collections under a member that the detail counts. */
export type AdminUsageCollection = 'tarotDraws' | 'runeDraws' | 'hexagramDraws' | 'reportSnapshots';

/** What the detail shows of one AI report: what went in and how it ended, never what was written. */
export type AdminUserAiReportRow = Pick<AiReportDoc, 'sources' | 'question' | 'status' | 'failureReason' | 'cost' | 'createdAt'> & {
    id: string;
};

const aiReportRowSchema = aiReportDocSchema.pick({
    sources: true, question: true, status: true, failureReason: true, cost: true, createdAt: true,
});

/** One AI report as the analysis log shows it: everything but the report text. */
export type AdminUserAiReportTrace = Omit<AiReportDoc, 'blocks'> & {
    id: string;
};

const aiReportTraceSchema = aiReportDocSchema.omit({ blocks: true });

const rowSchema = userDocSchema.pick({
    email: true, createdAt: true,
});

export class AdminUserRepository extends BaseRepository<UserDoc> {
    protected collectionName = 'users';

    /** Newest members first; the uid breaks ties so a page never repeats or skips a member. */
    async listPage(limit: number, after: AdminUserCursor | null): Promise<AdminUserRow[]> {
        const ordered = this.collection.orderBy('createdAt', 'desc').orderBy('__name__', 'desc');
        const query = after ? ordered.startAfter(after.createdAt, after.uid) : ordered;
        const snapshot = await query.limit(limit).get();

        return snapshot.docs.map((doc) => this.toRow(doc.id, doc.data()));
    }

    async findRow(uid: string): Promise<AdminUserRow | null> {
        const doc = await this.collection.doc(uid).get();

        return doc.exists ? this.toRow(doc.id, doc.data() ?? {}) : null;
    }

    /** The profile of a member as stored, or null when there is no such member. Read only. */
    async findProfile(uid: string): Promise<AdminUserProfile | null> {
        const doc = await this.collection.doc(uid).get();

        if (!doc.exists) return null;

        const data = doc.data() ?? {};
        const parsed = profileSchema.safeParse({
            ...data,
            mbtiExpiresAt: data.mbtiExpiresAt == null ? null : toMillis(data.mbtiExpiresAt),
            updatedAt: toOptionalMillis(data.updatedAt) ?? null,
        });

        if (!parsed.success) throw new DatabaseError(`User document ${uid} has a malformed profile`);

        return parsed.data;
    }

    /** How many documents a member has in one of their collections. */
    async countUsage(uid: string, collection: AdminUsageCollection): Promise<number> {
        const snapshot = await this.collection.doc(uid).collection(collection).count().get();

        return snapshot.data().count;
    }

    /** The member's multi-dimension AI reports that were completed. */
    async countCompletedAiReports(uid: string): Promise<number> {
        const snapshot = await this.collection.doc(uid).collection('aiReports').where('status', '==', 'COMPLETED').count().get();

        return snapshot.data().count;
    }

    /** The member's AI reports, newest first; the report text itself is never read. */
    async listAiReports(uid: string, limit: number): Promise<AdminUserAiReportRow[]> {
        const snapshot = await this.collection.doc(uid).collection('aiReports')
            .orderBy('createdAt', 'desc')
            .limit(limit)
            .select('sources', 'question', 'status', 'failureReason', 'cost', 'createdAt')
            .get();

        return snapshot.docs.map((doc) => {
            const parsed = aiReportRowSchema.safeParse(doc.data());

            if (!parsed.success) throw new DatabaseError(`AI report ${uid}/${doc.id} is malformed`);

            return {
                id: doc.id, ...parsed.data,
            };
        });
    }

    /** One AI report of the member with its trace, or null when there is none; the report text itself is never read. */
    async findAiReport(uid: string, id: string): Promise<AdminUserAiReportTrace | null> {
        const snapshot = await this.collection.doc(uid).collection('aiReports').doc(id).get();

        if (!snapshot.exists) return null;

        const parsed = aiReportTraceSchema.safeParse(snapshot.data());

        if (!parsed.success) throw new DatabaseError(`AI report ${uid}/${id} is malformed`);

        return {
            id, ...parsed.data,
        };
    }

    private toRow(uid: string, data: Record<string, unknown>): AdminUserRow {
        const parsed = rowSchema.safeParse({
            email: data.email,
            createdAt: data.createdAt === undefined ? undefined : toMillis(data.createdAt),
        });

        if (!parsed.success) throw new DatabaseError(`User document ${uid} is malformed`);

        return {
            uid, ...parsed.data,
        };
    }
}

import type {
    Firestore, Transaction,
} from 'firebase-admin/firestore';
import { getAdminFirestore } from '../utils/firebaseAdmin';
import { DatabaseError } from '../../shared/types/errors';

/** users/{uid}/reportSnapshots/{snapshotId}: always under the member's own user document, so nobody else's id resolves. */
export class ReportSnapshotRepository {
    protected db: Firestore;

    constructor() {
        this.db = getAdminFirestore();
    }

    snapshotsRef(uid: string) {
        return this.db.collection('users').doc(uid).collection('reportSnapshots');
    }

    snapshotRef(uid: string, snapshotId: string) {
        return this.snapshotsRef(uid).doc(snapshotId);
    }

    /** users/{uid}/aiReports/{id}: the member's AI reports, kept beside the reports they are made from */
    aiReportsRef(uid: string) {
        return this.db.collection('users').doc(uid).collection('aiReports');
    }

    aiReportRef(uid: string, id: string) {
        return this.aiReportsRef(uid).doc(id);
    }

    /** Every member's AI reports still being made (few at any time), for the daily job to find the ones whose worker vanished. */
    async generatingAiReports(limit: number): Promise<Array<{
        uid: string; id: string; data: unknown;
    }>> {
        const snap = await this.db.collectionGroup('aiReports').where('status', '==', 'GENERATING').limit(limit).get();

        return snap.docs.map((doc) => {
            const [, uid] = doc.ref.path.split('/');

            if (!uid) throw new DatabaseError(`AI report ${doc.ref.path} is not under a member`);

            return {
                uid, id: doc.id, data: doc.data(),
            };
        });
    }

    batch() {
        return this.db.batch();
    }

    runTransaction<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
        return this.db.runTransaction(fn);
    }

    /** aiUsageRecords/{id}: cost bookkeeping that outlives the report */
    usageRef() {
        return this.db.collection('aiUsageRecords').doc();
    }
}

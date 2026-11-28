import { BaseService } from './base.service';
import {
    AdminStatsRepository, type AiReportRow,
} from '../repositories/adminStats.repository';
import { AdminUserRepository } from '../repositories/adminUser.repository';
import { mapLimit } from '../utils/mapLimit';
import { systemLabel } from '../utils/systemLabel';
import {
    ADMIN_AI_REPORT_LOG_LIMIT,
    type AdminAiReportLogDetail, type AdminAiReportLogItem, type AdminAiReportLogList, type AdminAiReportLogQuery,
} from '../../shared/schemas/api/adminAiReportLogs.schema';
import {
    ADMIN_AI_REPORT_SCAN_LIMIT, ADMIN_AI_REPORT_UNKNOWN_FAILURE,
} from '../../shared/schemas/api/adminDashboard.schema';
import { NotFoundError } from '../../shared/types/errors';
import {
    lastTaipeiDates, taipeiDayStart,
} from '../../shared/utils/time';

/** Member lookups for one page run this many at a time. */
const EMAIL_READ_CONCURRENCY = 6;

type AdminAiReportLogServiceOptions = {
    stats?: AdminStatsRepository;
    users?: AdminUserRepository;
    clock?: () => number;
};

/**
 * The analysis log of the back office: every multi-dimension AI report with its member, its inputs, how it ended and the
 * trace of its call to the model. It names members, so every read is logged with the administrator.
 */
export class AdminAiReportLogService extends BaseService {
    protected serviceName = 'admin-ai-report-log';

    private readonly stats: AdminStatsRepository;
    private readonly users: AdminUserRepository;
    private readonly clock: () => number;

    constructor(options: AdminAiReportLogServiceOptions = {}) {
        super();
        this.stats = options.stats ?? new AdminStatsRepository();
        this.users = options.users ?? new AdminUserRepository();
        this.clock = options.clock ?? Date.now;
    }

    async list(actorUid: string, query: AdminAiReportLogQuery): Promise<AdminAiReportLogList> {
        const [firstDate] = lastTaipeiDates(this.clock(), query.days);
        // One more than the limit tells whether there were more
        const read = await this.stats.listAiReports(taipeiDayStart(firstDate as string), ADMIN_AI_REPORT_SCAN_LIMIT + 1);
        const rows = read.slice(0, ADMIN_AI_REPORT_SCAN_LIMIT);
        const totals = {
            completed: 0, failed: 0, generating: 0,
        };
        const byReason = new Map<string, number>();

        for (const row of rows) {
            if (row.status === 'COMPLETED') totals.completed += 1;
            if (row.status === 'GENERATING') totals.generating += 1;
            if (row.status !== 'FAILED') continue;

            const reason = row.failureReason || ADMIN_AI_REPORT_UNKNOWN_FAILURE;

            totals.failed += 1;
            byReason.set(reason, (byReason.get(reason) ?? 0) + 1);
        }

        const matching = query.status ? rows.filter((row) => row.status === query.status) : rows;
        const listed = matching.slice(0, ADMIN_AI_REPORT_LOG_LIMIT);
        const emails = await this.emailsOf(listed.map((row) => row.uid));

        this.logInfo('ai report log listed', {
            action: 'list',
            userId: actorUid,
            data: {
                days: query.days, status: query.status ?? null, listed: listed.length,
            },
        });

        return {
            totals,
            failureReasons: [...byReason.entries()]
                .sort(([a, countA], [b, countB]) => countB - countA || a.localeCompare(b))
                .map(([reason, count]) => ({
                    reason, count,
                })),
            items: listed.map((row) => toItem(row, emails.get(row.uid) ?? null)),
            matched: matching.length,
            scanned: rows.length,
            truncated: read.length > ADMIN_AI_REPORT_SCAN_LIMIT,
        };
    }

    async get(actorUid: string, uid: string, id: string): Promise<AdminAiReportLogDetail> {
        const report = await this.users.findAiReport(uid, id);

        if (!report) throw new NotFoundError('AI report');

        const email = await this.readMember(uid);

        this.logInfo('ai report trace viewed', {
            action: 'get',
            userId: actorUid,
            data: {
                targetUid: uid, reportId: id,
            },
        });

        return {
            uid,
            email,
            id,
            createdAt: report.createdAt,
            status: report.status,
            failureReason: report.status === 'FAILED' ? (report.failureReason || ADMIN_AI_REPORT_UNKNOWN_FAILURE) : null,
            cost: report.cost,
            systems: [...new Set(report.sources.map((source) => source.system))].map(systemLabel),
            question: report.question,
            sources: report.sources.map((source) => ({
                system: source.system, label: systemLabel(source.system), position: source.position,
            })),
            modelName: report.modelName,
            promptVersion: report.promptVersion,
            expiresAt: report.expiresAt,
            events: report.events,
        };
    }

    /** The email of each member, read once each; a member that cannot be read shows without one. */
    private async emailsOf(uids: string[]): Promise<Map<string, string | null>> {
        const unique = [...new Set(uids)];
        const emails = await mapLimit(unique, EMAIL_READ_CONCURRENCY, async (uid) => [uid, await this.readMember(uid)] as const);

        return new Map(emails);
    }

    private async readMember(uid: string): Promise<string | null> {
        try {
            return (await this.users.findRow(uid))?.email ?? null;
        } catch (error) {
            this.logError('could not read the member of an AI report', {
                action: 'readMember',
                data: { targetUid: uid },
                error,
            });

            return null;
        }
    }
}

function failureReasonOf(row: AiReportRow): string | null {
    if (row.status !== 'FAILED') return null;

    return row.failureReason || ADMIN_AI_REPORT_UNKNOWN_FAILURE;
}

function toItem(row: AiReportRow, email: string | null): AdminAiReportLogItem {
    return {
        uid: row.uid,
        email,
        id: row.id,
        createdAt: row.createdAt,
        status: row.status,
        failureReason: failureReasonOf(row),
        cost: row.cost,
        systems: row.systems.map(systemLabel),
        question: row.question,
    };
}

import {
    defineEventHandler, getQuery, setResponseHeader,
} from 'h3';
import {
    adminAiReportLogListSchema, adminAiReportLogQuerySchema,
} from '../../../../shared/schemas/api/adminAiReportLogs.schema';
import { AdminAiReportLogService } from '../../../services/adminAiReportLog.service';
import { requireAdmin } from '../../../utils/admin';
import { toH3Error } from '../../../utils/errorHandler';
import { ValidationError } from '../../../../shared/types/errors';

export default defineEventHandler(async (event) => {
    try {
        const admin = await requireAdmin(event);

        const query = adminAiReportLogQuerySchema.safeParse(getQuery(event));

        if (!query.success) {
            throw new ValidationError('Invalid query', { issues: query.error.issues });
        }

        // Names members: never kept in a shared cache
        setResponseHeader(event, 'Cache-Control', 'private, no-store');

        return adminAiReportLogListSchema.parse(await new AdminAiReportLogService().list(admin.uid, query.data));
    } catch (error) {
        throw toH3Error(error);
    }
});

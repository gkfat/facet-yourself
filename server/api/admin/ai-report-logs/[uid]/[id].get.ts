import {
    defineEventHandler, getRouterParam, setResponseHeader,
} from 'h3';
import {
    adminAiReportLogDetailSchema, adminAiReportLogParamsSchema,
} from '../../../../../shared/schemas/api/adminAiReportLogs.schema';
import { AdminAiReportLogService } from '../../../../services/adminAiReportLog.service';
import { requireAdmin } from '../../../../utils/admin';
import { toH3Error } from '../../../../utils/errorHandler';
import { ValidationError } from '../../../../../shared/types/errors';

export default defineEventHandler(async (event) => {
    try {
        const admin = await requireAdmin(event);

        const params = adminAiReportLogParamsSchema.safeParse({
            uid: getRouterParam(event, 'uid'),
            id: getRouterParam(event, 'id'),
        });

        if (!params.success) {
            throw new ValidationError('Invalid report path', { issues: params.error.issues });
        }

        // Names a member: never kept in a shared cache
        setResponseHeader(event, 'Cache-Control', 'private, no-store');

        return adminAiReportLogDetailSchema.parse(await new AdminAiReportLogService().get(admin.uid, params.data.uid, params.data.id));
    } catch (error) {
        throw toH3Error(error);
    }
});

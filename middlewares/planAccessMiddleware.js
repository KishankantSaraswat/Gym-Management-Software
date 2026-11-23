import { catchAsyncErrors } from './catchAsyncErrors.js';
import { assertPlanQuota } from '../services/companySubscriptionService.js';

/**
 * Middleware factory to enforce plan resource quotas
 * Supported resourceKey values: 'branches' | 'staffUsers' | 'members' | 'membershipPlans'
 */
export const enforcePlanQuota = (resourceKey) =>
  catchAsyncErrors(async (req, res, next) => {
    const isAdmin = Boolean(req.isAdminUser || req.user?.isSuperAdmin || req.user?.role === 'Admin');
    if (isAdmin && req.query?.enforceQuota !== 'true') {
      return next();
    }

    const companyId =
      req.user?.companyId ||
      req.authContext?.company_id ||
      req.body?.companyId ||
      req.body?.gymId ||
      req.params?.gymId ||
      req.query?.companyId;

    if (!companyId) {
      return next();
    }

    await assertPlanQuota(Number(companyId), resourceKey);
    return next();
  });

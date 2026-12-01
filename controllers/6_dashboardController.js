import { catchAsyncErrors } from '../middlewares/catchAsyncErrors.js';
import * as dashboardService from '../services/dashboardService.js';
import authorizationService from '../services/authorizationService.js';
import branchContextService from '../services/branchContextService.js';
import { UserPlan } from '../models/index.js';
import ErrorHandler from '../middlewares/errorMiddlewares.js';

export const getGymDashboardStats = catchAsyncErrors(async (req, res, next) => {
  await authorizationService.assertTenantOwnership(req, req.params.gymId);
  const branchWhere = await branchContextService.buildBranchWhere(req, {
    column: 'branchId',
    explicitBranchId: req.query.branchId
  });
  const stats = await dashboardService.getGymDashboardStats(req.params.gymId, branchWhere.branchId || null);
  res.status(200).json({ success: true, stats });
});

export const getGymDashboardOverview = catchAsyncErrors(async (req, res) => {
  await authorizationService.assertTenantOwnership(req, req.params.gymId);
  const branchWhere = await branchContextService.buildBranchWhere(req, {
    column: 'branchId',
    explicitBranchId: req.query.branchId
  });
  const overview = await dashboardService.getGymDashboardOverview(req.params.gymId, {
    branchId: branchWhere.branchId || null,
    period: req.query.period || 'this_month',
    startDate: req.query.startDate || null,
    endDate: req.query.endDate || null,
    timeframe: req.query.timeframe || null,
    method: req.query.method || 'all'
  });
  res.status(200).json({ success: true, overview });
});

export const getRevenueAnalytics = catchAsyncErrors(async (req, res, next) => {
  await authorizationService.assertTenantOwnership(req, req.params.gymId);
  const branchWhere = await branchContextService.buildBranchWhere(req, {
    column: 'branchId',
    explicitBranchId: req.query.branchId
  });
  const data = await dashboardService.getRevenueAnalytics(req.params.gymId, req.user.id, branchWhere.branchId || null);
  res.status(200).json({ success: true, data });
});

export const getMemberAnalytics = catchAsyncErrors(async (req, res, next) => {
  await authorizationService.assertTenantOwnership(req, req.params.gymId);
  const branchWhere = await branchContextService.buildBranchWhere(req, {
    column: 'branchId',
    explicitBranchId: req.query.branchId
  });
  const data = await dashboardService.getMemberAnalytics(req.params.gymId, req.user.id, branchWhere.branchId || null);
  res.status(200).json({ success: true, data });
});

export const getActiveMemberDetails = catchAsyncErrors(async (req, res, next) => {
  await authorizationService.assertTenantOwnership(req, req.params.gymId);
  const branchWhere = await branchContextService.buildBranchWhere(req, {
    column: 'branchId',
    explicitBranchId: req.query.branchId
  });
  const members = await dashboardService.getActiveMemberDetails(req.params.gymId, req.query.type || 'active', branchWhere.branchId || null);
  res.status(200).json({ success: true, count: members.length, members });
});

export const getSingleMemberDetails = catchAsyncErrors(async (req, res, next) => {
  const userPlan = await UserPlan.findByPk(req.params.planId);
  if (!userPlan) {
    return next(new ErrorHandler("Member plan not found", 404));
  }
  await authorizationService.assertTenantOwnership(req, userPlan.gymId);
  if (userPlan.branchId) {
    await authorizationService.assertBranchAccess(req, userPlan.gymId, userPlan.branchId);
  }
  const member = await dashboardService.getSingleMemberDetails(req.params.planId);
  res.status(200).json({ success: true, member });
});

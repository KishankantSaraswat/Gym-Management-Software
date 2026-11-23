import { catchAsyncErrors } from '../middlewares/catchAsyncErrors.js';
import ErrorHandler from '../middlewares/errorMiddlewares.js';
import {
  assignPlanToCompany,
  calculateBillingPreview,
  activateSubscription,
  extendSubscriptionDays,
  updateQuotaOverrides,
  updateCompanySubscriptionStatus,
  sendExpiryReminderEmail,
  evaluateCompanySubscription
} from '../services/companySubscriptionService.js';
import {
  getRevenueSummary,
  listRevenueEntries,
  createManualRevenueEntry,
  voidRevenueEntry,
  listCompanySubscriptions,
  listInvoices,
  getInvoiceById,
  collectInvoiceBalance
} from '../services/platformRevenueService.js';
import { syncCompanyRightsFromPlan } from '../services/platformPlanService.js';
import { ClientCompanyMaster } from '../models/index.js';

const getAdminLabel = (req) => req.user?.email || req.user?.name || `Admin#${req.user?.id || '1'}`;

export const getAdminRevenueSummary = catchAsyncErrors(async (req, res) => {
  const { fromDate, toDate } = req.query;
  const summary = await getRevenueSummary({ fromDate, toDate });
  res.status(200).json({ success: true, ...summary });
});

export const getAdminRevenueEntries = catchAsyncErrors(async (req, res) => {
  const {
    companyId,
    entryType,
    paymentMode,
    direction,
    fromDate,
    toDate,
    includeVoided,
    search,
    page,
    limit
  } = req.query;
  const result = await listRevenueEntries({
    companyId,
    entryType,
    paymentMode,
    direction,
    fromDate,
    toDate,
    includeVoided: includeVoided === 'true',
    search,
    page,
    limit
  });
  res.status(200).json({ success: true, ...result });
});

export const postAdminManualRevenue = catchAsyncErrors(async (req, res) => {
  const result = await createManualRevenueEntry(req.body, getAdminLabel(req));
  res.status(201).json({
    success: true,
    message: 'Revenue ledger entry recorded successfully.',
    ...result
  });
});

export const deleteAdminRevenueEntry = catchAsyncErrors(async (req, res) => {
  const reason = req.body?.reason || req.query?.reason || '';
  const entry = await voidRevenueEntry(req.params.id, reason, getAdminLabel(req));
  res.status(200).json({
    success: true,
    message: 'Revenue entry voided successfully.',
    entry
  });
});

export const getAdminSubscriptionsList = catchAsyncErrors(async (req, res) => {
  const { filter = 'all', search, planId, page = 1, limit = 50 } = req.query;
  const result = await listCompanySubscriptions({ filter, search, planId, page, limit });
  res.status(200).json({ success: true, ...result });
});

export const postAssignSubscription = catchAsyncErrors(async (req, res, next) => {
  const {
    companyId,
    planId,
    billingMode = 'trial',
    cycles = 1,
    manualDiscount = 0,
    paymentMode = 'cash',
    amountPaid,
    referenceNo,
    notes,
    syncRights = true,
    forceSyncRights = false
  } = req.body;

  if (!companyId || !planId) {
    return next(new ErrorHandler('companyId and planId are required.', 400));
  }

  const result = await assignPlanToCompany({
    companyId: Number(companyId),
    planId: Number(planId),
    billingMode,
    cycles,
    manualDiscount,
    paymentMode,
    amountPaid,
    referenceNo,
    notes,
    syncRights,
    forceSyncRights,
    adminId: req.user?.id || null,
    adminLabel: getAdminLabel(req)
  });

  res.status(200).json({
    success: true,
    message: 'Subscription plan assigned to company successfully.',
    ...result
  });
});

export const postPreviewAdminSubscriptionAction = catchAsyncErrors(async (req, res, next) => {
  const { companyId } = req.params;
  const targetPlanId = req.body.targetPlanId || req.body.planId;
  if (!targetPlanId) return next(new ErrorHandler('targetPlanId is required.', 400));

  const preview = await calculateBillingPreview({
    companyId: Number(companyId),
    targetPlanId: Number(targetPlanId),
    actionType: req.body.actionType || 'renew',
    cycles: req.body.cycles || 1,
    manualDiscount: req.body.manualDiscount || 0,
    customTaxPercent: req.body.taxPercent ?? null
  });
  res.status(200).json({ success: true, preview });
});

export const postAdminRenewOrChangePlan = catchAsyncErrors(async (req, res, next) => {
  const { companyId } = req.params;
  const targetPlanId = req.body.targetPlanId || req.body.planId;
  if (!targetPlanId) return next(new ErrorHandler('targetPlanId is required.', 400));

  const result = await activateSubscription({
    companyId: Number(companyId),
    targetPlanId: Number(targetPlanId),
    actionType: req.body.actionType || 'renew',
    cycles: req.body.cycles || 1,
    manualDiscount: req.body.manualDiscount || 0,
    customTaxPercent: req.body.taxPercent ?? null,
    paymentMode: req.body.paymentMode || 'cash',
    amountPaid: req.body.amountPaid,
    referenceNo: req.body.referenceNo || null,
    notes: req.body.notes || null,
    adminId: req.user?.id || null,
    adminLabel: getAdminLabel(req),
    syncRights: req.body.syncRights !== false,
    forceSyncRights: Boolean(req.body.forceSyncRights)
  });

  res.status(200).json({
    success: true,
    message: 'Company subscription updated & payment recorded successfully.',
    ...result
  });
});

export const putExtendCompanySubscription = catchAsyncErrors(async (req, res) => {
  const { companyId } = req.params;
  const { extendDays = 0, extendGraceDays = 0, notes } = req.body;
  const evaluation = await extendSubscriptionDays({
    companyId: Number(companyId),
    extendDays,
    extendGraceDays,
    notes,
    adminId: req.user?.id || null
  });
  res.status(200).json({
    success: true,
    message: 'Subscription validity extended successfully.',
    subscription: evaluation
  });
});

export const putCompanyQuotaOverrides = catchAsyncErrors(async (req, res) => {
  const { companyId } = req.params;
  const evaluation = await updateQuotaOverrides(Number(companyId), req.body || {});
  res.status(200).json({
    success: true,
    message: 'Custom quota overrides updated successfully.',
    subscription: evaluation
  });
});

export const putCompanySubscriptionStatus = catchAsyncErrors(async (req, res, next) => {
  const { companyId } = req.params;
  const { status } = req.body;
  if (!status) return next(new ErrorHandler('status is required.', 400));
  const evaluation = await updateCompanySubscriptionStatus(Number(companyId), status);
  res.status(200).json({
    success: true,
    message: `Company subscription status changed to '${status}'.`,
    subscription: evaluation
  });
});

export const postSendExpiryReminder = catchAsyncErrors(async (req, res) => {
  const { companyId } = req.params;
  const emailRes = await sendExpiryReminderEmail(Number(companyId), req.body?.message || null);
  res.status(200).json({
    success: true,
    message: emailRes.queuedFallback ? 'Reminder queued (SMTP unavailable in local env).' : 'Expiry reminder email delivered successfully.',
    ...emailRes
  });
});

export const postSyncCompanyRightsFromPlan = catchAsyncErrors(async (req, res, next) => {
  const { companyId } = req.params;
  const company = await ClientCompanyMaster.findByPk(companyId);
  if (!company) return next(new ErrorHandler('Client company not found.', 404));
  const planId = req.body?.planId || company.current_plan_id;
  if (!planId) return next(new ErrorHandler('Company does not have an assigned SaaS plan.', 400));

  const syncResult = await syncCompanyRightsFromPlan(company.id, planId, { force: true });
  const evaluation = await evaluateCompanySubscription(company.id);
  res.status(200).json({
    success: true,
    message: 'Company menu permissions resynced from assigned plan.',
    syncResult,
    subscription: evaluation
  });
});

export const getAdminInvoices = catchAsyncErrors(async (req, res) => {
  const { companyId, status, search, page, limit } = req.query;
  const result = await listInvoices({ companyId, status, search, page, limit });
  res.status(200).json({ success: true, ...result });
});

export const getAdminInvoiceById = catchAsyncErrors(async (req, res) => {
  const invoice = await getInvoiceById(req.params.id);
  res.status(200).json({ success: true, invoice });
});

export const postCollectInvoiceBalance = catchAsyncErrors(async (req, res) => {
  const result = await collectInvoiceBalance(req.params.id, req.body || {}, getAdminLabel(req));
  res.status(200).json({
    success: true,
    message: 'Invoice payment collected successfully.',
    ...result
  });
});

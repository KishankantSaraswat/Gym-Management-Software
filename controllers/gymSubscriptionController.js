import { Op } from 'sequelize';
import {
  Gym,
  AdminPlan,
  GymSubscription,
  ClientCompanyMaster,
  CompanySubscription,
  PlatformInvoice
} from '../models/index.js';
import ErrorHandler from '../middlewares/errorMiddlewares.js';
import { catchAsyncErrors } from '../middlewares/catchAsyncErrors.js';
import dynamicPaymentService from '../services/dynamicPayment.service.js';
import * as paymentRepo from '../repositories/paymentGatewayRepository.js';
import { listAdminPlans } from '../services/platformPlanService.js';
import {
  evaluateCompanySubscription,
  calculateBillingPreview,
  activateSubscription
} from '../services/companySubscriptionService.js';
import { listInvoices, getInvoiceById } from '../services/platformRevenueService.js';

const resolveClientCompanyId = async (req) => {
  // Strict tenant isolation for ClientCompanyUser (non-superadmin cannot spoof company via headers)
  if (req.isClientCompanyUser && !req.user?.isSuperAdmin && req.user?.companyId) {
    return Number(req.user.companyId);
  }

  const directId =
    req.user?.companyId ||
    req.authContext?.company_id ||
    req.query?.companyId ||
    req.body?.companyId ||
    req.headers?.['x-company-id'] ||
    req.headers?.['x-gym-id'] ||
    req.authContext?.gym?.id ||
    req.authContext?.gym_id ||
    null;

  if (directId && !Number.isNaN(Number(directId)) && Number(directId) > 0) {
    const company = await ClientCompanyMaster.findByPk(Number(directId), { attributes: ['id'] });
    if (company) return Number(company.id);

    const legacyGym = await Gym.findByPk(Number(directId), { attributes: ['id', 'clientId'] });
    if (legacyGym?.clientId) {
      const linkedCompany = await ClientCompanyMaster.findByPk(Number(legacyGym.clientId), { attributes: ['id'] });
      if (linkedCompany) return Number(linkedCompany.id);
    }
  }

  if (req.user?.id) {
    const ownedGym = await Gym.findOne({ where: { ownerId: req.user.id }, attributes: ['id', 'clientId'] });
    const candidateId = ownedGym?.clientId || ownedGym?.id || null;
    if (candidateId) {
      const company = await ClientCompanyMaster.findByPk(Number(candidateId), { attributes: ['id'] });
      if (company) return Number(company.id);
    }
  }

  return null;
};

const resolveReturnUrl = (req, transactionNo) => {
  const fallbackOrigin = (req.headers?.origin || process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/+$/, '');
  const rawBase = typeof req.body?.returnUrl === 'string' && req.body.returnUrl.trim()
    ? req.body.returnUrl.trim()
    : `${fallbackOrigin}/payment/status`;

  let parsed;
  try {
    parsed = new URL(rawBase);
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      parsed = new URL(`${fallbackOrigin}/payment/status`);
    }
  } catch (_) {
    parsed = new URL(`${fallbackOrigin}/payment/status`);
  }

  if (transactionNo) parsed.searchParams.set('transactionNo', transactionNo);
  parsed.searchParams.set('purpose', 'saas_subscription');
  return parsed.toString();
};

const buildTransactionSummary = (txn, overrides = {}) => ({
  id: txn.id,
  transactionNo: txn.transactionNo,
  status: overrides.status || txn.status,
  amount: Number(txn.amount || 0),
  currency: txn.currency || 'INR',
  provider: overrides.provider || txn.providerName,
  gatewayOrderId: overrides.gatewayOrderId || txn.gatewayOrderId,
  gatewayPaymentId: overrides.gatewayPaymentId || txn.gatewayPaymentId || null,
  paymentPurpose: txn.paymentPurpose,
  createdAt: txn.createdAt,
  completedAt: overrides.completedAt || txn.completedAt || null,
  failureReason: overrides.failureReason !== undefined ? overrides.failureReason : (txn.failureReason || null),
  metadata: txn.metadata || {}
});

/**
 * GET /api/v1/partner-subscription/overview
 * Full subscription status, live quota usage, upgrade/renewal catalog, platform PG availability & recent invoices
 */
export const getSubscriptionOverview = catchAsyncErrors(async (req, res, next) => {
  const companyId = await resolveClientCompanyId(req);
  if (!companyId) {
    // Legacy Gym fallback
    const gym = await Gym.findOne({ where: { ownerId: req.user.id }, include: [{ model: AdminPlan, as: 'assignedPlan' }] });
    if (!gym) return next(new ErrorHandler('Company / Gym account not found.', 404));
    const availablePlans = await listAdminPlans({ includeInactive: false, publicOnly: true });
    const platformAccount = await paymentRepo.findPlatformBillingAccount();
    return res.status(200).json({
      success: true,
      subscription: {
        companyId: gym.id,
        companyName: gym.name,
        plan: gym.assignedPlan || null,
        effectiveStatus: gym.subscriptionStatus,
        expiryDate: gym.subscriptionExpiry,
        isLocked: gym.subscriptionStatus !== 'active',
        requiresPayment: gym.subscriptionStatus !== 'active',
        usage: null
      },
      availablePlans,
      platformGateway: platformAccount
        ? {
            configured: true,
            accountId: platformAccount.id,
            accountName: platformAccount.name,
            provider: platformAccount.accountApiProvider?.name || null,
            displayName: platformAccount.accountApiProvider?.displayName || platformAccount.accountApiProvider?.name
          }
        : { configured: false, accountId: null, accountName: null, provider: null, displayName: null },
      recentInvoices: []
    });
  }

  const [subscription, availablePlans, platformAccount, invoiceResult] = await Promise.all([
    evaluateCompanySubscription(Number(companyId)),
    listAdminPlans({ includeInactive: false, publicOnly: true }),
    paymentRepo.findPlatformBillingAccount(),
    listInvoices({ companyId: Number(companyId), limit: 10 })
  ]);

  res.status(200).json({
    success: true,
    subscription,
    availablePlans,
    platformGateway: platformAccount
      ? {
          configured: true,
          accountId: platformAccount.id,
          accountName: platformAccount.name,
          provider: platformAccount.accountApiProvider?.name || null,
          displayName: platformAccount.accountApiProvider?.displayName || platformAccount.accountApiProvider?.name
        }
      : { configured: false, accountId: null, accountName: null, provider: null, displayName: null },
    recentInvoices: invoiceResult.invoices || []
  });
});

/**
 * POST /api/v1/partner-subscription/preview
 * Live billing calculation preview for renew / upgrade / downgrade
 */
export const previewPlanCheckout = catchAsyncErrors(async (req, res, next) => {
  const companyId = await resolveClientCompanyId(req);
  if (!companyId) return next(new ErrorHandler('Company ID is required.', 400));

  const targetPlanId = req.body.targetPlanId || req.body.planId;
  if (!targetPlanId) return next(new ErrorHandler('Target planId is required.', 400));

  const preview = await calculateBillingPreview({
    companyId: Number(companyId),
    targetPlanId: Number(targetPlanId),
    actionType: req.body.actionType || 'renew',
    cycles: req.body.cycles || 1
  });

  res.status(200).json({ success: true, preview });
});

/**
 * POST /api/v1/partner-subscription/checkout (and legacy /create-order)
 * Initiates a Client -> Admin SaaS payment via the designated Platform Payment Account
 */
export const initiateSubscriptionCheckout = catchAsyncErrors(async (req, res, next) => {
  const companyId = await resolveClientCompanyId(req);
  if (!companyId) return next(new ErrorHandler('Company ID is required.', 400));

  const company = await ClientCompanyMaster.findByPk(Number(companyId));
  if (!company) return next(new ErrorHandler('Client company not found.', 404));

  const targetPlanId = Number(req.body.targetPlanId || req.body.planId || company.current_plan_id);
  if (!targetPlanId) return next(new ErrorHandler('Please select a subscription plan first.', 400));

  const actionType = req.body.actionType || (company.current_plan_id === targetPlanId ? 'renew' : (company.current_plan_id ? 'upgrade' : 'new'));
  const cycles = Math.max(1, parseInt(req.body.cycles || 1, 10));

  const preview = await calculateBillingPreview({
    companyId: company.id,
    targetPlanId,
    actionType,
    cycles
  });

  // Zero-payable (100% covered by proration credit or free plan) activates immediately
  if (preview.netPayable <= 0) {
    const activated = await activateSubscription({
      companyId: company.id,
      targetPlanId,
      actionType,
      cycles,
      paymentMode: 'adjustment',
      amountPaid: 0,
      referenceNo: `ZERO_${Date.now()}`,
      notes: 'Activated with ₹0 payable after credit',
      clientUserId: req.user?.id || null,
      adminLabel: company.email || 'Client Portal'
    });

    return res.status(200).json({
      success: true,
      instantActivated: true,
      message: 'Plan updated and activated successfully.',
      ...activated,
      preview
    });
  }

  const platformAccount = await paymentRepo.findPlatformBillingAccount();
  if (!platformAccount) {
    return next(
      new ErrorHandler(
        'Platform online payment gateway is not configured yet. Please contact the Admin to activate offline or configure a Platform Payment Account.',
        400
      )
    );
  }

  const providerName = (platformAccount.accountApiProvider?.name || '').toLowerCase();

  // Create pending subscription record & PaymentTransaction
  const pendingSub = await CompanySubscription.create({
    companyId: company.id,
    adminPlanId: targetPlanId,
    previousPlanId: company.current_plan_id || null,
    actionType,
    status: 'pending',
    startDate: preview.startDate,
    endDate: preview.endDate,
    graceUntil: preview.graceUntil,
    baseAmount: preview.baseAmount,
    discountAmount: preview.planDiscount + preview.manualDiscount,
    prorationCredit: preview.prorationCredit,
    taxPercent: preview.taxPercent,
    taxAmount: preview.taxAmount,
    netAmount: preview.netPayable,
    amountPaid: 0,
    balanceDue: preview.netPayable,
    paymentStatus: 'unpaid',
    paymentMode: 'online_gateway',
    gatewayProvider: providerName,
    planSnapshotJson: preview.targetPlan,
    createdByClientUserId: req.user?.id || null
  });

  const transactionNo = `SUBTXN_${company.id}_${Date.now()}_${Math.floor(100 + Math.random() * 900)}`;
  const returnUrl = resolveReturnUrl(req, transactionNo);

  const txn = await paymentRepo.createTransaction({
    transactionNo,
    gymId: company.id,
    companyId: company.id,
    subscriptionId: pendingSub.id,
    paymentPurpose: 'saas_subscription',
    userId: req.user?.id || 1,
    planId: targetPlanId,
    paymentAccountId: platformAccount.id,
    providerName,
    amount: preview.netPayable,
    currency: 'INR',
    status: 'created',
    metadata: {
      actionType,
      cycles,
      manualDiscount: 0,
      planName: preview.targetPlan?.name || null,
      planDurationDays: preview.totalDays || preview.targetPlan?.durationDays || 30,
      baseAmount: preview.baseAmount,
      taxAmount: preview.taxAmount,
      taxPercent: preview.taxPercent,
      returnUrl,
      companyName: company.name,
      customerName: req.user?.name || company.name,
      customerEmail: req.user?.email || company.email,
      customerPhone: req.user?.phone || company.mobile_no
    }
  });

  try {
    const gatewayInit = await dynamicPaymentService.initiatePayment(platformAccount, {
      transactionId: txn.id,
      orderNo: transactionNo,
      amount: preview.netPayable,
      customerName: req.user?.name || company.name || 'Partner',
      customerPhone: req.user?.phone || company.mobile_no || '9999999999',
      customerEmail: req.user?.email || company.email || 'partner@gymos.in',
      productName: `AI GymOS - ${preview.targetPlan.name}`,
      gymId: company.id,
      returnUrl
    });

    await Promise.all([
      paymentRepo.updateTransaction(txn.id, {
        gatewayOrderId: gatewayInit.gatewayOrderId || transactionNo,
        paymentLink: gatewayInit.paymentLink || null,
        qrCode: gatewayInit.qrCode || null,
        status: 'pending',
        rawInitResponse: gatewayInit.rawResponse || null
      }),
      pendingSub.update({
        gatewayOrderId: gatewayInit.gatewayOrderId || transactionNo,
        transactionNo
      })
    ]);

    res.status(201).json({
      success: true,
      subscriptionId: pendingSub.id,
      transactionId: txn.id,
      transactionNo,
      returnUrl,
      provider: gatewayInit.provider,
      accountName: gatewayInit.accountName,
      gatewayOrderId: gatewayInit.gatewayOrderId,
      paymentSessionId: gatewayInit.paymentSessionId,
      paymentLink: gatewayInit.paymentLink,
      qrCode: gatewayInit.qrCode,
      keyId: gatewayInit.provider === 'razorpay' ? platformAccount.apiKey : undefined,
      key: gatewayInit.provider === 'razorpay' ? platformAccount.apiKey : undefined,
      order: gatewayInit.rawResponse || { id: gatewayInit.gatewayOrderId, amount: Math.round(preview.netPayable * 100), currency: 'INR' },
      amount: preview.netPayable,
      currency: 'INR',
      preview
    });
  } catch (err) {
    await paymentRepo.updateTransaction(txn.id, { status: 'failed', failureReason: err.message });
    await pendingSub.update({ status: 'cancelled', notes: `Checkout init failed: ${err.message}` });
    return next(new ErrorHandler(err.message || 'Unable to initiate subscription payment.', 502));
  }
});

/**
 * POST /api/v1/partner-subscription/verify (and legacy /verify-payment)
 */
export const verifySubscriptionCheckout = catchAsyncErrors(async (req, res, next) => {
  const body = req.body || {};
  const transactionNo = body.transactionNo || body.order_id || body.orderNo || null;
  const resolvedOrderId = body.gatewayOrderId || body.razorpay_order_id || body.link_id || body.cf_link_id || null;
  const resolvedPaymentId = body.gatewayPaymentId || body.razorpay_payment_id || body.cf_payment_id || body.payment_id || null;
  const resolvedSignature = body.gatewaySignature || body.razorpay_signature || null;

  let txn = null;
  if (transactionNo) {
    txn = await paymentRepo.findTransactionByNo(transactionNo);
  }
  if (!txn && resolvedOrderId) {
    txn = await paymentRepo.findTransactionByOrderOrNo(resolvedOrderId);
  }
  if (!txn) {
    return next(new ErrorHandler('Subscription payment transaction not found.', 404));
  }

  const callerCompanyId = await resolveClientCompanyId(req);
  const txnCompanyId = txn.companyId || txn.gymId;
  if (callerCompanyId && txnCompanyId && Number(callerCompanyId) !== Number(txnCompanyId) && !req.user?.isSuperAdmin) {
    return next(new ErrorHandler('You are not authorized to verify this subscription transaction.', 403));
  }

  // Already completed (e.g. webhook or earlier redirect landed first) -> idempotently ensure activated and return
  if (txn.status === 'successful') {
    const meta = txn.metadata || {};
    const activated = await activateSubscription({
      companyId: txnCompanyId,
      targetPlanId: txn.planId,
      actionType: meta.actionType || 'renew',
      cycles: meta.cycles || 1,
      paymentMode: 'online_gateway',
      amountPaid: Number(txn.amount),
      referenceNo: txn.transactionNo,
      gatewayProvider: txn.providerName,
      gatewayOrderId: txn.gatewayOrderId,
      gatewayPaymentId: txn.gatewayPaymentId || resolvedPaymentId,
      paymentTransactionId: txn.id,
      subscriptionId: txn.subscriptionId || null,
      clientUserId: req.user?.id || null,
      adminLabel: 'Online Payment'
    });
    return res.status(200).json({
      success: true,
      alreadyVerified: true,
      paymentStatus: 'successful',
      message: 'Subscription payment verified and active.',
      transaction: buildTransactionSummary(txn),
      ...activated
    });
  }

  const paymentAccount = await paymentRepo.findAccountWithProviderAndConfig(txn.paymentAccountId);
  if (!paymentAccount) {
    return next(new ErrorHandler('Associated platform payment gateway account not found.', 404));
  }

  const verifyResult = await dynamicPaymentService.verifyPayment(paymentAccount, {
    gatewayOrderId: resolvedOrderId || txn.gatewayOrderId,
    gatewayPaymentId: resolvedPaymentId,
    gatewaySignature: resolvedSignature,
    transactionNo: txn.transactionNo,
    rawInitResponse: txn.rawInitResponse,
    transactionId: txn.id,
    gymId: txnCompanyId
  });

  if (!verifyResult.isSuccess) {
    const isTerminalFailure = Boolean(verifyResult.isFailed);
    const nextTxnStatus = isTerminalFailure ? 'failed' : 'pending';
    const message = verifyResult.message || (isTerminalFailure ? 'Payment failed at gateway.' : 'Payment not confirmed yet at gateway.');

    await paymentRepo.updateTransaction(txn.id, {
      status: nextTxnStatus,
      failureReason: isTerminalFailure ? message : null,
      rawVerifyResponse: verifyResult.rawResponse || null
    });

    return res.status(400).json({
      success: false,
      paymentStatus: nextTxnStatus,
      gatewayStatus: verifyResult.gatewayStatus || verifyResult.status || nextTxnStatus,
      message,
      transaction: buildTransactionSummary(txn, {
        status: nextTxnStatus,
        failureReason: isTerminalFailure ? message : null
      })
    });
  }

  const finalPaymentId = resolvedPaymentId || verifyResult.gatewayPaymentId || txn.gatewayOrderId;
  const completedAt = new Date();

  await paymentRepo.updateTransaction(txn.id, {
    status: 'successful',
    gatewayPaymentId: finalPaymentId,
    rawVerifyResponse: verifyResult.rawResponse || null,
    completedAt
  });

  const meta = txn.metadata || {};
  const activated = await activateSubscription({
    companyId: txnCompanyId,
    targetPlanId: txn.planId,
    actionType: meta.actionType || 'renew',
    cycles: meta.cycles || 1,
    paymentMode: 'online_gateway',
    amountPaid: Number(txn.amount),
    referenceNo: txn.transactionNo,
    gatewayProvider: verifyResult.provider || txn.providerName,
    gatewayOrderId: resolvedOrderId || txn.gatewayOrderId,
    gatewayPaymentId: finalPaymentId,
    paymentTransactionId: txn.id,
    subscriptionId: txn.subscriptionId || null,
    notes: `Paid online via ${verifyResult.provider || txn.providerName}`,
    clientUserId: req.user?.id || null,
    adminLabel: 'Online Payment'
  });

  res.status(200).json({
    success: true,
    paymentStatus: 'successful',
    message: 'Payment verified and subscription activated successfully.',
    transaction: buildTransactionSummary(txn, {
      status: 'successful',
      provider: verifyResult.provider || txn.providerName,
      gatewayOrderId: resolvedOrderId || txn.gatewayOrderId,
      gatewayPaymentId: finalPaymentId,
      completedAt
    }),
    ...activated
  });
});

/**
 * GET /api/v1/partner-subscription/invoices
 */
export const getMyPlatformInvoices = catchAsyncErrors(async (req, res, next) => {
  const companyId = await resolveClientCompanyId(req);
  if (!companyId) {
    if (req.user?.id) {
      const legacyGym = await Gym.findOne({ where: { ownerId: req.user.id }, attributes: ['id'] });
      if (legacyGym) {
        return res.status(200).json({
          success: true,
          total: 0,
          page: Number(req.query.page || 1),
          limit: Number(req.query.limit || 25),
          invoices: []
        });
      }
    }
    return next(new ErrorHandler('Company ID is required.', 400));
  }

  const result = await listInvoices({
    companyId: Number(companyId),
    status: req.query.status || null,
    page: req.query.page || 1,
    limit: req.query.limit || 25
  });
  res.status(200).json({ success: true, ...result });
});

/**
 * GET /api/v1/partner-subscription/invoices/:id
 */
export const getMyPlatformInvoiceById = catchAsyncErrors(async (req, res, next) => {
  const companyId = await resolveClientCompanyId(req);
  if (!companyId) return next(new ErrorHandler('Company ID is required.', 400));

  const invoice = await getInvoiceById(req.params.id, Number(companyId));
  res.status(200).json({ success: true, invoice });
});

// ============================================================================
// LEGACY COMPATIBLE HANDLERS (/assigned-plan & /check-status)
// ============================================================================
export const getAssignedPlan = catchAsyncErrors(async (req, res, next) => {
  const companyId = await resolveClientCompanyId(req);
  if (companyId) {
    const sub = await evaluateCompanySubscription(Number(companyId));
    return res.status(200).json({
      success: true,
      plan: sub.plan,
      subscriptionStatus: sub.effectiveStatus,
      subscriptionExpiry: sub.expiryDate,
      subscription: sub
    });
  }

  const gym = await Gym.findOne({ where: { ownerId: req.user.id }, include: [{ model: AdminPlan, as: 'assignedPlan' }] });
  if (!gym) return next(new ErrorHandler('Gym not found', 404));
  res.status(200).json({
    success: true,
    plan: gym.assignedPlan,
    subscriptionStatus: gym.subscriptionStatus,
    subscriptionExpiry: gym.subscriptionExpiry
  });
});

export const createSubscriptionOrder = initiateSubscriptionCheckout;
export const verifySubscriptionPayment = verifySubscriptionCheckout;

export const checkSubscriptionStatus = catchAsyncErrors(async (req, res, next) => {
  const companyId = await resolveClientCompanyId(req);
  if (companyId) {
    const sub = await evaluateCompanySubscription(Number(companyId));
    return res.status(200).json({
      success: true,
      status: sub.effectiveStatus,
      expiry: sub.expiryDate,
      requiresPayment: sub.requiresPayment,
      subscription: sub
    });
  }

  const gym = await Gym.findOne({ where: { ownerId: req.user.id } });
  if (!gym) return next(new ErrorHandler('Gym not found', 404));
  const today = new Date();
  if (gym.subscriptionExpiry && gym.subscriptionExpiry < today) {
    gym.subscriptionStatus = 'expired';
    await gym.save();
  }
  res.status(200).json({
    success: true,
    status: gym.subscriptionStatus,
    expiry: gym.subscriptionExpiry
  });
});

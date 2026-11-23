import { Op } from 'sequelize';
import { sequelize } from '../database/db.js';
import {
  AdminPlan,
  ClientCompanyMaster,
  ClientCompanyUser,
  CompanySubscription,
  GymBranchMaster,
  GymUser,
  Plan,
  PlatformInvoice,
  PlatformRevenueEntry
} from '../models/index.js';
import ErrorHandler from '../middlewares/errorMiddlewares.js';
import {
  DEFAULT_PLAN_FEATURES,
  computePlanDisplayPricing,
  syncCompanyRightsFromPlan
} from './platformPlanService.js';
import branchContextService from './branchContextService.js';
import { sendSystemEnvEmail } from '../utils/sendSystemEnvEmail.js';

const MS_PER_DAY = 1000 * 60 * 60 * 24;
const round2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

const addDays = (date, days) => {
  const d = new Date(date);
  d.setUTCDate(d.getUTCDate() + Number(days || 0));
  return d;
};

const normalizeLimit = (overrideVal, planVal) => {
  if (overrideVal !== undefined && overrideVal !== null && overrideVal !== '') {
    const n = Number(overrideVal);
    return Number.isNaN(n) || n < 0 ? null : n;
  }
  if (planVal === undefined || planVal === null || planVal === '' || Number(planVal) < 0) {
    return null;
  }
  return Number(planVal);
};

const buildUsageMetric = (used, limit) => ({
  used: Number(used || 0),
  limit,
  unlimited: limit === null,
  remaining: limit === null ? null : Math.max(0, limit - Number(used || 0)),
  exceeded: limit !== null && Number(used || 0) >= limit,
  percent: limit && limit > 0 ? Math.min(100, Math.round((Number(used || 0) / limit) * 100)) : 0
});

const generateSequentialNumber = async (Model, fieldName, prefix, transaction) => {
  const year = new Date().getFullYear();
  const fullPrefix = `${prefix}-${year}-`;
  const last = await Model.findOne({
    where: { [fieldName]: { [Op.like]: `${fullPrefix}%` } },
    order: [['id', 'DESC']],
    transaction
  });
  let seq = 1;
  if (last && last[fieldName]) {
    const tail = String(last[fieldName]).split('-').pop();
    const parsed = parseInt(tail, 10);
    if (!Number.isNaN(parsed)) seq = parsed + 1;
  }
  return `${fullPrefix}${String(seq).padStart(4, '0')}`;
};

/**
 * Evaluate live company subscription status, grace/expiry countdown, quotas, and live usage.
 */
export const evaluateCompanySubscription = async (companyOrId, { transaction = null } = {}) => {
  const company = typeof companyOrId === 'object' && companyOrId !== null
    ? (companyOrId.currentPlan
        ? companyOrId
        : await ClientCompanyMaster.findByPk(companyOrId.id, {
            include: [{ model: AdminPlan, as: 'currentPlan' }],
            transaction
          }))
    : await ClientCompanyMaster.findByPk(Number(companyOrId), {
        include: [{ model: AdminPlan, as: 'currentPlan' }],
        transaction
      });

  if (!company) {
    throw new ErrorHandler('Client company not found.', 404);
  }

  const companyId = company.id;
  const plan = company.currentPlan || (company.current_plan_id ? await AdminPlan.findByPk(company.current_plan_id, { transaction }) : null);
  const overrides = company.custom_quota_overrides && typeof company.custom_quota_overrides === 'object'
    ? company.custom_quota_overrides
    : {};

  const quotas = {
    branches: normalizeLimit(overrides.maxBranches, plan?.maxBranches),
    staffUsers: normalizeLimit(overrides.maxStaffUsers, plan?.maxStaffUsers),
    members: normalizeLimit(overrides.maxMembers, plan?.maxMembers),
    membershipPlans: normalizeLimit(overrides.maxMembershipPlans, plan?.maxMembershipPlans)
  };

  const features = {
    ...DEFAULT_PLAN_FEATURES,
    ...(plan?.featuresJson && typeof plan.featuresJson === 'object' ? plan.featuresJson : {})
  };

  const [branchesUsed, staffUsed, membersUsed, plansUsed] = await Promise.all([
    GymBranchMaster.count({
      where: { companyId, status: { [Op.ne]: 'deleted' } },
      transaction
    }),
    ClientCompanyUser.count({
      where: { companyId, status: true },
      transaction
    }),
    GymUser.count({
      where: { gymId: companyId, status: { [Op.ne]: 'inactive' } },
      transaction
    }),
    Plan.count({
      where: { gymId: companyId, isActive: true },
      transaction
    })
  ]);

  const usage = {
    branches: buildUsageMetric(branchesUsed, quotas.branches),
    staffUsers: buildUsageMetric(staffUsed, quotas.staffUsers),
    members: buildUsageMetric(membersUsed, quotas.members),
    membershipPlans: buildUsageMetric(plansUsed, quotas.membershipPlans)
  };

  const now = new Date();
  const rawStatus = company.subscription_status || 'active';
  const startDate = company.subscription_start_date ? new Date(company.subscription_start_date) : null;
  const expiryDate = company.subscription_expiry_date ? new Date(company.subscription_expiry_date) : null;
  const graceUntil = company.grace_until
    ? new Date(company.grace_until)
    : (expiryDate && plan?.graceDays ? addDays(expiryDate, plan.graceDays) : null);

  let effectiveStatus = rawStatus;
  let isLocked = false;
  let inGracePeriod = false;
  let isExpiringSoon = false;
  let daysRemaining = null;
  let graceDaysRemaining = 0;
  let daysOverdue = 0;
  let isLegacyUnassigned = false;

  if (company.status === 0 || company.status === false || rawStatus === 'suspended') {
    effectiveStatus = 'suspended';
    isLocked = true;
  } else if (rawStatus === 'pending_payment') {
    effectiveStatus = 'pending_payment';
    isLocked = true;
  } else if (!company.current_plan_id && !expiryDate && rawStatus === 'active') {
    // Legacy company created before SaaS billing enforcement: remains unlocked until Admin assigns a plan
    effectiveStatus = 'active';
    isLocked = false;
    isLegacyUnassigned = true;
  } else if (expiryDate) {
    if (now <= expiryDate) {
      effectiveStatus = rawStatus === 'trial' ? 'trial' : 'active';
      daysRemaining = Math.max(0, Math.ceil((expiryDate.getTime() - now.getTime()) / MS_PER_DAY));
      isExpiringSoon = daysRemaining <= 15;
    } else if (graceUntil && now <= graceUntil) {
      effectiveStatus = 'grace';
      inGracePeriod = true;
      daysRemaining = 0;
      graceDaysRemaining = Math.max(1, Math.ceil((graceUntil.getTime() - now.getTime()) / MS_PER_DAY));
      daysOverdue = Math.max(1, Math.floor((now.getTime() - expiryDate.getTime()) / MS_PER_DAY));
    } else {
      effectiveStatus = 'expired';
      isLocked = true;
      daysRemaining = 0;
      daysOverdue = Math.max(1, Math.ceil((now.getTime() - expiryDate.getTime()) / MS_PER_DAY));
    }
  } else if (rawStatus === 'expired') {
    effectiveStatus = 'expired';
    isLocked = true;
  }

  return {
    companyId,
    companyName: company.name,
    plan: plan
      ? {
          id: plan.id,
          code: plan.code,
          name: plan.name,
          tagline: plan.tagline,
          billingCycle: plan.billingCycle,
          duration: plan.duration,
          trialDays: plan.trialDays,
          graceDays: plan.graceDays,
          price: Number(plan.price),
          discountPercent: Number(plan.discountPercent || 0),
          taxPercent: Number(plan.taxPercent ?? 18),
          isTaxInclusive: Boolean(plan.isTaxInclusive),
          pricing: computePlanDisplayPricing(plan)
        }
      : null,
    effectiveStatus,
    rawStatus,
    startDate,
    expiryDate,
    graceUntil,
    trialEndsAt: company.trial_ends_at || null,
    daysRemaining,
    graceDaysRemaining,
    daysOverdue,
    isExpiringSoon,
    inGracePeriod,
    isLocked,
    requiresPayment: isLocked,
    isLegacyUnassigned,
    autoRenew: Boolean(company.auto_renew),
    rightsOverrideMode: company.rights_override_mode || 'plan_synced',
    customQuotaOverrides: overrides,
    features,
    quotas,
    usage
  };
};

/**
 * Enforce plan quota or feature lock for a resource (branches, staffUsers, members, membershipPlans).
 */
export const assertPlanQuota = async (companyId, resourceKey) => {
  if (!companyId) return null;
  const sub = await evaluateCompanySubscription(companyId);

  if (sub.isLegacyUnassigned && !sub.plan) {
    return sub;
  }

  if (sub.isLocked) {
    throw new ErrorHandler(
      `Your subscription is ${sub.effectiveStatus.replace('_', ' ')}. Please renew or activate a plan to continue.`,
      402,
      {
        code: 'SUBSCRIPTION_REQUIRED',
        requiresPayment: true,
        subscriptionStatus: sub.effectiveStatus,
        expiryDate: sub.expiryDate,
        upgradeUrl: '/my-plan'
      }
    );
  }

  if (resourceKey === 'branches' && sub.features?.allowMultiBranch === false && sub.usage.branches.used >= 1) {
    throw new ErrorHandler(
      `Your current plan (${sub.plan?.name || 'Starter'}) supports single-branch operations only. Upgrade to create additional branches.`,
      403,
      {
        code: 'PLAN_FEATURE_LOCKED',
        resource: 'branches',
        used: sub.usage.branches.used,
        limit: 1,
        planName: sub.plan?.name || 'Starter',
        upgradeUrl: '/my-plan'
      }
    );
  }

  const metric = sub.usage?.[resourceKey];
  if (metric && !metric.unlimited && metric.used >= metric.limit) {
    const labelMap = {
      branches: 'branches',
      staffUsers: 'staff users',
      members: 'gym members',
      membershipPlans: 'membership plans'
    };
    const label = labelMap[resourceKey] || resourceKey;
    throw new ErrorHandler(
      `Plan limit reached: ${metric.used}/${metric.limit} ${label} used on '${sub.plan?.name || 'Current Plan'}'. Please upgrade your plan to add more.`,
      403,
      {
        code: 'PLAN_QUOTA_EXCEEDED',
        resource: resourceKey,
        used: metric.used,
        limit: metric.limit,
        planName: sub.plan?.name || null,
        upgradeUrl: '/my-plan'
      }
    );
  }

  return sub;
};

/**
 * Compute transparent billing preview for assign / trial / renew / upgrade / downgrade / extend.
 */
export const calculateBillingPreview = async ({
  companyId,
  targetPlanId,
  actionType = 'renew',
  cycles = 1,
  manualDiscount = 0,
  customTaxPercent = null
}) => {
  const company = await ClientCompanyMaster.findByPk(companyId, {
    include: [{ model: AdminPlan, as: 'currentPlan' }]
  });
  if (!company) {
    throw new ErrorHandler('Client company not found.', 404);
  }

  const targetPlan = await AdminPlan.findByPk(targetPlanId);
  if (!targetPlan) {
    throw new ErrorHandler('Selected SaaS plan not found.', 404);
  }

  const normalizedAction = String(actionType || 'renew').toLowerCase();
  const safeCycles = Math.max(1, parseInt(cycles || 1, 10));
  const now = new Date();
  const currentSubState = await evaluateCompanySubscription(company);

  let startDate = new Date(now);
  let totalDays = Number(targetPlan.duration || 30) * safeCycles;

  if (normalizedAction === 'trial') {
    totalDays = Math.max(1, Number(targetPlan.trialDays || 14));
  } else if (
    normalizedAction === 'renew' &&
    company.current_plan_id === targetPlan.id &&
    company.subscription_expiry_date &&
    new Date(company.subscription_expiry_date) > now
  ) {
    // Stack validity from existing active expiry when renewing early
    startDate = new Date(company.subscription_expiry_date);
  }

  const endDate = addDays(startDate, totalDays);
  const graceDays = Math.max(0, Number(targetPlan.graceDays ?? 5));
  const graceUntil = addDays(endDate, graceDays);

  let baseAmount = normalizedAction === 'trial' ? 0 : round2(Number(targetPlan.price || 0) * safeCycles);
  let planDiscount = normalizedAction === 'trial'
    ? 0
    : round2(baseAmount * (Number(targetPlan.discountPercent || 0) / 100));
  let safeManualDiscount = normalizedAction === 'trial' ? 0 : Math.max(0, round2(manualDiscount));
  let prorationCredit = 0;

  // Prorated unused credit for Upgrade from an active paid plan
  if (
    normalizedAction === 'upgrade' &&
    currentSubState.plan &&
    currentSubState.daysRemaining > 0 &&
    currentSubState.rawStatus !== 'trial'
  ) {
    const lastPaidSub = await CompanySubscription.findOne({
      where: {
        companyId: company.id,
        status: 'active',
        paymentStatus: 'paid',
        amountPaid: { [Op.gt]: 0 }
      },
      order: [['id', 'DESC']]
    });

    const prevDuration = Math.max(1, Number(currentSubState.plan.duration || 30));
    const prevBasePaid = lastPaidSub ? Number(lastPaidSub.baseAmount) - Number(lastPaidSub.discountAmount) : Number(currentSubState.plan.price || 0);
    const rawCredit = round2((currentSubState.daysRemaining / prevDuration) * Math.max(0, prevBasePaid));
    const afterPlanDisc = Math.max(0, baseAmount - planDiscount - safeManualDiscount);
    prorationCredit = Math.min(rawCredit, afterPlanDisc);
  }

  const taxableSubtotal = Math.max(0, round2(baseAmount - planDiscount - safeManualDiscount - prorationCredit));
  const taxPercent = normalizedAction === 'trial'
    ? 0
    : Math.max(0, Number(customTaxPercent !== null && customTaxPercent !== undefined ? customTaxPercent : (targetPlan.taxPercent ?? 18)));

  let taxAmount = 0;
  let netPayable = taxableSubtotal;
  if (taxPercent > 0 && taxableSubtotal > 0) {
    if (targetPlan.isTaxInclusive) {
      taxAmount = round2(taxableSubtotal - taxableSubtotal / (1 + taxPercent / 100));
      netPayable = taxableSubtotal;
    } else {
      taxAmount = round2((taxableSubtotal * taxPercent) / 100);
      netPayable = round2(taxableSubtotal + taxAmount);
    }
  }

  // Quota downgrade warnings if target plan limits are lower than current live usage
  const quotaWarnings = [];
  const checkQuota = (key, label, targetLimit) => {
    if (targetLimit !== null && targetLimit !== undefined && Number(targetLimit) >= 0) {
      const used = currentSubState.usage[key]?.used || 0;
      if (used > Number(targetLimit)) {
        quotaWarnings.push(`Currently using ${used} ${label}, which exceeds '${targetPlan.name}' limit of ${targetLimit}.`);
      }
    }
  };
  checkQuota('branches', 'branches', targetPlan.maxBranches);
  checkQuota('staffUsers', 'staff users', targetPlan.maxStaffUsers);
  checkQuota('members', 'members', targetPlan.maxMembers);
  checkQuota('membershipPlans', 'membership plans', targetPlan.maxMembershipPlans);

  return {
    actionType: normalizedAction,
    cycles: safeCycles,
    totalDays,
    startDate,
    endDate,
    graceUntil,
    currentPlan: currentSubState.plan,
    targetPlan: {
      id: targetPlan.id,
      code: targetPlan.code,
      name: targetPlan.name,
      price: Number(targetPlan.price || 0),
      duration: targetPlan.duration,
      billingCycle: targetPlan.billingCycle,
      graceDays: targetPlan.graceDays,
      trialDays: targetPlan.trialDays,
      maxBranches: targetPlan.maxBranches,
      maxStaffUsers: targetPlan.maxStaffUsers,
      maxMembers: targetPlan.maxMembers,
      maxMembershipPlans: targetPlan.maxMembershipPlans,
      featuresJson: targetPlan.featuresJson
    },
    baseAmount,
    planDiscount,
    manualDiscount: safeManualDiscount,
    prorationCredit,
    subtotalAfterCredit: taxableSubtotal,
    taxPercent,
    isTaxInclusive: Boolean(targetPlan.isTaxInclusive),
    taxAmount,
    netPayable,
    quotaWarnings
  };
};

/**
 * Activate / Renew / Upgrade / Trial a company subscription inside a DB transaction.
 * Idempotent by paymentTransactionId / gatewayPaymentId so webhook + client verify never double-charge.
 */
export const activateSubscription = async ({
  companyId,
  targetPlanId,
  actionType = 'renew',
  cycles = 1,
  manualDiscount = 0,
  customTaxPercent = null,
  paymentMode = 'online_gateway',
  amountPaid = null,
  referenceNo = null,
  gatewayProvider = null,
  gatewayOrderId = null,
  gatewayPaymentId = null,
  paymentTransactionId = null,
  subscriptionId = null,
  notes = null,
  adminId = null,
  adminLabel = 'System',
  clientUserId = null,
  syncRights = true,
  forceSyncRights = false
}) => {
  // Fast idempotency check outside transaction
  if (paymentTransactionId) {
    const existingRev = await PlatformRevenueEntry.findOne({
      where: { paymentTransactionId, isVoided: false }
    });
    if (existingRev) {
      const existingSub = existingRev.subscriptionId ? await CompanySubscription.findByPk(existingRev.subscriptionId) : null;
      const existingInv = existingRev.invoiceId ? await PlatformInvoice.findByPk(existingRev.invoiceId) : null;
      return {
        alreadyProcessed: true,
        subscription: existingSub,
        invoice: existingInv,
        revenueEntry: existingRev,
        evaluation: await evaluateCompanySubscription(companyId)
      };
    }
  }

  const txResult = await sequelize.transaction(async (t) => {
    const company = await ClientCompanyMaster.findByPk(companyId, { transaction: t });
    if (!company) throw new ErrorHandler('Client company not found.', 404);

    const preview = await calculateBillingPreview({
      companyId,
      targetPlanId,
      actionType,
      cycles,
      manualDiscount,
      customTaxPercent
    });

    const isTrial = preview.actionType === 'trial';
    const resolvedPaid = isTrial
      ? 0
      : (amountPaid !== null && amountPaid !== undefined && amountPaid !== ''
          ? Math.max(0, round2(amountPaid))
          : preview.netPayable);
    const balanceDue = Math.max(0, round2(preview.netPayable - resolvedPaid));
    const paymentStatus = isTrial || preview.netPayable === 0
      ? 'paid'
      : (balanceDue <= 0.01 ? 'paid' : (resolvedPaid > 0 ? 'partial' : 'unpaid'));

    // Supersede existing active subscription rows
    await CompanySubscription.update(
      { status: 'superseded' },
      { where: { companyId: company.id, status: 'active' }, transaction: t }
    );

    let subRecord = null;
    if (subscriptionId) {
      subRecord = await CompanySubscription.findOne({
        where: { id: subscriptionId, companyId: company.id },
        transaction: t
      });
    }

    const subPayload = {
      companyId: company.id,
      adminPlanId: preview.targetPlan.id,
      previousPlanId: company.current_plan_id || null,
      actionType: preview.actionType,
      status: 'active',
      startDate: preview.startDate,
      endDate: preview.endDate,
      graceUntil: preview.graceUntil,
      baseAmount: preview.baseAmount,
      discountAmount: round2(preview.planDiscount + preview.manualDiscount),
      prorationCredit: preview.prorationCredit,
      taxPercent: preview.taxPercent,
      taxAmount: preview.taxAmount,
      netAmount: preview.netPayable,
      amountPaid: resolvedPaid,
      balanceDue,
      paymentStatus,
      paymentMode: isTrial ? 'trial' : paymentMode,
      gatewayProvider: gatewayProvider || null,
      gatewayOrderId: gatewayOrderId || null,
      gatewayPaymentId: gatewayPaymentId || null,
      transactionNo: referenceNo || gatewayPaymentId || null,
      planSnapshotJson: preview.targetPlan,
      notes: notes || null,
      createdByAdminId: adminId || null,
      createdByClientUserId: clientUserId || null
    };

    if (subRecord) {
      await subRecord.update(subPayload, { transaction: t });
    } else {
      subRecord = await CompanySubscription.create(subPayload, { transaction: t });
    }

    await company.update({
      current_plan_id: preview.targetPlan.id,
      subscription_status: isTrial ? 'trial' : 'active',
      subscription_start_date: preview.startDate,
      subscription_expiry_date: preview.endDate,
      grace_until: preview.graceUntil,
      trial_ends_at: isTrial ? preview.endDate : company.trial_ends_at,
      status: 1
    }, { transaction: t });

    let rightsSync = { skipped: true };
    if (syncRights) {
      rightsSync = await syncCompanyRightsFromPlan(company.id, preview.targetPlan.id, {
        force: forceSyncRights,
        transaction: t,
        skipCacheInvalidate: true
      });
    }

    let invoice = null;
    if (!isTrial && (preview.netPayable > 0 || resolvedPaid > 0)) {
      const invoiceNo = await generateSequentialNumber(PlatformInvoice, 'invoiceNo', 'INV-PL', t);
      const invoiceTypeMap = {
        new: 'subscription',
        renew: 'renewal',
        upgrade: 'upgrade',
        downgrade: 'downgrade',
        extend: 'subscription'
      };
      invoice = await PlatformInvoice.create({
        invoiceNo,
        companyId: company.id,
        subscriptionId: subRecord.id,
        invoiceType: invoiceTypeMap[preview.actionType] || 'subscription',
        subtotal: preview.baseAmount,
        discountAmount: round2(preview.planDiscount + preview.manualDiscount),
        prorationCredit: preview.prorationCredit,
        taxPercent: preview.taxPercent,
        taxAmount: preview.taxAmount,
        totalAmount: preview.netPayable,
        paidAmount: resolvedPaid,
        balanceDue,
        status: paymentStatus === 'paid' ? 'paid' : (paymentStatus === 'partial' ? 'partial' : 'issued'),
        issuedAt: new Date(),
        dueDate: preview.endDate,
        paidAt: resolvedPaid > 0 ? new Date() : null,
        paymentMode: paymentMode || null,
        referenceNo: referenceNo || gatewayPaymentId || null,
        lineItemsJson: [
          {
            description: `${preview.targetPlan.name} (${preview.actionType.toUpperCase()} - ${preview.totalDays} days)`,
            cycles: preview.cycles,
            unitPrice: preview.targetPlan.price,
            amount: preview.baseAmount
          }
        ],
        billingSnapshotJson: {
          companyName: company.name,
          companyEmail: company.email,
          companyPhone: company.mobile_no,
          companyAddress: company.address,
          planName: preview.targetPlan.name,
          planCode: preview.targetPlan.code,
          periodStart: preview.startDate,
          periodEnd: preview.endDate
        },
        notes: notes || null,
        createdBy: adminLabel
      }, { transaction: t });
    }

    let revenueEntry = null;
    if (resolvedPaid > 0) {
      const entryNo = await generateSequentialNumber(PlatformRevenueEntry, 'entryNo', 'REV', t);
      const entryTypeMap = {
        new: 'subscription_payment',
        renew: 'renewal_payment',
        upgrade: 'upgrade_payment',
        downgrade: 'subscription_payment',
        extend: 'subscription_payment'
      };
      // Proportional tax share if partial payment
      const paidTax = preview.netPayable > 0
        ? round2((preview.taxAmount * resolvedPaid) / preview.netPayable)
        : 0;
      revenueEntry = await PlatformRevenueEntry.create({
        entryNo,
        companyId: company.id,
        subscriptionId: subRecord.id,
        invoiceId: invoice ? invoice.id : null,
        paymentTransactionId: paymentTransactionId || null,
        entryType: entryTypeMap[preview.actionType] || 'subscription_payment',
        direction: 'credit',
        amount: resolvedPaid,
        taxAmount: paidTax,
        netRevenue: round2(resolvedPaid - paidTax),
        paymentMode: paymentMode || 'online_gateway',
        gatewayProvider: gatewayProvider || null,
        referenceNo: referenceNo || gatewayPaymentId || null,
        receivedAt: new Date(),
        notes: notes || `${preview.targetPlan.name} (${preview.actionType})`,
        recordedBy: adminLabel
      }, { transaction: t });
    }

    return {
      alreadyProcessed: false,
      subscription: subRecord,
      invoice,
      revenueEntry,
      rightsSync,
      preview
    };
  });

  if (!txResult.rightsSync?.skipped) {
    await branchContextService.invalidateBranchPermissionCache(Number(companyId));
  }

  return {
    ...txResult,
    evaluation: await evaluateCompanySubscription(companyId)
  };
};

/**
 * Assign a plan to a company in pending_payment state (so client sees SubscriptionOverlay to pay online),
 * or trigger trial / immediate paid activation.
 */
export const assignPlanToCompany = async ({
  companyId,
  planId,
  billingMode = 'trial', // 'trial' | 'paid' | 'pending_payment'
  cycles = 1,
  manualDiscount = 0,
  paymentMode = 'cash',
  amountPaid = null,
  referenceNo = null,
  notes = null,
  syncRights = true,
  forceSyncRights = false,
  adminId = null,
  adminLabel = 'Admin'
}) => {
  if (billingMode === 'trial') {
    return await activateSubscription({
      companyId,
      targetPlanId: planId,
      actionType: 'trial',
      cycles: 1,
      paymentMode: 'trial',
      amountPaid: 0,
      notes: notes || 'Assigned trial period by Admin',
      adminId,
      adminLabel,
      syncRights,
      forceSyncRights
    });
  }

  if (billingMode === 'paid') {
    return await activateSubscription({
      companyId,
      targetPlanId: planId,
      actionType: 'new',
      cycles,
      manualDiscount,
      paymentMode,
      amountPaid,
      referenceNo,
      notes: notes || 'Assigned and paid upfront',
      adminId,
      adminLabel,
      syncRights,
      forceSyncRights
    });
  }

  // billingMode === 'pending_payment': assign plan & rights, lock until client pays
  const result = await sequelize.transaction(async (t) => {
    const company = await ClientCompanyMaster.findByPk(companyId, { transaction: t });
    if (!company) throw new ErrorHandler('Client company not found.', 404);
    const preview = await calculateBillingPreview({
      companyId,
      targetPlanId: planId,
      actionType: 'new',
      cycles,
      manualDiscount
    });

    await CompanySubscription.update(
      { status: 'cancelled' },
      { where: { companyId: company.id, status: 'pending' }, transaction: t }
    );

    const subRecord = await CompanySubscription.create({
      companyId: company.id,
      adminPlanId: preview.targetPlan.id,
      previousPlanId: company.current_plan_id || null,
      actionType: 'new',
      status: 'pending',
      startDate: preview.startDate,
      endDate: preview.endDate,
      graceUntil: preview.graceUntil,
      baseAmount: preview.baseAmount,
      discountAmount: round2(preview.planDiscount + preview.manualDiscount),
      prorationCredit: 0,
      taxPercent: preview.taxPercent,
      taxAmount: preview.taxAmount,
      netAmount: preview.netPayable,
      amountPaid: 0,
      balanceDue: preview.netPayable,
      paymentStatus: 'unpaid',
      planSnapshotJson: preview.targetPlan,
      notes: notes || 'Assigned pending client online payment',
      createdByAdminId: adminId || null
    }, { transaction: t });

    const invoiceNo = await generateSequentialNumber(PlatformInvoice, 'invoiceNo', 'INV-PL', t);
    const invoice = await PlatformInvoice.create({
      invoiceNo,
      companyId: company.id,
      subscriptionId: subRecord.id,
      invoiceType: 'subscription',
      subtotal: preview.baseAmount,
      discountAmount: round2(preview.planDiscount + preview.manualDiscount),
      prorationCredit: 0,
      taxPercent: preview.taxPercent,
      taxAmount: preview.taxAmount,
      totalAmount: preview.netPayable,
      paidAmount: 0,
      balanceDue: preview.netPayable,
      status: 'issued',
      issuedAt: new Date(),
      dueDate: addDays(new Date(), 7),
      lineItemsJson: [
        {
          description: `${preview.targetPlan.name} (${preview.totalDays} days)`,
          cycles: preview.cycles,
          unitPrice: preview.targetPlan.price,
          amount: preview.baseAmount
        }
      ],
      billingSnapshotJson: {
        companyName: company.name,
        companyEmail: company.email,
        planName: preview.targetPlan.name,
        planCode: preview.targetPlan.code
      },
      notes: notes || 'Awaiting client payment',
      createdBy: adminLabel
    }, { transaction: t });

    await company.update({
      current_plan_id: preview.targetPlan.id,
      subscription_status: 'pending_payment',
      subscription_start_date: null,
      subscription_expiry_date: null,
      grace_until: null,
      status: 1
    }, { transaction: t });

    let rightsSync = { skipped: true };
    if (syncRights) {
      rightsSync = await syncCompanyRightsFromPlan(company.id, preview.targetPlan.id, {
        force: forceSyncRights,
        transaction: t,
        skipCacheInvalidate: true
      });
    }

    return { subscription: subRecord, invoice, rightsSync, preview };
  });

  if (!result.rightsSync?.skipped) {
    await branchContextService.invalidateBranchPermissionCache(Number(companyId));
  }

  return {
    ...result,
    evaluation: await evaluateCompanySubscription(companyId)
  };
};

/**
 * Extend expiry date or grace period without changing plan.
 */
export const extendSubscriptionDays = async ({ companyId, extendDays = 0, extendGraceDays = 0, notes = null, adminId = null }) => {
  const company = await ClientCompanyMaster.findByPk(companyId);
  if (!company) throw new ErrorHandler('Client company not found.', 404);

  const now = new Date();
  const baseExpiry = company.subscription_expiry_date && new Date(company.subscription_expiry_date) > now
    ? new Date(company.subscription_expiry_date)
    : now;

  const newExpiry = Number(extendDays) !== 0 ? addDays(baseExpiry, Number(extendDays)) : (company.subscription_expiry_date || now);
  let newGrace = company.grace_until ? new Date(company.grace_until) : null;
  if (Number(extendGraceDays) > 0) {
    const graceBase = newGrace && newGrace > newExpiry ? newGrace : newExpiry;
    newGrace = addDays(graceBase, Number(extendGraceDays));
  } else if (Number(extendDays) > 0 && newGrace) {
    newGrace = addDays(newGrace, Number(extendDays));
  }

  await company.update({
    subscription_expiry_date: newExpiry,
    grace_until: newGrace,
    subscription_status: newExpiry > now ? (company.subscription_status === 'trial' ? 'trial' : 'active') : company.subscription_status,
    status: 1
  });

  if (company.current_plan_id) {
    await CompanySubscription.create({
      companyId: company.id,
      adminPlanId: company.current_plan_id,
      actionType: 'extend',
      status: 'active',
      startDate: now,
      endDate: newExpiry,
      graceUntil: newGrace,
      baseAmount: 0,
      netAmount: 0,
      amountPaid: 0,
      balanceDue: 0,
      paymentStatus: 'paid',
      paymentMode: 'adjustment',
      notes: notes || `Admin extended by ${extendDays}d / grace +${extendGraceDays}d`,
      createdByAdminId: adminId || null
    });
  }

  return await evaluateCompanySubscription(company.id);
};

export const updateQuotaOverrides = async (companyId, overrides = {}) => {
  const company = await ClientCompanyMaster.findByPk(companyId);
  if (!company) throw new ErrorHandler('Client company not found.', 404);

  const sanitize = (v) => (v === undefined || v === null || v === '' ? null : (Number(v) < 0 ? -1 : parseInt(v, 10)));
  const nextOverrides = {
    maxBranches: sanitize(overrides.maxBranches),
    maxStaffUsers: sanitize(overrides.maxStaffUsers),
    maxMembers: sanitize(overrides.maxMembers),
    maxMembershipPlans: sanitize(overrides.maxMembershipPlans)
  };
  Object.keys(nextOverrides).forEach((k) => {
    if (nextOverrides[k] === null) delete nextOverrides[k];
  });

  await company.update({ custom_quota_overrides: nextOverrides });
  return await evaluateCompanySubscription(company.id);
};

export const updateCompanySubscriptionStatus = async (companyId, status) => {
  const company = await ClientCompanyMaster.findByPk(companyId);
  if (!company) throw new ErrorHandler('Client company not found.', 404);

  const allowed = ['active', 'trial', 'grace', 'expired', 'pending_payment', 'suspended'];
  if (!allowed.includes(status)) {
    throw new ErrorHandler(`Invalid status '${status}'.`, 400);
  }

  await company.update({
    subscription_status: status,
    status: status === 'suspended' ? 0 : 1
  });
  return await evaluateCompanySubscription(company.id);
};

export const sendExpiryReminderEmail = async (companyId, customMessage = null) => {
  const sub = await evaluateCompanySubscription(companyId);
  const company = await ClientCompanyMaster.findByPk(companyId);
  if (!company?.email) {
    throw new ErrorHandler('Company does not have a registered email address.', 400);
  }

  const expiryStr = sub.expiryDate ? new Date(sub.expiryDate).toLocaleDateString('en-IN') : 'N/A';
  const subject = sub.isLocked
    ? `Action Required: Subscription ${sub.effectiveStatus.toUpperCase()} for ${company.name}`
    : `Subscription Reminder: ${company.name} (${sub.daysRemaining ?? 0} days left)`;

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px;">
      <h2 style="color: #0f172a; margin-bottom: 8px;">AI GymOS Partner Billing Notice</h2>
      <p style="color: #475569; font-size: 14px;">Hello <strong>${company.name}</strong>,</p>
      <p style="color: #475569; font-size: 14px;">
        ${customMessage || `Your SaaS subscription (${sub.plan?.name || 'Active Plan'}) status is currently <strong>${sub.effectiveStatus.toUpperCase()}</strong> with expiry date <strong>${expiryStr}</strong>.`}
      </p>
      <p style="color: #475569; font-size: 14px;">Please visit <strong>My Plan & Billing</strong> in your Partner Portal to renew or upgrade uninterrupted access.</p>
    </div>
  `;

  try {
    return await sendSystemEnvEmail({ to: company.email, subject, html });
  } catch (err) {
    return {
      success: false,
      queuedFallback: true,
      warning: `SMTP dispatch warning: ${err.message}`,
      recipient: company.email
    };
  }
};

import crypto from "crypto";
import { Op } from "sequelize";
import { sequelize } from "../database/db.js";
import ErrorHandler from "../middlewares/errorMiddlewares.js";
import {
  User,
  Plan,
  UserPlan,
  Gym,
  GymMaster,
  GymUser,
  GymBranchMaster,
  UserGymMapping,
  ClientCompanyMaster,
  AuditLog,
  WalletTransaction,
  GymPlanRevenue
} from "../models/index.js";
import {
  BillingInvoice,
  BillingInvoiceItem,
  MemberMembership,
  MembershipRenewal,
  PaymentReceipt,
  PaymentAllocation,
  PaymentRefund,
  FinancialTaxMaster,
  MembershipPlanChange
} from "../models/financial_associations.js";
import taxMasterService from "./taxMasterService.js";
import financialLedgerService from "./financialLedgerService.js";
import branchContextService from "./branchContextService.js";
import { sendNotification } from "./notification.service.js";
import { sendEmail } from "../utils/sendEmail.js";
import {
  round2,
  calculatePlanValidityDays,
  calculatePlanNetPrice,
  computeRemainingDays
} from "../utils/planValidityHelper.js";

const VALID_CHANGE_TYPES = ["ASSIGN", "RENEW", "UPGRADE", "DOWNGRADE"];
const VALID_EXECUTION_MODES = ["IMMEDIATE", "SCHEDULED"];
const VALID_EXCESS_HANDLINGS = ["EXTRA_DAYS", "CREDIT_NOTE", "REFUND", "NONE"];
const VALID_PAYMENT_STATUSES = ["PAID", "PARTIAL", "UNPAID", "WAIVED"];
const VALID_PAYMENT_MODES = ["CASH", "UPI", "CARD", "BANK_TRANSFER", "CHEQUE", "WAIVED"];

const parseDateInput = (value, fallbackNow = new Date()) => {
  if (!value) return new Date(fallbackNow);
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? new Date(fallbackNow) : value;
  const str = String(value).trim();
  const todayStr = fallbackNow.toISOString().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    if (str === todayStr) return new Date(fallbackNow);
    return new Date(`${str}T00:00:00.000Z`);
  }
  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) {
    throw new ErrorHandler("Invalid date format supplied.", 400);
  }
  return parsed;
};

/**
 * Resolve a safe users(id) reference for FK columns like received_by and created_by.
 * ClientCompanyUser IDs live in client_company_user and can collide with or miss users(id).
 */
const resolveValidUsersTableId = async (actor, transaction = null) => {
  if (!actor) return null;
  if (actor.companyId || actor.isCompanyOwner !== undefined) {
    if (actor.email) {
      const matched = await User.findOne({
        where: { email: String(actor.email).trim().toLowerCase(), isDeleted: false },
        attributes: ["id"],
        transaction
      });
      if (matched) return matched.id;
    }
    return null;
  }
  if (actor.id) {
    const matched = await User.findByPk(actor.id, { attributes: ["id"], transaction });
    if (matched) return matched.id;
  }
  return null;
};

/**
 * Resolve gym record from Gym / GymMaster / ClientCompanyMaster.
 */
const resolveGymContext = async (gymId, transaction = null) => {
  const gId = Number(gymId);
  if (!gId) throw new ErrorHandler("Gym ID is required.", 400);

  const [gym, gymMaster, company] = await Promise.all([
    Gym.findByPk(gId, { transaction }),
    GymMaster.findByPk(gId, { transaction }),
    ClientCompanyMaster.findByPk(gId, { transaction })
  ]);

  if (!gym && !gymMaster && !company) {
    throw new ErrorHandler("Gym / Facility not found.", 404);
  }

  return {
    id: gId,
    name: gym?.name || gymMaster?.gymName || company?.name || `Gym #${gId}`,
    ownerId: gym?.ownerId || gymMaster?.ownerId || null,
    clientId: gym?.clientId || gymMaster?.id || gId,
    hasGymRow: Boolean(gym),
    hasGymMasterRow: Boolean(gymMaster)
  };
};

class MemberPlanLifecycleService {
  /**
   * Expire stale active user_plans where maxExpiryDate < now.
   */
  async markExpiredUserPlans(memberId, gymId, transaction = null) {
    const now = new Date();
    await UserPlan.update(
      { isExpired: true },
      {
        where: {
          userId: Number(memberId),
          gymId: Number(gymId),
          isExpired: false,
          maxExpiryDate: { [Op.lt]: now }
        },
        transaction
      }
    );
  }

  /**
   * Activate any scheduled plan changes whose effective_date <= now.
   * Can be scoped to (gymId, memberId) for lazy activation or run globally by cron.
   */
  async activateDueScheduledPlans({ gymId = null, memberId = null } = {}) {
    const now = new Date();
    const where = {
      status: "SCHEDULED",
      effectiveDate: { [Op.lte]: now }
    };
    if (gymId) where.gymId = Number(gymId);
    if (memberId) where.memberId = Number(memberId);

    const dueChanges = await MembershipPlanChange.findAll({
      where,
      order: [["effectiveDate", "ASC"], ["id", "ASC"]]
    });

    const results = [];
    for (const scheduled of dueChanges) {
      try {
        const activated = await sequelize.transaction(async (t) => {
          const lockedChange = await MembershipPlanChange.findByPk(scheduled.id, {
            transaction: t,
            lock: t.LOCK.UPDATE
          });
          if (!lockedChange || lockedChange.status !== "SCHEDULED") return null;

          const targetPlan = await Plan.findByPk(lockedChange.toPlanId, { transaction: t });
          if (!targetPlan) {
            await lockedChange.update({ status: "FAILED", reason: "Target plan no longer exists" }, { transaction: t });
            return null;
          }

          // Expire any currently active user_plans for this member + gym first (partial unique index safety)
          const existingActives = await UserPlan.findAll({
            where: {
              userId: lockedChange.memberId,
              gymId: lockedChange.gymId,
              isExpired: false
            },
            transaction: t,
            lock: t.LOCK.UPDATE
          });

          for (const oldPlan of existingActives) {
            const meta = oldPlan.metadata || {};
            oldPlan.isExpired = true;
            oldPlan.metadata = {
              ...meta,
              closedReason: lockedChange.changeType,
              closedAt: now.toISOString(),
              replacedByPlanChangeId: lockedChange.id
            };
            await oldPlan.save({ transaction: t });
          }

          const validityDays = Math.max(
            1,
            calculatePlanValidityDays(targetPlan) + Number(lockedChange.extraDaysGranted || 0)
          );
          const startDate = new Date(lockedChange.effectiveDate);
          const endDate = new Date(lockedChange.newExpiryDate);
          const totalAmount = Number(lockedChange.netPayable || 0);

          const newUserPlan = await UserPlan.create(
            {
              userId: lockedChange.memberId,
              gymId: lockedChange.gymId,
              branchId: lockedChange.branchId || targetPlan.branchId || null,
              planId: targetPlan.id,
              perDayCost: validityDays > 0 ? round2(totalAmount / validityDays) : 0,
              planDuration: validityDays,
              amountDeducted: totalAmount,
              purchaseDate: startDate,
              usedDays: 0,
              totalDays: validityDays,
              maxExpiryDate: endDate,
              isExpired: endDate < now,
              metadata: {
                assignedBy: lockedChange.performedBy,
                performedByName: lockedChange.performedByName,
                planName: targetPlan.name,
                planType: targetPlan.planType,
                changeType: lockedChange.changeType,
                planChangeId: lockedChange.id,
                activatedFromScheduled: true
              }
            },
            { transaction: t }
          );

          // Update old active MemberMembership and activate scheduled one
          await MemberMembership.update(
            { status: lockedChange.changeType === "DOWNGRADE" ? "DOWNGRADED" : "UPGRADED" },
            {
              where: {
                gymId: lockedChange.gymId,
                memberId: lockedChange.memberId,
                status: "ACTIVE"
              },
              transaction: t
            }
          );

          const scheduledMembership = await MemberMembership.findOne({
            where: {
              gymId: lockedChange.gymId,
              memberId: lockedChange.memberId,
              planId: targetPlan.id,
              status: "SCHEDULED"
            },
            order: [["id", "DESC"]],
            transaction: t
          });

          if (scheduledMembership) {
            await scheduledMembership.update(
              {
                status: "ACTIVE",
                legacyUserPlanId: newUserPlan.id
              },
              { transaction: t }
            );
          } else {
            await MemberMembership.create(
              {
                gymId: lockedChange.gymId,
                branchId: lockedChange.branchId || targetPlan.branchId || null,
                memberId: lockedChange.memberId,
                planId: targetPlan.id,
                invoiceId: lockedChange.invoiceId,
                purchaseDate: startDate,
                startDate,
                endDate,
                amount: totalAmount.toFixed(2),
                amountPaid: Number(lockedChange.amountCollected || 0).toFixed(2),
                status: "ACTIVE",
                autoRenew: false,
                legacyUserPlanId: newUserPlan.id
              },
              { transaction: t }
            );
          }

          await lockedChange.update(
            {
              status: "COMPLETED",
              toUserPlanId: newUserPlan.id,
              executedAt: now
            },
            { transaction: t }
          );

          return { change: lockedChange, userPlan: newUserPlan, plan: targetPlan };
        });

        if (activated) {
          results.push(activated);
          sendNotification({
            companyId: activated.change.gymId,
            memberId: activated.change.memberId,
            notificationType: "MEMBERSHIP_PLAN_CHANGED",
            actionType: "MEMBERSHIP",
            actionReferenceId: activated.userPlan.id,
            idempotencyKey: `SCHED_ACTIVATE_${activated.change.id}`,
            variables: {
              action_label: activated.change.changeType === "DOWNGRADE" ? "switched" : "upgraded",
              plan_name: activated.plan.name,
              expiry_date: new Date(activated.userPlan.maxExpiryDate).toLocaleDateString()
            }
          }).catch(() => {});
        }
      } catch (err) {
        console.error(`Failed to activate scheduled plan change #${scheduled.id}:`, err.message);
      }
    }

    return results;
  }

  /**
   * Fetch member's complete membership lifecycle summary for Member Master UI & modal.
   */
  async getMemberPlanSummary(gymId, memberId) {
    const gId = Number(gymId);
    const mId = Number(memberId);

    const member = await User.findOne({
      where: { id: mId, isDeleted: false },
      attributes: ["id", "name", "email", "phone", "profile_picture"]
    });
    if (!member) throw new ErrorHandler("Member not found.", 404);

    await this.activateDueScheduledPlans({ gymId: gId, memberId: mId });
    await this.markExpiredUserPlans(mId, gId);

    const now = new Date();
    const gymMembership = await GymUser.findOne({
      where: { userId: mId, gymId: gId },
      include: [{ model: GymBranchMaster, as: "branch", attributes: ["id", "branchCode", "branchName"], required: false }]
    });
    const latestUserPlan = await UserPlan.findOne({
      where: { userId: mId, gymId: gId },
      include: [{ model: Plan, as: "plan" }],
      order: [["isExpired", "ASC"], ["maxExpiryDate", "DESC"], ["id", "DESC"]]
    });

    const resolvedBranchId = gymMembership?.branchId || latestUserPlan?.branchId || null;

    const [
      scheduledChange,
      history,
      gymPlans,
      taxBundle,
      dueInvoiceStats,
      pendingCashCount
    ] = await Promise.all([
      MembershipPlanChange.findOne({
        where: { memberId: mId, gymId: gId, status: "SCHEDULED" },
        include: [
          { model: Plan, as: "fromPlan", attributes: ["id", "name", "price", "discountPercent", "validity", "planType"] },
          { model: Plan, as: "toPlan", attributes: ["id", "name", "price", "discountPercent", "validity", "planType"] },
          { model: BillingInvoice, as: "invoice", attributes: ["id", "invoiceNo", "status", "totalAmount", "dueAmount"] }
        ],
        order: [["id", "DESC"]]
      }),
      MembershipPlanChange.findAll({
        where: { memberId: mId, gymId: gId },
        include: [
          { model: Plan, as: "fromPlan", attributes: ["id", "name", "price"] },
          { model: Plan, as: "toPlan", attributes: ["id", "name", "price"] },
          { model: BillingInvoice, as: "invoice", attributes: ["id", "invoiceNo", "status", "totalAmount", "paidAmount", "dueAmount"] },
          { model: PaymentReceipt, as: "receipt", attributes: ["id", "receiptNo", "paymentMode", "amount"] }
        ],
        order: [["createdAt", "DESC"], ["id", "DESC"]],
        limit: 20
      }),
      Plan.findAll({
        where: {
          gymId: gId,
          isActive: true,
          ...(resolvedBranchId ? { branchId: resolvedBranchId } : {})
        },
        order: [["price", "ASC"], ["id", "ASC"]]
      }),
      taxMasterService.getActiveTaxes(gId, "MEMBERSHIP"),
      sequelize.query(
        `SELECT COUNT(*) AS due_count, COALESCE(SUM(due_amount), 0) AS total_due
         FROM billing_invoices
         WHERE gym_id = :gymId AND member_id = :memberId AND due_amount > 0 AND status != 'CANCELLED'`,
        { replacements: { gymId: gId, memberId: mId }, type: sequelize.QueryTypes.SELECT }
      ),
      WalletTransaction.count({
        where: {
          userId: mId,
          status: "Pending Approval",
          "metadata.gymId": gId
        }
      }).catch(() => 0)
    ]);

    let currentPlanSummary = null;
    if (latestUserPlan) {
      const isExpired =
        Boolean(latestUserPlan.isExpired) ||
        (latestUserPlan.maxExpiryDate && new Date(latestUserPlan.maxExpiryDate) < now);
      const remainingDays = isExpired
        ? 0
        : computeRemainingDays(latestUserPlan.maxExpiryDate, latestUserPlan.totalDays, now);
      const totalDays = Math.max(1, Number(latestUserPlan.totalDays || calculatePlanValidityDays(latestUserPlan.plan)));
      const amountPaid = Math.max(0, Number(latestUserPlan.amountDeducted || 0));
      const unusedCredit = !isExpired && remainingDays > 0 && amountPaid > 0
        ? round2((remainingDays / totalDays) * amountPaid)
        : 0;

      currentPlanSummary = {
        userPlanId: latestUserPlan.id,
        planId: latestUserPlan.planId,
        planName: latestUserPlan.plan?.name || latestUserPlan.metadata?.planName || "Membership Plan",
        planType: latestUserPlan.plan?.planType || latestUserPlan.metadata?.planType || "monthly",
        planPrice: latestUserPlan.plan ? Number(latestUserPlan.plan.price || 0) : amountPaid,
        planNetPrice: latestUserPlan.plan ? calculatePlanNetPrice(latestUserPlan.plan) : amountPaid,
        validityDays: latestUserPlan.plan ? calculatePlanValidityDays(latestUserPlan.plan) : totalDays,
        purchaseDate: latestUserPlan.purchaseDate,
        expiryDate: latestUserPlan.maxExpiryDate,
        totalDays: latestUserPlan.totalDays,
        usedDays: latestUserPlan.usedDays,
        remainingDays,
        amountDeducted: amountPaid,
        unusedCredit,
        isActive: !isExpired,
        isExpired,
        isExpiringSoon: !isExpired && remainingDays <= 7
      };
    }

    return {
      member: {
        id: member.id,
        name: member.name,
        email: member.email,
        phone: member.phone,
        status: gymMembership?.status || "active",
        branchId: resolvedBranchId,
        branchName: gymMembership?.branch?.branchName || null,
        branchCode: gymMembership?.branch?.branchCode || null
      },
      currentPlan: currentPlanSummary,
      scheduledChange: scheduledChange || null,
      history,
      plans: gymPlans.map((p) => ({
        ...p.toJSON(),
        validityDays: calculatePlanValidityDays(p),
        netPrice: calculatePlanNetPrice(p)
      })),
      taxes: taxBundle.taxes,
      defaultTax: taxBundle.defaultTax,
      unpaidInvoicesCount: parseInt(dueInvoiceStats?.[0]?.due_count || "0", 10),
      totalUnpaidDue: round2(dueInvoiceStats?.[0]?.total_due || 0),
      pendingCashApprovals: pendingCashCount
    };
  }

  /**
   * Internal pure calculation engine used by both previewPlanAction and executePlanLifecycleAction.
   */
  async computeLifecyclePlanPricing({ gymId, memberId, payload, transaction = null }) {
    const gId = Number(gymId);
    const mId = Number(memberId);
    const now = new Date();

    const changeType = String(payload.actionType || payload.changeType || "RENEW").trim().toUpperCase();
    if (!VALID_CHANGE_TYPES.includes(changeType)) {
      throw new ErrorHandler(`Invalid actionType. Allowed: ${VALID_CHANGE_TYPES.join(", ")}`, 400);
    }

    const latestUserPlan = await UserPlan.findOne({
      where: { userId: mId, gymId: gId },
      include: [{ model: Plan, as: "plan" }],
      order: [["isExpired", "ASC"], ["maxExpiryDate", "DESC"], ["id", "DESC"]],
      transaction,
      lock: transaction ? { level: transaction.LOCK.UPDATE, of: UserPlan } : undefined
    });

    const activePlan =
      latestUserPlan &&
      !latestUserPlan.isExpired &&
      (!latestUserPlan.maxExpiryDate || new Date(latestUserPlan.maxExpiryDate) >= now)
        ? latestUserPlan
        : null;

    const resolvedTargetPlanId = Number(payload.targetPlanId || payload.planId || activePlan?.planId || latestUserPlan?.planId || 0);
    if (!resolvedTargetPlanId) {
      throw new ErrorHandler("Target membership plan is required.", 400);
    }

    const targetPlan = await Plan.findOne({
      where: { id: resolvedTargetPlanId, gymId: gId },
      transaction
    });
    if (!targetPlan) {
      throw new ErrorHandler("Selected membership plan not found for this gym.", 404);
    }
    if (!targetPlan.isActive) {
      throw new ErrorHandler("Selected membership plan is inactive. Please select an active plan.", 400);
    }

    const gymMembershipRecord = await GymUser.findOne({
      where: { userId: mId, gymId: gId },
      transaction
    });
    let memberBranchId = gymMembershipRecord?.branchId || activePlan?.branchId || latestUserPlan?.branchId || null;
    if (!memberBranchId) {
      const fallbackBranch = await branchContextService.ensureDefaultMainBranch(gId, transaction);
      memberBranchId = fallbackBranch?.id || targetPlan.branchId || null;
    }

    if (targetPlan.branchId && memberBranchId && Number(targetPlan.branchId) !== Number(memberBranchId)) {
      throw new ErrorHandler(
        "Selected plan belongs to a different branch. Transfer the member to that branch first or select a plan from their home branch.",
        400
      );
    }

    // Validate plan transition rules
    if (changeType === "RENEW" && activePlan && Number(activePlan.planId) !== Number(targetPlan.id)) {
      throw new ErrorHandler("Member has an active plan. Use Upgrade or Downgrade to switch to a different plan.", 400);
    }
    if ((changeType === "UPGRADE" || changeType === "DOWNGRADE") && activePlan && Number(activePlan.planId) === Number(targetPlan.id)) {
      throw new ErrorHandler("Target plan must be different from the member's current active plan.", 400);
    }

    // Execution Mode
    let executionMode = payload.executionMode
      ? String(payload.executionMode).trim().toUpperCase()
      : (changeType === "DOWNGRADE" && activePlan ? "SCHEDULED" : "IMMEDIATE");

    if (!VALID_EXECUTION_MODES.includes(executionMode)) {
      throw new ErrorHandler(`Invalid executionMode. Allowed: ${VALID_EXECUTION_MODES.join(", ")}`, 400);
    }
    if (changeType === "RENEW" || !activePlan) {
      executionMode = "IMMEDIATE";
    }

    const cycles = changeType === "RENEW" ? Math.min(12, Math.max(1, parseInt(payload.cycles || "1", 10) || 1)) : 1;
    const baseValidityDays = calculatePlanValidityDays(targetPlan);
    let totalNewValidityDays = baseValidityDays * cycles;

    // Dates
    let effectiveDate;
    let previousExpiryDate = activePlan?.maxExpiryDate
      ? new Date(activePlan.maxExpiryDate)
      : (latestUserPlan?.maxExpiryDate ? new Date(latestUserPlan.maxExpiryDate) : null);

    if (changeType === "RENEW" && activePlan) {
      effectiveDate = new Date(activePlan.maxExpiryDate);
    } else if (executionMode === "SCHEDULED" && activePlan) {
      effectiveDate = new Date(activePlan.maxExpiryDate);
    } else {
      effectiveDate = parseDateInput(payload.startDate, now);
    }

    let newExpiryDate = new Date(effectiveDate.getTime() + totalNewValidityDays * 86400000);

    // Optional manual custom expiry override (primarily for Renew)
    let customExpiryUsed = false;
    if (payload.customExpiryDate) {
      const customExp = parseDateInput(payload.customExpiryDate, now);
      if (customExp <= effectiveDate) {
        throw new ErrorHandler("Custom expiry date must be later than the effective start date.", 400);
      }
      newExpiryDate = customExp;
      totalNewValidityDays = Math.max(1, Math.ceil((newExpiryDate.getTime() - effectiveDate.getTime()) / 86400000));
      customExpiryUsed = true;
    }

    // Proration credit calculation (Immediate Upgrade / Downgrade with active plan)
    const remainingDaysSnapshot = activePlan
      ? computeRemainingDays(activePlan.maxExpiryDate, activePlan.totalDays, now)
      : 0;

    let prorationCredit = 0;
    const shouldApplyProration =
      Boolean(activePlan) &&
      executionMode === "IMMEDIATE" &&
      (changeType === "UPGRADE" || changeType === "DOWNGRADE") &&
      payload.applyProration !== false;

    if (shouldApplyProration && remainingDaysSnapshot > 0) {
      const oldPaid = Math.max(0, Number(activePlan.amountDeducted || 0));
      const oldTotalDays = Math.max(
        1,
        Number(activePlan.totalDays || (activePlan.plan ? calculatePlanValidityDays(activePlan.plan) : 30))
      );
      if (oldPaid > 0) {
        prorationCredit = Math.min(oldPaid, round2((remainingDaysSnapshot / oldTotalDays) * oldPaid));
      }
    }

    // Pricing & Discounts
    const planUnitPrice = round2(Number(targetPlan.price || 0));
    const planBasePrice = round2(planUnitPrice * cycles);
    const planNetUnit = calculatePlanNetPrice(targetPlan);
    const planAfterBuiltInDiscount = round2(planNetUnit * cycles);
    const planDiscount = round2(planBasePrice - planAfterBuiltInDiscount);

    const excessHandling = VALID_EXCESS_HANDLINGS.includes(String(payload.excessHandling || "EXTRA_DAYS").toUpperCase())
      ? String(payload.excessHandling || "EXTRA_DAYS").toUpperCase()
      : "EXTRA_DAYS";

    const rawAfterProration = round2(planAfterBuiltInDiscount - prorationCredit);
    let excessCredit = 0;
    let extraDaysGranted = 0;
    let grossAfterProration = rawAfterProration;

    if (rawAfterProration < 0) {
      excessCredit = round2(Math.abs(rawAfterProration));
      grossAfterProration = 0;

      if (excessHandling === "EXTRA_DAYS" && !customExpiryUsed) {
        const dailyRate = planNetUnit / Math.max(1, baseValidityDays);
        if (dailyRate > 0) {
          extraDaysGranted = Math.floor(excessCredit / dailyRate);
          if (extraDaysGranted > 0) {
            totalNewValidityDays += extraDaysGranted;
            newExpiryDate = new Date(newExpiryDate.getTime() + extraDaysGranted * 86400000);
          }
        }
      }
    }

    const prorationCreditApplied = round2(prorationCredit - excessCredit);

    // Payment Status & Manual Discount
    const paymentStatus = String(payload.paymentStatus || "PAID").trim().toUpperCase();
    if (!VALID_PAYMENT_STATUSES.includes(paymentStatus)) {
      throw new ErrorHandler(`Invalid paymentStatus. Allowed: ${VALID_PAYMENT_STATUSES.join(", ")}`, 400);
    }

    const discountType = String(payload.discountType || "FLAT").trim().toUpperCase();
    const rawManualDiscount = Math.max(0, Number(payload.manualDiscount || 0));
    if (!Number.isFinite(rawManualDiscount)) {
      throw new ErrorHandler("Manual discount must be a valid number.", 400);
    }

    let manualDiscount = 0;
    if (paymentStatus === "WAIVED") {
      manualDiscount = grossAfterProration;
    } else if (discountType === "PERCENT") {
      if (rawManualDiscount > 100) {
        throw new ErrorHandler("Percentage discount cannot exceed 100%.", 400);
      }
      manualDiscount = round2((grossAfterProration * rawManualDiscount) / 100);
    } else {
      manualDiscount = Math.min(grossAfterProration, round2(rawManualDiscount));
    }

    const amountAfterDiscounts = round2(Math.max(0, grossAfterProration - manualDiscount));

    // Resolve Tax Slab from Tax Master
    let resolvedTax = null;
    if (paymentStatus !== "WAIVED") {
      await taxMasterService.ensureDefaultTaxes(gId, transaction);
      if (payload.taxId !== undefined && payload.taxId !== null && payload.taxId !== "") {
        resolvedTax = await FinancialTaxMaster.findOne({
          where: { id: Number(payload.taxId), gymId: gId },
          transaction
        });
        if (!resolvedTax) {
          throw new ErrorHandler("Selected tax slab not found for this gym.", 404);
        }
      } else if (payload.taxId === undefined && payload.taxRate === undefined) {
        const { defaultTax } = await taxMasterService.getActiveTaxes(gId, "MEMBERSHIP");
        resolvedTax = defaultTax;
      } else if (payload.taxRate !== undefined && Number(payload.taxRate) > 0) {
        const rateNum = Number(payload.taxRate);
        resolvedTax = {
          id: null,
          taxCode: `TAX_${rateNum}`,
          taxName: `Tax ${rateNum}%`,
          taxType: "GST",
          rate: rateNum,
          cgstRate: round2(rateNum / 2),
          sgstRate: round2(rateNum / 2),
          igstRate: 0,
          calculationMode: "EXCLUSIVE"
        };
      }
    }

    const taxBreakdown =
      paymentStatus === "WAIVED"
        ? taxMasterService.calculateTaxBreakdown(0, null)
        : taxMasterService.calculateTaxBreakdown(amountAfterDiscounts, resolvedTax);

    const netPayable = taxBreakdown.totalAmount;

    let amountCollected = 0;
    let resolvedPaymentStatus = paymentStatus;
    if (paymentStatus === "WAIVED" || netPayable === 0) {
      amountCollected = 0;
      resolvedPaymentStatus = paymentStatus === "WAIVED" ? "WAIVED" : "PAID";
    } else if (paymentStatus === "PAID") {
      amountCollected = netPayable;
    } else if (paymentStatus === "UNPAID") {
      amountCollected = 0;
    } else if (paymentStatus === "PARTIAL") {
      amountCollected = round2(Number(payload.amountCollected || 0));
      if (amountCollected <= 0 || amountCollected >= netPayable) {
        throw new ErrorHandler(
          `For partial payment, collected amount must be greater than 0 and less than net payable (₹${netPayable}).`,
          400
        );
      }
    }

    const paymentMode =
      amountCollected > 0
        ? String(payload.paymentMode || "CASH").trim().toUpperCase()
        : (resolvedPaymentStatus === "WAIVED" ? "WAIVED" : null);

    if (paymentMode && !VALID_PAYMENT_MODES.includes(paymentMode)) {
      throw new ErrorHandler(`Invalid paymentMode. Allowed: ${VALID_PAYMENT_MODES.join(", ")}`, 400);
    }

    // Warnings (non-blocking operational alerts for UI preview)
    const warnings = [];
    if (activePlan && activePlan.plan) {
      const currentNet = calculatePlanNetPrice(activePlan.plan);
      if (changeType === "UPGRADE" && planNetUnit < currentNet) {
        warnings.push(
          `Selected plan (₹${planNetUnit}) is lower priced than current plan "${activePlan.plan.name}" (₹${currentNet}). Consider Downgrade instead.`
        );
      }
      if (changeType === "DOWNGRADE" && planNetUnit > currentNet) {
        warnings.push(
          `Selected plan (₹${planNetUnit}) is higher priced than current plan "${activePlan.plan.name}" (₹${currentNet}). Consider Upgrade instead.`
        );
      }
    }
    if (excessCredit > 0 && executionMode === "IMMEDIATE") {
      warnings.push(
        `Unused credit (₹${prorationCredit}) exceeds target plan price (₹${planAfterBuiltInDiscount}) by ₹${excessCredit}.`
      );
    }

    const [existingScheduled, pendingCashCount] = await Promise.all([
      MembershipPlanChange.findOne({
        where: { memberId: mId, gymId: gId, status: "SCHEDULED" },
        include: [{ model: Plan, as: "toPlan", attributes: ["id", "name"] }],
        transaction
      }),
      WalletTransaction.count({
        where: { userId: mId, status: "Pending Approval", "metadata.gymId": gId }
      }).catch(() => 0)
    ]);

    if (existingScheduled && executionMode === "SCHEDULED") {
      warnings.push(
        `Member already has a scheduled change to "${existingScheduled.toPlan?.name || "another plan"}" on ${new Date(existingScheduled.effectiveDate).toLocaleDateString()}. Enable replace or cancel it first.`
      );
    }
    if (pendingCashCount > 0) {
      warnings.push(`Member has ${pendingCashCount} pending cash enrollment request(s) awaiting approval.`);
    }

    return {
      changeType,
      executionMode,
      memberBranchId: memberBranchId || targetPlan.branchId || null,
      activePlan,
      latestUserPlan,
      targetPlan,
      cycles,
      baseValidityDays,
      totalNewValidityDays,
      effectiveDate,
      previousExpiryDate,
      newExpiryDate,
      customExpiryUsed,
      remainingDaysSnapshot,
      planBasePrice,
      planDiscount,
      planAfterBuiltInDiscount,
      prorationCredit,
      prorationCreditApplied,
      excessCredit,
      excessHandling: excessCredit > 0 ? excessHandling : "NONE",
      extraDaysGranted,
      manualDiscount,
      amountAfterDiscounts,
      taxBreakdown,
      netPayable,
      amountCollected,
      dueAmount: round2(Math.max(0, netPayable - amountCollected)),
      paymentStatus: resolvedPaymentStatus,
      paymentMode,
      existingScheduled,
      warnings
    };
  }

  /**
   * Dry-run preview endpoint handler (no DB writes).
   */
  async previewPlanAction({ gymId, memberId, payload }) {
    await resolveGymContext(gymId);
    const member = await User.findOne({ where: { id: Number(memberId), isDeleted: false } });
    if (!member) throw new ErrorHandler("Member not found.", 404);

    await this.markExpiredUserPlans(memberId, gymId);
    const calc = await this.computeLifecyclePlanPricing({ gymId, memberId, payload });

    return {
      changeType: calc.changeType,
      executionMode: calc.executionMode,
      currentPlan: calc.activePlan
        ? {
            userPlanId: calc.activePlan.id,
            planId: calc.activePlan.planId,
            planName: calc.activePlan.plan?.name,
            expiryDate: calc.activePlan.maxExpiryDate,
            remainingDays: calc.remainingDaysSnapshot,
            amountDeducted: Number(calc.activePlan.amountDeducted || 0)
          }
        : null,
      targetPlan: {
        id: calc.targetPlan.id,
        name: calc.targetPlan.name,
        price: Number(calc.targetPlan.price || 0),
        discountPercent: Number(calc.targetPlan.discountPercent || 0),
        validityDays: calc.baseValidityDays
      },
      cycles: calc.cycles,
      effectiveDate: calc.effectiveDate,
      previousExpiryDate: calc.previousExpiryDate,
      newExpiryDate: calc.newExpiryDate,
      totalNewValidityDays: calc.totalNewValidityDays,
      extraDaysGranted: calc.extraDaysGranted,
      pricing: {
        planBasePrice: calc.planBasePrice,
        planDiscount: calc.planDiscount,
        planAfterBuiltInDiscount: calc.planAfterBuiltInDiscount,
        prorationCredit: calc.prorationCredit,
        prorationCreditApplied: calc.prorationCreditApplied,
        excessCredit: calc.excessCredit,
        excessHandling: calc.excessHandling,
        manualDiscount: calc.manualDiscount,
        taxableAmount: calc.taxBreakdown.taxableAmount,
        taxId: calc.taxBreakdown.taxId,
        taxName: calc.taxBreakdown.taxName,
        taxRate: calc.taxBreakdown.taxRate,
        taxCalculationMode: calc.taxBreakdown.calculationMode,
        taxAmount: calc.taxBreakdown.taxAmount,
        cgstAmount: calc.taxBreakdown.cgstAmount,
        sgstAmount: calc.taxBreakdown.sgstAmount,
        igstAmount: calc.taxBreakdown.igstAmount,
        netPayable: calc.netPayable,
        amountCollected: calc.amountCollected,
        dueAmount: calc.dueAmount
      },
      paymentStatus: calc.paymentStatus,
      paymentMode: calc.paymentMode,
      warnings: calc.warnings
    };
  }

  /**
   * Execute manual plan Renew / Upgrade / Downgrade atomically with billing & ledger entries.
   */
  async executePlanLifecycleAction({ gymId, memberId, payload, actor = null, reqMeta = {} }) {
    const gId = Number(gymId);
    const mId = Number(memberId);

    const idempotencyKey = payload.idempotencyKey ? String(payload.idempotencyKey).trim() : null;
    if (idempotencyKey) {
      const existing = await MembershipPlanChange.findOne({
        where: { idempotencyKey },
        include: [
          { model: Plan, as: "fromPlan", attributes: ["id", "name"] },
          { model: Plan, as: "toPlan", attributes: ["id", "name"] },
          { model: BillingInvoice, as: "invoice" },
          { model: PaymentReceipt, as: "receipt" }
        ]
      });
      if (existing && ["COMPLETED", "SCHEDULED"].includes(existing.status)) {
        return {
          idempotentReplay: true,
          planChange: existing,
          invoice: existing.invoice || null,
          receipt: existing.receipt || null,
          message: "Plan action already processed."
        };
      }
    }

    const member = await User.findOne({ where: { id: mId, isDeleted: false } });
    if (!member) throw new ErrorHandler("Member not found.", 404);

    const gymContext = await resolveGymContext(gId);

    const txResult = await sequelize.transaction(async (t) => {
      await this.markExpiredUserPlans(mId, gId, t);

      const calc = await this.computeLifecyclePlanPricing({
        gymId: gId,
        memberId: mId,
        payload,
        transaction: t
      });

      const now = new Date();
      const validUsersActorId = await resolveValidUsersTableId(actor, t);

      // Scheduled conflict handling
      if (calc.executionMode === "SCHEDULED" && calc.existingScheduled) {
        if (payload.replaceExistingScheduled === true) {
          await calc.existingScheduled.update(
            {
              status: "CANCELLED",
              cancelledAt: now,
              cancelledBy: actor?.id || null,
              reason: calc.existingScheduled.reason
                ? `${calc.existingScheduled.reason} | Replaced by newer scheduled change`
                : "Replaced by newer scheduled change"
            },
            { transaction: t }
          );
          await MemberMembership.update(
            { status: "CANCELLED" },
            {
              where: { gymId: gId, memberId: mId, status: "SCHEDULED" },
              transaction: t
            }
          );
        } else {
          throw new ErrorHandler(
            "Member already has a scheduled plan change. Cancel it first or confirm replacement.",
            409
          );
        }
      }

      // 1. Operational Membership Update (user_plans)
      let resultingUserPlan = calc.activePlan || null;
      const oldUserPlanId = calc.activePlan?.id || calc.latestUserPlan?.id || null;
      const oldPlanId = calc.activePlan?.planId || calc.latestUserPlan?.planId || null;

      if (calc.executionMode === "IMMEDIATE") {
        if (calc.changeType === "RENEW" && calc.activePlan) {
          // Extend active membership in place
          const existingMeta = calc.activePlan.metadata || {};
          const renewalHistory = Array.isArray(existingMeta.renewalHistory)
            ? [...existingMeta.renewalHistory]
            : [];
          renewalHistory.push({
            renewedAt: now.toISOString(),
            assignedBy: actor?.id || null,
            assignedByName: actor?.name || actor?.email || "Staff",
            planName: calc.targetPlan.name,
            cycles: calc.cycles,
            extendedDays: calc.totalNewValidityDays,
            amount: calc.netPayable,
            collected: calc.amountCollected,
            newExpiryDate: calc.newExpiryDate.toISOString(),
            reason: payload.reason || null
          });

          calc.activePlan.maxExpiryDate = calc.newExpiryDate;
          calc.activePlan.totalDays = Number(calc.activePlan.totalDays || 0) + calc.totalNewValidityDays;
          calc.activePlan.amountDeducted = round2(Number(calc.activePlan.amountDeducted || 0) + calc.netPayable);
          calc.activePlan.isExpired = false;
          calc.activePlan.metadata = {
            ...existingMeta,
            lastRenewalDate: now.toISOString(),
            renewalHistory
          };
          await calc.activePlan.save({ transaction: t });
          resultingUserPlan = calc.activePlan;
        } else {
          // Close any active user_plans FIRST (partial unique index uq_active_user_plan_per_gym)
          if (calc.activePlan) {
            const oldMeta = calc.activePlan.metadata || {};
            calc.activePlan.isExpired = true;
            calc.activePlan.metadata = {
              ...oldMeta,
              closedReason: calc.changeType,
              closedAt: now.toISOString(),
              closedBy: actor?.id || null,
              prorationCreditIssued: calc.prorationCredit
            };
            await calc.activePlan.save({ transaction: t });
          }

          // Create fresh active user_plans row
          resultingUserPlan = await UserPlan.create(
            {
              userId: mId,
              gymId: gId,
              branchId: calc.memberBranchId || null,
              planId: calc.targetPlan.id,
              perDayCost:
                calc.totalNewValidityDays > 0
                  ? round2(calc.netPayable / calc.totalNewValidityDays)
                  : 0,
              planDuration: calc.totalNewValidityDays,
              amountDeducted: calc.netPayable,
              purchaseDate: calc.effectiveDate,
              usedDays: 0,
              totalDays: calc.totalNewValidityDays,
              maxExpiryDate: calc.newExpiryDate,
              isExpired: false,
              metadata: {
                assignedBy: actor?.id || null,
                performedByName: actor?.name || actor?.email || "Staff",
                planName: calc.targetPlan.name,
                planType: calc.targetPlan.planType,
                changeType: calc.changeType,
                fromPlanId: oldPlanId,
                prorationCreditApplied: calc.prorationCreditApplied,
                excessCredit: calc.excessCredit,
                extraDaysGranted: calc.extraDaysGranted
              }
            },
            { transaction: t }
          );
        }
      }

      // 2. Reactivate Gym Membership Status if requested
      if (payload.reactivateMember !== false) {
        const gymUser = await GymUser.findOne({
          where: { userId: mId, gymId: gId },
          transaction: t
        });
        if (gymUser && gymUser.status !== "active") {
          gymUser.status = "active";
          await gymUser.save({ transaction: t });
        } else if (!gymUser) {
          await GymUser.create(
            {
              userId: mId,
              gymId: gId,
              branchId: calc.memberBranchId || null,
              userType: "MEMBER",
              status: "active",
              joinedAt: now
            },
            { transaction: t }
          ).catch(() => {});
        }

        await UserGymMapping.update(
          { status: "active" },
          { where: { userId: mId, gymId: gId, status: { [Op.ne]: "active" } }, transaction: t }
        ).catch(() => {});
      }

      // 3. Billing Invoice Generation
      const shouldGenerateInvoice =
        payload.generateInvoice !== false &&
        calc.paymentStatus !== "WAIVED" &&
        (calc.netPayable > 0 || calc.amountCollected > 0 || calc.prorationCredit > 0);

      let invoice = null;
      const invoiceSuffix = `${Date.now().toString().slice(-6)}-${Math.floor(10 + Math.random() * 89)}`;
      let invoiceTypeLabel = "MEMBERSHIP";
      if (calc.changeType === "RENEW") invoiceTypeLabel = "RENEWAL";
      else if (calc.changeType === "UPGRADE") invoiceTypeLabel = "UPGRADE";
      else if (calc.changeType === "DOWNGRADE") invoiceTypeLabel = "DOWNGRADE";

      if (shouldGenerateInvoice && gymContext.hasGymMasterRow) {
        const invoiceNo = `INV-${gId}-${invoiceSuffix}`;
        const totalDiscountOnInvoice = round2(calc.planDiscount + calc.prorationCreditApplied + calc.manualDiscount);
        const invoiceSubtotal =
          calc.taxBreakdown.calculationMode === "INCLUSIVE"
            ? round2(calc.taxBreakdown.taxableAmount + totalDiscountOnInvoice)
            : calc.planBasePrice;

        const invoiceStatus =
          calc.dueAmount === 0 ? "PAID" : (calc.amountCollected > 0 ? "PARTIAL" : "UNPAID");

        invoice = await BillingInvoice.create(
          {
            gymId: gId,
            branchId: calc.memberBranchId || null,
            memberId: mId,
            invoiceNo,
            invoiceType: invoiceTypeLabel,
            subtotal: invoiceSubtotal.toFixed(2),
            discountAmount: totalDiscountOnInvoice.toFixed(2),
            taxAmount: calc.taxBreakdown.taxAmount.toFixed(2),
            totalAmount: calc.netPayable.toFixed(2),
            paidAmount: calc.amountCollected.toFixed(2),
            dueAmount: calc.dueAmount.toFixed(2),
            status: invoiceStatus,
            invoiceDate: now,
            dueDate: calc.executionMode === "SCHEDULED" ? calc.effectiveDate : now,
            notes: [
              `${calc.changeType} (${calc.executionMode}) - ${calc.targetPlan.name}`,
              calc.prorationCredit > 0 ? `Proration Credit: ₹${calc.prorationCredit}` : null,
              calc.taxBreakdown.taxRate > 0 ? `Tax: ${calc.taxBreakdown.taxName} (${calc.taxBreakdown.taxRate}%)` : null,
              payload.reason ? `Reason: ${payload.reason}` : null,
              payload.notes ? `Notes: ${payload.notes}` : null
            ]
              .filter(Boolean)
              .join(" | ")
          },
          { transaction: t }
        );

        const itemUnitPrice =
          calc.taxBreakdown.calculationMode === "INCLUSIVE"
            ? round2(calc.taxBreakdown.taxableAmount + totalDiscountOnInvoice)
            : calc.planBasePrice;

        await BillingInvoiceItem.create(
          {
            invoiceId: invoice.id,
            itemType: invoiceTypeLabel,
            itemReferenceId: calc.targetPlan.id,
            description: `${calc.targetPlan.name} (${calc.totalNewValidityDays} Days)${calc.cycles > 1 ? ` × ${calc.cycles} cycles` : ""}`,
            quantity: 1,
            unitPrice: itemUnitPrice.toFixed(2),
            discountAmount: totalDiscountOnInvoice.toFixed(2),
            taxAmount: calc.taxBreakdown.taxAmount.toFixed(2),
            totalAmount: calc.netPayable.toFixed(2)
          },
          { transaction: t }
        );

        // Post Accrual Invoice Issued Journal if netPayable > 0
        if (calc.netPayable > 0) {
          const isFuture = calc.executionMode === "SCHEDULED";
          const revCode = calc.changeType === "RENEW" ? "4020" : "4010";
          await financialLedgerService.recordInvoiceIssuedJournal(
            {
              gymId: gId,
              branchId: calc.memberBranchId || null,
              invoiceNo: invoice.invoiceNo,
              totalAmount: calc.netPayable,
              taxAmount: calc.taxBreakdown.taxAmount,
              memberName: member.name,
              isFuturePeriod: isFuture,
              revenueAccountCode: revCode,
              createdBy: validUsersActorId
            },
            t
          );
        }
      }

      // 4. Sync MemberMembership
      let memberMembership = null;
      if (gymContext.hasGymMasterRow) {
        if (calc.executionMode === "IMMEDIATE") {
          if (calc.changeType === "RENEW") {
            memberMembership = await MemberMembership.findOne({
              where: { gymId: gId, memberId: mId, status: "ACTIVE" },
              order: [["id", "DESC"]],
              transaction: t
            });
            if (memberMembership) {
              await memberMembership.update(
                {
                  endDate: calc.newExpiryDate,
                  amount: round2(Number(memberMembership.amount || 0) + calc.netPayable).toFixed(2),
                  amountPaid: round2(Number(memberMembership.amountPaid || 0) + calc.amountCollected).toFixed(2),
                  invoiceId: invoice?.id || memberMembership.invoiceId,
                  legacyUserPlanId: resultingUserPlan?.id || memberMembership.legacyUserPlanId
                },
                { transaction: t }
              );
            }
          } else {
            await MemberMembership.update(
              { status: calc.changeType === "DOWNGRADE" ? "DOWNGRADED" : "UPGRADED" },
              { where: { gymId: gId, memberId: mId, status: "ACTIVE" }, transaction: t }
            );
          }

          if (!memberMembership) {
            memberMembership = await MemberMembership.create(
              {
                gymId: gId,
                branchId: calc.memberBranchId || null,
                memberId: mId,
                planId: calc.targetPlan.id,
                invoiceId: invoice?.id || null,
                purchaseDate: calc.effectiveDate,
                startDate: calc.effectiveDate,
                endDate: calc.newExpiryDate,
                amount: calc.netPayable.toFixed(2),
                amountPaid: calc.amountCollected.toFixed(2),
                status: "ACTIVE",
                autoRenew: false,
                legacyUserPlanId: resultingUserPlan?.id || null
              },
              { transaction: t }
            );
          }
        } else {
          // SCHEDULED membership row
          memberMembership = await MemberMembership.create(
            {
              gymId: gId,
              branchId: calc.memberBranchId || null,
              memberId: mId,
              planId: calc.targetPlan.id,
              invoiceId: invoice?.id || null,
              purchaseDate: now,
              startDate: calc.effectiveDate,
              endDate: calc.newExpiryDate,
              amount: calc.netPayable.toFixed(2),
              amountPaid: calc.amountCollected.toFixed(2),
              status: "SCHEDULED",
              autoRenew: false,
              legacyUserPlanId: null
            },
            { transaction: t }
          );
        }
      }

      // 5. Payment Receipt, Allocation & Collection Journal (if amountCollected > 0)
      let receipt = null;
      if (calc.amountCollected > 0 && gymContext.hasGymMasterRow) {
        const receiptNo = `RCT-${gId}-${invoiceSuffix}`;
        const refNo = payload.paymentReference
          ? String(payload.paymentReference).trim()
          : `${calc.paymentMode}-${Date.now().toString().slice(-6)}`;

        receipt = await PaymentReceipt.create(
          {
            gymId: gId,
            branchId: calc.memberBranchId || null,
            memberId: mId,
            membershipId: memberMembership?.id || null,
            invoiceId: invoice?.id || null,
            receiptNo,
            paymentMode: calc.paymentMode,
            paymentMethod: calc.paymentMode,
            providerName: "MANUAL_DESK",
            amount: calc.amountCollected.toFixed(2),
            status: "CONFIRMED",
            receivedBy: validUsersActorId,
            referenceNo: refNo,
            paidAt: now,
            notes: payload.notes || `Manual ${calc.changeType.toLowerCase()} collection`
          },
          { transaction: t }
        );

        if (invoice) {
          await PaymentAllocation.create(
            {
              paymentId: receipt.id,
              invoiceId: invoice.id,
              allocatedAmount: calc.amountCollected.toFixed(2)
            },
            { transaction: t }
          );

          await financialLedgerService.recordPaymentCollectionJournal(
            {
              gymId: gId,
              branchId: calc.memberBranchId || null,
              paymentMode: calc.paymentMode,
              amount: calc.amountCollected,
              invoiceNo: invoice.invoiceNo,
              receiptNo: receipt.receiptNo,
              memberName: member.name,
              createdBy: validUsersActorId
            },
            t
          );
        }

        // Sync legacy gym_plan_revenues
        if (gymContext.hasGymRow) {
          const today = new Date();
          today.setHours(0, 0, 0, 0);
          const [revRow] = await GymPlanRevenue.findOrCreate({
            where: { planId: calc.targetPlan.id, gymId: gId, date: today },
            defaults: { revenue: 0, commission: 0 },
            transaction: t
          });
          await revRow.increment({ revenue: calc.amountCollected }, { transaction: t });
        }
      }

      // 6. MembershipRenewal row for Renewals (powers Financial Overview Renewal Collections KPI)
      let membershipRenewal = null;
      if (calc.changeType === "RENEW" && memberMembership) {
        membershipRenewal = await MembershipRenewal.create(
          {
            gymId: gId,
            branchId: calc.memberBranchId || null,
            memberId: mId,
            membershipId: memberMembership.id,
            planId: calc.targetPlan.id,
            previousEndDate: calc.previousExpiryDate || calc.effectiveDate,
            newStartDate: calc.effectiveDate,
            newEndDate: calc.newExpiryDate,
            amount: calc.amountCollected > 0 ? calc.amountCollected.toFixed(2) : calc.netPayable.toFixed(2),
            invoiceId: invoice?.id || null,
            paymentId: receipt?.receiptNo || null,
            paymentStatus: calc.paymentStatus === "PAID" ? "COMPLETED" : calc.paymentStatus,
            renewalStatus: "COMPLETED",
            renewedAt: now
          },
          { transaction: t }
        );
      }

      // 7. Immediate Downgrade Excess Credit Handling (CREDIT_NOTE / REFUND)
      let excessCreditInvoice = null;
      if (
        calc.executionMode === "IMMEDIATE" &&
        calc.excessCredit > 0 &&
        (calc.excessHandling === "CREDIT_NOTE" || calc.excessHandling === "REFUND") &&
        gymContext.hasGymMasterRow
      ) {
        const adjNo =
          calc.excessHandling === "CREDIT_NOTE"
            ? `CRN-${gId}-${invoiceSuffix}`
            : `REF-${gId}-${invoiceSuffix}`;

        if (calc.excessHandling === "CREDIT_NOTE") {
          excessCreditInvoice = await BillingInvoice.create(
            {
              gymId: gId,
              branchId: calc.memberBranchId || null,
              memberId: mId,
              invoiceNo: adjNo,
              invoiceType: "CREDIT_NOTE",
              subtotal: calc.excessCredit.toFixed(2),
              discountAmount: "0.00",
              taxAmount: "0.00",
              totalAmount: calc.excessCredit.toFixed(2),
              paidAmount: calc.excessCredit.toFixed(2),
              dueAmount: "0.00",
              status: "PAID",
              invoiceDate: now,
              dueDate: now,
              notes: `Credit note for unused plan balance on immediate downgrade to ${calc.targetPlan.name}`
            },
            { transaction: t }
          );
        } else {
          // Find latest confirmed receipt for this member to link PaymentRefund if present
          const latestReceipt = await PaymentReceipt.findOne({
            where: { gymId: gId, memberId: mId, status: "CONFIRMED" },
            order: [["id", "DESC"]],
            transaction: t
          });
          if (latestReceipt) {
            await PaymentRefund.create(
              {
                paymentId: latestReceipt.id,
                gymId: gId,
                refundNo: adjNo,
                amount: calc.excessCredit.toFixed(2),
                reason: payload.reason || `Immediate downgrade excess balance refund (${calc.targetPlan.name})`,
                status: "SUCCESS",
                initiatedBy: validUsersActorId,
                approvedBy: validUsersActorId,
                refundedAt: now
              },
              { transaction: t }
            );
          }
        }

        await financialLedgerService.recordCreditAdjustmentJournal(
          {
            gymId: gId,
            branchId: calc.memberBranchId || null,
            referenceNo: adjNo,
            amount: calc.excessCredit,
            taxAmount: 0,
            mode: calc.excessHandling,
            paymentMode: payload.paymentMode || "CASH",
            description: `Downgrade excess credit (${calc.excessHandling}) for ${member.name}`,
            createdBy: validUsersActorId
          },
          t
        );
      }

      // 8. Record MembershipPlanChange Audit / Schedule Entry
      const planChange = await MembershipPlanChange.create(
        {
          gymId: gId,
          branchId: calc.memberBranchId || null,
          memberId: mId,
          changeType: calc.changeType,
          executionMode: calc.executionMode,
          status: calc.executionMode === "SCHEDULED" ? "SCHEDULED" : "COMPLETED",
          fromUserPlanId: oldUserPlanId,
          fromPlanId: oldPlanId,
          toUserPlanId: calc.executionMode === "IMMEDIATE" ? resultingUserPlan?.id || null : null,
          toPlanId: calc.targetPlan.id,
          cycles: calc.cycles,
          effectiveDate: calc.effectiveDate,
          previousExpiryDate: calc.previousExpiryDate,
          newExpiryDate: calc.newExpiryDate,
          remainingDaysSnapshot: calc.remainingDaysSnapshot,
          planBasePrice: calc.planBasePrice.toFixed(2),
          planDiscount: calc.planDiscount.toFixed(2),
          prorationCredit: calc.prorationCredit.toFixed(2),
          manualDiscount: calc.manualDiscount.toFixed(2),
          taxId: calc.taxBreakdown.taxId || null,
          taxName: calc.taxBreakdown.taxName,
          taxRate: calc.taxBreakdown.taxRate.toFixed(2),
          taxCalculationMode: calc.taxBreakdown.calculationMode,
          taxAmount: calc.taxBreakdown.taxAmount.toFixed(2),
          cgstAmount: calc.taxBreakdown.cgstAmount.toFixed(2),
          sgstAmount: calc.taxBreakdown.sgstAmount.toFixed(2),
          igstAmount: calc.taxBreakdown.igstAmount.toFixed(2),
          netPayable: calc.netPayable.toFixed(2),
          amountCollected: calc.amountCollected.toFixed(2),
          excessCredit: calc.excessCredit.toFixed(2),
          excessHandling: calc.excessHandling,
          extraDaysGranted: calc.extraDaysGranted,
          paymentStatus: calc.paymentStatus,
          paymentMode: calc.paymentMode,
          paymentReference: receipt?.referenceNo || payload.paymentReference || null,
          invoiceId: invoice?.id || null,
          receiptId: receipt?.id || null,
          membershipRenewalId: membershipRenewal?.id || null,
          performedBy: actor?.id || null,
          performedByName: actor?.name || actor?.email || "Staff",
          reason: payload.reason || null,
          notes: payload.notes || null,
          idempotencyKey: idempotencyKey || crypto.randomUUID(),
          executedAt: calc.executionMode === "IMMEDIATE" ? now : null
        },
        { transaction: t }
      );

      // 9. AuditLog entry
      if (gymContext.hasGymMasterRow) {
        await AuditLog.create(
          {
            actorUserId: actor?.id || null,
            gymId: gId,
            branchId: calc.memberBranchId || null,
            action: `MANUAL_PLAN_${calc.changeType}_${calc.executionMode}`,
            resourceType: "MEMBERSHIP_PLAN_CHANGE",
            resourceId: String(planChange.id),
            oldValue: oldPlanId
              ? {
                  userPlanId: oldUserPlanId,
                  planId: oldPlanId,
                  expiryDate: calc.previousExpiryDate
                }
              : null,
            newValue: {
              userPlanId: resultingUserPlan?.id || null,
              planId: calc.targetPlan.id,
              planName: calc.targetPlan.name,
              effectiveDate: calc.effectiveDate,
              newExpiryDate: calc.newExpiryDate,
              netPayable: calc.netPayable,
              amountCollected: calc.amountCollected,
              invoiceNo: invoice?.invoiceNo || null,
              receiptNo: receipt?.receiptNo || null
            },
            ipAddress: reqMeta.ip || null,
            userAgent: reqMeta.userAgent || null
          },
          { transaction: t }
        ).catch(() => {});
      }

      return {
        planChange,
        userPlan: resultingUserPlan,
        invoice,
        excessCreditInvoice,
        receipt,
        membershipRenewal,
        calc
      };
    });

    // 10. Post-Commit Async Notifications & Email (Non-blocking)
    this.dispatchPostChangeNotifications({
      gymContext,
      member,
      txResult
    }).catch(() => {});

    const actionVerb =
      txResult.calc.executionMode === "SCHEDULED"
        ? "scheduled"
        : txResult.calc.changeType === "RENEW"
          ? "renewed"
          : txResult.calc.changeType === "UPGRADE"
            ? "upgraded"
            : txResult.calc.changeType === "DOWNGRADE"
              ? "downgraded"
              : "assigned";

    return {
      idempotentReplay: false,
      message: `Membership plan ${actionVerb} successfully.`,
      planChange: txResult.planChange,
      userPlan: txResult.userPlan,
      invoice: txResult.invoice,
      receipt: txResult.receipt
    };
  }

  async dispatchPostChangeNotifications({ gymContext, member, txResult }) {
    const { calc, planChange, userPlan, invoice } = txResult;
    const expiryFormatted = new Date(planChange.newExpiryDate).toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric"
    });

    try {
      if (calc.amountCollected > 0 && txResult.receipt) {
        await sendNotification({
          companyId: gymContext.clientId || gymContext.id,
          memberId: member.id,
          notificationType: "PAYMENT_SUCCESSFUL",
          actionType: "PAYMENT",
          actionReferenceId: txResult.receipt.id,
          idempotencyKey: `MANUAL_PAY_${planChange.id}`,
          variables: {
            amount: calc.amountCollected,
            txn_no: txResult.receipt.receiptNo
          }
        });
      }

      if (calc.changeType === "RENEW") {
        await sendNotification({
          companyId: gymContext.clientId || gymContext.id,
          memberId: member.id,
          notificationType: "MEMBERSHIP_RENEWED",
          actionType: "MEMBERSHIP",
          actionReferenceId: userPlan?.id || planChange.id,
          idempotencyKey: `MANUAL_RENEW_${planChange.id}`,
          variables: {
            plan_name: calc.targetPlan.name,
            expiry_date: expiryFormatted
          }
        });
      } else {
        const label =
          calc.executionMode === "SCHEDULED"
            ? `scheduled for change (${new Date(calc.effectiveDate).toLocaleDateString("en-IN")})`
            : calc.changeType === "UPGRADE"
              ? "upgraded"
              : "updated";

        await sendNotification({
          companyId: gymContext.clientId || gymContext.id,
          memberId: member.id,
          notificationType: "MEMBERSHIP_PLAN_CHANGED",
          actionType: "MEMBERSHIP",
          actionReferenceId: userPlan?.id || planChange.id,
          idempotencyKey: `MANUAL_CHANGE_${planChange.id}`,
          variables: {
            action_label: label,
            plan_name: calc.targetPlan.name,
            expiry_date: expiryFormatted
          }
        });
      }
    } catch (notifErr) {
      console.warn("Manual plan change notification warning:", notifErr.message);
    }

    try {
      if (member.email) {
        const subjectAction =
          calc.executionMode === "SCHEDULED"
            ? "Scheduled Plan Change"
            : calc.changeType === "RENEW"
              ? "Membership Renewal"
              : `Plan ${calc.changeType === "UPGRADE" ? "Upgrade" : "Update"}`;
        await sendEmail({
          to: member.email,
          subject: `${subjectAction} Confirmation - ${gymContext.name}`,
          message: `
            <h2>Hi ${member.name || "Member"},</h2>
            <p>Your membership at <strong>${gymContext.name}</strong> has been updated.</p>
            <ul>
              <li><strong>Action:</strong> ${calc.changeType} (${calc.executionMode})</li>
              <li><strong>Plan:</strong> ${calc.targetPlan.name}</li>
              <li><strong>Valid Until:</strong> ${expiryFormatted}</li>
              <li><strong>Net Payable:</strong> ₹${calc.netPayable}</li>
              <li><strong>Amount Paid:</strong> ₹${calc.amountCollected}</li>
              ${invoice ? `<li><strong>Invoice No:</strong> ${invoice.invoiceNo}</li>` : ""}
            </ul>
            <p>Thank you,<br/>${gymContext.name}</p>
          `
        });
      }
    } catch (_) {}
  }

  /**
   * Cancel a pending SCHEDULED plan change before its effective date.
   */
  async cancelScheduledPlanChange({ gymId, memberId, changeId, reason = "", actor = null }) {
    const gId = Number(gymId);
    const mId = Number(memberId);
    const cId = Number(changeId);

    return await sequelize.transaction(async (t) => {
      const change = await MembershipPlanChange.findOne({
        where: { id: cId, gymId: gId, memberId: mId },
        transaction: t,
        lock: t.LOCK.UPDATE
      });

      if (!change) {
        throw new ErrorHandler("Scheduled plan change record not found.", 404);
      }
      if (change.status !== "SCHEDULED") {
        throw new ErrorHandler(`Cannot cancel a plan change with status "${change.status}".`, 400);
      }

      const now = new Date();
      await change.update(
        {
          status: "CANCELLED",
          cancelledAt: now,
          cancelledBy: actor?.id || null,
          reason: reason
            ? (change.reason ? `${change.reason} | Cancelled: ${reason}` : `Cancelled: ${reason}`)
            : (change.reason || "Cancelled by staff")
        },
        { transaction: t }
      );

      await MemberMembership.update(
        { status: "CANCELLED" },
        {
          where: {
            gymId: gId,
            memberId: mId,
            planId: change.toPlanId,
            status: "SCHEDULED"
          },
          transaction: t
        }
      );

      if (change.invoiceId) {
        const inv = await BillingInvoice.findByPk(change.invoiceId, { transaction: t });
        if (inv && Number(inv.paidAmount || 0) === 0 && inv.status !== "CANCELLED") {
          await inv.update({ status: "CANCELLED" }, { transaction: t });
        }
      }

      return change;
    });
  }
}

export default new MemberPlanLifecycleService();

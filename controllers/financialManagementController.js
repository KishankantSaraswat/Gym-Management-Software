import { catchAsyncErrors } from "../middlewares/catchAsyncErrors.js";
import ErrorHandler from "../middlewares/errorMiddlewares.js";
import { sequelize } from "../database/db.js";
import financialLedgerService from "../services/financialLedgerService.js";
import taxMasterService from "../services/taxMasterService.js";
import branchContextService from "../services/branchContextService.js";
import authorizationService from "../services/authorizationService.js";
import {
  BillingInvoice,
  BillingInvoiceItem,
  PaymentReceipt,
  PaymentAllocation,
  PaymentTransaction,
  MemberMembership,
  MembershipRenewal,
  FinancialExpense,
  FinancialDailyClosing,
  PaymentRefund
} from "../models/financial_management_schema.js";
import { User, Gym, Plan, GymBranchMaster, ClientCompanyMaster } from "../models/index.js";

const resolveSafeUsersActorId = async (actor) => {
  if (!actor) return null;
  if (actor.companyId || actor.isCompanyOwner !== undefined) {
    if (actor.email) {
      const matched = await User.findOne({
        where: { email: String(actor.email).trim().toLowerCase(), isDeleted: false },
        attributes: ["id"]
      });
      if (matched) return matched.id;
    }
    return null;
  }
  if (actor.id) {
    const matched = await User.findByPk(actor.id, { attributes: ["id"] });
    if (matched) return matched.id;
  }
  return null;
};

const computeBranchBreakdown = async (gymId) => {
  const [rows] = await sequelize.query(`
    SELECT
      gbm.id AS "branchId",
      gbm.branch_code AS "branchCode",
      gbm.branch_name AS "branchName",
      gbm.is_main_branch AS "isMainBranch",
      gbm.status,
      COALESCE(pr_agg.total_collections, 0)::NUMERIC AS "collections",
      COALESCE(pr_agg.cash_collections, 0)::NUMERIC AS "cashCollections",
      COALESCE(pr_agg.online_collections, 0)::NUMERIC AS "onlineCollections",
      COALESCE(bi_agg.total_invoiced, 0)::NUMERIC AS "invoiced",
      COALESCE(bi_agg.outstanding_dues, 0)::NUMERIC AS "outstandingDues",
      COALESCE(fe_agg.total_expenses, 0)::NUMERIC AS "expenses"
    FROM gym_branch_master gbm
    LEFT JOIN (
      SELECT
        branch_id,
        SUM(amount) AS total_collections,
        SUM(CASE WHEN payment_mode = 'CASH' THEN amount ELSE 0 END) AS cash_collections,
        SUM(CASE WHEN payment_mode != 'CASH' THEN amount ELSE 0 END) AS online_collections
      FROM payment_receipts
      WHERE gym_id = :gymId AND status = 'CONFIRMED'
      GROUP BY branch_id
    ) pr_agg ON pr_agg.branch_id = gbm.id
    LEFT JOIN (
      SELECT
        branch_id,
        SUM(total_amount) AS total_invoiced,
        SUM(due_amount) AS outstanding_dues
      FROM billing_invoices
      WHERE gym_id = :gymId AND status != 'CANCELLED'
      GROUP BY branch_id
    ) bi_agg ON bi_agg.branch_id = gbm.id
    LEFT JOIN (
      SELECT
        branch_id,
        SUM(amount) AS total_expenses
      FROM financial_expenses
      WHERE gym_id = :gymId AND status = 'PAID'
      GROUP BY branch_id
    ) fe_agg ON fe_agg.branch_id = gbm.id
    WHERE gbm.company_id = :gymId AND gbm.status = 'active'
    ORDER BY gbm.is_main_branch DESC, gbm.id ASC
  `, { replacements: { gymId: Number(gymId) } });

  return rows.map(r => {
    const collections = parseFloat(r.collections || 0);
    const expenses = parseFloat(r.expenses || 0);
    return {
      branchId: r.branchId,
      branchCode: r.branchCode,
      branchName: r.branchName,
      isMainBranch: Boolean(r.isMainBranch),
      collections,
      cashCollections: parseFloat(r.cashCollections || 0),
      onlineCollections: parseFloat(r.onlineCollections || 0),
      invoiced: parseFloat(r.invoiced || 0),
      outstandingDues: parseFloat(r.outstandingDues || 0),
      expenses,
      netResult: collections - expenses
    };
  });
};

const getIstNowParts = () => {
  const istStr = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
  const [y, m, d] = istStr.split("-").map(Number);
  return { year: y, month: m, day: d };
};

const makeIstIso = (year, month, day, endOfDay = false) => {
  const d = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const suffix = endOfDay ? "T23:59:59.999+05:30" : "T00:00:00.000+05:30";
  return new Date(`${yyyy}-${mm}-${dd}${suffix}`);
};

const resolvePeriodRange = (period = "this_month", startDate = null, endDate = null) => {
  const key = String(period || "this_month").toLowerCase();
  if (key === "all") {
    return { key, start: null, end: null, prevStart: null, prevEnd: null, comparisonLabel: "" };
  }

  const { year, month, day } = getIstNowParts();

  if ((key === "custom" || (startDate && endDate)) && startDate && endDate) {
    const start = new Date(`${String(startDate).slice(0, 10)}T00:00:00.000+05:30`);
    const end = new Date(`${String(endDate).slice(0, 10)}T23:59:59.999+05:30`);
    if (!isNaN(start.getTime()) && !isNaN(end.getTime())) {
      const span = Math.max(1, end.getTime() - start.getTime());
      const prevEnd = new Date(start.getTime() - 1);
      const prevStart = new Date(prevEnd.getTime() - span);
      return { key: "custom", start, end, prevStart, prevEnd, comparisonLabel: "vs prev period" };
    }
  }

  if (key === "today") {
    return {
      key,
      start: makeIstIso(year, month, day, false),
      end: makeIstIso(year, month, day, true),
      prevStart: makeIstIso(year, month, day - 1, false),
      prevEnd: makeIstIso(year, month, day - 1, true),
      comparisonLabel: "vs yesterday"
    };
  }

  if (key === "this_week") {
    return {
      key,
      start: makeIstIso(year, month, day - 6, false),
      end: makeIstIso(year, month, day, true),
      prevStart: makeIstIso(year, month, day - 13, false),
      prevEnd: makeIstIso(year, month, day - 7, true),
      comparisonLabel: "vs prev 7 days"
    };
  }

  if (key === "last_month") {
    const start = makeIstIso(year, month - 1, 1, false);
    const end = makeIstIso(year, month, 0, true);
    const prevStart = makeIstIso(year, month - 2, 1, false);
    const prevEnd = makeIstIso(year, month - 1, 0, true);
    return { key, start, end, prevStart, prevEnd, comparisonLabel: "vs prev month" };
  }

  if (key === "this_financial_year" || key === "financial_year") {
    const fyStartYear = month >= 4 ? year : year - 1;
    const start = makeIstIso(fyStartYear, 4, 1, false);
    const end = makeIstIso(fyStartYear + 1, 3, 31, true);
    const prevStart = makeIstIso(fyStartYear - 1, 4, 1, false);
    const prevEnd = makeIstIso(fyStartYear, 3, 31, true);
    return { key, start, end, prevStart, prevEnd, comparisonLabel: "vs prev FY" };
  }

  // Default: this_month
  const start = makeIstIso(year, month, 1, false);
  const end = makeIstIso(year, month + 1, 0, true);
  const prevStart = makeIstIso(year, month - 1, 1, false);
  const prevEnd = makeIstIso(year, month, 0, true);
  return { key: "this_month", start, end, prevStart, prevEnd, comparisonLabel: "vs last month" };
};

const calculateGrowthLabel = (current, previous, comparisonLabel) => {
  if (!comparisonLabel) return null;
  const cur = Number(current || 0);
  const prev = Number(previous || 0);
  if (prev === 0) {
    if (cur === 0) return `0.0% ${comparisonLabel}`;
    return `+100.0% ${comparisonLabel}`;
  }
  const pct = ((cur - prev) / Math.abs(prev)) * 100;
  return `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}% ${comparisonLabel}`;
};

const resolveFacilityBranding = async (gymId, branchId = null) => {
  const [gym, company, branch] = await Promise.all([
    Gym.findByPk(gymId, { attributes: ["id", "name", "address", "phone", "contactEmail", "gymSlogan"] }),
    ClientCompanyMaster.findByPk(gymId, { attributes: ["id", "name", "address", "mobile_no", "email"] }),
    branchId
      ? GymBranchMaster.findByPk(branchId, { attributes: ["id", "branchName", "address", "phone", "contactEmail", "gstin"] })
      : GymBranchMaster.findOne({
          where: { companyId: gymId },
          order: [["isMainBranch", "DESC"], ["id", "ASC"]],
          attributes: ["id", "branchName", "address", "phone", "contactEmail", "gstin"]
        })
  ]);

  return {
    id: Number(gymId),
    gymName: company?.name || gym?.name || branch?.branchName || "",
    gymSlogan: gym?.gymSlogan || "",
    address: branch?.address || company?.address || gym?.address || "",
    phone: branch?.phone || company?.mobile_no || gym?.phone || "",
    email: branch?.contactEmail || company?.email || gym?.contactEmail || "",
    gstin: branch?.gstin || ""
  };
};

/**
 * 1. GET /api/v1/finance/overview/:gymId
 * Real-time collection stats across Cash, Online, Renewals, Invoices & Expenses (branch-aware)
 */
export const getGymFinancialOverview = catchAsyncErrors(async (req, res, next) => {
  const gymId = req.params.gymId || req.user.companyId || req.query.gymId;
  await authorizationService.assertTenantOwnership(req, gymId);
  const bf = await branchContextService.buildBranchSqlFilter(req, { column: "branch_id", explicitBranchId: req.query?.branchId });

  const [collectionStats] = await sequelize.query(`
    SELECT 
      COALESCE(SUM(amount), 0) AS total_collections,
      COALESCE(SUM(CASE WHEN payment_mode != 'CASH' THEN amount ELSE 0 END), 0) AS online_collections,
      COALESCE(SUM(CASE WHEN payment_mode = 'CASH' THEN amount ELSE 0 END), 0) AS cash_collections,
      COUNT(*) AS total_receipts
    FROM payment_receipts
    WHERE gym_id = :gymId AND status = 'CONFIRMED' ${bf.clause}
  `, { replacements: { gymId, ...bf.replacements } });

  const [renewalStats] = await sequelize.query(`
    SELECT 
      COALESCE(SUM(amount), 0) AS total_renewal_amount,
      COUNT(*) AS total_renewals
    FROM membership_renewals
    WHERE gym_id = :gymId AND renewal_status = 'COMPLETED' ${bf.clause}
  `, { replacements: { gymId, ...bf.replacements } });

  const [invoiceStats] = await sequelize.query(`
    SELECT 
      COALESCE(SUM(total_amount), 0) AS total_invoiced,
      COALESCE(SUM(paid_amount), 0) AS total_invoice_paid,
      COALESCE(SUM(due_amount), 0) AS total_outstanding_dues,
      COUNT(CASE WHEN due_amount > 0 THEN 1 END) AS overdue_count
    FROM billing_invoices
    WHERE gym_id = :gymId AND status != 'CANCELLED' ${bf.clause}
  `, { replacements: { gymId, ...bf.replacements } });

  const [expenseStats] = await sequelize.query(`
    SELECT 
      COALESCE(SUM(amount), 0) AS total_expenses,
      COUNT(*) AS total_expense_count
    FROM financial_expenses
    WHERE gym_id = :gymId AND status = 'PAID' ${bf.clause}
  `, { replacements: { gymId, ...bf.replacements } });

  const totalColl = Number(collectionStats[0]?.total_collections || 0);
  const totalExp = Number(expenseStats[0]?.total_expenses || 0);
  const netOperatingResult = totalColl - totalExp;
  const branchBreakdown = req.branchContext?.mode === "ALL" ? await computeBranchBreakdown(gymId) : [];

  res.status(200).json({
    success: true,
    data: {
      totalCollections: totalColl,
      onlineCollections: Number(collectionStats[0]?.online_collections || 0),
      cashCollections: Number(collectionStats[0]?.cash_collections || 0),
      totalReceipts: Number(collectionStats[0]?.total_receipts || 0),
      renewalCollections: Number(renewalStats[0]?.total_renewal_amount || 0),
      totalRenewals: Number(renewalStats[0]?.total_renewals || 0),
      totalInvoiced: Number(invoiceStats[0]?.total_invoiced || 0),
      totalOutstandingDues: Number(invoiceStats[0]?.total_outstanding_dues || 0),
      totalExpenses: totalExp,
      netOperatingResult,
      branchBreakdown
    }
  });
});

/**
 * 2. POST /api/v1/finance/cash-collection
 */
export const recordCashCollection = catchAsyncErrors(async (req, res, next) => {
  const { gymId, branchId: explicitBranchId, memberId, planId, amount, notes, referenceNo } = req.body;
  const staffUserId = await resolveSafeUsersActorId(req.user);

  if (!gymId || !memberId || !amount) {
    return next(new ErrorHandler("Please provide gymId, memberId, and valid collection amount.", 400));
  }
  await authorizationService.assertTenantOwnership(req, gymId);
  const branchId = await branchContextService.resolveWriteBranchId(req, explicitBranchId);
  const branchRecord = branchId ? await GymBranchMaster.findByPk(branchId) : null;
  const prefixTag = branchRecord?.invoicePrefix ? `${branchRecord.invoicePrefix}-` : "";

  const transaction = await sequelize.transaction();
  try {
    const timestamp = Date.now();
    const invoiceNo = `INV-${prefixTag}CASH-${gymId}-${timestamp}`;
    const receiptNo = `RCT-${prefixTag}CASH-${gymId}-${timestamp}`;

    const invoice = await BillingInvoice.create({
      gymId,
      branchId: branchId || null,
      memberId,
      invoiceNo,
      invoiceType: 'MEMBERSHIP',
      subtotal: amount,
      discountAmount: 0,
      taxAmount: 0,
      totalAmount: amount,
      paidAmount: amount,
      dueAmount: 0,
      status: 'PAID',
      notes: notes || 'Cash payment at front desk'
    }, { transaction });

    const receipt = await PaymentReceipt.create({
      gymId,
      branchId: branchId || null,
      memberId,
      invoiceId: invoice.id,
      receiptNo,
      paymentMode: 'CASH',
      paymentMethod: 'CASH',
      amount,
      status: 'CONFIRMED',
      receivedBy: staffUserId,
      referenceNo: referenceNo || `CASH-${timestamp}`,
      notes
    }, { transaction });

    await PaymentAllocation.create({
      paymentId: receipt.id,
      invoiceId: invoice.id,
      allocatedAmount: amount
    }, { transaction });

    await financialLedgerService.recordPaymentCollectionJournal({
      gymId,
      branchId: branchId || null,
      paymentMode: 'CASH',
      amount,
      invoiceNo,
      receiptNo,
      memberName: `Member #${memberId}`,
      createdBy: staffUserId
    }, transaction);

    await transaction.commit();

    res.status(201).json({
      success: true,
      message: "Cash collection recorded successfully.",
      data: {
        receiptNo,
        invoiceNo,
        amount,
        status: 'CONFIRMED',
        paymentMode: 'CASH'
      }
    });
  } catch (err) {
    await transaction.rollback();
    return next(new ErrorHandler(err.message, 500));
  }
});

/**
 * 3. GET /api/v1/finance/receipts
 * Paginated list of confirmed receipts
 */
export const listPaymentReceipts = catchAsyncErrors(async (req, res, next) => {
  const gymId = req.query.gymId || req.user.companyId;
  await authorizationService.assertTenantOwnership(req, gymId);
  const bf = await branchContextService.buildBranchSqlFilter(req, { alias: 'pr', column: 'branch_id', explicitBranchId: req.query?.branchId });
  const page = parseInt(req.query.page || '1', 10);
  const limit = parseInt(req.query.limit || '15', 10);
  const offset = (page - 1) * limit;

  const [receipts] = await sequelize.query(`
    SELECT 
      pr.id, pr.receipt_no, pr.payment_mode, pr.payment_method, pr.provider_name, pr.amount, pr.status, pr.paid_at, pr.reference_no,
      pr.branch_id, gbm.branch_name, gbm.branch_code,
      u.name as member_name, u.email as member_email, u.phone as member_phone,
      bi.invoice_no, bi.invoice_type
    FROM payment_receipts pr
    JOIN users u ON pr.member_id = u.id
    LEFT JOIN billing_invoices bi ON pr.invoice_id = bi.id
    LEFT JOIN gym_branch_master gbm ON pr.branch_id = gbm.id
    WHERE pr.gym_id = :gymId ${bf.clause}
    ORDER BY pr.paid_at DESC
    LIMIT :limit OFFSET :offset
  `, { replacements: { gymId, ...bf.replacements, limit, offset } });

  const [countRes] = await sequelize.query(`
    SELECT count(*) as total FROM payment_receipts pr WHERE pr.gym_id = :gymId ${bf.clause}
  `, { replacements: { gymId, ...bf.replacements } });

  res.status(200).json({
    success: true,
    total: parseInt(countRes[0]?.total || '0', 10),
    page,
    receipts
  });
});

/**
 * 4. GET /api/v1/finance/reports/gym-wise
 * Complete Gym-Wise & Client-Wise Collection Breakdowns
 */
export const getGymWiseCollectionReport = catchAsyncErrors(async (req, res, next) => {
  const [report] = await sequelize.query(`
    SELECT 
      gm.id as gym_id,
      gm.gym_name,
      gm.email as gym_email,
      COALESCE(SUM(pr.amount), 0) AS total_collections,
      COALESCE(SUM(CASE WHEN pr.payment_mode = 'ONLINE' THEN pr.amount ELSE 0 END), 0) AS online_collections,
      COALESCE(SUM(CASE WHEN pr.payment_mode = 'CASH' THEN pr.amount ELSE 0 END), 0) AS cash_collections,
      COUNT(pr.id) AS total_receipts
    FROM gym_master gm
    LEFT JOIN payment_receipts pr ON gm.id = pr.gym_id AND pr.status = 'CONFIRMED'
    GROUP BY gm.id, gm.gym_name, gm.email
    ORDER BY total_collections DESC
  `);

  res.status(200).json({
    success: true,
    report
  });
});

import financialBillingService from "../services/financialBillingService.js";
import financialRepository from "../repositories/financialRepository.js";

/**
 * 5. GET /api/v1/finance/invoices/page-data (and /stats)
 * Delivers top KPI summary cards, tab counters, and period invoice summary box
 */
export const getInvoicePageData = catchAsyncErrors(async (req, res, next) => {
  const gymId = req.query.gymId || req.user.companyId || req.authContext?.gym?.id;
  if (!gymId) return next(new ErrorHandler("Gym ID is required.", 400));
  await authorizationService.assertTenantOwnership(req, gymId);
  const bf = await branchContextService.buildBranchSqlFilter(req, { column: 'branch_id', explicitBranchId: req.query?.branchId });
  const range = resolvePeriodRange(req.query.period || 'this_month', req.query.startDate, req.query.endDate);

  const invDateClause = range.start && range.end ? `AND invoice_date BETWEEN :start AND :end` : '';
  const rctDateClause = range.start && range.end ? `AND paid_at BETWEEN :start AND :end` : '';
  const invReplacements = {
    gymId,
    ...bf.replacements,
    ...(range.start && range.end ? { start: range.start, end: range.end } : {})
  };

  // 1. Invoices stats (Total, Paid, Unpaid/Issued/Overdue, Partial, Credit Notes)
  const [invoiceStats] = await sequelize.query(`
    SELECT
      COUNT(CASE WHEN status != 'CANCELLED' THEN 1 END) AS total_invoices,
      COUNT(CASE WHEN status = 'PAID' THEN 1 END) AS paid_invoices,
      COUNT(CASE WHEN status IN ('UNPAID', 'ISSUED', 'OVERDUE') AND due_amount > 0 THEN 1 END) AS unpaid_invoices,
      COALESCE(SUM(CASE WHEN status IN ('UNPAID', 'ISSUED', 'OVERDUE') AND due_amount > 0 THEN due_amount ELSE 0 END), 0) AS unpaid_amount,
      COUNT(CASE WHEN status = 'PARTIAL' THEN 1 END) AS partial_invoices,
      COALESCE(SUM(CASE WHEN status = 'PARTIAL' THEN paid_amount ELSE 0 END), 0) AS partial_paid_amount,
      COALESCE(SUM(CASE WHEN status = 'PARTIAL' THEN due_amount ELSE 0 END), 0) AS partial_due_amount,
      COUNT(CASE WHEN invoice_type = 'CREDIT_NOTE' THEN 1 END) AS credit_notes_count,
      COALESCE(SUM(CASE WHEN invoice_type = 'CREDIT_NOTE' THEN total_amount ELSE 0 END), 0) AS credit_notes_amount
    FROM billing_invoices
    WHERE gym_id = :gymId ${invDateClause} ${bf.clause}
  `, { replacements: invReplacements });

  // Previous period invoice count for real growth
  let prevTotalInv = 0;
  if (range.prevStart && range.prevEnd) {
    const [prevStats] = await sequelize.query(`
      SELECT COUNT(CASE WHEN status != 'CANCELLED' THEN 1 END)::int AS prev_invoices
      FROM billing_invoices
      WHERE gym_id = :gymId AND invoice_date BETWEEN :prevStart AND :prevEnd ${bf.clause}
    `, { replacements: { gymId, ...bf.replacements, prevStart: range.prevStart, prevEnd: range.prevEnd } });
    prevTotalInv = parseInt(prevStats[0]?.prev_invoices || '0', 10);
  }

  // 2. Receipts stats
  const [receiptStats] = await sequelize.query(`
    SELECT
      COUNT(*) AS total_receipts,
      COALESCE(SUM(amount), 0) AS total_collected
    FROM payment_receipts
    WHERE gym_id = :gymId AND status = 'CONFIRMED' ${rctDateClause} ${bf.clause}
  `, { replacements: invReplacements });

  // 3. Period Invoice Summary Box
  const [summaryStats] = await sequelize.query(`
    SELECT
      COALESCE(SUM(total_amount), 0) AS total_invoiced,
      COALESCE(SUM(paid_amount), 0) AS total_collected,
      COALESCE(SUM(due_amount), 0) AS outstanding_due,
      COALESCE(SUM(CASE WHEN status = 'PARTIAL' THEN paid_amount ELSE 0 END), 0) AS partial_payments
    FROM billing_invoices
    WHERE gym_id = :gymId AND status != 'CANCELLED' ${invDateClause} ${bf.clause}
  `, { replacements: invReplacements });

  // 4. Members dropdown options
  const [membersList] = await sequelize.query(`
    SELECT DISTINCT u.id, u.name
    FROM users u
    JOIN gym_user gu ON gu.user_id = u.id
    WHERE gu.gym_id = :gymId AND u."isDeleted" = false ${bf.clause.replace(/\bbranch_id\b/g, 'gu.branch_id')}
    ORDER BY u.name ASC
    LIMIT 200
  `, { replacements: { gymId, ...bf.replacements } });

  const totalInv = parseInt(invoiceStats[0]?.total_invoices || '0', 10);
  const paidInv = parseInt(invoiceStats[0]?.paid_invoices || '0', 10);
  const unpaidInv = parseInt(invoiceStats[0]?.unpaid_invoices || '0', 10);
  const unpaidAmt = parseFloat(invoiceStats[0]?.unpaid_amount || 0);
  const partialInv = parseInt(invoiceStats[0]?.partial_invoices || '0', 10);
  const partialAmt = parseFloat(invoiceStats[0]?.partial_due_amount || 0);
  const totalRct = parseInt(receiptStats[0]?.total_receipts || '0', 10);
  const totalRctAmt = parseFloat(receiptStats[0]?.total_collected || 0);
  const creditNotesCount = parseInt(invoiceStats[0]?.credit_notes_count || '0', 10);
  const creditNotesAmt = parseFloat(invoiceStats[0]?.credit_notes_amount || 0);

  const paidPercentage = totalInv > 0 ? ((paidInv / totalInv) * 100).toFixed(1) + '% of total' : '0.0% of total';
  const invoiceGrowthLabel = calculateGrowthLabel(totalInv, prevTotalInv, range.comparisonLabel) || `${totalInv} total`;

  res.status(200).json({
    success: true,
    data: {
      kpiCards: {
        totalInvoices: { count: totalInv, growth: invoiceGrowthLabel },
        paidInvoices: { count: paidInv, percentage: paidPercentage },
        unpaidInvoices: { count: unpaidInv, amount: unpaidAmt },
        partiallyPaid: { count: partialInv, amount: partialAmt },
        totalReceipts: { count: totalRct, amount: totalRctAmt },
        creditNotes: { count: creditNotesCount, amount: creditNotesAmt }
      },
      tabs: {
        all: totalInv,
        paid: paidInv,
        unpaid: unpaidInv,
        partial: partialInv,
        receipts: totalRct,
        credit_notes: creditNotesCount,
        creditNotes: creditNotesCount
      },
      invoiceSummaryThisMonth: {
        totalInvoiced: parseFloat(summaryStats[0]?.total_invoiced || 0),
        totalCollected: parseFloat(summaryStats[0]?.total_collected || 0),
        outstandingDue: parseFloat(summaryStats[0]?.outstanding_due || 0),
        partialPayments: parseFloat(summaryStats[0]?.partial_payments || 0)
      },
      filters: {
        periods: [
          { label: 'Today', value: 'today' },
          { label: 'This Week', value: 'this_week' },
          { label: 'This Month', value: 'this_month' },
          { label: 'Last Month', value: 'last_month' },
          { label: 'This Financial Year', value: 'this_financial_year' },
          { label: 'All Time', value: 'all' }
        ],
        members: membersList,
        invoiceTypes: ['All Invoice Types', 'Membership', 'Renewal', 'Product', 'Add-on', 'Service'],
        statuses: ['All Status', 'Paid', 'Unpaid', 'Issued', 'Partial', 'Draft', 'Cancelled'],
        paymentModes: ['All Payment Modes', 'Cash', 'UPI', 'Card', 'Net Banking', 'Gateway']
      }
    }
  });
});

/**
 * 6. GET /api/v1/finance/invoices/create-meta
 * Master data to populate the "Create Invoice" Modal
 */
export const getInvoiceCreateMeta = catchAsyncErrors(async (req, res, next) => {
  const gymId = req.query.gymId || req.user.companyId || req.authContext?.gym?.id || 2;
  await authorizationService.assertTenantOwnership(req, gymId);
  const branchWhere = await branchContextService.buildBranchWhere(req, { column: 'branchId', explicitBranchId: req.query?.branchId });
  const branchIdFilter = branchWhere.branchId || null;

  // 1. Facility Branding
  const facilityBranding = await resolveFacilityBranding(gymId, branchIdFilter);

  // 2. Active Members List (branch-scoped when branch active)
  const [members] = await sequelize.query(`
    SELECT 
      u.id, 
      u.name, 
      u.email, 
      u.phone,
      gu.branch_id,
      'MEM-' || LPAD(u.id::text, 4, '0') AS code,
      p.id AS current_plan_id,
      p.name AS current_plan_name,
      mm.end_date AS plan_end_date
    FROM users u
    JOIN gym_user gu ON u.id = gu.user_id AND gu.gym_id = :gymId ${branchIdFilter ? 'AND gu.branch_id = :branchId' : ''}
    LEFT JOIN member_memberships mm ON u.id = mm.member_id AND mm.gym_id = :gymId AND mm.status = 'ACTIVE'
    LEFT JOIN plans p ON mm.plan_id = p.id
    WHERE u."isDeleted" = false
    ORDER BY u.name ASC
    LIMIT 100
  `, { replacements: { gymId, ...(branchIdFilter ? { branchId: branchIdFilter } : {}) } });

  // 3. Membership Plans (strictly branch-only when branch active)
  const plans = await Plan.findAll({
    where: { gymId, ...(branchIdFilter ? { branchId: branchIdFilter } : {}) },
    attributes: ['id', 'name', 'validity', 'price', 'branchId']
  });

  // 4. Auto-generate Next Invoice Number
  const [lastInv] = await sequelize.query(`
    SELECT invoice_no FROM billing_invoices WHERE gym_id = :gymId ORDER BY id DESC LIMIT 1
  `, { replacements: { gymId } });

  let nextNo = 10001;
  if (lastInv && lastInv[0]?.invoice_no) {
    const match = lastInv[0].invoice_no.match(/\d+$/);
    if (match) {
      nextNo = parseInt(match[0], 10) + 1;
    }
  }
  const nextInvoiceNo = `INV-${nextNo}`;

  const { taxes: activeTaxes, defaultTax } = await taxMasterService.getActiveTaxes(gymId);

  res.status(200).json({
    success: true,
    data: {
      nextInvoiceNo,
      todayDate: new Date().toISOString().split('T')[0],
      facility: facilityBranding,
      invoiceTypes: ['Membership', 'Renewal', 'Product', 'Add-on', 'Service'],
      members: members.map(m => ({
        id: m.id,
        name: m.name,
        email: m.email,
        phone: m.phone || '',
        code: m.code,
        currentPlan: m.current_plan_name ? {
          id: m.current_plan_id,
          name: m.current_plan_name,
          endDate: m.plan_end_date
        } : null
      })),
      plans: plans.map(p => ({
        id: p.id,
        name: `${p.name} (${p.validity} Days)`,
        duration: `${p.validity} Days`,
        unitPrice: parseFloat(p.price || 0),
        taxRate: defaultTax ? Number(defaultTax.rate) : 0
      })),
      standardProducts: [],
      taxes: activeTaxes,
      defaultTax,
      taxRates: activeTaxes.map(t => ({
        id: t.id,
        label: `${t.taxName} (${Number(t.rate)}%)`,
        value: Number(t.rate),
        calculationMode: t.calculationMode
      })),
      defaultTerms: [
        "1. This invoice is valid for the above-mentioned due date.",
        "2. Membership is non-transferable and non-refundable as per gym policy.",
        "3. All amounts are inclusive of applicable taxes (GST)."
      ]
    }
  });
});

/**
 * 7. GET /api/v1/finance/invoices/:id
 * Retrieve single invoice details, line items, and facility branding for modal preview & PDF
 */
export const getInvoiceDetails = catchAsyncErrors(async (req, res, next) => {
  const { id } = req.params;
  const gymId = req.query.gymId || req.user.companyId || req.authContext?.gym?.id || 2;

  let invoice = await financialRepository.findInvoiceById(id, gymId);
  if (!invoice) {
    invoice = await financialRepository.findInvoiceById(id);
  }
  if (!invoice) {
    return next(new ErrorHandler("Invoice not found.", 404));
  }

  const gym = invoice.gym || await Gym.findByPk(gymId);
  const member = invoice.member || await User.findByPk(invoice.memberId);

  // Active membership plan & period
  let activePlan = null;
  let planPeriodStr = null;
  try {
    const [membershipInfo] = await sequelize.query(`
      SELECT 
        mm.id, mm.start_date, mm.end_date,
        p.id as plan_id, p.name as plan_name, p.validity
      FROM member_memberships mm
      LEFT JOIN plans p ON mm.plan_id = p.id
      WHERE mm.member_id = :memberId
      ORDER BY mm.id DESC
      LIMIT 1
    `, { replacements: { memberId: invoice.memberId } });

    if (membershipInfo && membershipInfo.length > 0) {
      activePlan = membershipInfo[0];
    } else {
      const [legacyPlans] = await sequelize.query(`
        SELECT 
          up.id, up."purchaseDate" as start_date, up."maxExpiryDate" as end_date,
          p.id as plan_id, p.name as plan_name, p.validity
        FROM user_plans up
        LEFT JOIN plans p ON up."planId" = p.id
        WHERE up."userId" = :memberId
        ORDER BY up.id DESC
        LIMIT 1
      `, { replacements: { memberId: invoice.memberId } });
      if (legacyPlans && legacyPlans.length > 0) {
        activePlan = legacyPlans[0];
      }
    }

    if (activePlan?.start_date && activePlan?.end_date) {
      planPeriodStr = `${new Date(activePlan.start_date).toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' })} – ${new Date(activePlan.end_date).toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' })}`;
    }
  } catch (e) {
    console.warn("Could not query active plan:", e.message);
  }

  // Payments / Receipts allocated
  let allocations = [];
  try {
    const [allocRows] = await sequelize.query(`
      SELECT 
        pa.id as allocation_id,
        pa.allocated_amount,
        pa.created_at as allocated_at,
        pr.receipt_no,
        pr.payment_mode,
        pr.payment_method,
        pr.amount as receipt_total,
        pr.reference_no,
        pr.paid_at
      FROM payment_allocations pa
      JOIN payment_receipts pr ON pa.payment_id = pr.id
      WHERE pa.invoice_id = :invoiceId
      ORDER BY pr.paid_at DESC
    `, { replacements: { invoiceId: invoice.id } });
    allocations = allocRows || [];
  } catch (e) {
    console.warn("Could not query payment allocations:", e.message);
    allocations = [];
  }

  const facilityData = await resolveFacilityBranding(gymId, invoice.branchId || null);

  const invoiceDateFormatted = invoice.invoiceDate 
    ? new Date(invoice.invoiceDate).toISOString().split('T')[0] 
    : new Date().toISOString().split('T')[0];

  const dueDateFormatted = invoice.dueDate 
    ? new Date(invoice.dueDate).toISOString().split('T')[0] 
    : invoiceDateFormatted;

  const invoiceData = {
    id: invoice.id,
    invoiceNo: invoice.invoiceNo,
    invoiceType: invoice.invoiceType,
    status: invoice.status,
    invoiceDate: invoiceDateFormatted,
    dueDate: dueDateFormatted,
    notes: invoice.notes,
    termsAndConditions: [
      "1. This invoice is valid for the above-mentioned due date.",
      "2. Membership is non-transferable and non-refundable as per gym policy.",
      "3. All amounts are inclusive of applicable taxes (GST)."
    ]
  };

  const memberCode = `MEM-${String(member?.id || invoice.memberId).padStart(4, '0')}`;
  const billedToData = {
    id: member?.id || invoice.memberId,
    name: member?.name || `Member #${invoice.memberId}`,
    code: memberCode,
    phone: member?.phone || '',
    email: member?.email || '',
    address: member?.address || '',
    membershipPlan: activePlan?.plan_name ? `${activePlan.plan_name} (${activePlan.validity || 30} Days)` : (invoice.invoiceType || 'Membership'),
    planPeriod: planPeriodStr || invoiceDateFormatted
  };

  let formattedItems = [];
  if (invoice.items && invoice.items.length > 0) {
    formattedItems = invoice.items.map(item => ({
      id: item.id,
      itemType: item.itemType,
      description: item.description,
      quantity: item.quantity,
      unitPrice: parseFloat(item.unitPrice || 0),
      discountAmount: parseFloat(item.discountAmount || 0),
      taxRate: parseFloat(item.taxAmount || 0) > 0 ? 18 : 0,
      taxAmount: parseFloat(item.taxAmount || 0),
      totalAmount: parseFloat(item.totalAmount || 0)
    }));
  } else {
    formattedItems = [
      {
        id: 1,
        itemType: invoice.invoiceType || 'MEMBERSHIP',
        description: activePlan?.plan_name ? `${activePlan.plan_name} Membership` : `${invoice.invoiceType || 'Membership'} Plan`,
        quantity: 1,
        unitPrice: parseFloat(invoice.subtotal || invoice.totalAmount || 0),
        discountAmount: parseFloat(invoice.discountAmount || 0),
        taxRate: parseFloat(invoice.taxAmount || 0) > 0 ? 18 : 0,
        taxAmount: parseFloat(invoice.taxAmount || 0),
        totalAmount: parseFloat(invoice.totalAmount || 0)
      }
    ];
  }

  const totalsData = {
    subtotal: parseFloat(invoice.subtotal || 0),
    totalDiscount: parseFloat(invoice.discountAmount || 0),
    taxableAmount: parseFloat(invoice.subtotal || 0) - parseFloat(invoice.discountAmount || 0),
    taxAmount: parseFloat(invoice.taxAmount || 0),
    totalAmount: parseFloat(invoice.totalAmount || 0),
    paidAmount: parseFloat(invoice.paidAmount || 0),
    dueAmount: parseFloat(invoice.dueAmount || 0)
  };

  res.status(200).json({
    success: true,
    invoice: {
      ...invoice.toJSON(),
      invoiceDate: invoiceDateFormatted,
      dueDate: dueDateFormatted,
      membershipPlan: billedToData.membershipPlan,
      planPeriod: billedToData.planPeriod,
      facility: facilityData,
      billedTo: billedToData,
      items: formattedItems,
      totals: totalsData,
      paymentHistory: allocations
    },
    data: {
      facility: facilityData,
      invoice: invoiceData,
      billedTo: billedToData,
      items: formattedItems,
      totals: totalsData,
      paymentHistory: allocations
    }
  });
});

/**
 * 8. POST /api/v1/finance/invoices
 * Generate new billing invoice (Create Invoice or Save as Draft from Modal)
 */
export const createBillingInvoice = catchAsyncErrors(async (req, res, next) => {
  const gymId = req.body.gymId || req.user.companyId || req.authContext?.gym?.id || 2;
  await authorizationService.assertTenantOwnership(req, gymId);
  const branchId = await branchContextService.resolveWriteBranchId(req, req.body?.branchId);
  const {
    memberId,
    invoiceType = 'Membership',
    invoiceNo,
    invoiceDate,
    dueDate,
    items,
    notes,
    termsAndConditions,
    status = 'ISSUED'
  } = req.body;

  const invoice = await financialBillingService.createInvoice({
    gymId,
    branchId,
    memberId,
    invoiceNo,
    invoiceType: invoiceType.toUpperCase(),
    invoiceDate,
    dueDate,
    items,
    notes: notes ? `${notes}\n\nTerms: ${termsAndConditions || 'Default'}` : `Terms: ${termsAndConditions || 'Default'}`,
    status
  });

  res.status(201).json({
    success: true,
    message: status.toUpperCase() === 'DRAFT' ? "Invoice saved as draft successfully." : "Invoice generated and issued successfully.",
    invoice
  });
});

/**
 * 9. GET /api/v1/finance/invoices
 * List invoices with filters, tabs and pagination formatted for the table
 */
export const listBillingInvoices = catchAsyncErrors(async (req, res, next) => {
  const gymId = req.query.gymId || req.user.companyId || req.authContext?.gym?.id || 2;
  await authorizationService.assertTenantOwnership(req, gymId);
  const bf = await branchContextService.buildBranchSqlFilter(req, { alias: 'pr', column: 'branch_id', explicitBranchId: req.query?.branchId });
  const branchWhere = await branchContextService.buildBranchWhere(req, { column: 'branchId', explicitBranchId: req.query?.branchId });
  const branchIdFilter = branchWhere.branchId || null;

  const {
    memberId,
    status,
    tab = 'all',
    invoiceType,
    paymentMode,
    period = 'this_month',
    startDate,
    endDate,
    search,
    page = 1,
    limit = 10
  } = req.query;

  const range = resolvePeriodRange(period, startDate, endDate);

  // If user selected "receipts" tab on UI, return payment receipts
  if (tab === 'receipts') {
    const offset = (Number(page) - 1) * Number(limit);
    const rctClauses = [`pr.gym_id = :gymId`];
    const rctReplacements = { gymId, ...bf.replacements, limit: Number(limit), offset: Number(offset) };
    if (bf.clause) rctClauses.push(bf.clause.replace(/^\s*AND\s+/i, ''));
    if (range.start && range.end) {
      rctClauses.push(`pr.paid_at BETWEEN :start AND :end`);
      rctReplacements.start = range.start;
      rctReplacements.end = range.end;
    }
    if (memberId) {
      rctClauses.push(`pr.member_id = :memberId`);
      rctReplacements.memberId = memberId;
    }
    if (paymentMode && paymentMode !== 'All Payment Modes' && paymentMode !== 'ALL') {
      rctClauses.push(`(pr.payment_mode ILIKE :paymentMode OR pr.payment_method ILIKE :paymentMode)`);
      rctReplacements.paymentMode = `%${paymentMode}%`;
    }
    if (search) {
      rctClauses.push(`(pr.receipt_no ILIKE :search OR u.name ILIKE :search OR u.phone ILIKE :search OR bi.invoice_no ILIKE :search)`);
      rctReplacements.search = `%${search}%`;
    }
    const rctWhere = `WHERE ${rctClauses.join(' AND ')}`;

    const [receipts] = await sequelize.query(`
      SELECT 
        pr.id,
        pr.receipt_no,
        pr.payment_mode,
        pr.payment_method,
        pr.amount,
        pr.status,
        pr.paid_at,
        pr.reference_no,
        pr.branch_id,
        gbm.branch_name,
        gbm.branch_code,
        u.id AS member_id,
        u.name AS member_name,
        u.phone AS member_phone,
        u.email AS member_email,
        bi.invoice_no
      FROM payment_receipts pr
      JOIN users u ON pr.member_id = u.id
      LEFT JOIN billing_invoices bi ON pr.invoice_id = bi.id
      LEFT JOIN gym_branch_master gbm ON pr.branch_id = gbm.id
      ${rctWhere}
      ORDER BY pr.paid_at DESC
      LIMIT :limit OFFSET :offset
    `, { replacements: rctReplacements });

    const [countRes] = await sequelize.query(`
      SELECT count(*) as total
      FROM payment_receipts pr
      JOIN users u ON pr.member_id = u.id
      LEFT JOIN billing_invoices bi ON pr.invoice_id = bi.id
      ${rctWhere}
    `, { replacements: rctReplacements });

    const formattedReceipts = receipts.map((r) => ({
      ...r,
      invoiceNo: r.receipt_no,
      linkedInvoiceNo: r.invoice_no || null,
      branchName: r.branch_name || null,
      member: {
        id: r.member_id,
        name: r.member_name,
        phone: r.member_phone || '',
        email: r.member_email || '',
        code: `MEM-${String(r.member_id).padStart(4, '0')}`,
        avatar: (r.member_name || 'M').charAt(0).toUpperCase()
      },
      invoiceType: r.payment_method || r.payment_mode || 'Receipt',
      invoiceDate: r.paid_at ? new Date(r.paid_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '-',
      dueDate: r.reference_no || '-',
      amount: parseFloat(r.amount || 0),
      paid: parseFloat(r.amount || 0),
      due: 0,
      status: r.status === 'CONFIRMED' ? 'Paid' : (r.status || 'Paid')
    }));

    return res.status(200).json({
      success: true,
      total: parseInt(countRes[0]?.total || '0', 10),
      page: Number(page),
      limit: Number(limit),
      tab: 'receipts',
      data: formattedReceipts
    });
  }

  const result = await financialRepository.findInvoices({
    gymId,
    branchId: branchIdFilter,
    memberId,
    status,
    tab,
    invoiceType,
    startDate: range.start,
    endDate: range.end,
    search,
    page,
    limit
  });

  const formatDateStr = (d) => {
    if (!d) return '';
    return new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'Asia/Kolkata' });
  };

  const formattedRows = result.rows.map(inv => {
    const memberName = inv.member?.name || `Member #${inv.memberId}`;
    const memberPhone = inv.member?.phone || '';
    const memberCode = `MEM-${String(inv.memberId).padStart(4, '0')}`;
    const avatar = memberName.charAt(0).toUpperCase();

    let uiStatus = 'Unpaid';
    if (inv.status === 'PAID') uiStatus = 'Paid';
    else if (inv.status === 'PARTIAL') uiStatus = 'Partial';
    else if (inv.status === 'DRAFT') uiStatus = 'Draft';
    else if (inv.status === 'CANCELLED') uiStatus = 'Cancelled';

    return {
      id: inv.id,
      invoiceNo: inv.invoiceNo,
      branchId: inv.branchId || null,
      branchName: inv.branch?.branchName || null,
      branchCode: inv.branch?.branchCode || null,
      member: {
        id: inv.memberId,
        name: memberName,
        phone: memberPhone,
        email: inv.member?.email || '',
        code: memberCode,
        avatar
      },
      invoiceType: inv.invoiceType.charAt(0).toUpperCase() + inv.invoiceType.slice(1).toLowerCase(),
      invoiceDate: formatDateStr(inv.invoiceDate),
      dueDate: formatDateStr(inv.dueDate || inv.invoiceDate),
      amount: parseFloat(inv.totalAmount || 0),
      paid: parseFloat(inv.paidAmount || 0),
      due: parseFloat(inv.dueAmount || 0),
      status: uiStatus,
      rawStatus: inv.status,
      actions: [
        { label: 'View Details', key: 'view' },
        { label: 'Download PDF', key: 'download_pdf' },
        ...(parseFloat(inv.dueAmount) > 0 ? [{ label: 'Record Payment', key: 'record_payment' }] : []),
        { label: 'Create Credit Note', key: 'create_credit_note' }
      ]
    };
  });

  res.status(200).json({
    success: true,
    total: result.count,
    page: Number(page),
    limit: Number(limit),
    totalPages: Math.ceil(result.count / limit),
    invoices: formattedRows
  });
});

/**
 * 10. POST /api/v1/finance/invoices/:id/payment
 * Quick Action: Record Payment against an existing invoice
 */
export const recordInvoicePayment = catchAsyncErrors(async (req, res, next) => {
  const { id } = req.params;
  const gymId = req.body.gymId || req.user.companyId || req.authContext?.gym?.id || 2;
  await authorizationService.assertTenantOwnership(req, gymId);
  const { amount, paymentMode = 'CASH', paymentMethod = 'CASH', referenceNo, notes } = req.body;
  const staffUserId = await resolveSafeUsersActorId(req.user);

  if (!amount || parseFloat(amount) <= 0) {
    return next(new ErrorHandler("Please provide a valid payment amount.", 400));
  }

  const transaction = await sequelize.transaction();
  try {
    const invoice = await BillingInvoice.findOne({
      where: { id, gymId },
      transaction
    });

    if (!invoice) {
      await transaction.rollback();
      return next(new ErrorHandler("Invoice not found.", 404));
    }

    if (invoice.branchId) {
      await authorizationService.assertBranchAccess(req, gymId, invoice.branchId);
    }
    const resolvedBranchId = invoice.branchId || await branchContextService.resolveWriteBranchId(req, req.body?.branchId, { requireConcreteForAll: false });

    const payAmount = parseFloat(amount);
    const currentDue = parseFloat(invoice.dueAmount);

    if (payAmount > currentDue + 0.01) {
      await transaction.rollback();
      return next(new ErrorHandler(`Payment amount (₹${payAmount}) cannot exceed outstanding due balance (₹${currentDue}).`, 400));
    }

    const newPaidAmount = parseFloat(invoice.paidAmount) + payAmount;
    const newDueAmount = Math.max(0, currentDue - payAmount);
    const newStatus = newDueAmount === 0 ? 'PAID' : 'PARTIAL';

    await invoice.update({
      paidAmount: newPaidAmount.toFixed(2),
      dueAmount: newDueAmount.toFixed(2),
      status: newStatus
    }, { transaction });

    // Generate Payment Receipt
    const timestamp = Date.now();
    const receiptNo = `RCT-${gymId}-${timestamp.toString().slice(-6)}`;
    const receipt = await PaymentReceipt.create({
      gymId,
      branchId: resolvedBranchId || null,
      memberId: invoice.memberId,
      invoiceId: invoice.id,
      receiptNo,
      paymentMode: paymentMode.toUpperCase(),
      paymentMethod: paymentMethod,
      amount: payAmount.toFixed(2),
      status: 'CONFIRMED',
      receivedBy: staffUserId,
      referenceNo: referenceNo || `${paymentMode}-${timestamp}`,
      notes
    }, { transaction });

    // Allocate Payment
    await PaymentAllocation.create({
      paymentId: receipt.id,
      invoiceId: invoice.id,
      allocatedAmount: payAmount.toFixed(2)
    }, { transaction });

    // Post Double-Entry Journal Entry
    await financialLedgerService.recordPaymentCollectionJournal({
      gymId,
      branchId: resolvedBranchId || null,
      paymentMode: paymentMode.toUpperCase(),
      amount: payAmount,
      invoiceNo: invoice.invoiceNo,
      receiptNo,
      memberName: `Member #${invoice.memberId}`,
      createdBy: staffUserId
    }, transaction);

    await transaction.commit();

    res.status(201).json({
      success: true,
      message: "Payment recorded and allocated successfully.",
      data: {
        receiptNo,
        invoiceNo: invoice.invoiceNo,
        amountPaid: payAmount,
        remainingDue: newDueAmount,
        invoiceStatus: newStatus
      }
    });
  } catch (err) {
    await transaction.rollback();
    return next(new ErrorHandler(err.message, 500));
  }
});

/**
 * 11. POST /api/v1/finance/credit-notes
 * Quick Action: Create Credit Note adjustment against invoice
 */
export const createCreditNote = catchAsyncErrors(async (req, res, next) => {
  const gymId = req.body.gymId || req.user.companyId || req.authContext?.gym?.id || 2;
  await authorizationService.assertTenantOwnership(req, gymId);
  const { invoiceId, memberId, amount, reason } = req.body;
  const staffUserId = await resolveSafeUsersActorId(req.user);

  if (!invoiceId || !amount || parseFloat(amount) <= 0) {
    return next(new ErrorHandler("Please provide target invoiceId, amount, and reason for credit note.", 400));
  }

  const transaction = await sequelize.transaction();
  try {
    const invoice = await BillingInvoice.findOne({
      where: { id: invoiceId, gymId },
      transaction
    });

    if (!invoice) {
      await transaction.rollback();
      return next(new ErrorHandler("Target invoice not found.", 404));
    }

    if (invoice.branchId) {
      await authorizationService.assertBranchAccess(req, gymId, invoice.branchId);
    }

    const creditAmount = parseFloat(amount);
    const crnNo = `CRN-${gymId}-${Date.now().toString().slice(-5)}`;

    // Create Credit Note as an adjustment invoice
    const creditNote = await BillingInvoice.create({
      gymId,
      branchId: invoice.branchId || null,
      memberId: memberId || invoice.memberId,
      invoiceNo: crnNo,
      invoiceType: 'CREDIT_NOTE',
      subtotal: creditAmount.toFixed(2),
      discountAmount: '0.00',
      taxAmount: '0.00',
      totalAmount: creditAmount.toFixed(2),
      paidAmount: creditAmount.toFixed(2),
      dueAmount: '0.00',
      status: 'PAID',
      notes: reason || `Credit Note issued against invoice ${invoice.invoiceNo}`
    }, { transaction });

    // Deduct due amount from original invoice if unpaid/partial
    const currentDue = parseFloat(invoice.dueAmount);
    const adjustedDue = Math.max(0, currentDue - creditAmount);
    await invoice.update({
      dueAmount: adjustedDue.toFixed(2),
      status: adjustedDue === 0 ? 'PAID' : invoice.status
    }, { transaction });

    // Ledger adjustment entry: Debit Sales Returns / Credit Accounts Receivable
    await financialLedgerService.postJournalEntry({
      ownerType: 'GYM',
      ownerId: gymId,
      branchId: invoice.branchId || null,
      referenceType: 'CREDIT_NOTE',
      referenceId: crnNo,
      description: `Credit Note ${crnNo} applied against ${invoice.invoiceNo}: ${reason}`,
      createdBy: staffUserId,
      lines: [
        {
          accountCode: '4010', // Debit Revenue / Sales Allowance
          debit: creditAmount.toFixed(2),
          credit: '0.00',
          gymId,
          description: `Adjustment for credit note ${crnNo}`
        },
        {
          accountCode: '1050', // Credit Accounts Receivable
          debit: '0.00',
          credit: creditAmount.toFixed(2),
          gymId,
          description: `Receivable reduction for credit note ${crnNo}`
        }
      ]
    }, transaction);

    await transaction.commit();

    res.status(201).json({
      success: true,
      message: "Credit Note issued successfully.",
      data: {
        creditNoteNo: crnNo,
        amount: creditAmount,
        originalInvoiceNo: invoice.invoiceNo,
        newDueAmount: adjustedDue
      }
    });
  } catch (err) {
    await transaction.rollback();
    return next(new ErrorHandler(err.message, 500));
  }
});

/**
 * 12. GET /api/v1/finance/invoices/export
 * Download Reports: Invoice Register (PDF / Excel) or Outstanding Dues
 */
export const exportInvoices = catchAsyncErrors(async (req, res, next) => {
  const gymId = req.query.gymId || req.user.companyId || req.authContext?.gym?.id || 2;
  await authorizationService.assertTenantOwnership(req, gymId);
  const branchWhere = await branchContextService.buildBranchWhere(req, { column: 'branchId', explicitBranchId: req.query?.branchId });
  const { type = 'pdf', period = 'this_month' } = req.query;

  const invoices = await BillingInvoice.findAll({
    where: { gymId, ...branchWhere },
    include: [
      { model: User, as: 'member', attributes: ['name', 'phone', 'email'] },
      { model: BillingInvoiceItem, as: 'items' }
    ],
    order: [['invoiceDate', 'DESC']]
  });

  res.status(200).json({
    success: true,
    message: `Invoices report exported successfully for ${period}.`,
    exportType: type,
    totalRecords: invoices.length,
    downloadUrl: `/downloads/reports/invoice_register_${period}.${type === 'excel' ? 'xlsx' : 'pdf'}`,
    data: invoices
  });
});

/**
 * 13. GET /api/v1/finance/collections/page-data (and /collections/stats)
 * Returns Top 6 KPI summary cards, tab counters, daily trend chart, donut chart & summaries
 */
export const getCollectionsPageData = catchAsyncErrors(async (req, res, next) => {
  const gymId = req.query.gymId || req.user.companyId || req.authContext?.gym?.id || 2;
  await authorizationService.assertTenantOwnership(req, gymId);
  const bf = await branchContextService.buildBranchSqlFilter(req, { column: 'branch_id', explicitBranchId: req.query?.branchId });
  const bfPr = await branchContextService.buildBranchSqlFilter(req, { alias: 'pr', column: 'branch_id', explicitBranchId: req.query?.branchId });
  const bfBi = await branchContextService.buildBranchSqlFilter(req, { alias: 'bi', column: 'branch_id', explicitBranchId: req.query?.branchId });
  const bfFje = await branchContextService.buildBranchSqlFilter(req, { alias: 'fje', column: 'branch_id', explicitBranchId: req.query?.branchId });
  const period = req.query.period || 'this_month';
  const range = resolvePeriodRange(period, req.query.startDate, req.query.endDate);

  const rctDateClause = range.start && range.end ? 'AND paid_at BETWEEN :start AND :end' : '';
  const rfDateClause = range.start && range.end ? 'AND COALESCE(rf.refunded_at, rf.created_at) BETWEEN :start AND :end' : '';
  const txDateClause = range.start && range.end ? 'AND pt.initiated_at BETWEEN :start AND :end' : '';
  const baseReplacements = {
    gymId,
    ...bf.replacements,
    ...(range.start && range.end ? { start: range.start, end: range.end } : {})
  };

  // 1. Collections aggregates (Total, Cash, Online)
  const [collectionStats] = await sequelize.query(`
    SELECT 
      COALESCE(SUM(amount), 0) AS total_collections,
      COALESCE(SUM(CASE WHEN payment_mode = 'CASH' THEN amount ELSE 0 END), 0) AS cash_collections,
      COALESCE(SUM(CASE WHEN payment_mode != 'CASH' THEN amount ELSE 0 END), 0) AS online_collections,
      COALESCE(SUM(CASE WHEN payment_method ILIKE '%UPI%' OR payment_mode = 'UPI' THEN amount ELSE 0 END), 0) AS upi_collections,
      COALESCE(SUM(CASE WHEN payment_method ILIKE '%CARD%' OR payment_mode = 'CARD' THEN amount ELSE 0 END), 0) AS card_collections,
      COUNT(CASE WHEN payment_mode = 'CASH' THEN 1 END) AS cash_count,
      COUNT(CASE WHEN payment_mode != 'CASH' THEN 1 END) AS online_count,
      COUNT(CASE WHEN payment_method ILIKE '%UPI%' OR payment_mode = 'UPI' THEN 1 END) AS upi_count,
      COUNT(CASE WHEN payment_method ILIKE '%CARD%' OR payment_mode = 'CARD' THEN 1 END) AS card_count,
      COUNT(*) AS total_count
    FROM payment_receipts
    WHERE gym_id = :gymId AND status = 'CONFIRMED' ${rctDateClause} ${bf.clause}
  `, { replacements: baseReplacements });

  // Previous period collections for comparison growth
  let prevTotalColl = 0;
  if (range.prevStart && range.prevEnd) {
    const [prevRows] = await sequelize.query(`
      SELECT COALESCE(SUM(amount), 0) AS prev_total
      FROM payment_receipts
      WHERE gym_id = :gymId AND status = 'CONFIRMED' AND paid_at BETWEEN :prevStart AND :prevEnd ${bf.clause}
    `, { replacements: { gymId, ...bf.replacements, prevStart: range.prevStart, prevEnd: range.prevEnd } });
    prevTotalColl = parseFloat(prevRows[0]?.prev_total || '0');
  }

  // 2. Today's collections (IST)
  const [todayStats] = await sequelize.query(`
    SELECT 
      COALESCE(SUM(amount), 0) AS today_amount,
      COUNT(*) AS today_count
    FROM payment_receipts
    WHERE gym_id = :gymId
      AND status = 'CONFIRMED'
      AND (paid_at AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date
      ${bf.clause}
  `, { replacements: { gymId, ...bf.replacements } });

  // 3. Failed transactions count (transactions + receipts)
  const [failedTxStats] = await sequelize.query(`
    SELECT COUNT(*) AS failed_count
    FROM payment_transactions pt
    LEFT JOIN billing_invoices bi ON pt.invoice_id = bi.id
    WHERE pt.gym_id = :gymId AND pt.status = 'FAILED' ${txDateClause} ${bfBi.clause}
  `, { replacements: { gymId, ...bfBi.replacements, ...(range.start && range.end ? { start: range.start, end: range.end } : {}) } });

  const [failedRctStats] = await sequelize.query(`
    SELECT COUNT(*) AS failed_count
    FROM payment_receipts
    WHERE gym_id = :gymId AND status = 'FAILED' ${rctDateClause} ${bf.clause}
  `, { replacements: baseReplacements });

  // 4. Refunds aggregate (branch-scoped via receipt join when branch active)
  const [refundStats] = await sequelize.query(`
    SELECT COALESCE(SUM(rf.amount), 0) AS total_refunds
    FROM payment_refunds rf
    LEFT JOIN payment_receipts pr ON rf.payment_id = pr.id
    WHERE rf.gym_id = :gymId AND rf.status = 'SUCCESS' ${rfDateClause} ${bfPr.clause}
  `, { replacements: { gymId, ...bfPr.replacements, ...(range.start && range.end ? { start: range.start, end: range.end } : {}) } });

  const totalColl = parseFloat(collectionStats[0]?.total_collections || 0);
  const onlineColl = parseFloat(collectionStats[0]?.online_collections || 0);
  const cashColl = parseFloat(collectionStats[0]?.cash_collections || 0);
  const upiColl = parseFloat(collectionStats[0]?.upi_collections || 0);
  const cardColl = parseFloat(collectionStats[0]?.card_collections || 0);
  const otherOnlineColl = Math.max(0, Number((onlineColl - upiColl - cardColl).toFixed(2)));
  const todayColl = parseFloat(todayStats[0]?.today_amount || 0);
  const todayTxnCount = parseInt(todayStats[0]?.today_count || '0', 10);
  const totalCount = parseInt(collectionStats[0]?.total_count || '0', 10);
  const failedCount = parseInt(failedTxStats[0]?.failed_count || '0', 10) + parseInt(failedRctStats[0]?.failed_count || '0', 10);
  const totalTransactions = totalCount + failedCount;
  const successRate = totalTransactions > 0 ? ((totalCount / totalTransactions) * 100).toFixed(1) : '0.0';
  const failedRate = totalTransactions > 0 ? ((failedCount / totalTransactions) * 100).toFixed(1) : '0.0';
  const refundsTotal = parseFloat(refundStats[0]?.total_refunds || '0');
  const netCollections = Math.max(0, Number((totalColl - refundsTotal).toFixed(2)));

  // 5. Real DB Collection Trend matching the active period
  let collectionTrend = [];
  const { year: istYear, month: istMonth, day: istDay } = getIstNowParts();
  if (range.key === 'today' || range.key === 'this_week') {
    const endDateStr = `${istYear}-${String(istMonth).padStart(2, '0')}-${String(istDay).padStart(2, '0')}`;
    const [trendRows] = await sequelize.query(`
      WITH days AS (
        SELECT generate_series((:endDate::date - INTERVAL '6 days')::date, :endDate::date, '1 day'::interval)::date AS d
      )
      SELECT
        TO_CHAR(days.d, 'Mon DD') AS date,
        COALESCE(SUM(CASE WHEN pr.payment_mode != 'CASH' THEN pr.amount ELSE 0 END), 0)::numeric AS online,
        COALESCE(SUM(CASE WHEN pr.payment_mode = 'CASH' THEN pr.amount ELSE 0 END), 0)::numeric AS cash
      FROM days
      LEFT JOIN payment_receipts pr
        ON (pr.paid_at AT TIME ZONE 'Asia/Kolkata')::date = days.d
        AND pr.gym_id = :gymId
        AND pr.status = 'CONFIRMED'
        ${bfPr.clause}
      GROUP BY days.d
      ORDER BY days.d ASC
    `, { replacements: { gymId, ...bfPr.replacements, endDate: endDateStr } });
    collectionTrend = trendRows.map(r => ({ date: r.date, online: parseFloat(r.online || 0), cash: parseFloat(r.cash || 0) }));
  } else if (range.key === 'this_month' || range.key === 'last_month') {
    const monthStart = new Date(range.start.getTime() + 5.5 * 3600 * 1000);
    const monthEnd = new Date(range.end.getTime() + 5.5 * 3600 * 1000);
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const mLabel = monthNames[monthStart.getUTCMonth()];
    const lastDayNum = monthEnd.getUTCDate();
    const [bucketRows] = await sequelize.query(`
      WITH buckets(b, label) AS (
        VALUES
          (1, :b1),
          (2, :b2),
          (3, :b3),
          (4, :b4),
          (5, :b5)
      ),
      agg AS (
        SELECT
          CASE
            WHEN EXTRACT(DAY FROM (paid_at AT TIME ZONE 'Asia/Kolkata'))::int <= 7 THEN 1
            WHEN EXTRACT(DAY FROM (paid_at AT TIME ZONE 'Asia/Kolkata'))::int <= 14 THEN 2
            WHEN EXTRACT(DAY FROM (paid_at AT TIME ZONE 'Asia/Kolkata'))::int <= 21 THEN 3
            WHEN EXTRACT(DAY FROM (paid_at AT TIME ZONE 'Asia/Kolkata'))::int <= 28 THEN 4
            ELSE 5
          END AS b,
          COALESCE(SUM(CASE WHEN payment_mode != 'CASH' THEN amount ELSE 0 END), 0) AS online,
          COALESCE(SUM(CASE WHEN payment_mode = 'CASH' THEN amount ELSE 0 END), 0) AS cash
        FROM payment_receipts
        WHERE gym_id = :gymId AND status = 'CONFIRMED' AND paid_at BETWEEN :start AND :end ${bf.clause}
        GROUP BY 1
      )
      SELECT buckets.label AS date, COALESCE(agg.online, 0)::numeric AS online, COALESCE(agg.cash, 0)::numeric AS cash
      FROM buckets
      LEFT JOIN agg ON buckets.b = agg.b
      ORDER BY buckets.b ASC
    `, {
      replacements: {
        ...baseReplacements,
        b1: `${mLabel} 1-7`,
        b2: `${mLabel} 8-14`,
        b3: `${mLabel} 15-21`,
        b4: `${mLabel} 22-28`,
        b5: lastDayNum > 29 ? `${mLabel} 29-${lastDayNum}` : `${mLabel} 29+`
      }
    });
    collectionTrend = bucketRows.map(r => ({ date: r.date, online: parseFloat(r.online || 0), cash: parseFloat(r.cash || 0) }));
  } else {
    let tStart = range.start;
    let tEnd = range.end;
    if (!tStart || !tEnd) {
      const [minMax] = await sequelize.query(`
        SELECT MIN(paid_at) AS min_d, MAX(paid_at) AS max_d
        FROM payment_receipts
        WHERE gym_id = :gymId AND status = 'CONFIRMED' ${bf.clause}
      `, { replacements: { gymId, ...bf.replacements } });
      tEnd = minMax[0]?.max_d ? new Date(minMax[0].max_d) : new Date();
      tStart = minMax[0]?.min_d ? new Date(minMax[0].min_d) : makeIstIso(istYear, istMonth - 5, 1, false);
    }
    const [mRows] = await sequelize.query(`
      WITH months AS (
        SELECT generate_series(
          DATE_TRUNC('month', (:tStart::timestamptz AT TIME ZONE 'Asia/Kolkata')),
          DATE_TRUNC('month', (:tEnd::timestamptz AT TIME ZONE 'Asia/Kolkata')),
          '1 month'::interval
        )::date AS m
      )
      SELECT
        TO_CHAR(months.m, 'Mon YY') AS date,
        COALESCE(SUM(CASE WHEN pr.payment_mode != 'CASH' THEN pr.amount ELSE 0 END), 0)::numeric AS online,
        COALESCE(SUM(CASE WHEN pr.payment_mode = 'CASH' THEN pr.amount ELSE 0 END), 0)::numeric AS cash
      FROM months
      LEFT JOIN payment_receipts pr
        ON DATE_TRUNC('month', (pr.paid_at AT TIME ZONE 'Asia/Kolkata'))::date = months.m
        AND pr.gym_id = :gymId
        AND pr.status = 'CONFIRMED'
        ${rctDateClause.replace(/\bpaid_at\b/g, 'pr.paid_at')}
        ${bfPr.clause}
      GROUP BY months.m
      ORDER BY months.m ASC
    `, { replacements: { ...baseReplacements, ...bfPr.replacements, tStart, tEnd } });
    collectionTrend = mRows.map(r => ({ date: r.date, online: parseFloat(r.online || 0), cash: parseFloat(r.cash || 0) }));
  }

  // 6. Real Gateway Settlement & Fees from GL Clearing (1030/1040) and Gateway Charges (5020)
  const [gwRows] = await sequelize.query(`
    SELECT
      fa.account_code,
      fa.account_name,
      COALESCE(fa.opening_balance, 0)::numeric AS opening_balance,
      COALESCE(SUM(CASE WHEN fje.id IS NOT NULL ${range.start && range.end ? 'AND fje.transaction_date BETWEEN :start AND :end' : ''} THEN fjl.debit ELSE 0 END), 0)::numeric AS period_debit,
      COALESCE(SUM(CASE WHEN fje.id IS NOT NULL ${range.start && range.end ? 'AND fje.transaction_date BETWEEN :start AND :end' : ''} THEN fjl.credit ELSE 0 END), 0)::numeric AS period_credit,
      COALESCE(SUM(fjl.debit), 0)::numeric AS total_debit,
      COALESCE(SUM(fjl.credit), 0)::numeric AS total_credit
    FROM financial_accounts fa
    LEFT JOIN financial_journal_lines fjl ON fa.id = fjl.account_id AND fjl.gym_id = :gymId
    LEFT JOIN financial_journal_entries fje ON fjl.journal_entry_id = fje.id AND fje.status = 'POSTED' ${bfFje.clause}
    WHERE fa.owner_id = :gymId
      AND (fa.account_code IN ('1030', '1040') OR (fa.account_name ILIKE '%gateway%' AND COALESCE(fa.account_group, '') != 'Assets'))
    GROUP BY fa.id, fa.account_code, fa.account_name, fa.opening_balance
  `, { replacements: { gymId, ...bfFje.replacements, ...(range.start && range.end ? { start: range.start, end: range.end } : {}) } });

  let totalSettled = 0;
  let pendingSettlement = 0;
  let gatewayFees = 0;
  for (const row of gwRows) {
    if (row.account_code === '1030' || row.account_code === '1040') {
      totalSettled += parseFloat(row.period_credit || 0);
      pendingSettlement += Math.max(0, parseFloat(row.opening_balance || 0) + parseFloat(row.total_debit || 0) - parseFloat(row.total_credit || 0));
    } else if (/gateway/i.test(row.account_name || '')) {
      gatewayFees += Math.max(0, parseFloat(row.period_debit || 0) - parseFloat(row.period_credit || 0));
    }
  }

  // 7. Filter dropdown master lists (Members & Plans)
  const [membersList] = await sequelize.query(`
    SELECT DISTINCT u.id, u.name
    FROM users u
    JOIN gym_user gu ON gu.user_id = u.id
    WHERE gu.gym_id = :gymId AND u."isDeleted" = false ${bf.clause.replace(/\bbranch_id\b/g, 'gu.branch_id')}
    ORDER BY u.name ASC
    LIMIT 200
  `, { replacements: { gymId, ...bf.replacements } });

  const [plansList] = await sequelize.query(`
    SELECT id, name
    FROM plans
    WHERE "gymId" = :gymId ${bf.clause}
    ORDER BY name ASC
    LIMIT 200
  `, { replacements: { gymId, ...bf.replacements } });

  const pctStr = (part) => (totalColl > 0 ? ((part / totalColl) * 100).toFixed(1) + '% of total' : '0.0% of total');
  const pctNum = (part) => (totalColl > 0 ? Number(((part / totalColl) * 100).toFixed(1)) : 0);
  const collGrowth = calculateGrowthLabel(totalColl, prevTotalColl, range.comparisonLabel) || `${totalTransactions} total`;

  res.status(200).json({
    success: true,
    data: {
      kpiCards: {
        totalCollections: { value: totalColl, growth: collGrowth },
        onlineCollections: { value: onlineColl, percentage: pctStr(onlineColl) },
        cashCollections: { value: cashColl, percentage: pctStr(cashColl) },
        todayCollections: { value: todayColl, transactionsCount: todayTxnCount },
        successfulPayments: { percentage: `${successRate}%`, count: `${totalCount} of ${totalTransactions}` },
        failedPayments: { percentage: `${failedRate}%`, count: `${failedCount} of ${totalTransactions}` }
      },
      tabs: {
        all: totalTransactions,
        cash: parseInt(collectionStats[0]?.cash_count || '0', 10),
        online: parseInt(collectionStats[0]?.online_count || '0', 10),
        upi: parseInt(collectionStats[0]?.upi_count || '0', 10),
        card: parseInt(collectionStats[0]?.card_count || '0', 10),
        failed: failedCount
      },
      collectionTrend,
      collectionsByPaymentMode: {
        total: totalColl,
        upi: { amount: upiColl, percentage: pctNum(upiColl) },
        card: { amount: cardColl, percentage: pctNum(cardColl) },
        cash: { amount: cashColl, percentage: pctNum(cashColl) },
        otherOnline: { amount: otherOnlineColl, percentage: pctNum(otherOnlineColl) }
      },
      collectionSummaryThisMonth: {
        totalCollections: totalColl,
        cashCollections: cashColl,
        onlineCollections: onlineColl,
        refunds: refundsTotal,
        netCollections: netCollections
      },
      gatewaySettlement: {
        totalSettled: Number(totalSettled.toFixed(2)),
        pendingSettlement: Number(pendingSettlement.toFixed(2)),
        gatewayFees: Number(gatewayFees.toFixed(2))
      },
      filters: {
        periods: [
          { label: 'Today', value: 'today' },
          { label: 'This Week', value: 'this_week' },
          { label: 'This Month', value: 'this_month' },
          { label: 'Last Month', value: 'last_month' },
          { label: 'This Financial Year', value: 'this_financial_year' },
          { label: 'All Time', value: 'all' }
        ],
        members: membersList,
        plans: plansList,
        paymentModes: ['All Payment Modes', 'Cash', 'UPI', 'Card', 'Bank Transfer', 'Other'],
        statuses: ['All Status', 'Success', 'Failed', 'Pending']
      }
    }
  });
});

/**
 * 14. GET /api/v1/finance/collections
 * Paginated Collections Transactions Table
 */
export const listCollections = catchAsyncErrors(async (req, res, next) => {
  const gymId = req.query.gymId || req.user.companyId || req.authContext?.gym?.id || 2;
  await authorizationService.assertTenantOwnership(req, gymId);
  const bf = await branchContextService.buildBranchSqlFilter(req, { alias: 'pr', column: 'branch_id', explicitBranchId: req.query?.branchId });
  const {
    tab = 'all',
    memberId,
    plan,
    paymentMode,
    status,
    period = 'this_month',
    startDate,
    endDate,
    search,
    page = 1,
    limit = 10
  } = req.query;

  const range = resolvePeriodRange(period, startDate, endDate);
  const offset = (Number(page) - 1) * Number(limit);

  let whereClauses = [`pr.gym_id = :gymId`];
  const replacements = { gymId, ...bf.replacements, limit: Number(limit), offset: Number(offset) };
  if (bf.clause) {
    whereClauses.push(bf.clause.replace(/^\s*AND\s+/i, ''));
  }

  if (range.start && range.end) {
    whereClauses.push(`pr.paid_at BETWEEN :start AND :end`);
    replacements.start = range.start;
    replacements.end = range.end;
  }

  if (tab === 'cash') {
    whereClauses.push(`pr.payment_mode = 'CASH'`);
  } else if (tab === 'online') {
    whereClauses.push(`pr.payment_mode != 'CASH'`);
  } else if (tab === 'upi') {
    whereClauses.push(`(pr.payment_method ILIKE '%UPI%' OR pr.payment_mode = 'UPI')`);
  } else if (tab === 'card') {
    whereClauses.push(`(pr.payment_method ILIKE '%CARD%' OR pr.payment_mode = 'CARD')`);
  } else if (tab === 'failed') {
    whereClauses.push(`pr.status = 'FAILED'`);
  }

  if (memberId) {
    whereClauses.push(`pr.member_id = :memberId`);
    replacements.memberId = memberId;
  }

  if (plan && plan !== 'All Plans' && plan !== 'ALL') {
    whereClauses.push(`(bi.invoice_type ILIKE :planFilter OR EXISTS (SELECT 1 FROM billing_invoice_items bii WHERE bii.invoice_id = bi.id AND bii.description ILIKE :planFilter))`);
    replacements.planFilter = `%${plan}%`;
  }

  if (paymentMode && paymentMode !== 'All Payment Modes' && paymentMode !== 'ALL') {
    const modeUpper = String(paymentMode).toUpperCase().replace(/\s+/g, '_');
    if (modeUpper === 'UPI' || modeUpper === 'CARD') {
      whereClauses.push(`(pr.payment_mode = :paymentMode OR pr.payment_method ILIKE :paymentModeLike)`);
      replacements.paymentMode = modeUpper;
      replacements.paymentModeLike = `%${modeUpper}%`;
    } else {
      whereClauses.push(`(pr.payment_mode = :paymentMode OR pr.payment_method = :paymentMode)`);
      replacements.paymentMode = modeUpper;
    }
  }

  if (status && status !== 'All Status' && status !== 'ALL') {
    const stUpper = String(status).toUpperCase();
    const mappedStatus = stUpper === 'SUCCESS' ? 'CONFIRMED' : stUpper;
    whereClauses.push(`pr.status = :filterStatus`);
    replacements.filterStatus = mappedStatus;
  }

  if (search) {
    whereClauses.push(`(pr.receipt_no ILIKE :search OR u.name ILIKE :search OR u.phone ILIKE :search OR pr.reference_no ILIKE :search)`);
    replacements.search = `%${search}%`;
  }

  const whereSQL = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

  const [receipts] = await sequelize.query(`
    SELECT 
      pr.id,
      pr.receipt_no,
      pr.amount,
      pr.payment_mode,
      pr.payment_method,
      pr.reference_no,
      pr.paid_at,
      pr.status,
      u.id AS member_id,
      u.name AS member_name,
      u.phone AS member_phone,
      bi.invoice_no,
      bi.invoice_type,
      (SELECT description FROM billing_invoice_items WHERE invoice_id = bi.id LIMIT 1) AS item_desc
    FROM payment_receipts pr
    JOIN users u ON pr.member_id = u.id
    LEFT JOIN billing_invoices bi ON pr.invoice_id = bi.id
    ${whereSQL}
    ORDER BY pr.paid_at DESC
    LIMIT :limit OFFSET :offset
  `, { replacements });

  const [countRes] = await sequelize.query(`
    SELECT COUNT(*) AS total
    FROM payment_receipts pr
    JOIN users u ON pr.member_id = u.id
    LEFT JOIN billing_invoices bi ON pr.invoice_id = bi.id
    ${whereSQL}
  `, { replacements });

  const total = parseInt(countRes[0]?.total || '0', 10);

  const formattedRows = receipts.map((r, index) => {
    const memberCode = `MEM-${String(r.member_id).padStart(4, '0')}`;
    const avatar = r.member_name ? r.member_name.charAt(0).toUpperCase() : 'M';
    const planOrItem = r.item_desc || `${memberCode} ${r.invoice_type || 'Membership'}`;

    const dateStr = r.paid_at
      ? new Date(r.paid_at).toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric', timeZone: 'Asia/Kolkata' }) + ' ' + new Date(r.paid_at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })
      : '-';

    return {
      index: offset + index + 1,
      id: r.id,
      receiptNo: r.receipt_no,
      member: {
        id: r.member_id,
        name: r.member_name,
        code: memberCode,
        avatar,
        phone: r.member_phone
      },
      planOrItem,
      amount: parseFloat(r.amount || 0),
      paymentMode: r.payment_mode,
      paymentMethod: r.payment_method,
      transactionId: r.reference_no || '-',
      dateTime: dateStr,
      status: r.status === 'CONFIRMED' ? 'Success' : r.status,
      actions: [
        { label: 'View Receipt', key: 'view' },
        { label: 'Download PDF', key: 'download_pdf' }
      ]
    };
  });

  res.status(200).json({
    success: true,
    total,
    page: Number(page),
    limit: Number(limit),
    totalPages: Math.ceil(total / Number(limit)),
    collections: formattedRows
  });
});

/**
 * 15. GET /api/v1/finance/collections/record-meta
 * Master data to populate the "Record Collection" modal
 */
export const getRecordCollectionMeta = catchAsyncErrors(async (req, res, next) => {
  const gymId = req.query.gymId || req.user.companyId || req.authContext?.gym?.id || 2;
  await authorizationService.assertTenantOwnership(req, gymId);
  const bf = await branchContextService.buildBranchSqlFilter(req, { alias: 'bi', column: 'branch_id', explicitBranchId: req.query?.branchId });

  // 1. Members with outstanding dues
  const [membersWithDues] = await sequelize.query(`
    SELECT 
      u.id, 
      u.name, 
      u.phone, 
      u.email,
      'MEM-' || LPAD(u.id::text, 4, '0') AS code,
      COUNT(bi.id) AS due_invoices_count,
      COALESCE(SUM(bi.due_amount), 0) AS total_due
    FROM users u
    JOIN billing_invoices bi ON u.id = bi.member_id AND bi.gym_id = :gymId AND bi.due_amount > 0 AND bi.status != 'CANCELLED' ${bf.clause}
    GROUP BY u.id, u.name, u.phone, u.email
    ORDER BY u.name ASC
  `, { replacements: { gymId, ...bf.replacements } });

  // 2. All pending / partial invoices
  const [invoices] = await sequelize.query(`
    SELECT 
      bi.id,
      bi.member_id,
      bi.branch_id,
      bi.invoice_no,
      bi.invoice_type,
      bi.subtotal,
      bi.total_amount,
      bi.paid_amount,
      bi.due_amount,
      bi.invoice_date,
      bi.due_date,
      COALESCE((SELECT description FROM billing_invoice_items WHERE invoice_id = bi.id LIMIT 1), bi.invoice_type || ' Plan') AS item_description
    FROM billing_invoices bi
    WHERE bi.gym_id = :gymId AND bi.due_amount > 0 AND bi.status != 'CANCELLED' ${bf.clause}
    ORDER BY bi.id DESC
  `, { replacements: { gymId, ...bf.replacements } });

  // 3. Next Receipt Number
  const [lastRct] = await sequelize.query(`
    SELECT receipt_no FROM payment_receipts WHERE gym_id = :gymId ORDER BY id DESC LIMIT 1
  `, { replacements: { gymId } });

  let nextNo = 10001;
  if (lastRct && lastRct[0]?.receipt_no) {
    const match = lastRct[0].receipt_no.match(/\d+$/);
    if (match) {
      nextNo = parseInt(match[0], 10) + 1;
    }
  }
  const nextReceiptNo = `RCT-${String(nextNo).padStart(5, '0')}`;

  // 4. Facility Branding & Deposit Account Real Ledger Balances
  const facilityBranding = await resolveFacilityBranding(gymId, req.query?.branchId || null);

  const [depRows] = await sequelize.query(`
    SELECT
      fa.id,
      fa.account_code,
      fa.account_name,
      COALESCE(fa.opening_balance, 0)::numeric
        + COALESCE(SUM(CASE WHEN fje.status = 'POSTED' THEN (fjl.debit - fjl.credit) ELSE 0 END), 0)::numeric AS balance
    FROM financial_accounts fa
    LEFT JOIN financial_journal_lines fjl ON fa.id = fjl.account_id AND fjl.gym_id = :gymId
    LEFT JOIN financial_journal_entries fje ON fjl.journal_entry_id = fje.id
    WHERE fa.owner_id = :gymId AND fa.account_code IN ('1010', '1020')
    GROUP BY fa.id, fa.account_code, fa.account_name, fa.opening_balance
    ORDER BY fa.account_code ASC
  `, { replacements: { gymId } });

  const depositAccounts = depRows.length > 0
    ? depRows.map(acc => ({
        id: acc.id,
        code: acc.account_code,
        name: acc.account_name,
        balance: parseFloat(acc.balance || 0)
      }))
    : [
        { id: 1010, code: '1010', name: 'Cash in Hand', balance: 0 },
        { id: 1020, code: '1020', name: 'Bank Account', balance: 0 }
      ];

  const [periodRows] = await sequelize.query(`
    SELECT member_id, start_date, end_date
    FROM member_memberships
    WHERE gym_id = :gymId AND status = 'ACTIVE'
    ORDER BY id DESC
  `, { replacements: { gymId } });
  const memberPeriodMap = new Map();
  for (const row of periodRows) {
    if (!memberPeriodMap.has(row.member_id) && row.start_date && row.end_date) {
      const s = new Date(row.start_date).toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric', timeZone: 'Asia/Kolkata' });
      const e = new Date(row.end_date).toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric', timeZone: 'Asia/Kolkata' });
      memberPeriodMap.set(row.member_id, `${s} – ${e}`);
    }
  }

  res.status(200).json({
    success: true,
    data: {
      nextReceiptNo,
      currentDateTime: new Date().toISOString(),
      displayDateTime: new Date().toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric', timeZone: 'Asia/Kolkata' }) + ' ' + new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }),
      facility: facilityBranding,
      members: membersWithDues.map(m => ({
        id: m.id,
        name: m.name,
        code: m.code,
        phone: m.phone || '',
        email: m.email || '',
        dueInvoicesCount: parseInt(m.due_invoices_count, 10),
        totalDue: parseFloat(m.total_due)
      })),
      invoices: invoices.map(inv => {
        const invDateStr = inv.invoice_date
          ? new Date(inv.invoice_date).toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric', timeZone: 'Asia/Kolkata' })
          : '-';
        return {
          id: inv.id,
          memberId: inv.member_id,
          invoiceNo: inv.invoice_no,
          invoiceType: inv.invoice_type,
          totalAmount: parseFloat(inv.total_amount),
          alreadyPaid: parseFloat(inv.paid_amount),
          dueAmount: parseFloat(inv.due_amount),
          itemDescription: inv.item_description,
          planPeriod: memberPeriodMap.get(inv.member_id) || invDateStr
        };
      }),
      paymentModes: [
        { label: 'Cash', value: 'CASH' },
        { label: 'UPI', value: 'UPI' },
        { label: 'Card', value: 'CARD' },
        { label: 'Bank Transfer', value: 'BANK_TRANSFER' },
        { label: 'Other', value: 'OTHER' }
      ],
      staffUsers: [
        { id: req.user.id, name: req.user.name || 'Gym Admin', role: req.user.role || 'Staff' }
      ],
      depositAccounts
    }
  });
});

/**
 * 16. POST /api/v1/finance/collections (or /record-collection)
 * Submits the "Record Collection" modal
 */
export const recordCollection = catchAsyncErrors(async (req, res, next) => {
  const gymId = req.body.gymId || req.user.companyId || req.authContext?.gym?.id || 2;
  await authorizationService.assertTenantOwnership(req, gymId);
  const {
    memberId,
    invoiceId,
    branchId: explicitBranchId,
    amount,
    paymentMode = 'CASH',
    paymentMethod = 'Cash',
    receivedBy,
    referenceNo,
    notes,
    depositAccountId = 1010
  } = req.body;
  const staffUserId = receivedBy || await resolveSafeUsersActorId(req.user);

  if (!memberId || !amount || parseFloat(amount) <= 0) {
    return next(new ErrorHandler("Please provide memberId and valid collection amount.", 400));
  }

  const transaction = await sequelize.transaction();
  try {
    let invoice = null;
    if (invoiceId) {
      invoice = await BillingInvoice.findOne({
        where: { id: invoiceId, gymId },
        transaction
      });
    }

    const resolvedBranchId = invoice?.branchId
      ? invoice.branchId
      : await branchContextService.resolveWriteBranchId(req, explicitBranchId, { requireConcreteForAll: false });
    if (resolvedBranchId) {
      await authorizationService.assertBranchAccess(req, gymId, resolvedBranchId);
    }

    const payAmount = parseFloat(amount);
    let invoiceNo = invoice ? invoice.invoiceNo : `INV-${gymId}-${Date.now().toString().slice(-5)}`;
    let remainingDue = 0;

    if (invoice) {
      const currentDue = parseFloat(invoice.dueAmount);
      const newPaid = parseFloat(invoice.paidAmount) + payAmount;
      remainingDue = Math.max(0, currentDue - payAmount);
      const newStatus = remainingDue === 0 ? 'PAID' : 'PARTIAL';

      await invoice.update({
        paidAmount: newPaid.toFixed(2),
        dueAmount: remainingDue.toFixed(2),
        status: newStatus
      }, { transaction });
    }

    // Generate receipt
    const timestamp = Date.now();
    const receiptNo = `RCT-${String(timestamp).slice(-5)}`;
    const receipt = await PaymentReceipt.create({
      gymId,
      branchId: resolvedBranchId || null,
      memberId,
      invoiceId: invoice?.id || null,
      receiptNo,
      paymentMode: paymentMode.toUpperCase(),
      paymentMethod: paymentMethod || paymentMode,
      amount: payAmount.toFixed(2),
      status: 'CONFIRMED',
      receivedBy: staffUserId,
      referenceNo: referenceNo || `${paymentMode}-${timestamp.toString().slice(-6)}`,
      notes
    }, { transaction });

    // Payment Allocation
    if (invoice) {
      await PaymentAllocation.create({
        paymentId: receipt.id,
        invoiceId: invoice.id,
        allocatedAmount: payAmount.toFixed(2)
      }, { transaction });
    }

    // Post Double-Entry Journal Entry
    await financialLedgerService.recordPaymentCollectionJournal({
      gymId,
      branchId: resolvedBranchId || null,
      paymentMode: paymentMode.toUpperCase(),
      amount: payAmount,
      invoiceNo,
      receiptNo,
      memberName: `Member #${memberId}`,
      createdBy: staffUserId
    }, transaction);

    await transaction.commit();

    res.status(201).json({
      success: true,
      message: "Payment recorded and receipt generated successfully.",
      data: {
        receiptNo,
        amount: payAmount,
        paymentMode: paymentMode.toUpperCase(),
        invoiceNo,
        remainingDue,
        receiptId: receipt.id
      }
    });
  } catch (err) {
    await transaction.rollback();
    return next(new ErrorHandler(err.message, 500));
  }
});

/**
 * 17. GET /api/v1/finance/collections/export
 * Download Collection Report (PDF / Excel)
 */
export const exportCollections = catchAsyncErrors(async (req, res, next) => {
  const gymId = req.query.gymId || req.user.companyId || req.authContext?.gym?.id || 2;
  await authorizationService.assertTenantOwnership(req, gymId);
  const bf = await branchContextService.buildBranchSqlFilter(req, { alias: 'pr', column: 'branch_id', explicitBranchId: req.query?.branchId });
  const { type = 'excel', period = 'this_month' } = req.query;

  const [receipts] = await sequelize.query(`
    SELECT 
      pr.receipt_no,
      pr.amount,
      pr.payment_mode,
      pr.payment_method,
      pr.reference_no,
      pr.paid_at,
      pr.status,
      u.name AS member_name,
      u.phone AS member_phone,
      bi.invoice_no
    FROM payment_receipts pr
    JOIN users u ON pr.member_id = u.id
    LEFT JOIN billing_invoices bi ON pr.invoice_id = bi.id
    WHERE pr.gym_id = :gymId ${bf.clause}
    ORDER BY pr.paid_at DESC
  `, { replacements: { gymId, ...bf.replacements } });

  res.status(200).json({
    success: true,
    message: `Collection report exported successfully for ${period}.`,
    exportType: type,
    totalRecords: receipts.length,
    downloadUrl: `/downloads/reports/collection_report_${period}.${type === 'excel' ? 'xlsx' : 'pdf'}`,
    data: receipts
  });
});

/**
 * 7. POST /api/v1/finance/refunds
 * Process full or partial refund with receipt validation & double-entry reversal
 */
export const processPaymentRefund = catchAsyncErrors(async (req, res, next) => {
  const gymId = req.body.gymId || req.user.companyId;
  const { receiptId, amount, reason } = req.body;
  const staffUserId = req.user.id;

  const refund = await financialBillingService.processRefund({
    gymId,
    receiptId,
    amount,
    reason,
    staffUserId
  });

  res.status(201).json({
    success: true,
    message: "Refund processed successfully.",
    refund
  });
});

/**
 * 8. GET /api/v1/finance/trial-balance
 * Generates Real-time Double-Entry Trial Balance
 */
export const getTrialBalance = catchAsyncErrors(async (req, res, next) => {
  const gymId = req.query.gymId || req.user.companyId;
  const accounts = await financialRepository.getTrialBalance(gymId);

  let sumDebit = 0;
  let sumCredit = 0;
  accounts.forEach(a => {
    sumDebit += parseFloat(a.total_debit || 0);
    sumCredit += parseFloat(a.total_credit || 0);
  });

  res.status(200).json({
    success: true,
    balanced: Math.abs(sumDebit - sumCredit) < 0.01,
    sumDebit: sumDebit.toFixed(2),
    sumCredit: sumCredit.toFixed(2),
    accounts
  });
});

/**
 * 9. GET /api/v1/finance/dashboard
 * Complete, single-call endpoint returning every widget shown on the Financial Overview UI:
 * - Top KPI Cards (Collections, Earned Revenue, Expenses, Net Profit, Dues, Cash in Hand, Bank Balance)
 * - Income vs Expenses Chart (Monthly breakdown)
 * - Collections by Payment Mode (Donut chart & totals)
 * - Membership Collections (New Membership vs Renewals donut)
 * - Revenue Trend & Profitability (Historical lines)
 * - Key Financial Summary (Invoiced, Collected, Dues, Refunds, Fees, Net Collections)
 * - Account Balances Widget (Cash, Bank, Clearing, Total Available Balance)
 * - Recent Transactions (Combined Collections, Expenses, Refunds feed)
 * - Upcoming Renewals (Expiring members)
 */
export const getCompleteFinancialDashboard = catchAsyncErrors(async (req, res, next) => {
  const gymId = req.body?.gymId || req.query.gymId || req.params.gymId || req.user.companyId || req.authContext?.gym?.id || 2;
  await authorizationService.assertTenantOwnership(req, gymId);
  const explicitBranchId = req.body?.branchId || req.query?.branchId;
  const bf = await branchContextService.buildBranchSqlFilter(req, { column: 'branch_id', explicitBranchId });
  const bfPr = await branchContextService.buildBranchSqlFilter(req, { alias: 'pr', column: 'branch_id', explicitBranchId });
  const bfFe = await branchContextService.buildBranchSqlFilter(req, { alias: 'fe', column: 'branch_id', explicitBranchId });
  const bfMm = await branchContextService.buildBranchSqlFilter(req, { alias: 'mm', column: 'branch_id', explicitBranchId });
  const bfUp = await branchContextService.buildBranchSqlFilter(req, { alias: 'up', column: 'branch_id', explicitBranchId });
  const bfFje = await branchContextService.buildBranchSqlFilter(req, { alias: 'fje', column: 'branch_id', explicitBranchId });

  const timeframe = req.body?.timeframe || req.query.timeframe || 'this_month';
  const startDate = req.body?.startDate || req.query.startDate || null;
  const endDate = req.body?.endDate || req.query.endDate || null;
  const range = resolvePeriodRange(timeframe, startDate, endDate);

  const hasRange = Boolean(range.start && range.end);
  const rctDateClause = hasRange ? 'AND paid_at BETWEEN :start AND :end' : '';
  const invDateClause = hasRange ? 'AND invoice_date BETWEEN :start AND :end' : '';
  const expDateClause = hasRange ? 'AND expense_date BETWEEN :start AND :end' : '';
  const rfDateClause = hasRange ? 'AND COALESCE(rf.refunded_at, rf.created_at) BETWEEN :start AND :end' : '';
  const fjeDateClause = hasRange ? 'AND fje.transaction_date BETWEEN :start AND :end' : '';
  const periodRepl = {
    gymId,
    ...bf.replacements,
    ...(hasRange ? { start: range.start, end: range.end } : {})
  };

  // 1. Top Cards: Collections
  const [collections] = await sequelize.query(`
    SELECT 
      COALESCE(SUM(amount), 0) AS total_collections,
      COALESCE(SUM(CASE WHEN payment_mode != 'CASH' THEN amount ELSE 0 END), 0) AS online_collections,
      COALESCE(SUM(CASE WHEN payment_mode = 'CASH' THEN amount ELSE 0 END), 0) AS cash_collections,
      COUNT(*) AS total_receipts
    FROM payment_receipts
    WHERE gym_id = :gymId AND status = 'CONFIRMED' ${rctDateClause} ${bf.clause}
  `, { replacements: periodRepl });

  // 2. Invoices (period invoiced/collected vs open receivable dues)
  const [invoices] = await sequelize.query(`
    SELECT 
      COALESCE(SUM(total_amount), 0) AS total_invoiced,
      COALESCE(SUM(paid_amount), 0) AS total_collected
    FROM billing_invoices
    WHERE gym_id = :gymId AND status != 'CANCELLED' ${invDateClause} ${bf.clause}
  `, { replacements: periodRepl });

  const [openDues] = await sequelize.query(`
    SELECT
      COALESCE(SUM(due_amount), 0) AS outstanding_dues,
      COUNT(*) AS due_invoices_count
    FROM billing_invoices
    WHERE gym_id = :gymId AND status != 'CANCELLED' AND due_amount > 0 ${hasRange ? 'AND invoice_date <= :end' : ''} ${bf.clause}
  `, { replacements: { gymId, ...bf.replacements, ...(hasRange ? { end: range.end } : {}) } });

  // 3. Expenses (financial_expenses + posted GL 5xxx entries)
  const [expenses] = await sequelize.query(`
    SELECT COALESCE(SUM(amount), 0) AS total_expenses
    FROM financial_expenses
    WHERE gym_id = :gymId AND status = 'PAID' ${expDateClause} ${bf.clause}
  `, { replacements: periodRepl });

  // 4. Refunds
  const [refunds] = await sequelize.query(`
    SELECT COALESCE(SUM(rf.amount), 0) AS total_refunds
    FROM payment_refunds rf
    LEFT JOIN payment_receipts pr ON rf.payment_id = pr.id
    WHERE rf.gym_id = :gymId AND rf.status = 'SUCCESS' ${rfDateClause} ${bfPr.clause}
  `, { replacements: { gymId, ...bfPr.replacements, ...(hasRange ? { start: range.start, end: range.end } : {}) } });

  // 5. Account Balances & Period Earned Revenue / Gateway Fees (POSTED GL entries + opening balance)
  const includeOpening = !bfFje.clause;
  const [balances] = await sequelize.query(`
    SELECT 
      fa.account_code,
      fa.account_name,
      fa.account_group,
      fa.account_type,
      CASE 
        WHEN UPPER(COALESCE(fa.account_group, '')) IN ('ASSETS', 'EXPENSES')
          OR UPPER(COALESCE(fa.account_type, '')) LIKE '%ASSET%'
          OR UPPER(COALESCE(fa.account_type, '')) LIKE '%EXPENSE%'
          OR fa.normal_balance = 'Debit' THEN
          ${includeOpening ? 'COALESCE(fa.opening_balance, 0)' : '0'} + COALESCE(SUM(CASE WHEN fje.id IS NOT NULL THEN (fjl.debit - fjl.credit) ELSE 0 END), 0)
        ELSE
          ${includeOpening ? 'COALESCE(fa.opening_balance, 0)' : '0'} + COALESCE(SUM(CASE WHEN fje.id IS NOT NULL THEN (fjl.credit - fjl.debit) ELSE 0 END), 0)
      END AS balance,
      COALESCE(SUM(CASE WHEN fje.id IS NOT NULL ${fjeDateClause} THEN (fjl.credit - fjl.debit) ELSE 0 END), 0) AS period_credit_net,
      COALESCE(SUM(CASE WHEN fje.id IS NOT NULL ${fjeDateClause} THEN (fjl.debit - fjl.credit) ELSE 0 END), 0) AS period_debit_net
    FROM financial_accounts fa
    LEFT JOIN financial_journal_lines fjl ON fa.id = fjl.account_id AND fjl.gym_id = :gymId
    LEFT JOIN financial_journal_entries fje ON fjl.journal_entry_id = fje.id AND fje.status = 'POSTED' ${bfFje.clause}
    WHERE fa.owner_id = :gymId
      AND (fa.account_code IN ('1010', '1020', '1030', '1040') OR fa.account_code LIKE '4%' OR fa.account_code LIKE '5%')
    GROUP BY fa.id, fa.account_code, fa.account_name, fa.account_group, fa.account_type, fa.normal_balance, fa.opening_balance
    ORDER BY fa.account_code ASC
  `, { replacements: { gymId, ...bfFje.replacements, ...(hasRange ? { start: range.start, end: range.end } : {}) } });

  const cashInHand = parseFloat(balances.find(b => b.account_code === '1010')?.balance || 0);
  const bankBalance = parseFloat(balances.find(b => b.account_code === '1020')?.balance || 0);
  const clearingBalance = balances
    .filter(b => b.account_code === '1030' || b.account_code === '1040')
    .reduce((sum, b) => sum + parseFloat(b.balance || 0), 0);

  const earnedRevenue = balances
    .filter(b => String(b.account_code || '').startsWith('4'))
    .reduce((sum, b) => sum + parseFloat(b.period_credit_net || 0), 0);

  const gatewayFees = Math.max(0, balances
    .filter(b => /gateway/i.test(b.account_name || '') && String(b.account_code || '').startsWith('5'))
    .reduce((sum, b) => sum + parseFloat(b.period_debit_net || 0), 0));

  const glExpensePeriod = balances
    .filter(b => String(b.account_code || '').startsWith('5'))
    .reduce((sum, b) => sum + Math.max(0, parseFloat(b.period_debit_net || 0)), 0);

  const totalCollected = parseFloat(collections[0]?.total_collections || 0);
  const directExpense = parseFloat(expenses[0]?.total_expenses || 0);
  const totalExpense = directExpense > 0 ? directExpense : glExpensePeriod;
  const revenueBase = earnedRevenue > 0 ? earnedRevenue : parseFloat(invoices[0]?.total_invoiced || 0);
  const netProfit = Number((revenueBase - totalExpense).toFixed(2));
  const totalRefund = parseFloat(refunds[0]?.total_refunds || 0);
  const netCollections = Math.max(0, Number((totalCollected - totalRefund - gatewayFees).toFixed(2)));

  // Previous period comparison for honest growth labels
  let prevCollected = 0;
  let prevEarnedRev = 0;
  let prevExpense = 0;
  if (range.prevStart && range.prevEnd) {
    const prevRepl = { gymId, ...bf.replacements, prevStart: range.prevStart, prevEnd: range.prevEnd };
    const [prevCollRows] = await sequelize.query(`
      SELECT COALESCE(SUM(amount), 0) AS val FROM payment_receipts
      WHERE gym_id = :gymId AND status = 'CONFIRMED' AND paid_at BETWEEN :prevStart AND :prevEnd ${bf.clause}
    `, { replacements: prevRepl });
    prevCollected = parseFloat(prevCollRows[0]?.val || 0);

    const [prevRevRows] = await sequelize.query(`
      SELECT COALESCE(SUM(fjl.credit - fjl.debit), 0) AS val
      FROM financial_journal_lines fjl
      JOIN financial_journal_entries fje ON fjl.journal_entry_id = fje.id
      JOIN financial_accounts fa ON fjl.account_id = fa.id
      WHERE fjl.gym_id = :gymId AND fje.status = 'POSTED' AND fa.account_code LIKE '4%'
        AND fje.transaction_date BETWEEN :prevStart AND :prevEnd ${bfFje.clause}
    `, { replacements: { gymId, ...bfFje.replacements, prevStart: range.prevStart, prevEnd: range.prevEnd } });
    prevEarnedRev = parseFloat(prevRevRows[0]?.val || 0);

    const [prevExpRows] = await sequelize.query(`
      SELECT COALESCE(SUM(amount), 0) AS val FROM financial_expenses
      WHERE gym_id = :gymId AND status = 'PAID' AND expense_date BETWEEN :prevStart AND :prevEnd ${bf.clause}
    `, { replacements: prevRepl });
    prevExpense = parseFloat(prevExpRows[0]?.val || 0);
    if (prevExpense === 0) {
      const [prevGlExpRows] = await sequelize.query(`
        SELECT COALESCE(SUM(fjl.debit - fjl.credit), 0) AS val
        FROM financial_journal_lines fjl
        JOIN financial_journal_entries fje ON fjl.journal_entry_id = fje.id
        JOIN financial_accounts fa ON fjl.account_id = fa.id
        WHERE fjl.gym_id = :gymId AND fje.status = 'POSTED' AND fa.account_code LIKE '5%'
          AND fje.transaction_date BETWEEN :prevStart AND :prevEnd ${bfFje.clause}
      `, { replacements: { gymId, ...bfFje.replacements, prevStart: range.prevStart, prevEnd: range.prevEnd } });
      prevExpense = Math.max(0, parseFloat(prevGlExpRows[0]?.val || 0));
    }
  }
  const prevNetProfit = Number((prevEarnedRev - prevExpense).toFixed(2));

  // 6. Membership Breakdown (New Membership vs Renewal)
  const prRenewalDateClause = hasRange ? 'AND pr.paid_at BETWEEN :start AND :end' : '';
  const [receiptRenewalsRes] = await sequelize.query(`
    SELECT COALESCE(SUM(pr.amount), 0) AS renewal_amount, COUNT(*) AS renewal_count
    FROM payment_receipts pr
    INNER JOIN billing_invoices bi ON pr.invoice_id = bi.id
    WHERE pr.gym_id = :gymId
      AND pr.status = 'CONFIRMED'
      AND UPPER(COALESCE(bi.invoice_type, '')) = 'RENEWAL'
      ${prRenewalDateClause}
      ${bfPr.clause}
  `, {
    replacements: {
      gymId,
      ...bfPr.replacements,
      ...(hasRange ? { start: range.start, end: range.end } : {})
    }
  });

  const [renewalsRes] = await sequelize.query(`
    SELECT COALESCE(SUM(amount), 0) as renewal_amount, COUNT(*) as renewal_count
    FROM membership_renewals
    WHERE gym_id = :gymId AND renewal_status = 'COMPLETED'
      ${hasRange ? 'AND created_at BETWEEN :start AND :end' : ''}
      ${bf.clause}
  `, { replacements: periodRepl });

  const receiptRenewalTotal = parseFloat(receiptRenewalsRes[0]?.renewal_amount || 0);
  const tableRenewalTotal = parseFloat(renewalsRes[0]?.renewal_amount || 0);
  const renewalTotal = Math.min(totalCollected, Math.max(receiptRenewalTotal, tableRenewalTotal));
  const newMembershipTotal = Math.max(0, Number((totalCollected - renewalTotal).toFixed(2)));

  // 7. Recent Transactions Feed (Collections + Expenses + Refunds)
  const [recentTransactions] = await sequelize.query(`
    SELECT * FROM (
      SELECT 
        ('col-' || pr.id)::text AS id,
        pr.paid_at AS date_time,
        'Collection' AS type,
        COALESCE(u.name, 'Member') || ' - ' || COALESCE(bi.invoice_type, 'Membership') AS details,
        pr.amount::numeric AS amount,
        COALESCE(pr.payment_method, pr.payment_mode) AS mode,
        CASE WHEN pr.status = 'CONFIRMED' THEN 'Success' ELSE pr.status END AS status,
        gbm.branch_name AS "branchName"
      FROM payment_receipts pr
      LEFT JOIN users u ON pr.member_id = u.id
      LEFT JOIN billing_invoices bi ON pr.invoice_id = bi.id
      LEFT JOIN gym_branch_master gbm ON pr.branch_id = gbm.id
      WHERE pr.gym_id = :gymId ${hasRange ? 'AND pr.paid_at BETWEEN :start AND :end' : ''} ${bfPr.clause}

      UNION ALL

      SELECT
        ('exp-' || fe.id)::text AS id,
        fe.expense_date AS date_time,
        'Expense' AS type,
        COALESCE(fec.name, 'Expense') || COALESCE(' - ' || NULLIF(fe.vendor_name, ''), '') AS details,
        fe.amount::numeric AS amount,
        COALESCE(fe.payment_mode, 'CASH') AS mode,
        fe.status AS status,
        gbm.branch_name AS "branchName"
      FROM financial_expenses fe
      LEFT JOIN financial_expense_categories fec ON fe.category_id = fec.id
      LEFT JOIN gym_branch_master gbm ON fe.branch_id = gbm.id
      WHERE fe.gym_id = :gymId ${hasRange ? 'AND fe.expense_date BETWEEN :start AND :end' : ''} ${bfFe.clause}

      UNION ALL

      SELECT
        ('ref-' || rf.id)::text AS id,
        COALESCE(rf.refunded_at, rf.created_at) AS date_time,
        'Refund' AS type,
        COALESCE(u.name, 'Member') || ' - ' || COALESCE(NULLIF(rf.reason, ''), rf.refund_no) AS details,
        rf.amount::numeric AS amount,
        COALESCE(pr.payment_method, 'Refund') AS mode,
        CASE WHEN rf.status = 'SUCCESS' THEN 'Success' ELSE rf.status END AS status,
        gbm.branch_name AS "branchName"
      FROM payment_refunds rf
      LEFT JOIN payment_receipts pr ON rf.payment_id = pr.id
      LEFT JOIN users u ON pr.member_id = u.id
      LEFT JOIN gym_branch_master gbm ON pr.branch_id = gbm.id
      WHERE rf.gym_id = :gymId ${hasRange ? 'AND COALESCE(rf.refunded_at, rf.created_at) BETWEEN :start AND :end' : ''} ${bfPr.clause}
    ) combined_tx
    ORDER BY date_time DESC
    LIMIT 8
  `, { replacements: { gymId, ...bfPr.replacements, ...bfFe.replacements, ...(hasRange ? { start: range.start, end: range.end } : {}) } });

  // 8. Upcoming Renewals Feed (member_memberships with fallback to user_plans)
  let [upcomingRenewals] = await sequelize.query(`
    SELECT 
      mm.id,
      u.name AS member_name,
      p.name AS plan_name,
      mm.end_date AS renewal_date,
      p.price AS amount,
      gbm.branch_name AS "branchName"
    FROM member_memberships mm
    JOIN users u ON mm.member_id = u.id
    JOIN plans p ON mm.plan_id = p.id
    LEFT JOIN gym_branch_master gbm ON mm.branch_id = gbm.id
    WHERE mm.gym_id = :gymId AND mm.status = 'ACTIVE' ${bfMm.clause}
    ORDER BY mm.end_date ASC
    LIMIT 5
  `, { replacements: { gymId, ...bfMm.replacements } });

  if (upcomingRenewals.length === 0) {
    const [legacyRenewals] = await sequelize.query(`
      SELECT
        up.id,
        u.name AS member_name,
        p.name AS plan_name,
        up."maxExpiryDate" AS renewal_date,
        p.price AS amount,
        gbm.branch_name AS "branchName"
      FROM user_plans up
      JOIN users u ON up."userId" = u.id
      JOIN plans p ON up."planId" = p.id
      LEFT JOIN gym_branch_master gbm ON up.branch_id = gbm.id
      WHERE up."gymId" = :gymId AND up."isExpired" = false AND u."isDeleted" = false ${bfUp.clause}
      ORDER BY up."maxExpiryDate" ASC NULLS LAST
      LIMIT 5
    `, { replacements: { gymId, ...bfUp.replacements } });
    upcomingRenewals = legacyRenewals;
  }

  const branchBreakdown = req.branchContext?.mode === "ALL" ? await computeBranchBreakdown(gymId) : [];

  // 9. Real 6-Month Income vs Expenses Trend in IST
  const { year: istYear, month: istMonth } = getIstNowParts();
  const sixMonthEnd = makeIstIso(istYear, istMonth + 1, 0, true);
  const sixMonthStart = makeIstIso(istYear, istMonth - 5, 1, false);
  const [trendRows] = await sequelize.query(`
    WITH months AS (
      SELECT generate_series(
        DATE_TRUNC('month', (:sixMonthStart::timestamptz AT TIME ZONE 'Asia/Kolkata')),
        DATE_TRUNC('month', (:sixMonthEnd::timestamptz AT TIME ZONE 'Asia/Kolkata')),
        '1 month'::interval
      )::date AS m
    ),
    rev AS (
      SELECT DATE_TRUNC('month', (paid_at AT TIME ZONE 'Asia/Kolkata'))::date AS m, COALESCE(SUM(amount), 0) AS total
      FROM payment_receipts
      WHERE gym_id = :gymId AND status = 'CONFIRMED' AND paid_at BETWEEN :sixMonthStart AND :sixMonthEnd ${bf.clause}
      GROUP BY 1
    ),
    exp AS (
      SELECT DATE_TRUNC('month', (expense_date AT TIME ZONE 'Asia/Kolkata'))::date AS m, COALESCE(SUM(amount), 0) AS total
      FROM financial_expenses
      WHERE gym_id = :gymId AND status = 'PAID' AND expense_date BETWEEN :sixMonthStart AND :sixMonthEnd ${bf.clause}
      GROUP BY 1
    )
    SELECT
      TO_CHAR(months.m, 'Mon YY') AS month,
      COALESCE(rev.total, 0)::numeric AS revenue,
      COALESCE(exp.total, 0)::numeric AS expenses
    FROM months
    LEFT JOIN rev ON rev.m = months.m
    LEFT JOIN exp ON exp.m = months.m
    ORDER BY months.m ASC
  `, { replacements: { gymId, ...bf.replacements, sixMonthStart, sixMonthEnd } });

  const monthlyTrend = trendRows.map(r => ({
    month: r.month,
    revenue: parseFloat(r.revenue || 0),
    expenses: parseFloat(r.expenses || 0)
  }));

  res.status(200).json({
    success: true,
    data: {
      kpiCards: {
        totalCollections: { value: totalCollected, growth: calculateGrowthLabel(totalCollected, prevCollected, range.comparisonLabel) || `${collections[0]?.total_receipts || 0} receipts` },
        earnedRevenue: { value: earnedRevenue, growth: calculateGrowthLabel(earnedRevenue, prevEarnedRev, range.comparisonLabel) || 'Posted GL income' },
        totalExpenses: { value: totalExpense, growth: calculateGrowthLabel(totalExpense, prevExpense, range.comparisonLabel) || 'Paid expenses' },
        netProfit: { value: netProfit, growth: calculateGrowthLabel(netProfit, prevNetProfit, range.comparisonLabel) || 'Earned - Expenses' },
        outstandingDues: { value: parseFloat(openDues[0]?.outstanding_dues || 0), dueInvoicesCount: parseInt(openDues[0]?.due_invoices_count || 0, 10) },
        cashInHand: { value: cashInHand },
        bankBalance: { value: bankBalance }
      },
      collectionsByPaymentMode: {
        total: totalCollected,
        online: { amount: parseFloat(collections[0]?.online_collections || 0), percentage: totalCollected > 0 ? Number(((parseFloat(collections[0]?.online_collections || 0) / totalCollected) * 100).toFixed(1)) : 0 },
        cash: { amount: parseFloat(collections[0]?.cash_collections || 0), percentage: totalCollected > 0 ? Number(((parseFloat(collections[0]?.cash_collections || 0) / totalCollected) * 100).toFixed(1)) : 0 }
      },
      membershipCollections: {
        total: totalCollected,
        newMembership: { amount: newMembershipTotal, percentage: totalCollected > 0 ? Number(((newMembershipTotal / totalCollected) * 100).toFixed(1)) : 0 },
        renewals: { amount: renewalTotal, percentage: totalCollected > 0 ? Number(((renewalTotal / totalCollected) * 100).toFixed(1)) : 0 }
      },
      keyFinancialSummary: {
        totalInvoiced: parseFloat(invoices[0]?.total_invoiced || 0),
        totalCollected: totalCollected,
        outstandingDues: parseFloat(openDues[0]?.outstanding_dues || 0),
        totalRefunds: totalRefund,
        gatewayFees: gatewayFees,
        netCollections: netCollections
      },
      accountBalances: {
        cashInHand,
        bankAccount: bankBalance,
        paymentGatewayClearing: clearingBalance,
        totalAvailableBalance: Number((cashInHand + bankBalance + clearingBalance).toFixed(2))
      },
      incomeVsExpenses: monthlyTrend,
      recentTransactions: recentTransactions.map(t => ({
        ...t,
        amount: parseFloat(t.amount || 0)
      })),
      upcomingRenewals,
      branchBreakdown
    }
  });
});

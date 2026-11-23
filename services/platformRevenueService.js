import { Op, QueryTypes } from 'sequelize';
import { sequelize } from '../database/db.js';
import {
  AdminPlan,
  ClientCompanyMaster,
  CompanySubscription,
  PlatformInvoice,
  PlatformRevenueEntry
} from '../models/index.js';
import ErrorHandler from '../middlewares/errorMiddlewares.js';
import { evaluateCompanySubscription } from './companySubscriptionService.js';

const round2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

const nextEntryNumber = async (Model, fieldName, prefix, transaction) => {
  const year = new Date().getFullYear();
  const fullPrefix = `${prefix}-${year}-`;
  const last = await Model.findOne({
    where: { [fieldName]: { [Op.like]: `${fullPrefix}%` } },
    order: [['id', 'DESC']],
    transaction
  });
  let seq = 1;
  if (last && last[fieldName]) {
    const parsed = parseInt(String(last[fieldName]).split('-').pop(), 10);
    if (!Number.isNaN(parsed)) seq = parsed + 1;
  }
  return `${fullPrefix}${String(seq).padStart(4, '0')}`;
};

export const getRevenueSummary = async ({ fromDate = null, toDate = null } = {}) => {
  const dateFilterSql = [];
  const replacements = {};
  if (fromDate) {
    dateFilterSql.push(`AND received_at >= :fromDate`);
    replacements.fromDate = new Date(fromDate);
  }
  if (toDate) {
    const end = new Date(toDate);
    end.setHours(23, 59, 59, 999);
    dateFilterSql.push(`AND received_at <= :toDate`);
    replacements.toDate = end;
  }
  const extraDateWhere = dateFilterSql.join(' ');

  const [
    lifetimeRows,
    periodRows,
    monthRows,
    pendingDueRows,
    monthlyTrendRows,
    modeBreakdownRows,
    planRevenueRows,
    topCompanyRows,
    allCompanies
  ] = await Promise.all([
    sequelize.query(
      `SELECT
         COALESCE(SUM(CASE WHEN direction = 'credit' THEN amount ELSE -amount END), 0)::NUMERIC AS total_earnings,
         COALESCE(SUM(CASE WHEN direction = 'credit' THEN tax_amount ELSE -tax_amount END), 0)::NUMERIC AS total_tax,
         COALESCE(SUM(CASE WHEN direction = 'credit' THEN net_revenue ELSE -net_revenue END), 0)::NUMERIC AS total_net_revenue,
         COUNT(*)::INT AS entries_count
       FROM platform_revenue_entries
       WHERE is_voided = false`,
      { type: QueryTypes.SELECT }
    ),
    sequelize.query(
      `SELECT
         COALESCE(SUM(CASE WHEN direction = 'credit' THEN amount ELSE -amount END), 0)::NUMERIC AS period_earnings
       FROM platform_revenue_entries
       WHERE is_voided = false ${extraDateWhere}`,
      { replacements, type: QueryTypes.SELECT }
    ),
    sequelize.query(
      `SELECT
         COALESCE(SUM(CASE WHEN DATE_TRUNC('month', received_at) = DATE_TRUNC('month', CURRENT_TIMESTAMP) THEN (CASE WHEN direction = 'credit' THEN amount ELSE -amount END) ELSE 0 END), 0)::NUMERIC AS this_month,
         COALESCE(SUM(CASE WHEN DATE_TRUNC('month', received_at) = DATE_TRUNC('month', CURRENT_TIMESTAMP - INTERVAL '1 month') THEN (CASE WHEN direction = 'credit' THEN amount ELSE -amount END) ELSE 0 END), 0)::NUMERIC AS last_month,
         COALESCE(SUM(CASE WHEN DATE_TRUNC('day', received_at) = DATE_TRUNC('day', CURRENT_TIMESTAMP) THEN (CASE WHEN direction = 'credit' THEN amount ELSE -amount END) ELSE 0 END), 0)::NUMERIC AS today
       FROM platform_revenue_entries
       WHERE is_voided = false`,
      { type: QueryTypes.SELECT }
    ),
    sequelize.query(
      `SELECT COALESCE(SUM(balance_due), 0)::NUMERIC AS pending_dues, COUNT(*)::INT AS unpaid_invoices
       FROM platform_invoices
       WHERE status IN ('issued', 'partial') AND balance_due > 0`,
      { type: QueryTypes.SELECT }
    ),
    sequelize.query(
      `SELECT
         TO_CHAR(DATE_TRUNC('month', received_at), 'YYYY-MM') AS month_key,
         TO_CHAR(DATE_TRUNC('month', received_at), 'Mon YY') AS label,
         COALESCE(SUM(CASE WHEN direction = 'credit' THEN amount ELSE -amount END), 0)::NUMERIC AS revenue
       FROM platform_revenue_entries
       WHERE is_voided = false AND received_at >= DATE_TRUNC('month', CURRENT_TIMESTAMP - INTERVAL '11 months')
       GROUP BY DATE_TRUNC('month', received_at)
       ORDER BY DATE_TRUNC('month', received_at) ASC`,
      { type: QueryTypes.SELECT }
    ),
    sequelize.query(
      `SELECT
         payment_mode,
         COUNT(*)::INT AS count,
         COALESCE(SUM(CASE WHEN direction = 'credit' THEN amount ELSE -amount END), 0)::NUMERIC AS total
       FROM platform_revenue_entries
       WHERE is_voided = false
       GROUP BY payment_mode
       ORDER BY total DESC`,
      { type: QueryTypes.SELECT }
    ),
    sequelize.query(
      `SELECT
         ap.id AS plan_id,
         ap.name AS plan_name,
         ap.code AS plan_code,
         COUNT(DISTINCT cs.company_id)::INT AS subscribers,
         COALESCE(SUM(CASE WHEN pre.direction = 'credit' THEN pre.amount ELSE -pre.amount END), 0)::NUMERIC AS total_revenue
       FROM admin_plans ap
       LEFT JOIN company_subscriptions cs ON cs.admin_plan_id = ap.id
       LEFT JOIN platform_revenue_entries pre ON pre.subscription_id = cs.id AND pre.is_voided = false
       GROUP BY ap.id, ap.name, ap.code
       ORDER BY total_revenue DESC, ap.id ASC`,
      { type: QueryTypes.SELECT }
    ),
    sequelize.query(
      `SELECT
         c.id AS company_id,
         c.name AS company_name,
         c.email AS company_email,
         COALESCE(SUM(CASE WHEN pre.direction = 'credit' THEN pre.amount ELSE -pre.amount END), 0)::NUMERIC AS total_paid,
         MAX(pre.received_at) AS last_payment_at
       FROM client_company_master c
       INNER JOIN platform_revenue_entries pre ON pre.company_id = c.id AND pre.is_voided = false
       GROUP BY c.id, c.name, c.email
       ORDER BY total_paid DESC
       LIMIT 10`,
      { type: QueryTypes.SELECT }
    ),
    ClientCompanyMaster.findAll({
      include: [{ model: AdminPlan, as: 'currentPlan' }],
      order: [['id', 'ASC']]
    })
  ]);

  let mrr = 0;
  const counts = {
    totalCompanies: allCompanies.length,
    activePaid: 0,
    trial: 0,
    expiring7Days: 0,
    expiring15Days: 0,
    inGrace: 0,
    expired: 0,
    pendingPayment: 0,
    suspended: 0
  };

  for (const c of allCompanies) {
    const evalSub = await evaluateCompanySubscription(c);
    if (evalSub.effectiveStatus === 'trial') counts.trial++;
    else if (evalSub.effectiveStatus === 'active') counts.activePaid++;
    else if (evalSub.effectiveStatus === 'grace') counts.inGrace++;
    else if (evalSub.effectiveStatus === 'expired') counts.expired++;
    else if (evalSub.effectiveStatus === 'pending_payment') counts.pendingPayment++;
    else if (evalSub.effectiveStatus === 'suspended') counts.suspended++;

    if (evalSub.daysRemaining !== null && evalSub.daysRemaining <= 7 && !evalSub.isLocked && !evalSub.inGracePeriod) {
      counts.expiring7Days++;
    }
    if (evalSub.daysRemaining !== null && evalSub.daysRemaining <= 15 && !evalSub.isLocked && !evalSub.inGracePeriod) {
      counts.expiring15Days++;
    }

    if ((evalSub.effectiveStatus === 'active' || evalSub.effectiveStatus === 'grace') && evalSub.plan?.price > 0 && evalSub.plan?.duration > 0) {
      const monthlyEquivalent = (Number(evalSub.plan.pricing?.totalPayable || evalSub.plan.price) / Number(evalSub.plan.duration)) * 30;
      mrr += monthlyEquivalent;
    }
  }

  const thisMonth = Number(monthRows[0]?.this_month || 0);
  const lastMonth = Number(monthRows[0]?.last_month || 0);
  const momGrowthPercent = lastMonth > 0 ? round2(((thisMonth - lastMonth) / lastMonth) * 100) : (thisMonth > 0 ? 100 : 0);

  return {
    kpis: {
      totalLifetimeEarnings: round2(lifetimeRows[0]?.total_earnings || 0),
      totalNetRevenue: round2(lifetimeRows[0]?.total_net_revenue || 0),
      totalTaxCollected: round2(lifetimeRows[0]?.total_tax || 0),
      entriesCount: Number(lifetimeRows[0]?.entries_count || 0),
      periodEarnings: round2(periodRows[0]?.period_earnings || 0),
      thisMonthRevenue: round2(thisMonth),
      lastMonthRevenue: round2(lastMonth),
      todayRevenue: round2(monthRows[0]?.today || 0),
      momGrowthPercent,
      mrr: round2(mrr),
      projectedArr: round2(mrr * 12),
      pendingDues: round2(pendingDueRows[0]?.pending_dues || 0),
      unpaidInvoicesCount: Number(pendingDueRows[0]?.unpaid_invoices || 0)
    },
    counts,
    monthlyTrend: monthlyTrendRows.map((r) => ({
      monthKey: r.month_key,
      label: r.label,
      revenue: round2(r.revenue)
    })),
    byPaymentMode: modeBreakdownRows.map((r) => ({
      paymentMode: r.payment_mode,
      count: Number(r.count),
      total: round2(r.total)
    })),
    byPlan: planRevenueRows.map((r) => ({
      planId: r.plan_id,
      planName: r.plan_name,
      planCode: r.plan_code,
      subscribers: Number(r.subscribers),
      totalRevenue: round2(r.total_revenue)
    })),
    topCompanies: topCompanyRows.map((r) => ({
      companyId: r.company_id,
      companyName: r.company_name,
      companyEmail: r.company_email,
      totalPaid: round2(r.total_paid),
      lastPaymentAt: r.last_payment_at
    }))
  };
};

export const listRevenueEntries = async ({
  companyId = null,
  entryType = null,
  paymentMode = null,
  direction = null,
  fromDate = null,
  toDate = null,
  includeVoided = false,
  search = null,
  page = 1,
  limit = 25
} = {}) => {
  const where = {};
  if (!includeVoided) where.isVoided = false;
  if (companyId) where.companyId = Number(companyId);
  if (entryType) where.entryType = entryType;
  if (paymentMode) where.paymentMode = paymentMode;
  if (direction) where.direction = direction;
  if (fromDate || toDate) {
    where.receivedAt = {};
    if (fromDate) where.receivedAt[Op.gte] = new Date(fromDate);
    if (toDate) {
      const end = new Date(toDate);
      end.setHours(23, 59, 59, 999);
      where.receivedAt[Op.lte] = end;
    }
  }
  if (search && String(search).trim()) {
    const q = `%${String(search).trim()}%`;
    where[Op.or] = [
      { entryNo: { [Op.iLike]: q } },
      { referenceNo: { [Op.iLike]: q } },
      { notes: { [Op.iLike]: q } }
    ];
  }

  const offset = (Math.max(1, Number(page)) - 1) * Number(limit);
  const { count, rows } = await PlatformRevenueEntry.findAndCountAll({
    where,
    include: [
      { model: ClientCompanyMaster, as: 'company', attributes: ['id', 'name', 'email'], required: false },
      { model: PlatformInvoice, as: 'invoice', attributes: ['id', 'invoiceNo', 'totalAmount'], required: false }
    ],
    limit: Number(limit),
    offset,
    order: [['receivedAt', 'DESC'], ['id', 'DESC']]
  });

  return {
    total: count,
    page: Number(page),
    limit: Number(limit),
    entries: rows
  };
};

export const createManualRevenueEntry = async (payload, adminLabel = 'Admin') => {
  const {
    companyId = null,
    entryType = 'manual_income',
    direction = 'credit',
    amount,
    taxPercent = 0,
    taxAmount: explicitTax = null,
    paymentMode = 'bank_transfer',
    referenceNo = null,
    receivedAt = null,
    notes = null,
    createInvoice = false
  } = payload;

  const numAmount = round2(amount);
  if (!numAmount || numAmount <= 0) {
    throw new ErrorHandler('Amount must be greater than zero.', 400);
  }
  if (!['credit', 'debit'].includes(direction)) {
    throw new ErrorHandler("Direction must be 'credit' or 'debit'.", 400);
  }

  if (companyId) {
    const comp = await ClientCompanyMaster.findByPk(companyId);
    if (!comp) throw new ErrorHandler('Selected client company not found.', 404);
  }

  return await sequelize.transaction(async (t) => {
    const computedTax = explicitTax !== null && explicitTax !== undefined && explicitTax !== ''
      ? round2(explicitTax)
      : (Number(taxPercent) > 0 ? round2(numAmount - numAmount / (1 + Number(taxPercent) / 100)) : 0);

    let invoice = null;
    if (createInvoice && companyId && direction === 'credit') {
      const comp = await ClientCompanyMaster.findByPk(companyId, { transaction: t });
      const invoiceNo = await nextEntryNumber(PlatformInvoice, 'invoiceNo', 'INV-PL', t);
      invoice = await PlatformInvoice.create({
        invoiceNo,
        companyId: Number(companyId),
        invoiceType: entryType === 'setup_fee' ? 'setup_fee' : (entryType === 'addon_fee' ? 'addon' : 'manual'),
        subtotal: round2(numAmount - computedTax),
        discountAmount: 0,
        prorationCredit: 0,
        taxPercent: Number(taxPercent || 0),
        taxAmount: computedTax,
        totalAmount: numAmount,
        paidAmount: numAmount,
        balanceDue: 0,
        status: 'paid',
        issuedAt: receivedAt ? new Date(receivedAt) : new Date(),
        paidAt: receivedAt ? new Date(receivedAt) : new Date(),
        paymentMode,
        referenceNo,
        lineItemsJson: [{ description: notes || entryType, amount: round2(numAmount - computedTax) }],
        billingSnapshotJson: { companyName: comp?.name, companyEmail: comp?.email },
        notes,
        createdBy: adminLabel
      }, { transaction: t });
    }

    const entryNo = await nextEntryNumber(PlatformRevenueEntry, 'entryNo', 'REV', t);
    const entry = await PlatformRevenueEntry.create({
      entryNo,
      companyId: companyId ? Number(companyId) : null,
      invoiceId: invoice ? invoice.id : null,
      entryType,
      direction,
      amount: numAmount,
      taxAmount: computedTax,
      netRevenue: round2(numAmount - computedTax),
      paymentMode,
      referenceNo: referenceNo || null,
      receivedAt: receivedAt ? new Date(receivedAt) : new Date(),
      notes: notes || null,
      recordedBy: adminLabel
    }, { transaction: t });

    return { entry, invoice };
  });
};

export const voidRevenueEntry = async (id, reason = '', adminLabel = 'Admin') => {
  const entry = await PlatformRevenueEntry.findByPk(id);
  if (!entry) throw new ErrorHandler('Revenue entry not found.', 404);
  if (entry.isVoided) throw new ErrorHandler('Revenue entry is already voided.', 400);

  const voidNote = reason ? ` [VOIDED by ${adminLabel}: ${reason}]` : ` [VOIDED by ${adminLabel}]`;
  await entry.update({
    isVoided: true,
    notes: `${entry.notes || ''}${voidNote}`.trim()
  });
  return entry;
};

/**
 * List all Client Companies with live subscription state, expiry countdown,
 * quota usage, and lifetime collected revenue.
 */
export const listCompanySubscriptions = async ({
  filter = 'all', // all | active | trial | expiring_7 | expiring_15 | expiring_30 | grace | expired | pending_payment | suspended
  search = null,
  planId = null,
  page = 1,
  limit = 50
} = {}) => {
  const where = {};
  if (planId) where.current_plan_id = Number(planId);
  if (search && String(search).trim()) {
    const q = `%${String(search).trim()}%`;
    where[Op.or] = [
      { name: { [Op.iLike]: q } },
      { email: { [Op.iLike]: q } },
      { mobile_no: { [Op.iLike]: q } }
    ];
  }

  const companies = await ClientCompanyMaster.findAll({
    where,
    include: [{ model: AdminPlan, as: 'currentPlan' }],
    order: [['id', 'ASC']]
  });

  const companyIds = companies.map((c) => c.id);
  const revenueMap = new Map();
  if (companyIds.length > 0) {
    const revRows = await sequelize.query(
      `SELECT
         company_id,
         COALESCE(SUM(CASE WHEN direction = 'credit' THEN amount ELSE -amount END), 0)::NUMERIC AS lifetime_paid,
         MAX(received_at) AS last_payment_at
       FROM platform_revenue_entries
       WHERE is_voided = false AND company_id IN (:companyIds)
       GROUP BY company_id`,
      { replacements: { companyIds }, type: QueryTypes.SELECT }
    );
    revRows.forEach((r) => {
      revenueMap.set(Number(r.company_id), {
        lifetimePaid: round2(r.lifetime_paid),
        lastPaymentAt: r.last_payment_at
      });
    });
  }

  const evaluated = [];
  for (const c of companies) {
    const sub = await evaluateCompanySubscription(c);
    const rev = revenueMap.get(c.id) || { lifetimePaid: 0, lastPaymentAt: null };
    evaluated.push({
      ...sub,
      companyEmail: c.email,
      companyPhone: c.mobile_no,
      companyStatus: c.status,
      lifetimePaid: rev.lifetimePaid,
      lastPaymentAt: rev.lastPaymentAt
    });
  }

  const summary = {
    all: evaluated.length,
    active: evaluated.filter((x) => x.effectiveStatus === 'active').length,
    trial: evaluated.filter((x) => x.effectiveStatus === 'trial').length,
    expiring_7: evaluated.filter((x) => x.daysRemaining !== null && x.daysRemaining <= 7 && !x.isLocked && !x.inGracePeriod).length,
    expiring_15: evaluated.filter((x) => x.daysRemaining !== null && x.daysRemaining <= 15 && !x.isLocked && !x.inGracePeriod).length,
    expiring_30: evaluated.filter((x) => x.daysRemaining !== null && x.daysRemaining <= 30 && !x.isLocked && !x.inGracePeriod).length,
    grace: evaluated.filter((x) => x.effectiveStatus === 'grace').length,
    expired: evaluated.filter((x) => x.effectiveStatus === 'expired').length,
    pending_payment: evaluated.filter((x) => x.effectiveStatus === 'pending_payment').length,
    suspended: evaluated.filter((x) => x.effectiveStatus === 'suspended').length
  };

  const filtered = evaluated.filter((item) => {
    switch (filter) {
      case 'active': return item.effectiveStatus === 'active';
      case 'trial': return item.effectiveStatus === 'trial';
      case 'expiring_7': return item.daysRemaining !== null && item.daysRemaining <= 7 && !item.isLocked && !item.inGracePeriod;
      case 'expiring_15': return item.daysRemaining !== null && item.daysRemaining <= 15 && !item.isLocked && !item.inGracePeriod;
      case 'expiring_30': return item.daysRemaining !== null && item.daysRemaining <= 30 && !item.isLocked && !item.inGracePeriod;
      case 'grace': return item.effectiveStatus === 'grace';
      case 'expired': return item.effectiveStatus === 'expired';
      case 'pending_payment': return item.effectiveStatus === 'pending_payment';
      case 'suspended': return item.effectiveStatus === 'suspended';
      default: return true;
    }
  });

  const p = Math.max(1, Number(page));
  const l = Math.max(1, Number(limit));
  const paged = filtered.slice((p - 1) * l, p * l);

  return {
    summary,
    total: filtered.length,
    page: p,
    limit: l,
    subscriptions: paged
  };
};

export const listInvoices = async ({ companyId = null, status = null, search = null, page = 1, limit = 25 } = {}) => {
  const where = {};
  if (companyId) where.companyId = Number(companyId);
  if (status) where.status = status;
  if (search && String(search).trim()) {
    const q = `%${String(search).trim()}%`;
    where[Op.or] = [
      { invoiceNo: { [Op.iLike]: q } },
      { referenceNo: { [Op.iLike]: q } }
    ];
  }

  const offset = (Math.max(1, Number(page)) - 1) * Number(limit);
  const { count, rows } = await PlatformInvoice.findAndCountAll({
    where,
    include: [
      { model: ClientCompanyMaster, as: 'company', attributes: ['id', 'name', 'email', 'mobile_no', 'address'], required: false },
      {
        model: CompanySubscription,
        as: 'subscription',
        include: [{ model: AdminPlan, as: 'adminPlan', attributes: ['id', 'name', 'code', 'duration'], required: false }],
        required: false
      }
    ],
    limit: Number(limit),
    offset,
    order: [['issuedAt', 'DESC'], ['id', 'DESC']]
  });

  return {
    total: count,
    page: Number(page),
    limit: Number(limit),
    invoices: rows
  };
};

export const getInvoiceById = async (invoiceId, companyId = null) => {
  const where = { id: Number(invoiceId) };
  if (companyId) where.companyId = Number(companyId);

  const invoice = await PlatformInvoice.findOne({
    where,
    include: [
      { model: ClientCompanyMaster, as: 'company', attributes: ['id', 'name', 'email', 'mobile_no', 'address'] },
      {
        model: CompanySubscription,
        as: 'subscription',
        include: [{ model: AdminPlan, as: 'adminPlan', attributes: ['id', 'name', 'code', 'duration', 'billingCycle'] }]
      },
      { model: PlatformRevenueEntry, as: 'revenueEntries', where: { isVoided: false }, required: false }
    ]
  });

  if (!invoice) throw new ErrorHandler('Platform invoice not found.', 404);
  return invoice;
};

export const collectInvoiceBalance = async (invoiceId, { amount, paymentMode = 'bank_transfer', referenceNo = null, notes = null }, adminLabel = 'Admin') => {
  return await sequelize.transaction(async (t) => {
    const invoice = await PlatformInvoice.findByPk(invoiceId, { transaction: t });
    if (!invoice) throw new ErrorHandler('Platform invoice not found.', 404);

    const balance = round2(invoice.balanceDue);
    if (balance <= 0) throw new ErrorHandler('Invoice is already fully paid.', 400);

    const collectAmount = amount !== undefined && amount !== null && amount !== '' ? Math.min(balance, round2(amount)) : balance;
    if (collectAmount <= 0) throw new ErrorHandler('Payment amount must be greater than zero.', 400);

    const newPaid = round2(Number(invoice.paidAmount) + collectAmount);
    const newBalance = Math.max(0, round2(Number(invoice.totalAmount) - newPaid));
    const newStatus = newBalance <= 0.01 ? 'paid' : 'partial';

    await invoice.update({
      paidAmount: newPaid,
      balanceDue: newBalance,
      status: newStatus,
      paidAt: new Date(),
      paymentMode: paymentMode || invoice.paymentMode,
      referenceNo: referenceNo || invoice.referenceNo
    }, { transaction: t });

    if (invoice.subscriptionId) {
      const sub = await CompanySubscription.findByPk(invoice.subscriptionId, { transaction: t });
      if (sub) {
        await sub.update({
          amountPaid: newPaid,
          balanceDue: newBalance,
          paymentStatus: newStatus === 'paid' ? 'paid' : 'partial',
          paymentMode: paymentMode || sub.paymentMode,
          status: 'active'
        }, { transaction: t });

        // If company was waiting on this pending_payment invoice, activate it now
        if (newStatus === 'paid') {
          const company = await ClientCompanyMaster.findByPk(invoice.companyId, { transaction: t });
          if (company && company.subscription_status === 'pending_payment') {
            await company.update({
              current_plan_id: sub.adminPlanId,
              subscription_status: 'active',
              subscription_start_date: sub.startDate,
              subscription_expiry_date: sub.endDate,
              grace_until: sub.graceUntil,
              status: 1
            }, { transaction: t });
          }
        }
      }
    }

    const totalAmt = Number(invoice.totalAmount || 0);
    const taxShare = totalAmt > 0 ? round2((Number(invoice.taxAmount || 0) * collectAmount) / totalAmt) : 0;
    const entryNo = await nextEntryNumber(PlatformRevenueEntry, 'entryNo', 'REV', t);
    const revenueEntry = await PlatformRevenueEntry.create({
      entryNo,
      companyId: invoice.companyId,
      subscriptionId: invoice.subscriptionId,
      invoiceId: invoice.id,
      entryType: 'subscription_payment',
      direction: 'credit',
      amount: collectAmount,
      taxAmount: taxShare,
      netRevenue: round2(collectAmount - taxShare),
      paymentMode,
      referenceNo,
      receivedAt: new Date(),
      notes: notes || `Collected balance for ${invoice.invoiceNo}`,
      recordedBy: adminLabel
    }, { transaction: t });

    return { invoice, revenueEntry };
  });
};

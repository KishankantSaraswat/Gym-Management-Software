import {
  BillingInvoice,
  BillingInvoiceItem,
  MemberMembership,
  MembershipRenewal,
  PaymentTransaction,
  PaymentReceipt,
  PaymentAllocation,
  PaymentRefund,
  FinancialAccount,
  FinancialJournalEntry,
  FinancialJournalLine,
  FinancialExpense,
  FinancialDailyClosing
} from "../models/financial_associations.js";
import { User, Gym, GymBranchMaster } from "../models/index.js";
import { sequelize } from "../database/db.js";
import { Op } from "sequelize";

class FinancialRepository {
  // Invoices
  async createInvoice(invoiceData, itemsData = [], transaction = null) {
    const invoice = await BillingInvoice.create(invoiceData, { transaction });
    if (itemsData && itemsData.length > 0) {
      const items = itemsData.map(item => ({ ...item, invoice_id: invoice.id }));
      await BillingInvoiceItem.bulkCreate(items, { transaction });
    }
    return invoice;
  }

  async findInvoiceById(idOrNo, gymId = null, transaction = null) {
    const isNumeric = !isNaN(Number(idOrNo)) && !String(idOrNo).includes('-');
    const where = isNumeric ? { id: Number(idOrNo) } : { invoice_no: String(idOrNo) };
    if (gymId) where.gym_id = gymId;
    return await BillingInvoice.findOne({
      where,
      include: [
        { model: BillingInvoiceItem, as: 'items' },
        {
          model: User,
          as: 'member',
          attributes: ['id', 'name', 'email', 'phone', 'address']
        },
        {
          model: Gym,
          as: 'gym',
          attributes: ['id', 'name', 'address', 'phone', 'contactEmail', 'gymSlogan']
        },
        {
          model: PaymentAllocation,
          as: 'allocations',
          include: [{ model: PaymentReceipt, as: 'receipt' }]
        }
      ],
      transaction
    });
  }

  async findInvoices(query = {}, transaction = null) {
    const { gymId, branchId = null, memberId, status, tab, invoiceType, search, startDate, endDate, page = 1, limit = 10 } = query;
    const where = {};
    if (gymId) where.gym_id = gymId;
    if (branchId) where.branch_id = Number(branchId);
    if (memberId) where.member_id = memberId;

    if (tab === 'paid') where.status = 'PAID';
    else if (tab === 'unpaid') where.status = { [Op.in]: ['UNPAID', 'ISSUED', 'OVERDUE'] };
    else if (tab === 'partial') where.status = 'PARTIAL';
    else if (tab === 'credit_notes') where.invoice_type = 'CREDIT_NOTE';
    else if (status && status !== 'ALL') {
      const upStatus = status.toUpperCase();
      where.status = upStatus === 'UNPAID' ? { [Op.in]: ['UNPAID', 'ISSUED', 'OVERDUE'] } : upStatus;
    }

    if (invoiceType && invoiceType !== 'ALL') where.invoice_type = invoiceType.toUpperCase();

    if (startDate && endDate) {
      where.invoice_date = { [Op.between]: [startDate, endDate] };
    }

    if (search) {
      where[Op.or] = [
        { invoice_no: { [Op.iLike]: `%${search}%` } },
        { '$member.name$': { [Op.iLike]: `%${search}%` } },
        { '$member.phone$': { [Op.iLike]: `%${search}%` } }
      ];
    }

    const offset = (page - 1) * limit;
    return await BillingInvoice.findAndCountAll({
      where,
      include: [
        { model: BillingInvoiceItem, as: 'items' },
        {
          model: User,
          as: 'member',
          attributes: ['id', 'name', 'email', 'phone']
        },
        {
          model: GymBranchMaster,
          as: 'branch',
          attributes: ['id', 'branchCode', 'branchName'],
          required: false
        }
      ],
      order: [['invoice_date', 'DESC']],
      limit: Number(limit),
      offset: Number(offset),
      ...(search ? { subQuery: false } : {}),
      transaction
    });
  }

  // Payments & Receipts
  async createReceipt(receiptData, transaction = null) {
    return await PaymentReceipt.create(receiptData, { transaction });
  }

  async createAllocation(allocationData, transaction = null) {
    return await PaymentAllocation.create(allocationData, { transaction });
  }

  async findReceiptById(id, gymId = null, transaction = null) {
    const where = { id };
    if (gymId) where.gym_id = gymId;
    return await PaymentReceipt.findOne({
      where,
      include: [
        { model: PaymentAllocation, as: 'allocations' },
        { model: PaymentRefund, as: 'refunds' }
      ],
      transaction
    });
  }

  // Refunds
  async createRefund(refundData, transaction = null) {
    return await PaymentRefund.create(refundData, { transaction });
  }

  // Double-Entry Ledger
  async getChartOfAccounts(ownerType = 'GYM', ownerId) {
    return await FinancialAccount.findAll({
      where: { ownerType, ownerId, isActive: true },
      order: [['accountCode', 'ASC']]
    });
  }

  async getAccountByCode(ownerType, ownerId, accountCode, transaction = null) {
    return await FinancialAccount.findOne({
      where: { ownerType, ownerId, accountCode },
      transaction
    });
  }

  async getJournalEntries(ownerType, ownerId, options = {}) {
    const { startDate, endDate, limit = 50 } = options;
    const where = { ownerType, ownerId };
    if (startDate && endDate) {
      where.transactionDate = { [Op.between]: [startDate, endDate] };
    }
    return await FinancialJournalEntry.findAll({
      where,
      include: [{ model: FinancialJournalLine, as: 'lines' }],
      order: [['transactionDate', 'DESC']],
      limit: Number(limit)
    });
  }

  async getTrialBalance(gymId) {
    const [rows] = await sequelize.query(`
      SELECT 
        fa.account_code,
        fa.account_name,
        fa.account_type,
        COALESCE(SUM(fjl.debit), 0) AS total_debit,
        COALESCE(SUM(fjl.credit), 0) AS total_credit,
        CASE 
          WHEN fa.account_type IN ('ASSET', 'EXPENSE') THEN COALESCE(SUM(fjl.debit - fjl.credit), 0)
          ELSE COALESCE(SUM(fjl.credit - fjl.debit), 0)
        END AS net_balance
      FROM financial_accounts fa
      LEFT JOIN financial_journal_lines fjl ON fa.id = fjl.account_id AND fjl.gym_id = :gymId
      WHERE fa.owner_id = :gymId AND fa.is_active = true
      GROUP BY fa.id, fa.account_code, fa.account_name, fa.account_type
      ORDER BY fa.account_code ASC
    `, { replacements: { gymId } });
    return rows;
  }
}

export default new FinancialRepository();

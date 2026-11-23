import { DataTypes } from 'sequelize';
import { sequelize } from '../database/db.js';

/**
 * 1. Admin Plan Menu Rights Template (admin_plan_rights)
 * Defines which GlobalMenuMaster pages & 5-flag actions are granted by a SaaS plan.
 */
export const AdminPlanRight = sequelize.define('AdminPlanRight', {
  admin_plan_id: {
    type: DataTypes.INTEGER,
    primaryKey: true,
    allowNull: false,
    references: { model: 'admin_plans', key: 'id' }
  },
  page_id: {
    type: DataTypes.INTEGER,
    primaryKey: true,
    allowNull: false,
    references: { model: 'global_menu_master', key: 'id' }
  },
  view_right: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  add_right: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  edit_right: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  excel_right: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  delete_right: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }
}, {
  tableName: 'admin_plan_rights',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at'
});

/**
 * 2. Company Subscriptions History & Lifecycle (company_subscriptions)
 */
export const CompanySubscription = sequelize.define('CompanySubscription', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  companyId: { type: DataTypes.INTEGER, allowNull: false, field: 'company_id' },
  adminPlanId: { type: DataTypes.INTEGER, allowNull: false, field: 'admin_plan_id' },
  previousPlanId: { type: DataTypes.INTEGER, allowNull: true, field: 'previous_plan_id' },
  actionType: {
    type: DataTypes.STRING(30),
    allowNull: false,
    defaultValue: 'new',
    field: 'action_type'
  }, // new, trial, renew, upgrade, downgrade, extend, admin_override
  status: {
    type: DataTypes.STRING(30),
    allowNull: false,
    defaultValue: 'pending'
  }, // pending, active, superseded, expired, cancelled
  startDate: { type: DataTypes.DATE, allowNull: false, field: 'start_date' },
  endDate: { type: DataTypes.DATE, allowNull: false, field: 'end_date' },
  graceUntil: { type: DataTypes.DATE, allowNull: true, field: 'grace_until' },
  baseAmount: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0, field: 'base_amount' },
  discountAmount: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0, field: 'discount_amount' },
  prorationCredit: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0, field: 'proration_credit' },
  taxPercent: { type: DataTypes.DECIMAL(5, 2), allowNull: false, defaultValue: 18, field: 'tax_percent' },
  taxAmount: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0, field: 'tax_amount' },
  netAmount: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0, field: 'net_amount' },
  amountPaid: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0, field: 'amount_paid' },
  balanceDue: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0, field: 'balance_due' },
  paymentStatus: {
    type: DataTypes.STRING(20),
    allowNull: false,
    defaultValue: 'unpaid',
    field: 'payment_status'
  }, // unpaid, partial, paid, refunded
  paymentMode: { type: DataTypes.STRING(40), allowNull: true, field: 'payment_mode' },
  gatewayProvider: { type: DataTypes.STRING(40), allowNull: true, field: 'gateway_provider' },
  gatewayOrderId: { type: DataTypes.STRING(255), allowNull: true, field: 'gateway_order_id' },
  gatewayPaymentId: { type: DataTypes.STRING(255), allowNull: true, field: 'gateway_payment_id' },
  transactionNo: { type: DataTypes.STRING(120), allowNull: true, field: 'transaction_no' },
  planSnapshotJson: { type: DataTypes.JSONB, allowNull: true, field: 'plan_snapshot_json' },
  notes: { type: DataTypes.TEXT, allowNull: true },
  createdByAdminId: { type: DataTypes.INTEGER, allowNull: true, field: 'created_by_admin_id' },
  createdByClientUserId: { type: DataTypes.INTEGER, allowNull: true, field: 'created_by_client_user_id' }
}, {
  tableName: 'company_subscriptions',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at'
});

/**
 * 3. Platform GST Invoices (Admin -> Client Company)
 */
export const PlatformInvoice = sequelize.define('PlatformInvoice', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  invoiceNo: { type: DataTypes.STRING(60), allowNull: false, unique: true, field: 'invoice_no' },
  companyId: { type: DataTypes.INTEGER, allowNull: false, field: 'company_id' },
  subscriptionId: { type: DataTypes.INTEGER, allowNull: true, field: 'subscription_id' },
  invoiceType: {
    type: DataTypes.STRING(30),
    allowNull: false,
    defaultValue: 'subscription',
    field: 'invoice_type'
  }, // subscription, renewal, upgrade, downgrade, setup_fee, addon, manual
  subtotal: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
  discountAmount: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0, field: 'discount_amount' },
  prorationCredit: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0, field: 'proration_credit' },
  taxPercent: { type: DataTypes.DECIMAL(5, 2), allowNull: false, defaultValue: 18, field: 'tax_percent' },
  taxAmount: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0, field: 'tax_amount' },
  totalAmount: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0, field: 'total_amount' },
  paidAmount: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0, field: 'paid_amount' },
  balanceDue: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0, field: 'balance_due' },
  status: {
    type: DataTypes.STRING(20),
    allowNull: false,
    defaultValue: 'issued'
  }, // issued, paid, partial, void, refunded
  issuedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW, field: 'issued_at' },
  dueDate: { type: DataTypes.DATE, allowNull: true, field: 'due_date' },
  paidAt: { type: DataTypes.DATE, allowNull: true, field: 'paid_at' },
  paymentMode: { type: DataTypes.STRING(40), allowNull: true, field: 'payment_mode' },
  referenceNo: { type: DataTypes.STRING(150), allowNull: true, field: 'reference_no' },
  lineItemsJson: { type: DataTypes.JSONB, allowNull: true, field: 'line_items_json' },
  billingSnapshotJson: { type: DataTypes.JSONB, allowNull: true, field: 'billing_snapshot_json' },
  notes: { type: DataTypes.TEXT, allowNull: true },
  createdBy: { type: DataTypes.STRING(150), allowNull: true, field: 'created_by' }
}, {
  tableName: 'platform_invoices',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at'
});

/**
 * 4. Platform Revenue Ledger (Admin Earnings & Adjustments)
 */
export const PlatformRevenueEntry = sequelize.define('PlatformRevenueEntry', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  entryNo: { type: DataTypes.STRING(60), allowNull: false, unique: true, field: 'entry_no' },
  companyId: { type: DataTypes.INTEGER, allowNull: true, field: 'company_id' },
  subscriptionId: { type: DataTypes.INTEGER, allowNull: true, field: 'subscription_id' },
  invoiceId: { type: DataTypes.INTEGER, allowNull: true, field: 'invoice_id' },
  paymentTransactionId: { type: DataTypes.INTEGER, allowNull: true, field: 'payment_transaction_id' },
  entryType: {
    type: DataTypes.STRING(40),
    allowNull: false,
    defaultValue: 'subscription_payment',
    field: 'entry_type'
  }, // subscription_payment, renewal_payment, upgrade_payment, setup_fee, addon_fee, manual_income, refund, adjustment
  direction: {
    type: DataTypes.STRING(10),
    allowNull: false,
    defaultValue: 'credit'
  }, // credit, debit
  amount: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
  taxAmount: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0, field: 'tax_amount' },
  netRevenue: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0, field: 'net_revenue' },
  paymentMode: {
    type: DataTypes.STRING(40),
    allowNull: false,
    defaultValue: 'online_gateway',
    field: 'payment_mode'
  }, // online_gateway, upi, bank_transfer, cash, cheque, adjustment
  gatewayProvider: { type: DataTypes.STRING(40), allowNull: true, field: 'gateway_provider' },
  referenceNo: { type: DataTypes.STRING(150), allowNull: true, field: 'reference_no' },
  receivedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW, field: 'received_at' },
  notes: { type: DataTypes.TEXT, allowNull: true },
  isVoided: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false, field: 'is_voided' },
  recordedBy: { type: DataTypes.STRING(150), allowNull: true, field: 'recorded_by' }
}, {
  tableName: 'platform_revenue_entries',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at'
});

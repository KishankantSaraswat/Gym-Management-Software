import { DataTypes, Model } from "sequelize";
import { sequelize } from "../database/db.js";

// ============================================================================
// 1. BILLING INVOICES & ITEMS
// ============================================================================
export class BillingInvoice extends Model {}
BillingInvoice.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    gymId: { type: DataTypes.INTEGER, allowNull: false, field: "gym_id" },
    branchId: { type: DataTypes.INTEGER, allowNull: true, field: "branch_id" },
    memberId: { type: DataTypes.INTEGER, allowNull: false, field: "member_id" },
    invoiceNo: { type: DataTypes.STRING(64), allowNull: false, field: "invoice_no" },
    invoiceType: { type: DataTypes.STRING(32), allowNull: false, defaultValue: "MEMBERSHIP", field: "invoice_type" },
    subtotal: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0 },
    discountAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0, field: "discount_amount" },
    taxAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0, field: "tax_amount" },
    totalAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0, field: "total_amount" },
    paidAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0, field: "paid_amount" },
    dueAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0, field: "due_amount" },
    status: { type: DataTypes.STRING(32), allowNull: false, defaultValue: "ISSUED" },
    invoiceDate: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW, field: "invoice_date" },
    dueDate: { type: DataTypes.DATE, field: "due_date" },
    notes: { type: DataTypes.TEXT }
  },
  {
    sequelize,
    modelName: "BillingInvoice",
    tableName: "billing_invoices",
    timestamps: true,
    underscored: true
  }
);

export class BillingInvoiceItem extends Model {}
BillingInvoiceItem.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    invoiceId: { type: DataTypes.INTEGER, allowNull: false, field: "invoice_id" },
    itemType: { type: DataTypes.STRING(32), allowNull: false, defaultValue: "PLAN", field: "item_type" },
    itemReferenceId: { type: DataTypes.INTEGER, field: "item_reference_id" },
    description: { type: DataTypes.STRING(255), allowNull: false },
    quantity: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    unitPrice: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0, field: "unit_price" },
    discountAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0, field: "discount_amount" },
    taxAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0, field: "tax_amount" },
    totalAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0, field: "total_amount" }
  },
  {
    sequelize,
    modelName: "BillingInvoiceItem",
    tableName: "billing_invoice_items",
    timestamps: true,
    updatedAt: false,
    underscored: true
  }
);

// ============================================================================
// 2. MEMBER MEMBERSHIPS & RENEWALS
// ============================================================================
export class MemberMembership extends Model {}
MemberMembership.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    gymId: { type: DataTypes.INTEGER, allowNull: false, field: "gym_id" },
    branchId: { type: DataTypes.INTEGER, allowNull: true, field: "branch_id" },
    memberId: { type: DataTypes.INTEGER, allowNull: false, field: "member_id" },
    planId: { type: DataTypes.INTEGER, allowNull: false, field: "plan_id" },
    invoiceId: { type: DataTypes.INTEGER, field: "invoice_id" },
    purchaseDate: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW, field: "purchase_date" },
    startDate: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW, field: "start_date" },
    endDate: { type: DataTypes.DATE, allowNull: false, field: "end_date" },
    amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0 },
    amountPaid: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0, field: "amount_paid" },
    status: { type: DataTypes.STRING(32), allowNull: false, defaultValue: "ACTIVE" },
    autoRenew: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false, field: "auto_renew" },
    legacyUserPlanId: { type: DataTypes.INTEGER, field: "legacy_user_plan_id" }
  },
  {
    sequelize,
    modelName: "MemberMembership",
    tableName: "member_memberships",
    timestamps: true,
    underscored: true
  }
);

export class MembershipRenewal extends Model {}
MembershipRenewal.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    gymId: { type: DataTypes.INTEGER, allowNull: false, field: "gym_id" },
    branchId: { type: DataTypes.INTEGER, allowNull: true, field: "branch_id" },
    memberId: { type: DataTypes.INTEGER, allowNull: false, field: "member_id" },
    membershipId: { type: DataTypes.INTEGER, allowNull: false, field: "membership_id" },
    planId: { type: DataTypes.INTEGER, allowNull: false, field: "plan_id" },
    previousEndDate: { type: DataTypes.DATE, allowNull: false, field: "previous_end_date" },
    newStartDate: { type: DataTypes.DATE, allowNull: false, field: "new_start_date" },
    newEndDate: { type: DataTypes.DATE, allowNull: false, field: "new_end_date" },
    amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0 },
    invoiceId: { type: DataTypes.INTEGER, field: "invoice_id" },
    paymentId: { type: DataTypes.STRING(128), field: "payment_id" },
    paymentStatus: { type: DataTypes.STRING(32), allowNull: false, defaultValue: "COMPLETED", field: "payment_status" },
    renewalStatus: { type: DataTypes.STRING(32), allowNull: false, defaultValue: "COMPLETED", field: "renewal_status" },
    renewedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW, field: "renewed_at" },
    walletTransactionId: { type: DataTypes.INTEGER, field: "wallet_transaction_id" }
  },
  {
    sequelize,
    modelName: "MembershipRenewal",
    tableName: "membership_renewals",
    timestamps: true,
    underscored: true
  }
);

// ============================================================================
// 3. PAYMENT TRANSACTIONS & RECEIPTS
// ============================================================================
export class PaymentTransaction extends Model {}
PaymentTransaction.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    transactionNo: { type: DataTypes.STRING(64), allowNull: false, unique: true, field: "transaction_no" },
    gymId: { type: DataTypes.INTEGER, allowNull: false, field: "gym_id" },
    memberId: { type: DataTypes.INTEGER, allowNull: false, field: "member_id" },
    membershipId: { type: DataTypes.INTEGER, field: "membership_id" },
    invoiceId: { type: DataTypes.INTEGER, field: "invoice_id" },
    providerName: { type: DataTypes.STRING(64), allowNull: false, field: "provider_name" },
    paymentMethod: { type: DataTypes.STRING(64), allowNull: false, defaultValue: "ONLINE", field: "payment_method" },
    gatewayOrderId: { type: DataTypes.STRING(128), field: "gateway_order_id" },
    gatewayPaymentId: { type: DataTypes.STRING(128), field: "gateway_payment_id" },
    amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    currency: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "INR" },
    status: { type: DataTypes.STRING(32), allowNull: false, defaultValue: "INITIATED" },
    failureReason: { type: DataTypes.TEXT, field: "failure_reason" },
    idempotencyKey: { type: DataTypes.STRING(128), unique: true, field: "idempotency_key" },
    initiatedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW, field: "initiated_at" },
    completedAt: { type: DataTypes.DATE, field: "completed_at" }
  },
  {
    sequelize,
    modelName: "PaymentTransaction",
    tableName: "payment_transactions",
    timestamps: true,
    underscored: true
  }
);

export class PaymentReceipt extends Model {}
PaymentReceipt.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    gymId: { type: DataTypes.INTEGER, allowNull: false, field: "gym_id" },
    branchId: { type: DataTypes.INTEGER, allowNull: true, field: "branch_id" },
    memberId: { type: DataTypes.INTEGER, allowNull: false, field: "member_id" },
    membershipId: { type: DataTypes.INTEGER, field: "membership_id" },
    invoiceId: { type: DataTypes.INTEGER, field: "invoice_id" },
    paymentTransactionId: { type: DataTypes.INTEGER, field: "payment_transaction_id" },
    receiptNo: { type: DataTypes.STRING(64), allowNull: false, field: "receipt_no" },
    paymentMode: { type: DataTypes.STRING(32), allowNull: false, defaultValue: "ONLINE", field: "payment_mode" },
    paymentMethod: { type: DataTypes.STRING(64), allowNull: false, defaultValue: "UPI", field: "payment_method" },
    providerName: { type: DataTypes.STRING(64), field: "provider_name" },
    amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    status: { type: DataTypes.STRING(32), allowNull: false, defaultValue: "CONFIRMED" },
    receivedBy: { type: DataTypes.INTEGER, field: "received_by" },
    referenceNo: { type: DataTypes.STRING(128), field: "reference_no" },
    paidAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW, field: "paid_at" },
    notes: { type: DataTypes.TEXT }
  },
  {
    sequelize,
    modelName: "PaymentReceipt",
    tableName: "payment_receipts",
    timestamps: true,
    underscored: true
  }
);

export class PaymentAllocation extends Model {}
PaymentAllocation.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    paymentId: { type: DataTypes.INTEGER, allowNull: false, field: "payment_id" },
    invoiceId: { type: DataTypes.INTEGER, allowNull: false, field: "invoice_id" },
    invoiceItemId: { type: DataTypes.INTEGER, field: "invoice_item_id" },
    allocatedAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false, field: "allocated_amount" }
  },
  {
    sequelize,
    modelName: "PaymentAllocation",
    tableName: "payment_allocations",
    timestamps: true,
    updatedAt: false,
    underscored: true
  }
);

// ============================================================================
// 4. DOUBLE-ENTRY ACCOUNTING & CHART OF ACCOUNTS
// ============================================================================
export class FinancialAccountGroup extends Model {}
FinancialAccountGroup.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    ownerType: { type: DataTypes.STRING(32), allowNull: false, defaultValue: "GYM", field: "owner_type" },
    ownerId: { type: DataTypes.INTEGER, allowNull: false, field: "owner_id" },
    name: { type: DataTypes.STRING(128), allowNull: false },
    category: { type: DataTypes.STRING(64), allowNull: false }, // Assets, Liabilities, Equity, Income, Expenses
    parentGroupId: { type: DataTypes.INTEGER, field: "parent_group_id" },
    description: { type: DataTypes.STRING(255) },
    isActive: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true, field: "is_active" }
  },
  {
    sequelize,
    modelName: "FinancialAccountGroup",
    tableName: "financial_account_groups",
    timestamps: true,
    underscored: true
  }
);

export class FinancialAccount extends Model {}
FinancialAccount.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    ownerType: { type: DataTypes.STRING(32), allowNull: false, defaultValue: "GYM", field: "owner_type" },
    ownerId: { type: DataTypes.INTEGER, allowNull: false, field: "owner_id" },
    accountCode: { type: DataTypes.STRING(32), allowNull: false, field: "account_code" },
    accountName: { type: DataTypes.STRING(128), allowNull: false, field: "account_name" },
    accountGroup: { type: DataTypes.STRING(64), allowNull: true, field: "account_group" }, // Assets, Liabilities, Equity, Income, Expenses
    accountType: { type: DataTypes.STRING(64), allowNull: false, field: "account_type" }, // Current Asset, Operating Expense, etc.
    parentAccountId: { type: DataTypes.INTEGER, field: "parent_account_id" },
    openingBalance: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0, field: "opening_balance" },
    normalBalance: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "Debit", field: "normal_balance" }, // Debit / Credit
    description: { type: DataTypes.STRING(255), field: "description" },
    isSystemAccount: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false, field: "is_system_account" },
    currency: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "INR", field: "currency" },
    isActive: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true, field: "is_active" }
  },
  {
    sequelize,
    modelName: "FinancialAccount",
    tableName: "financial_accounts",
    timestamps: true,
    updatedAt: false,
    underscored: true
  }
);

export class FinancialJournalEntry extends Model {}
FinancialJournalEntry.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    ownerType: { type: DataTypes.STRING(32), allowNull: false, defaultValue: "GYM", field: "owner_type" },
    ownerId: { type: DataTypes.INTEGER, allowNull: false, field: "owner_id" },
    branchId: { type: DataTypes.INTEGER, allowNull: true, field: "branch_id" },
    entryNo: { type: DataTypes.STRING(64), allowNull: false, field: "entry_no" },
    entryType: { type: DataTypes.STRING(32), allowNull: false, defaultValue: "Expense", field: "entry_type" }, // Expense, Revenue, Receipt, Asset, Transfer, Refund
    referenceNo: { type: DataTypes.STRING(64), field: "reference_no" },
    referenceType: { type: DataTypes.STRING(64), field: "reference_type" },
    referenceId: { type: DataTypes.STRING(64), field: "reference_id" },
    description: { type: DataTypes.TEXT },
    totalDebit: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0, field: "total_debit" },
    totalCredit: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0, field: "total_credit" },
    transactionDate: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW, field: "transaction_date" },
    status: { type: DataTypes.STRING(32), allowNull: false, defaultValue: "POSTED" }, // POSTED, DRAFT, VOIDED
    isRecurring: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false, field: "is_recurring" },
    recurringInterval: { type: DataTypes.STRING(32), field: "recurring_interval" }, // MONTHLY, WEEKLY, QUARTERLY
    reversedEntryId: { type: DataTypes.INTEGER, allowNull: true, field: "reversed_entry_id" },
    reversalReason: { type: DataTypes.TEXT, field: "reversal_reason" },
    createdBy: { type: DataTypes.INTEGER, field: "created_by" }
  },
  {
    sequelize,
    modelName: "FinancialJournalEntry",
    tableName: "financial_journal_entries",
    timestamps: true,
    updatedAt: false,
    underscored: true
  }
);

export class FinancialJournalLine extends Model {}
FinancialJournalLine.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    journalEntryId: { type: DataTypes.INTEGER, allowNull: false, field: "journal_entry_id" },
    accountId: { type: DataTypes.INTEGER, allowNull: false, field: "account_id" },
    gymId: { type: DataTypes.INTEGER, allowNull: false, field: "gym_id" },
    debit: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0 },
    credit: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0 },
    description: { type: DataTypes.STRING(255) }
  },
  {
    sequelize,
    modelName: "FinancialJournalLine",
    tableName: "financial_journal_lines",
    timestamps: true,
    updatedAt: false,
    underscored: true
  }
);

// ============================================================================
// 5. EXPENSES, DAILY CLOSINGS & REFUNDS
// ============================================================================
export class FinancialExpenseCategory extends Model {}
FinancialExpenseCategory.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    gymId: { type: DataTypes.INTEGER, field: "gym_id" },
    name: { type: DataTypes.STRING(128), allowNull: false },
    description: { type: DataTypes.TEXT },
    isActive: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true, field: "is_active" }
  },
  {
    sequelize,
    modelName: "FinancialExpenseCategory",
    tableName: "financial_expense_categories",
    timestamps: true,
    updatedAt: false,
    underscored: true
  }
);

export class FinancialExpense extends Model {}
FinancialExpense.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    gymId: { type: DataTypes.INTEGER, allowNull: false, field: "gym_id" },
    branchId: { type: DataTypes.INTEGER, allowNull: true, field: "branch_id" },
    expenseNo: { type: DataTypes.STRING(64), allowNull: false, field: "expense_no" },
    categoryId: { type: DataTypes.INTEGER, field: "category_id" },
    amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    taxAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0, field: "tax_amount" },
    paymentMode: { type: DataTypes.STRING(32), allowNull: false, defaultValue: "CASH", field: "payment_mode" },
    vendorName: { type: DataTypes.STRING(128), field: "vendor_name" },
    referenceNo: { type: DataTypes.STRING(128), field: "reference_no" },
    expenseDate: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW, field: "expense_date" },
    status: { type: DataTypes.STRING(32), allowNull: false, defaultValue: "PAID" },
    receiptUrl: { type: DataTypes.TEXT, field: "receipt_url" },
    createdBy: { type: DataTypes.INTEGER, field: "created_by" },
    approvedBy: { type: DataTypes.INTEGER, field: "approved_by" }
  },
  {
    sequelize,
    modelName: "FinancialExpense",
    tableName: "financial_expenses",
    timestamps: true,
    underscored: true
  }
);

export class FinancialDailyClosing extends Model {}
FinancialDailyClosing.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    gymId: { type: DataTypes.INTEGER, allowNull: false, field: "gym_id" },
    branchId: { type: DataTypes.INTEGER, allowNull: true, field: "branch_id" },
    closingDate: { type: DataTypes.DATEONLY, allowNull: false, field: "closing_date" },
    openingBalance: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0, field: "opening_balance" },
    cashCollected: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0, field: "cash_collected" },
    cashRefunds: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0, field: "cash_refunds" },
    cashExpenses: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0, field: "cash_expenses" },
    cashBankDeposited: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0, field: "cash_bank_deposited" },
    expectedClosing: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0, field: "expected_closing" },
    actualCounted: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0, field: "actual_counted" },
    difference: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0 },
    status: { type: DataTypes.STRING(32), allowNull: false, defaultValue: "RECONCILED" },
    closedBy: { type: DataTypes.INTEGER, field: "closed_by" },
    notes: { type: DataTypes.TEXT }
  },
  {
    sequelize,
    modelName: "FinancialDailyClosing",
    tableName: "financial_daily_closings",
    timestamps: true,
    updatedAt: false,
    underscored: true
  }
);

export class PaymentRefund extends Model {}
PaymentRefund.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    paymentId: { type: DataTypes.INTEGER, allowNull: false, field: "payment_id" },
    gymId: { type: DataTypes.INTEGER, allowNull: false, field: "gym_id" },
    refundNo: { type: DataTypes.STRING(64), allowNull: false, unique: true, field: "refund_no" },
    amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    reason: { type: DataTypes.TEXT, allowNull: false },
    providerRefundId: { type: DataTypes.STRING(128), field: "provider_refund_id" },
    status: { type: DataTypes.STRING(32), allowNull: false, defaultValue: "REQUESTED" },
    initiatedBy: { type: DataTypes.INTEGER, field: "initiated_by" },
    approvedBy: { type: DataTypes.INTEGER, field: "approved_by" },
    refundedAt: { type: DataTypes.DATE, field: "refunded_at" }
  },
  {
    sequelize,
    modelName: "PaymentRefund",
    tableName: "payment_refunds",
    timestamps: true,
    updatedAt: false,
    underscored: true
  }
);

// ============================================================================
// 6. FINANCIAL REPORTS (SCHEDULES & ARCHIVES)
// ============================================================================
export class FinancialReportSchedule extends Model {}
FinancialReportSchedule.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    ownerType: { type: DataTypes.STRING(32), allowNull: false, defaultValue: "GYM", field: "owner_type" },
    ownerId: { type: DataTypes.INTEGER, allowNull: false, field: "owner_id" },
    reportId: { type: DataTypes.STRING(64), allowNull: false, field: "report_id" },
    reportName: { type: DataTypes.STRING(128), allowNull: false, field: "report_name" },
    category: { type: DataTypes.STRING(64), allowNull: false },
    frequency: { type: DataTypes.STRING(32), allowNull: false, defaultValue: "Monthly" },
    scheduleTime: { type: DataTypes.STRING(32), defaultValue: "09:00 AM", field: "schedule_time" },
    dayOfWeek: { type: DataTypes.INTEGER, field: "day_of_week" },
    dayOfMonth: { type: DataTypes.INTEGER, defaultValue: 1, field: "day_of_month" },
    format: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "PDF" },
    recipients: { type: DataTypes.JSON, allowNull: false, defaultValue: [] },
    includeCharts: { type: DataTypes.BOOLEAN, defaultValue: true, field: "include_charts" },
    status: { type: DataTypes.STRING(32), allowNull: false, defaultValue: "ACTIVE" },
    lastRunAt: { type: DataTypes.DATE, field: "last_run_at" },
    nextRunAt: { type: DataTypes.DATE, field: "next_run_at" },
    createdBy: { type: DataTypes.INTEGER, field: "created_by" }
  },
  {
    sequelize,
    modelName: "FinancialReportSchedule",
    tableName: "financial_report_schedules",
    timestamps: true,
    underscored: true
  }
);

export class FinancialGeneratedReport extends Model {}
FinancialGeneratedReport.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    ownerType: { type: DataTypes.STRING(32), allowNull: false, defaultValue: "GYM", field: "owner_type" },
    ownerId: { type: DataTypes.INTEGER, allowNull: false, field: "owner_id" },
    reportId: { type: DataTypes.STRING(64), allowNull: false, field: "report_id" },
    reportName: { type: DataTypes.STRING(128), allowNull: false, field: "report_name" },
    category: { type: DataTypes.STRING(64), allowNull: false },
    format: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "PDF" },
    periodStart: { type: DataTypes.DATEONLY, field: "period_start" },
    periodEnd: { type: DataTypes.DATEONLY, field: "period_end" },
    fileSize: { type: DataTypes.STRING(32), defaultValue: "1.2 MB", field: "file_size" },
    fileUrl: { type: DataTypes.STRING(255), field: "file_url" },
    generatedBy: { type: DataTypes.INTEGER, field: "generated_by" },
    generatedByName: { type: DataTypes.STRING(128), defaultValue: "System", field: "generated_by_name" },
    parameters: { type: DataTypes.JSON, defaultValue: {} },
    status: { type: DataTypes.STRING(32), allowNull: false, defaultValue: "COMPLETED" }
  },
  {
    sequelize,
    modelName: "FinancialGeneratedReport",
    tableName: "financial_generated_reports",
    timestamps: true,
    underscored: true
  }
);

export class FinancialSavedReport extends Model {}
FinancialSavedReport.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    gymId: { type: DataTypes.INTEGER, allowNull: false, field: "gym_id" },
    reportKey: { type: DataTypes.STRING(64), allowNull: false, field: "report_key" },
    reportName: { type: DataTypes.STRING(128), allowNull: false, field: "report_name" },
    category: { type: DataTypes.STRING(64) },
    configuration: { type: DataTypes.JSON, allowNull: false, defaultValue: {} },
    createdBy: { type: DataTypes.INTEGER, field: "created_by" },
    updatedBy: { type: DataTypes.INTEGER, field: "updated_by" },
    isShared: { type: DataTypes.BOOLEAN, defaultValue: false, field: "is_shared" },
    isActive: { type: DataTypes.BOOLEAN, defaultValue: true, field: "is_active" }
  },
  {
    sequelize,
    modelName: "FinancialSavedReport",
    tableName: "financial_saved_reports",
    timestamps: true,
    underscored: true
  }
);

export class FinancialReportExecution extends Model {}
FinancialReportExecution.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    gymId: { type: DataTypes.INTEGER, allowNull: false, field: "gym_id" },
    savedReportId: { type: DataTypes.INTEGER, field: "saved_report_id" },
    reportKey: { type: DataTypes.STRING(64), allowNull: false, field: "report_key" },
    reportName: { type: DataTypes.STRING(128), field: "report_name" },
    requestedBy: { type: DataTypes.INTEGER, field: "requested_by" },
    executionStatus: { type: DataTypes.STRING(32), allowNull: false, defaultValue: "COMPLETED", field: "execution_status" },
    configurationSnapshot: { type: DataTypes.JSON, defaultValue: {}, field: "configuration_snapshot" },
    reportPeriodStart: { type: DataTypes.DATEONLY, field: "report_period_start" },
    reportPeriodEnd: { type: DataTypes.DATEONLY, field: "report_period_end" },
    rowCount: { type: DataTypes.INTEGER, defaultValue: 0, field: "row_count" },
    fileReference: { type: DataTypes.STRING(255), field: "file_reference" },
    fileFormat: { type: DataTypes.STRING(16), defaultValue: "PDF", field: "file_format" },
    fileSize: { type: DataTypes.STRING(32), defaultValue: "1.2 MB", field: "file_size" },
    errorSummary: { type: DataTypes.TEXT, field: "error_summary" },
    completedAt: { type: DataTypes.DATE, field: "completed_at" }
  },
  {
    sequelize,
    modelName: "FinancialReportExecution",
    tableName: "financial_report_executions",
    timestamps: true,
    underscored: true
  }
);

// ============================================================================
// 7. TAX MASTER & MEMBERSHIP PLAN LIFECYCLE CHANGES
// ============================================================================
export class FinancialTaxMaster extends Model {}
FinancialTaxMaster.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    gymId: { type: DataTypes.INTEGER, allowNull: false, field: "gym_id" },
    taxCode: { type: DataTypes.STRING(32), allowNull: false, field: "tax_code" },
    taxName: { type: DataTypes.STRING(128), allowNull: false, field: "tax_name" },
    taxType: { type: DataTypes.STRING(32), allowNull: false, defaultValue: "GST", field: "tax_type" },
    rate: { type: DataTypes.DECIMAL(6, 2), allowNull: false, defaultValue: 0.0 },
    cgstRate: { type: DataTypes.DECIMAL(6, 2), allowNull: false, defaultValue: 0.0, field: "cgst_rate" },
    sgstRate: { type: DataTypes.DECIMAL(6, 2), allowNull: false, defaultValue: 0.0, field: "sgst_rate" },
    igstRate: { type: DataTypes.DECIMAL(6, 2), allowNull: false, defaultValue: 0.0, field: "igst_rate" },
    calculationMode: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "EXCLUSIVE", field: "calculation_mode" },
    applicableTo: { type: DataTypes.STRING(32), allowNull: false, defaultValue: "ALL", field: "applicable_to" },
    hsnSacCode: { type: DataTypes.STRING(32), field: "hsn_sac_code" },
    isDefault: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false, field: "is_default" },
    isActive: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true, field: "is_active" },
    description: { type: DataTypes.TEXT },
    createdBy: { type: DataTypes.INTEGER, field: "created_by" },
    updatedBy: { type: DataTypes.INTEGER, field: "updated_by" }
  },
  {
    sequelize,
    modelName: "FinancialTaxMaster",
    tableName: "financial_tax_master",
    timestamps: true,
    underscored: true
  }
);

export class MembershipPlanChange extends Model {}
MembershipPlanChange.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    gymId: { type: DataTypes.INTEGER, allowNull: false, field: "gym_id" },
    branchId: { type: DataTypes.INTEGER, allowNull: true, field: "branch_id" },
    memberId: { type: DataTypes.INTEGER, allowNull: false, field: "member_id" },
    changeType: { type: DataTypes.STRING(20), allowNull: false, field: "change_type" },
    executionMode: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "IMMEDIATE", field: "execution_mode" },
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "COMPLETED" },
    fromUserPlanId: { type: DataTypes.INTEGER, field: "from_user_plan_id" },
    fromPlanId: { type: DataTypes.INTEGER, field: "from_plan_id" },
    toUserPlanId: { type: DataTypes.INTEGER, field: "to_user_plan_id" },
    toPlanId: { type: DataTypes.INTEGER, allowNull: false, field: "to_plan_id" },
    cycles: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    effectiveDate: { type: DataTypes.DATE, allowNull: false, field: "effective_date" },
    previousExpiryDate: { type: DataTypes.DATE, field: "previous_expiry_date" },
    newExpiryDate: { type: DataTypes.DATE, allowNull: false, field: "new_expiry_date" },
    remainingDaysSnapshot: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0, field: "remaining_days_snapshot" },
    planBasePrice: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0, field: "plan_base_price" },
    planDiscount: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0, field: "plan_discount" },
    prorationCredit: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0, field: "proration_credit" },
    manualDiscount: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0, field: "manual_discount" },
    taxId: { type: DataTypes.INTEGER, field: "tax_id" },
    taxName: { type: DataTypes.STRING(128), field: "tax_name" },
    taxRate: { type: DataTypes.DECIMAL(6, 2), allowNull: false, defaultValue: 0.0, field: "tax_rate" },
    taxCalculationMode: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "EXCLUSIVE", field: "tax_calculation_mode" },
    taxAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0, field: "tax_amount" },
    cgstAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0, field: "cgst_amount" },
    sgstAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0, field: "sgst_amount" },
    igstAmount: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0, field: "igst_amount" },
    netPayable: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0, field: "net_payable" },
    amountCollected: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0, field: "amount_collected" },
    excessCredit: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0.0, field: "excess_credit" },
    excessHandling: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "NONE", field: "excess_handling" },
    extraDaysGranted: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0, field: "extra_days_granted" },
    paymentStatus: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "PAID", field: "payment_status" },
    paymentMode: { type: DataTypes.STRING(32), field: "payment_mode" },
    paymentReference: { type: DataTypes.STRING(128), field: "payment_reference" },
    invoiceId: { type: DataTypes.INTEGER, field: "invoice_id" },
    receiptId: { type: DataTypes.INTEGER, field: "receipt_id" },
    membershipRenewalId: { type: DataTypes.INTEGER, field: "membership_renewal_id" },
    performedBy: { type: DataTypes.INTEGER, field: "performed_by" },
    performedByName: { type: DataTypes.STRING(150), field: "performed_by_name" },
    reason: { type: DataTypes.TEXT },
    notes: { type: DataTypes.TEXT },
    idempotencyKey: { type: DataTypes.STRING(128), unique: true, field: "idempotency_key" },
    executedAt: { type: DataTypes.DATE, field: "executed_at" },
    cancelledAt: { type: DataTypes.DATE, field: "cancelled_at" },
    cancelledBy: { type: DataTypes.INTEGER, field: "cancelled_by" }
  },
  {
    sequelize,
    modelName: "MembershipPlanChange",
    tableName: "membership_plan_changes",
    timestamps: true,
    underscored: true
  }
);

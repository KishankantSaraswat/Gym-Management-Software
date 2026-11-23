import {
  BillingInvoice,
  BillingInvoiceItem,
  MemberMembership,
  MembershipRenewal,
  PaymentTransaction,
  PaymentReceipt,
  PaymentAllocation,
  PaymentRefund,
  FinancialAccountGroup,
  FinancialAccount,
  FinancialJournalEntry,
  FinancialJournalLine,
  FinancialExpenseCategory,
  FinancialExpense,
  FinancialDailyClosing,
  FinancialReportSchedule,
  FinancialGeneratedReport,
  FinancialSavedReport,
  FinancialReportExecution,
  FinancialTaxMaster,
  MembershipPlanChange
} from "./financial_management_schema.js";
import { User, Gym, Plan, GymBranchMaster } from "./index.js";

// ==========================================
// 1. Invoices & Items Associations
// ==========================================
BillingInvoice.hasMany(BillingInvoiceItem, { foreignKey: 'invoice_id', as: 'items', onDelete: 'CASCADE' });
BillingInvoiceItem.belongsTo(BillingInvoice, { foreignKey: 'invoice_id', as: 'invoice' });

BillingInvoice.belongsTo(Gym, { foreignKey: 'gym_id', as: 'gym' });
BillingInvoice.belongsTo(User, { foreignKey: 'member_id', as: 'member' });
BillingInvoice.hasMany(PaymentAllocation, { foreignKey: 'invoice_id', as: 'allocations' });

// ==========================================
// 2. Memberships & Renewals Associations
// ==========================================
MemberMembership.belongsTo(Gym, { foreignKey: 'gym_id', as: 'gym' });
MemberMembership.belongsTo(User, { foreignKey: 'member_id', as: 'member' });
MemberMembership.belongsTo(BillingInvoice, { foreignKey: 'invoice_id', as: 'invoice' });
MemberMembership.hasMany(MembershipRenewal, { foreignKey: 'membership_id', as: 'renewals', onDelete: 'CASCADE' });

MembershipRenewal.belongsTo(MemberMembership, { foreignKey: 'membership_id', as: 'membership' });
MembershipRenewal.belongsTo(Gym, { foreignKey: 'gym_id', as: 'gym' });
MembershipRenewal.belongsTo(User, { foreignKey: 'member_id', as: 'member' });
MembershipRenewal.belongsTo(BillingInvoice, { foreignKey: 'invoice_id', as: 'invoice' });

// ==========================================
// 3. Payments, Receipts & Allocations
// ==========================================
PaymentReceipt.belongsTo(Gym, { foreignKey: 'gym_id', as: 'gym' });
PaymentReceipt.belongsTo(User, { foreignKey: 'member_id', as: 'member' });
PaymentReceipt.belongsTo(BillingInvoice, { foreignKey: 'invoice_id', as: 'invoice' });
PaymentReceipt.belongsTo(PaymentTransaction, { foreignKey: 'payment_transaction_id', as: 'transaction' });
PaymentReceipt.hasMany(PaymentAllocation, { foreignKey: 'payment_id', as: 'allocations', onDelete: 'CASCADE' });
PaymentReceipt.hasMany(PaymentRefund, { foreignKey: 'payment_id', as: 'refunds', onDelete: 'CASCADE' });

PaymentAllocation.belongsTo(PaymentReceipt, { foreignKey: 'payment_id', as: 'receipt' });
PaymentAllocation.belongsTo(BillingInvoice, { foreignKey: 'invoice_id', as: 'invoice' });

PaymentRefund.belongsTo(PaymentReceipt, { foreignKey: 'payment_id', as: 'receipt' });
PaymentRefund.belongsTo(Gym, { foreignKey: 'gym_id', as: 'gym' });

// ==========================================
// 4. Double-Entry Accounting Associations
// ==========================================
FinancialAccountGroup.belongsTo(FinancialAccountGroup, { foreignKey: 'parent_group_id', as: 'parentGroup' });
FinancialAccountGroup.hasMany(FinancialAccountGroup, { foreignKey: 'parent_group_id', as: 'subGroups' });

FinancialAccount.belongsTo(FinancialAccount, { foreignKey: 'parent_account_id', as: 'parentAccount' });
FinancialAccount.hasMany(FinancialAccount, { foreignKey: 'parent_account_id', as: 'subAccounts' });

FinancialJournalEntry.hasMany(FinancialJournalLine, { foreignKey: 'journal_entry_id', as: 'lines', onDelete: 'CASCADE' });
FinancialJournalLine.belongsTo(FinancialJournalEntry, { foreignKey: 'journal_entry_id', as: 'entry' });
FinancialJournalLine.belongsTo(FinancialAccount, { foreignKey: 'account_id', as: 'account' });
FinancialAccount.hasMany(FinancialJournalLine, { foreignKey: 'account_id', as: 'lines' });

FinancialJournalEntry.belongsTo(User, { foreignKey: 'created_by', as: 'creator' });
FinancialJournalEntry.belongsTo(FinancialJournalEntry, { foreignKey: 'reversed_entry_id', as: 'reversedEntry' });

// ==========================================
// 5. Expenses Associations
// ==========================================
FinancialExpense.belongsTo(FinancialExpenseCategory, { foreignKey: 'category_id', as: 'category' });
FinancialExpense.belongsTo(Gym, { foreignKey: 'gym_id', as: 'gym' });

// ==========================================
// 6. Tax Master & Membership Plan Change Associations
// ==========================================
MembershipPlanChange.belongsTo(User, { foreignKey: 'member_id', as: 'member' });
MembershipPlanChange.belongsTo(Plan, { foreignKey: 'from_plan_id', as: 'fromPlan' });
MembershipPlanChange.belongsTo(Plan, { foreignKey: 'to_plan_id', as: 'toPlan' });
MembershipPlanChange.belongsTo(BillingInvoice, { foreignKey: 'invoice_id', as: 'invoice' });
MembershipPlanChange.belongsTo(PaymentReceipt, { foreignKey: 'receipt_id', as: 'receipt' });
MembershipPlanChange.belongsTo(FinancialTaxMaster, { foreignKey: 'tax_id', as: 'tax' });

BillingInvoice.belongsTo(GymBranchMaster, { foreignKey: 'branch_id', as: 'branch' });
PaymentReceipt.belongsTo(GymBranchMaster, { foreignKey: 'branch_id', as: 'branch' });
MemberMembership.belongsTo(GymBranchMaster, { foreignKey: 'branch_id', as: 'branch' });
MembershipRenewal.belongsTo(GymBranchMaster, { foreignKey: 'branch_id', as: 'branch' });
MembershipPlanChange.belongsTo(GymBranchMaster, { foreignKey: 'branch_id', as: 'branch' });
FinancialExpense.belongsTo(GymBranchMaster, { foreignKey: 'branch_id', as: 'branch' });
FinancialJournalEntry.belongsTo(GymBranchMaster, { foreignKey: 'branch_id', as: 'branch' });

export {
  BillingInvoice,
  BillingInvoiceItem,
  MemberMembership,
  MembershipRenewal,
  PaymentTransaction,
  PaymentReceipt,
  PaymentAllocation,
  PaymentRefund,
  FinancialAccountGroup,
  FinancialAccount,
  FinancialJournalEntry,
  FinancialJournalLine,
  FinancialExpenseCategory,
  FinancialExpense,
  FinancialDailyClosing,
  FinancialReportSchedule,
  FinancialGeneratedReport,
  FinancialSavedReport,
  FinancialReportExecution,
  FinancialTaxMaster,
  MembershipPlanChange
};

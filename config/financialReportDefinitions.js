/**
 * AI GYM OS — Financial Report Definitions Registry
 * Defines all 41 enterprise reports with explicit, allowlisted metadata:
 * - Columns, data types, groupability, sortability, aggregations
 * - Allowed filters, operators, defaults
 * - Accounting principles (Revenue vs Cash, Earned vs Unearned, Incurred vs Paid)
 * - Anti-SQL-Injection allowlists
 */

export const REPORT_CATEGORIES = {
  FINANCIAL_STATEMENTS: "Financial Statements",
  INCOME_REVENUE: "Income & Revenue",
  COLLECTIONS_PAYMENTS: "Collections & Payments",
  EXPENSES: "Expenses",
  RECEIVABLES: "Receivables",
  PAYABLES_LIABILITIES: "Payables & Liabilities",
  ASSETS_CASH: "Assets & Cash",
  TAX_COMPLIANCE: "Tax & Compliance",
  AUDIT_TRANSACTIONS: "Audit & Transactions",
  CUSTOM_ANALYSIS: "Custom Analysis"
};

export const FINANCIAL_REPORT_DEFINITIONS = {
  // ==========================================================================
  // Category A: Financial Statements
  // ==========================================================================
  PROFIT_AND_LOSS: {
    reportKey: "PROFIT_AND_LOSS",
    aliasKeys: ["profit-and-loss"],
    reportName: "Profit & Loss Statement",
    category: REPORT_CATEGORIES.FINANCIAL_STATEMENTS,
    description: "Accrual-based statement of operating revenue, cost of services, gross profit, operating expenses, and net profit.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "financial_journal_entries",
    defaultDateField: "transaction_date",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX", "CSV"],
    accountingRules: "Uses posted accrual journal entries. Excludes unearned cash collections and unposted drafts.",
    availableColumns: [
      { key: "account_code", label: "Account Code", dataType: "string", sortable: true, groupable: false, aggregations: [] },
      { key: "account_name", label: "Account Name", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "category", label: "Category", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "subtotal", label: "Amount (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "percentage", label: "% of Total Revenue", dataType: "percentage", sortable: true, groupable: false, aggregations: [] }
    ],
    defaultColumns: ["category", "account_name", "subtotal", "percentage"],
    availableFilters: [
      { key: "financialYear", label: "Financial Year", filterType: "select", allowedOperators: ["eq"], defaultValue: "2026-2027" },
      { key: "frequency", label: "Frequency", filterType: "select", allowedOperators: ["eq"], defaultValue: "Monthly" }
    ],
    availableGroupingDimensions: ["category", "account_name"],
    allowedSortingFields: ["account_code", "account_name", "subtotal"],
    defaultSorting: [{ field: "account_code", direction: "ASC" }]
  },

  BALANCE_SHEET: {
    reportKey: "BALANCE_SHEET",
    aliasKeys: ["balance-sheet"],
    reportName: "Balance Sheet",
    category: REPORT_CATEGORIES.FINANCIAL_STATEMENTS,
    description: "Point-in-time statement verifying Assets = Liabilities + Equity (including current period retained earnings).",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "financial_accounts",
    defaultDateField: "as_of_date",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX"],
    accountingRules: "Guarantees Assets === Liabilities + Equity across posted accounts and retained earnings.",
    availableColumns: [
      { key: "account_group", label: "Group", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "account_name", label: "Account Name", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "balance", label: "Net Balance (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] }
    ],
    defaultColumns: ["account_group", "account_name", "balance"],
    availableFilters: [
      { key: "asOfDate", label: "As of Date", filterType: "date", allowedOperators: ["lte"], defaultValue: "today" }
    ],
    availableGroupingDimensions: ["account_group"],
    allowedSortingFields: ["account_group", "balance"],
    defaultSorting: [{ field: "account_group", direction: "ASC" }]
  },

  TRIAL_BALANCE: {
    reportKey: "TRIAL_BALANCE",
    aliasKeys: ["trial-balance"],
    reportName: "Trial Balance",
    category: REPORT_CATEGORIES.FINANCIAL_STATEMENTS,
    description: "Lists all debit and credit ledger balances ensuring Total Debits strictly equals Total Credits.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "financial_journal_lines",
    defaultDateField: "transaction_date",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX", "CSV"],
    accountingRules: "Total Debit === Total Credit mathematically validated on every run.",
    availableColumns: [
      { key: "account_code", label: "Account Code", dataType: "string", sortable: true, groupable: false, aggregations: [] },
      { key: "account_name", label: "Account Name", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "account_group", label: "Account Group", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "debit", label: "Debit Balance (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "credit", label: "Credit Balance (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] }
    ],
    defaultColumns: ["account_code", "account_name", "account_group", "debit", "credit"],
    availableFilters: [
      { key: "asOfDate", label: "As of Date", filterType: "date", allowedOperators: ["lte"], defaultValue: "today" },
      { key: "accountGroup", label: "Account Group", filterType: "select", allowedOperators: ["eq"], defaultValue: "ALL" }
    ],
    availableGroupingDimensions: ["account_group"],
    allowedSortingFields: ["account_code", "account_name", "debit", "credit"],
    defaultSorting: [{ field: "account_code", direction: "ASC" }]
  },

  GENERAL_LEDGER: {
    reportKey: "GENERAL_LEDGER",
    aliasKeys: ["general-ledger", "account-ledger"],
    reportName: "General Ledger",
    category: REPORT_CATEGORIES.FINANCIAL_STATEMENTS,
    description: "Chronological transaction ledger statement with opening balance, debits, credits, and continuous running balances.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "financial_journal_lines",
    defaultDateField: "transaction_date",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX", "CSV"],
    accountingRules: "Running Balance = Opening Balance + (Debit - Credit) for debit accounts, reversed for credit accounts.",
    availableColumns: [
      { key: "date", label: "Date", dataType: "date", sortable: true, groupable: false, aggregations: [] },
      { key: "reference_no", label: "Reference No", dataType: "string", sortable: true, groupable: false, aggregations: [] },
      { key: "particulars", label: "Particulars / Description", dataType: "string", sortable: false, groupable: false, aggregations: [] },
      { key: "debit", label: "Debit (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "credit", label: "Credit (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "running_balance", label: "Running Balance (₹)", dataType: "currency", sortable: false, groupable: false, aggregations: [] }
    ],
    defaultColumns: ["date", "reference_no", "particulars", "debit", "credit", "running_balance"],
    availableFilters: [
      { key: "accountId", label: "Account", filterType: "select", allowedOperators: ["eq"], defaultValue: null },
      { key: "startDate", label: "Start Date", filterType: "date", allowedOperators: ["gte"], defaultValue: null },
      { key: "endDate", label: "End Date", filterType: "date", allowedOperators: ["lte"], defaultValue: null }
    ],
    availableGroupingDimensions: ["date"],
    allowedSortingFields: ["date", "reference_no", "debit", "credit"],
    defaultSorting: [{ field: "date", direction: "ASC" }]
  },

  CASH_FLOW: {
    reportKey: "CASH_FLOW",
    aliasKeys: ["cash-flow", "cash-flow-statement"],
    reportName: "Cash Flow Statement",
    category: REPORT_CATEGORIES.FINANCIAL_STATEMENTS,
    description: "Cash inflows and outflows broken down into Operating, Investing, and Financing activities.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "payment_receipts_and_expenses",
    defaultDateField: "transaction_date",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX"],
    accountingRules: "Reflects actual cash received vs cash paid out. Excludes unpaid receivables or unspent invoices.",
    availableColumns: [
      { key: "activity", label: "Activity Stream", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "item_name", label: "Particulars", dataType: "string", sortable: true, groupable: false, aggregations: [] },
      { key: "inflow", label: "Cash Inflow (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "outflow", label: "Cash Outflow (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "net_cash", label: "Net Cash Flow (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] }
    ],
    defaultColumns: ["activity", "item_name", "inflow", "outflow", "net_cash"],
    availableFilters: [
      { key: "startDate", label: "Start Date", filterType: "date", allowedOperators: ["gte"], defaultValue: null },
      { key: "endDate", label: "End Date", filterType: "date", allowedOperators: ["lte"], defaultValue: null }
    ],
    availableGroupingDimensions: ["activity"],
    allowedSortingFields: ["activity", "net_cash"],
    defaultSorting: [{ field: "activity", direction: "ASC" }]
  },

  // ==========================================================================
  // Category B: Income & Revenue
  // ==========================================================================
  INCOME_REPORT: {
    reportKey: "INCOME_REPORT",
    aliasKeys: ["income-report"],
    reportName: "Income Report",
    category: REPORT_CATEGORIES.INCOME_REVENUE,
    description: "Detailed revenue audit across all membership fees, personal training, day passes, and ancillary income.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "billing_invoices",
    defaultDateField: "invoice_date",
    supportsGrouping: true,
    maxGroupingLevels: 3,
    supportedExportFormats: ["PDF", "XLSX", "CSV"],
    accountingRules: "Reports invoiced earnings, discounts, and taxes. Reconciles with sales ledger.",
    availableColumns: [
      { key: "invoice_no", label: "Invoice No", dataType: "string", sortable: true, groupable: false, aggregations: [] },
      { key: "date", label: "Invoice Date", dataType: "date", sortable: true, groupable: false, aggregations: [] },
      { key: "member_name", label: "Member Name", dataType: "string", sortable: true, groupable: false, aggregations: [] },
      { key: "item_type", label: "Revenue Type", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "plan_name", label: "Membership Plan", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "amount", label: "Subtotal (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "discount", label: "Discount (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "tax", label: "Tax (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "total_amount", label: "Total Amount (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "status", label: "Payment Status", dataType: "string", sortable: true, groupable: true, aggregations: [] }
    ],
    defaultColumns: ["date", "invoice_no", "member_name", "plan_name", "total_amount", "status"],
    availableFilters: [
      { key: "startDate", label: "Start Date", filterType: "date", allowedOperators: ["gte"], defaultValue: null },
      { key: "endDate", label: "End Date", filterType: "date", allowedOperators: ["lte"], defaultValue: null },
      { key: "planId", label: "Membership Plan", filterType: "select", allowedOperators: ["eq"], defaultValue: "ALL" },
      { key: "paymentStatus", label: "Payment Status", filterType: "select", allowedOperators: ["eq"], defaultValue: "ALL" },
      { key: "revenueType", label: "Revenue Type", filterType: "select", allowedOperators: ["eq"], defaultValue: "ALL" }
    ],
    availableGroupingDimensions: ["plan_name", "item_type", "status", "date"],
    allowedSortingFields: ["date", "invoice_no", "total_amount", "plan_name"],
    defaultSorting: [{ field: "date", direction: "DESC" }]
  },

  MEMBERSHIP_REVENUE: {
    reportKey: "MEMBERSHIP_REVENUE",
    aliasKeys: ["membership-revenue", "member-revenue-by-plan"],
    reportName: "Membership Revenue Report",
    category: REPORT_CATEGORIES.INCOME_REVENUE,
    description: "Plan-wise membership volume, revenue realization, taxes, and net earnings.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "member_memberships",
    defaultDateField: "purchase_date",
    supportsGrouping: true,
    maxGroupingLevels: 3,
    supportedExportFormats: ["PDF", "XLSX", "CSV"],
    accountingRules: "Aggregates revenue directly tied to member plan contracts, tracking upfront and active periods.",
    availableColumns: [
      { key: "membership_plan", label: "Membership Plan", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "month", label: "Month", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "payment_status", label: "Payment Status", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "membership_count", label: "Quantity", dataType: "number", sortable: true, groupable: false, aggregations: ["SUM", "COUNT"] },
      { key: "total_amount", label: "Total Amount (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "total_tax", label: "Total Tax (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "net_amount", label: "Net Amount (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] }
    ],
    defaultColumns: ["membership_plan", "month", "payment_status", "total_amount", "membership_count", "total_tax", "net_amount"],
    availableFilters: [
      { key: "startDate", label: "Start Date", filterType: "date", allowedOperators: ["gte"], defaultValue: null },
      { key: "endDate", label: "End Date", filterType: "date", allowedOperators: ["lte"], defaultValue: null },
      { key: "planId", label: "Plan", filterType: "select", allowedOperators: ["eq"], defaultValue: "ALL" },
      { key: "paymentStatus", label: "Status", filterType: "select", allowedOperators: ["eq"], defaultValue: "ALL" }
    ],
    availableGroupingDimensions: ["membership_plan", "month", "payment_status"],
    allowedSortingFields: ["month", "total_amount", "membership_count", "net_amount"],
    defaultSorting: [{ field: "month", direction: "ASC" }, { field: "total_amount", direction: "DESC" }]
  },

  PLANWISE_REVENUE: {
    reportKey: "PLANWISE_REVENUE",
    aliasKeys: ["planwise-revenue"],
    reportName: "Plan-wise Revenue Report",
    category: REPORT_CATEGORIES.INCOME_REVENUE,
    description: "Breakdown of revenue, average revenue per user (ARPU), and new joins by membership tier.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "member_memberships",
    defaultDateField: "purchase_date",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX", "CSV"],
    accountingRules: "Reconciles plans sold with gross revenue and average contract value.",
    availableColumns: [
      { key: "plan_name", label: "Plan Name", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "units_sold", label: "Plans Sold", dataType: "number", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "gross_revenue", label: "Gross Revenue (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "average_value", label: "Avg Contract Value (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["AVG"] }
    ],
    defaultColumns: ["plan_name", "units_sold", "gross_revenue", "average_value"],
    availableFilters: [
      { key: "startDate", label: "Start Date", filterType: "date", allowedOperators: ["gte"], defaultValue: null },
      { key: "endDate", label: "End Date", filterType: "date", allowedOperators: ["lte"], defaultValue: null }
    ],
    availableGroupingDimensions: ["plan_name"],
    allowedSortingFields: ["gross_revenue", "units_sold", "plan_name"],
    defaultSorting: [{ field: "gross_revenue", direction: "DESC" }]
  },

  RENEWAL_REVENUE: {
    reportKey: "RENEWAL_REVENUE",
    aliasKeys: ["renewal-revenue", "membership-renewals"],
    reportName: "Renewal Revenue Report",
    category: REPORT_CATEGORIES.INCOME_REVENUE,
    description: "Tracks membership retention revenue, auto-renewals vs manual renewals, and lapsed extensions.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "membership_renewals",
    defaultDateField: "renewed_at",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX", "CSV"],
    accountingRules: "Records renewals upon successful receipt confirmation.",
    availableColumns: [
      { key: "renewed_at", label: "Renewal Date", dataType: "date", sortable: true, groupable: false, aggregations: [] },
      { key: "member_name", label: "Member", dataType: "string", sortable: true, groupable: false, aggregations: [] },
      { key: "plan_name", label: "Renewed Plan", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "amount", label: "Renewal Amount (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "renewal_status", label: "Status", dataType: "string", sortable: true, groupable: true, aggregations: [] }
    ],
    defaultColumns: ["renewed_at", "member_name", "plan_name", "amount", "renewal_status"],
    availableFilters: [
      { key: "startDate", label: "Start Date", filterType: "date", allowedOperators: ["gte"], defaultValue: null },
      { key: "endDate", label: "End Date", filterType: "date", allowedOperators: ["lte"], defaultValue: null }
    ],
    availableGroupingDimensions: ["plan_name", "renewal_status"],
    allowedSortingFields: ["renewed_at", "amount"],
    defaultSorting: [{ field: "renewed_at", direction: "DESC" }]
  },

  OTHER_INCOME: {
    reportKey: "OTHER_INCOME",
    aliasKeys: ["other-income"],
    reportName: "Other Income Report",
    category: REPORT_CATEGORIES.INCOME_REVENUE,
    description: "Ancillary earnings from cafe, merchandise, locker fees, personal training, and late fees.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "billing_invoice_items",
    defaultDateField: "invoice_date",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX", "CSV"],
    accountingRules: "Excludes base membership plan revenues; captures ancillary revenue lines only.",
    availableColumns: [
      { key: "item_type", label: "Stream", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "description", label: "Description", dataType: "string", sortable: false, groupable: false, aggregations: [] },
      { key: "quantity", label: "Qty", dataType: "number", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "total_amount", label: "Amount (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] }
    ],
    defaultColumns: ["item_type", "description", "quantity", "total_amount"],
    availableFilters: [
      { key: "startDate", label: "Start Date", filterType: "date", allowedOperators: ["gte"], defaultValue: null },
      { key: "endDate", label: "End Date", filterType: "date", allowedOperators: ["lte"], defaultValue: null }
    ],
    availableGroupingDimensions: ["item_type"],
    allowedSortingFields: ["total_amount", "quantity"],
    defaultSorting: [{ field: "total_amount", direction: "DESC" }]
  },

  // ==========================================================================
  // Category C: Collections & Payments
  // ==========================================================================
  DAILY_COLLECTION: {
    reportKey: "DAILY_COLLECTION",
    aliasKeys: ["daily-collection", "collection-report"],
    reportName: "Daily Collection Report",
    category: REPORT_CATEGORIES.COLLECTIONS_PAYMENTS,
    description: "Cash drawer, UPI, and online receipts cleared on a daily basis with opening and closing cash reconciliation.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "payment_receipts",
    defaultDateField: "paid_at",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX", "CSV"],
    accountingRules: "Confirmed payment receipts only. Separates cash from gateway settlements.",
    availableColumns: [
      { key: "receipt_no", label: "Receipt No", dataType: "string", sortable: true, groupable: false, aggregations: [] },
      { key: "paid_at", label: "Receipt Time", dataType: "datetime", sortable: true, groupable: false, aggregations: [] },
      { key: "member_name", label: "Member", dataType: "string", sortable: true, groupable: false, aggregations: [] },
      { key: "payment_mode", label: "Mode", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "payment_method", label: "Method", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "amount", label: "Amount (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "status", label: "Status", dataType: "string", sortable: true, groupable: true, aggregations: [] }
    ],
    defaultColumns: ["paid_at", "receipt_no", "member_name", "payment_mode", "amount", "status"],
    availableFilters: [
      { key: "date", label: "Collection Date", filterType: "date", allowedOperators: ["eq"], defaultValue: "today" },
      { key: "paymentMode", label: "Mode", filterType: "select", allowedOperators: ["eq"], defaultValue: "ALL" }
    ],
    availableGroupingDimensions: ["payment_mode", "payment_method", "status"],
    allowedSortingFields: ["paid_at", "amount"],
    defaultSorting: [{ field: "paid_at", direction: "DESC" }]
  },

  MONTHLY_COLLECTION: {
    reportKey: "MONTHLY_COLLECTION",
    aliasKeys: ["monthly-collection"],
    reportName: "Monthly Collection Report",
    category: REPORT_CATEGORIES.COLLECTIONS_PAYMENTS,
    description: "Month-to-date and full month collection audit across modes and payment providers.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "payment_receipts",
    defaultDateField: "paid_at",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX", "CSV"],
    accountingRules: "Reflects money collected in the period, irrespective of membership duration.",
    availableColumns: [
      { key: "month", label: "Month", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "payment_mode", label: "Payment Mode", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "receipt_count", label: "Receipts Count", dataType: "number", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "total_collected", label: "Total Collected (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] }
    ],
    defaultColumns: ["month", "payment_mode", "receipt_count", "total_collected"],
    availableFilters: [
      { key: "startDate", label: "Start Date", filterType: "date", allowedOperators: ["gte"], defaultValue: null },
      { key: "endDate", label: "End Date", filterType: "date", allowedOperators: ["lte"], defaultValue: null }
    ],
    availableGroupingDimensions: ["month", "payment_mode"],
    allowedSortingFields: ["month", "total_collected"],
    defaultSorting: [{ field: "month", direction: "DESC" }]
  },

  PAYMENT_MODE: {
    reportKey: "PAYMENT_MODE",
    aliasKeys: ["payment-mode", "modewise-collections-report"],
    reportName: "Payment Mode Report",
    category: REPORT_CATEGORIES.COLLECTIONS_PAYMENTS,
    description: "Collections grouped by Cash, Card, UPI, Net Banking, and Wallet.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "payment_receipts",
    defaultDateField: "paid_at",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX", "CSV"],
    accountingRules: "Cash in hand must match physical cash register closing; online collections match bank credits.",
    availableColumns: [
      { key: "payment_mode", label: "Payment Mode", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "payment_method", label: "Method / Provider", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "total_amount", label: "Total Collected (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "transaction_count", label: "Transactions", dataType: "number", sortable: true, groupable: false, aggregations: ["SUM"] }
    ],
    defaultColumns: ["payment_mode", "payment_method", "total_amount", "transaction_count"],
    availableFilters: [
      { key: "startDate", label: "Start Date", filterType: "date", allowedOperators: ["gte"], defaultValue: null },
      { key: "endDate", label: "End Date", filterType: "date", allowedOperators: ["lte"], defaultValue: null }
    ],
    availableGroupingDimensions: ["payment_mode", "payment_method"],
    allowedSortingFields: ["total_amount", "transaction_count"],
    defaultSorting: [{ field: "total_amount", direction: "DESC" }]
  },

  GATEWAY_COLLECTION: {
    reportKey: "GATEWAY_COLLECTION",
    aliasKeys: ["gateway-collection", "gateway-settlement-report"],
    reportName: "Gateway-wise Collection Report",
    category: REPORT_CATEGORIES.COLLECTIONS_PAYMENTS,
    description: "Tracks online gateway settlements (Cashfree, Razorpay) gross vs fees vs net settlement.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "payment_transactions",
    defaultDateField: "initiated_at",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX", "CSV"],
    accountingRules: "Separates gross gateway collection from gateway deduction fees and net bank deposit.",
    availableColumns: [
      { key: "provider_name", label: "Gateway Provider", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "transaction_no", label: "Transaction ID", dataType: "string", sortable: true, groupable: false, aggregations: [] },
      { key: "gateway_order_id", label: "Order ID", dataType: "string", sortable: false, groupable: false, aggregations: [] },
      { key: "amount", label: "Amount (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "status", label: "Gateway Status", dataType: "string", sortable: true, groupable: true, aggregations: [] }
    ],
    defaultColumns: ["provider_name", "transaction_no", "amount", "status"],
    availableFilters: [
      { key: "startDate", label: "Start Date", filterType: "date", allowedOperators: ["gte"], defaultValue: null },
      { key: "endDate", label: "End Date", filterType: "date", allowedOperators: ["lte"], defaultValue: null },
      { key: "provider", label: "Gateway", filterType: "select", allowedOperators: ["eq"], defaultValue: "ALL" }
    ],
    availableGroupingDimensions: ["provider_name", "status"],
    allowedSortingFields: ["amount", "provider_name"],
    defaultSorting: [{ field: "amount", direction: "DESC" }]
  },

  FAILED_PAYMENTS: {
    reportKey: "FAILED_PAYMENTS",
    aliasKeys: ["failed-payments"],
    reportName: "Failed Payment Report",
    category: REPORT_CATEGORIES.COLLECTIONS_PAYMENTS,
    description: "Audit of rejected, timed-out, or dropped payments with error reasons for follow-up.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "payment_transactions",
    defaultDateField: "initiated_at",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX", "CSV"],
    accountingRules: "Failed payments are non-accounting entries; they NEVER touch journal ledgers or revenue.",
    availableColumns: [
      { key: "transaction_no", label: "Transaction ID", dataType: "string", sortable: true, groupable: false, aggregations: [] },
      { key: "initiated_at", label: "Attempt Date", dataType: "datetime", sortable: true, groupable: false, aggregations: [] },
      { key: "member_name", label: "Member", dataType: "string", sortable: true, groupable: false, aggregations: [] },
      { key: "amount", label: "Attempted Amount (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "failure_reason", label: "Failure Reason", dataType: "string", sortable: false, groupable: true, aggregations: [] }
    ],
    defaultColumns: ["initiated_at", "transaction_no", "member_name", "amount", "failure_reason"],
    availableFilters: [
      { key: "startDate", label: "Start Date", filterType: "date", allowedOperators: ["gte"], defaultValue: null },
      { key: "endDate", label: "End Date", filterType: "date", allowedOperators: ["lte"], defaultValue: null }
    ],
    availableGroupingDimensions: ["failure_reason"],
    allowedSortingFields: ["initiated_at", "amount"],
    defaultSorting: [{ field: "initiated_at", direction: "DESC" }]
  },

  // ==========================================================================
  // Category D: Expenses
  // ==========================================================================
  EXPENSE_REGISTER: {
    reportKey: "EXPENSE_REGISTER",
    aliasKeys: ["expense-report", "operating-expenses-report"],
    reportName: "Expense Register",
    category: REPORT_CATEGORIES.EXPENSES,
    description: "Detailed register of all business operational expenses, taxes, payment modes, and approval status.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "financial_expenses",
    defaultDateField: "expense_date",
    supportsGrouping: true,
    maxGroupingLevels: 3,
    supportedExportFormats: ["PDF", "XLSX", "CSV"],
    accountingRules: "Reconciles incurred operating expenses against cash/bank outflows.",
    availableColumns: [
      { key: "expense_no", label: "Expense No", dataType: "string", sortable: true, groupable: false, aggregations: [] },
      { key: "expense_date", label: "Date", dataType: "date", sortable: true, groupable: false, aggregations: [] },
      { key: "category_name", label: "Category", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "vendor_name", label: "Vendor", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "amount", label: "Amount (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "tax_amount", label: "Tax (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "payment_mode", label: "Payment Mode", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "status", label: "Status", dataType: "string", sortable: true, groupable: true, aggregations: [] }
    ],
    defaultColumns: ["expense_date", "expense_no", "category_name", "vendor_name", "amount", "status"],
    availableFilters: [
      { key: "startDate", label: "Start Date", filterType: "date", allowedOperators: ["gte"], defaultValue: null },
      { key: "endDate", label: "End Date", filterType: "date", allowedOperators: ["lte"], defaultValue: null },
      { key: "categoryId", label: "Category", filterType: "select", allowedOperators: ["eq"], defaultValue: "ALL" },
      { key: "vendorName", label: "Vendor", filterType: "select", allowedOperators: ["eq"], defaultValue: "ALL" }
    ],
    availableGroupingDimensions: ["category_name", "vendor_name", "payment_mode", "status"],
    allowedSortingFields: ["expense_date", "amount", "expense_no"],
    defaultSorting: [{ field: "expense_date", direction: "DESC" }]
  },

  CATEGORYWISE_EXPENSE: {
    reportKey: "CATEGORYWISE_EXPENSE",
    aliasKeys: ["categorywise-expense"],
    reportName: "Category-wise Expense Report",
    category: REPORT_CATEGORIES.EXPENSES,
    description: "Summarizes expense totals by category (Rent, Utilities, Maintenance, Staff Salaries).",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "financial_expenses",
    defaultDateField: "expense_date",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX", "CSV"],
    accountingRules: "Aggregates approved expenses by expense category code.",
    availableColumns: [
      { key: "category_name", label: "Expense Category", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "expense_count", label: "Count", dataType: "number", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "total_amount", label: "Total Amount (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "percentage", label: "% of Total", dataType: "percentage", sortable: true, groupable: false, aggregations: [] }
    ],
    defaultColumns: ["category_name", "expense_count", "total_amount", "percentage"],
    availableFilters: [
      { key: "startDate", label: "Start Date", filterType: "date", allowedOperators: ["gte"], defaultValue: null },
      { key: "endDate", label: "End Date", filterType: "date", allowedOperators: ["lte"], defaultValue: null }
    ],
    availableGroupingDimensions: ["category_name"],
    allowedSortingFields: ["total_amount", "expense_count"],
    defaultSorting: [{ field: "total_amount", direction: "DESC" }]
  },

  VENDORWISE_EXPENSE: {
    reportKey: "VENDORWISE_EXPENSE",
    aliasKeys: ["vendorwise-expense", "vendor-expense-report"],
    reportName: "Vendor-wise Expense Report",
    category: REPORT_CATEGORIES.EXPENSES,
    description: "Cumulative spending and invoice audit per supplier/vendor.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "financial_expenses",
    defaultDateField: "expense_date",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX", "CSV"],
    accountingRules: "Vendor amounts reflect paid vs approved obligations.",
    availableColumns: [
      { key: "vendor_name", label: "Vendor / Supplier", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "bills_count", label: "Bills Count", dataType: "number", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "total_spent", label: "Total Spent (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] }
    ],
    defaultColumns: ["vendor_name", "bills_count", "total_spent"],
    availableFilters: [
      { key: "startDate", label: "Start Date", filterType: "date", allowedOperators: ["gte"], defaultValue: null },
      { key: "endDate", label: "End Date", filterType: "date", allowedOperators: ["lte"], defaultValue: null }
    ],
    availableGroupingDimensions: ["vendor_name"],
    allowedSortingFields: ["total_spent", "bills_count"],
    defaultSorting: [{ field: "total_spent", direction: "DESC" }]
  },

  MONTHLY_EXPENSE_TREND: {
    reportKey: "MONTHLY_EXPENSE_TREND",
    aliasKeys: ["monthly-expense-trend"],
    reportName: "Monthly Expense Trend Report",
    category: REPORT_CATEGORIES.EXPENSES,
    description: "Month-on-month expense progression across major cost centers.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "financial_expenses",
    defaultDateField: "expense_date",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX", "CSV"],
    accountingRules: "Tracks OPEX month-on-month variation.",
    availableColumns: [
      { key: "month", label: "Month", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "category_name", label: "Category", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "monthly_spend", label: "Spend (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] }
    ],
    defaultColumns: ["month", "category_name", "monthly_spend"],
    availableFilters: [
      { key: "financialYear", label: "Financial Year", filterType: "select", allowedOperators: ["eq"], defaultValue: "2026-2027" }
    ],
    availableGroupingDimensions: ["month", "category_name"],
    allowedSortingFields: ["month", "monthly_spend"],
    defaultSorting: [{ field: "month", direction: "ASC" }]
  },

  // ==========================================================================
  // Category E: Receivables
  // ==========================================================================
  OUTSTANDING_RECEIVABLES: {
    reportKey: "OUTSTANDING_RECEIVABLES",
    aliasKeys: ["outstanding-receivables", "receivables"],
    reportName: "Outstanding Receivables Report",
    category: REPORT_CATEGORIES.RECEIVABLES,
    description: "Aging and ledger audit of unpaid and partially paid customer invoices.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "billing_invoices",
    defaultDateField: "invoice_date",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX", "CSV"],
    accountingRules: "Receivable = Invoiced Total - (Allocated Receipts + Approved Credit Notes). Must reconcile with Accounts Receivable ledger.",
    availableColumns: [
      { key: "invoice_no", label: "Invoice No", dataType: "string", sortable: true, groupable: false, aggregations: [] },
      { key: "invoice_date", label: "Invoice Date", dataType: "date", sortable: true, groupable: false, aggregations: [] },
      { key: "member_name", label: "Member Name", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "total_amount", label: "Total Amount (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "paid_amount", label: "Paid Amount (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "due_amount", label: "Balance Due (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "days_overdue", label: "Days Overdue", dataType: "number", sortable: true, groupable: false, aggregations: [] }
    ],
    defaultColumns: ["invoice_no", "invoice_date", "member_name", "total_amount", "paid_amount", "due_amount", "days_overdue"],
    availableFilters: [
      { key: "asOfDate", label: "As of Date", filterType: "date", allowedOperators: ["lte"], defaultValue: "today" },
      { key: "overdueOnly", label: "Overdue Only", filterType: "boolean", allowedOperators: ["eq"], defaultValue: false }
    ],
    availableGroupingDimensions: ["member_name"],
    allowedSortingFields: ["due_amount", "days_overdue", "invoice_date"],
    defaultSorting: [{ field: "due_amount", direction: "DESC" }]
  },

  MEMBERWISE_DUES: {
    reportKey: "MEMBERWISE_DUES",
    aliasKeys: ["memberwise-dues"],
    reportName: "Member-wise Dues Report",
    category: REPORT_CATEGORIES.RECEIVABLES,
    description: "Consolidated unpaid balances per member with contact details for recovery.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "billing_invoices",
    defaultDateField: "invoice_date",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX", "CSV"],
    accountingRules: "Sums due_amount across all active unpaid invoices per member.",
    availableColumns: [
      { key: "member_name", label: "Member Name", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "phone", label: "Phone", dataType: "string", sortable: false, groupable: false, aggregations: [] },
      { key: "invoices_count", label: "Unpaid Invoices", dataType: "number", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "total_dues", label: "Total Dues (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] }
    ],
    defaultColumns: ["member_name", "phone", "invoices_count", "total_dues"],
    availableFilters: [
      { key: "minDue", label: "Minimum Due Amount", filterType: "number", allowedOperators: ["gte"], defaultValue: 1 }
    ],
    availableGroupingDimensions: ["member_name"],
    allowedSortingFields: ["total_dues", "invoices_count"],
    defaultSorting: [{ field: "total_dues", direction: "DESC" }]
  },

  RECEIVABLES_AGEING: {
    reportKey: "RECEIVABLES_AGEING",
    aliasKeys: ["receivables-ageing"],
    reportName: "Receivables Ageing Report",
    category: REPORT_CATEGORIES.RECEIVABLES,
    description: "Classifies outstanding balances into standard aging buckets: 0-30 days, 31-60 days, 61-90 days, 90+ days.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "billing_invoices",
    defaultDateField: "invoice_date",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX"],
    accountingRules: "Days overdue calculated from invoice due_date relative to current date.",
    availableColumns: [
      { key: "member_name", label: "Member", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "current_0_30", label: "0-30 Days (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "bucket_31_60", label: "31-60 Days (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "bucket_61_90", label: "61-90 Days (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "over_90", label: "90+ Days (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "total_due", label: "Total Overdue (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] }
    ],
    defaultColumns: ["member_name", "current_0_30", "bucket_31_60", "bucket_61_90", "over_90", "total_due"],
    availableFilters: [
      { key: "asOfDate", label: "As of Date", filterType: "date", allowedOperators: ["lte"], defaultValue: "today" }
    ],
    availableGroupingDimensions: ["member_name"],
    allowedSortingFields: ["total_due", "over_90"],
    defaultSorting: [{ field: "total_due", direction: "DESC" }]
  },

  PARTIAL_PAYMENT: {
    reportKey: "PARTIAL_PAYMENT",
    aliasKeys: ["partial-payment"],
    reportName: "Partial Payment Report",
    category: REPORT_CATEGORIES.RECEIVABLES,
    description: "Invoices with partial payments showing paid portion and remaining balance.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "billing_invoices",
    defaultDateField: "invoice_date",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX", "CSV"],
    accountingRules: "Filters where status === 'PARTIAL' and paid_amount > 0 and due_amount > 0.",
    availableColumns: [
      { key: "invoice_no", label: "Invoice No", dataType: "string", sortable: true, groupable: false, aggregations: [] },
      { key: "member_name", label: "Member", dataType: "string", sortable: true, groupable: false, aggregations: [] },
      { key: "total_amount", label: "Invoice Total (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "paid_amount", label: "Paid So Far (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "due_amount", label: "Remaining Balance (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] }
    ],
    defaultColumns: ["invoice_no", "member_name", "total_amount", "paid_amount", "due_amount"],
    availableFilters: [
      { key: "startDate", label: "Start Date", filterType: "date", allowedOperators: ["gte"], defaultValue: null },
      { key: "endDate", label: "End Date", filterType: "date", allowedOperators: ["lte"], defaultValue: null }
    ],
    availableGroupingDimensions: ["member_name"],
    allowedSortingFields: ["due_amount", "paid_amount"],
    defaultSorting: [{ field: "due_amount", direction: "DESC" }]
  },

  // ==========================================================================
  // Category F: Payables & Liabilities
  // ==========================================================================
  OUTSTANDING_PAYABLES: {
    reportKey: "OUTSTANDING_PAYABLES",
    aliasKeys: ["outstanding-payables", "payables"],
    reportName: "Outstanding Payables Report",
    category: REPORT_CATEGORIES.PAYABLES_LIABILITIES,
    description: "Vendor bills and facility costs that have been approved but remain unpaid.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "financial_expenses",
    defaultDateField: "expense_date",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX", "CSV"],
    accountingRules: "Approved obligations only. Excludes unapproved draft entries.",
    availableColumns: [
      { key: "expense_no", label: "Voucher No", dataType: "string", sortable: true, groupable: false, aggregations: [] },
      { key: "vendor_name", label: "Vendor", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "category_name", label: "Category", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "amount", label: "Payable Amount (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "status", label: "Status", dataType: "string", sortable: true, groupable: true, aggregations: [] }
    ],
    defaultColumns: ["expense_no", "vendor_name", "category_name", "amount", "status"],
    availableFilters: [
      { key: "asOfDate", label: "As of Date", filterType: "date", allowedOperators: ["lte"], defaultValue: "today" }
    ],
    availableGroupingDimensions: ["vendor_name", "category_name"],
    allowedSortingFields: ["amount", "vendor_name"],
    defaultSorting: [{ field: "amount", direction: "DESC" }]
  },

  VENDOR_PAYMENT_HISTORY: {
    reportKey: "VENDOR_PAYMENT_HISTORY",
    aliasKeys: ["vendor-payment-history"],
    reportName: "Vendor Payment History",
    category: REPORT_CATEGORIES.PAYABLES_LIABILITIES,
    description: "Audit trail of historical disbursements to vendors and suppliers.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "financial_expenses",
    defaultDateField: "expense_date",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX", "CSV"],
    accountingRules: "Includes only status === 'PAID' expenses.",
    availableColumns: [
      { key: "expense_date", label: "Payment Date", dataType: "date", sortable: true, groupable: false, aggregations: [] },
      { key: "vendor_name", label: "Vendor", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "reference_no", label: "Reference / Cheque No", dataType: "string", sortable: false, groupable: false, aggregations: [] },
      { key: "amount", label: "Paid Amount (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "payment_mode", label: "Payment Mode", dataType: "string", sortable: true, groupable: true, aggregations: [] }
    ],
    defaultColumns: ["expense_date", "vendor_name", "reference_no", "amount", "payment_mode"],
    availableFilters: [
      { key: "startDate", label: "Start Date", filterType: "date", allowedOperators: ["gte"], defaultValue: null },
      { key: "endDate", label: "End Date", filterType: "date", allowedOperators: ["lte"], defaultValue: null },
      { key: "vendorName", label: "Vendor", filterType: "select", allowedOperators: ["eq"], defaultValue: "ALL" }
    ],
    availableGroupingDimensions: ["vendor_name", "payment_mode"],
    allowedSortingFields: ["expense_date", "amount"],
    defaultSorting: [{ field: "expense_date", direction: "DESC" }]
  },

  LIABILITY_SUMMARY: {
    reportKey: "LIABILITY_SUMMARY",
    aliasKeys: ["liability-summary"],
    reportName: "Liability Summary Report",
    category: REPORT_CATEGORIES.PAYABLES_LIABILITIES,
    description: "Breakdown of current and long-term liabilities including security deposits and advance member balances.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "financial_accounts",
    defaultDateField: "as_of_date",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX"],
    accountingRules: "Pulls credit balances from Liabilities accounts in Chart of Accounts.",
    availableColumns: [
      { key: "account_code", label: "Code", dataType: "string", sortable: true, groupable: false, aggregations: [] },
      { key: "account_name", label: "Liability Account", dataType: "string", sortable: true, groupable: false, aggregations: [] },
      { key: "account_type", label: "Type", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "balance", label: "Outstanding Balance (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] }
    ],
    defaultColumns: ["account_code", "account_name", "account_type", "balance"],
    availableFilters: [
      { key: "asOfDate", label: "As of Date", filterType: "date", allowedOperators: ["lte"], defaultValue: "today" }
    ],
    availableGroupingDimensions: ["account_type"],
    allowedSortingFields: ["balance", "account_name"],
    defaultSorting: [{ field: "balance", direction: "DESC" }]
  },

  // ==========================================================================
  // Category G: Assets & Cash
  // ==========================================================================
  CASH_POSITION: {
    reportKey: "CASH_POSITION",
    aliasKeys: ["cash-position"],
    reportName: "Cash Position Report",
    category: REPORT_CATEGORIES.ASSETS_CASH,
    description: "Consolidated real-time cash ledger across front-desk cash boxes, petty cash, and physical drawers.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "financial_daily_closings",
    defaultDateField: "closing_date",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX", "CSV"],
    accountingRules: "Reconciles counted cash vs expected cash calculated from payments and refunds.",
    availableColumns: [
      { key: "closing_date", label: "Date", dataType: "date", sortable: true, groupable: false, aggregations: [] },
      { key: "opening_balance", label: "Opening (₹)", dataType: "currency", sortable: false, groupable: false, aggregations: [] },
      { key: "cash_collected", label: "Cash In (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "cash_expenses", label: "Cash Out (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "cash_bank_deposited", label: "Deposited to Bank (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "actual_counted", label: "Counted Cash (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "difference", label: "Variance (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] }
    ],
    defaultColumns: ["closing_date", "opening_balance", "cash_collected", "cash_expenses", "actual_counted", "difference"],
    availableFilters: [
      { key: "startDate", label: "Start Date", filterType: "date", allowedOperators: ["gte"], defaultValue: null },
      { key: "endDate", label: "End Date", filterType: "date", allowedOperators: ["lte"], defaultValue: null }
    ],
    availableGroupingDimensions: ["closing_date"],
    allowedSortingFields: ["closing_date", "difference"],
    defaultSorting: [{ field: "closing_date", direction: "DESC" }]
  },

  BANK_BALANCE: {
    reportKey: "BANK_BALANCE",
    aliasKeys: ["bank-balance"],
    reportName: "Bank Balance Report",
    category: REPORT_CATEGORIES.ASSETS_CASH,
    description: "Bank ledger statement of all institutional bank accounts registered in chart of accounts.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "financial_accounts",
    defaultDateField: "as_of_date",
    supportsGrouping: false,
    maxGroupingLevels: 1,
    supportedExportFormats: ["PDF", "XLSX"],
    accountingRules: "Pulls balances for Asset accounts under Bank and Cash groups.",
    availableColumns: [
      { key: "account_code", label: "Account Code", dataType: "string", sortable: true, groupable: false, aggregations: [] },
      { key: "account_name", label: "Bank Account Name", dataType: "string", sortable: true, groupable: false, aggregations: [] },
      { key: "currency", label: "Currency", dataType: "string", sortable: false, groupable: false, aggregations: [] },
      { key: "balance", label: "Ledger Balance (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] }
    ],
    defaultColumns: ["account_code", "account_name", "currency", "balance"],
    availableFilters: [
      { key: "asOfDate", label: "As of Date", filterType: "date", allowedOperators: ["lte"], defaultValue: "today" }
    ],
    availableGroupingDimensions: [],
    allowedSortingFields: ["balance", "account_name"],
    defaultSorting: [{ field: "balance", direction: "DESC" }]
  },

  GATEWAY_SETTLEMENT: {
    reportKey: "GATEWAY_SETTLEMENT",
    aliasKeys: ["gateway-settlement"],
    reportName: "Gateway Settlement Report",
    category: REPORT_CATEGORIES.ASSETS_CASH,
    description: "Reconciliation of payment gateway batches, transaction MDR deductions, and bank payouts.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "payment_transactions",
    defaultDateField: "completed_at",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX", "CSV"],
    accountingRules: "Settlement occurs upon payment confirmation and provider payout reconciliation.",
    availableColumns: [
      { key: "provider_name", label: "Provider", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "settlement_id", label: "Payout ID", dataType: "string", sortable: true, groupable: false, aggregations: [] },
      { key: "gross_amount", label: "Gross (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "fee_amount", label: "MDR Fee (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "net_amount", label: "Net Payout (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] }
    ],
    defaultColumns: ["provider_name", "settlement_id", "gross_amount", "fee_amount", "net_amount"],
    availableFilters: [
      { key: "startDate", label: "Start Date", filterType: "date", allowedOperators: ["gte"], defaultValue: null },
      { key: "endDate", label: "End Date", filterType: "date", allowedOperators: ["lte"], defaultValue: null }
    ],
    availableGroupingDimensions: ["provider_name"],
    allowedSortingFields: ["gross_amount", "net_amount"],
    defaultSorting: [{ field: "gross_amount", direction: "DESC" }]
  },

  FIXED_ASSET_REGISTER: {
    reportKey: "FIXED_ASSET_REGISTER",
    aliasKeys: ["fixed-asset-register"],
    reportName: "Fixed Asset Register",
    category: REPORT_CATEGORIES.ASSETS_CASH,
    description: "Inventory of gym equipment, facility build-outs, computers, and accumulated depreciation.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "financial_accounts",
    defaultDateField: "as_of_date",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX"],
    accountingRules: "Asset accounts under Fixed Assets group.",
    availableColumns: [
      { key: "account_code", label: "Asset Code", dataType: "string", sortable: true, groupable: false, aggregations: [] },
      { key: "account_name", label: "Asset Name", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "account_type", label: "Asset Type", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "book_value", label: "Book Value (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] }
    ],
    defaultColumns: ["account_code", "account_name", "account_type", "book_value"],
    availableFilters: [
      { key: "asOfDate", label: "As of Date", filterType: "date", allowedOperators: ["lte"], defaultValue: "today" }
    ],
    availableGroupingDimensions: ["account_type"],
    allowedSortingFields: ["book_value", "account_name"],
    defaultSorting: [{ field: "book_value", direction: "DESC" }]
  },

  // ==========================================================================
  // Category H: Tax & Compliance
  // ==========================================================================
  GST_SUMMARY: {
    reportKey: "GST_SUMMARY",
    aliasKeys: ["gst-summary"],
    reportName: "GST Summary Report",
    category: REPORT_CATEGORIES.TAX_COMPLIANCE,
    description: "Consolidated GST return audit: Output GST collected on sales vs Input Tax Credit (ITC) paid on expenses.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "billing_invoices_and_expenses",
    defaultDateField: "invoice_date",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX", "CSV"],
    accountingRules: "Output GST = SUM(invoices.tax_amount); Input GST = SUM(expenses.tax_amount). Net Tax = Output - Input.",
    availableColumns: [
      { key: "tax_head", label: "Tax Stream", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "taxable_value", label: "Taxable Value (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "cgst", label: "CGST (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "sgst", label: "SGST (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "total_tax", label: "Total Tax (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] }
    ],
    defaultColumns: ["tax_head", "taxable_value", "cgst", "sgst", "total_tax"],
    availableFilters: [
      { key: "startDate", label: "Start Date", filterType: "date", allowedOperators: ["gte"], defaultValue: null },
      { key: "endDate", label: "End Date", filterType: "date", allowedOperators: ["lte"], defaultValue: null }
    ],
    availableGroupingDimensions: ["tax_head"],
    allowedSortingFields: ["taxable_value", "total_tax"],
    defaultSorting: [{ field: "total_tax", direction: "DESC" }]
  },

  INPUT_TAX_CREDIT: {
    reportKey: "INPUT_TAX_CREDIT",
    aliasKeys: ["input-tax-credit", "itc-report"],
    reportName: "Input Tax Credit Report",
    category: REPORT_CATEGORIES.TAX_COMPLIANCE,
    description: "Eligible input GST credits paid on gym equipment, facility maintenance, and business expenses.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "financial_expenses",
    defaultDateField: "expense_date",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX", "CSV"],
    accountingRules: "Includes only valid GST invoices from vendors.",
    availableColumns: [
      { key: "expense_no", label: "Voucher No", dataType: "string", sortable: true, groupable: false, aggregations: [] },
      { key: "vendor_name", label: "Vendor Name", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "taxable_amount", label: "Taxable Amount (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "itc_amount", label: "Eligible ITC (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] }
    ],
    defaultColumns: ["expense_no", "vendor_name", "taxable_amount", "itc_amount"],
    availableFilters: [
      { key: "startDate", label: "Start Date", filterType: "date", allowedOperators: ["gte"], defaultValue: null },
      { key: "endDate", label: "End Date", filterType: "date", allowedOperators: ["lte"], defaultValue: null }
    ],
    availableGroupingDimensions: ["vendor_name"],
    allowedSortingFields: ["itc_amount", "taxable_amount"],
    defaultSorting: [{ field: "itc_amount", direction: "DESC" }]
  },

  TAX_TRANSACTION_REGISTER: {
    reportKey: "TAX_TRANSACTION_REGISTER",
    aliasKeys: ["tax-transaction-register"],
    reportName: "Tax Transaction Register",
    category: REPORT_CATEGORIES.TAX_COMPLIANCE,
    description: "Granular line-by-line audit of every taxable billing invoice and vendor expense.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "billing_invoices",
    defaultDateField: "invoice_date",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX", "CSV"],
    accountingRules: "Direct invoice transaction rows with tax breakdown.",
    availableColumns: [
      { key: "invoice_date", label: "Date", dataType: "date", sortable: true, groupable: false, aggregations: [] },
      { key: "invoice_no", label: "Invoice No", dataType: "string", sortable: true, groupable: false, aggregations: [] },
      { key: "party_name", label: "Customer / Vendor", dataType: "string", sortable: true, groupable: false, aggregations: [] },
      { key: "subtotal", label: "Subtotal (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "tax_amount", label: "Tax Amount (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "total_amount", label: "Total (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] }
    ],
    defaultColumns: ["invoice_date", "invoice_no", "party_name", "subtotal", "tax_amount", "total_amount"],
    availableFilters: [
      { key: "startDate", label: "Start Date", filterType: "date", allowedOperators: ["gte"], defaultValue: null },
      { key: "endDate", label: "End Date", filterType: "date", allowedOperators: ["lte"], defaultValue: null }
    ],
    availableGroupingDimensions: [],
    allowedSortingFields: ["invoice_date", "total_amount", "tax_amount"],
    defaultSorting: [{ field: "invoice_date", direction: "DESC" }]
  },

  // ==========================================================================
  // Category I: Audit & Transactions
  // ==========================================================================
  JOURNAL_AUDIT: {
    reportKey: "JOURNAL_AUDIT",
    aliasKeys: ["journal-audit", "journal-audit-report"],
    reportName: "Journal Audit Report",
    category: REPORT_CATEGORIES.AUDIT_TRANSACTIONS,
    description: "Security and compliance audit trail of all manual and automated journal entries with creator and timestamp.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "financial_journal_entries",
    defaultDateField: "transaction_date",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX", "CSV"],
    accountingRules: "Every entry displays debit vs credit balance reconciliation, creator ID, and reversal references.",
    availableColumns: [
      { key: "entry_no", label: "Entry No", dataType: "string", sortable: true, groupable: false, aggregations: [] },
      { key: "transaction_date", label: "Date", dataType: "date", sortable: true, groupable: false, aggregations: [] },
      { key: "entry_type", label: "Type", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "description", label: "Narration", dataType: "string", sortable: false, groupable: false, aggregations: [] },
      { key: "total_debit", label: "Total Debit (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "total_credit", label: "Total Credit (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "status", label: "Status", dataType: "string", sortable: true, groupable: true, aggregations: [] }
    ],
    defaultColumns: ["entry_no", "transaction_date", "entry_type", "total_debit", "total_credit", "status"],
    availableFilters: [
      { key: "startDate", label: "Start Date", filterType: "date", allowedOperators: ["gte"], defaultValue: null },
      { key: "endDate", label: "End Date", filterType: "date", allowedOperators: ["lte"], defaultValue: null },
      { key: "status", label: "Status", filterType: "select", allowedOperators: ["eq"], defaultValue: "ALL" }
    ],
    availableGroupingDimensions: ["entry_type", "status"],
    allowedSortingFields: ["transaction_date", "entry_no", "total_debit"],
    defaultSorting: [{ field: "transaction_date", direction: "DESC" }]
  },

  PAYMENT_AUDIT: {
    reportKey: "PAYMENT_AUDIT",
    aliasKeys: ["payment-audit"],
    reportName: "Payment Audit Report",
    category: REPORT_CATEGORIES.AUDIT_TRANSACTIONS,
    description: "Detailed trace linking payments to invoice allocations, refunds, and cashier ID.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "payment_receipts",
    defaultDateField: "paid_at",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX", "CSV"],
    accountingRules: "Links payment_receipts -> payment_allocations -> billing_invoices.",
    availableColumns: [
      { key: "receipt_no", label: "Receipt No", dataType: "string", sortable: true, groupable: false, aggregations: [] },
      { key: "paid_at", label: "Timestamp", dataType: "datetime", sortable: true, groupable: false, aggregations: [] },
      { key: "member_name", label: "Member", dataType: "string", sortable: true, groupable: false, aggregations: [] },
      { key: "amount", label: "Amount (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "payment_mode", label: "Mode", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "status", label: "Status", dataType: "string", sortable: true, groupable: true, aggregations: [] }
    ],
    defaultColumns: ["receipt_no", "paid_at", "member_name", "amount", "payment_mode", "status"],
    availableFilters: [
      { key: "startDate", label: "Start Date", filterType: "date", allowedOperators: ["gte"], defaultValue: null },
      { key: "endDate", label: "End Date", filterType: "date", allowedOperators: ["lte"], defaultValue: null }
    ],
    availableGroupingDimensions: ["payment_mode", "status"],
    allowedSortingFields: ["paid_at", "amount"],
    defaultSorting: [{ field: "paid_at", direction: "DESC" }]
  },

  REFUND_REPORT: {
    reportKey: "REFUND_REPORT",
    aliasKeys: ["refund-report"],
    reportName: "Refund Report",
    category: REPORT_CATEGORIES.AUDIT_TRANSACTIONS,
    description: "Audit of all customer refunds, reasons, initiated staff, and refund approval timestamps.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "payment_refunds",
    defaultDateField: "refunded_at",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX", "CSV"],
    accountingRules: "Refunds reduce cash/bank balance and contra-revenue; tracked as debit to refunds expense or contra-revenue.",
    availableColumns: [
      { key: "refund_no", label: "Refund No", dataType: "string", sortable: true, groupable: false, aggregations: [] },
      { key: "refunded_at", label: "Refund Date", dataType: "date", sortable: true, groupable: false, aggregations: [] },
      { key: "amount", label: "Refund Amount (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "reason", label: "Reason", dataType: "string", sortable: false, groupable: false, aggregations: [] },
      { key: "status", label: "Status", dataType: "string", sortable: true, groupable: true, aggregations: [] }
    ],
    defaultColumns: ["refund_no", "refunded_at", "amount", "reason", "status"],
    availableFilters: [
      { key: "startDate", label: "Start Date", filterType: "date", allowedOperators: ["gte"], defaultValue: null },
      { key: "endDate", label: "End Date", filterType: "date", allowedOperators: ["lte"], defaultValue: null }
    ],
    availableGroupingDimensions: ["status"],
    allowedSortingFields: ["refunded_at", "amount"],
    defaultSorting: [{ field: "refunded_at", direction: "DESC" }]
  },

  FINANCIAL_ACTIVITY: {
    reportKey: "FINANCIAL_ACTIVITY",
    aliasKeys: ["financial-activity"],
    reportName: "Financial Activity Report",
    category: REPORT_CATEGORIES.AUDIT_TRANSACTIONS,
    description: "High-level summary of all invoices generated, payments collected, expenses posted, and refunds processed.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "financial_journal_entries",
    defaultDateField: "transaction_date",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX"],
    accountingRules: "Cross-module summary reconciles total debits and credits posted to all ledgers.",
    availableColumns: [
      { key: "transaction_date", label: "Date", dataType: "date", sortable: true, groupable: false, aggregations: [] },
      { key: "entry_type", label: "Activity Type", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "total_debit", label: "Debit Volume (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "total_credit", label: "Credit Volume (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] }
    ],
    defaultColumns: ["transaction_date", "entry_type", "total_debit", "total_credit"],
    availableFilters: [
      { key: "startDate", label: "Start Date", filterType: "date", allowedOperators: ["gte"], defaultValue: null },
      { key: "endDate", label: "End Date", filterType: "date", allowedOperators: ["lte"], defaultValue: null }
    ],
    availableGroupingDimensions: ["entry_type"],
    allowedSortingFields: ["transaction_date", "total_debit"],
    defaultSorting: [{ field: "transaction_date", direction: "DESC" }]
  },

  // ==========================================================================
  // Category J: Custom Analysis
  // ==========================================================================
  REVENUE_VS_EXPENSES: {
    reportKey: "REVENUE_VS_EXPENSES",
    aliasKeys: ["revenue-vs-expenses"],
    reportName: "Revenue vs Expenses Analysis",
    category: REPORT_CATEGORIES.CUSTOM_ANALYSIS,
    description: "Comparative operational analysis contrasting earned revenue against incurred operating expenses and net margin.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "financial_journal_entries",
    defaultDateField: "transaction_date",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX"],
    accountingRules: "Accrual comparison of Income accounts vs Expense accounts.",
    availableColumns: [
      { key: "month", label: "Month", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "revenue", label: "Revenue (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "expenses", label: "Expenses (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "net_margin", label: "Net Margin (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "margin_pct", label: "Margin %", dataType: "percentage", sortable: true, groupable: false, aggregations: [] }
    ],
    defaultColumns: ["month", "revenue", "expenses", "net_margin", "margin_pct"],
    availableFilters: [
      { key: "financialYear", label: "Financial Year", filterType: "select", allowedOperators: ["eq"], defaultValue: "2026-2027" }
    ],
    availableGroupingDimensions: ["month"],
    allowedSortingFields: ["month", "revenue", "net_margin"],
    defaultSorting: [{ field: "month", direction: "ASC" }]
  },

  MEMBERSHIP_PLAN_PERFORMANCE: {
    reportKey: "MEMBERSHIP_PLAN_PERFORMANCE",
    aliasKeys: ["membership-plan-performance"],
    reportName: "Membership Plan Performance",
    category: REPORT_CATEGORIES.CUSTOM_ANALYSIS,
    description: "Evaluates membership plans by conversion rate, churn, renewals, and revenue yield.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "member_memberships",
    defaultDateField: "purchase_date",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX", "CSV"],
    accountingRules: "Combines member_memberships and membership_renewals for plan yield analysis.",
    availableColumns: [
      { key: "plan_name", label: "Plan", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "active_members", label: "Active Members", dataType: "number", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "renewals_count", label: "Renewals", dataType: "number", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "total_revenue", label: "Total Yield (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] }
    ],
    defaultColumns: ["plan_name", "active_members", "renewals_count", "total_revenue"],
    availableFilters: [
      { key: "startDate", label: "Start Date", filterType: "date", allowedOperators: ["gte"], defaultValue: null },
      { key: "endDate", label: "End Date", filterType: "date", allowedOperators: ["lte"], defaultValue: null }
    ],
    availableGroupingDimensions: ["plan_name"],
    allowedSortingFields: ["total_revenue", "active_members"],
    defaultSorting: [{ field: "total_revenue", direction: "DESC" }]
  },

  STAFFWISE_COLLECTIONS: {
    reportKey: "STAFFWISE_COLLECTIONS",
    aliasKeys: ["staffwise-collections"],
    reportName: "Staff-wise Collections Report",
    category: REPORT_CATEGORIES.CUSTOM_ANALYSIS,
    description: "Collections attributed to front-desk and sales staff by receipt creation user ID.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "payment_receipts",
    defaultDateField: "paid_at",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX", "CSV"],
    accountingRules: "Staff collections based on payment_receipts.received_by.",
    availableColumns: [
      { key: "staff_name", label: "Staff Member", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "receipts_count", label: "Receipts Count", dataType: "number", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "total_collected", label: "Total Collected (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] }
    ],
    defaultColumns: ["staff_name", "receipts_count", "total_collected"],
    availableFilters: [
      { key: "startDate", label: "Start Date", filterType: "date", allowedOperators: ["gte"], defaultValue: null },
      { key: "endDate", label: "End Date", filterType: "date", allowedOperators: ["lte"], defaultValue: null }
    ],
    availableGroupingDimensions: ["staff_name"],
    allowedSortingFields: ["total_collected", "receipts_count"],
    defaultSorting: [{ field: "total_collected", direction: "DESC" }]
  },

  FINANCIAL_PERIOD_COMPARISON: {
    reportKey: "FINANCIAL_PERIOD_COMPARISON",
    aliasKeys: ["financial-period-comparison"],
    reportName: "Financial Period Comparison",
    category: REPORT_CATEGORIES.CUSTOM_ANALYSIS,
    description: "Compares current reporting period vs previous period or same period last year with variance amounts and % changes.",
    authorizedRoles: ["ADMIN", "OWNER", "ACCOUNTANT"],
    sourceDataset: "financial_journal_entries",
    defaultDateField: "transaction_date",
    supportsGrouping: true,
    maxGroupingLevels: 2,
    supportedExportFormats: ["PDF", "XLSX"],
    accountingRules: "Calculates variance = (Current Period - Prior Period) and variance_percentage.",
    availableColumns: [
      { key: "metric_name", label: "Financial Metric", dataType: "string", sortable: true, groupable: true, aggregations: [] },
      { key: "current_period", label: "Current Period (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "previous_period", label: "Previous Period (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: ["SUM"] },
      { key: "variance_amount", label: "Variance (₹)", dataType: "currency", sortable: true, groupable: false, aggregations: [] },
      { key: "variance_pct", label: "Growth %", dataType: "percentage", sortable: true, groupable: false, aggregations: [] }
    ],
    defaultColumns: ["metric_name", "current_period", "previous_period", "variance_amount", "variance_pct"],
    availableFilters: [
      { key: "currentStart", label: "Current Period Start", filterType: "date", allowedOperators: ["gte"], defaultValue: null },
      { key: "currentEnd", label: "Current Period End", filterType: "date", allowedOperators: ["lte"], defaultValue: null }
    ],
    availableGroupingDimensions: ["metric_name"],
    allowedSortingFields: ["variance_amount", "metric_name"],
    defaultSorting: [{ field: "variance_amount", direction: "DESC" }]
  }
};

/**
 * Helper to resolve a report definition by key or alias
 */
export function getReportDefinition(keyOrAlias) {
  if (!keyOrAlias) return null;
  const normalized = String(keyOrAlias).toUpperCase().replace(/-/g, "_");
  if (FINANCIAL_REPORT_DEFINITIONS[normalized]) {
    return FINANCIAL_REPORT_DEFINITIONS[normalized];
  }

  // Check alias keys
  for (const def of Object.values(FINANCIAL_REPORT_DEFINITIONS)) {
    if (def.aliasKeys && def.aliasKeys.includes(String(keyOrAlias).toLowerCase())) {
      return def;
    }
  }

  return null;
}

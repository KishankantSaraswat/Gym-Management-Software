import { catchAsyncErrors } from "../middlewares/catchAsyncErrors.js";
import ErrorHandler from "../middlewares/errorMiddlewares.js";
import accountingReportService from "../services/accountingReportService.js";
import branchContextService from "../services/branchContextService.js";

/**
 * Extract Gym ID reliably across JWT types (ClientCompanyUser, regular User, authContext)
 */
const resolveGymId = (req) => {
  return (
    req.body?.gymId ||
    req.query?.gymId ||
    req.params?.gymId ||
    req.user?.companyId ||
    req.authContext?.gym?.id ||
    req.user?.gymId ||
    2
  );
};

// ============================================================================
// 1. OVERVIEW DASHBOARD & OMNI SEARCH (Image 1)
// ============================================================================

export const getAccountingOverview = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { financialYear, startDate, endDate, timeframe } = { ...req.query, ...req.body };

  const data = await accountingReportService.getOverviewData({
    gymId,
    financialYear,
    startDate,
    endDate,
    timeframe
  });

  res.status(200).json({
    success: true,
    data
  });
});

export const searchAccounting = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const query = req.query.q || req.query.search || req.query.query || '';

  const results = await accountingReportService.globalSearch({ gymId, query });

  res.status(200).json({
    success: true,
    data: results
  });
});

// ============================================================================
// 2. CHART OF ACCOUNTS & GROUPS (Image 2 & 3)
// ============================================================================

export const getChartOfAccounts = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { search, group, type, status, page = 1, limit = 12, sortBy, sortOrder } = req.query;

  const data = await accountingReportService.getChartOfAccounts({
    gymId,
    search,
    group,
    type,
    status,
    page,
    limit,
    sortBy,
    sortOrder
  });

  res.status(200).json({
    success: true,
    data
  });
});

export const getAccountGroups = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const groupsTree = await accountingReportService.getAccountGroupsHierarchy({ gymId });

  res.status(200).json({
    success: true,
    data: groupsTree
  });
});

export const createAccountGroup = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { name, category, parentGroupId, description } = req.body;

  const group = await accountingReportService.createAccountGroup({
    gymId,
    name,
    category,
    parentGroupId,
    description
  });

  res.status(201).json({
    success: true,
    message: "Account group created successfully.",
    data: group
  });
});

export const getAccountMetadata = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const meta = await accountingReportService.getAccountMetadata({ gymId });

  res.status(200).json({
    success: true,
    data: meta
  });
});

export const createAccount = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const {
    accountCode,
    accountName,
    accountGroup,
    accountType,
    parentAccountId,
    openingBalance,
    normalBalance,
    description,
    isActive,
    isSystemAccount
  } = req.body;

  const account = await accountingReportService.createAccount({
    gymId,
    accountCode,
    accountName,
    accountGroup,
    accountType,
    parentAccountId,
    openingBalance,
    normalBalance,
    description,
    isActive,
    isSystemAccount,
    userId: req.user?.id
  });

  res.status(201).json({
    success: true,
    message: "Account created successfully.",
    data: account
  });
});

export const updateAccount = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { id } = req.params;

  const updated = await accountingReportService.updateAccount({
    gymId,
    accountId: id,
    data: req.body
  });

  res.status(200).json({
    success: true,
    message: "Account updated successfully.",
    data: updated
  });
});

export const deleteAccount = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { id } = req.params;

  const result = await accountingReportService.deleteAccount({
    gymId,
    accountId: id
  });

  res.status(200).json({
    success: true,
    ...result
  });
});

export const toggleAccountStatus = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { id } = req.params;
  const { isActive } = req.body;

  const account = await accountingReportService.toggleAccountStatus({
    gymId,
    accountId: id,
    isActive
  });

  res.status(200).json({
    success: true,
    message: `Account marked as ${account.isActive ? 'Active' : 'Inactive'}.`,
    data: account
  });
});

export const importAccounts = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { accounts } = req.body;

  const result = await accountingReportService.importAccounts({
    gymId,
    accountsList: accounts,
    userId: req.user?.id
  });

  res.status(200).json({
    success: true,
    message: `Successfully processed ${result.created} new and ${result.updated} updated accounts.`,
    data: result
  });
});

export const exportChartOfAccounts = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const accounts = await accountingReportService.exportChartOfAccounts({ gymId });

  res.status(200).json({
    success: true,
    data: accounts
  });
});

// ============================================================================
// 3. JOURNAL ENTRIES (Images 1 & 2)
// ============================================================================

export const getJournalEntriesMetadata = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const data = await accountingReportService.getJournalEntriesMetadata({ gymId });

  res.status(200).json({
    success: true,
    data
  });
});

export const getJournalEntries = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const branchWhere = await branchContextService.buildBranchWhere(req, {
    column: "branchId",
    explicitBranchId: req.query.branchId
  });
  const branchId = branchWhere.branchId || null;
  const {
    startDate,
    endDate,
    status,
    entryType,
    accountId,
    search,
    page = 1,
    limit = 10,
    sortBy,
    sortOrder
  } = req.query;

  const data = await accountingReportService.getJournalEntriesListing({
    gymId,
    branchId,
    startDate,
    endDate,
    status,
    entryType,
    accountId,
    search,
    page,
    limit,
    sortBy,
    sortOrder
  });

  res.status(200).json({
    success: true,
    data
  });
});

export const getJournalEntryDetails = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { id } = req.params;

  const data = await accountingReportService.getJournalEntryDetails({ gymId, id });

  res.status(200).json({
    success: true,
    data
  });
});

export const createJournalEntry = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const branchId = await branchContextService.resolveWriteBranchId(req, req.body?.branchId);
  const {
    entryNo,
    entryDate,
    entryType,
    referenceNo,
    status,
    particulars,
    description,
    lines
  } = req.body;

  const result = await accountingReportService.createCompleteJournalEntry({
    gymId,
    branchId,
    entryNo,
    entryDate,
    entryType: entryType || 'Expense',
    referenceNo,
    status: status || 'Posted',
    particulars: particulars || description,
    lines,
    userId: req.user?.id
  });

  res.status(201).json({
    success: true,
    message: result.status === 'Draft' ? "Journal entry saved as draft." : "Journal entry posted successfully.",
    data: result
  });
});

export const reverseJournalEntry = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { id } = req.params;
  const { reason } = req.body;

  const result = await accountingReportService.reverseJournalEntry({
    gymId,
    entryId: id,
    reason,
    userId: req.user?.id
  });

  res.status(200).json({
    success: true,
    ...result
  });
});

export const postDraftJournalEntry = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { id } = req.params;

  const result = await accountingReportService.postDraftJournalEntry({
    gymId,
    id,
    userId: req.user?.id
  });

  res.status(200).json({
    success: true,
    ...result
  });
});

export const deleteDraftJournalEntry = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { id } = req.params;

  const result = await accountingReportService.deleteDraftJournalEntry({
    gymId,
    id
  });

  res.status(200).json({
    success: true,
    ...result
  });
});

export const voidJournalEntry = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { id } = req.params;
  const { reason } = req.body;

  const result = await accountingReportService.reverseJournalEntry({
    gymId,
    entryId: id,
    reason,
    userId: req.user?.id
  });

  res.status(200).json({
    success: true,
    ...result
  });
});

// ============================================================================
// 4. GENERAL LEDGERS (Tab 4 - Image 2)
// ============================================================================

export const getAccountLedger = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const accountId = req.params.accountId || req.query.accountId || req.query.accountCode || '1000';
  const { startDate, endDate, entryType, source, search, page = 1, limit = 10 } = req.query;

  const ledger = await accountingReportService.getAccountLedger({
    gymId,
    accountIdOrCode: accountId,
    startDate,
    endDate,
    entryType,
    source,
    search,
    page,
    limit
  });

  res.status(200).json({
    success: true,
    data: ledger
  });
});

export const getLedgerAccounts = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const data = await accountingReportService.getChartOfAccounts({ gymId, limit: 1000 });

  res.status(200).json({
    success: true,
    data: data.accounts
  });
});

// ============================================================================
// 5. TRIAL BALANCE (Tab 5 - Image 1)
// ============================================================================

export const getTrialBalanceStatement = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { asOfDate, group, type, account, search, page = 1, limit = 12, sortBy, sortOrder } = req.query;

  const statement = await accountingReportService.getTrialBalanceStatement({
    gymId,
    asOfDate,
    group,
    type,
    account,
    search,
    page,
    limit,
    sortBy,
    sortOrder
  });

  res.status(200).json({
    success: true,
    data: statement
  });
});

// ============================================================================
// 6. PROFIT & LOSS STATEMENT (Tab 6 - Image 3)
// ============================================================================

export const getProfitAndLoss = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { financialYear, startDate, endDate, frequency } = req.query;

  const pnl = await accountingReportService.getProfitAndLossStatement({
    gymId,
    financialYear,
    startDate,
    endDate,
    frequency
  });

  res.status(200).json({
    success: true,
    data: pnl
  });
});

// ============================================================================
// 7. BALANCE SHEET (Tab 7 - Image 4)
// ============================================================================

export const getBalanceSheet = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { asOfDate } = req.query;

  const balanceSheet = await accountingReportService.getBalanceSheetStatement({
    gymId,
    asOfDate
  });

  res.status(200).json({
    success: true,
    data: balanceSheet
  });
});

// ============================================================================
// 8. FINANCIAL REPORTS HUB & AUTOMATED REPORTING (Tab 8 - Image 1)
// ============================================================================

export const getFinancialReportsHub = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const {
    startDate,
    endDate,
    category,
    format,
    search,
    page = 1,
    limit = 10
  } = req.query;

  const data = await accountingReportService.getReportsHubData({
    gymId,
    startDate,
    endDate,
    category,
    format,
    search,
    page,
    limit
  });

  res.status(200).json({
    success: true,
    data
  });
});

export const viewReport = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { reportId } = req.params;
  const { startDate, endDate, frequency, financialYear, accountCode } = req.query;

  const reportData = await accountingReportService.viewReportData({
    gymId,
    reportId,
    startDate,
    endDate,
    frequency,
    financialYear,
    accountCode
  });

  res.status(200).json({
    success: true,
    reportId,
    data: reportData
  });
});

export const downloadReport = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { reportId } = req.params;
  const { format = 'pdf', startDate, endDate } = req.query;

  const downloadInfo = await accountingReportService.downloadReport({
    gymId,
    reportId,
    format,
    startDate,
    endDate,
    userId: req.user?.id
  });

  res.status(200).json({
    success: true,
    message: "Report generated successfully.",
    data: downloadInfo
  });
});

export const getCustomReportMetadata = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const meta = await accountingReportService.getCustomReportMetadata({ gymId });

  res.status(200).json({
    success: true,
    data: meta
  });
});

export const generateCustomReport = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const {
    reportName,
    reportCategory,
    baseReport,
    reportType,
    startDate,
    endDate,
    frequency,
    columns,
    filters,
    grouping,
    sorting,
    summarization,
    options,
    format,
    previewOnly
  } = req.body;

  const result = await accountingReportService.generateCustomReport({
    gymId,
    reportName,
    reportCategory,
    baseReport: baseReport || reportType,
    reportType: reportType || baseReport,
    startDate,
    endDate,
    frequency,
    columns,
    filters,
    grouping,
    sorting,
    summarization,
    options,
    format,
    previewOnly,
    userId: req.user?.id
  });

  res.status(201).json({
    success: true,
    message: previewOnly ? "Custom report preview generated." : "Custom report generated successfully.",
    data: result
  });
});

export const getReportSchedules = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { status, page = 1, limit = 20 } = req.query;

  const data = await accountingReportService.getReportSchedules({
    gymId,
    status,
    page,
    limit
  });

  res.status(200).json({
    success: true,
    data
  });
});

export const createReportSchedule = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const {
    reportId,
    reportName,
    category,
    frequency,
    scheduleTime,
    dayOfWeek,
    dayOfMonth,
    format,
    recipients,
    includeCharts
  } = req.body;

  const schedule = await accountingReportService.createReportSchedule({
    gymId,
    reportId,
    reportName,
    category,
    frequency,
    scheduleTime,
    dayOfWeek,
    dayOfMonth,
    format,
    recipients,
    includeCharts,
    userId: req.user?.id
  });

  res.status(201).json({
    success: true,
    message: "Automated report schedule created successfully.",
    data: schedule
  });
});

export const updateReportSchedule = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { scheduleId } = req.params;

  const updated = await accountingReportService.updateReportSchedule({
    gymId,
    scheduleId,
    data: req.body
  });

  res.status(200).json({
    success: true,
    message: "Report schedule updated successfully.",
    data: updated
  });
});

export const toggleReportSchedule = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { scheduleId } = req.params;
  const { status } = req.body;

  const updated = await accountingReportService.toggleReportSchedule({
    gymId,
    scheduleId,
    status
  });

  res.status(200).json({
    success: true,
    message: `Report schedule status changed to ${updated.status}.`,
    data: updated
  });
});

export const deleteReportSchedule = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { scheduleId } = req.params;

  const result = await accountingReportService.deleteReportSchedule({
    gymId,
    scheduleId
  });

  res.status(200).json(result);
});

export const runReportScheduleNow = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { scheduleId } = req.params;

  const result = await accountingReportService.runReportScheduleNow({
    gymId,
    scheduleId,
    userId: req.user?.id
  });

  res.status(200).json({
    success: true,
    data: result
  });
});

export const getRecentGeneratedReports = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { page = 1, limit = 10 } = req.query;

  const data = await accountingReportService.getRecentGeneratedReports({
    gymId,
    page,
    limit
  });

  res.status(200).json({
    success: true,
    data
  });
});

export const exportFinancialReport = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { reportType, format = 'json', startDate, endDate, financialYear } = req.query;

  let reportData;
  if (reportType === 'profit_loss' || reportType === 'profit-and-loss') {
    reportData = await accountingReportService.getProfitAndLossStatement({ gymId, startDate, endDate, financialYear });
  } else if (reportType === 'balance_sheet' || reportType === 'balance-sheet') {
    reportData = await accountingReportService.getBalanceSheetStatement({ gymId, asOfDate: endDate });
  } else if (reportType === 'trial_balance' || reportType === 'trial-balance') {
    reportData = await accountingReportService.getTrialBalanceStatement({ gymId, asOfDate: endDate });
  } else {
    reportData = await accountingReportService.getChartOfAccounts({ gymId, limit: 10000 });
  }

  res.status(200).json({
    success: true,
    reportType: reportType || 'chart_of_accounts',
    format,
    generatedAt: new Date().toISOString(),
    data: reportData
  });
});

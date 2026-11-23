import express from "express";
import { isAuthenticated, isClientUser, isSubscriptionActive } from "../middlewares/authMiddleware.js";
import {
  // 1. Dashboard & Overview (Image 1)
  getCompleteFinancialDashboard,
  getGymFinancialOverview,
  getGymWiseCollectionReport,

  // 2. Invoices & Receipts Management (Images 2 & 3)
  getInvoicePageData,
  getInvoiceCreateMeta,
  getInvoiceDetails,
  createBillingInvoice,
  listBillingInvoices,
  recordInvoicePayment,
  createCreditNote,
  exportInvoices,

  // 3. Collections & Record Collection (New Images 4 & 5)
  getCollectionsPageData,
  listCollections,
  getRecordCollectionMeta,
  recordCollection,
  exportCollections,

  // 4. Standalone Cash Collection & Receipts
  recordCashCollection,
  listPaymentReceipts,

  // 5. Refunds & Ledger
  processPaymentRefund,
  getTrialBalance
} from "../controllers/financialManagementController.js";
import {
  getAccountingOverview,
  searchAccounting,
  getChartOfAccounts,
  getAccountGroups,
  createAccountGroup,
  getAccountMetadata,
  createAccount,
  updateAccount,
  deleteAccount,
  toggleAccountStatus,
  importAccounts,
  exportChartOfAccounts,
  getJournalEntriesMetadata,
  getJournalEntries,
  getJournalEntryDetails,
  createJournalEntry,
  reverseJournalEntry,
  postDraftJournalEntry,
  deleteDraftJournalEntry,
  voidJournalEntry,
  getAccountLedger,
  getLedgerAccounts,
  getTrialBalanceStatement,
  getProfitAndLoss,
  getBalanceSheet,
  getFinancialReportsHub,
  viewReport,
  downloadReport,
  getCustomReportMetadata,
  generateCustomReport,
  getReportSchedules,
  createReportSchedule,
  updateReportSchedule,
  toggleReportSchedule,
  deleteReportSchedule,
  runReportScheduleNow,
  getRecentGeneratedReports,
  exportFinancialReport
} from "../controllers/accountingReportController.js";
import {
  listTaxes,
  getActiveTaxes,
  getTaxById,
  createTax,
  updateTax,
  toggleTaxStatus,
  setDefaultTax,
  deleteTax
} from "../controllers/taxMasterController.js";

const router = express.Router();

router.use(isAuthenticated, isSubscriptionActive);

// ============================================================================
// 1. FINANCIAL OVERVIEW DASHBOARD
// ============================================================================
router.get("/dashboard", isAuthenticated, isClientUser, getCompleteFinancialDashboard);
router.post("/dashboard", isAuthenticated, isClientUser, getCompleteFinancialDashboard);
router.get("/overview/:gymId", isAuthenticated, isClientUser, getGymFinancialOverview);
router.get("/overview", isAuthenticated, isClientUser, getGymFinancialOverview);
router.get("/reports/gym-wise", isAuthenticated, getGymWiseCollectionReport);

// ============================================================================
// 2. INVOICES & RECEIPTS PAGE & MODAL
// ============================================================================
router.get("/invoices/page-data", isAuthenticated, isClientUser, getInvoicePageData);
router.get("/invoices/stats", isAuthenticated, isClientUser, getInvoicePageData);
router.get("/invoices/create-meta", isAuthenticated, isClientUser, getInvoiceCreateMeta);
router.get("/invoices/export", isAuthenticated, isClientUser, exportInvoices);
router.get("/invoices", isAuthenticated, isClientUser, listBillingInvoices);
router.get("/invoices/:id", isAuthenticated, isClientUser, getInvoiceDetails);
router.post("/invoices", isAuthenticated, isClientUser, createBillingInvoice);
router.post("/invoices/:id/payment", isAuthenticated, isClientUser, recordInvoicePayment);
router.post("/credit-notes", isAuthenticated, isClientUser, createCreditNote);

// ============================================================================
// 3. COLLECTIONS MANAGEMENT & RECORD COLLECTION (Images 4 & 5)
// ============================================================================
// Collections page top cards, tabs, trend & summary
router.get("/collections/page-data", isAuthenticated, isClientUser, getCollectionsPageData);
router.get("/collections/stats", isAuthenticated, isClientUser, getCollectionsPageData);

// "Record Collection" modal metadata (due members, unpaid invoices, staff, accounts)
router.get("/collections/record-meta", isAuthenticated, isClientUser, getRecordCollectionMeta);

// Download Collection reports (PDF / Excel)
router.get("/collections/export", isAuthenticated, isClientUser, exportCollections);

// List collection transactions (paginated & filtered with tabs)
router.get("/collections", isAuthenticated, isClientUser, listCollections);

// Record Collection modal submission
router.post("/collections", isAuthenticated, isClientUser, recordCollection);
router.post("/record-collection", isAuthenticated, isClientUser, recordCollection);

// Legacy cash collection & receipts
router.post("/cash-collection", isAuthenticated, isClientUser, recordCashCollection);
router.get("/receipts", isAuthenticated, isClientUser, listPaymentReceipts);

// ============================================================================
// 4. REFUNDS & TRIAL BALANCE
// ============================================================================
router.post("/refunds", isAuthenticated, isClientUser, processPaymentRefund);
router.get("/trial-balance", isAuthenticated, isClientUser, getTrialBalance);

// ============================================================================
// 5. ACCOUNTING & REPORTS SUITE (Images 1, 2 & 3)
// ============================================================================
// Overview Dashboard & Omni-search (Image 1)
router.get("/accounting/overview", isAuthenticated, isClientUser, getAccountingOverview);
router.post("/accounting/overview", isAuthenticated, isClientUser, getAccountingOverview);
router.get("/accounting/search", isAuthenticated, isClientUser, searchAccounting);

// Chart of Accounts, Groups & Add Account Drawer (Images 2 & 3)
router.get("/accounting/chart-of-accounts", isAuthenticated, isClientUser, getChartOfAccounts);
router.get("/accounting/account-groups", isAuthenticated, isClientUser, getAccountGroups);
router.post("/accounting/account-groups", isAuthenticated, isClientUser, createAccountGroup);
router.get("/accounting/accounts/meta", isAuthenticated, isClientUser, getAccountMetadata);
router.post("/accounting/accounts", isAuthenticated, isClientUser, createAccount);
router.put("/accounting/accounts/:id", isAuthenticated, isClientUser, updateAccount);
router.delete("/accounting/accounts/:id", isAuthenticated, isClientUser, deleteAccount);
router.patch("/accounting/accounts/:id/toggle-status", isAuthenticated, isClientUser, toggleAccountStatus);
router.post("/accounting/accounts/import", isAuthenticated, isClientUser, importAccounts);
router.get("/accounting/accounts/export", isAuthenticated, isClientUser, exportChartOfAccounts);

// Journal Entries (Tab 3 & "Create Journal Entry" Screen - Images 1 & 2)
router.get("/accounting/journal-entries/meta", isAuthenticated, isClientUser, getJournalEntriesMetadata);
router.get("/accounting/journal-entries", isAuthenticated, isClientUser, getJournalEntries);
router.get("/accounting/journal-entries/:id", isAuthenticated, isClientUser, getJournalEntryDetails);
router.post("/accounting/journal-entries", isAuthenticated, isClientUser, createJournalEntry);
router.post("/accounting/journal-entries/:id/reverse", isAuthenticated, isClientUser, reverseJournalEntry);
router.post("/accounting/journal-entries/:id/post", isAuthenticated, isClientUser, postDraftJournalEntry);
router.delete("/accounting/journal-entries/:id", isAuthenticated, isClientUser, deleteDraftJournalEntry);
router.post("/accounting/journal-entries/:id/void", isAuthenticated, isClientUser, voidJournalEntry);

// General Ledgers (Tab 4 & Quick Action - Image 2)
router.get("/accounting/ledgers/accounts", isAuthenticated, isClientUser, getLedgerAccounts);
router.get("/accounting/ledgers/:accountId", isAuthenticated, isClientUser, getAccountLedger);
router.get("/accounting/ledgers", isAuthenticated, isClientUser, getAccountLedger);

// Financial Statements (Tabs 5, 6, 7)
router.get("/accounting/trial-balance", isAuthenticated, isClientUser, getTrialBalanceStatement);
router.get("/accounting/profit-and-loss", isAuthenticated, isClientUser, getProfitAndLoss);
router.get("/accounting/balance-sheet", isAuthenticated, isClientUser, getBalanceSheet);

// ============================================================================
// 8. REPORTS HUB & AUTOMATED REPORTING (Tab 8 - Image 1)
// ============================================================================

// Main Dashboard & Hub Listing
router.get("/accounting/reports", isAuthenticated, isClientUser, getFinancialReportsHub);
router.get("/reports/hub", isAuthenticated, isClientUser, getFinancialReportsHub);

// Custom Report Generation & Metadata
router.get("/accounting/reports/custom/metadata", isAuthenticated, isClientUser, getCustomReportMetadata);
router.post("/accounting/reports/custom/generate", isAuthenticated, isClientUser, generateCustomReport);

// Automated Report Schedules (Manage Schedules / Bottom Banner & Modal)
router.get("/accounting/reports/schedules", isAuthenticated, isClientUser, getReportSchedules);
router.post("/accounting/reports/schedules", isAuthenticated, isClientUser, createReportSchedule);
router.put("/accounting/reports/schedules/:scheduleId", isAuthenticated, isClientUser, updateReportSchedule);
router.patch("/accounting/reports/schedules/:scheduleId/toggle", isAuthenticated, isClientUser, toggleReportSchedule);
router.delete("/accounting/reports/schedules/:scheduleId", isAuthenticated, isClientUser, deleteReportSchedule);
router.post("/accounting/reports/schedules/:scheduleId/run-now", isAuthenticated, isClientUser, runReportScheduleNow);

// Recent Reports Generation History
router.get("/accounting/reports/recent", isAuthenticated, isClientUser, getRecentGeneratedReports);

// Individual Report View & Download
router.get("/accounting/reports/:reportId/view", isAuthenticated, isClientUser, viewReport);
router.get("/accounting/reports/:reportId/download", isAuthenticated, isClientUser, downloadReport);
router.get("/accounting/reports/export", isAuthenticated, isClientUser, exportFinancialReport);

// Short route aliases for frontend convenience
router.get("/reports/:reportId/view", isAuthenticated, isClientUser, viewReport);
router.get("/reports/:reportId/download", isAuthenticated, isClientUser, downloadReport);

// ============================================================================
// 9. TAX MASTER CRUD
// ============================================================================
router.get("/taxes", isAuthenticated, isClientUser, listTaxes);
router.get("/taxes/active", isAuthenticated, isClientUser, getActiveTaxes);
router.get("/taxes/:id", isAuthenticated, isClientUser, getTaxById);
router.post("/taxes", isAuthenticated, isClientUser, createTax);
router.put("/taxes/:id", isAuthenticated, isClientUser, updateTax);
router.patch("/taxes/:id/toggle-status", isAuthenticated, isClientUser, toggleTaxStatus);
router.put("/taxes/:id/toggle-status", isAuthenticated, isClientUser, toggleTaxStatus);
router.patch("/taxes/:id/set-default", isAuthenticated, isClientUser, setDefaultTax);
router.put("/taxes/:id/set-default", isAuthenticated, isClientUser, setDefaultTax);
router.delete("/taxes/:id", isAuthenticated, isClientUser, deleteTax);

export default router;

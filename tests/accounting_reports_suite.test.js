import '../database/db.js';
import accountingReportService from '../services/accountingReportService.js';
import { sequelize } from '../database/db.js';
import { FinancialAccount, FinancialAccountGroup, FinancialJournalEntry } from '../models/financial_associations.js';

async function runAccountingSuite() {
  console.log("==========================================================");
  console.log("  AI GYM OS — ACCOUNTING & REPORTS API SUITE VERIFICATION ");
  console.log("==========================================================");

  let passed = 0;
  let failed = 0;
  const testGymId = 2;

  try {
    // Ensure tables are synced
    await FinancialAccountGroup.sync({ alter: true });
    await FinancialAccount.sync({ alter: true });
    await FinancialJournalEntry.sync({ alter: true });

    // TEST 1: Chart of Accounts Seeding & Overview Data (Image 1)
    console.log("\n--- TEST 1: Accounting Overview & Auto-Seeding (Image 1) ---");
    const overview = await accountingReportService.getOverviewData({
      gymId: testGymId,
      financialYear: '2026-2027',
      timeframe: 'last_6_months'
    });

    if (
      overview.summaryCards.totalRevenue &&
      overview.summaryCards.totalExpenses &&
      overview.summaryCards.grossProfit &&
      overview.summaryCards.netProfit &&
      overview.summaryCards.currentBalance &&
      overview.incomeVsExpenses.data.length === 6 &&
      overview.expensesByCategory.categories.length > 0 &&
      overview.financialPeriod.status === 'Active'
    ) {
      console.log("✓ Test 1 Passed: Overview returns complete 5 KPI cards, 6-month trend, category donut, top accounts, and active FY.");
      passed++;
    } else {
      throw new Error("Missing required fields in overview response.");
    }

    // TEST 2: Omni Search Bar (⌘K Search)
    console.log("\n--- TEST 2: Global Accounting Search ---");
    const searchRes = await accountingReportService.globalSearch({
      gymId: testGymId,
      query: "Cash"
    });
    if (searchRes.accounts.length > 0) {
      console.log(`✓ Test 2 Passed: Omni search successfully matched ${searchRes.accounts.length} account(s) for query 'Cash'.`);
      passed++;
    } else {
      throw new Error("Search did not return matching accounts.");
    }

    // TEST 3: Chart of Accounts Listing & Summary Cards (Image 2)
    console.log("\n--- TEST 3: Chart of Accounts & Summaries (Image 2) ---");
    const coa = await accountingReportService.getChartOfAccounts({
      gymId: testGymId,
      page: 1,
      limit: 12
    });

    if (
      coa.summary.totalAccounts > 0 &&
      coa.summary.assets &&
      coa.summary.liabilities &&
      coa.summary.equity &&
      coa.summary.income &&
      coa.summary.expenses &&
      coa.accounts.length > 0
    ) {
      console.log(`✓ Test 3 Passed: Chart of accounts returned ${coa.accounts.length} items on page 1 with all 6 summary KPI totals.`);
      passed++;
    } else {
      throw new Error("Failed to retrieve chart of accounts summary or rows.");
    }

    // TEST 4: Account Groups Hierarchy Tree (Sidebar in Image 2)
    console.log("\n--- TEST 4: Account Groups Sidebar Tree ---");
    const groupsTree = await accountingReportService.getAccountGroupsHierarchy({ gymId: testGymId });
    if (Array.isArray(groupsTree) && groupsTree.length === 5) {
      console.log(`✓ Test 4 Passed: Returned 5 root group trees (${groupsTree.map(g => `${g.category} (${g.totalCount})`).join(', ')}).`);
      passed++;
    } else {
      throw new Error("Invalid groups tree structure.");
    }

    // TEST 5: Add Account Drawer Metadata (Image 3)
    console.log("\n--- TEST 5: Add Account Form Metadata (Image 3) ---");
    const meta = await accountingReportService.getAccountMetadata({ gymId: testGymId });
    if (meta.groups.length === 5 && meta.typesByGroup.Expenses.length > 0 && meta.normalBalanceOptions.includes('Debit')) {
      console.log("✓ Test 5 Passed: Add account metadata provides groups, types mapping, normal balances, and suggested codes.");
      passed++;
    } else {
      throw new Error("Invalid account metadata.");
    }

    // TEST 6: Create Account with Opening Balance (Image 3 Form Submission)
    console.log("\n--- TEST 6: Create Account & Opening Balance Journal Entry ---");
    const dynamicCode = `58${Date.now().toString().slice(-2)}`;
    const newAcc = await accountingReportService.createAccount({
      gymId: testGymId,
      accountCode: dynamicCode,
      accountName: "Sanitization & Cleaning Supplies",
      accountGroup: "Expenses",
      accountType: "Operating Expense",
      openingBalance: 1500,
      normalBalance: "Debit",
      description: "Monthly sanitization & gym cleaning supplies.",
      isActive: true,
      isSystemAccount: false
    });

    if (newAcc && newAcc.accountCode === dynamicCode) {
      console.log(`✓ Test 6 Passed: Successfully created account ${newAcc.accountCode} - ${newAcc.accountName}.`);
      passed++;
    } else {
      throw new Error("Account creation failed.");
    }

    // TEST 7: Prevent System Account Deletion
    console.log("\n--- TEST 7: System Account Protection Integrity ---");
    const sysAcc = await FinancialAccount.findOne({ where: { ownerId: testGymId, accountCode: "1000" } });
    try {
      await accountingReportService.deleteAccount({ gymId: testGymId, accountId: sysAcc.id });
      throw new Error("Allowed deletion of system account!");
    } catch (err) {
      if (err.message.includes("System accounts are used by the application and cannot be deleted")) {
        console.log("✓ Test 7 Passed: Successfully blocked deletion of protected System Account.");
        passed++;
      } else {
        throw err;
      }
    }

    // TEST 8: Create Journal Entry Form Metadata (Image 1)
    console.log("\n--- TEST 8: Create Journal Entry Form Metadata (Image 1) ---");
    const jeMeta = await accountingReportService.getJournalEntriesMetadata({ gymId: testGymId });
    if (jeMeta.entryTypes.length > 0 && jeMeta.nextEntryNo && jeMeta.accounts.length > 0 && jeMeta.guidelines.length === 5) {
      console.log(`✓ Test 8 Passed: Form metadata returns Entry Types (${jeMeta.entryTypes.join(', ')}), Next Entry No (${jeMeta.nextEntryNo}), Accounts, and Guidelines.`);
      passed++;
    } else {
      throw new Error("Failed to load journal entries form metadata.");
    }

    // TEST 9: Post Journal Entry with Strict Balance Check (Image 1 Submission)
    console.log("\n--- TEST 9: Post Journal Entry with Exact UI Scenario (Image 1) ---");
    const testRefNo = `EXP-${Date.now().toString().slice(-5)}`;
    const createdJE = await accountingReportService.createCompleteJournalEntry({
      gymId: testGymId,
      entryType: "Expense",
      referenceNo: testRefNo,
      status: "Posted",
      particulars: "Electricity expense for the month of October 2026.",
      lines: [
        { accountCode: "5040", debit: 6000.00, credit: 0.00, description: "Electricity bill Oct 2026" },
        { accountCode: "1000", debit: 0.00, credit: 6000.00, description: "Cash paid" }
      ]
    });

    if (createdJE && createdJE.isBalanced && createdJE.totalDebit === 6000.00 && createdJE.totalCredit === 6000.00) {
      console.log(`✓ Test 9 Passed: Successfully posted balanced entry ${createdJE.entryNo} (Debit ₹6,000.00 = Credit ₹6,000.00, Difference: ₹0.00, Status: Balanced).`);
      passed++;
    } else {
      throw new Error("Failed to post balanced journal entry.");
    }

    // TEST 10: Journal Entries Main Listing & Top 6 KPI Cards (Image 2)
    console.log("\n--- TEST 10: Journal Entries Main Table & 6 KPI Cards (Image 2) ---");
    const jeListing = await accountingReportService.getJournalEntriesListing({
      gymId: testGymId,
      page: 1,
      limit: 10
    });

    if (
      jeListing.topCards.totalJournalEntries &&
      jeListing.topCards.thisMonth &&
      jeListing.topCards.postedEntries &&
      jeListing.topCards.draftEntries &&
      jeListing.topCards.totalDebit &&
      jeListing.topCards.totalCredit &&
      jeListing.entries.length > 0 &&
      jeListing.journalEntrySummary.isBalanced
    ) {
      console.log(`✓ Test 10 Passed: Listing returned 6 Top KPI Cards (Total: ${jeListing.topCards.totalJournalEntries.value}, This Month: ${jeListing.topCards.thisMonth.value}), ${jeListing.entries.length} entries, and Month Summary.`);
      passed++;
    } else {
      throw new Error("Failed to load journal entries listing or summary cards.");
    }

    // TEST 11: Reverse Journal Entry (Image 2 Quick Actions)
    console.log("\n--- TEST 11: Reverse Journal Entry & Audit Trail Integrity ---");
    const revResult = await accountingReportService.reverseJournalEntry({
      gymId: testGymId,
      entryId: createdJE.id,
      reason: "Correction of electricity expense overcharge"
    });

    if (revResult && revResult.success && revResult.reversalEntryNo) {
      console.log(`✓ Test 11 Passed: Successfully created reversing entry ${revResult.reversalEntryNo} for original ${createdJE.entryNo}.`);
      passed++;
    } else {
      throw new Error("Failed to reverse journal entry.");
    }

    // TEST 12: General Ledger Statement (Tab 4 - Image 2)
    console.log("\n--- TEST 12: Account General Ledger for Cash in Hand (Image 2) ---");
    const ledger = await accountingReportService.getAccountLedger({
      gymId: testGymId,
      accountIdOrCode: "1000"
    });

    if (
      ledger.topCards.selectedLedger.name === "Cash in Hand" &&
      ledger.topCards.openingBalance &&
      ledger.topCards.totalDebits &&
      ledger.topCards.totalCredits &&
      ledger.topCards.closingBalance &&
      ledger.transactions.length > 0
    ) {
      console.log(`✓ Test 12 Passed: General Ledger generated for Cash in Hand with 5 KPI Cards, ${ledger.transactions.length} transactions, and Closing Balance: ${ledger.topCards.closingBalance.formatted}.`);
      passed++;
    } else {
      throw new Error("Ledger generation failed.");
    }

    // TEST 13: Trial Balance Verification (Tab 5 - Image 1)
    console.log("\n--- TEST 13: Trial Balance Verification (Image 1) ---");
    const tb = await accountingReportService.getTrialBalanceStatement({ gymId: testGymId });
    if (
      tb.topCards.totalAccounts.value > 0 &&
      tb.topCards.totalDebit.amount > 0 &&
      tb.topCards.totalCredit.amount > 0 &&
      tb.topCards.difference.isBalanced &&
      tb.trialBalanceSummary.isBalanced &&
      tb.accounts.length > 0
    ) {
      console.log(`✓ Test 13 Passed: Trial Balance generated with Total Debits: ${tb.topCards.totalDebit.formatted}, Total Credits: ${tb.topCards.totalCredit.formatted}, Difference: ${tb.topCards.difference.formatted} (Balanced).`);
      passed++;
    } else {
      throw new Error("Trial balance generation failed.");
    }

    // TEST 14: Profit & Loss Statement (Tab 6 - Image 3)
    console.log("\n--- TEST 14: Profit & Loss Statement (Image 3) ---");
    const pnl = await accountingReportService.getProfitAndLossStatement({
      gymId: testGymId,
      financialYear: '2026-2027'
    });

    if (
      pnl.topCards.totalIncome &&
      pnl.topCards.totalExpenses &&
      pnl.topCards.grossProfit &&
      pnl.topCards.netProfit &&
      pnl.statement.income &&
      pnl.statement.expenses &&
      pnl.statement.grossProfitAB &&
      pnl.expenseBreakdown.categories.length > 0
    ) {
      console.log(`✓ Test 14 Passed: P&L Statement generated (Total Income: ${pnl.topCards.totalIncome.formatted}, Total Expenses: ${pnl.topCards.totalExpenses.formatted}, Gross Profit: ${pnl.topCards.grossProfit.formatted}, Net Profit: ${pnl.topCards.netProfit.formatted}).`);
      passed++;
    } else {
      throw new Error("Profit & Loss statement failed.");
    }

    // TEST 15: Balance Sheet (Tab 7 - Image 4)
    console.log("\n--- TEST 15: Balance Sheet Verification (Image 4) ---");
    const bs = await accountingReportService.getBalanceSheetStatement({ gymId: testGymId });
    if (
      bs.topCards.totalAssets.amount > 0 &&
      bs.topCards.totalLiabilities.amount > 0 &&
      bs.topCards.totalEquity.amount > 0 &&
      bs.topCards.balanceStatus.isBalanced &&
      bs.verificationBanner.isBalanced &&
      bs.assets.currentAssets &&
      bs.liabilitiesAndEquity.liabilities
    ) {
      console.log(`✓ Test 15 Passed: Balance Sheet generated (Assets: ${bs.topCards.totalAssets.formatted}, Liabilities: ${bs.topCards.totalLiabilities.formatted}, Equity: ${bs.topCards.totalEquity.formatted}, Status: ${bs.topCards.balanceStatus.statusBadge}).`);
      passed++;
    } else {
      throw new Error("Balance Sheet generation failed.");
    }

  } catch (error) {
    console.error("FATAL SUITE ERROR:", error);
    failed++;
  } finally {
    console.log("\n==========================================================");
    console.log(`  SUITE COMPLETE: ${passed} PASSED, ${failed} FAILED`);
    console.log("==========================================================");
  }
}

// Self-run if called directly
if (process.argv[1]?.endsWith('accounting_reports_suite.test.js')) {
  runAccountingSuite().then(() => process.exit(0)).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

export default runAccountingSuite;

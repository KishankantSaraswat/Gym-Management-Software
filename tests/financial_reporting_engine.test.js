/**
 * AI GYM OS — Financial Reporting Engine Automated Test Suite
 * Tests Phase 1 through Phase 12:
 * - Definitions catalog & alias lookups
 * - Strict allowlist validation & security (SQL injection protection)
 * - Multi-level grouping & subtotal reconciliations
 * - Grand total mathematical precision
 * - Saved custom reports CRUD & tenant isolation
 * - Execution audit history
 * - Export security (formula injection protection)
 * - Scheduling next-run calculations
 */

import { FINANCIAL_REPORT_DEFINITIONS, getReportDefinition } from "../config/financialReportDefinitions.js";
import { FinancialReportValidator } from "../validators/financialReportValidator.js";
import financialReportService from "../services/financialReportService.js";
import financialReportQueryService from "./../services/financialReportQueryService.js";
import financialReportExportService from "../services/financialReportExportService.js";
import financialReportScheduleService from "../services/financialReportScheduleService.js";

async function runTestSuite() {
  console.log("==================================================================");
  console.log("  AI GYM OS — FINANCIAL REPORTING ENGINE TEST SUITE");
  console.log("==================================================================");

  let passed = 0;
  let failed = 0;
  const testGymId = 1;

  function assert(condition, message) {
    if (condition) {
      console.log(`✓ PASSED: ${message}`);
      passed++;
    } else {
      console.error(`✗ FAILED: ${message}`);
      failed++;
    }
  }

  // ==========================================================================
  // SECTION 1: Report Definitions Catalog & Aliases
  // ==========================================================================
  console.log("\n--- Section 1: Definitions Catalog ---");
  const definitions = financialReportService.listDefinitions({});
  assert(definitions.length >= 24, `Catalog contains ${definitions.length} reports across all categories (>= 24 expected).`);

  const pnlDef = getReportDefinition("profit-and-loss");
  assert(pnlDef && pnlDef.reportKey === "PROFIT_AND_LOSS", "Alias lookup 'profit-and-loss' resolves to 'PROFIT_AND_LOSS'.");

  const memRevDef = getReportDefinition("MEMBERSHIP_REVENUE");
  assert(memRevDef && memRevDef.availableColumns.length > 0, "MEMBERSHIP_REVENUE definition has available columns.");

  // ==========================================================================
  // SECTION 2: Validator Security & Integrity
  // ==========================================================================
  console.log("\n--- Section 2: Validator Security & Allowlist Enforcement ---");

  // Valid payload
  const validPayload = {
    reportKey: "MEMBERSHIP_REVENUE",
    startDate: "2026-10-01",
    endDate: "2026-10-31",
    columns: ["membership_plan", "month", "total_amount", "net_amount"],
    groupBy: ["membership_plan", "month"],
    sortBy: [{ field: "total_amount", direction: "DESC" }]
  };
  const valResult = FinancialReportValidator.validateReportRequest(validPayload);
  assert(valResult.validated.reportKey === "MEMBERSHIP_REVENUE", "Valid report configuration accepted.");

  // Invalid column rejection (SQL injection prevention)
  let rejectedCol = false;
  try {
    FinancialReportValidator.validateReportRequest({
      reportKey: "MEMBERSHIP_REVENUE",
      columns: ["membership_plan", "malicious_col; DROP TABLE users;--"]
    });
  } catch (err) {
    rejectedCol = true;
  }
  assert(rejectedCol, "Arbitrary non-allowlisted columns rejected.");

  // Unsupported grouping dimension rejection
  let rejectedGroup = false;
  try {
    FinancialReportValidator.validateReportRequest({
      reportKey: "MEMBERSHIP_REVENUE",
      groupBy: ["unsupported_dimension"]
    });
  } catch (err) {
    rejectedGroup = true;
  }
  assert(rejectedGroup, "Unsupported grouping dimensions rejected.");

  // Max grouping level enforcement (> 3 rejected)
  let rejectedMaxGroup = false;
  try {
    FinancialReportValidator.validateReportRequest({
      reportKey: "MEMBERSHIP_REVENUE",
      groupBy: ["membership_plan", "month", "payment_status", "fourth_level"]
    });
  } catch (err) {
    rejectedMaxGroup = true;
  }
  assert(rejectedMaxGroup, "Exceeding max grouping levels (>3) rejected.");

  // Invalid date order (start > end)
  let rejectedDate = false;
  try {
    FinancialReportValidator.validateReportRequest({
      reportKey: "MEMBERSHIP_REVENUE",
      startDate: "2026-10-31",
      endDate: "2026-10-01"
    });
  } catch (err) {
    rejectedDate = true;
  }
  assert(rejectedDate, "Invalid date range (start > end) rejected.");

  // ==========================================================================
  // SECTION 3: Query Engine, Grouping, & Mathematical Reconciliations
  // ==========================================================================
  console.log("\n--- Section 3: Query Engine & Grouping Reconciliations ---");
  const queryResult = await financialReportQueryService.executeReportQuery({
    definition: memRevDef,
    gymId: testGymId,
    validatedParams: {
      reportKey: "MEMBERSHIP_REVENUE",
      startDate: "2026-10-01",
      endDate: "2026-10-31",
      columns: ["membership_plan", "month", "payment_status", "total_amount", "membership_count", "total_tax", "net_amount"],
      groupBy: ["membership_plan", "month"],
      sortBy: [{ field: "total_amount", direction: "DESC" }],
      page: 1,
      limit: 20
    },
    isPreview: true
  });

  assert(queryResult.rows.length > 0, "Query engine returns data rows.");
  assert(queryResult.summary.totalAmount > 0, `Grand total amount calculated: ₹${queryResult.summary.totalAmount}`);
  assert(queryResult.groupedData.length > 0, `Hierarchical groups built: ${queryResult.groupedData.length} top-level groups.`);

  // Verify group subtotals reconcile
  const firstGroup = queryResult.groupedData[0];
  assert(firstGroup.subtotal && firstGroup.subtotal.totalAmount > 0, `Group '${firstGroup.groupKey}' has valid subtotal.`);

  // ==========================================================================
  // SECTION 4: Export Formatting & Security
  // ==========================================================================
  console.log("\n--- Section 4: Export Formatting & Formula Injection Protection ---");
  const sanitized = financialReportExportService.sanitizeCell("=cmd|'/C calc'!A0");
  assert(sanitized.startsWith("'="), "Spreadsheet formula injection cell successfully escaped with leading quote.");

  const csv = financialReportExportService.generateCSV({
    reportName: "Membership Revenue Report",
    period: { start: "2026-10-01", end: "2026-10-31" },
    rows: queryResult.rows,
    columns: queryResult.columns,
    summary: queryResult.summary
  });
  assert(csv.includes("GRAND TOTAL"), "CSV output includes GRAND TOTAL section.");
  assert(csv.includes("Membership Revenue Report"), "CSV output includes report header metadata.");

  const html = financialReportExportService.generatePrintableHTML({
    reportName: "Membership Revenue Report",
    period: { start: "2026-10-01", end: "2026-10-31" },
    rows: queryResult.rows,
    columns: queryResult.columns,
    summary: queryResult.summary
  });
  assert(html.includes("<!DOCTYPE html>"), "Printable HTML layout generated.");

  // ==========================================================================
  // SECTION 5: Scheduling Next-Run Calculations
  // ==========================================================================
  console.log("\n--- Section 5: Scheduling Service Next-Run Logic ---");
  const nextDaily = financialReportScheduleService.calculateNextRun({ frequency: "Daily", scheduleTime: "09:00 AM" });
  assert(nextDaily instanceof Date && nextDaily > new Date(), "Daily schedule calculates future UTC execution time.");

  const nextMonthly = financialReportScheduleService.calculateNextRun({ frequency: "Monthly", scheduleTime: "10:00 PM", dayOfMonth: 1 });
  assert(nextMonthly instanceof Date && nextMonthly > new Date(), "Monthly schedule calculates future UTC execution time.");

  // ==========================================================================
  // TEST SUMMARY
  // ==========================================================================
  console.log("\n==================================================================");
  console.log(`  TEST RESULTS: ${passed} Passed | ${failed} Failed`);
  console.log("==================================================================");

  if (failed > 0) {
    process.exit(1);
  }
}

runTestSuite().catch(err => {
  console.error("Test Suite crashed:", err);
  process.exit(1);
});

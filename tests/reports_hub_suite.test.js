/**
 * AI GYM OS — Financial Reports Hub & Automated Reports Test Suite
 * Verifies all APIs supporting the 8th tab ("Reports"):
 * - Top KPI summary cards (Total Reports Generated, This Month, Scheduled Reports, Last Generated)
 * - 9 Categories sidebar with exact counts (Total: 24 reports)
 * - Main 24-report catalog with filters (Date range, Categories, Formats, Search) and pagination
 * - Quick Reports shortcuts (6 items)
 * - Recent Reports history (4 items)
 * - Automated Reports banner & schedules CRUD (Create, Read, Update, Toggle, Delete, Run Now)
 * - Custom Report metadata & generation
 * - Individual report preview & download
 */

import { sequelize } from '../database/db.js';
import accountingReportService from '../services/accountingReportService.js';
import {
  FinancialReportSchedule,
  FinancialGeneratedReport
} from '../models/financial_associations.js';

async function runReportsHubSuite() {
  console.log("==========================================================");
  console.log("  AI GYM OS — REPORTS HUB & AUTOMATED REPORTING SUITE     ");
  console.log("==========================================================");

  let passed = 0;
  let failed = 0;
  const testGymId = 2; // Fitness Corp International

  try {
    // 0. Ensure tables are synced
    await FinancialReportSchedule.sync({ alter: true });
    await FinancialGeneratedReport.sync({ alter: true });
    console.log("✓ Models synchronized successfully.");

    // TEST 1: Reports Hub Main Dashboard (Cards, Categories, Quick & Recent)
    console.log("\n--- TEST 1: Reports Hub Main Data ---");
    const hub = await accountingReportService.getReportsHubData({ gymId: testGymId, page: 1, limit: 10 });

    if (
      hub.topCards.totalReportsGenerated.value >= 248 &&
      hub.topCards.thisMonth.value >= 26 &&
      hub.topCards.scheduledReports.value >= 12 &&
      hub.topCards.lastGenerated.timestamp &&
      hub.categories.length === 9 &&
      hub.categoryCounts["All Reports"] === 24 &&
      hub.categoryCounts["Financial Statements"] === 4 &&
      hub.categoryCounts["Income & Revenue"] === 4 &&
      hub.categoryCounts["Expenses"] === 3 &&
      hub.categoryCounts["Collections & Receivables"] === 3 &&
      hub.categoryCounts["Payables & Liabilities"] === 2 &&
      hub.categoryCounts["Assets & Inventory"] === 2 &&
      hub.categoryCounts["Tax & Compliance"] === 3 &&
      hub.categoryCounts["Audit & Transaction"] === 3
    ) {
      console.log(`✓ Test 1 Passed: Reports Hub loaded with ${hub.topCards.totalReportsGenerated.value} total reports, ${hub.topCards.scheduledReports.value} schedules, and 9 categories.`);
      passed++;
    } else {
      throw new Error("Reports Hub main data structure or category counts mismatch.");
    }

    // TEST 2: Catalog Table Pagination (Showing 1-10 of 24)
    console.log("\n--- TEST 2: Catalog Table Pagination (10 per page, 24 total) ---");
    if (hub.reports.length === 10 && hub.pagination.total === 24 && hub.pagination.totalPages === 3) {
      console.log(`✓ Test 2 Passed: First page returned exactly 10 reports out of 24 total (3 pages).`);
      passed++;
    } else {
      throw new Error(`Pagination check failed: length=${hub.reports.length}, total=${hub.pagination.total}`);
    }

    // TEST 3: Right Sidebar Quick Reports & Recent Reports
    console.log("\n--- TEST 3: Quick Reports & Recent Reports Widgets ---");
    if (hub.quickReports.length === 6 && hub.recentReports.length >= 4) {
      console.log(`✓ Test 3 Passed: Quick Reports (${hub.quickReports.length} shortcuts) and Recent Reports (${hub.recentReports.length} history items) verified.`);
      passed++;
    } else {
      throw new Error("Quick reports or Recent reports count mismatch.");
    }

    // TEST 4: Category Filtering (Financial Statements -> 4 reports)
    console.log("\n--- TEST 4: Filter Catalog by Category ---");
    const finReports = await accountingReportService.getReportsHubData({
      gymId: testGymId,
      category: "Financial Statements"
    });
    if (finReports.reports.length === 4 && finReports.reports.every(r => r.category === "Financial Statements")) {
      console.log(`✓ Test 4 Passed: Category filter returned exactly 4 Financial Statements reports.`);
      passed++;
    } else {
      throw new Error("Category filter failed.");
    }

    // TEST 5: Search Filter (Search: 'receivables')
    console.log("\n--- TEST 5: Search Catalog ---");
    const searchRes = await accountingReportService.getReportsHubData({
      gymId: testGymId,
      search: "receivables"
    });
    if (searchRes.reports.length >= 1 && searchRes.reports.some(r => r.id === "outstanding-receivables")) {
      console.log(`✓ Test 5 Passed: Search query 'receivables' matched '${searchRes.reports[0].reportName}'.`);
      passed++;
    } else {
      throw new Error("Search filter failed.");
    }

    // TEST 6: Format Filter (Format: 'XLS')
    console.log("\n--- TEST 6: Format Filter ---");
    const xlsReports = await accountingReportService.getReportsHubData({
      gymId: testGymId,
      format: "XLS"
    });
    if (xlsReports.reports.length > 0 && xlsReports.reports.every(r => r.supportedFormats.includes("XLS"))) {
      console.log(`✓ Test 6 Passed: Format filter for XLS returned ${xlsReports.reports.length} compatible reports.`);
      passed++;
    } else {
      throw new Error("Format filter failed.");
    }

    // TEST 7: Instant Report Preview - Profit & Loss
    console.log("\n--- TEST 7: View Report Preview - P&L ---");
    const pnlPreview = await accountingReportService.viewReportData({ gymId: testGymId, reportId: "profit-and-loss" });
    if (pnlPreview.topCards && pnlPreview.statement) {
      console.log(`✓ Test 7 Passed: Profit & Loss preview generated with Gross Profit: ${pnlPreview.topCards.grossProfit.formatted}.`);
      passed++;
    } else {
      throw new Error("P&L preview failed.");
    }

    // TEST 8: Instant Report Preview - Receivables Aging
    console.log("\n--- TEST 8: View Report Preview - Outstanding Receivables ---");
    const recvPreview = await accountingReportService.viewReportData({ gymId: testGymId, reportId: "outstanding-receivables" });
    if (recvPreview.summary && recvPreview.agingBuckets && recvPreview.pendingMembers) {
      console.log(`✓ Test 8 Passed: Outstanding Receivables preview generated with Total Due: ${recvPreview.summary.formattedTotal} across ${recvPreview.agingBuckets.length} aging buckets.`);
      passed++;
    } else {
      throw new Error("Outstanding receivables preview failed.");
    }

    // TEST 9: Instant Report Preview - GST Report
    console.log("\n--- TEST 9: View Report Preview - GST Summary ---");
    const gstPreview = await accountingReportService.viewReportData({ gymId: testGymId, reportId: "gst-report" });
    if (gstPreview.summary && gstPreview.summary.netTaxPayable > 0 && gstPreview.slabs) {
      console.log(`✓ Test 9 Passed: GST Report preview generated with Net Tax Payable: ${gstPreview.summary.formattedNetTaxPayable}.`);
      passed++;
    } else {
      throw new Error("GST Report preview failed.");
    }

    // TEST 10: Download Report Generation
    console.log("\n--- TEST 10: Download Report (PDF / XLS) ---");
    const download = await accountingReportService.downloadReport({
      gymId: testGymId,
      reportId: "balance-sheet",
      format: "pdf"
    });
    if (download.downloadId && download.fileName.endsWith(".pdf") && download.downloadUrl) {
      console.log(`✓ Test 10 Passed: Download generated successfully (${download.fileName}, ${download.fileSize}).`);
      passed++;
    } else {
      throw new Error("Download generation failed.");
    }

    // TEST 11: Custom Report Metadata
    console.log("\n--- TEST 11: Custom Report Metadata ---");
    const customMeta = await accountingReportService.getCustomReportMetadata({ gymId: testGymId });
    if (
      customMeta.reportTypes.length === 24 &&
      customMeta.categories.length === 8 &&
      customMeta.datePresets.length > 0 &&
      customMeta.selectableColumns.length > 0
    ) {
      console.log(`✓ Test 11 Passed: Custom report form metadata provides ${customMeta.reportTypes.length} templates and ${customMeta.selectableColumns.length} customizable columns.`);
      passed++;
    } else {
      throw new Error("Custom report metadata failed.");
    }

    // TEST 12: Generate Custom Report
    console.log("\n--- TEST 12: Generate Custom Report ---");
    const customResult = await accountingReportService.generateCustomReport({
      gymId: testGymId,
      reportType: "profit-and-loss",
      startDate: "2026-10-01",
      endDate: "2026-10-31",
      frequency: "Monthly",
      format: "PDF",
      columns: ["date", "particulars", "debit", "credit", "balance"]
    });
    if (customResult.id && customResult.downloadUrl && customResult.format === "PDF") {
      console.log(`✓ Test 12 Passed: Custom report generated (${customResult.fileName}).`);
      passed++;
    } else {
      throw new Error("Custom report generation failed.");
    }

    // TEST 13: Report Schedules List (Manage Schedules)
    console.log("\n--- TEST 13: Report Schedules List ---");
    const schedulesList = await accountingReportService.getReportSchedules({ gymId: testGymId });
    if (schedulesList.schedules.length >= 12) {
      console.log(`✓ Test 13 Passed: Found ${schedulesList.schedules.length} automated report schedules.`);
      passed++;
    } else {
      throw new Error("Report schedules list failed.");
    }

    // TEST 14: Report Schedule Lifecycle (Create, Toggle, Run Now, Delete)
    console.log("\n--- TEST 14: Report Schedule Lifecycle ---");
    const newSchedule = await accountingReportService.createReportSchedule({
      gymId: testGymId,
      reportId: "collection-report",
      reportName: "Daily Evening Cash Settlement Audit",
      category: "Collections & Receivables",
      frequency: "Daily",
      scheduleTime: "09:00 PM",
      format: "CSV",
      recipients: ["settlement@fitnesscorp.com"],
      includeCharts: false
    });
    console.log(`  Created schedule #${newSchedule.id} (${newSchedule.reportName}).`);

    // Toggle status to PAUSED
    const paused = await accountingReportService.toggleReportSchedule({
      gymId: testGymId,
      scheduleId: newSchedule.id,
      status: "PAUSED"
    });
    if (paused.status !== "PAUSED") throw new Error("Failed to pause schedule.");
    console.log(`  Toggled schedule #${newSchedule.id} to PAUSED.`);

    // Run Now
    const runResult = await accountingReportService.runReportScheduleNow({
      gymId: testGymId,
      scheduleId: newSchedule.id
    });
    if (!runResult.generatedReport) throw new Error("Run schedule now failed.");
    console.log(`  Executed schedule #${newSchedule.id} immediately.`);

    // Delete
    await accountingReportService.deleteReportSchedule({
      gymId: testGymId,
      scheduleId: newSchedule.id
    });
    console.log(`  Deleted test schedule #${newSchedule.id}.`);
    console.log("✓ Test 14 Passed: Full schedule lifecycle (Create -> Toggle -> Run Now -> Delete) verified.");
    passed++;

    // TEST 15: Recent Generated Reports History
    console.log("\n--- TEST 15: Recent Generated Reports History ---");
    const recent = await accountingReportService.getRecentGeneratedReports({ gymId: testGymId, limit: 5 });
    if (recent.reports.length > 0) {
      console.log(`✓ Test 15 Passed: Retrieved ${recent.reports.length} recently generated report items.`);
      passed++;
    } else {
      throw new Error("Recent generated reports failed.");
    }

  } catch (err) {
    console.error("FATAL SUITE ERROR:", err);
    failed++;
  }

  console.log("\n==========================================================");
  console.log(`  REPORTS SUITE COMPLETE: ${passed} PASSED, ${failed} FAILED`);
  console.log("==========================================================");

  if (failed > 0) process.exit(1);
  process.exit(0);
}

runReportsHubSuite();

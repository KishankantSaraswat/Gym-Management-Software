/**
 * AI GYM OS — Financial Reporting REST Routes
 * Mounts: /api/v1/finance/reports
 */

import express from "express";
import { isAuthenticated, isClientUser } from "../middlewares/authMiddleware.js";
import {
  listReportDefinitions,
  getReportDefinitionDetails,
  getReportDefinitionColumns,
  getReportDefinitionFilters,
  validateReportConfiguration,
  previewCustomReport,
  generateCustomReport,
  saveReportConfiguration,
  listSavedReports,
  getSavedReportDetails,
  updateSavedReport,
  deleteSavedReport,
  listReportExecutions,
  getReportExecutionDetails,
  createReportSchedule,
  listReportSchedules,
  updateReportSchedule,
  deleteReportSchedule,
  runReportScheduleNow,
  exportFinancialReport
} from "../controllers/financialReportController.js";

const router = express.Router();

// ============================================================================
// 1. REPORT DEFINITIONS
// ============================================================================
router.get("/definitions", isAuthenticated, isClientUser, listReportDefinitions);
router.get("/definitions/:reportKey", isAuthenticated, isClientUser, getReportDefinitionDetails);
router.get("/definitions/:reportKey/columns", isAuthenticated, isClientUser, getReportDefinitionColumns);
router.get("/definitions/:reportKey/filters", isAuthenticated, isClientUser, getReportDefinitionFilters);

// ============================================================================
// 2. REPORT EXECUTION (Validate, Preview, Generate)
// ============================================================================
router.post("/validate", isAuthenticated, isClientUser, validateReportConfiguration);
router.post("/preview", isAuthenticated, isClientUser, previewCustomReport);
router.post("/generate", isAuthenticated, isClientUser, generateCustomReport);

// ============================================================================
// 3. SAVED CUSTOM REPORTS
// ============================================================================
router.post("/saved", isAuthenticated, isClientUser, saveReportConfiguration);
router.get("/saved", isAuthenticated, isClientUser, listSavedReports);
router.get("/saved/:id", isAuthenticated, isClientUser, getSavedReportDetails);
router.put("/saved/:id", isAuthenticated, isClientUser, updateSavedReport);
router.delete("/saved/:id", isAuthenticated, isClientUser, deleteSavedReport);

// ============================================================================
// 4. EXECUTION HISTORY (Audit Log)
// ============================================================================
router.get("/executions", isAuthenticated, isClientUser, listReportExecutions);
router.get("/executions/:id", isAuthenticated, isClientUser, getReportExecutionDetails);

// ============================================================================
// 5. SCHEDULING
// ============================================================================
router.post("/schedules", isAuthenticated, isClientUser, createReportSchedule);
router.get("/schedules", isAuthenticated, isClientUser, listReportSchedules);
router.put("/schedules/:id", isAuthenticated, isClientUser, updateReportSchedule);
router.delete("/schedules/:id", isAuthenticated, isClientUser, deleteReportSchedule);
router.post("/schedules/:id/run-now", isAuthenticated, isClientUser, runReportScheduleNow);

// ============================================================================
// 6. EXPORT / DOWNLOAD
// ============================================================================
router.get("/:reportKey/download", isAuthenticated, isClientUser, exportFinancialReport);

export default router;

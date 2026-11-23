/**
 * AI GYM OS — Financial Reporting REST Controller
 * Implements centralized enterprise reporting endpoints with tenant isolation.
 */

import { catchAsyncErrors } from "../middlewares/catchAsyncErrors.js";
import financialReportService from "../services/financialReportService.js";
import financialReportScheduleService from "../services/financialReportScheduleService.js";

// Safe tenant resolution from JWT / authenticated user
const resolveGymId = (req) => {
  return req.user?.companyId || req.user?.gymId || req.query?.gymId || req.body?.gymId || 1;
};

// 1. Report Definitions
export const listReportDefinitions = catchAsyncErrors(async (req, res, next) => {
  const { category } = req.query;
  const data = financialReportService.listDefinitions({ category });
  res.status(200).json({ success: true, data });
});

export const getReportDefinitionDetails = catchAsyncErrors(async (req, res, next) => {
  const { reportKey } = req.params;
  const data = financialReportService.getDefinitionDetails(reportKey);
  res.status(200).json({ success: true, data });
});

export const getReportDefinitionColumns = catchAsyncErrors(async (req, res, next) => {
  const { reportKey } = req.params;
  const data = financialReportService.getDefinitionColumns(reportKey);
  res.status(200).json({ success: true, data });
});

export const getReportDefinitionFilters = catchAsyncErrors(async (req, res, next) => {
  const { reportKey } = req.params;
  const data = financialReportService.getDefinitionFilters(reportKey);
  res.status(200).json({ success: true, data });
});

// 2. Report Execution (Validate, Preview, Generate)
export const validateReportConfiguration = catchAsyncErrors(async (req, res, next) => {
  const data = financialReportService.validateReportConfiguration(req.body);
  res.status(200).json({ success: true, message: "Report configuration is valid.", data });
});

export const previewCustomReport = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const data = await financialReportService.previewReport({ gymId, payload: req.body });
  res.status(200).json({ success: true, data });
});

export const generateCustomReport = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const data = await financialReportService.generateReport({ gymId, payload: req.body, userId: req.user?.id });
  res.status(201).json({ success: true, message: "Report generated successfully.", data });
});

// 3. Saved Custom Reports CRUD
export const saveReportConfiguration = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const data = await financialReportService.saveReportConfiguration({ gymId, payload: req.body, userId: req.user?.id });
  res.status(201).json({ success: true, message: "Report configuration saved successfully.", data });
});

export const listSavedReports = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { page = 1, limit = 20, search } = req.query;
  const data = await financialReportService.getSavedReports({ gymId, page, limit, search });
  res.status(200).json({ success: true, data });
});

export const getSavedReportDetails = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { id } = req.params;
  const data = await financialReportService.getSavedReportDetails({ gymId, id });
  res.status(200).json({ success: true, data });
});

export const updateSavedReport = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { id } = req.params;
  const data = await financialReportService.updateSavedReport({ gymId, id, payload: req.body, userId: req.user?.id });
  res.status(200).json({ success: true, message: "Report configuration updated.", data });
});

export const deleteSavedReport = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { id } = req.params;
  const data = await financialReportService.deleteSavedReport({ gymId, id });
  res.status(200).json(data);
});

// 4. Execution History
export const listReportExecutions = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { page = 1, limit = 20, status, reportKey } = req.query;
  const data = await financialReportService.getExecutionHistory({ gymId, page, limit, status, reportKey });
  res.status(200).json({ success: true, data });
});

export const getReportExecutionDetails = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { id } = req.params;
  const data = await financialReportService.getExecutionDetails({ gymId, id });
  res.status(200).json({ success: true, data });
});

// 5. Schedules CRUD
export const createReportSchedule = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const data = await financialReportScheduleService.createSchedule({
    gymId,
    ...req.body,
    userId: req.user?.id
  });
  res.status(201).json({ success: true, message: "Report schedule created successfully.", data });
});

export const listReportSchedules = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { status, page = 1, limit = 20 } = req.query;
  const repository = (await import("../repositories/financialReportRepository.js")).default;
  const result = await repository.findSchedules({ gymId, status, page, limit });
  res.status(200).json({
    success: true,
    data: {
      total: result.count,
      page: Number(page),
      limit: Number(limit),
      schedules: result.rows
    }
  });
});

export const updateReportSchedule = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { id } = req.params;
  const repository = (await import("../repositories/financialReportRepository.js")).default;
  const updated = await repository.updateSchedule(id, gymId, req.body);
  res.status(200).json({ success: true, message: "Schedule updated successfully.", data: updated });
});

export const deleteReportSchedule = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { id } = req.params;
  const repository = (await import("../repositories/financialReportRepository.js")).default;
  await repository.deleteSchedule(id, gymId);
  res.status(200).json({ success: true, message: "Schedule deleted successfully." });
});

export const runReportScheduleNow = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { id } = req.params;
  const data = await financialReportScheduleService.runScheduleNow({ gymId, scheduleId: id, userId: req.user?.id });
  res.status(200).json({ success: true, message: "Scheduled report executed successfully.", data });
});

// 6. Report Export / Download
export const exportFinancialReport = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  const { reportKey } = req.params;
  const { format = "PDF", startDate, endDate, financialYear } = req.query;

  const exported = await financialReportService.exportReportData({
    gymId,
    reportKey,
    format,
    startDate,
    endDate,
    financialYear
  });

  res.setHeader("Content-Type", exported.contentType);
  res.setHeader("Content-Disposition", `attachment; filename="${exported.fileName}"`);
  return res.send(exported.content);
});

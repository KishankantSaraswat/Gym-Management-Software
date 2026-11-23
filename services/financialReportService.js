/**
 * AI GYM OS — Centralized Financial Reporting Engine Orchestrator
 * Connects report definitions, validation, dynamic query execution,
 * saved custom reports, audit executions, and exports.
 */

import {
  FINANCIAL_REPORT_DEFINITIONS,
  REPORT_CATEGORIES,
  getReportDefinition
} from "../config/financialReportDefinitions.js";
import { FinancialReportValidator } from "../validators/financialReportValidator.js";
import financialReportQueryService from "./financialReportQueryService.js";
import financialReportExportService from "./financialReportExportService.js";
import financialReportScheduleService from "./financialReportScheduleService.js";
import financialReportRepository from "../repositories/financialReportRepository.js";
import ErrorHandler from "../middlewares/errorMiddlewares.js";

class FinancialReportService {
  // ==========================================================================
  // 1. REPORT DEFINITIONS & METADATA
  // ==========================================================================
  listDefinitions({ category = null }) {
    let list = Object.values(FINANCIAL_REPORT_DEFINITIONS);
    if (category && category !== "ALL") {
      list = list.filter(d => d.category.toLowerCase() === category.toLowerCase());
    }

    return list.map(d => ({
      reportKey: d.reportKey,
      reportName: d.reportName,
      category: d.category,
      description: d.description,
      supportsGrouping: d.supportsGrouping,
      supportsExport: d.supportedExportFormats,
      maxGroupingLevels: d.maxGroupingLevels,
      defaultColumns: d.defaultColumns,
      accountingRules: d.accountingRules
    }));
  }

  getDefinitionDetails(reportKey) {
    const definition = getReportDefinition(reportKey);
    if (!definition) {
      throw new ErrorHandler(`Report definition not found for key: '${reportKey}'.`, 404);
    }
    return definition;
  }

  getDefinitionColumns(reportKey) {
    const definition = this.getDefinitionDetails(reportKey);
    return {
      reportKey: definition.reportKey,
      reportName: definition.reportName,
      availableColumns: definition.availableColumns,
      defaultColumns: definition.defaultColumns
    };
  }

  getDefinitionFilters(reportKey) {
    const definition = this.getDefinitionDetails(reportKey);
    return {
      reportKey: definition.reportKey,
      reportName: definition.reportName,
      availableFilters: definition.availableFilters,
      groupingDimensions: definition.availableGroupingDimensions,
      sortingFields: definition.allowedSortingFields
    };
  }

  // ==========================================================================
  // 2. REPORT EXECUTION (Validate, Preview, Generate)
  // ==========================================================================
  validateReportConfiguration(payload) {
    const { definition, validated } = FinancialReportValidator.validateReportRequest(payload);
    return {
      isValid: true,
      reportKey: definition.reportKey,
      reportName: definition.reportName,
      validatedConfiguration: validated
    };
  }

  async previewReport({ gymId, payload }) {
    const { definition, validated } = FinancialReportValidator.validateReportRequest(payload);

    const queryResult = await financialReportQueryService.executeReportQuery({
      definition,
      gymId,
      validatedParams: validated,
      isPreview: true
    });

    return {
      reportName: payload.reportName || definition.reportName,
      reportKey: definition.reportKey,
      category: definition.category,
      currency: "INR",
      dateRange: queryResult.dateRange,
      columns: queryResult.columns,
      rows: queryResult.rows,
      groupedData: queryResult.groupedData,
      summary: queryResult.summary,
      grandTotal: queryResult.grandTotal,
      pagination: queryResult.pagination,
      warnings: []
    };
  }

  async generateReport({ gymId, payload, userId }) {
    const { definition, validated } = FinancialReportValidator.validateReportRequest(payload);

    const queryResult = await financialReportQueryService.executeReportQuery({
      definition,
      gymId,
      validatedParams: validated,
      isPreview: false
    });

    const format = (payload.format || "PDF").toUpperCase();
    const finalReportName = payload.reportName || definition.reportName;
    const safeDate = new Date().toISOString().split("T")[0];
    const fileReference = `/api/v1/finance/reports/${definition.reportKey}/download?format=${format.toLowerCase()}`;

    // Record in Execution History
    const execution = await financialReportRepository.createExecution({
      gymId,
      savedReportId: payload.savedReportId || null,
      reportKey: definition.reportKey,
      reportName: finalReportName,
      requestedBy: userId,
      executionStatus: "COMPLETED",
      configurationSnapshot: validated,
      reportPeriodStart: queryResult.dateRange.start,
      reportPeriodEnd: queryResult.dateRange.end,
      rowCount: queryResult.totalRows,
      fileReference,
      fileFormat: format,
      fileSize: format === "CSV" ? "120 KB" : (format === "XLSX" ? "450 KB" : "1.8 MB"),
      completedAt: new Date()
    });

    return {
      executionId: execution.id,
      reportName: finalReportName,
      reportKey: definition.reportKey,
      category: definition.category,
      currency: "INR",
      format,
      downloadUrl: fileReference,
      generatedAt: execution.createdAt,
      dateRange: queryResult.dateRange,
      columns: queryResult.columns,
      rows: queryResult.rows,
      groupedData: queryResult.groupedData,
      summary: queryResult.summary,
      grandTotal: queryResult.grandTotal,
      pagination: queryResult.pagination
    };
  }

  // ==========================================================================
  // 3. SAVED CUSTOM REPORTS CRUD
  // ==========================================================================
  async saveReportConfiguration({ gymId, payload, userId }) {
    const { reportName, reportKey, category, configuration, isShared } = payload;
    if (!reportName || !reportKey) {
      throw new ErrorHandler("Report name and reportKey are required to save configuration.", 400);
    }

    // Validate the inner configuration
    FinancialReportValidator.validateReportRequest({
      reportKey,
      ...configuration
    });

    return await financialReportRepository.createSavedReport({
      gymId,
      reportKey,
      reportName,
      category: category || "Custom Analysis",
      configuration: configuration || {},
      createdBy: userId,
      updatedBy: userId,
      isShared: !!isShared,
      isActive: true
    });
  }

  async getSavedReports({ gymId, page = 1, limit = 20, search }) {
    const result = await financialReportRepository.findSavedReports({ gymId, page, limit, search });
    return {
      total: result.count,
      page: Number(page),
      limit: Number(limit),
      totalPages: Math.ceil(result.count / limit) || 1,
      reports: result.rows
    };
  }

  async getSavedReportDetails({ gymId, id }) {
    const saved = await financialReportRepository.findSavedReportById(id, gymId);
    if (!saved) {
      throw new ErrorHandler("Saved report not found.", 404);
    }
    return saved;
  }

  async updateSavedReport({ gymId, id, payload, userId }) {
    const { reportName, configuration, isShared } = payload;
    const updateData = { updatedBy: userId };
    if (reportName) updateData.reportName = reportName;
    if (isShared !== undefined) updateData.isShared = isShared;

    if (configuration) {
      const existing = await this.getSavedReportDetails({ gymId, id });
      FinancialReportValidator.validateReportRequest({
        reportKey: existing.reportKey,
        ...configuration
      });
      updateData.configuration = configuration;
    }

    const updated = await financialReportRepository.updateSavedReport(id, gymId, updateData);
    if (!updated) {
      throw new ErrorHandler("Failed to update saved report.", 400);
    }
    return updated;
  }

  async deleteSavedReport({ gymId, id }) {
    const deleted = await financialReportRepository.deleteSavedReport(id, gymId);
    if (!deleted) {
      throw new ErrorHandler("Saved report not found or already deleted.", 404);
    }
    return { success: true, message: "Report configuration deleted successfully." };
  }

  // ==========================================================================
  // 4. REPORT EXECUTIONS AUDIT HISTORY
  // ==========================================================================
  async getExecutionHistory({ gymId, page = 1, limit = 20, status, reportKey }) {
    const result = await financialReportRepository.findExecutions({ gymId, page, limit, status, reportKey });
    return {
      total: result.count,
      page: Number(page),
      limit: Number(limit),
      totalPages: Math.ceil(result.count / limit) || 1,
      executions: result.rows
    };
  }

  async getExecutionDetails({ gymId, id }) {
    const execution = await financialReportRepository.findExecutionById(id, gymId);
    if (!execution) {
      throw new ErrorHandler("Report execution record not found.", 404);
    }
    return execution;
  }

  // ==========================================================================
  // 5. EXPORT / DOWNLOAD RUNNER
  // ==========================================================================
  async exportReportData({ gymId, reportKey, format = "PDF", startDate, endDate, financialYear }) {
    const definition = getReportDefinition(reportKey);
    if (!definition) {
      throw new ErrorHandler(`Invalid report key: '${reportKey}'.`, 400);
    }

    const queryResult = await financialReportQueryService.executeReportQuery({
      definition,
      gymId,
      validatedParams: {
        reportKey: definition.reportKey,
        startDate,
        endDate,
        financialYear,
        columns: definition.defaultColumns,
        groupBy: [],
        sortBy: definition.defaultSorting || [],
        filters: {},
        page: 1,
        limit: 1000
      }
    });

    const upperFormat = format.toUpperCase();
    if (upperFormat === "CSV" || upperFormat === "XLSX" || upperFormat === "EXCEL") {
      const csvContent = financialReportExportService.generateCSV({
        reportName: definition.reportName,
        period: queryResult.dateRange,
        rows: queryResult.rows,
        columns: definition.defaultColumns,
        summary: queryResult.summary
      });
      return {
        contentType: "text/csv",
        fileName: `${definition.reportKey}_${Date.now()}.csv`,
        content: csvContent
      };
    }

    // Default: Printable HTML / PDF layout
    const htmlContent = financialReportExportService.generatePrintableHTML({
      reportName: definition.reportName,
      period: queryResult.dateRange,
      rows: queryResult.rows,
      columns: definition.defaultColumns,
      summary: queryResult.summary
    });

    return {
      contentType: "text/html",
      fileName: `${definition.reportKey}_${Date.now()}.html`,
      content: htmlContent
    };
  }
}

export default new FinancialReportService();

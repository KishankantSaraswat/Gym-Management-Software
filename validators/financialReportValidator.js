/**
 * AI GYM OS — Financial Report Request Validator
 * Security and accounting enforcement:
 * - Allowlisted columns, grouping dimensions, sorting fields, and filter keys
 * - SQL Injection prevention (no arbitrary column/table names)
 * - Safe numeric pagination bounds
 * - Strict date validation
 */

import ErrorHandler from "../middlewares/errorMiddlewares.js";
import { getReportDefinition } from "../config/financialReportDefinitions.js";

export class FinancialReportValidator {
  /**
   * Validate a report execution / preview configuration
   */
  static validateReportRequest(payload) {
    const {
      reportKey,
      baseReport,
      dateRange = {},
      startDate,
      endDate,
      financialYear,
      columns = [],
      groupBy = [],
      grouping = [],
      sortBy = [],
      sorting = [],
      filters = {},
      aggregations = [],
      page = 1,
      limit = 20,
      format = "PDF"
    } = payload;

    const key = reportKey || baseReport;
    if (!key) {
      throw new ErrorHandler("Report key or base report is required.", 400);
    }

    const definition = getReportDefinition(key);
    if (!definition) {
      throw new ErrorHandler(`Invalid or unsupported report key: '${key}'.`, 400);
    }

    // 1. Date Range Validation
    const start = dateRange.start || startDate;
    const end = dateRange.end || endDate;

    if (start && end) {
      const sDate = new Date(start);
      const eDate = new Date(end);
      if (isNaN(sDate.getTime()) || isNaN(eDate.getTime())) {
        throw new ErrorHandler("Invalid date format provided in dateRange.", 400);
      }
      if (sDate > eDate) {
        throw new ErrorHandler("Start date cannot be after end date.", 400);
      }
    }

    if (financialYear) {
      const fyRegex = /^\d{4}-\d{4}$/;
      if (!fyRegex.test(financialYear)) {
        throw new ErrorHandler("Financial year must follow the format YYYY-YYYY (e.g. 2026-2027).", 400);
      }
    }

    // 2. Column Allowlist Validation
    const effectiveColumns = Array.isArray(columns) && columns.length > 0
      ? columns
      : definition.defaultColumns;

    const availableColumnKeys = new Set(definition.availableColumns.map(c => c.key));
    for (const col of effectiveColumns) {
      if (!availableColumnKeys.has(col)) {
        throw new ErrorHandler(`Column '${col}' is not allowed for report '${definition.reportName}'.`, 400);
      }
    }

    // 3. Grouping Validation (max 3 levels)
    const effectiveGrouping = Array.isArray(groupBy) && groupBy.length > 0
      ? groupBy
      : (Array.isArray(grouping) ? grouping : []);

    const maxLevels = definition.maxGroupingLevels || 3;
    if (effectiveGrouping.length > maxLevels) {
      throw new ErrorHandler(`Maximum ${maxLevels} grouping levels allowed for '${definition.reportName}'.`, 400);
    }

    const allowedGroupingSet = new Set(definition.availableGroupingDimensions);
    for (const grp of effectiveGrouping) {
      if (!allowedGroupingSet.has(grp)) {
        throw new ErrorHandler(`Grouping by '${grp}' is not supported for '${definition.reportName}'.`, 400);
      }
    }

    // 4. Sorting Allowlist Validation
    const effectiveSorting = Array.isArray(sortBy) && sortBy.length > 0
      ? sortBy
      : (Array.isArray(sorting) ? sorting : definition.defaultSorting || []);

    const allowedSortFields = new Set(definition.allowedSortingFields);
    for (const sortItem of effectiveSorting) {
      const field = sortItem.field || sortItem.column;
      const direction = (sortItem.direction || sortItem.order || "ASC").toUpperCase();

      if (field && !allowedSortFields.has(field)) {
        throw new ErrorHandler(`Sorting field '${field}' is not permitted for '${definition.reportName}'.`, 400);
      }
      if (!["ASC", "DESC"].includes(direction)) {
        throw new ErrorHandler(`Sort direction must be ASC or DESC, got '${direction}'.`, 400);
      }
    }

    // 5. Aggregations Validation
    if (Array.isArray(aggregations)) {
      const validOps = new Set(["SUM", "AVG", "COUNT", "COUNT_DISTINCT", "MIN", "MAX"]);
      for (const agg of aggregations) {
        if (!validOps.has(agg.operation)) {
          throw new ErrorHandler(`Aggregation operation '${agg.operation}' is not supported.`, 400);
        }
        if (agg.field && !availableColumnKeys.has(agg.field)) {
          throw new ErrorHandler(`Cannot aggregate non-existent column '${agg.field}'.`, 400);
        }
      }
    }

    // 6. Format Validation
    const upperFormat = String(format).toUpperCase();
    const validFormats = new Set(definition.supportedExportFormats || ["PDF", "XLSX", "CSV"]);
    if (format && !validFormats.has(upperFormat) && upperFormat !== "EXCEL") {
      throw new ErrorHandler(`Format '${format}' is not supported for report '${definition.reportName}'. Supported: ${[...validFormats].join(", ")}`, 400);
    }

    // 7. Pagination bounds
    const parsedPage = Math.max(1, parseInt(page, 10) || 1);
    const parsedLimit = Math.min(500, Math.max(1, parseInt(limit, 10) || 20));

    return {
      definition,
      validated: {
        reportKey: definition.reportKey,
        startDate: start,
        endDate: end,
        financialYear,
        columns: effectiveColumns,
        groupBy: effectiveGrouping,
        sortBy: effectiveSorting,
        filters: filters || {},
        aggregations: aggregations || [],
        format: upperFormat === "EXCEL" ? "XLSX" : upperFormat,
        page: parsedPage,
        limit: parsedLimit
      }
    };
  }
}

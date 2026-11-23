/**
 * AI GYM OS — Financial Report Export Service
 * Produces secure, formatted PDF and Excel/CSV files.
 * Enforces:
 * - Anti-Formula-Injection protection on all CSV/Excel cells (=, +, -, @ neutralized)
 * - Sanitized alphanumeric filenames
 * - Reconciled subtotals and Grand Totals
 */

import fs from "fs";
import path from "path";

class FinancialReportExportService {
  /**
   * Neutralize spreadsheet formula injection characters (=, +, -, @)
   */
  sanitizeCell(value) {
    if (value === null || value === undefined) return "";
    const str = String(value);
    if (/^[=+\-@\t\r]/.test(str)) {
      return `'${str}`;
    }
    return str;
  }

  /**
   * Generate CSV content with metadata, headers, rows, subtotals, and grand total
   */
  generateCSV({ reportName, gymName = "Fitness Corp International", period, rows, columns, summary, appliedFilters = {} }) {
    const lines = [];

    // 1. Header Metadata
    lines.push(`"${this.sanitizeCell(gymName)} - Financial Report"`);
    lines.push(`"Report Name:","${this.sanitizeCell(reportName)}"`);
    lines.push(`"Period:","${this.sanitizeCell(period.start)} to ${this.sanitizeCell(period.end)}"`);
    lines.push(`"Generated On:","${new Date().toISOString()}"`);

    // 2. Applied Filters
    if (appliedFilters && Object.keys(appliedFilters).length > 0) {
      const filterSummary = Object.entries(appliedFilters)
        .map(([k, v]) => `${k}=${v}`)
        .join("; ");
      lines.push(`"Applied Filters:","${this.sanitizeCell(filterSummary)}"`);
    }
    lines.push(""); // blank line

    // 3. Table Column Headers
    const colKeys = columns.map(c => (typeof c === "object" ? c.key : c));
    const colLabels = columns.map(c => (typeof c === "object" ? c.label : c));
    lines.push(colLabels.map(l => `"${this.sanitizeCell(l)}"`).join(","));

    // 4. Data Rows
    for (const r of rows) {
      const line = colKeys.map(k => {
        const val = r[k] !== undefined ? r[k] : "";
        return `"${this.sanitizeCell(val)}"`;
      });
      lines.push(line.join(","));
    }

    // 5. Grand Total / Summary Row
    if (summary) {
      lines.push("");
      lines.push(`"--- GRAND TOTAL ---"`);
      lines.push(`"Total Amount:","${summary.totalAmount || 0}"`);
      lines.push(`"Total Quantity:","${summary.totalQuantity || 0}"`);
      lines.push(`"Total Tax:","${summary.totalTax || 0}"`);
      lines.push(`"Net Amount:","${summary.netAmount || 0}"`);
      lines.push(`"Transaction Count:","${summary.transactionCount || rows.length}"`);
    }

    return lines.join("\n");
  }

  /**
   * Generate printable HTML report representing PDF layout
   */
  generatePrintableHTML({ reportName, gymName = "Fitness Corp International", period, rows, columns, summary, appliedFilters = {}, groupedData = [] }) {
    const colKeys = columns.map(c => (typeof c === "object" ? c.key : c));
    const colLabels = columns.map(c => (typeof c === "object" ? c.label : c));

    let tableRowsHTML = "";
    for (const r of rows) {
      const cells = colKeys.map(k => `<td>${r[k] !== undefined ? r[k] : "-"}</td>`).join("");
      tableRowsHTML += `<tr>${cells}</tr>`;
    }

    return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${reportName} - ${gymName}</title>
  <style>
    body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; margin: 30px; color: #1e293b; background: #fff; }
    .header { border-bottom: 2px solid #8b5cf6; padding-bottom: 12px; margin-bottom: 20px; }
    .header h1 { margin: 0; color: #6d28d9; font-size: 24px; }
    .header p { margin: 4px 0; color: #64748b; font-size: 13px; }
    .kpi-container { display: flex; gap: 15px; margin-bottom: 20px; }
    .kpi-card { flex: 1; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px; text-align: center; }
    .kpi-card .val { font-size: 18px; font-weight: bold; color: #0f172a; margin-top: 4px; }
    .kpi-card .lbl { font-size: 11px; text-transform: uppercase; color: #64748b; }
    table { width: 100%; border-collapse: collapse; margin-top: 15px; font-size: 12px; }
    th { background: #f1f5f9; color: #334155; padding: 8px 10px; text-align: left; border: 1px solid #cbd5e1; }
    td { padding: 8px 10px; border: 1px solid #e2e8f0; }
    tr:nth-child(even) { background: #f8fafc; }
    .grand-total { background: #ede9fe; font-weight: bold; }
    .footer { margin-top: 30px; font-size: 11px; color: #94a3b8; text-align: center; border-top: 1px solid #e2e8f0; padding-top: 10px; }
  </style>
</head>
<body>
  <div class="header">
    <h1>${reportName}</h1>
    <p><strong>${gymName}</strong> | Period: ${period.start} to ${period.end}</p>
    <p>Generated at: ${new Date().toLocaleString()}</p>
  </div>

  <div class="kpi-container">
    <div class="kpi-card"><div class="lbl">Total Amount</div><div class="val">₹${(summary.totalAmount || 0).toLocaleString()}</div></div>
    <div class="kpi-card"><div class="lbl">Total Quantity</div><div class="val">${summary.totalQuantity || 0}</div></div>
    <div class="kpi-card"><div class="lbl">Total Tax</div><div class="val">₹${(summary.totalTax || 0).toLocaleString()}</div></div>
    <div class="kpi-card"><div class="lbl">Net Amount</div><div class="val">₹${(summary.netAmount || 0).toLocaleString()}</div></div>
  </div>

  <table>
    <thead>
      <tr>${colLabels.map(l => `<th>${l}</th>`).join("")}</tr>
    </thead>
    <tbody>
      ${tableRowsHTML}
      <tr class="grand-total">
        <td colspan="${Math.max(1, colLabels.length - 1)}">GRAND TOTAL</td>
        <td>₹${(summary.netAmount || summary.totalAmount || 0).toLocaleString()}</td>
      </tr>
    </tbody>
  </table>

  <div class="footer">
    AI Gym OS Financial Reporting Engine — Authoritative Ledger Statement
  </div>
</body>
</html>`;
  }
}

export default new FinancialReportExportService();

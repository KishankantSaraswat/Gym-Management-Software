/**
 * AI GYM OS — Financial Report Repository
 * Safe, tenant-isolated data access layer for saved reports, executions, and schedules.
 */

import {
  FinancialSavedReport,
  FinancialReportExecution,
  FinancialReportSchedule
} from "../models/financial_associations.js";
import { Op } from "sequelize";

class FinancialReportRepository {
  // ==========================================================================
  // 1. SAVED REPORTS
  // ==========================================================================
  async createSavedReport(data, transaction = null) {
    return await FinancialSavedReport.create(data, { transaction });
  }

  async findSavedReports({ gymId, page = 1, limit = 20, search = null }) {
    const where = { gymId, isActive: true };
    if (search) {
      where[Op.or] = [
        { reportName: { [Op.iLike]: `%${search}%` } },
        { reportKey: { [Op.iLike]: `%${search}%` } }
      ];
    }

    const offset = (page - 1) * limit;
    return await FinancialSavedReport.findAndCountAll({
      where,
      order: [["createdAt", "DESC"]],
      limit: Number(limit),
      offset: Number(offset)
    });
  }

  async findSavedReportById(id, gymId) {
    return await FinancialSavedReport.findOne({
      where: { id, gymId, isActive: true }
    });
  }

  async updateSavedReport(id, gymId, data, transaction = null) {
    const report = await this.findSavedReportById(id, gymId);
    if (!report) return null;
    return await report.update(data, { transaction });
  }

  async deleteSavedReport(id, gymId, transaction = null) {
    const report = await this.findSavedReportById(id, gymId);
    if (!report) return false;
    await report.update({ isActive: false }, { transaction });
    return true;
  }

  // ==========================================================================
  // 2. REPORT EXECUTIONS (Audit Trail & History)
  // ==========================================================================
  async createExecution(data, transaction = null) {
    return await FinancialReportExecution.create(data, { transaction });
  }

  async findExecutions({ gymId, page = 1, limit = 20, status = null, reportKey = null }) {
    const where = { gymId };
    if (status && status !== "ALL") {
      where.executionStatus = status.toUpperCase();
    }
    if (reportKey && reportKey !== "ALL") {
      where.reportKey = reportKey;
    }

    const offset = (page - 1) * limit;
    return await FinancialReportExecution.findAndCountAll({
      where,
      order: [["createdAt", "DESC"]],
      limit: Number(limit),
      offset: Number(offset)
    });
  }

  async findExecutionById(id, gymId) {
    return await FinancialReportExecution.findOne({
      where: { id, gymId }
    });
  }

  async updateExecution(id, data, transaction = null) {
    const execution = await FinancialReportExecution.findByPk(id);
    if (!execution) return null;
    return await execution.update(data, { transaction });
  }

  // ==========================================================================
  // 3. REPORT SCHEDULES
  // ==========================================================================
  async createSchedule(data, transaction = null) {
    return await FinancialReportSchedule.create(data, { transaction });
  }

  async findSchedules({ gymId, status = null, page = 1, limit = 20 }) {
    const where = { ownerType: "GYM", ownerId: gymId };
    if (status && status !== "ALL") {
      where.status = status.toUpperCase();
    }

    const offset = (page - 1) * limit;
    return await FinancialReportSchedule.findAndCountAll({
      where,
      order: [["createdAt", "DESC"]],
      limit: Number(limit),
      offset: Number(offset)
    });
  }

  async findScheduleById(id, gymId) {
    return await FinancialReportSchedule.findOne({
      where: { id, ownerType: "GYM", ownerId: gymId }
    });
  }

  async updateSchedule(id, gymId, data, transaction = null) {
    const schedule = await this.findScheduleById(id, gymId);
    if (!schedule) return null;
    return await schedule.update(data, { transaction });
  }

  async deleteSchedule(id, gymId, transaction = null) {
    const schedule = await this.findScheduleById(id, gymId);
    if (!schedule) return false;
    await schedule.destroy({ transaction });
    return true;
  }

  async findDueSchedules(asOfDate = new Date()) {
    return await FinancialReportSchedule.findAll({
      where: {
        status: "ACTIVE",
        nextRunAt: { [Op.lte]: asOfDate }
      }
    });
  }
}

export default new FinancialReportRepository();

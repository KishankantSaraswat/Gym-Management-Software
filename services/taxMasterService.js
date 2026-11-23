import { Op } from "sequelize";
import { sequelize } from "../database/db.js";
import {
  FinancialTaxMaster,
  MembershipPlanChange
} from "../models/financial_associations.js";
import ErrorHandler from "../middlewares/errorMiddlewares.js";
import { round2 } from "../utils/planValidityHelper.js";

const VALID_TAX_TYPES = ["GST", "IGST", "VAT", "SERVICE_TAX", "CUSTOM"];
const VALID_MODES = ["EXCLUSIVE", "INCLUSIVE"];
const VALID_APPLICABLE = ["ALL", "MEMBERSHIP", "RENEWAL", "PRODUCT", "PT"];

const DEFAULT_TAX_SLABS = [
  {
    taxCode: "NO_TAX",
    taxName: "No Tax (0% Exempt)",
    taxType: "GST",
    rate: 0.0,
    cgstRate: 0.0,
    sgstRate: 0.0,
    igstRate: 0.0,
    calculationMode: "EXCLUSIVE",
    applicableTo: "ALL",
    hsnSacCode: "999723",
    isDefault: true,
    isActive: true,
    description: "Default 0% tax-exempt slab for manual plans and invoices"
  },
  {
    taxCode: "GST_5",
    taxName: "GST 5%",
    taxType: "GST",
    rate: 5.0,
    cgstRate: 2.5,
    sgstRate: 2.5,
    igstRate: 0.0,
    calculationMode: "EXCLUSIVE",
    applicableTo: "ALL",
    hsnSacCode: "999723",
    isDefault: false,
    isActive: true,
    description: "5% GST split equally into 2.5% CGST and 2.5% SGST"
  },
  {
    taxCode: "GST_12",
    taxName: "GST 12%",
    taxType: "GST",
    rate: 12.0,
    cgstRate: 6.0,
    sgstRate: 6.0,
    igstRate: 0.0,
    calculationMode: "EXCLUSIVE",
    applicableTo: "ALL",
    hsnSacCode: "999723",
    isDefault: false,
    isActive: true,
    description: "12% GST split equally into 6% CGST and 6% SGST"
  },
  {
    taxCode: "GST_18",
    taxName: "GST 18%",
    taxType: "GST",
    rate: 18.0,
    cgstRate: 9.0,
    sgstRate: 9.0,
    igstRate: 0.0,
    calculationMode: "EXCLUSIVE",
    applicableTo: "ALL",
    hsnSacCode: "999723",
    isDefault: false,
    isActive: true,
    description: "Standard 18% GST for gym and fitness club memberships"
  }
];

const normalizeTaxPayload = (data, isCreate = false) => {
  const normalized = {};

  if (isCreate || data.taxCode !== undefined) {
    const code = String(data.taxCode || "").trim().toUpperCase();
    if (!code) throw new ErrorHandler("Tax code is required.", 400);
    if (!/^[A-Z0-9_-]{2,32}$/.test(code)) {
      throw new ErrorHandler("Tax code must be 2–32 uppercase alphanumeric characters, underscores, or hyphens.", 400);
    }
    normalized.taxCode = code;
  }

  if (isCreate || data.taxName !== undefined) {
    const name = String(data.taxName || "").trim();
    if (!name) throw new ErrorHandler("Tax name is required.", 400);
    normalized.taxName = name;
  }

  if (isCreate || data.taxType !== undefined) {
    const type = String(data.taxType || "GST").trim().toUpperCase();
    if (!VALID_TAX_TYPES.includes(type)) {
      throw new ErrorHandler(`Invalid taxType. Allowed: ${VALID_TAX_TYPES.join(", ")}`, 400);
    }
    normalized.taxType = type;
  }

  if (isCreate || data.calculationMode !== undefined) {
    const mode = String(data.calculationMode || "EXCLUSIVE").trim().toUpperCase();
    if (!VALID_MODES.includes(mode)) {
      throw new ErrorHandler(`Invalid calculationMode. Allowed: ${VALID_MODES.join(", ")}`, 400);
    }
    normalized.calculationMode = mode;
  }

  if (isCreate || data.applicableTo !== undefined) {
    const app = String(data.applicableTo || "ALL").trim().toUpperCase();
    if (!VALID_APPLICABLE.includes(app)) {
      throw new ErrorHandler(`Invalid applicableTo. Allowed: ${VALID_APPLICABLE.join(", ")}`, 400);
    }
    normalized.applicableTo = app;
  }

  if (isCreate || data.rate !== undefined) {
    const rate = Number(data.rate ?? 0);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
      throw new ErrorHandler("Tax rate must be a valid number between 0 and 100.", 400);
    }
    normalized.rate = round2(rate);
  }

  const effectiveType = normalized.taxType || String(data.taxType || "GST").toUpperCase();
  const effectiveRate = normalized.rate !== undefined ? normalized.rate : (data.rate !== undefined ? round2(Number(data.rate)) : undefined);

  if (effectiveRate !== undefined) {
    if (effectiveType === "GST") {
      const hasSplit = data.cgstRate !== undefined || data.sgstRate !== undefined;
      const cgst = hasSplit ? round2(Number(data.cgstRate ?? 0)) : round2(effectiveRate / 2);
      const sgst = hasSplit ? round2(Number(data.sgstRate ?? 0)) : round2(effectiveRate - cgst);
      if (cgst < 0 || sgst < 0 || Math.abs(cgst + sgst - effectiveRate) > 0.05) {
        throw new ErrorHandler("For GST, CGST + SGST must equal the total tax rate.", 400);
      }
      normalized.cgstRate = cgst;
      normalized.sgstRate = sgst;
      normalized.igstRate = 0;
    } else if (effectiveType === "IGST") {
      const igst = data.igstRate !== undefined ? round2(Number(data.igstRate)) : effectiveRate;
      if (igst < 0 || Math.abs(igst - effectiveRate) > 0.05) {
        throw new ErrorHandler("For IGST, IGST rate must equal the total tax rate.", 400);
      }
      normalized.cgstRate = 0;
      normalized.sgstRate = 0;
      normalized.igstRate = igst;
    } else {
      normalized.cgstRate = round2(Number(data.cgstRate ?? 0));
      normalized.sgstRate = round2(Number(data.sgstRate ?? 0));
      normalized.igstRate = round2(Number(data.igstRate ?? 0));
    }
  }

  if (data.hsnSacCode !== undefined) {
    const hsn = data.hsnSacCode ? String(data.hsnSacCode).trim() : null;
    if (hsn && !/^[a-zA-Z0-9-]{2,32}$/.test(hsn)) {
      throw new ErrorHandler("HSN / SAC code must be alphanumeric (2–32 chars).", 400);
    }
    normalized.hsnSacCode = hsn;
  }

  if (data.description !== undefined) {
    normalized.description = data.description ? String(data.description).trim() : null;
  }
  if (data.isDefault !== undefined) {
    normalized.isDefault = Boolean(data.isDefault);
  }
  if (data.isActive !== undefined) {
    normalized.isActive = Boolean(data.isActive);
  }

  return normalized;
};

class TaxMasterService {
  async ensureDefaultTaxes(gymId, transaction = null) {
    const gId = Number(gymId);
    if (!gId) return;

    const existingCount = await FinancialTaxMaster.count({
      where: { gymId: gId },
      transaction
    });
    if (existingCount > 0) return;

    try {
      await FinancialTaxMaster.bulkCreate(
        DEFAULT_TAX_SLABS.map((slab) => ({ ...slab, gymId: gId })),
        { transaction, ignoreDuplicates: true }
      );
    } catch (err) {
      if (!err.message?.includes("duplicate") && err.name !== "SequelizeUniqueConstraintError") {
        throw err;
      }
    }
  }

  async listTaxes(gymId, filters = {}) {
    const gId = Number(gymId);
    await this.ensureDefaultTaxes(gId);

    const { search, isActive, applicableTo, taxType } = filters;
    const where = { gymId: gId };

    if (isActive !== undefined && isActive !== "all" && isActive !== "") {
      where.isActive = isActive === true || isActive === "true";
    }
    if (applicableTo && applicableTo !== "all" && applicableTo !== "ALL_FILTER") {
      where.applicableTo = String(applicableTo).toUpperCase();
    }
    if (taxType && taxType !== "all") {
      where.taxType = String(taxType).toUpperCase();
    }
    if (search && String(search).trim()) {
      const s = `%${String(search).trim()}%`;
      where[Op.or] = [
        { taxCode: { [Op.iLike]: s } },
        { taxName: { [Op.iLike]: s } },
        { hsnSacCode: { [Op.iLike]: s } }
      ];
    }

    const [taxes, allForStats] = await Promise.all([
      FinancialTaxMaster.findAll({
        where,
        order: [["isDefault", "DESC"], ["rate", "ASC"], ["id", "ASC"]]
      }),
      FinancialTaxMaster.findAll({
        where: { gymId: gId },
        order: [["isDefault", "DESC"], ["rate", "ASC"]]
      })
    ]);

    const activeCount = allForStats.filter((t) => t.isActive).length;
    const defaultTax = allForStats.find((t) => t.isDefault && t.isActive) || allForStats.find((t) => t.isDefault) || null;

    return {
      taxes,
      stats: {
        total: allForStats.length,
        activeCount,
        inactiveCount: allForStats.length - activeCount,
        defaultTax
      }
    };
  }

  async getActiveTaxes(gymId, applicableTo = null) {
    const gId = Number(gymId);
    await this.ensureDefaultTaxes(gId);

    const where = { gymId: gId, isActive: true };
    if (applicableTo && applicableTo !== "ALL") {
      where.applicableTo = { [Op.in]: ["ALL", String(applicableTo).toUpperCase()] };
    }

    const taxes = await FinancialTaxMaster.findAll({
      where,
      order: [["isDefault", "DESC"], ["rate", "ASC"], ["id", "ASC"]]
    });

    const defaultTax =
      taxes.find((t) => t.isDefault) ||
      (await FinancialTaxMaster.findOne({ where: { gymId: gId, isDefault: true, isActive: true } })) ||
      taxes.find((t) => Number(t.rate) === 0) ||
      taxes[0] ||
      null;

    return { taxes, defaultTax };
  }

  async getTaxById(id, gymId) {
    const tax = await FinancialTaxMaster.findOne({
      where: { id: Number(id), gymId: Number(gymId) }
    });
    if (!tax) {
      throw new ErrorHandler("Tax slab not found.", 404);
    }
    return tax;
  }

  async createTax(gymId, payload, actorId = null) {
    const gId = Number(gymId);
    await this.ensureDefaultTaxes(gId);

    const normalized = normalizeTaxPayload(payload, true);
    if (normalized.isDefault) {
      normalized.isActive = true;
    }

    return await sequelize.transaction(async (t) => {
      const existingCode = await FinancialTaxMaster.findOne({
        where: { gymId: gId, taxCode: normalized.taxCode },
        transaction: t
      });
      if (existingCode) {
        throw new ErrorHandler(`Tax code "${normalized.taxCode}" already exists for this facility.`, 409);
      }

      if (normalized.isDefault) {
        await FinancialTaxMaster.update(
          { isDefault: false, updatedBy: actorId },
          { where: { gymId: gId, isDefault: true }, transaction: t }
        );
      }

      return await FinancialTaxMaster.create(
        {
          ...normalized,
          gymId: gId,
          createdBy: actorId,
          updatedBy: actorId
        },
        { transaction: t }
      );
    });
  }

  async updateTax(id, gymId, payload, actorId = null) {
    const gId = Number(gymId);
    const normalized = normalizeTaxPayload(payload, false);

    return await sequelize.transaction(async (t) => {
      const tax = await FinancialTaxMaster.findOne({
        where: { id: Number(id), gymId: gId },
        transaction: t,
        lock: t.LOCK.UPDATE
      });
      if (!tax) {
        throw new ErrorHandler("Tax slab not found.", 404);
      }

      if (normalized.taxCode && normalized.taxCode !== tax.taxCode) {
        const duplicate = await FinancialTaxMaster.findOne({
          where: { gymId: gId, taxCode: normalized.taxCode, id: { [Op.ne]: tax.id } },
          transaction: t
        });
        if (duplicate) {
          throw new ErrorHandler(`Tax code "${normalized.taxCode}" already exists.`, 409);
        }
      }

      if (normalized.isDefault) {
        normalized.isActive = true;
        await FinancialTaxMaster.update(
          { isDefault: false, updatedBy: actorId },
          { where: { gymId: gId, isDefault: true, id: { [Op.ne]: tax.id } }, transaction: t }
        );
      }

      if (normalized.isActive === false) {
        normalized.isDefault = false;
      }

      await tax.update(
        {
          ...normalized,
          updatedBy: actorId
        },
        { transaction: t }
      );

      return tax;
    });
  }

  async toggleTaxStatus(id, gymId, actorId = null) {
    const gId = Number(gymId);
    return await sequelize.transaction(async (t) => {
      const tax = await FinancialTaxMaster.findOne({
        where: { id: Number(id), gymId: gId },
        transaction: t,
        lock: t.LOCK.UPDATE
      });
      if (!tax) {
        throw new ErrorHandler("Tax slab not found.", 404);
      }

      const nextActive = !tax.isActive;
      await tax.update(
        {
          isActive: nextActive,
          isDefault: nextActive ? tax.isDefault : false,
          updatedBy: actorId
        },
        { transaction: t }
      );
      return tax;
    });
  }

  async setDefaultTax(id, gymId, actorId = null) {
    const gId = Number(gymId);
    return await sequelize.transaction(async (t) => {
      const tax = await FinancialTaxMaster.findOne({
        where: { id: Number(id), gymId: gId },
        transaction: t,
        lock: t.LOCK.UPDATE
      });
      if (!tax) {
        throw new ErrorHandler("Tax slab not found.", 404);
      }

      await FinancialTaxMaster.update(
        { isDefault: false, updatedBy: actorId },
        { where: { gymId: gId, isDefault: true, id: { [Op.ne]: tax.id } }, transaction: t }
      );

      await tax.update(
        { isDefault: true, isActive: true, updatedBy: actorId },
        { transaction: t }
      );

      return tax;
    });
  }

  async deleteTax(id, gymId, actorId = null) {
    const gId = Number(gymId);
    const tax = await FinancialTaxMaster.findOne({
      where: { id: Number(id), gymId: gId }
    });
    if (!tax) {
      throw new ErrorHandler("Tax slab not found.", 404);
    }

    const usageCount = await MembershipPlanChange.count({ where: { taxId: tax.id } });
    if (usageCount > 0) {
      await tax.update({ isActive: false, isDefault: false, updatedBy: actorId });
      return { softDeleted: true, message: "Tax slab is referenced in historical transactions and has been deactivated." };
    }

    await tax.destroy();
    return { softDeleted: false, message: "Tax slab deleted successfully." };
  }

  /**
   * Compute tax breakdown for a given base or gross amount.
   * EXCLUSIVE: amount is taxable base; total = amount + tax
   * INCLUSIVE: amount is final total; taxable = amount / (1 + rate/100); tax = amount - taxable
   */
  calculateTaxBreakdown(amount, taxRecord = null) {
    const safeAmount = Math.max(0, round2(amount));
    const rate = taxRecord ? Math.max(0, Number(taxRecord.rate || 0)) : 0;
    const mode = String(taxRecord?.calculationMode || "EXCLUSIVE").toUpperCase();

    if (!taxRecord || rate <= 0) {
      return {
        taxId: taxRecord?.id || null,
        taxCode: taxRecord?.taxCode || "NO_TAX",
        taxName: taxRecord?.taxName || "No Tax (0%)",
        taxType: taxRecord?.taxType || "GST",
        taxRate: 0,
        calculationMode: mode,
        taxableAmount: safeAmount,
        taxAmount: 0,
        cgstAmount: 0,
        sgstAmount: 0,
        igstAmount: 0,
        totalAmount: safeAmount
      };
    }

    let taxableAmount;
    let taxAmount;
    let totalAmount;

    if (mode === "INCLUSIVE") {
      totalAmount = safeAmount;
      taxableAmount = round2(totalAmount / (1 + rate / 100));
      taxAmount = round2(totalAmount - taxableAmount);
    } else {
      taxableAmount = safeAmount;
      taxAmount = round2((taxableAmount * rate) / 100);
      totalAmount = round2(taxableAmount + taxAmount);
    }

    const cgstRate = Number(taxRecord.cgstRate || 0);
    const sgstRate = Number(taxRecord.sgstRate || 0);
    const igstRate = Number(taxRecord.igstRate || 0);

    let cgstAmount = 0;
    let sgstAmount = 0;
    let igstAmount = 0;

    if (cgstRate + sgstRate + igstRate > 0) {
      cgstAmount = round2(taxAmount * (cgstRate / rate));
      igstAmount = round2(taxAmount * (igstRate / rate));
      sgstAmount = round2(taxAmount - cgstAmount - igstAmount);
    } else if (taxRecord.taxType === "IGST") {
      igstAmount = taxAmount;
    } else if (taxRecord.taxType === "GST") {
      cgstAmount = round2(taxAmount / 2);
      sgstAmount = round2(taxAmount - cgstAmount);
    }

    return {
      taxId: taxRecord.id || null,
      taxCode: taxRecord.taxCode || null,
      taxName: taxRecord.taxName || `Tax (${rate}%)`,
      taxType: taxRecord.taxType || "GST",
      taxRate: round2(rate),
      calculationMode: mode,
      taxableAmount,
      taxAmount,
      cgstAmount,
      sgstAmount,
      igstAmount,
      totalAmount
    };
  }
}

export default new TaxMasterService();

import crypto from "crypto";
import { Op, QueryTypes } from "sequelize";
import { sequelize } from "../database/db.js";
import {
  AttendanceSettings,
  ClientCompanyMaster,
  ClientCompanyUser,
  ClientCompanyUserGroup,
  ClientCompanyUserGroupPermission,
  ClientCompanyUserPermission,
  ClientCompanyUserBranchAccess,
  ClientCompanyUserBranchPermission,
  CompanyMasterRight,
  GlobalMenuMaster,
  GymBranchMaster,
  GymMaster,
  GymUser,
  Plan
} from "../models/index.js";
import {
  BillingInvoice,
  PaymentReceipt
} from "../models/financial_management_schema.js";
import ErrorHandler from "../middlewares/errorMiddlewares.js";
import branchContextService from "./branchContextService.js";
import { assertPlanQuota } from "./companySubscriptionService.js";

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

class BranchMasterService {
  async listBranches(companyId, req) {
    const cid = Number(companyId);
    if (!cid) throw new ErrorHandler("Company ID is required.", 400);

    await branchContextService.ensureDefaultMainBranch(cid);

    const isOwnerOrAdmin = Boolean(req.user?.isCompanyOwner || req.user?.isSuperAdmin || req.user?.role === "Admin");
    let branchWhere = { companyId: cid };

    if (!isOwnerOrAdmin && req.isClientCompanyUser) {
      const assignedIds = (req.branchContext?.allowedBranchIds || []).map(Number);
      if (assignedIds.length === 0) {
        return [];
      }
      branchWhere.id = { [Op.in]: assignedIds };
    }

    const branches = await GymBranchMaster.findAll({
      where: branchWhere,
      include: [
        {
          model: ClientCompanyUser,
          as: "manager",
          attributes: ["id", "name", "email", "phone"],
          required: false
        }
      ],
      order: [["isMainBranch", "DESC"], ["id", "ASC"]]
    });

    if (branches.length === 0) return [];

    const branchIds = branches.map(b => b.id);
    const [memberCounts, staffCounts, planCounts, monthCollections] = await Promise.all([
      sequelize.query(
        `SELECT branch_id, COUNT(*)::INT AS cnt FROM gym_user WHERE gym_id = :cid AND branch_id IN (:branchIds) AND status = 'active' GROUP BY branch_id`,
        { replacements: { cid, branchIds }, type: QueryTypes.SELECT }
      ),
      sequelize.query(
        `SELECT branch_id, COUNT(*)::INT AS cnt FROM client_company_user_branch_access WHERE company_id = :cid AND branch_id IN (:branchIds) AND is_active = true GROUP BY branch_id`,
        { replacements: { cid, branchIds }, type: QueryTypes.SELECT }
      ),
      sequelize.query(
        `SELECT branch_id, COUNT(*)::INT AS cnt FROM plans WHERE "gymId" = :cid AND branch_id IN (:branchIds) AND "isActive" = true GROUP BY branch_id`,
        { replacements: { cid, branchIds }, type: QueryTypes.SELECT }
      ),
      sequelize.query(
        `SELECT branch_id, COALESCE(SUM(amount), 0)::NUMERIC AS total FROM payment_receipts WHERE gym_id = :cid AND branch_id IN (:branchIds) AND status = 'CONFIRMED' AND DATE_TRUNC('month', paid_at) = DATE_TRUNC('month', CURRENT_TIMESTAMP) GROUP BY branch_id`,
        { replacements: { cid, branchIds }, type: QueryTypes.SELECT }
      )
    ]);

    const mapCount = (rows, key = "cnt") => {
      const m = new Map();
      rows.forEach(r => m.set(Number(r.branch_id), Number(r[key] || 0)));
      return m;
    };

    const mMap = mapCount(memberCounts);
    const sMap = mapCount(staffCounts);
    const pMap = mapCount(planCounts);
    const cMap = mapCount(monthCollections, "total");

    return branches.map(b => {
      const json = b.toJSON();
      return {
        ...json,
        activeMembersCount: mMap.get(b.id) || 0,
        staffCount: sMap.get(b.id) || 0,
        plansCount: pMap.get(b.id) || 0,
        monthlyCollection: cMap.get(b.id) || 0
      };
    });
  }

  async getBranchById(companyId, branchId, req) {
    const cid = Number(companyId);
    const bid = Number(branchId);
    await branchContextService.assertUserCanAccessBranch(req, bid);

    const branch = await GymBranchMaster.findOne({
      where: { id: bid, companyId: cid },
      include: [
        {
          model: ClientCompanyUser,
          as: "manager",
          attributes: ["id", "name", "email", "phone"],
          required: false
        }
      ]
    });
    if (!branch) throw new ErrorHandler("Branch not found.", 404);

    const [staffRows, activeMembersCount, plansCount] = await Promise.all([
      ClientCompanyUserBranchAccess.findAll({
        where: { companyId: cid, branchId: bid, isActive: true },
        include: [
          { model: ClientCompanyUser, as: "user", attributes: ["id", "name", "email", "phone", "isCompanyOwner", "groupId", "status"] },
          { model: ClientCompanyUserGroup, as: "branchGroup", attributes: ["id", "group_name"], required: false }
        ]
      }),
      GymUser.count({ where: { gymId: cid, branchId: bid, status: "active" } }),
      Plan.count({ where: { gymId: cid, branchId: bid, isActive: true } })
    ]);

    return {
      ...branch.toJSON(),
      activeMembersCount,
      plansCount,
      staff: staffRows.map(s => ({
        userId: s.userId,
        name: s.user?.name,
        email: s.user?.email,
        phone: s.user?.phone,
        isCompanyOwner: s.user?.isCompanyOwner,
        isDefault: s.isDefault,
        branchGroupId: s.branchGroupId,
        branchGroupName: s.branchGroup?.group_name || null
      }))
    };
  }

  async _generateUniqueBranchCode(companyId, preferredCode, transaction) {
    if (preferredCode && String(preferredCode).trim()) {
      const clean = String(preferredCode).trim().toUpperCase().replace(/\s+/g, "-").slice(0, 40);
      const dup = await GymBranchMaster.findOne({ where: { companyId, branchCode: clean }, transaction });
      if (dup) throw new ErrorHandler(`Branch code '${clean}' is already used in your company.`, 409);
      return clean;
    }

    const total = await GymBranchMaster.count({ where: { companyId }, transaction });
    let seq = total + 1;
    for (let attempt = 0; attempt < 25; attempt++) {
      const candidate = `BR-${String(seq).padStart(2, "0")}`;
      const dup = await GymBranchMaster.findOne({ where: { companyId, branchCode: candidate }, transaction });
      if (!dup) return candidate;
      seq++;
    }
    return `BR-${Date.now().toString().slice(-5)}`;
  }

  async createBranch(companyId, payload, actorUser) {
    const cid = Number(companyId);
    if (!cid) throw new ErrorHandler("Company ID is required.", 400);

    const branchName = String(payload.branchName || payload.name || "").trim();
    const city = String(payload.city || "").trim();
    if (!branchName) throw new ErrorHandler("Branch name is required.", 400);
    if (!city) throw new ErrorHandler("City is required.", 400);

    const gstin = payload.gstin ? String(payload.gstin).trim().toUpperCase() : null;
    if (gstin && !GSTIN_REGEX.test(gstin)) {
      throw new ErrorHandler("Invalid GSTIN format. Expected 15-character GSTIN.", 400);
    }

    if (payload.managerUserId) {
      const mgr = await ClientCompanyUser.findOne({ where: { id: Number(payload.managerUserId), companyId: cid } });
      if (!mgr) throw new ErrorHandler("Selected branch manager does not belong to your company.", 400);
    }

    await branchContextService.ensureDefaultMainBranch(cid);

    if (!actorUser?.isSuperAdmin && actorUser?.role !== "Admin") {
      await assertPlanQuota(cid, "branches");
    }

    const created = await sequelize.transaction(async (t) => {
      const company = await ClientCompanyMaster.findByPk(cid, { transaction: t });
      if (!company) throw new ErrorHandler("Company not found.", 404);

      let gymMaster = await GymMaster.findByPk(cid, { transaction: t });
      if (!gymMaster) {
        gymMaster = await GymMaster.create({
          id: cid,
          gymCode: `GYM_${cid}`,
          gymName: company.name,
          email: company.email,
          phone: company.mobile_no,
          status: "active"
        }, { transaction: t });
      }

      const branchCode = await this._generateUniqueBranchCode(cid, payload.branchCode || payload.code, t);
      const invoicePrefix = payload.invoicePrefix
        ? String(payload.invoicePrefix).trim().toUpperCase().slice(0, 15)
        : branchCode.replace(/[^A-Z0-9]/g, "").slice(0, 8);

      const branch = await GymBranchMaster.create({
        gymId: cid,
        companyId: cid,
        branchCode,
        branchName,
        isMainBranch: false,
        managerUserId: payload.managerUserId ? Number(payload.managerUserId) : null,
        address: String(payload.address || "").trim(),
        city,
        state: payload.state ? String(payload.state).trim() : null,
        country: payload.country ? String(payload.country).trim() : "India",
        pincode: payload.pincode ? String(payload.pincode).trim() : null,
        latitude: payload.latitude !== undefined && payload.latitude !== "" ? Number(payload.latitude) : null,
        longitude: payload.longitude !== undefined && payload.longitude !== "" ? Number(payload.longitude) : null,
        phone: payload.phone ? String(payload.phone).trim() : null,
        contactEmail: payload.contactEmail ? String(payload.contactEmail).trim().toLowerCase() : null,
        gstin,
        invoicePrefix,
        timezone: payload.timezone ? String(payload.timezone).trim() : "Asia/Kolkata",
        capacity: payload.capacity ? Math.max(1, parseInt(payload.capacity, 10)) : 50,
        openTime: payload.openTime || "06:00",
        closeTime: payload.closeTime || "22:00",
        status: payload.status === "inactive" ? "inactive" : "active",
        createdBy: actorUser?.id || null
      }, { transaction: t });

      // Provision isolated AttendanceSettings for the new branch so QR & rules work out-of-the-box
      await AttendanceSettings.create({
        gymId: cid,
        branchId: branch.id,
        timezone: branch.timezone || "Asia/Kolkata",
        openingTime: branch.openTime || "06:00",
        closingTime: branch.closeTime || "22:00",
        restrictCheckinToWorkingHours: true,
        qrEnabled: true,
        qrValidScope: "this_branch",
        qrSecretKey: crypto.randomBytes(16).toString("hex"),
        preventMultipleOpenSessions: true,
        autoCheckOut: false,
        autoCheckOutHours: 2,
        showSuccessMessage: true,
        defaultAttendanceMethod: "Manual",
        defaultAttendanceStatus: "present",
        requireActiveMembership: true,
        lateAfterMinutes: 15,
        allowManualPastDate: true,
        maxManualBackdateDays: 3,
        requireManualRemarks: false,
        notifyMemberOnCheckin: true,
        sendDailySummary: false,
        notifyAdminOnException: true
      }, { transaction: t });

      // Automatically grant branch access to the assigned manager (and creator if non-owner)
      if (branch.managerUserId) {
        await ClientCompanyUserBranchAccess.findOrCreate({
          where: { companyId: cid, userId: branch.managerUserId, branchId: branch.id },
          defaults: {
            isDefault: false,
            isActive: true,
            assignedBy: actorUser?.id || null
          },
          transaction: t
        });
      }

      return branch;
    });

    await branchContextService.invalidateBranchPermissionCache(cid);
    return created;
  }

  async updateBranch(companyId, branchId, payload, actorUser) {
    const cid = Number(companyId);
    const bid = Number(branchId);

    const branch = await GymBranchMaster.findOne({ where: { id: bid, companyId: cid } });
    if (!branch) throw new ErrorHandler("Branch not found.", 404);

    if (payload.gstin) {
      const cleanGstin = String(payload.gstin).trim().toUpperCase();
      if (!GSTIN_REGEX.test(cleanGstin)) {
        throw new ErrorHandler("Invalid GSTIN format. Expected 15-character GSTIN.", 400);
      }
      branch.gstin = cleanGstin;
    } else if (payload.gstin === "" || payload.gstin === null) {
      branch.gstin = null;
    }

    if (payload.branchCode && String(payload.branchCode).trim().toUpperCase() !== branch.branchCode) {
      const cleanCode = String(payload.branchCode).trim().toUpperCase().replace(/\s+/g, "-").slice(0, 40);
      const dup = await GymBranchMaster.findOne({
        where: { companyId: cid, branchCode: cleanCode, id: { [Op.ne]: bid } }
      });
      if (dup) throw new ErrorHandler(`Branch code '${cleanCode}' is already used in your company.`, 409);
      branch.branchCode = cleanCode;
    }

    if (payload.managerUserId !== undefined) {
      if (payload.managerUserId) {
        const mgr = await ClientCompanyUser.findOne({ where: { id: Number(payload.managerUserId), companyId: cid } });
        if (!mgr) throw new ErrorHandler("Selected branch manager does not belong to your company.", 400);
        branch.managerUserId = mgr.id;
      } else {
        branch.managerUserId = null;
      }
    }

    if (payload.branchName !== undefined || payload.name !== undefined) {
      const cleanName = String(payload.branchName ?? payload.name).trim();
      if (!cleanName) throw new ErrorHandler("Branch name cannot be empty.", 400);
      branch.branchName = cleanName;
    }
    if (payload.address !== undefined) branch.address = String(payload.address || "").trim();
    if (payload.city !== undefined) branch.city = String(payload.city || "").trim();
    if (payload.state !== undefined) branch.state = payload.state ? String(payload.state).trim() : null;
    if (payload.country !== undefined) branch.country = payload.country ? String(payload.country).trim() : "India";
    if (payload.pincode !== undefined) branch.pincode = payload.pincode ? String(payload.pincode).trim() : null;
    if (payload.phone !== undefined) branch.phone = payload.phone ? String(payload.phone).trim() : null;
    if (payload.contactEmail !== undefined) branch.contactEmail = payload.contactEmail ? String(payload.contactEmail).trim().toLowerCase() : null;
    if (payload.invoicePrefix !== undefined) branch.invoicePrefix = payload.invoicePrefix ? String(payload.invoicePrefix).trim().toUpperCase().slice(0, 15) : null;
    if (payload.timezone !== undefined) branch.timezone = payload.timezone || "Asia/Kolkata";
    if (payload.capacity !== undefined) branch.capacity = Math.max(1, parseInt(payload.capacity, 10) || 50);
    if (payload.openTime !== undefined) branch.openTime = payload.openTime || "06:00";
    if (payload.closeTime !== undefined) branch.closeTime = payload.closeTime || "22:00";
    if (payload.latitude !== undefined) branch.latitude = payload.latitude === "" || payload.latitude === null ? null : Number(payload.latitude);
    if (payload.longitude !== undefined) branch.longitude = payload.longitude === "" || payload.longitude === null ? null : Number(payload.longitude);
    if (payload.status !== undefined) {
      if (payload.status === "inactive" && branch.isMainBranch) {
        throw new ErrorHandler("Promote another active branch to Main Branch before deactivating Head Office.", 400);
      }
      branch.status = payload.status === "inactive" ? "inactive" : "active";
    }
    branch.updatedBy = actorUser?.id || null;

    await branch.save();

    if (branch.managerUserId) {
      await ClientCompanyUserBranchAccess.findOrCreate({
        where: { companyId: cid, userId: branch.managerUserId, branchId: branch.id },
        defaults: { isDefault: false, isActive: true, assignedBy: actorUser?.id || null }
      });
    }

    await branchContextService.invalidateBranchPermissionCache(cid);
    return branch;
  }

  async toggleBranchStatus(companyId, branchId, nextStatus, actorUser) {
    const cid = Number(companyId);
    const bid = Number(branchId);

    const branch = await GymBranchMaster.findOne({ where: { id: bid, companyId: cid } });
    if (!branch) throw new ErrorHandler("Branch not found.", 404);

    const resolvedStatus = nextStatus
      ? (nextStatus === "inactive" ? "inactive" : "active")
      : (branch.status === "active" ? "inactive" : "active");

    if (resolvedStatus === "inactive" && branch.isMainBranch) {
      throw new ErrorHandler("Promote another active branch to Main Branch before deactivating Head Office.", 400);
    }

    branch.status = resolvedStatus;
    branch.updatedBy = actorUser?.id || null;
    await branch.save();

    const activeMembersCount = await GymUser.count({ where: { gymId: cid, branchId: bid, status: "active" } });
    await branchContextService.invalidateBranchPermissionCache(cid);

    return { branch, activeMembersCount };
  }

  async setMainBranch(companyId, branchId, actorUser) {
    const cid = Number(companyId);
    const bid = Number(branchId);

    const target = await GymBranchMaster.findOne({ where: { id: bid, companyId: cid } });
    if (!target) throw new ErrorHandler("Branch not found.", 404);
    if (target.status !== "active") {
      throw new ErrorHandler("Activate this branch before setting it as Main Branch.", 400);
    }

    await sequelize.transaction(async (t) => {
      await GymBranchMaster.update(
        { isMainBranch: false, updatedBy: actorUser?.id || null },
        { where: { companyId: cid, isMainBranch: true }, transaction: t }
      );
      target.isMainBranch = true;
      target.updatedBy = actorUser?.id || null;
      await target.save({ transaction: t });
    });

    await branchContextService.invalidateBranchPermissionCache(cid);
    return target;
  }

  async deleteBranch(companyId, branchId) {
    const cid = Number(companyId);
    const bid = Number(branchId);

    const branch = await GymBranchMaster.findOne({ where: { id: bid, companyId: cid } });
    if (!branch) throw new ErrorHandler("Branch not found.", 404);
    if (branch.isMainBranch) {
      throw new ErrorHandler("Main / Head Office branch cannot be deleted.", 400);
    }

    const [activeMembers, invoicesCount, receiptsCount, plansCount] = await Promise.all([
      GymUser.count({ where: { gymId: cid, branchId: bid, status: "active" } }),
      BillingInvoice.count({ where: { gymId: cid, branchId: bid } }),
      PaymentReceipt.count({ where: { gymId: cid, branchId: bid } }),
      Plan.count({ where: { gymId: cid, branchId: bid, isActive: true } })
    ]);

    if (activeMembers > 0 || invoicesCount > 0 || receiptsCount > 0 || plansCount > 0) {
      throw new ErrorHandler(
        `Cannot delete branch with linked records (${activeMembers} active members, ${plansCount} active plans, ${invoicesCount} invoices). Transfer members or deactivate the branch instead.`,
        400
      );
    }

    await sequelize.transaction(async (t) => {
      await ClientCompanyUserBranchPermission.destroy({ where: { companyId: cid, branchId: bid }, transaction: t });
      await ClientCompanyUserBranchAccess.destroy({ where: { companyId: cid, branchId: bid }, transaction: t });
      await AttendanceSettings.destroy({ where: { gymId: cid, branchId: bid }, transaction: t });
      await branch.destroy({ transaction: t });
    });

    await branchContextService.invalidateBranchPermissionCache(cid);
    return true;
  }

  /**
   * USER <-> BRANCH ASSIGNMENTS
   */
  async getUserBranchAssignments(companyId, targetUserId) {
    const cid = Number(companyId);
    const uid = Number(targetUserId);

    const user = await ClientCompanyUser.findOne({
      where: { id: uid, companyId: cid },
      attributes: { exclude: ["password"] }
    });
    if (!user) throw new ErrorHandler("Staff user not found.", 404);

    const [branches, accesses, groups, overrideCounts] = await Promise.all([
      GymBranchMaster.findAll({
        where: { companyId: cid },
        order: [["isMainBranch", "DESC"], ["id", "ASC"]]
      }),
      ClientCompanyUserBranchAccess.findAll({
        where: { companyId: cid, userId: uid },
        include: [{ model: ClientCompanyUserGroup, as: "branchGroup", attributes: ["id", "group_name"], required: false }]
      }),
      ClientCompanyUserGroup.findAll({ where: { companyId: cid, status: true }, order: [["id", "ASC"]] }),
      sequelize.query(
        `SELECT branch_id, COUNT(*)::INT AS cnt FROM client_company_user_branch_permission WHERE company_id = :cid AND user_id = :uid GROUP BY branch_id`,
        { replacements: { cid, uid }, type: QueryTypes.SELECT }
      )
    ]);

    const accessMap = new Map();
    accesses.forEach(a => accessMap.set(Number(a.branchId), a));

    const overrideMap = new Map();
    overrideCounts.forEach(o => overrideMap.set(Number(o.branch_id), Number(o.cnt || 0)));

    const branchList = branches.map(b => {
      const acc = accessMap.get(b.id);
      return {
        branchId: b.id,
        branchCode: b.branchCode,
        branchName: b.branchName,
        city: b.city,
        isMainBranch: b.isMainBranch,
        branchStatus: b.status,
        assigned: user.isCompanyOwner ? true : Boolean(acc && acc.isActive),
        isDefault: Boolean(acc?.isDefault || (user.isCompanyOwner && b.isMainBranch)),
        branchGroupId: acc?.branchGroupId || null,
        branchGroupName: acc?.branchGroup?.group_name || null,
        overrideCount: overrideMap.get(b.id) || 0
      };
    });

    return {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        groupId: user.groupId,
        isCompanyOwner: user.isCompanyOwner
      },
      groups,
      branches: branchList
    };
  }

  async saveUserBranchAssignments(companyId, targetUserId, assignments, actorUser) {
    const cid = Number(companyId);
    const uid = Number(targetUserId);

    const user = await ClientCompanyUser.findOne({ where: { id: uid, companyId: cid } });
    if (!user) throw new ErrorHandler("Staff user not found.", 404);
    if (user.isCompanyOwner) {
      throw new ErrorHandler("Company owner automatically has access to all company branches.", 400);
    }

    if (!Array.isArray(assignments) || assignments.length === 0) {
      throw new ErrorHandler("At least one branch must be assigned to the staff user.", 400);
    }

    // Deduplicate and normalize assignments
    const normalizedMap = new Map();
    for (const raw of assignments) {
      const bid = Number(raw.branchId || raw.id);
      if (!bid || isNaN(bid)) continue;
      normalizedMap.set(bid, {
        branchId: bid,
        isDefault: Boolean(raw.isDefault),
        branchGroupId: raw.branchGroupId ? Number(raw.branchGroupId) : null
      });
    }
    const cleanList = Array.from(normalizedMap.values());
    if (cleanList.length === 0) {
      throw new ErrorHandler("At least one valid branch assignment is required.", 400);
    }

    // Validate branches & groups belong to company
    const targetBranchIds = cleanList.map(c => c.branchId);
    const validBranches = await GymBranchMaster.findAll({
      where: { companyId: cid, id: { [Op.in]: targetBranchIds } }
    });
    if (validBranches.length !== targetBranchIds.length) {
      throw new ErrorHandler("One or more selected branches do not belong to your company.", 400);
    }

    // Privilege escalation prevention: non-owner managers can only assign branches they access
    if (actorUser && !actorUser.isCompanyOwner && !actorUser.isSuperAdmin && actorUser.role !== "Admin") {
      const actorAccess = await ClientCompanyUserBranchAccess.findAll({
        where: { companyId: cid, userId: actorUser.id, isActive: true }
      });
      const actorAllowed = new Set(actorAccess.map(a => Number(a.branchId)));
      const unauthorized = targetBranchIds.filter(id => !actorAllowed.has(id));
      if (unauthorized.length > 0) {
        throw new ErrorHandler("Access denied: You can only assign branches that you have access to.", 403);
      }
    }

    const groupIds = cleanList.map(c => c.branchGroupId).filter(Boolean);
    if (groupIds.length > 0) {
      const validGroups = await ClientCompanyUserGroup.findAll({
        where: { companyId: cid, id: { [Op.in]: groupIds } }
      });
      if (validGroups.length !== new Set(groupIds).size) {
        throw new ErrorHandler("One or more selected roles do not belong to your company.", 400);
      }
    }

    // Ensure exactly one default branch
    let defaultIdx = cleanList.findIndex(c => c.isDefault);
    if (defaultIdx === -1) defaultIdx = 0;
    cleanList.forEach((c, idx) => { c.isDefault = idx === defaultIdx; });

    await sequelize.transaction(async (t) => {
      // Remove access + menu overrides for unassigned branches
      const existing = await ClientCompanyUserBranchAccess.findAll({
        where: { companyId: cid, userId: uid },
        transaction: t
      });
      const keepSet = new Set(targetBranchIds);
      const removedIds = existing.map(e => Number(e.branchId)).filter(id => !keepSet.has(id));

      if (removedIds.length > 0) {
        await ClientCompanyUserBranchPermission.destroy({
          where: { companyId: cid, userId: uid, branchId: { [Op.in]: removedIds } },
          transaction: t
        });
        await ClientCompanyUserBranchAccess.destroy({
          where: { companyId: cid, userId: uid, branchId: { [Op.in]: removedIds } },
          transaction: t
        });
      }

      for (const item of cleanList) {
        const [record, created] = await ClientCompanyUserBranchAccess.findOrCreate({
          where: { companyId: cid, userId: uid, branchId: item.branchId },
          defaults: {
            branchGroupId: item.branchGroupId,
            isDefault: item.isDefault,
            isActive: true,
            assignedBy: actorUser?.id || null
          },
          transaction: t
        });
        if (!created) {
          record.branchGroupId = item.branchGroupId;
          record.isDefault = item.isDefault;
          record.isActive = true;
          record.assignedBy = actorUser?.id || record.assignedBy;
          await record.save({ transaction: t });
        }
      }
    });

    await branchContextService.invalidateBranchPermissionCache(cid, uid);
    return await this.getUserBranchAssignments(cid, uid);
  }

  /**
   * PER-BRANCH MENU PERMISSIONS MATRIX
   */
  async getUserBranchRightsMatrix(companyId, targetUserId, branchId) {
    const cid = Number(companyId);
    const uid = Number(targetUserId);
    const bid = Number(branchId);

    const [user, branch] = await Promise.all([
      ClientCompanyUser.findOne({ where: { id: uid, companyId: cid }, attributes: { exclude: ["password"] } }),
      GymBranchMaster.findOne({ where: { id: bid, companyId: cid } })
    ]);
    if (!user) throw new ErrorHandler("Staff user not found.", 404);
    if (!branch) throw new ErrorHandler("Branch not found.", 404);

    const [branchAccess, userGlobalGroup, companyRights, companyGroupPerms, userGlobalPerms, branchOverrides, menus] = await Promise.all([
      ClientCompanyUserBranchAccess.findOne({
        where: { companyId: cid, userId: uid, branchId: bid },
        include: [{ model: ClientCompanyUserGroup, as: "branchGroup", required: false }]
      }),
      user.groupId ? ClientCompanyUserGroup.findByPk(user.groupId) : null,
      CompanyMasterRight.findAll({ where: { company_id: cid }, raw: true }),
      user.groupId
        ? ClientCompanyUserGroupPermission.findAll({ where: { groupId: user.groupId, companyId: cid }, raw: true })
        : [],
      ClientCompanyUserPermission.findAll({ where: { userId: uid, companyId: cid }, raw: true }),
      ClientCompanyUserBranchPermission.findAll({ where: { companyId: cid, userId: uid, branchId: bid }, raw: true }),
      GlobalMenuMaster.findAll({ where: { isClientMenu: true, isActive: true }, order: [["sort_order", "ASC"], ["id", "ASC"]] })
    ]);

    const branchGroupId = branchAccess?.branchGroupId || null;
    const branchGroupPerms = branchGroupId
      ? await ClientCompanyUserGroupPermission.findAll({ where: { groupId: branchGroupId, companyId: cid }, raw: true })
      : [];

    const toMap = (rows, key = "page_id") => {
      const m = new Map();
      rows.forEach(r => m.set(Number(r[key] || r.pageId), r));
      return m;
    };

    const companyMap = toMap(companyRights, "page_id");
    const cgMap = toMap(companyGroupPerms);
    const ugMap = toMap(userGlobalPerms);
    const bgMap = toMap(branchGroupPerms);
    const buMap = toMap(branchOverrides);

    const extractFlags = (r) => ({
      viewRight: Boolean(r.viewRight ?? r.view_right),
      addRight: Boolean(r.addRight ?? r.add_right),
      editRight: Boolean(r.editRight ?? r.edit_right),
      deleteRight: Boolean(r.deleteRight ?? r.delete_right),
      excelRight: Boolean(r.excelRight ?? r.excel_right)
    });

    const clampByCompany = (flags, cr) => {
      if (companyRights.length === 0) return flags;
      return {
        viewRight: flags.viewRight && Boolean(cr?.view_right),
        addRight: flags.addRight && Boolean(cr?.add_right),
        editRight: flags.editRight && Boolean(cr?.edit_right),
        deleteRight: flags.deleteRight && Boolean(cr?.delete_right),
        excelRight: flags.excelRight && Boolean(cr?.excel_right)
      };
    };

    const matrix = menus.map(m => {
      const cr = companyMap.get(m.id);
      const cg = cgMap.get(m.id);
      const ug = ugMap.get(m.id);
      const bg = bgMap.get(m.id);
      const bu = buMap.get(m.id);

      const companyAllowed = companyRights.length === 0 || Boolean(cr?.view_right);

      let inheritedSource = "NONE";
      let inheritedRaw = { viewRight: false, addRight: false, editRight: false, deleteRight: false, excelRight: false };

      if (branchGroupId) {
        inheritedSource = "BRANCH_GROUP";
        if (bg) inheritedRaw = extractFlags(bg);
      } else if (ug) {
        inheritedSource = "USER_OVERRIDE";
        inheritedRaw = extractFlags(ug);
      } else if (cg) {
        inheritedSource = "COMPANY_GROUP";
        inheritedRaw = extractFlags(cg);
      }

      const inheritedRights = clampByCompany(inheritedRaw, cr);
      const branchOverrideRights = bu ? extractFlags(bu) : null;
      const effectiveRights = user.isCompanyOwner
        ? clampByCompany({ viewRight: true, addRight: true, editRight: true, deleteRight: true, excelRight: true }, cr)
        : clampByCompany(branchOverrideRights || inheritedRaw, cr);

      return {
        pageId: m.id,
        parentId: m.parentId,
        menuCode: m.menuCode,
        menuName: m.menuName,
        menuLabel: m.menuLabel || m.menuName,
        route: m.route,
        icon: m.icon,
        hasBranchOverride: Boolean(bu),
        source: user.isCompanyOwner ? "COMPANY_OWNER" : (bu ? "BRANCH_OVERRIDE" : inheritedSource),
        inheritedRights,
        branchOverrideRights,
        effectiveRights,
        companyAllowed
      };
    });

    return {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        groupId: user.groupId,
        groupName: userGlobalGroup?.group_name || null,
        isCompanyOwner: user.isCompanyOwner
      },
      branch: {
        id: branch.id,
        branchCode: branch.branchCode,
        branchName: branch.branchName,
        city: branch.city,
        isMainBranch: branch.isMainBranch
      },
      assignment: {
        assigned: user.isCompanyOwner ? true : Boolean(branchAccess && branchAccess.isActive),
        isDefault: Boolean(branchAccess?.isDefault),
        branchGroupId: branchAccess?.branchGroupId || null,
        branchGroupName: branchAccess?.branchGroup?.group_name || null
      },
      rights: matrix
    };
  }

  async saveUserBranchRights(companyId, targetUserId, branchId, payload, actorUser) {
    const cid = Number(companyId);
    const uid = Number(targetUserId);
    const bid = Number(branchId);

    const [user, branch] = await Promise.all([
      ClientCompanyUser.findOne({ where: { id: uid, companyId: cid } }),
      GymBranchMaster.findOne({ where: { id: bid, companyId: cid } })
    ]);
    if (!user) throw new ErrorHandler("Staff user not found.", 404);
    if (!branch) throw new ErrorHandler("Branch not found.", 404);
    if (user.isCompanyOwner) {
      throw new ErrorHandler("Company owner already holds full rights across all branches.", 400);
    }

    const { branchGroupId, isDefault, grantAccess = true, rights } = payload || {};

    if (branchGroupId) {
      const grp = await ClientCompanyUserGroup.findOne({ where: { id: Number(branchGroupId), companyId: cid } });
      if (!grp) throw new ErrorHandler("Selected branch role group does not belong to your company.", 400);
    }

    await sequelize.transaction(async (t) => {
      if (grantAccess) {
        const [access, created] = await ClientCompanyUserBranchAccess.findOrCreate({
          where: { companyId: cid, userId: uid, branchId: bid },
          defaults: {
            branchGroupId: branchGroupId ? Number(branchGroupId) : null,
            isDefault: Boolean(isDefault),
            isActive: true,
            assignedBy: actorUser?.id || null
          },
          transaction: t
        });

        if (!created) {
          if (branchGroupId !== undefined) {
            access.branchGroupId = branchGroupId ? Number(branchGroupId) : null;
          }
          if (isDefault !== undefined) {
            access.isDefault = Boolean(isDefault);
          }
          access.isActive = true;
          await access.save({ transaction: t });
        }

        if (isDefault === true) {
          await ClientCompanyUserBranchAccess.update(
            { isDefault: false },
            { where: { companyId: cid, userId: uid, branchId: { [Op.ne]: bid } }, transaction: t }
          );
        }
      } else {
        await ClientCompanyUserBranchAccess.update(
          { isActive: false, isDefault: false },
          { where: { companyId: cid, userId: uid, branchId: bid }, transaction: t }
        );
      }

      if (Array.isArray(rights)) {
        for (const item of rights) {
          const pageId = Number(item.pageId || item.page_id);
          if (!pageId) continue;

          // Validate view-before-action consistency
          const addRight = Boolean(item.addRight ?? item.add_right ?? item.add);
          const editRight = Boolean(item.editRight ?? item.edit_right ?? item.edit);
          const deleteRight = Boolean(item.deleteRight ?? item.delete_right ?? item.delete);
          const excelRight = Boolean(item.excelRight ?? item.excel_right ?? item.excel);
          const viewRight = Boolean(item.viewRight ?? item.view_right ?? item.view) || addRight || editRight || deleteRight || excelRight;

          const existing = await ClientCompanyUserBranchPermission.findOne({
            where: { companyId: cid, userId: uid, branchId: bid, pageId },
            transaction: t
          });

          if (existing) {
            existing.viewRight = viewRight;
            existing.addRight = addRight;
            existing.editRight = editRight;
            existing.deleteRight = deleteRight;
            existing.excelRight = excelRight;
            existing.updatedBy = actorUser?.id || null;
            await existing.save({ transaction: t });
          } else {
            await ClientCompanyUserBranchPermission.create({
              companyId: cid,
              userId: uid,
              branchId: bid,
              pageId,
              viewRight,
              addRight,
              editRight,
              deleteRight,
              excelRight,
              createdBy: actorUser?.id || null,
              updatedBy: actorUser?.id || null
            }, { transaction: t });
          }
        }
      }
    });

    await branchContextService.invalidateBranchPermissionCache(cid, uid, bid);
    return await this.getUserBranchRightsMatrix(cid, uid, bid);
  }

  async resetUserBranchRights(companyId, targetUserId, branchId) {
    const cid = Number(companyId);
    const uid = Number(targetUserId);
    const bid = Number(branchId);

    await ClientCompanyUserBranchPermission.destroy({
      where: { companyId: cid, userId: uid, branchId: bid }
    });

    await branchContextService.invalidateBranchPermissionCache(cid, uid, bid);
    return await this.getUserBranchRightsMatrix(cid, uid, bid);
  }

  async copyUserBranchRights(companyId, targetUserId, targetBranchId, sourceBranchId, actorUser) {
    const cid = Number(companyId);
    const uid = Number(targetUserId);
    const srcBid = Number(sourceBranchId);
    const dstBid = Number(targetBranchId);

    if (!srcBid || srcBid === dstBid) {
      throw new ErrorHandler("Choose a different source branch to copy permissions from.", 400);
    }

    const [srcAccess, srcPerms] = await Promise.all([
      ClientCompanyUserBranchAccess.findOne({ where: { companyId: cid, userId: uid, branchId: srcBid } }),
      ClientCompanyUserBranchPermission.findAll({ where: { companyId: cid, userId: uid, branchId: srcBid }, raw: true })
    ]);

    await sequelize.transaction(async (t) => {
      const [dstAccess, created] = await ClientCompanyUserBranchAccess.findOrCreate({
        where: { companyId: cid, userId: uid, branchId: dstBid },
        defaults: {
          branchGroupId: srcAccess?.branchGroupId || null,
          isDefault: false,
          isActive: true,
          assignedBy: actorUser?.id || null
        },
        transaction: t
      });

      if (!created) {
        dstAccess.branchGroupId = srcAccess?.branchGroupId || null;
        dstAccess.isActive = true;
        await dstAccess.save({ transaction: t });
      }

      await ClientCompanyUserBranchPermission.destroy({
        where: { companyId: cid, userId: uid, branchId: dstBid },
        transaction: t
      });

      if (srcPerms.length > 0) {
        await ClientCompanyUserBranchPermission.bulkCreate(
          srcPerms.map(p => ({
            companyId: cid,
            userId: uid,
            branchId: dstBid,
            pageId: p.pageId || p.page_id,
            viewRight: Boolean(p.viewRight ?? p.view_right),
            addRight: Boolean(p.addRight ?? p.add_right),
            editRight: Boolean(p.editRight ?? p.edit_right),
            deleteRight: Boolean(p.deleteRight ?? p.delete_right),
            excelRight: Boolean(p.excelRight ?? p.excel_right),
            createdBy: actorUser?.id || null,
            updatedBy: actorUser?.id || null
          })),
          { transaction: t }
        );
      }
    });

    await branchContextService.invalidateBranchPermissionCache(cid, uid, dstBid);
    return await this.getUserBranchRightsMatrix(cid, uid, dstBid);
  }
}

export default new BranchMasterService();

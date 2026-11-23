import { Op } from "sequelize";
import {
  ClientCompanyMaster,
  ClientCompanyUser,
  ClientCompanyUserGroup,
  ClientCompanyUserGroupPermission,
  ClientCompanyUserPermission,
  ClientCompanyUserBranchAccess,
  ClientCompanyUserBranchPermission,
  CompanyMasterRight,
  GlobalMenuMaster,
  GymMaster,
  GymBranchMaster
} from "../models/index.js";
import ErrorHandler from "../middlewares/errorMiddlewares.js";
import redisService from "./redisService.js";

const MENU_CACHE_TTL_SECONDS = 300;

const normalizeBranchDto = (branch, accessRow = null) => {
  if (!branch) return null;
  const plain = typeof branch.toJSON === "function" ? branch.toJSON() : branch;
  const group = accessRow?.branchGroup || accessRow?.ClientCompanyUserGroup || null;

  return {
    id: plain.id,
    branchId: plain.id,
    companyId: plain.companyId || plain.company_id || plain.gymId || plain.gym_id,
    gymId: plain.gymId || plain.gym_id || plain.companyId || plain.company_id,
    branchCode: plain.branchCode || plain.branch_code,
    code: plain.branchCode || plain.branch_code,
    branchName: plain.branchName || plain.branch_name,
    name: plain.branchName || plain.branch_name,
    isMainBranch: Boolean(plain.isMainBranch ?? plain.is_main_branch),
    managerUserId: plain.managerUserId ?? plain.manager_user_id ?? null,
    address: plain.address || "",
    city: plain.city || "",
    state: plain.state || "",
    country: plain.country || "India",
    pincode: plain.pincode || "",
    phone: plain.phone || "",
    contactEmail: plain.contactEmail || plain.contact_email || "",
    gstin: plain.gstin || "",
    invoicePrefix: plain.invoicePrefix || plain.invoice_prefix || "",
    timezone: plain.timezone || "Asia/Kolkata",
    capacity: plain.capacity ?? 50,
    openTime: plain.openTime || plain.open_time || "06:00",
    closeTime: plain.closeTime || plain.close_time || "22:00",
    status: plain.status || "active",
    isDefault: accessRow ? Boolean(accessRow.isDefault ?? accessRow.is_default) : Boolean(plain.isMainBranch ?? plain.is_main_branch),
    branchGroupId: accessRow ? (accessRow.branchGroupId ?? accessRow.branch_group_id ?? null) : null,
    branchGroupName: group?.group_name || null
  };
};

class BranchContextService {
  /**
   * Ensures a company always has a gym_master mirror and at least one Head Office branch.
   */
  async ensureDefaultMainBranch(companyId, transaction = null) {
    const cid = Number(companyId);
    if (!cid) return null;

    let mainBranch = await GymBranchMaster.findOne({
      where: { companyId: cid, isMainBranch: true },
      transaction
    });
    if (mainBranch) return mainBranch;

    const existingAny = await GymBranchMaster.findOne({
      where: {
        [Op.or]: [{ companyId: cid }, { gymId: cid }]
      },
      order: [["id", "ASC"]],
      transaction
    });

    if (existingAny) {
      if (!existingAny.companyId) existingAny.companyId = cid;
      existingAny.isMainBranch = true;
      await existingAny.save({ transaction });
      return existingAny;
    }

    const company = await ClientCompanyMaster.findByPk(cid, { transaction });
    if (!company) return null;

    // Guarantee gym_master record exists for FK compatibility
    let gymMaster = await GymMaster.findByPk(cid, { transaction });
    if (!gymMaster) {
      gymMaster = await GymMaster.create({
        id: cid,
        gymCode: `GYM_${cid}`,
        gymName: company.name || `Company ${cid}`,
        email: company.email || null,
        phone: company.mobile_no || null,
        status: company.status ? "active" : "inactive"
      }, { transaction });
    }

    mainBranch = await GymBranchMaster.create({
      gymId: cid,
      companyId: cid,
      branchCode: "HQ-01",
      branchName: `${company.name || "Facility"} - Head Office`,
      isMainBranch: true,
      address: company.address && String(company.address).trim() ? company.address.trim() : "Main Facility",
      phone: company.mobile_no || null,
      contactEmail: company.email || null,
      capacity: 100,
      openTime: "06:00",
      closeTime: "22:00",
      invoicePrefix: "HQ",
      timezone: "Asia/Kolkata",
      status: "active"
    }, { transaction });

    return mainBranch;
  }

  /**
   * Resolve accessible branches and active branch selection for a logged-in ClientCompanyUser.
   */
  async resolveClientUserBranchContext(clientUser, requestedBranchRaw = null, { allowFallback = false } = {}) {
    if (!clientUser || !clientUser.companyId) {
      return {
        companyId: null,
        availableBranches: [],
        allowedBranchIds: [],
        activeBranchId: null,
        activeBranch: null,
        mode: "NONE",
        canAccessAllBranches: false,
        hasBranchAccess: false
      };
    }

    const companyId = Number(clientUser.companyId);
    await this.ensureDefaultMainBranch(companyId);

    const normalizedReq = requestedBranchRaw !== undefined && requestedBranchRaw !== null
      ? String(requestedBranchRaw).trim()
      : "";

    if (clientUser.isCompanyOwner) {
      const branches = await GymBranchMaster.findAll({
        where: { companyId, status: "active" },
        order: [["isMainBranch", "DESC"], ["id", "ASC"]]
      });

      const availableBranches = branches.map(b => normalizeBranchDto(b));
      const allowedBranchIds = availableBranches.map(b => Number(b.id));

      if (normalizedReq.toUpperCase() === "ALL") {
        return {
          companyId,
          availableBranches,
          allowedBranchIds,
          activeBranchId: "ALL",
          activeBranch: null,
          mode: "ALL",
          canAccessAllBranches: true,
          hasBranchAccess: true
        };
      }

      if (normalizedReq && !isNaN(Number(normalizedReq))) {
        const reqId = Number(normalizedReq);
        const matched = availableBranches.find(b => Number(b.id) === reqId);
        if (matched) {
          return {
            companyId,
            availableBranches,
            allowedBranchIds,
            activeBranchId: matched.id,
            activeBranch: matched,
            mode: "SINGLE",
            canAccessAllBranches: true,
            hasBranchAccess: true
          };
        }

        if (!allowFallback) {
          const inactiveOrOther = await GymBranchMaster.findOne({ where: { id: reqId, companyId } });
          if (inactiveOrOther) {
            throw new ErrorHandler("Selected branch is inactive. Switch to an active branch.", 403);
          }
          throw new ErrorHandler("Access denied: You do not have access to this branch.", 403);
        }
      }

      const defaultBranch = availableBranches.find(b => b.isMainBranch) || availableBranches[0] || null;
      return {
        companyId,
        availableBranches,
        allowedBranchIds,
        activeBranchId: defaultBranch ? defaultBranch.id : null,
        activeBranch: defaultBranch,
        mode: defaultBranch ? "SINGLE" : "NONE",
        canAccessAllBranches: true,
        hasBranchAccess: Boolean(defaultBranch)
      };
    }

    // Non-owner Staff: load explicit assignments from client_company_user_branch_access
    const accessRows = await ClientCompanyUserBranchAccess.findAll({
      where: { companyId, userId: clientUser.id, isActive: true },
      include: [
        {
          model: GymBranchMaster,
          as: "branch",
          where: { companyId, status: "active" },
          required: true
        },
        {
          model: ClientCompanyUserGroup,
          as: "branchGroup",
          required: false
        }
      ],
      order: [["isDefault", "DESC"], ["branchId", "ASC"]]
    });

    const availableBranches = accessRows.map(row => normalizeBranchDto(row.branch, row));
    const allowedBranchIds = availableBranches.map(b => Number(b.id));

    if (availableBranches.length === 0) {
      return {
        companyId,
        availableBranches: [],
        allowedBranchIds: [],
        activeBranchId: null,
        activeBranch: null,
        mode: "NONE",
        canAccessAllBranches: false,
        hasBranchAccess: false
      };
    }

    if (normalizedReq.toUpperCase() === "ALL") {
      if (!allowFallback) {
        throw new ErrorHandler("Access denied: Consolidated All Branches view is restricted to company owners.", 403);
      }
    } else if (normalizedReq && !isNaN(Number(normalizedReq))) {
      const reqId = Number(normalizedReq);
      const matched = availableBranches.find(b => Number(b.id) === reqId);
      if (matched) {
        return {
          companyId,
          availableBranches,
          allowedBranchIds,
          activeBranchId: matched.id,
          activeBranch: matched,
          mode: "SINGLE",
          canAccessAllBranches: false,
          hasBranchAccess: true
        };
      }
      if (!allowFallback) {
        throw new ErrorHandler("Access denied: You are not authorized to access this branch.", 403);
      }
    }

    const defaultBranch = availableBranches.find(b => b.isDefault) || availableBranches[0];
    return {
      companyId,
      availableBranches,
      allowedBranchIds,
      activeBranchId: defaultBranch.id,
      activeBranch: defaultBranch,
      mode: "SINGLE",
      canAccessAllBranches: false,
      hasBranchAccess: true
    };
  }

  /**
   * Verify that the authenticated user is allowed to operate on targetBranchId.
   */
  async assertUserCanAccessBranch(req, targetBranchId) {
    const branchId = Number(targetBranchId);
    if (!branchId || isNaN(branchId)) {
      throw new ErrorHandler("Valid branch ID is required.", 400);
    }

    if (req.user?.isSuperAdmin || req.user?.role === "Admin") {
      const branch = await GymBranchMaster.findByPk(branchId);
      if (!branch) throw new ErrorHandler("Branch not found.", 404);
      return branch;
    }

    const companyId = Number(req.user?.companyId || req.authContext?.company_id || req.branchContext?.companyId);
    if (!companyId) {
      throw new ErrorHandler("Company context missing for branch access verification.", 403);
    }

    const branch = await GymBranchMaster.findOne({ where: { id: branchId, companyId } });
    if (!branch) {
      throw new ErrorHandler("Access denied: Branch does not belong to your company.", 403);
    }

    if (req.user?.isCompanyOwner || req.authContext?.is_company_owner) {
      return branch;
    }

    if (req.isClientCompanyUser) {
      const access = await ClientCompanyUserBranchAccess.findOne({
        where: { companyId, userId: req.user.id, branchId, isActive: true }
      });
      if (!access) {
        throw new ErrorHandler("Access denied: You do not have permission for this branch.", 403);
      }
      return branch;
    }

    return branch;
  }

  /**
   * Resolve concrete single branch ID for write operations (POST/PUT/DELETE).
   * If Owner is in ALL mode, payload explicitBranchId is mandatory.
   */
  async resolveWriteBranchId(req, explicitBranchId = null, { requireConcreteForAll = true } = {}) {
    const rawExplicit = explicitBranchId !== undefined && explicitBranchId !== null && explicitBranchId !== ""
      ? String(explicitBranchId).trim()
      : "";

    if (rawExplicit && rawExplicit.toUpperCase() !== "ALL") {
      const branch = await this.assertUserCanAccessBranch(req, Number(rawExplicit));
      if (branch.status !== "active" && !req.user?.isSuperAdmin) {
        throw new ErrorHandler("Selected branch is inactive. Choose an active branch.", 400);
      }
      return Number(branch.id);
    }

    const ctx = req.branchContext;
    if (ctx) {
      if (ctx.mode === "NONE") {
        throw new ErrorHandler("No active branch assigned to your account. Contact your company owner.", 403);
      }
      if (ctx.mode === "SINGLE" && ctx.activeBranchId && !isNaN(Number(ctx.activeBranchId))) {
        return Number(ctx.activeBranchId);
      }
      if (ctx.mode === "ALL") {
        if (requireConcreteForAll) {
          throw new ErrorHandler("You are currently in 'All Branches' view. Please select a specific branch for this record.", 400);
        }
        const main = await this.ensureDefaultMainBranch(ctx.companyId);
        return main ? Number(main.id) : null;
      }
    }

    const companyId = req.user?.companyId || req.authContext?.company_id || req.headers["x-gym-id"] || req.body?.gymId || req.query?.gymId;
    if (companyId) {
      const main = await this.ensureDefaultMainBranch(Number(companyId));
      return main ? Number(main.id) : null;
    }

    return null;
  }

  /**
   * Build Sequelize WHERE condition for read queries scoped by active branch.
   */
  async buildBranchWhere(req, { column = "branchId", explicitBranchId = null } = {}) {
    const rawExplicit = explicitBranchId !== undefined && explicitBranchId !== null && explicitBranchId !== ""
      ? String(explicitBranchId).trim()
      : "";

    if (rawExplicit.toUpperCase() === "ALL") {
      if (req.isClientCompanyUser && !req.user?.isCompanyOwner && !req.user?.isSuperAdmin) {
        throw new ErrorHandler("Access denied: Consolidated view across all branches is restricted to company owners.", 403);
      }
      return {};
    }

    if (rawExplicit && !isNaN(Number(rawExplicit))) {
      await this.assertUserCanAccessBranch(req, Number(rawExplicit));
      return { [column]: Number(rawExplicit) };
    }

    const ctx = req.branchContext;
    if (!ctx) return {};

    if (ctx.mode === "NONE") {
      throw new ErrorHandler("No active branch assigned to your account. Please contact your company owner.", 403);
    }

    if (ctx.mode === "SINGLE" && ctx.activeBranchId && !isNaN(Number(ctx.activeBranchId))) {
      return { [column]: Number(ctx.activeBranchId) };
    }

    if (ctx.mode === "ALL") {
      return {};
    }

    return {};
  }

  /**
   * Build parameterized SQL fragment & replacements for raw SQL reports/dashboards.
   */
  async buildBranchSqlFilter(req, { alias = "", column = "branch_id", explicitBranchId = null, paramName = "branchId" } = {}) {
    const whereObj = await this.buildBranchWhere(req, { column: "target", explicitBranchId });
    if (!whereObj.target) {
      return { clause: "", replacements: {} };
    }
    const qualifiedCol = alias ? `${alias}.${column}` : column;
    return {
      clause: ` AND ${qualifiedCol} = :${paramName}`,
      replacements: { [paramName]: Number(whereObj.target) }
    };
  }

  /**
   * Resolve hierarchical sidebar menus and 5-flag effective rights for (user, branchId).
   * Cascade precedence for staff:
   *   1. ClientCompanyUserBranchPermission (userId, branchId, pageId)
   *   2. ClientCompanyUserGroupPermission (branchGroupId, pageId)
   *   3. ClientCompanyUserPermission (userId, pageId)
   *   4. ClientCompanyUserGroupPermission (user.groupId, pageId)
   * Clamped at all times by CompanyMasterRight ceiling.
   */
  async resolveClientUserMenusForBranch(user, company = null, branchId = null) {
    if (!user || !user.companyId) {
      return { authorizedMenus: [], effectiveRights: [] };
    }

    const numericBranchId = branchId && !isNaN(Number(branchId)) ? Number(branchId) : null;
    const cacheKey = `rbac:client:menus:${user.companyId}:${user.id}:${numericBranchId || "ALL"}`;

    try {
      const cached = await redisService.get(cacheKey);
      if (cached && Array.isArray(cached.authorizedMenus)) {
        return cached;
      }
    } catch (_) {
      // Cache optional
    }

    const companyRights = await CompanyMasterRight.findAll({
      where: { company_id: user.companyId },
      raw: true
    });
    const companyRightsMap = new Map();
    companyRights.forEach(cr => companyRightsMap.set(cr.page_id, cr));

    // Fetch company-level role & user overrides
    const companyGroupPerms = user.groupId
      ? await ClientCompanyUserGroupPermission.findAll({
          where: { groupId: user.groupId, companyId: user.companyId },
          raw: true
        })
      : [];
    const companyGroupMap = new Map();
    companyGroupPerms.forEach(p => companyGroupMap.set(p.page_id || p.pageId, p));

    const userGlobalPerms = await ClientCompanyUserPermission.findAll({
      where: { userId: user.id, companyId: user.companyId },
      raw: true
    });
    const userGlobalMap = new Map();
    userGlobalPerms.forEach(p => userGlobalMap.set(p.page_id || p.pageId, p));

    // Fetch branch-level role & user overrides if concrete branchId supplied
    const branchGroupMap = new Map();
    const branchUserOverrideMap = new Map();
    let hasBranchGroupAssigned = false;

    if (!user.isCompanyOwner && numericBranchId) {
      const branchAccess = await ClientCompanyUserBranchAccess.findOne({
        where: { companyId: user.companyId, userId: user.id, branchId: numericBranchId, isActive: true },
        raw: true
      });

      const branchGroupId = branchAccess?.branch_group_id || branchAccess?.branchGroupId || null;
      if (branchGroupId) {
        hasBranchGroupAssigned = true;
        const bgPerms = await ClientCompanyUserGroupPermission.findAll({
          where: { groupId: branchGroupId, companyId: user.companyId },
          raw: true
        });
        bgPerms.forEach(p => branchGroupMap.set(p.page_id || p.pageId, p));
      }

      const buPerms = await ClientCompanyUserBranchPermission.findAll({
        where: { companyId: user.companyId, userId: user.id, branchId: numericBranchId },
        raw: true
      });
      buPerms.forEach(p => branchUserOverrideMap.set(p.page_id || p.pageId, p));
    }

    const allMenus = await GlobalMenuMaster.findAll({
      where: { isActive: true },
      order: [["sort_order", "ASC"], ["id", "ASC"]]
    });

    const authorizedMenus = [];
    const effectiveRights = [];

    allMenus.forEach(m => {
      const cr = companyRightsMap.get(m.id);
      const companyAllowed = companyRights.length === 0 || (cr && Boolean(cr.view_right));

      let canView = false;
      let canAdd = false;
      let canEdit = false;
      let canExcel = false;
      let canDelete = false;
      let permissionSource = "NONE";

      if (user.isCompanyOwner) {
        canView = companyAllowed;
        canAdd = companyAllowed && (companyRights.length === 0 || Boolean(cr?.add_right));
        canEdit = companyAllowed && (companyRights.length === 0 || Boolean(cr?.edit_right));
        canExcel = companyAllowed && (companyRights.length === 0 || Boolean(cr?.excel_right));
        canDelete = companyAllowed && (companyRights.length === 0 || Boolean(cr?.delete_right));
        permissionSource = "COMPANY_OWNER";
      } else {
        const bu = branchUserOverrideMap.get(m.id);
        const bg = branchGroupMap.get(m.id);
        const ug = userGlobalMap.get(m.id);
        const cg = companyGroupMap.get(m.id);

        let picked = null;
        if (bu) {
          picked = bu;
          permissionSource = "BRANCH_OVERRIDE";
        } else if (hasBranchGroupAssigned) {
          picked = bg || null;
          permissionSource = "BRANCH_GROUP";
        } else if (ug) {
          picked = ug;
          permissionSource = "USER_OVERRIDE";
        } else if (cg) {
          picked = cg;
          permissionSource = "COMPANY_GROUP";
        }

        if (picked) {
          canView = Boolean(picked.viewRight ?? picked.view_right);
          canAdd = Boolean(picked.addRight ?? picked.add_right);
          canEdit = Boolean(picked.editRight ?? picked.edit_right);
          canExcel = Boolean(picked.excelRight ?? picked.excel_right);
          canDelete = Boolean(picked.deleteRight ?? picked.delete_right);
        }

        if (companyRights.length > 0) {
          canView = canView && Boolean(cr?.view_right);
          canAdd = canAdd && Boolean(cr?.add_right);
          canEdit = canEdit && Boolean(cr?.edit_right);
          canExcel = canExcel && Boolean(cr?.excel_right);
          canDelete = canDelete && Boolean(cr?.delete_right);
        }
      }

      const rightsObj = {
        pageId: m.id,
        menuCode: m.menuCode,
        viewRight: canView,
        addRight: canAdd,
        editRight: canEdit,
        excelRight: canExcel,
        deleteRight: canDelete,
        source: permissionSource
      };
      effectiveRights.push(rightsObj);

      if (canView) {
        authorizedMenus.push({
          id: m.id,
          parentId: m.parentId,
          menuCode: m.menuCode,
          menuName: m.menuName,
          menuLabel: m.menuLabel || m.menuName,
          route: m.route,
          icon: m.icon,
          menuType: m.menuType,
          sortOrder: m.sortOrder,
          rights: rightsObj
        });
      }
    });

    // Ensure parent menus appear if any child menu has view access even when parent row wasn't explicitly checked
    const authorizedIds = new Set(authorizedMenus.map(m => m.id));
    const allMenuMap = new Map(allMenus.map(m => [m.id, m]));
    authorizedMenus.slice().forEach(m => {
      if (m.parentId && !authorizedIds.has(m.parentId) && allMenuMap.has(m.parentId)) {
        const parentMenu = allMenuMap.get(m.parentId);
        const cr = companyRightsMap.get(parentMenu.id);
        const parentAllowed = companyRights.length === 0 || (cr && Boolean(cr.view_right));
        if (parentAllowed) {
          authorizedIds.add(parentMenu.id);
          authorizedMenus.push({
            id: parentMenu.id,
            parentId: parentMenu.parentId,
            menuCode: parentMenu.menuCode,
            menuName: parentMenu.menuName,
            menuLabel: parentMenu.menuLabel || parentMenu.menuName,
            route: parentMenu.route,
            icon: parentMenu.icon,
            menuType: parentMenu.menuType,
            sortOrder: parentMenu.sortOrder,
            rights: {
              pageId: parentMenu.id,
              menuCode: parentMenu.menuCode,
              viewRight: true,
              addRight: false,
              editRight: false,
              excelRight: false,
              deleteRight: false,
              source: "CHILD_INHERITED"
            }
          });
        }
      }
    });

    authorizedMenus.sort((a, b) => (a.sortOrder - b.sortOrder) || (a.id - b.id));

    const menuMap = new Map();
    const tree = [];
    authorizedMenus.forEach(m => menuMap.set(m.id, { ...m, children: [] }));
    menuMap.forEach(item => {
      if (item.parentId && menuMap.has(item.parentId)) {
        menuMap.get(item.parentId).children.push(item);
      } else {
        tree.push(item);
      }
    });

    const payload = { authorizedMenus: tree, effectiveRights };
    try {
      await redisService.set(cacheKey, payload, MENU_CACHE_TTL_SECONDS);
    } catch (_) {
      // Cache optional
    }

    return payload;
  }

  /**
   * Clear Redis cached menus/rights for a company (optionally narrowed to user/branch).
   */
  async invalidateBranchPermissionCache(companyId, userId = null, branchId = null) {
    if (!companyId) return;
    try {
      if (userId && branchId) {
        await redisService.invalidatePattern(`rbac:client:menus:${companyId}:${userId}:${branchId}`);
      } else if (userId) {
        await redisService.invalidatePattern(`rbac:client:menus:${companyId}:${userId}:*`);
      } else {
        await redisService.invalidatePattern(`rbac:client:menus:${companyId}:*`);
      }
    } catch (_) {
      // Non-fatal
    }
  }
}

export { normalizeBranchDto };
export default new BranchContextService();

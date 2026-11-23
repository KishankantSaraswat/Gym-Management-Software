import { Op } from 'sequelize';
import { sequelize } from '../database/db.js';
import {
  AdminPlan,
  AdminPlanRight,
  ClientCompanyMaster,
  CompanyMasterRight,
  GlobalMenuMaster
} from '../models/index.js';
import ErrorHandler from '../middlewares/errorMiddlewares.js';
import branchContextService from './branchContextService.js';

export const DEFAULT_PLAN_FEATURES = {
  allowMultiBranch: true,
  allowBranchPermissions: true,
  allowDynamicPaymentGateway: true,
  allowFinancialAccounting: true,
  allowWorkoutManagement: true,
  allowCustomBranding: false,
  allowReportsExport: true
};

const normalizeFeatures = (raw) => {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_PLAN_FEATURES };
  return {
    ...DEFAULT_PLAN_FEATURES,
    ...raw
  };
};

const parseNullableLimit = (val) => {
  if (val === undefined || val === null || val === '' || Number(val) < 0) {
    return null;
  }
  const n = parseInt(val, 10);
  return Number.isNaN(n) || n < 0 ? null : n;
};

const round2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

export const computePlanDisplayPricing = (plan) => {
  const base = Number(plan.price || 0);
  const discPct = Math.max(0, Math.min(100, Number(plan.discountPercent || 0)));
  const taxPct = Math.max(0, Number(plan.taxPercent ?? 18));
  const afterDiscount = round2(base - (base * discPct) / 100);
  const isTaxInclusive = Boolean(plan.isTaxInclusive);
  const taxAmount = isTaxInclusive
    ? round2(afterDiscount - afterDiscount / (1 + taxPct / 100))
    : round2((afterDiscount * taxPct) / 100);
  const totalPayable = isTaxInclusive ? afterDiscount : round2(afterDiscount + taxAmount);

  return {
    basePrice: base,
    discountPercent: discPct,
    discountedPrice: afterDiscount,
    taxPercent: taxPct,
    isTaxInclusive,
    taxAmount,
    totalPayable
  };
};

/**
 * List Admin SaaS Plans with live subscriber & menu counts.
 */
export const listAdminPlans = async ({ includeInactive = true, publicOnly = false } = {}) => {
  const where = {};
  if (!includeInactive) where.isActive = true;
  if (publicOnly) {
    where.isActive = true;
    where.isPublic = true;
  }

  const plans = await AdminPlan.findAll({
    where,
    order: [['sortOrder', 'ASC'], ['price', 'ASC'], ['id', 'ASC']]
  });

  if (plans.length === 0) return [];

  const planIds = plans.map((p) => p.id);

  const [subscriberRows, rightsRows] = await Promise.all([
    sequelize.query(
      `SELECT current_plan_id AS plan_id, COUNT(*)::int AS cnt
       FROM client_company_master
       WHERE current_plan_id IN (:planIds)
       GROUP BY current_plan_id`,
      { replacements: { planIds }, type: sequelize.QueryTypes.SELECT }
    ),
    sequelize.query(
      `SELECT admin_plan_id AS plan_id, COUNT(*)::int AS cnt
       FROM admin_plan_rights
       WHERE admin_plan_id IN (:planIds) AND view_right = true
       GROUP BY admin_plan_id`,
      { replacements: { planIds }, type: sequelize.QueryTypes.SELECT }
    )
  ]);

  const subMap = new Map(subscriberRows.map((r) => [Number(r.plan_id), Number(r.cnt)]));
  const rightMap = new Map(rightsRows.map((r) => [Number(r.plan_id), Number(r.cnt)]));

  return plans.map((plan) => {
    const json = plan.toJSON();
    return {
      ...json,
      featuresJson: normalizeFeatures(json.featuresJson),
      pricing: computePlanDisplayPricing(json),
      subscribersCount: subMap.get(plan.id) || 0,
      includedMenusCount: rightMap.get(plan.id) || 0
    };
  });
};

/**
 * Fetch Plan rights matrix joined with all active client menus.
 */
export const getPlanRightsMatrix = async (planId) => {
  const plan = await AdminPlan.findByPk(planId);
  if (!plan) {
    throw new ErrorHandler('Subscription plan not found.', 404);
  }

  const [planRights, menus] = await Promise.all([
    AdminPlanRight.findAll({ where: { admin_plan_id: planId } }),
    GlobalMenuMaster.findAll({
      where: { isClientMenu: true, isActive: true },
      order: [['sort_order', 'ASC'], ['id', 'ASC']]
    })
  ]);

  const rightMap = new Map(planRights.map((r) => [r.page_id, r]));

  const matrix = menus.map((m) => {
    const pr = rightMap.get(m.id);
    return {
      page_id: m.id,
      parent_id: m.parentId,
      menu_code: m.menuCode,
      menu_name: m.menuName,
      menu_label: m.menuLabel || m.menuName,
      route: m.route,
      sort_order: m.sortOrder,
      rights: {
        view_right: pr ? Boolean(pr.view_right) : false,
        add_right: pr ? Boolean(pr.add_right) : false,
        edit_right: pr ? Boolean(pr.edit_right) : false,
        excel_right: pr ? Boolean(pr.excel_right) : false,
        delete_right: pr ? Boolean(pr.delete_right) : false
      }
    };
  });

  return {
    plan: {
      ...plan.toJSON(),
      featuresJson: normalizeFeatures(plan.featuresJson),
      pricing: computePlanDisplayPricing(plan)
    },
    rights: matrix
  };
};

export const getAdminPlanById = async (id) => {
  const { plan, rights } = await getPlanRightsMatrix(id);
  const subscribersCount = await ClientCompanyMaster.count({
    where: { current_plan_id: id }
  });
  return {
    ...plan,
    subscribersCount,
    includedMenusCount: rights.filter((r) => r.rights.view_right).length,
    rights
  };
};

/**
 * Save 5-flag permissions for an AdminPlan, ensuring parent menus remain visible
 * if any child menu has view_right = true.
 */
export const saveAdminPlanRights = async (
  planId,
  rightsArray = [],
  { syncSubscribedCompanies = false, transaction = null } = {}
) => {
  const plan = await AdminPlan.findByPk(planId, { transaction });
  if (!plan) {
    throw new ErrorHandler('Subscription plan not found.', 404);
  }

  const execInTx = async (t) => {
    const clientMenus = await GlobalMenuMaster.findAll({
      where: { isClientMenu: true, isActive: true },
      transaction: t
    });
    const menuById = new Map(clientMenus.map((m) => [m.id, m]));
    const normalizedMap = new Map();

    for (const item of rightsArray) {
      const pid = Number(item.page_id || item.pageId);
      if (!pid || !menuById.has(pid)) continue;
      normalizedMap.set(pid, {
        admin_plan_id: Number(planId),
        page_id: pid,
        view_right: Boolean(item.view_right ?? item.viewRight),
        add_right: Boolean(item.add_right ?? item.addRight),
        edit_right: Boolean(item.edit_right ?? item.editRight),
        excel_right: Boolean(item.excel_right ?? item.excelRight),
        delete_right: Boolean(item.delete_right ?? item.deleteRight)
      });
    }

    // Parent menu visibility rule: if a child is viewable, ensure its parent is viewable
    for (const entry of Array.from(normalizedMap.values())) {
      if (entry.view_right) {
        let parentId = menuById.get(entry.page_id)?.parentId;
        while (parentId && menuById.has(parentId)) {
          const existingParent = normalizedMap.get(parentId) || {
            admin_plan_id: Number(planId),
            page_id: parentId,
            view_right: true,
            add_right: false,
            edit_right: false,
            excel_right: false,
            delete_right: false
          };
          existingParent.view_right = true;
          normalizedMap.set(parentId, existingParent);
          parentId = menuById.get(parentId)?.parentId;
        }
      }
    }

    // Always ensure CLIENT_MY_PLAN remains accessible
    const billingMenu = clientMenus.find((m) => m.menuCode === 'CLIENT_MY_PLAN');
    if (billingMenu) {
      normalizedMap.set(billingMenu.id, {
        admin_plan_id: Number(planId),
        page_id: billingMenu.id,
        view_right: true,
        add_right: true,
        edit_right: true,
        excel_right: true,
        delete_right: false
      });
    }

    await AdminPlanRight.destroy({ where: { admin_plan_id: planId }, transaction: t });
    const rows = Array.from(normalizedMap.values());
    if (rows.length > 0) {
      await AdminPlanRight.bulkCreate(rows, { transaction: t });
    }

    let syncedCompanies = 0;
    if (syncSubscribedCompanies) {
      const companies = await ClientCompanyMaster.findAll({
        where: { current_plan_id: planId, rights_override_mode: 'plan_synced' },
        attributes: ['id'],
        transaction: t
      });
      for (const comp of companies) {
        const res = await syncCompanyRightsFromPlan(comp.id, planId, {
          force: false,
          transaction: t,
          skipCacheInvalidate: true
        });
        if (!res.skipped) syncedCompanies++;
      }
      return { rowsCount: rows.length, syncedCompanyIds: companies.map((c) => c.id), syncedCompanies };
    }

    return { rowsCount: rows.length, syncedCompanyIds: [], syncedCompanies: 0 };
  };

  if (transaction) {
    return await execInTx(transaction);
  }

  const res = await sequelize.transaction(execInTx);
  for (const cid of res.syncedCompanyIds) {
    await branchContextService.invalidateBranchPermissionCache(cid);
  }
  return res;
};

/**
 * Copy plan permissions into company_master_rights for a ClientCompanyMaster.
 * Respects 'custom_override' unless force=true.
 */
export const syncCompanyRightsFromPlan = async (
  companyId,
  planId,
  { force = false, transaction = null, skipCacheInvalidate = false } = {}
) => {
  const cid = Number(companyId);
  const pid = Number(planId);
  if (!cid || !pid) return { skipped: true, reason: 'missing_ids' };

  const run = async (t) => {
    const company = await ClientCompanyMaster.findByPk(cid, { transaction: t });
    if (!company) {
      throw new ErrorHandler(`Client company ${cid} not found.`, 404);
    }

    if (!force && company.rights_override_mode === 'custom_override') {
      return { skipped: true, reason: 'custom_override', companyId: cid };
    }

    const [planRights, clientMenus] = await Promise.all([
      AdminPlanRight.findAll({ where: { admin_plan_id: pid }, transaction: t }),
      GlobalMenuMaster.findAll({
        where: { isClientMenu: true, isActive: true },
        transaction: t
      })
    ]);

    // If plan has no custom rights matrix configured yet, don't wipe company's existing access
    if (planRights.length === 0) {
      return { skipped: true, reason: 'no_plan_rights_defined', companyId: cid };
    }

    const planRightMap = new Map(planRights.map((r) => [r.page_id, r]));
    const rowsToCreate = [];

    for (const m of clientMenus) {
      const pr = planRightMap.get(m.id);
      const isBillingPage = m.menuCode === 'CLIENT_MY_PLAN';
      if (pr || isBillingPage) {
        rowsToCreate.push({
          company_id: cid,
          page_id: m.id,
          view_right: isBillingPage ? true : Boolean(pr?.view_right),
          add_right: isBillingPage ? true : Boolean(pr?.add_right),
          edit_right: isBillingPage ? true : Boolean(pr?.edit_right),
          excel_right: isBillingPage ? true : Boolean(pr?.excel_right),
          delete_right: isBillingPage ? false : Boolean(pr?.delete_right)
        });
      }
    }

    await CompanyMasterRight.destroy({ where: { company_id: cid }, transaction: t });
    if (rowsToCreate.length > 0) {
      await CompanyMasterRight.bulkCreate(rowsToCreate, { transaction: t });
    }

    await company.update({ rights_override_mode: 'plan_synced' }, { transaction: t });
    return { skipped: false, companyId: cid, appliedCount: rowsToCreate.length };
  };

  const result = transaction ? await run(transaction) : await sequelize.transaction(run);
  if (!result.skipped && !skipCacheInvalidate) {
    await branchContextService.invalidateBranchPermissionCache(cid);
  }
  return result;
};

export const createAdminPlan = async (data) => {
  const {
    code,
    name,
    tagline,
    description,
    billingCycle = 'monthly',
    duration,
    trialDays = 0,
    graceDays = 5,
    price,
    discountPercent = 0,
    taxPercent = 18,
    isTaxInclusive = false,
    maxBranches,
    maxStaffUsers,
    maxMembers,
    maxMembershipPlans,
    maxStorageMb,
    featuresJson,
    sortOrder = 0,
    isPopular = false,
    isPublic = true,
    isActive = true,
    rights
  } = data;

  if (!name || !String(name).trim() || !duration || price === undefined || price === '') {
    throw new ErrorHandler('Plan name, duration (days), and price are required.', 400);
  }
  if (Number(duration) <= 0 || Number(price) < 0) {
    throw new ErrorHandler('Duration must be > 0 days and price cannot be negative.', 400);
  }

  const normalizedCode = code
    ? String(code).trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_')
    : String(name).trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').slice(0, 40);

  const dup = await AdminPlan.findOne({ where: { code: normalizedCode } });
  if (dup) {
    throw new ErrorHandler(`Plan code '${normalizedCode}' already exists.`, 409);
  }

  return await sequelize.transaction(async (t) => {
    const plan = await AdminPlan.create({
      code: normalizedCode,
      name: String(name).trim(),
      tagline: tagline ? String(tagline).trim() : null,
      description: description || null,
      billingCycle,
      duration: parseInt(duration, 10),
      trialDays: Math.max(0, parseInt(trialDays || 0, 10)),
      graceDays: Math.max(0, parseInt(graceDays ?? 5, 10)),
      price: Number(price),
      discountPercent: Math.max(0, Math.min(100, Number(discountPercent || 0))),
      taxPercent: Math.max(0, Number(taxPercent ?? 18)),
      isTaxInclusive: Boolean(isTaxInclusive),
      maxBranches: parseNullableLimit(maxBranches),
      maxStaffUsers: parseNullableLimit(maxStaffUsers),
      maxMembers: parseNullableLimit(maxMembers),
      maxMembershipPlans: parseNullableLimit(maxMembershipPlans),
      maxStorageMb: parseNullableLimit(maxStorageMb),
      featuresJson: normalizeFeatures(featuresJson),
      sortOrder: parseInt(sortOrder || 0, 10),
      isPopular: Boolean(isPopular),
      isPublic: isPublic !== undefined ? Boolean(isPublic) : true,
      isActive: isActive !== undefined ? Boolean(isActive) : true
    }, { transaction: t });

    if (Array.isArray(rights) && rights.length > 0) {
      await saveAdminPlanRights(plan.id, rights, { transaction: t });
    } else {
      // Seed full default rights for active client menus if none sent so newly created plans remain usable
      const clientMenus = await GlobalMenuMaster.findAll({
        where: { isClientMenu: true, isActive: true },
        transaction: t
      });
      if (clientMenus.length > 0) {
        await AdminPlanRight.bulkCreate(
          clientMenus.map((m) => ({
            admin_plan_id: plan.id,
            page_id: m.id,
            view_right: true,
            add_right: true,
            edit_right: true,
            excel_right: true,
            delete_right: false
          })),
          { transaction: t }
        );
      }
    }

    return {
      ...plan.toJSON(),
      featuresJson: normalizeFeatures(plan.featuresJson),
      pricing: computePlanDisplayPricing(plan)
    };
  });
};

export const updateAdminPlan = async (id, data) => {
  const plan = await AdminPlan.findByPk(id);
  if (!plan) {
    throw new ErrorHandler('Plan not found.', 404);
  }

  const nextCode = data.code !== undefined
    ? String(data.code).trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_')
    : plan.code;

  if (nextCode && nextCode !== plan.code) {
    const dup = await AdminPlan.findOne({ where: { code: nextCode, id: { [Op.ne]: id } } });
    if (dup) throw new ErrorHandler(`Plan code '${nextCode}' is already in use.`, 409);
  }

  const syncCompanyIds = [];

  const updated = await sequelize.transaction(async (t) => {
    await plan.update({
      code: nextCode,
      name: data.name !== undefined ? String(data.name).trim() : plan.name,
      tagline: data.tagline !== undefined ? (data.tagline ? String(data.tagline).trim() : null) : plan.tagline,
      description: data.description !== undefined ? data.description : plan.description,
      billingCycle: data.billingCycle !== undefined ? data.billingCycle : plan.billingCycle,
      duration: data.duration !== undefined ? parseInt(data.duration, 10) : plan.duration,
      trialDays: data.trialDays !== undefined ? Math.max(0, parseInt(data.trialDays || 0, 10)) : plan.trialDays,
      graceDays: data.graceDays !== undefined ? Math.max(0, parseInt(data.graceDays || 0, 10)) : plan.graceDays,
      price: data.price !== undefined ? Number(data.price) : plan.price,
      discountPercent: data.discountPercent !== undefined ? Math.max(0, Math.min(100, Number(data.discountPercent || 0))) : plan.discountPercent,
      taxPercent: data.taxPercent !== undefined ? Math.max(0, Number(data.taxPercent || 0)) : plan.taxPercent,
      isTaxInclusive: data.isTaxInclusive !== undefined ? Boolean(data.isTaxInclusive) : plan.isTaxInclusive,
      maxBranches: data.maxBranches !== undefined ? parseNullableLimit(data.maxBranches) : plan.maxBranches,
      maxStaffUsers: data.maxStaffUsers !== undefined ? parseNullableLimit(data.maxStaffUsers) : plan.maxStaffUsers,
      maxMembers: data.maxMembers !== undefined ? parseNullableLimit(data.maxMembers) : plan.maxMembers,
      maxMembershipPlans: data.maxMembershipPlans !== undefined ? parseNullableLimit(data.maxMembershipPlans) : plan.maxMembershipPlans,
      maxStorageMb: data.maxStorageMb !== undefined ? parseNullableLimit(data.maxStorageMb) : plan.maxStorageMb,
      featuresJson: data.featuresJson !== undefined ? normalizeFeatures(data.featuresJson) : plan.featuresJson,
      sortOrder: data.sortOrder !== undefined ? parseInt(data.sortOrder || 0, 10) : plan.sortOrder,
      isPopular: data.isPopular !== undefined ? Boolean(data.isPopular) : plan.isPopular,
      isPublic: data.isPublic !== undefined ? Boolean(data.isPublic) : plan.isPublic,
      isActive: data.isActive !== undefined ? Boolean(data.isActive) : plan.isActive
    }, { transaction: t });

    if (Array.isArray(data.rights)) {
      const rightRes = await saveAdminPlanRights(plan.id, data.rights, {
        syncSubscribedCompanies: Boolean(data.syncSubscribedCompanies),
        transaction: t
      });
      syncCompanyIds.push(...(rightRes.syncedCompanyIds || []));
    }

    return plan;
  });

  for (const cid of syncCompanyIds) {
    await branchContextService.invalidateBranchPermissionCache(cid);
  }

  return {
    ...updated.toJSON(),
    featuresJson: normalizeFeatures(updated.featuresJson),
    pricing: computePlanDisplayPricing(updated)
  };
};

export const deactivateAdminPlan = async (id) => {
  const plan = await AdminPlan.findByPk(id);
  if (!plan) {
    throw new ErrorHandler('Plan not found.', 404);
  }
  await plan.update({ isActive: false });
  return plan;
};

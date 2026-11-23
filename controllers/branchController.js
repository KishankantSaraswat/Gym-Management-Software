import { catchAsyncErrors } from "../middlewares/catchAsyncErrors.js";
import ErrorHandler from "../middlewares/errorMiddlewares.js";
import { ClientCompanyMaster, ClientCompanyUser, GymBranchMaster } from "../models/index.js";
import branchMasterService from "../services/branchMasterService.js";
import branchContextService, { normalizeBranchDto } from "../services/branchContextService.js";

const resolveCompanyId = (req) => {
  const companyId =
    req.query.companyId ||
    req.body?.companyId ||
    req.user?.companyId ||
    req.authContext?.company_id ||
    req.headers["x-company-id"] ||
    req.headers["x-gym-id"] ||
    req.authContext?.gym?.id ||
    req.authContext?.gym_id;
  if (!companyId) {
    throw new ErrorHandler("Company ID is required.", 400);
  }
  if (req.isClientCompanyUser && !req.user?.isSuperAdmin && Number(companyId) !== Number(req.user.companyId)) {
    throw new ErrorHandler("Access denied: Cannot access branches of another company.", 403);
  }
  return Number(companyId);
};

const assertOwnerOrAdmin = (req, message = "Only the company owner can perform this action.") => {
  if (req.user?.isCompanyOwner || req.user?.isSuperAdmin || req.user?.role === "Admin") {
    return;
  }
  throw new ErrorHandler(message, 403);
};

export const listBranches = catchAsyncErrors(async (req, res) => {
  const companyId = resolveCompanyId(req);
  const branches = await branchMasterService.listBranches(companyId, req);

  res.status(200).json({
    success: true,
    count: branches.length,
    branches,
    activeBranchId: req.branchContext?.activeBranchId || null,
    canAccessAllBranches: Boolean(req.branchContext?.canAccessAllBranches)
  });
});

export const getBranchById = catchAsyncErrors(async (req, res) => {
  const companyId = resolveCompanyId(req);
  const branch = await branchMasterService.getBranchById(companyId, req.params.branchId, req);

  res.status(200).json({
    success: true,
    branch
  });
});

export const createBranch = catchAsyncErrors(async (req, res) => {
  const companyId = resolveCompanyId(req);
  const branch = await branchMasterService.createBranch(companyId, req.body || {}, req.user);

  res.status(201).json({
    success: true,
    message: "Branch created successfully.",
    branch
  });
});

export const updateBranch = catchAsyncErrors(async (req, res) => {
  const companyId = resolveCompanyId(req);
  const branch = await branchMasterService.updateBranch(companyId, req.params.branchId, req.body || {}, req.user);

  res.status(200).json({
    success: true,
    message: "Branch updated successfully.",
    branch
  });
});

export const toggleBranchStatus = catchAsyncErrors(async (req, res) => {
  const companyId = resolveCompanyId(req);
  const { status } = req.body || {};
  const result = await branchMasterService.toggleBranchStatus(companyId, req.params.branchId, status, req.user);

  res.status(200).json({
    success: true,
    message: `Branch ${result.branch.status === "active" ? "activated" : "deactivated"} successfully.`,
    branch: result.branch,
    activeMembersCount: result.activeMembersCount
  });
});

export const setMainBranch = catchAsyncErrors(async (req, res) => {
  assertOwnerOrAdmin(req, "Only the company owner can change the Main / Head Office branch.");
  const companyId = resolveCompanyId(req);
  const branch = await branchMasterService.setMainBranch(companyId, req.params.branchId, req.user);

  res.status(200).json({
    success: true,
    message: `'${branch.branchName}' is now set as the Main / Head Office branch.`,
    branch
  });
});

export const deleteBranch = catchAsyncErrors(async (req, res) => {
  assertOwnerOrAdmin(req, "Only the company owner can delete a branch.");
  const companyId = resolveCompanyId(req);
  await branchMasterService.deleteBranch(companyId, req.params.branchId);

  res.status(200).json({
    success: true,
    message: "Branch deleted successfully."
  });
});

export const switchActiveBranch = catchAsyncErrors(async (req, res, next) => {
  const requestedBranch = req.body?.branchId ?? req.headers["x-branch-id"] ?? null;
  if (!requestedBranch) {
    return next(new ErrorHandler("Target branchId (or 'ALL') is required.", 400));
  }

  if (!req.isClientCompanyUser && (req.user?.isSuperAdmin || req.user?.role === "Admin")) {
    const companyId = resolveCompanyId(req);
    await branchContextService.ensureDefaultMainBranch(companyId);
    const activeRows = await GymBranchMaster.findAll({
      where: { companyId, status: "active" },
      order: [["isMainBranch", "DESC"], ["id", "ASC"]]
    });
    const branches = activeRows.map((b) => normalizeBranchDto(b));
    const isAll = String(requestedBranch).trim().toUpperCase() === "ALL";

    if (!isAll) {
      const target = branches.find((b) => Number(b.id) === Number(requestedBranch));
      if (!target) {
        return next(new ErrorHandler("Selected branch does not exist or is inactive.", 403));
      }
      return res.status(200).json({
        success: true,
        message: `Switched to branch '${target.branchName}'.`,
        activeBranchId: Number(target.id),
        activeBranch: target,
        branches,
        canAccessAllBranches: true,
        branchMode: "SINGLE"
      });
    }

    return res.status(200).json({
      success: true,
      message: "Switched to All Branches (Consolidated) view.",
      activeBranchId: "ALL",
      activeBranch: null,
      branches,
      canAccessAllBranches: true,
      branchMode: "ALL"
    });
  }

  const user = await ClientCompanyUser.findByPk(req.user.id);
  if (!user) {
    return next(new ErrorHandler("Client user not found.", 404));
  }

  const branchContext = await branchContextService.resolveClientUserBranchContext(
    user,
    requestedBranch,
    { allowFallback: false }
  );

  const company = await ClientCompanyMaster.findByPk(user.companyId);
  const { authorizedMenus, effectiveRights } = await branchContextService.resolveClientUserMenusForBranch(
    user,
    company,
    branchContext.activeBranchId
  );

  res.status(200).json({
    success: true,
    message: branchContext.mode === "ALL"
      ? "Switched to All Branches (Consolidated) view."
      : `Switched to branch '${branchContext.activeBranch?.branchName}'.`,
    activeBranchId: branchContext.activeBranchId,
    activeBranch: branchContext.activeBranch,
    branches: branchContext.availableBranches,
    canAccessAllBranches: branchContext.canAccessAllBranches,
    branchMode: branchContext.mode,
    rights: effectiveRights,
    menus: authorizedMenus
  });
});

export const getUserBranches = catchAsyncErrors(async (req, res) => {
  const companyId = resolveCompanyId(req);
  const data = await branchMasterService.getUserBranchAssignments(companyId, req.params.userId);

  res.status(200).json({
    success: true,
    ...data
  });
});

export const saveUserBranches = catchAsyncErrors(async (req, res) => {
  const companyId = resolveCompanyId(req);
  const assignments = req.body?.branchAssignments || req.body?.branches || [];
  const data = await branchMasterService.saveUserBranchAssignments(companyId, req.params.userId, assignments, req.user);

  res.status(200).json({
    success: true,
    message: "User branch assignments updated successfully.",
    ...data
  });
});

export const getUserBranchRightsMatrix = catchAsyncErrors(async (req, res) => {
  const companyId = resolveCompanyId(req);
  const data = await branchMasterService.getUserBranchRightsMatrix(
    companyId,
    req.params.userId,
    req.params.branchId
  );

  res.status(200).json({
    success: true,
    ...data
  });
});

export const saveUserBranchRights = catchAsyncErrors(async (req, res) => {
  const companyId = resolveCompanyId(req);
  const data = await branchMasterService.saveUserBranchRights(
    companyId,
    req.params.userId,
    req.params.branchId,
    req.body || {},
    req.user
  );

  res.status(200).json({
    success: true,
    message: `Branch permissions updated successfully for '${data.user.name}' in '${data.branch.branchName}'.`,
    ...data
  });
});

export const resetUserBranchRights = catchAsyncErrors(async (req, res) => {
  const companyId = resolveCompanyId(req);
  const data = await branchMasterService.resetUserBranchRights(
    companyId,
    req.params.userId,
    req.params.branchId
  );

  res.status(200).json({
    success: true,
    message: "Branch-specific menu overrides cleared. User now inherits branch/company role defaults.",
    ...data
  });
});

export const copyUserBranchRights = catchAsyncErrors(async (req, res) => {
  const companyId = resolveCompanyId(req);
  const { sourceBranchId } = req.body || {};
  const data = await branchMasterService.copyUserBranchRights(
    companyId,
    req.params.userId,
    req.params.branchId,
    sourceBranchId,
    req.user
  );

  res.status(200).json({
    success: true,
    message: "Permissions copied successfully.",
    ...data
  });
});

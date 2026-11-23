import { catchAsyncErrors } from "../middlewares/catchAsyncErrors.js";
import * as planService from "../services/planService.js";
import { assertTenantOwnership, assertBranchAccess } from "../services/authorizationService.js";
import branchContextService from "../services/branchContextService.js";

// Create Plan (strictly branch-scoped)
export const createPlan = catchAsyncErrors(async (req, res, next) => {
  const { gymId } = req.params;
  await assertTenantOwnership(req, gymId);
  const branchId = await branchContextService.resolveWriteBranchId(req, req.body?.branchId);

  const {
    name,
    validity,
    price,
    discountPercent,
    features,
    planType,
    isTrainerIncluded,
    duration
  } = req.body;

  const planData = {
    name,
    validity,
    price,
    discountPercent,
    features,
    planType,
    isTrainerIncluded,
    duration,
    branchId
  };

  const plan = await planService.createPlan(gymId, req.user.id, planData, branchId, req.isClientCompanyUser);

  res.status(201).json({
    success: true,
    message: "Plan created successfully",
    plan
  });
});

// Get Plans (strictly filtered by active branch when authenticated or ?branchId supplied)
export const getGymPlans = catchAsyncErrors(async (req, res, next) => {
  const { gymId } = req.params;
  let branchWhere = {};

  if (req.user) {
    branchWhere = await branchContextService.buildBranchWhere(req, {
      column: "branchId",
      explicitBranchId: req.query.branchId
    });
  } else if (req.query.branchId && req.query.branchId !== "all" && !isNaN(Number(req.query.branchId))) {
    branchWhere = { branchId: Number(req.query.branchId) };
  }

  const plans = await planService.getGymPlans(gymId, branchWhere);

  res.status(200).json({
    success: true,
    count: plans.length,
    plans
  });
});

export const getPlanNameById = catchAsyncErrors(async (req, res, next) => {
  const { id } = req.params;

  const planName = await planService.getPlanNameById(id);

  res.status(200).json({
    success: true,
    planName,
  });
});

// Get plans admin view (isActive true/false) filtered by active branch
export const getGymPlansAdminView = catchAsyncErrors(async (req, res, next) => {
  const { gymId } = req.params;
  await assertTenantOwnership(req, gymId);
  const branchWhere = await branchContextService.buildBranchWhere(req, {
    column: "branchId",
    explicitBranchId: req.query.branchId
  });

  const plans = await planService.getGymPlansAdminView(gymId, req.user, branchWhere);
  
  res.status(200).json({
    success: true,
    count: plans.length,
    plans
  });
});

// updatePlan -> verify branch ownership/access for ClientCompanyUser too
export const updatePlan = catchAsyncErrors(async (req, res, next) => {
  const existingPlan = await planService.getPlanRecordById(req.params.planId);
  if (existingPlan?.branchId) {
    await assertBranchAccess(req, existingPlan.gymId, existingPlan.branchId);
  }
  if (existingPlan?.gymId) {
    await assertTenantOwnership(req, existingPlan.gymId);
  }

  const updateData = {
    name: req.body.name,
    price: req.body.price,
    discountPercent: req.body.discountPercent,
    features: req.body.features,
    duration: req.body.duration,
    isTrainerIncluded: req.body.isTrainerIncluded,
    isActive: req.body.isActive
  };

  const plan = await planService.updatePlan(req.params.planId, req.user.id, updateData, req.isClientCompanyUser);

  res.status(200).json({
    success: true,
    message: "Plan updated successfully",
    plan
  });
});

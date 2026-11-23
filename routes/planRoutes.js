import express from "express";
import { isAuthenticated } from "../middlewares/authMiddleware.js";
import { catchAsyncErrors } from "../middlewares/catchAsyncErrors.js";
import { Plan, GymBranchMaster } from "../models/index.js";
import branchContextService from "../services/branchContextService.js";

const router = express.Router();

/**
 * GET /api/v1/plans & /plans
 * List strictly branch-scoped plans for active gym / branch
 */
router.get("/", isAuthenticated, catchAsyncErrors(async (req, res, next) => {
  const gymId = req.query.gymId || req.user?.companyId || req.authContext?.company_id || req.authContext?.gym?.id || 2;
  const where = {};
  if (gymId) where.gymId = Number(gymId);

  const branchWhere = await branchContextService.buildBranchWhere(req, {
    column: "branchId",
    explicitBranchId: req.query.branchId
  });
  Object.assign(where, branchWhere);

  const plans = await Plan.findAll({
    where,
    include: [
      {
        model: GymBranchMaster,
        as: "branch",
        attributes: ["id", "branchCode", "branchName"],
        required: false
      }
    ],
    order: [['price', 'ASC']]
  });

  res.status(200).json({
    success: true,
    count: plans.length,
    plans
  });
}));

/**
 * GET /api/v1/plans/:id & /plans/:id
 * Get single plan by ID
 */
router.get("/:id", isAuthenticated, catchAsyncErrors(async (req, res, next) => {
  const plan = await Plan.findByPk(req.params.id, {
    include: [
      {
        model: GymBranchMaster,
        as: "branch",
        attributes: ["id", "branchCode", "branchName"],
        required: false
      }
    ]
  });
  if (!plan) {
    return res.status(404).json({ success: false, message: "Plan not found" });
  }
  if (plan.branchId && req.isClientCompanyUser) {
    await branchContextService.assertUserCanAccessBranch(req, plan.branchId);
  }
  res.status(200).json({
    success: true,
    plan
  });
}));

export default router;


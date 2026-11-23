import { catchAsyncErrors } from "../middlewares/catchAsyncErrors.js";
import ErrorHandler from "../middlewares/errorMiddlewares.js";
import authorizationService from "../services/authorizationService.js";
import memberPlanLifecycleService from "../services/memberPlanLifecycleService.js";
import { GymUser } from "../models/index.js";

const resolveAndAuthorizeGym = async (req, memberId = null) => {
  const gymId =
    req.body?.gymId ||
    req.query?.gymId ||
    req.user?.companyId ||
    req.authContext?.company_id ||
    req.authContext?.gym?.id ||
    req.headers["x-gym-id"];

  if (!gymId) {
    throw new ErrorHandler("Gym ID is required", 400);
  }

  await authorizationService.assertTenantOwnership(req, gymId);

  if (memberId) {
    const gymUser = await GymUser.findOne({
      where: { userId: Number(memberId), gymId: Number(gymId) }
    });
    if (gymUser?.branchId) {
      await authorizationService.assertBranchAccess(req, gymId, gymUser.branchId);
    }
  }

  return Number(gymId);
};

export const getMemberPlanSummary = catchAsyncErrors(async (req, res) => {
  const { id } = req.params;
  const gymId = await resolveAndAuthorizeGym(req, id);
  const summary = await memberPlanLifecycleService.getMemberPlanSummary(gymId, id);

  res.status(200).json({
    success: true,
    ...summary
  });
});

export const previewMemberPlanAction = catchAsyncErrors(async (req, res) => {
  const { id } = req.params;
  const gymId = await resolveAndAuthorizeGym(req, id);
  const preview = await memberPlanLifecycleService.previewPlanAction({
    gymId,
    memberId: id,
    payload: req.body || {}
  });

  res.status(200).json({
    success: true,
    preview
  });
});

export const renewMemberPlan = catchAsyncErrors(async (req, res) => {
  const { id } = req.params;
  const gymId = await resolveAndAuthorizeGym(req, id);
  const result = await memberPlanLifecycleService.executePlanLifecycleAction({
    gymId,
    memberId: id,
    payload: { ...(req.body || {}), actionType: "RENEW" },
    actor: req.user,
    reqMeta: { ip: req.ip, userAgent: req.get("user-agent") }
  });

  res.status(200).json({
    success: true,
    ...result
  });
});

export const changeMemberPlan = catchAsyncErrors(async (req, res) => {
  const { id } = req.params;
  const gymId = await resolveAndAuthorizeGym(req, id);
  const actionType = String(req.body?.actionType || req.body?.changeType || "").trim().toUpperCase();
  if (!["UPGRADE", "DOWNGRADE", "ASSIGN"].includes(actionType)) {
    throw new ErrorHandler("actionType must be UPGRADE, DOWNGRADE, or ASSIGN", 400);
  }

  const result = await memberPlanLifecycleService.executePlanLifecycleAction({
    gymId,
    memberId: id,
    payload: { ...(req.body || {}), actionType },
    actor: req.user,
    reqMeta: { ip: req.ip, userAgent: req.get("user-agent") }
  });

  res.status(200).json({
    success: true,
    ...result
  });
});

export const cancelScheduledPlanChange = catchAsyncErrors(async (req, res) => {
  const { id, changeId } = req.params;
  const gymId = await resolveAndAuthorizeGym(req, id);
  const cancelled = await memberPlanLifecycleService.cancelScheduledPlanChange({
    gymId,
    memberId: id,
    changeId,
    reason: req.body?.reason || "",
    actor: req.user
  });

  res.status(200).json({
    success: true,
    message: "Scheduled plan change cancelled successfully.",
    planChange: cancelled
  });
});

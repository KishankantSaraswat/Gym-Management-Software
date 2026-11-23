import { catchAsyncErrors } from '../middlewares/catchAsyncErrors.js';
import * as adminPlanService from '../services/adminPlanService.js';

export const createAdminPlan = catchAsyncErrors(async (req, res) => {
  const plan = await adminPlanService.createAdminPlanService(req.body);
  res.status(201).json({
    success: true,
    message: 'Admin plan created successfully',
    plan
  });
});

export const getAllAdminPlans = catchAsyncErrors(async (req, res) => {
  const includeInactive = req.query.includeInactive !== 'false';
  const publicOnly = req.query.publicOnly === 'true';
  const plans = await adminPlanService.getAllAdminPlansService({ includeInactive, publicOnly });
  res.status(200).json({
    success: true,
    count: plans.length,
    plans
  });
});

export const getAdminPlanById = catchAsyncErrors(async (req, res) => {
  const plan = await adminPlanService.getAdminPlanByIdService(req.params.id);
  res.status(200).json({
    success: true,
    plan
  });
});

export const updateAdminPlan = catchAsyncErrors(async (req, res) => {
  const plan = await adminPlanService.updateAdminPlanService(req.params.id, req.body);
  res.status(200).json({
    success: true,
    message: 'Admin plan updated successfully',
    plan
  });
});

export const deleteAdminPlan = catchAsyncErrors(async (req, res) => {
  await adminPlanService.deleteAdminPlanService(req.params.id);
  res.status(200).json({
    success: true,
    message: 'Admin plan deactivated successfully'
  });
});

export const getPlanRightsMatrix = catchAsyncErrors(async (req, res) => {
  const data = await adminPlanService.getPlanRightsMatrixService(req.params.id);
  res.status(200).json({
    success: true,
    ...data
  });
});

export const savePlanRights = catchAsyncErrors(async (req, res) => {
  const { rights = [], syncSubscribedCompanies = false } = req.body || {};
  const result = await adminPlanService.savePlanRightsService(req.params.id, rights, {
    syncSubscribedCompanies: Boolean(syncSubscribedCompanies)
  });
  res.status(200).json({
    success: true,
    message: 'Plan module permissions saved successfully.',
    result
  });
});

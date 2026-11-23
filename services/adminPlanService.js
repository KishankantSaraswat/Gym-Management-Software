import * as platformPlanService from './platformPlanService.js';

export const createAdminPlanService = async (data) => {
  return await platformPlanService.createAdminPlan(data);
};

export const getAllAdminPlansService = async (opts = {}) => {
  return await platformPlanService.listAdminPlans(opts);
};

export const getAdminPlanByIdService = async (id) => {
  return await platformPlanService.getAdminPlanById(id);
};

export const updateAdminPlanService = async (id, data) => {
  return await platformPlanService.updateAdminPlan(id, data);
};

export const deleteAdminPlanService = async (id) => {
  return await platformPlanService.deactivateAdminPlan(id);
};

export const getPlanRightsMatrixService = async (planId) => {
  return await platformPlanService.getPlanRightsMatrix(planId);
};

export const savePlanRightsService = async (planId, rights, options) => {
  return await platformPlanService.saveAdminPlanRights(planId, rights, options);
};

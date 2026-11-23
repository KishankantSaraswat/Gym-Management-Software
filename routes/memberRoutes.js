import express from 'express';
import {
  createMember,
  getMembers,
  getMemberById,
  updateMember,
  deleteMember,
  transferMemberBranch,
  getMemberDashboardData
} from '../controllers/memberController.js';
import {
  getMemberPlanSummary,
  previewMemberPlanAction,
  renewMemberPlan,
  changeMemberPlan,
  cancelScheduledPlanChange
} from '../controllers/memberPlanController.js';
import { isAuthenticated, isGymOwner, isSubscriptionActive } from '../middlewares/authMiddleware.js';
import { enforcePlanQuota } from '../middlewares/planAccessMiddleware.js';

const router = express.Router();

/**
 * =========================================================================
 * GYM MEMBER CRUD API ROUTES (/api/v1/members)
 * =========================================================================
 * 
 * POST   /api/v1/members/dashboard - Get member dashboard data via PG function
 * POST   /api/v1/members           - Add a new gym member
 * GET    /api/v1/members           - Get list of members with search, filters, pagination
 * GET    /api/v1/members/:id       - Get single member details
 * PUT    /api/v1/members/:id       - Update member details, fitness stats, or plan
 * DELETE /api/v1/members/:id       - Deactivate / remove member from gym
 */

router.post('/dashboard', isAuthenticated, getMemberDashboardData);
router.post('/', isAuthenticated, isGymOwner, isSubscriptionActive, enforcePlanQuota('members'), createMember);
router.get('/', isAuthenticated, isGymOwner, isSubscriptionActive, getMembers);
router.get('/:id', isAuthenticated, isGymOwner, isSubscriptionActive, getMemberById);
router.put('/:id', isAuthenticated, isGymOwner, isSubscriptionActive, updateMember);
router.delete('/:id', isAuthenticated, isGymOwner, isSubscriptionActive, deleteMember);
router.post('/:id/transfer-branch', isAuthenticated, isGymOwner, isSubscriptionActive, transferMemberBranch);

// Manual Plan Lifecycle Routes (Renew, Upgrade, Downgrade, Scheduled Cancel)
router.get('/:id/plan/summary', isAuthenticated, isGymOwner, isSubscriptionActive, getMemberPlanSummary);
router.post('/:id/plan/preview', isAuthenticated, isGymOwner, isSubscriptionActive, previewMemberPlanAction);
router.post('/:id/plan/renew', isAuthenticated, isGymOwner, isSubscriptionActive, renewMemberPlan);
router.post('/:id/plan/change', isAuthenticated, isGymOwner, isSubscriptionActive, changeMemberPlan);
router.post('/:id/plan/scheduled/:changeId/cancel', isAuthenticated, isGymOwner, isSubscriptionActive, cancelScheduledPlanChange);

export default router;

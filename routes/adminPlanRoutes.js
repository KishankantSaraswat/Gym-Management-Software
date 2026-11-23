import express from 'express';
import { isAuthenticated, isAdmin } from '../middlewares/authMiddleware.js';
import {
  createAdminPlan,
  getAllAdminPlans,
  getAdminPlanById,
  updateAdminPlan,
  deleteAdminPlan,
  getPlanRightsMatrix,
  savePlanRights
} from '../controllers/adminPlanController.js';

const router = express.Router();

router.post('/create', isAuthenticated, isAdmin, createAdminPlan);
router.get('/all', isAuthenticated, isAdmin, getAllAdminPlans);
router.get('/:id/rights', isAuthenticated, isAdmin, getPlanRightsMatrix);
router.post('/:id/rights', isAuthenticated, isAdmin, savePlanRights);
router.get('/:id', isAuthenticated, isAdmin, getAdminPlanById);
router.put('/update/:id', isAuthenticated, isAdmin, updateAdminPlan);
router.delete('/delete/:id', isAuthenticated, isAdmin, deleteAdminPlan);

export default router;

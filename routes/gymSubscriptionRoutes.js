import express from 'express';
import { isAuthenticated, isClientUser } from '../middlewares/authMiddleware.js';
import {
  getSubscriptionOverview,
  previewPlanCheckout,
  initiateSubscriptionCheckout,
  verifySubscriptionCheckout,
  getMyPlatformInvoices,
  getMyPlatformInvoiceById,
  getAssignedPlan,
  createSubscriptionOrder,
  verifySubscriptionPayment,
  checkSubscriptionStatus
} from '../controllers/gymSubscriptionController.js';

const router = express.Router();

// Client Self-Service SaaS Plan & Billing Endpoints (NEVER lock these with isSubscriptionActive)
router.get('/overview', isAuthenticated, isClientUser, getSubscriptionOverview);
router.post('/preview', isAuthenticated, isClientUser, previewPlanCheckout);
router.post('/checkout', isAuthenticated, isClientUser, initiateSubscriptionCheckout);
router.post('/verify', isAuthenticated, isClientUser, verifySubscriptionCheckout);
router.get('/invoices', isAuthenticated, isClientUser, getMyPlatformInvoices);
router.get('/invoices/:id', isAuthenticated, isClientUser, getMyPlatformInvoiceById);

// Legacy aliases kept for backward compatibility
router.get('/assigned-plan', isAuthenticated, getAssignedPlan);
router.post('/create-order', isAuthenticated, isClientUser, createSubscriptionOrder);
router.post('/verify-payment', isAuthenticated, isClientUser, verifySubscriptionPayment);
router.get('/check-status', isAuthenticated, checkSubscriptionStatus);

export default router;

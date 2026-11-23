import express from 'express';
import {
  isAuthenticated,
  isAdmin
} from '../middlewares/authMiddleware.js';
import * as gatewayCtrl from '../controllers/paymentGatewayController.js';

const router = express.Router();

// ============================================================================
// PUBLIC WEBHOOKS (NO AUTH - CALLED BY GATEWAY SERVERS)
// ============================================================================
router.post('/webhook/cashfree', gatewayCtrl.handleCashfreeWebhook);
router.post('/webhook/razorpay', gatewayCtrl.handleRazorpayWebhook);

// ============================================================================
// PUBLIC / CLIENT VERIFICATION & INITIATION ROUTES
// ============================================================================
router.post('/initiate', isAuthenticated, gatewayCtrl.initiatePayment);
router.post('/verify', isAuthenticated, gatewayCtrl.verifyPayment);

// Gym Client Payment Settings
router.get('/gym-settings/:gymId?', isAuthenticated, gatewayCtrl.getGymPaymentSettings);

// ============================================================================
// SUPER ADMIN & TENANT ADMIN PAYMENT MANAGEMENT
// ============================================================================
// Providers
router.get('/providers', isAuthenticated, gatewayCtrl.getProviders);
router.post('/providers', isAuthenticated, gatewayCtrl.createProvider);
router.put('/providers/:id', isAuthenticated, gatewayCtrl.updateProvider);
router.delete('/providers/:id', isAuthenticated, gatewayCtrl.deleteProvider);

// Configurations
router.get('/configurations', isAuthenticated, gatewayCtrl.getConfigurations);
router.get('/configurations/:id', isAuthenticated, gatewayCtrl.getConfigurationById);
router.post('/configurations', isAuthenticated, gatewayCtrl.createConfiguration);
router.put('/configurations/:id', isAuthenticated, gatewayCtrl.updateConfiguration);
router.delete('/configurations/:id', isAuthenticated, gatewayCtrl.deleteConfiguration);

// Accounts
router.get('/accounts', isAuthenticated, gatewayCtrl.getAccounts);
router.get('/accounts/:id', isAuthenticated, gatewayCtrl.getAccountById);
router.post('/accounts', isAuthenticated, gatewayCtrl.createAccount);
router.put('/accounts/:id', isAuthenticated, gatewayCtrl.updateAccount);
router.delete('/accounts/:id', isAuthenticated, gatewayCtrl.deleteAccount);

// Client Payment Gateway Assignment
router.post('/assign-client', isAuthenticated, gatewayCtrl.assignAccountToClient);

// Transaction History & Logs
router.get('/transactions', isAuthenticated, gatewayCtrl.getTransactions);
router.get('/logs', isAuthenticated, gatewayCtrl.getGatewayLogs);

export default router;


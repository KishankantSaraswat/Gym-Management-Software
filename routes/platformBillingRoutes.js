import express from 'express';
import { isAuthenticated, isAdmin } from '../middlewares/authMiddleware.js';
import {
  getAdminRevenueSummary,
  getAdminRevenueEntries,
  postAdminManualRevenue,
  deleteAdminRevenueEntry,
  getAdminSubscriptionsList,
  postAssignSubscription,
  postPreviewAdminSubscriptionAction,
  postAdminRenewOrChangePlan,
  putExtendCompanySubscription,
  putCompanyQuotaOverrides,
  putCompanySubscriptionStatus,
  postSendExpiryReminder,
  postSyncCompanyRightsFromPlan,
  getAdminInvoices,
  getAdminInvoiceById,
  postCollectInvoiceBalance
} from '../controllers/platformBillingController.js';

const router = express.Router();

router.use(isAuthenticated, isAdmin);

// Revenue Analytics & Ledger
router.get('/revenue/summary', getAdminRevenueSummary);
router.get('/revenue/entries', getAdminRevenueEntries);
router.post('/revenue/entries', postAdminManualRevenue);
router.delete('/revenue/entries/:id', deleteAdminRevenueEntry);

// Client Company Subscriptions & Expiry Management
router.get('/subscriptions', getAdminSubscriptionsList);
router.post('/subscriptions/assign', postAssignSubscription);
router.post('/subscriptions/:companyId/preview', postPreviewAdminSubscriptionAction);
router.post('/subscriptions/:companyId/renew', postAdminRenewOrChangePlan);
router.put('/subscriptions/:companyId/extend', putExtendCompanySubscription);
router.put('/subscriptions/:companyId/quotas', putCompanyQuotaOverrides);
router.put('/subscriptions/:companyId/status', putCompanySubscriptionStatus);
router.post('/subscriptions/:companyId/remind', postSendExpiryReminder);
router.post('/subscriptions/:companyId/sync-rights', postSyncCompanyRightsFromPlan);

// Platform GST Invoices
router.get('/invoices', getAdminInvoices);
router.get('/invoices/:id', getAdminInvoiceById);
router.post('/invoices/:id/collect', postCollectInvoiceBalance);

export default router;

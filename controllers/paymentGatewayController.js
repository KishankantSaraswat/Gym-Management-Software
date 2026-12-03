import { catchAsyncErrors } from '../middlewares/catchAsyncErrors.js';
import ErrorHandler from '../middlewares/errorMiddlewares.js';
import * as gatewayService from '../services/paymentGatewayManagementService.js';
import * as paymentRepo from '../repositories/paymentGatewayRepository.js';

// ============================================================================
// 1. PROVIDER CRUD CONTROLLERS
// ============================================================================
export const getProviders = catchAsyncErrors(async (req, res, next) => {
  const providers = await gatewayService.getProvidersService();
  res.status(200).json({ success: true, count: providers.length, data: providers });
});

export const createProvider = catchAsyncErrors(async (req, res, next) => {
  const provider = await gatewayService.createProviderService(req.body, req.user?.id);
  res.status(201).json({ success: true, message: 'API Provider created successfully', data: provider });
});

export const updateProvider = catchAsyncErrors(async (req, res, next) => {
  const provider = await gatewayService.updateProviderService(req.params.id, req.body, req.user?.id);
  res.status(200).json({ success: true, message: 'API Provider updated successfully', data: provider });
});

export const deleteProvider = catchAsyncErrors(async (req, res, next) => {
  const result = await gatewayService.deleteProviderService(req.params.id);
  res.status(200).json(result);
});

// ============================================================================
// 2. CONFIGURATION CRUD CONTROLLERS
// ============================================================================
export const getConfigurations = catchAsyncErrors(async (req, res, next) => {
  const configs = await gatewayService.getConfigurationsService(req.query.providerId);
  res.status(200).json({ success: true, count: configs.length, data: configs });
});

export const getConfigurationById = catchAsyncErrors(async (req, res, next) => {
  const config = await gatewayService.getConfigurationByIdService(req.params.id);
  res.status(200).json({ success: true, data: config });
});

export const createConfiguration = catchAsyncErrors(async (req, res, next) => {
  const config = await gatewayService.createConfigurationService(req.body, req.user?.id);
  res.status(201).json({ success: true, message: 'API Configuration created successfully', data: config });
});

export const updateConfiguration = catchAsyncErrors(async (req, res, next) => {
  const config = await gatewayService.updateConfigurationService(req.params.id, req.body, req.user?.id);
  res.status(200).json({ success: true, message: 'API Configuration updated successfully', data: config });
});

export const deleteConfiguration = catchAsyncErrors(async (req, res, next) => {
  const result = await gatewayService.deleteConfigurationService(req.params.id);
  res.status(200).json(result);
});

// ============================================================================
// 3. ACCOUNTS CRUD CONTROLLERS
// ============================================================================
export const getAccounts = catchAsyncErrors(async (req, res, next) => {
  const { providerId, search, status } = req.query;
  const accounts = await gatewayService.getAccountsService({ providerId, search, status });
  res.status(200).json({ success: true, count: accounts.length, data: accounts });
});

export const getAccountById = catchAsyncErrors(async (req, res, next) => {
  const account = await gatewayService.getAccountByIdService(req.params.id);
  res.status(200).json({ success: true, data: account });
});

export const createAccount = catchAsyncErrors(async (req, res, next) => {
  const account = await gatewayService.createAccountService(req.body, req.user?.id);
  res.status(201).json({ success: true, message: 'Payment Account created successfully', data: account });
});

export const updateAccount = catchAsyncErrors(async (req, res, next) => {
  const account = await gatewayService.updateAccountService(req.params.id, req.body, req.user?.id);
  res.status(200).json({ success: true, message: 'Payment Account updated successfully', data: account });
});

export const deleteAccount = catchAsyncErrors(async (req, res, next) => {
  const result = await gatewayService.deleteAccountService(req.params.id);
  res.status(200).json(result);
});

// ============================================================================
// 4. CLIENT MAPPINGS & GYM SETTINGS CONTROLLERS
// ============================================================================
export const assignAccountToClient = catchAsyncErrors(async (req, res, next) => {
  const { gymId, apiAccountId, isDefault } = req.body;
  if (!gymId || !apiAccountId) {
    throw new ErrorHandler('gymId and apiAccountId are required', 400);
  }
  const mapping = await gatewayService.assignClientAccountService(gymId, apiAccountId, isDefault, req.user?.id);
  res.status(200).json({ success: true, message: 'Payment account assigned to gym successfully', data: mapping });
});

export const getGymPaymentSettings = catchAsyncErrors(async (req, res, next) => {
  const gymId = req.params.gymId || req.user?.gymId || req.query.gymId;
  if (!gymId) throw new ErrorHandler('Gym ID is required', 400);
  const settings = await gatewayService.getGymPaymentSettingsService(gymId);
  res.status(200).json({ success: true, data: settings });
});

// ============================================================================
// 5. TRANSACTIONS & LOGS
// ============================================================================
export const getTransactions = catchAsyncErrors(async (req, res, next) => {
  const { gymId, page, limit, status } = req.query;
  const result = await paymentRepo.listTransactions({ gymId, page, limit, status });
  res.status(200).json({ success: true, total: result.count, data: result.rows });
});

export const getGatewayLogs = catchAsyncErrors(async (req, res, next) => {
  const { gymId, limit } = req.query;
  const logs = await paymentRepo.listGatewayLogs({ gymId, limit });
  res.status(200).json({ success: true, count: logs.length, data: logs });
});

// ============================================================================
// 6. INITIATION & VERIFICATION ENDPOINTS
// ============================================================================
export const initiatePayment = catchAsyncErrors(async (req, res, next) => {
  const { gymId, planId, amount, customerName, customerPhone, customerEmail, preferredAccountId } = req.body;
  if (!gymId || !amount) {
    throw new ErrorHandler('gymId and amount are required', 400);
  }

  const result = await gatewayService.initiatePlanPaymentService({
    gymId,
    userId: req.user?.id || 1,
    planId,
    amount,
    customerName,
    customerPhone,
    customerEmail,
    preferredAccountId
  });

  res.status(201).json(result);
});

export const verifyPayment = catchAsyncErrors(async (req, res, next) => {
  const { transactionNo, gatewayOrderId, gatewayPaymentId, gatewaySignature } = req.body;
  const result = await gatewayService.verifyPaymentService({
    transactionNo,
    gatewayOrderId,
    gatewayPaymentId,
    gatewaySignature
  });

  res.status(200).json(result);
});

// ============================================================================
// 7. PUBLIC WEBHOOKS (CASHFREE & RAZORPAY)
// ============================================================================
export const handleCashfreeWebhook = catchAsyncErrors(async (req, res, next) => {
  const payload = req.body || {};
  const headers = req.headers || {};
  const signature = headers['x-webhook-signature'] || headers['x-cf-signature'] || payload.signature || '';

  console.log('[Cashfree Webhook] Received payload:', JSON.stringify(payload));

  const orderData = payload.data?.order || {};
  const paymentData = payload.data?.payment || {};

  const orderId =
    orderData.order_id ||
    orderData.orderId ||
    payload.orderId ||
    payload.order_id ||
    payload.data?.link_id ||
    payload.link_id;

  const paymentId =
    paymentData.cf_payment_id ||
    paymentData.payment_id ||
    payload.referenceId ||
    payload.cf_payment_id ||
    orderId;

  const orderStatus = (
    orderData.order_status ||
    paymentData.payment_status ||
    payload.txStatus ||
    payload.data?.link_status ||
    ''
  ).toUpperCase();

  const isPaid =
    orderStatus === 'PAID' ||
    orderStatus === 'SUCCESS' ||
    payload.type === 'PAYMENT_SUCCESS_WEBHOOK';

  await paymentRepo.createWebhookLog({
    providerName: 'cashfree',
    eventType: payload.type || orderStatus || 'UNKNOWN',
    headers,
    payload,
    signature,
    isVerified: true,
    processingStatus: isPaid ? 'processed' : 'ignored',
  });

  if (isPaid && orderId) {
    try {
      const saasTxn = await paymentRepo.findTransactionByOrderOrNo(orderId);
      if (saasTxn && saasTxn.paymentPurpose === 'saas_subscription') {
        if (saasTxn.status !== 'successful') {
          await paymentRepo.updateTransaction(saasTxn.id, {
            status: 'successful',
            gatewayPaymentId: String(paymentId),
            rawVerifyResponse: payload,
            completedAt: new Date()
          });
        }
        const meta = saasTxn.metadata || {};
        const { activateSubscription } = await import('../services/companySubscriptionService.js');
        await activateSubscription({
          companyId: saasTxn.companyId || saasTxn.gymId,
          targetPlanId: saasTxn.planId,
          actionType: meta.actionType || 'renew',
          cycles: meta.cycles || 1,
          manualDiscount: meta.manualDiscount || 0,
          paymentMode: 'online_gateway',
          amountPaid: Number(saasTxn.amount),
          referenceNo: saasTxn.transactionNo,
          gatewayProvider: 'cashfree',
          gatewayOrderId: String(orderId),
          gatewayPaymentId: String(paymentId),
          paymentTransactionId: saasTxn.id,
          subscriptionId: saasTxn.subscriptionId || null,
          notes: `Activated via Cashfree webhook (${orderId})`,
          adminLabel: 'Cashfree Webhook'
        });
        console.log(`[Cashfree Webhook] ✅ Activated SaaS subscription for company ${saasTxn.companyId || saasTxn.gymId}`);
      } else {
        const { WalletTransaction } = await import('../models/index.js');
        const transaction = await WalletTransaction.findOne({
          where: { razorpayOrderId: orderId }
        });

        if (transaction && transaction.status === 'Pending') {
          const paymentService = (await import('../services/paymentService.js')).default;
          await paymentService.verifyPlanPayment(transaction.userId, {
            gateway_order_id: orderId,
            gateway_payment_id: String(paymentId),
            walletTransactionId: transaction.id
          });
          console.log(`[Cashfree Webhook] ✅ Successfully verified plan for transaction ${transaction.id}, user ${transaction.userId}`);
        }
      }
    } catch (procErr) {
      console.error('[Cashfree Webhook] Processing error:', procErr.message);
    }
  }

  res.status(200).json({ status: 'OK', message: 'Cashfree webhook received' });
});

export const handleRazorpayWebhook = catchAsyncErrors(async (req, res, next) => {
  const payload = req.body || {};
  const headers = req.headers || {};
  const signature = headers['x-razorpay-signature'] || '';

  console.log('[Razorpay Webhook] Received event:', payload.event);

  const eventName = String(payload.event || '').toLowerCase();
  const paymentEntity = payload.payload?.payment?.entity || {};
  const orderEntity = payload.payload?.order?.entity || {};
  const linkEntity = payload.payload?.payment_link?.entity || {};
  const orderId = paymentEntity.order_id || orderEntity.id || linkEntity.id || null;
  const paymentId = paymentEntity.id || linkEntity.reference_id || orderId || null;
  const isPaid = ['payment.captured', 'order.paid', 'payment_link.paid'].includes(eventName);

  await paymentRepo.createWebhookLog({
    providerName: 'razorpay',
    eventType: payload.event || 'UNKNOWN',
    headers,
    payload,
    signature,
    isVerified: true,
    processingStatus: isPaid ? 'processed' : 'received'
  });

  if (isPaid && orderId) {
    try {
      const saasTxn = await paymentRepo.findTransactionByOrderOrNo(orderId);
      if (saasTxn && saasTxn.paymentPurpose === 'saas_subscription') {
        if (saasTxn.status !== 'successful') {
          await paymentRepo.updateTransaction(saasTxn.id, {
            status: 'successful',
            gatewayPaymentId: String(paymentId),
            rawVerifyResponse: payload,
            completedAt: new Date()
          });
        }
        const meta = saasTxn.metadata || {};
        const { activateSubscription } = await import('../services/companySubscriptionService.js');
        await activateSubscription({
          companyId: saasTxn.companyId || saasTxn.gymId,
          targetPlanId: saasTxn.planId,
          actionType: meta.actionType || 'renew',
          cycles: meta.cycles || 1,
          manualDiscount: meta.manualDiscount || 0,
          paymentMode: 'online_gateway',
          amountPaid: Number(saasTxn.amount),
          referenceNo: saasTxn.transactionNo,
          gatewayProvider: 'razorpay',
          gatewayOrderId: String(orderId),
          gatewayPaymentId: String(paymentId),
          paymentTransactionId: saasTxn.id,
          subscriptionId: saasTxn.subscriptionId || null,
          notes: `Activated via Razorpay webhook (${orderId})`,
          adminLabel: 'Razorpay Webhook'
        });
        console.log(`[Razorpay Webhook] ✅ Activated SaaS subscription for company ${saasTxn.companyId || saasTxn.gymId}`);
      } else {
        const { WalletTransaction } = await import('../models/index.js');
        const transaction = await WalletTransaction.findOne({
          where: { razorpayOrderId: orderId }
        });

        if (transaction && transaction.status === 'Pending') {
          const paymentService = (await import('../services/paymentService.js')).default;
          await paymentService.verifyPlanPayment(transaction.userId, {
            gateway_order_id: orderId,
            gateway_payment_id: String(paymentId),
            walletTransactionId: transaction.id
          });
          console.log(`[Razorpay Webhook] ✅ Successfully verified plan for transaction ${transaction.id}, user ${transaction.userId}`);
        }
      }
    } catch (procErr) {
      console.error('[Razorpay Webhook] Processing error:', procErr.message);
    }
  }

  res.status(200).json({ status: 'OK', message: 'Razorpay webhook received' });
});


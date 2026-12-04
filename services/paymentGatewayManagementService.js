import * as paymentRepo from '../repositories/paymentGatewayRepository.js';
import dynamicPaymentService from './dynamicPayment.service.js';
import ErrorHandler from '../middlewares/errorMiddlewares.js';
import { v4 as uuidv4 } from 'uuid';

// ============================================================================
// 1. PROVIDER & CONFIGURATION MANAGEMENT (SUPER ADMIN)
// ============================================================================
export const getProvidersService = async () => {
  return await paymentRepo.listProviders();
};

export const createProviderService = async (data, userId) => {
  const existing = await paymentRepo.findProviderByName(data.name);
  if (existing) {
    throw new ErrorHandler(`Provider with name '${data.name}' already exists.`, 400);
  }
  return await paymentRepo.createProvider({ ...data, crUsr: userId, mdUsr: userId });
};

export const updateProviderService = async (id, data, userId) => {
  const provider = await paymentRepo.updateProvider(id, { ...data, mdUsr: userId });
  if (!provider) throw new ErrorHandler('Provider not found', 404);
  return provider;
};

export const deleteProviderService = async (id) => {
  const deleted = await paymentRepo.deleteProvider(id);
  if (!deleted) throw new ErrorHandler('Provider not found', 404);
  return { success: true, message: 'API Provider deleted successfully.' };
};

export const getConfigurationsService = async (providerId = null) => {
  return await paymentRepo.listConfigurations(providerId);
};

export const getConfigurationByIdService = async (id) => {
  const config = await paymentRepo.findConfigurationById(id);
  if (!config) throw new ErrorHandler('API Configuration not found', 404);
  return config;
};

export const createConfigurationService = async (data, userId) => {
  // Validate headers and body JSON if present
  if (data.headersJson && typeof data.headersJson === 'string') {
    try {
      JSON.parse(data.headersJson);
    } catch (e) {
      throw new ErrorHandler('headersJson must be a valid JSON string or empty', 400);
    }
  }
  return await paymentRepo.createConfiguration({ ...data, crUsr: userId, mdUsr: userId });
};

export const updateConfigurationService = async (id, data, userId) => {
  const config = await paymentRepo.updateConfiguration(id, { ...data, mdUsr: userId });
  if (!config) throw new ErrorHandler('Configuration not found', 404);
  return config;
};

export const deleteConfigurationService = async (id) => {
  const deleted = await paymentRepo.deleteConfiguration(id);
  if (!deleted) throw new ErrorHandler('Configuration not found', 404);
  return { success: true, message: 'Configuration deleted successfully.' };
};

// ============================================================================
// 2. ACCOUNTS MANAGEMENT
// ============================================================================
export const getAccountsService = async ({ providerId = null, search = null, status = null } = {}) => {
  const accounts = await paymentRepo.listAccounts({ providerId, search, status });
  // Mask sensitive credentials before returning in lists
  return accounts.map(acc => {
    const json = acc.toJSON();
    if (json.apiSecret) {
      json.apiSecret = json.apiSecret.length > 8 ? `${json.apiSecret.slice(0, 4)}...${json.apiSecret.slice(-4)}` : '****';
    }
    if (json.webhookSecret) {
      json.webhookSecret = '****';
    }
    return json;
  });
};

export const getAccountByIdService = async (id) => {
  const account = await paymentRepo.findAccountById(id);
  if (!account) throw new ErrorHandler('Payment Account not found', 404);
  const json = account.toJSON();
  // Mask secret keys when fetching single account
  if (json.apiSecret) {
    json.apiSecret = json.apiSecret.length > 8 ? `${json.apiSecret.slice(0, 4)}...${json.apiSecret.slice(-4)}` : '****';
  }
  if (json.webhookSecret) {
    json.webhookSecret = '****';
  }
  return json;
};

export const createAccountService = async (data, userId) => {
  const isPlatform = Boolean(data.isPlatformAccount) || data.accountScope === 'platform';
  if (isPlatform) {
    await paymentRepo.clearOtherPlatformFlags();
  }
  return await paymentRepo.createAccount({
    ...data,
    isPlatformAccount: isPlatform,
    accountScope: isPlatform ? 'platform' : (data.accountScope || 'client'),
    crUsr: userId,
    mdUsr: userId
  });
};

export const updateAccountService = async (id, data, userId) => {
  // If apiSecret or webhookSecret are sent masked (e.g. '****' or contains '...'), do not overwrite existing secrets
  const cleanData = { ...data, mdUsr: userId };
  if (cleanData.apiSecret && (cleanData.apiSecret === '****' || cleanData.apiSecret.includes('...'))) {
    delete cleanData.apiSecret;
  }
  if (cleanData.webhookSecret && cleanData.webhookSecret === '****') {
    delete cleanData.webhookSecret;
  }
  if (cleanData.isPlatformAccount !== undefined || cleanData.accountScope !== undefined) {
    const isPlatform = cleanData.isPlatformAccount !== undefined
      ? Boolean(cleanData.isPlatformAccount)
      : cleanData.accountScope === 'platform';
    cleanData.isPlatformAccount = isPlatform;
    if (isPlatform) {
      await paymentRepo.clearOtherPlatformFlags(id);
      cleanData.accountScope = 'platform';
    } else if (!cleanData.accountScope) {
      cleanData.accountScope = 'client';
    }
  }
  const account = await paymentRepo.updateAccount(id, cleanData);
  if (!account) throw new ErrorHandler('Account not found', 404);
  return account;
};

export const deleteAccountService = async (id) => {
  const deleted = await paymentRepo.deleteAccount(id);
  if (!deleted) throw new ErrorHandler('Account not found', 404);
  return { success: true, message: 'Payment Account deleted successfully.' };
};

// ============================================================================
// 3. CLIENT PAYMENT GATEWAY ASSIGNMENT
// ============================================================================
export const assignClientAccountService = async (gymId, apiAccountId, isDefault = true, userId = null) => {
  const gym = await paymentRepo.findGymById(gymId);
  if (!gym) throw new ErrorHandler('Gym client not found', 404);

  const account = await paymentRepo.findAccountById(apiAccountId);
  if (!account) throw new ErrorHandler('Payment account not found', 404);
  if (!account.status) throw new ErrorHandler('Cannot assign an inactive payment account', 400);

  return await paymentRepo.assignAccountToClient({
    gymId,
    apiAccountId,
    isDefault,
    userId
  });
};

export const getGymPaymentSettingsService = async (gymId) => {
  const gym = await paymentRepo.findGymById(gymId);
  if (!gym) throw new ErrorHandler('Gym not found', 404);

  const mappings = await paymentRepo.listClientMappings(gymId);
  const defaultMapping = mappings.find(m => m.isDefault && m.status);

  let activeAccount = null;
  if (defaultMapping?.account) {
    activeAccount = defaultMapping.account;
  } else if (gym.payment_account_id) {
    activeAccount = await paymentRepo.findAccountById(gym.payment_account_id);
  }

  return {
    gymId,
    gymName: gym.gymName,
    activeProvider: activeAccount?.accountApiProvider?.displayName || activeAccount?.accountApiProvider?.name || 'Not Configured',
    activeAccountName: activeAccount?.name || 'None',
    isConnected: Boolean(activeAccount && activeAccount.status),
    availableAccounts: mappings.map(m => ({
      mappingId: m.id,
      accountId: m.account?.id,
      accountName: m.account?.name,
      providerName: m.account?.accountApiProvider?.displayName || m.account?.accountApiProvider?.name,
      isDefault: m.isDefault,
      status: m.status && m.account?.status
    }))
  };
};

// ============================================================================
// 4. WORKFLOW EXECUTION: INITIATE & VERIFY PAYMENT
// ============================================================================
export const initiatePlanPaymentService = async ({ gymId, userId, planId, amount, customerName, customerPhone, customerEmail, preferredAccountId = null }) => {
  // 1. Resolve gym's payment account
  const paymentAccount = await dynamicPaymentService.resolvePaymentAccountForGym(gymId, preferredAccountId);

  // 2. Generate internal transaction record
  const transactionNo = `TXN_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;
  const txn = await paymentRepo.createTransaction({
    transactionNo,
    gymId,
    userId,
    planId: planId || null,
    paymentAccountId: paymentAccount.id,
    providerName: paymentAccount.accountApiProvider?.name,
    amount,
    currency: 'INR',
    status: 'created',
    metadata: {
      customerName,
      customerPhone,
      customerEmail
    }
  });

  // 3. Fire dynamic payment initiation
  try {
    const result = await dynamicPaymentService.initiatePayment(paymentAccount, {
      transactionId: txn.id,
      orderNo: transactionNo,
      amount,
      customerName,
      customerPhone,
      customerEmail,
      productName: 'Gym Membership Plan',
      gymId
    });

    // 4. Update transaction with gateway order ID and payment link / QR
    await paymentRepo.updateTransaction(txn.id, {
      gatewayOrderId: result.gatewayOrderId,
      paymentLink: result.paymentLink,
      qrCode: result.qrCode,
      status: 'pending',
      rawInitResponse: result.rawResponse
    });

    return {
      success: true,
      transactionNo,
      transactionId: txn.id,
      provider: result.provider,
      accountName: result.accountName,
      gatewayOrderId: result.gatewayOrderId,
      paymentLink: result.paymentLink,
      qrCode: result.qrCode,
      amount,
      currency: 'INR'
    };
  } catch (err) {
    await paymentRepo.updateTransaction(txn.id, {
      status: 'failed',
      failureReason: err.message
    });
    throw err;
  }
};

export const verifyPaymentService = async ({ transactionNo, gatewayOrderId, gatewayPaymentId, gatewaySignature }) => {
  let txn = null;
  if (transactionNo) {
    txn = await paymentRepo.findTransactionByNo(transactionNo);
  } else if (gatewayOrderId) {
    txn = await paymentRepo.findTransactionByGatewayOrderId(gatewayOrderId);
  }

  if (!txn) {
    throw new ErrorHandler('Payment transaction not found', 404);
  }

  if (txn.status === 'successful') {
    return {
      success: true,
      alreadyVerified: true,
      message: 'Payment has already been verified and processed.',
      transaction: txn
    };
  }

  // Retrieve payment account
  const paymentAccount = await paymentRepo.findAccountWithProviderAndConfig(txn.paymentAccountId);
  if (!paymentAccount) {
    throw new ErrorHandler('Associated payment account configuration not found', 404);
  }

  const verifyResult = await dynamicPaymentService.verifyPayment(paymentAccount, {
    gatewayOrderId: gatewayOrderId || txn.gatewayOrderId,
    gatewayPaymentId,
    gatewaySignature,
    transactionNo: txn.transactionNo
  });

  if (verifyResult.isSuccess) {
    await paymentRepo.updateTransaction(txn.id, {
      status: 'successful',
      gatewayPaymentId: gatewayPaymentId || verifyResult.gatewayPaymentId,
      rawVerifyResponse: verifyResult.rawResponse || null,
      completedAt: new Date()
    });

    return {
      success: true,
      message: 'Payment verified successfully.',
      status: 'successful',
      transactionId: txn.id,
      transactionNo: txn.transactionNo,
      amount: txn.amount,
      planId: txn.planId
    };
  } else {
    await paymentRepo.updateTransaction(txn.id, {
      status: 'failed',
      failureReason: verifyResult.message || 'Payment verification failed at gateway'
    });

    throw new ErrorHandler(verifyResult.message || 'Payment verification failed', 400);
  }
};


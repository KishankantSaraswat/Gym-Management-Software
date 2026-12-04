import { Op } from 'sequelize';
import {
  ApiProvider,
  ApiConfiguration,
  ApiAccount,
  ClientPaymentGatewayMapping,
  PaymentTransaction,
  PaymentGatewayLog,
  PaymentWebhookLog,
  PaymentRefund
} from '../models/payment_gateway_schema.js';
import { GymMaster } from '../models/multi_tenant_schema.js';

// ============================================================================
// 1. PROVIDER REPOSITORY
// ============================================================================
export const listProviders = async (where = {}) => {
  return await ApiProvider.findAll({
    where,
    order: [['updatedAt', 'DESC'], ['id', 'DESC']]
  });
};

export const findProviderById = async (id) => {
  return await ApiProvider.findByPk(id, {
    include: [{ model: ApiConfiguration, as: 'ApiConfig' }]
  });
};

export const findProviderByName = async (name) => {
  return await ApiProvider.findOne({
    where: { name: name.toLowerCase().trim() }
  });
};

export const createProvider = async (data) => {
  return await ApiProvider.create({
    ...data,
    name: data.name.toLowerCase().trim()
  });
};

export const updateProvider = async (id, data) => {
  const provider = await ApiProvider.findByPk(id);
  if (!provider) return null;
  return await provider.update(data);
};

export const deleteProvider = async (id) => {
  const provider = await ApiProvider.findByPk(id);
  if (!provider) return null;
  await provider.destroy();
  return true;
};

// ============================================================================
// 2. CONFIGURATION REPOSITORY
// ============================================================================
export const listConfigurations = async (providerId = null) => {
  const where = {};
  if (providerId) where.apiProvider = providerId;
  return await ApiConfiguration.findAll({
    where,
    include: [{ model: ApiProvider, as: 'provider', attributes: ['id', 'name', 'displayName'] }],
    order: [['updatedAt', 'DESC'], ['id', 'DESC']]
  });
};

export const findConfigurationById = async (id) => {
  return await ApiConfiguration.findByPk(id, {
    include: [{ model: ApiProvider, as: 'provider' }]
  });
};

export const createConfiguration = async (data) => {
  return await ApiConfiguration.create(data);
};

export const updateConfiguration = async (id, data) => {
  const config = await ApiConfiguration.findByPk(id);
  if (!config) return null;
  return await config.update(data);
};

export const deleteConfiguration = async (id) => {
  const config = await ApiConfiguration.findByPk(id);
  if (!config) return null;
  await config.destroy();
  return true;
};

// ============================================================================
// 3. ACCOUNTS REPOSITORY
// ============================================================================
export const listAccounts = async ({ providerId = null, search = null, status = null } = {}) => {
  const where = {};
  if (providerId) where.apiProviderId = providerId;
  if (status !== null && status !== undefined && status !== '') {
    where.status = status === 'true' || status === true;
  }
  if (search && search.trim()) {
    where.name = { [Op.iLike]: `%${search.trim()}%` };
  }
  return await ApiAccount.findAll({
    where,
    include: [{ model: ApiProvider, as: 'accountApiProvider', attributes: ['id', 'name', 'displayName'] }],
    order: [['updatedAt', 'DESC'], ['id', 'DESC']]
  });
};

export const findAccountById = async (id) => {
  return await ApiAccount.findByPk(id, {
    include: [{ model: ApiProvider, as: 'accountApiProvider' }]
  });
};

export const findAccountWithProviderAndConfig = async (id) => {
  return await ApiAccount.findOne({
    where: { id, status: true },
    include: [{
      model: ApiProvider,
      as: 'accountApiProvider',
      include: [{
        model: ApiConfiguration,
        as: 'ApiConfig',
        where: { status: true },
        required: false
      }]
    }]
  });
};

export const findAnyActivePaymentAccount = async () => {
  return await ApiAccount.findOne({
    where: { status: true, isPaymentAccount: true },
    include: [{
      model: ApiProvider,
      as: 'accountApiProvider',
      include: [{
        model: ApiConfiguration,
        as: 'ApiConfig',
        where: { status: true },
        required: false
      }]
    }]
  });
};

export const findPlatformBillingAccount = async () => {
  return await ApiAccount.findOne({
    where: { status: true, isPlatformAccount: true },
    include: [{
      model: ApiProvider,
      as: 'accountApiProvider',
      include: [{
        model: ApiConfiguration,
        as: 'ApiConfig',
        where: { status: true },
        required: false
      }]
    }],
    order: [['updatedAt', 'DESC'], ['id', 'DESC']]
  });
};

export const clearOtherPlatformFlags = async (exceptAccountId = null) => {
  const where = { isPlatformAccount: true };
  if (exceptAccountId) {
    where.id = { [Op.ne]: Number(exceptAccountId) };
  }
  await ApiAccount.update({ isPlatformAccount: false, accountScope: 'client' }, { where });
};

export const createAccount = async (data) => {
  return await ApiAccount.create(data);
};

export const updateAccount = async (id, data) => {
  const account = await ApiAccount.findByPk(id);
  if (!account) return null;
  return await account.update(data);
};

export const deleteAccount = async (id) => {
  const account = await ApiAccount.findByPk(id);
  if (!account) return null;
  await account.destroy();
  return true;
};

// ============================================================================
// 4. CLIENT MAPPINGS & GYM REPOSITORY
// ============================================================================
export const findGymById = async (gymId) => {
  const gym = await GymMaster.findByPk(gymId);
  if (gym) return gym;
  // Fallback to ClientCompanyMaster (Company is Gym Client in AI Gym OS)
  const { ClientCompanyMaster } = await import('../models/index.js');
  return await ClientCompanyMaster.findByPk(gymId);
};

export const updateGymPaymentAccount = async (gymId, paymentAccountId) => {
  const gym = await GymMaster.findByPk(gymId);
  if (gym) {
    return await gym.update({ payment_account_id: paymentAccountId });
  }
  const { ClientCompanyMaster } = await import('../models/index.js');
  const company = await ClientCompanyMaster.findByPk(gymId);
  if (company) {
    return await company.update({ payment_account_id: paymentAccountId });
  }
  return null;
};

export const listClientMappings = async (gymId) => {
  return await ClientPaymentGatewayMapping.findAll({
    where: { gymId },
    include: [{
      model: ApiAccount,
      as: 'account',
      include: [{ model: ApiProvider, as: 'accountApiProvider' }]
    }]
  });
};

export const findDefaultClientMapping = async (gymId) => {
  return await ClientPaymentGatewayMapping.findOne({
    where: { gymId, isDefault: true, status: true },
    include: [{
      model: ApiAccount,
      as: 'account',
      include: [{ model: ApiProvider, as: 'accountApiProvider' }]
    }]
  });
};

export const assignAccountToClient = async ({ gymId, apiAccountId, isDefault = true, userId = null }) => {
  if (isDefault) {
    // Reset other defaults for this gym
    await ClientPaymentGatewayMapping.update(
      { isDefault: false },
      { where: { gymId } }
    );
  }

  const [mapping, created] = await ClientPaymentGatewayMapping.findOrCreate({
    where: { gymId, apiAccountId },
    defaults: {
      gymId,
      apiAccountId,
      isDefault,
      status: true,
      crUsr: userId,
      mdUsr: userId
    }
  });

  if (!created) {
    await mapping.update({ isDefault, status: true, mdUsr: userId });
  }

  // Also update gym_master.payment_account_id if default
  if (isDefault) {
    await updateGymPaymentAccount(gymId, apiAccountId);
  }

  return mapping;
};

// ============================================================================
// 5. TRANSACTIONS & LOGS REPOSITORY
// ============================================================================
export const createTransaction = async (data) => {
  return await PaymentTransaction.create(data);
};

export const findTransactionByNo = async (transactionNo) => {
  return await PaymentTransaction.findOne({ where: { transactionNo } });
};

export const findTransactionByGatewayOrderId = async (gatewayOrderId) => {
  return await PaymentTransaction.findOne({ where: { gatewayOrderId } });
};

export const findTransactionByOrderOrNo = async (orderOrTxn) => {
  if (!orderOrTxn) return null;
  return await PaymentTransaction.findOne({
    where: {
      [Op.or]: [
        { gatewayOrderId: String(orderOrTxn) },
        { transactionNo: String(orderOrTxn) }
      ]
    },
    order: [['id', 'DESC']]
  });
};

export const updateTransaction = async (id, data) => {
  const txn = await PaymentTransaction.findByPk(id);
  if (!txn) return null;
  return await txn.update(data);
};

export const listTransactions = async ({ gymId, page = 1, limit = 20, status = null }) => {
  const where = {};
  if (gymId) where.gymId = gymId;
  if (status) where.status = status;

  const offset = (Number(page) - 1) * Number(limit);
  return await PaymentTransaction.findAndCountAll({
    where,
    limit: Number(limit),
    offset,
    order: [['id', 'DESC']]
  });
};

export const createGatewayLog = async (data) => {
  try {
    return await PaymentGatewayLog.create(data);
  } catch (err) {
    console.error('Failed to write gateway log:', err.message);
  }
};

export const listGatewayLogs = async ({ gymId, limit = 50 }) => {
  const where = {};
  if (gymId) where.gymId = gymId;
  return await PaymentGatewayLog.findAll({
    where,
    limit: Number(limit),
    order: [['id', 'DESC']]
  });
};

export const createWebhookLog = async (data) => {
  try {
    return await PaymentWebhookLog.create(data);
  } catch (err) {
    console.error('Failed to log webhook:', err.message);
  }
};


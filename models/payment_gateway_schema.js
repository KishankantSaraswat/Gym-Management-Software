import { DataTypes } from 'sequelize';
import { sequelize } from '../database/db.js';

// 1. API Provider (e.g., Cashfree, Razorpay, PhonePe, Paytm)
export const ApiProvider = sequelize.define('ApiProvider', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  name: { type: DataTypes.STRING(100), allowNull: false, unique: true },
  displayName: { type: DataTypes.STRING(150), allowNull: false, field: 'display_name' },
  logoUrl: { type: DataTypes.TEXT, allowNull: true, field: 'logo_url' },
  status: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  crUsr: { type: DataTypes.INTEGER, allowNull: true, field: 'cr_usr' },
  mdUsr: { type: DataTypes.INTEGER, allowNull: true, field: 'md_usr' }
}, {
  tableName: 'api_provider',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at'
});

// 2. API Configuration (Endpoints, Method, Headers, Body Templates)
export const ApiConfiguration = sequelize.define('ApiConfiguration', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  name: { type: DataTypes.STRING(100), allowNull: false },
  apiProvider: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'api_provider',
    references: { model: 'api_provider', key: 'id' }
  },
  apiFor: { type: DataTypes.STRING(50), allowNull: false, field: 'api_for' }, // payment_link, create_order, verify_payment, order_status, refund
  apiUrl: { type: DataTypes.STRING(1000), allowNull: false, field: 'api_url' },
  apiMethod: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'POST', field: 'api_method' },
  headersJson: { type: DataTypes.TEXT, allowNull: true, field: 'headers_json' },
  authType: { type: DataTypes.STRING(20), defaultValue: 'none', field: 'auth_type' }, // none, basic, bearer, apikey
  authBasicUsername: { type: DataTypes.STRING(255), allowNull: true, field: 'auth_basic_username' },
  authBasicPassword: { type: DataTypes.TEXT, allowNull: true, field: 'auth_basic_password' },
  bodyType: { type: DataTypes.STRING(20), defaultValue: 'json', field: 'body_type' }, // json, raw, form-data
  bodyContent: { type: DataTypes.TEXT, allowNull: true, field: 'body_content' },
  bodyJson: { type: DataTypes.JSONB, allowNull: true, field: 'body_json' },
  responseKey: { type: DataTypes.STRING(100), allowNull: true, field: 'response_key' },
  responseSuccessValue: { type: DataTypes.STRING(100), allowNull: true, field: 'response_success_value' },
  requestTimeout: { type: DataTypes.INTEGER, defaultValue: 30, field: 'request_timeout' },
  status: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  crUsr: { type: DataTypes.INTEGER, allowNull: true, field: 'cr_usr' },
  mdUsr: { type: DataTypes.INTEGER, allowNull: true, field: 'md_usr' }
}, {
  tableName: 'api_configuration',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at'
});

// 3. API Accounts (Merchant Credentials per Provider)
export const ApiAccount = sequelize.define('ApiAccount', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  apiProviderId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'api_provider_id',
    references: { model: 'api_provider', key: 'id' }
  },
  name: { type: DataTypes.STRING(255), allowNull: false },
  apiKey: { type: DataTypes.TEXT, allowNull: true, field: 'api_key' },
  apiSecret: { type: DataTypes.TEXT, allowNull: true, field: 'api_secret' },
  appId: { type: DataTypes.STRING(255), allowNull: true, field: 'app_id' },
  apiUserName: { type: DataTypes.STRING(255), allowNull: true, field: 'api_user_name' },
  apiUserPassword: { type: DataTypes.STRING(255), allowNull: true, field: 'api_user_password' },
  webhookSecret: { type: DataTypes.STRING(100), allowNull: true, field: 'webhook_secret' },
  isPaymentAccount: { type: DataTypes.BOOLEAN, defaultValue: true, field: 'is_payment_account' },
  isPlatformAccount: { type: DataTypes.BOOLEAN, defaultValue: false, field: 'is_platform_account' },
  accountScope: { type: DataTypes.STRING(20), defaultValue: 'client', field: 'account_scope' },
  status: { type: DataTypes.BOOLEAN, defaultValue: true },
  crUsr: { type: DataTypes.INTEGER, allowNull: true, field: 'cr_usr' },
  mdUsr: { type: DataTypes.INTEGER, allowNull: true, field: 'md_usr' }
}, {
  tableName: 'api_accounts',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at'
});

// 4. Client Payment Gateway Mapping (Gym Client <-> Payment Account)
export const ClientPaymentGatewayMapping = sequelize.define('ClientPaymentGatewayMapping', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  gymId: { type: DataTypes.INTEGER, allowNull: false, field: 'gym_id' },
  apiAccountId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'api_account_id',
    references: { model: 'api_accounts', key: 'id' }
  },
  isDefault: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false, field: 'is_default' },
  status: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  crUsr: { type: DataTypes.INTEGER, allowNull: true, field: 'cr_usr' },
  mdUsr: { type: DataTypes.INTEGER, allowNull: true, field: 'md_usr' }
}, {
  tableName: 'client_payment_gateway_mapping',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at'
});

// 5. Payment Transaction
export const PaymentTransaction = sequelize.define('GatewayPaymentTransaction', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  transactionNo: { type: DataTypes.STRING(100), allowNull: false, unique: true, field: 'transaction_no' },
  gymId: { type: DataTypes.INTEGER, allowNull: false, field: 'gym_id' },
  companyId: { type: DataTypes.INTEGER, allowNull: true, field: 'company_id' },
  subscriptionId: { type: DataTypes.INTEGER, allowNull: true, field: 'subscription_id' },
  paymentPurpose: { type: DataTypes.STRING(30), allowNull: false, defaultValue: 'member_plan', field: 'payment_purpose' },
  userId: { type: DataTypes.INTEGER, allowNull: false, field: 'user_id' },
  planId: { type: DataTypes.INTEGER, allowNull: true, field: 'plan_id' },
  paymentAccountId: { type: DataTypes.INTEGER, allowNull: true, field: 'payment_account_id' },
  providerName: { type: DataTypes.STRING(50), allowNull: true, field: 'provider_name' },
  gatewayOrderId: { type: DataTypes.STRING(255), allowNull: true, field: 'gateway_order_id' },
  gatewayPaymentId: { type: DataTypes.STRING(255), allowNull: true, field: 'gateway_payment_id' },
  amount: { type: DataTypes.NUMERIC(10, 2), allowNull: false },
  currency: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'INR' },
  paymentLink: { type: DataTypes.TEXT, allowNull: true, field: 'payment_link' },
  qrCode: { type: DataTypes.TEXT, allowNull: true, field: 'qr_code' },
  status: { type: DataTypes.STRING(30), allowNull: false, defaultValue: 'created' }, // created, pending, successful, failed, refunded
  rawInitResponse: { type: DataTypes.JSONB, allowNull: true, field: 'raw_init_response' },
  rawVerifyResponse: { type: DataTypes.JSONB, allowNull: true, field: 'raw_verify_response' },
  failureReason: { type: DataTypes.TEXT, allowNull: true, field: 'failure_reason' },
  completedAt: { type: DataTypes.DATE, allowNull: true, field: 'completed_at' },
  metadata: { type: DataTypes.JSONB, allowNull: true }
}, {
  tableName: 'payment_transaction',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at'
});

// 6. Payment Gateway Logs
export const PaymentGatewayLog = sequelize.define('PaymentGatewayLog', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  transactionId: { type: DataTypes.INTEGER, allowNull: true, field: 'transaction_id' },
  gymId: { type: DataTypes.INTEGER, allowNull: true, field: 'gym_id' },
  providerName: { type: DataTypes.STRING(50), allowNull: true, field: 'provider_name' },
  apiFor: { type: DataTypes.STRING(50), allowNull: true, field: 'api_for' },
  requestUrl: { type: DataTypes.TEXT, allowNull: true, field: 'request_url' },
  requestMethod: { type: DataTypes.STRING(10), allowNull: true, field: 'request_method' },
  requestHeaders: { type: DataTypes.JSONB, allowNull: true, field: 'request_headers' },
  requestBody: { type: DataTypes.JSONB, allowNull: true, field: 'request_body' },
  responseStatus: { type: DataTypes.INTEGER, allowNull: true, field: 'response_status' },
  responseBody: { type: DataTypes.JSONB, allowNull: true, field: 'response_body' },
  executionTimeMs: { type: DataTypes.INTEGER, allowNull: true, field: 'execution_time_ms' },
  errorMessage: { type: DataTypes.TEXT, allowNull: true, field: 'error_message' }
}, {
  tableName: 'payment_gateway_logs',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: false
});

// 7. Payment Webhook Logs
export const PaymentWebhookLog = sequelize.define('PaymentWebhookLog', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  providerName: { type: DataTypes.STRING(50), allowNull: true, field: 'provider_name' },
  eventType: { type: DataTypes.STRING(100), allowNull: true, field: 'event_type' },
  headers: { type: DataTypes.JSONB, allowNull: true },
  payload: { type: DataTypes.JSONB, allowNull: true },
  signature: { type: DataTypes.STRING(500), allowNull: true },
  isVerified: { type: DataTypes.BOOLEAN, defaultValue: false, field: 'is_verified' },
  processingStatus: { type: DataTypes.STRING(50), defaultValue: 'pending', field: 'processing_status' },
  errorMessage: { type: DataTypes.TEXT, allowNull: true, field: 'error_message' }
}, {
  tableName: 'payment_webhook_logs',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: false
});

// 8. Payment Refund
export const PaymentRefund = sequelize.define('GatewayPaymentRefund', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  transactionId: { type: DataTypes.INTEGER, allowNull: false, field: 'transaction_id' },
  refundNo: { type: DataTypes.STRING(100), allowNull: false, unique: true, field: 'refund_no' },
  gatewayRefundId: { type: DataTypes.STRING(255), allowNull: true, field: 'gateway_refund_id' },
  amount: { type: DataTypes.NUMERIC(10, 2), allowNull: false },
  reason: { type: DataTypes.TEXT, allowNull: true },
  status: { type: DataTypes.STRING(30), allowNull: false, defaultValue: 'initiated' },
  rawResponse: { type: DataTypes.JSONB, allowNull: true, field: 'raw_response' }
}, {
  tableName: 'payment_refund',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at'
});

// ============================================================================
// ASSOCIATIONS
// ============================================================================
ApiProvider.hasMany(ApiConfiguration, { foreignKey: 'api_provider', as: 'ApiConfig' });
ApiConfiguration.belongsTo(ApiProvider, { foreignKey: 'api_provider', as: 'provider' });

ApiProvider.hasMany(ApiAccount, { foreignKey: 'api_provider_id', as: 'accounts' });
ApiAccount.belongsTo(ApiProvider, { foreignKey: 'api_provider_id', as: 'accountApiProvider' });

ApiAccount.hasMany(ClientPaymentGatewayMapping, { foreignKey: 'api_account_id', as: 'clientMappings' });
ClientPaymentGatewayMapping.belongsTo(ApiAccount, { foreignKey: 'api_account_id', as: 'account' });

PaymentTransaction.belongsTo(ApiAccount, { foreignKey: 'payment_account_id', as: 'paymentAccount' });
PaymentTransaction.hasMany(PaymentRefund, { foreignKey: 'transaction_id', as: 'refunds' });
PaymentRefund.belongsTo(PaymentTransaction, { foreignKey: 'transaction_id', as: 'transaction' });
PaymentTransaction.hasMany(PaymentGatewayLog, { foreignKey: 'transaction_id', as: 'gatewayLogs' });


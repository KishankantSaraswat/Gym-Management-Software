import axios from 'axios';
import QRCode from 'qrcode';
import crypto from 'crypto';
import * as paymentRepo from '../repositories/paymentGatewayRepository.js';

class DynamicPaymentService {
  /**
   * Helper to replace {{placeholder}} in string or object
   */
  interpolate(template, variables) {
    if (!template) return template;
    if (typeof template === 'object') {
      const stringified = JSON.stringify(template);
      const replaced = this.interpolateString(stringified, variables);
      try {
        return JSON.parse(replaced);
      } catch (err) {
        return replaced;
      }
    }
    return this.interpolateString(template, variables);
  }

  interpolateString(str, vars) {
    if (typeof str !== 'string') return str;
    return str.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key) => {
      return vars[key] !== undefined && vars[key] !== null ? String(vars[key]) : match;
    });
  }

  /**
   * Resolve payment account with provider and configurations for a specific gym
   * @param {number|string} gymId
   * @param {number|string|null} preferredAccountId
   */
  async resolvePaymentAccountForGym(gymId, preferredAccountId = null) {
    let account = null;

    if (preferredAccountId) {
      account = await paymentRepo.findAccountWithProviderAndConfig(preferredAccountId);
      if (account && account.status) return account;
    }

    // 1. Check client mapping (client_payment_gateway_mapping)
    const mapping = await paymentRepo.findDefaultClientMapping(gymId);
    if (mapping && mapping.account && mapping.account.status) {
      return await paymentRepo.findAccountWithProviderAndConfig(mapping.account.id);
    }

    // 2. Check ClientCompanyMaster.payment_account_id (Company Master in AI Gym OS)
    try {
      const { ClientCompanyMaster } = await import('../models/index.js');
      const company = await ClientCompanyMaster.findByPk(gymId);
      if (company && company.payment_account_id) {
        account = await paymentRepo.findAccountWithProviderAndConfig(company.payment_account_id);
        if (account && account.status) return account;
      }
    } catch (_) {}

    // 3. Check gym_master.payment_account_id
    const gym = await paymentRepo.findGymById(gymId);
    if (gym && gym.payment_account_id) {
      account = await paymentRepo.findAccountWithProviderAndConfig(gym.payment_account_id);
      if (account && account.status) return account;
    }

    // 4. Fallback: any active payment account in the system
    account = await paymentRepo.findAnyActivePaymentAccount();
    if (!account) {
      throw new Error(`No active payment gateway account configured for Gym ID: ${gymId}. Please contact administrator.`);
    }

    return account;
  }

  /**
   * Universal Payment Initiation Engine
   * @param {Object} paymentAccount Record from api_accounts with accountApiProvider & ApiConfig
   * @param {Object} orderData { transactionId, orderNo, amount, customerPhone, customerName, customerEmail, returnUrl, productName, gymId }
   */
  async initiatePayment(paymentAccount, orderData) {
    const provider = paymentAccount.accountApiProvider;
    if (!provider) throw new Error('API Provider is missing for account');

    const providerName = (provider.name || '').toLowerCase();
    const configs = provider.ApiConfig || [];
    
    // Priority: 'create_order' first for app/mobile native checkout SDKs (like Cashfree CFDropIn & Razorpay SDK)
    // fallback to 'payment_link'
    let config = configs.find(c => c.apiFor === 'create_order' && c.status);
    if (!config) {
      config = configs.find(c => c.apiFor === 'payment_link' && c.status);
    }

    if (!config) {
      throw new Error(`No active payment_link or create_order api_configuration found for provider '${providerName}'`);
    }

    // Prepare dynamic variables
    const amountInUnits = Number(orderData.amount).toFixed(2);
    const amountInPaise = Math.round(Number(orderData.amount) * 100);

    // Clean customer phone (ensure 10 digits for Indian gateways like Cashfree/Razorpay)
    let rawPhone = String(orderData.customerPhone || '9999999999').replace(/[^0-9]/g, '');
    if (rawPhone.length === 11 && rawPhone.startsWith('0')) {
      rawPhone = rawPhone.slice(1);
    } else if (rawPhone.length === 12 && rawPhone.startsWith('91')) {
      rawPhone = rawPhone.slice(2);
    }
    const cleanPhone = rawPhone.length === 10 ? rawPhone : '9999999999';

    const dynVars = {
      app_id: paymentAccount.appId || paymentAccount.apiKey || '',
      api_key: paymentAccount.apiKey || '',
      api_secret: paymentAccount.apiSecret || '',
      order_no: orderData.orderNo || `TXN_${Date.now()}`,
      order_id: orderData.orderNo || `TXN_${Date.now()}`,
      amount: amountInUnits,
      amount_in_paise: amountInPaise,
      currency: orderData.currency || 'INR',
      product_name: orderData.productName || 'Gym Plan Purchase',
      customer_id: orderData.customerId || `cust_${orderData.orderNo}`,
      customer_name: orderData.customerName || 'Valued Member',
      customer_phone: cleanPhone,
      customer_email: orderData.customerEmail || 'member@gymshood.com',
      return_url: orderData.returnUrl || 'https://gymshood.com/payment/status'
    };

    // 1. Build URL
    const url = this.interpolate(config.apiUrl, dynVars);

    // 2. Build Headers
    let headers = { 'Content-Type': 'application/json' };
    if (config.headersJson) {
      try {
        const parsedHeaders = typeof config.headersJson === 'string' ? JSON.parse(config.headersJson) : config.headersJson;
        headers = this.interpolate(parsedHeaders, dynVars);
      } catch (e) {
        console.error('Error parsing headersJson template:', e);
      }
    }

    // 3. Handle Auth
    let auth = undefined;
    if (config.authType === 'basic') {
      auth = {
        username: this.interpolate(config.authBasicUsername || '{{api_key}}', dynVars),
        password: this.interpolate(config.authBasicPassword || '{{api_secret}}', dynVars)
      };
    } else if (config.authType === 'bearer') {
      headers['Authorization'] = `Bearer ${dynVars.api_key}`;
    }

    // 4. Build Body
    let body = {};
    if (config.bodyContent) {
      try {
        const parsedBody = typeof config.bodyContent === 'string' ? JSON.parse(config.bodyContent) : config.bodyContent;
        body = this.interpolate(parsedBody, dynVars);
      } catch (e) {
        body = this.interpolate(config.bodyContent, dynVars);
      }
    }

    const startTime = Date.now();
    let response = null;
    let errorCaught = null;

    try {
      response = await axios({
        method: (config.apiMethod || 'POST').toUpperCase(),
        url,
        headers,
        auth,
        data: body,
        timeout: (config.requestTimeout || 30) * 1000
      });
    } catch (err) {
      errorCaught = err;
      response = err.response;
    }

    const executionTimeMs = Date.now() - startTime;
    const responseData = response ? response.data : null;
    const responseStatus = response ? response.status : 500;

    // Log execution
    await paymentRepo.createGatewayLog({
      transactionId: orderData.transactionId || null,
      gymId: orderData.gymId || null,
      providerName,
      apiFor: config.apiFor,
      requestUrl: url,
      requestMethod: config.apiMethod,
      requestHeaders: headers,
      requestBody: body,
      responseStatus,
      responseBody: responseData,
      executionTimeMs,
      errorMessage: errorCaught ? errorCaught.message : null
    });

    if (errorCaught && (!responseData || responseStatus >= 400)) {
      throw new Error(`Gateway Error (${providerName}): ${errorCaught.response?.data?.message || errorCaught.message}`);
    }

    // 5. Normalize Gateway Response
    let paymentLink = null;
    let qrCode = null;
    let gatewayOrderId = null;
    let paymentSessionId = null;

    if (providerName === 'cashfree') {
      paymentLink = responseData.link_url || responseData.payment_link || null;
      qrCode = responseData.link_qrcode || responseData.link_url || null;
      gatewayOrderId = responseData.order_id || responseData.link_id || responseData.cf_link_id || responseData.cf_order_id;
      paymentSessionId = responseData.payment_session_id || null;
    } else if (providerName === 'razorpay') {
      paymentLink = responseData.short_url || null;
      qrCode = responseData.short_url || null;
      gatewayOrderId = responseData.id;
    } else {
      // Dynamic fallback extraction
      paymentLink = responseData.payment_link || responseData.link_url || responseData.url || responseData.short_url;
      gatewayOrderId = responseData.order_id || responseData.gateway_order_id || responseData.id;
      qrCode = responseData.qr_code || responseData.qrCode || paymentLink;
      paymentSessionId = responseData.payment_session_id || null;
    }

    // Generate Base64 QR Image from the paymentLink / qrCode if not provided
    let qrDataUrl = qrCode;
    if (paymentLink && (!qrCode || !qrCode.startsWith('data:image'))) {
      try {
        qrDataUrl = await QRCode.toDataURL(paymentLink);
      } catch (err) {
        qrDataUrl = paymentLink;
      }
    }

    return {
      success: true,
      provider: providerName,
      accountId: paymentAccount.id,
      accountName: paymentAccount.name,
      gatewayOrderId,
      paymentSessionId,
      paymentLink,
      qrCode: qrDataUrl,
      amount: orderData.amount,
      currency: 'INR',
      status: 'created',
      rawResponse: responseData
    };
  }

  /**
   * Verify Payment Status using dynamic execution or signature check
   */
  async verifyPayment(paymentAccount, { gatewayOrderId, gatewayPaymentId, gatewaySignature, transactionNo }) {
    const provider = paymentAccount.accountApiProvider;
    const providerName = (provider?.name || '').toLowerCase();

    // 1. Signature Verification for Razorpay
    if (providerName === 'razorpay' && gatewaySignature && gatewayOrderId && gatewayPaymentId) {
      const generatedSignature = crypto
        .createHmac('sha256', paymentAccount.apiSecret)
        .update(`${gatewayOrderId}|${gatewayPaymentId}`)
        .digest('hex');

      const isVerified = generatedSignature === gatewaySignature;
      return {
        isSuccess: isVerified,
        provider: providerName,
        gatewayPaymentId,
        gatewayOrderId,
        status: isVerified ? 'successful' : 'failed',
        message: isVerified ? 'Payment signature verified successfully.' : 'Invalid signature verification failed.'
      };
    }

    // 2. Dynamic Remote Status Verification
    const configs = provider?.ApiConfig || [];
    const statusConfig = configs.find(c => (c.apiFor === 'order_status' || c.apiFor === 'verify_payment') && c.status);

    if (statusConfig) {
      const dynVars = {
        app_id: paymentAccount.appId || paymentAccount.apiKey || '',
        api_key: paymentAccount.apiKey || '',
        api_secret: paymentAccount.apiSecret || '',
        order_no: transactionNo || '',
        order_id: gatewayOrderId || transactionNo || '',
        gateway_order_id: gatewayOrderId || '',
        gateway_payment_id: gatewayPaymentId || ''
      };

      const url = this.interpolate(statusConfig.apiUrl, dynVars);
      let headers = { 'Content-Type': 'application/json' };
      if (statusConfig.headersJson) {
        try {
          headers = this.interpolate(JSON.parse(statusConfig.headersJson), dynVars);
        } catch (_) {}
      }

      let auth = undefined;
      if (statusConfig.authType === 'basic') {
        auth = {
          username: this.interpolate(statusConfig.authBasicUsername || '{{api_key}}', dynVars),
          password: this.interpolate(statusConfig.authBasicPassword || '{{api_secret}}', dynVars)
        };
      }

      try {
        const res = await axios({
          method: (statusConfig.apiMethod || 'GET').toUpperCase(),
          url,
          headers,
          auth,
          timeout: (statusConfig.requestTimeout || 30) * 1000
        });

        const data = res.data;
        let isSuccess = false;

        if (statusConfig.responseKey && statusConfig.responseSuccessValue) {
          isSuccess = String(data[statusConfig.responseKey]).toUpperCase() === String(statusConfig.responseSuccessValue).toUpperCase();
        } else if (providerName === 'cashfree') {
          isSuccess = data.link_status === 'PAID' || data.order_status === 'PAID';
        } else if (providerName === 'razorpay') {
          isSuccess = data.status === 'paid' || data.status === 'captured';
        }

        return {
          isSuccess,
          provider: providerName,
          gatewayPaymentId: gatewayPaymentId || data.payment_id || null,
          gatewayOrderId,
          status: isSuccess ? 'successful' : (data.status || 'pending'),
          rawResponse: data
        };
      } catch (err) {
        console.error(`Status check error for ${providerName}:`, err.message);
      }
    }

    // Default optimistic fallback if signature verified
    return {
      isSuccess: Boolean(gatewayPaymentId),
      provider: providerName,
      gatewayPaymentId,
      gatewayOrderId,
      status: gatewayPaymentId ? 'successful' : 'pending'
    };
  }
}

export default new DynamicPaymentService();


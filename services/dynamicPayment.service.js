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

    // Derive environment ('sandbox' | 'production')
    let environment = paymentAccount.environment
      ? String(paymentAccount.environment).toLowerCase()
      : null;
    if (!environment) {
      const lowerUrl = String(url || '').toLowerCase();
      const apiKeyStr = String(paymentAccount.apiKey || paymentAccount.appId || '');
      if (
        lowerUrl.includes('sandbox') ||
        lowerUrl.includes('test') ||
        apiKeyStr.startsWith('rzp_test_') ||
        apiKeyStr.startsWith('TEST')
      ) {
        environment = 'sandbox';
      } else {
        environment = 'production';
      }
    }

    return {
      success: true,
      provider: providerName,
      environment,
      apiFor: config.apiFor,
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
  async verifyPayment(paymentAccount, { gatewayOrderId, gatewayPaymentId, gatewaySignature, transactionNo, rawInitResponse, transactionId, gymId }) {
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
        isFailed: !isVerified,
        isPending: false,
        provider: providerName,
        gatewayPaymentId,
        gatewayOrderId,
        status: isVerified ? 'successful' : 'failed',
        message: isVerified ? 'Payment signature verified successfully.' : 'Invalid signature verification failed.'
      };
    }

    // 2. Dynamic Remote Status Verification (when order_status / verify_payment config exists)
    const configs = provider?.ApiConfig || [];
    const statusConfig = configs.find(c => (c.apiFor === 'order_status' || c.apiFor === 'verify_payment') && c.status);

    const dynVars = {
      app_id: paymentAccount.appId || paymentAccount.apiKey || '',
      api_key: paymentAccount.apiKey || '',
      api_secret: paymentAccount.apiSecret || '',
      order_no: transactionNo || '',
      order_id: gatewayOrderId || transactionNo || '',
      gateway_order_id: gatewayOrderId || '',
      gateway_payment_id: gatewayPaymentId || ''
    };

    if (statusConfig) {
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
        let isFailed = false;
        let statusToken = '';

        if (statusConfig.responseKey && statusConfig.responseSuccessValue) {
          statusToken = String(data[statusConfig.responseKey] || '').toUpperCase();
          isSuccess = statusToken === String(statusConfig.responseSuccessValue).toUpperCase();
          isFailed = ['FAILED', 'CANCELLED', 'EXPIRED', 'TERMINATED'].includes(statusToken);
        } else if (providerName === 'cashfree') {
          statusToken = String(data.link_status || data.order_status || data.payment_status || '').toUpperCase();
          isSuccess = statusToken === 'PAID';
          isFailed = ['EXPIRED', 'CANCELLED', 'TERMINATED', 'FAILED'].includes(statusToken);
        } else if (providerName === 'razorpay') {
          statusToken = String(data.status || '').toLowerCase();
          isSuccess = statusToken === 'paid' || statusToken === 'captured';
          isFailed = ['failed', 'cancelled', 'expired'].includes(statusToken);
        }

        const isPending = !isSuccess && !isFailed;
        return {
          isSuccess,
          isFailed,
          isPending,
          provider: providerName,
          gatewayPaymentId: gatewayPaymentId || data.cf_payment_id || data.payment_id || (data.cf_link_id ? String(data.cf_link_id) : null),
          gatewayOrderId: gatewayOrderId || data.link_id || data.order_id || null,
          status: isSuccess ? 'successful' : (isFailed ? 'failed' : 'pending'),
          gatewayStatus: statusToken || data.status || 'pending',
          message: isSuccess
            ? 'Payment verified successfully.'
            : (isFailed ? `Payment ${statusToken || 'failed'} at gateway.` : 'Payment is still awaiting confirmation at gateway.'),
          rawResponse: data
        };
      } catch (err) {
        console.error(`Status check error for ${providerName}:`, err.message);
      }
    }

    // 2b. Built-in Provider API Fallback when no explicit order_status config row is registered
    const lookupId = gatewayOrderId || rawInitResponse?.link_id || rawInitResponse?.order_id || transactionNo;
    if (providerName === 'cashfree' && lookupId) {
      const linkConfig = configs.find(c => c.apiFor === 'payment_link' && c.status);
      const orderConfig = configs.find(c => c.apiFor === 'create_order' && c.status);
      const isPaymentLink = Boolean(
        rawInitResponse?.cf_link_id ||
        rawInitResponse?.link_id ||
        rawInitResponse?.link_url ||
        (!rawInitResponse?.payment_session_id && linkConfig)
      );

      const baseTemplateUrl = isPaymentLink
        ? (linkConfig?.apiUrl || (paymentAccount.environment === 'production' ? 'https://api.cashfree.com/pg/links' : 'https://sandbox.cashfree.com/pg/links'))
        : (orderConfig?.apiUrl || (paymentAccount.environment === 'production' ? 'https://api.cashfree.com/pg/orders' : 'https://sandbox.cashfree.com/pg/orders'));

      const targetId = isPaymentLink
        ? (rawInitResponse?.link_id || gatewayOrderId || transactionNo)
        : (gatewayOrderId || rawInitResponse?.order_id || transactionNo);
      const verifyUrl = `${String(baseTemplateUrl).replace(/\/+$/, '')}/${encodeURIComponent(targetId)}`;

      let headers = {
        'Content-Type': 'application/json',
        'x-client-id': dynVars.app_id,
        'x-client-secret': dynVars.api_secret,
        'x-api-version': '2023-08-01'
      };
      const cfgWithHeaders = (isPaymentLink ? linkConfig : orderConfig) || linkConfig || orderConfig;
      if (cfgWithHeaders?.headersJson) {
        try {
          const parsed = typeof cfgWithHeaders.headersJson === 'string'
            ? JSON.parse(cfgWithHeaders.headersJson)
            : cfgWithHeaders.headersJson;
          headers = { ...headers, ...this.interpolate(parsed, dynVars) };
        } catch (_) {}
      }

      const startTime = Date.now();
      let response = null;
      let errorCaught = null;
      try {
        response = await axios({
          method: 'GET',
          url: verifyUrl,
          headers,
          timeout: ((cfgWithHeaders?.requestTimeout || 30) * 1000)
        });
      } catch (err) {
        errorCaught = err;
        response = err.response;
      }

      try {
        await paymentRepo.createGatewayLog({
          transactionId: transactionId || null,
          gymId: gymId || null,
          providerName,
          apiFor: isPaymentLink ? 'payment_link_status' : 'order_status',
          requestUrl: verifyUrl,
          requestMethod: 'GET',
          requestHeaders: headers,
          requestBody: null,
          responseStatus: response ? response.status : 500,
          responseBody: response ? response.data : null,
          executionTimeMs: Date.now() - startTime,
          errorMessage: errorCaught ? errorCaught.message : null
        });
      } catch (_) {}

      const data = response?.data || null;
      if (data && !errorCaught) {
        const statusToken = String(data.link_status || data.order_status || '').toUpperCase();
        const isSuccess = statusToken === 'PAID';
        const isFailed = ['EXPIRED', 'CANCELLED', 'TERMINATED', 'FAILED'].includes(statusToken);
        const isPending = !isSuccess && !isFailed;
        const resolvedPaymentId =
          gatewayPaymentId ||
          data.cf_payment_id ||
          data.payment_id ||
          (Array.isArray(data.payments) && data.payments[0]?.cf_payment_id) ||
          (data.cf_link_id ? String(data.cf_link_id) : null);

        return {
          isSuccess,
          isFailed,
          isPending,
          provider: providerName,
          gatewayPaymentId: resolvedPaymentId,
          gatewayOrderId: data.link_id || data.order_id || targetId,
          status: isSuccess ? 'successful' : (isFailed ? 'failed' : 'pending'),
          gatewayStatus: statusToken || 'ACTIVE',
          message: isSuccess
            ? 'Payment verified with Cashfree.'
            : (isFailed
              ? `Payment ${statusToken.toLowerCase()} at Cashfree.`
              : `Payment is still ${statusToken || 'ACTIVE'} at Cashfree. Please complete checkout first.`),
          rawResponse: data
        };
      }
    }

    if (providerName === 'razorpay' && lookupId && paymentAccount.apiKey && paymentAccount.apiSecret) {
      const isPaymentLink = String(lookupId).startsWith('plink_') || Boolean(rawInitResponse?.short_url);
      const verifyUrl = isPaymentLink
        ? `https://api.razorpay.com/v1/payment_links/${encodeURIComponent(lookupId)}`
        : `https://api.razorpay.com/v1/orders/${encodeURIComponent(lookupId)}`;
      try {
        const res = await axios({
          method: 'GET',
          url: verifyUrl,
          auth: { username: paymentAccount.apiKey, password: paymentAccount.apiSecret },
          timeout: 30000
        });
        const data = res.data || {};
        const statusToken = String(data.status || '').toLowerCase();
        const isSuccess = statusToken === 'paid' || statusToken === 'captured';
        const isFailed = ['expired', 'cancelled', 'failed'].includes(statusToken);
        const firstPayment = Array.isArray(data.payments) ? data.payments[0] : null;
        return {
          isSuccess,
          isFailed,
          isPending: !isSuccess && !isFailed,
          provider: providerName,
          gatewayPaymentId: gatewayPaymentId || firstPayment?.payment_id || data.id || null,
          gatewayOrderId: data.id || lookupId,
          status: isSuccess ? 'successful' : (isFailed ? 'failed' : 'pending'),
          gatewayStatus: statusToken || 'created',
          message: isSuccess
            ? 'Payment verified with Razorpay.'
            : (isFailed ? `Payment ${statusToken} at Razorpay.` : 'Payment is still awaiting confirmation at Razorpay.'),
          rawResponse: data
        };
      } catch (err) {
        console.error('Razorpay remote status check error:', err.message);
      }
    }

    // Default optimistic fallback only when caller supplied an explicit gatewayPaymentId
    const hasGatewayPaymentId = Boolean(gatewayPaymentId);
    return {
      isSuccess: hasGatewayPaymentId,
      isFailed: false,
      isPending: !hasGatewayPaymentId,
      provider: providerName,
      gatewayPaymentId,
      gatewayOrderId,
      status: hasGatewayPaymentId ? 'successful' : 'pending',
      message: hasGatewayPaymentId
        ? 'Payment reference confirmed.'
        : 'Payment not confirmed yet at gateway.'
    };
  }
}

export default new DynamicPaymentService();


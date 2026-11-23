import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import dotenv from 'dotenv';
dotenv.config({ path: './config/config.env' });

import { Op } from 'sequelize';
import { app } from '../app.js';
import { sequelize } from '../database/db.js';
import {
  AdminPlan,
  AdminPlanRight,
  AdminUser,
  AttendanceSettings,
  ClientCompanyMaster,
  ClientCompanyUser,
  ClientCompanyUserBranchAccess,
  CompanyMasterRight,
  CompanySubscription,
  GlobalMenuMaster,
  Gym,
  GymBranchMaster,
  GymMaster,
  PlatformInvoice,
  PlatformRevenueEntry
} from '../models/index.js';
import {
  ApiAccount,
  ApiProvider,
  PaymentTransaction,
  PaymentWebhookLog
} from '../models/payment_gateway_schema.js';
import { UserSession } from '../models/multi_tenant_schema.js';
import sessionService from '../services/sessionService.js';

const TS = Date.now();
const cleanupState = {
  sessionIds: [],
  planIds: [],
  companyIds: [],
  providerIds: [],
  accountIds: [],
  revenueIds: [],
  webhookLogIds: [],
  priorPlatformAccountIds: []
};

async function startTestServer() {
  return await new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function apiReq(baseUrl, method, path, { token = null, body = undefined, headers = {} } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  let data = null;
  try {
    data = await res.json();
  } catch (_) {
    data = null;
  }
  return { status: res.status, headers: res.headers, data };
}

const runTests = async () => {
  await sequelize.authenticate();
  const { server, baseUrl } = await startTestServer();
  let passed = 0;
  const pass = (msg) => {
    passed++;
    console.log(`✅ [PASS ${passed}] ${msg}`);
  };

  try {
    // Save prior platform accounts so test leaves DB untouched
    const existingPlatformAccs = await ApiAccount.findAll({ where: { isPlatformAccount: true }, raw: true });
    cleanupState.priorPlatformAccountIds = existingPlatformAccs.map((a) => a.id);

    // 1. Setup authentic Admin session & Client menus
    const adminUser = await AdminUser.findOne({ order: [['id', 'ASC']] });
    assert.ok(adminUser, 'Admin user #1 must exist');
    const adminSession = await sessionService.createSession({
      user: { id: adminUser.id, authz_version: 1 },
      userType: 'Admin',
      ipAddress: '127.0.0.1',
      userAgent: 'SaasBillingTest/1.0',
      expiresInDays: 1
    });
    cleanupState.sessionIds.push(adminSession.sessionId);
    const adminToken = adminSession.token;

    const clientMenus = await GlobalMenuMaster.findAll({
      where: { isClientMenu: true, isActive: true },
      order: [['id', 'ASC']],
      raw: true
    });
    assert.ok(clientMenus.length >= 2, 'Client menus must exist');

    const dashboardMenu = clientMenus.find((m) => m.menuCode === 'CLIENT_DASHBOARD') || clientMenus[0];
    const branchMenu = clientMenus.find((m) => m.menuCode === 'CLIENT_BRANCH_MASTER') || clientMenus[1];
    const workoutsMenu = clientMenus.find((m) => m.menuCode === 'WORKOUT-MANAGEMENT') || clientMenus[clientMenus.length - 1];
    const billingMenu = clientMenus.find((m) => m.menuCode === 'CLIENT_MY_PLAN');
    assert.ok(billingMenu, 'CLIENT_MY_PLAN menu must exist');

    // =========================================================================
    // TEST 1: Admin creates Starter & Pro SaaS Plans with Quotas & Menu Rights
    // =========================================================================
    const starterRights = clientMenus.map((m) => {
      const allowed = m.id === dashboardMenu.id || m.id === branchMenu.id || m.id === billingMenu.id;
      return {
        page_id: m.id,
        view_right: allowed,
        add_right: allowed,
        edit_right: allowed,
        excel_right: false,
        delete_right: false
      };
    });

    const proRights = clientMenus.map((m) => ({
      page_id: m.id,
      view_right: true,
      add_right: true,
      edit_right: true,
      excel_right: true,
      delete_right: true
    }));

    const starterRes = await apiReq(baseUrl, 'POST', '/api/v1/admin-plans/create', {
      token: adminToken,
      body: {
        code: `TEST_START_${TS}`,
        name: `Starter Test ${TS}`,
        duration: 30,
        trialDays: 7,
        graceDays: 5,
        price: 1000,
        taxPercent: 18,
        maxBranches: 1,
        maxStaffUsers: 2, // 1 owner + 1 staff
        maxMembers: 5,
        maxMembershipPlans: 3,
        featuresJson: {
          allowMultiBranch: false,
          allowBranchPermissions: false,
          allowFinancialAccounting: false
        },
        rights: starterRights
      }
    });
    assert.equal(starterRes.status, 201, `Expected 201 creating Starter plan, got ${starterRes.status}: ${JSON.stringify(starterRes.data)}`);
    const starterPlan = starterRes.data.plan;
    cleanupState.planIds.push(starterPlan.id);

    const proRes = await apiReq(baseUrl, 'POST', '/api/v1/admin-plans/create', {
      token: adminToken,
      body: {
        code: `TEST_PRO_${TS}`,
        name: `Pro Test ${TS}`,
        duration: 30,
        trialDays: 14,
        graceDays: 7,
        price: 3000,
        taxPercent: 18,
        maxBranches: 5,
        maxStaffUsers: 10,
        maxMembers: 500,
        maxMembershipPlans: 25,
        featuresJson: {
          allowMultiBranch: true,
          allowBranchPermissions: true,
          allowFinancialAccounting: true
        },
        rights: proRights
      }
    });
    assert.equal(proRes.status, 201, 'Pro plan created cleanly');
    const proPlan = proRes.data.plan;
    cleanupState.planIds.push(proPlan.id);
    pass('Admin created Starter & Pro SaaS Plans with quotas and admin_plan_rights');

    // =========================================================================
    // TEST 2: Create Test Company + Assign Starter -> Sync Rights + Client /me
    // =========================================================================
    const compRes = await apiReq(baseUrl, 'POST', '/api/v1/company', {
      token: adminToken,
      body: {
        name: `SaaS Flow Gym ${TS}`,
        email: `owner_${TS}@saasflow.test`,
        mobile_no: '9988776655',
        userName: `Owner ${TS}`,
        userEmail: `owner_${TS}@saasflow.test`,
        password: 'Password@123',
        plan_id: starterPlan.id,
        billing_mode: 'paid',
        payment_mode: 'upi',
        reference_no: `UTR_INIT_${TS}`
      }
    });
    assert.equal(compRes.status, 201, `Company creation failed: ${JSON.stringify(compRes.data)}`);
    const testCompany = compRes.data.company;
    const ownerUser = compRes.data.masterUser;
    cleanupState.companyIds.push(testCompany.id);

    // Check Starter invoice + revenue entry generated
    const invRows = await PlatformInvoice.findAll({ where: { companyId: testCompany.id } });
    const revRows = await PlatformRevenueEntry.findAll({ where: { companyId: testCompany.id, isVoided: false } });
    assert.equal(invRows.length, 1, 'Exactly 1 PlatformInvoice generated for upfront Starter payment');
    assert.equal(revRows.length, 1, 'Exactly 1 PlatformRevenueEntry generated');
    assert.equal(Number(revRows[0].amount), 1180, 'Starter 1000 + 18% GST = 1180 collected');

    // Login as Client Company Owner
    const clientLoginRes = await apiReq(baseUrl, 'POST', '/api/v1/client-company/login', {
      body: { email: `owner_${TS}@saasflow.test`, password: 'Password@123' }
    });
    assert.equal(clientLoginRes.status, 200, `Client login failed: ${JSON.stringify(clientLoginRes.data)}`);
    const clientToken = clientLoginRes.data.token;
    cleanupState.sessionIds.push(clientLoginRes.data.session_id);

    const meRes = await apiReq(baseUrl, 'GET', '/api/v1/client-company/me', { token: clientToken });
    assert.equal(meRes.status, 200);
    assert.equal(meRes.data.subscription?.plan?.id, starterPlan.id);
    assert.equal(meRes.data.requiresPayment, false);
    const hasWorkoutsRightOnStarter = meRes.data.rights.find((r) => r.pageId === workoutsMenu.id)?.viewRight;
    assert.equal(Boolean(hasWorkoutsRightOnStarter), false, 'Workouts menu excluded on Starter plan');
    assert.equal(meRes.data.subscription?.usage?.branches?.used, 1, 'HQ branch counted as 1/1 used');
    pass('Assigning Starter plan synced company_master_rights, generated GST invoice + revenue ledger & returned live /me usage');

    // =========================================================================
    // TEST 3: Quota Enforcement (Branch & Staff Limits)
    // =========================================================================
    const branch2Fail = await apiReq(baseUrl, 'POST', '/api/v1/client-company/branches', {
      token: clientToken,
      body: { branchName: 'Blocked 2nd Branch', city: 'Mumbai' }
    });
    assert.equal(branch2Fail.status, 403, `Expected 403 on 2nd branch under Starter, got ${branch2Fail.status}`);
    assert.ok(
      ['PLAN_QUOTA_EXCEEDED', 'PLAN_FEATURE_LOCKED'].includes(branch2Fail.data?.code),
      `Expected PLAN_QUOTA_EXCEEDED or PLAN_FEATURE_LOCKED, got ${branch2Fail.data?.code}`
    );

    // 1st staff (owner) is already 1/2 -> adding 1st non-owner staff succeeds (2/2), next fails!
    const staff1Ok = await apiReq(baseUrl, 'POST', '/api/v1/client-company/users', {
      token: clientToken,
      body: {
        name: `Staff One ${TS}`,
        email: `staff1_${TS}@saasflow.test`,
        password: 'Password@123'
      }
    });
    assert.equal(staff1Ok.status, 201, `Expected 1st staff (2/2) to succeed, got ${staff1Ok.status}: ${JSON.stringify(staff1Ok.data)}`);

    const staff2Fail = await apiReq(baseUrl, 'POST', '/api/v1/client-company/users', {
      token: clientToken,
      body: {
        name: `Staff Two ${TS}`,
        email: `staff2_${TS}@saasflow.test`,
        password: 'Password@123'
      }
    });
    assert.equal(staff2Fail.status, 403, `Expected 403 when exceeding 2/2 staff quota, got ${staff2Fail.status}`);
    assert.equal(staff2Fail.data?.code, 'PLAN_QUOTA_EXCEEDED');
    pass('Quota enforcement blocked extra Branch and extra Staff user with structured 403 PLAN_QUOTA_EXCEEDED');

    // =========================================================================
    // TEST 4: Custom Company Rights Override vs Resync from Plan
    // =========================================================================
    const customSaveRes = await apiReq(baseUrl, 'POST', `/admin/companies/${testCompany.id}/rights`, {
      token: adminToken,
      body: {
        rights: [
          {
            page_id: workoutsMenu.id,
            view_right: true,
            add_right: true,
            edit_right: false,
            excel_right: false,
            delete_right: false
          }
        ]
      }
    });
    assert.equal(customSaveRes.status, 200);
    assert.equal(customSaveRes.data.rights_override_mode, 'custom_override');

    // Non-forced renew must preserve custom override
    const renewNonForce = await apiReq(baseUrl, 'POST', `/api/v1/admin/billing/subscriptions/${testCompany.id}/renew`, {
      token: adminToken,
      body: {
        targetPlanId: starterPlan.id,
        actionType: 'renew',
        cycles: 1,
        paymentMode: 'cash',
        referenceNo: `CASH_${TS}`,
        syncRights: true,
        forceSyncRights: false
      }
    });
    assert.equal(renewNonForce.status, 200);
    const customRightStillOn = await CompanyMasterRight.findOne({
      where: { company_id: testCompany.id, page_id: workoutsMenu.id }
    });
    assert.equal(Boolean(customRightStillOn?.view_right), true, 'Custom override preserved across non-forced plan sync');

    // Forced resync from plan restores Starter permissions
    const resyncRes = await apiReq(baseUrl, 'POST', `/admin/companies/${testCompany.id}/rights/sync-from-plan`, {
      token: adminToken,
      body: { planId: starterPlan.id }
    });
    assert.equal(resyncRes.status, 200);
    assert.equal(resyncRes.data.rights_override_mode, 'plan_synced');
    const restoredRight = await CompanyMasterRight.findOne({
      where: { company_id: testCompany.id, page_id: workoutsMenu.id }
    });
    assert.equal(Boolean(restoredRight?.view_right), false, 'Forced resync restored Starter rights');
    pass('Custom Company Permission overrides survived non-forced sync and reset cleanly on forced Resync from Plan');

    // =========================================================================
    // TEST 5: Grace Period Warning vs Hard Expiry Lockout (402)
    // =========================================================================
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const twoDaysAhead = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    await ClientCompanyMaster.update(
      {
        subscription_expiry_date: yesterday,
        grace_until: twoDaysAhead,
        subscription_status: 'active'
      },
      { where: { id: testCompany.id } }
    );

    const graceBranchGet = await apiReq(baseUrl, 'GET', '/api/v1/client-company/users', { token: clientToken });
    assert.equal(graceBranchGet.status, 200, 'Grace period still permits access');
    assert.equal(graceBranchGet.headers.get('x-subscription-warning'), 'GRACE_PERIOD', 'Grace header must be present');

    // Now expire grace_until -> Hard Lock (402)
    await ClientCompanyMaster.update(
      { grace_until: yesterday },
      { where: { id: testCompany.id } }
    );

    const lockedOperational = await apiReq(baseUrl, 'GET', '/api/v1/client-company/users', { token: clientToken });
    assert.equal(lockedOperational.status, 402, `Expected 402 on hard-expired operational route, got ${lockedOperational.status}`);
    assert.equal(lockedOperational.data?.requiresPayment, true);
    assert.equal(lockedOperational.data?.code, 'SUBSCRIPTION_REQUIRED');

    // Client /me and Billing overview remain accessible for renewal
    const overviewWhileLocked = await apiReq(baseUrl, 'GET', '/api/v1/partner-subscription/overview', { token: clientToken });
    assert.equal(overviewWhileLocked.status, 200, 'Partner subscription overview must remain accessible when locked');
    assert.equal(overviewWhileLocked.data.subscription?.isLocked, true);
    pass('Grace period emitted X-Subscription-Warning and Hard Expiry returned 402 while keeping billing overview open');

    // =========================================================================
    // TEST 6: Dynamic PG Checkout (Razorpay Platform Account) + Verify + Duplicate Webhook Idempotency
    // =========================================================================
    const existingRzp = await ApiProvider.findOne({ where: { name: 'razorpay' } });
    let testProvider = existingRzp;
    if (!testProvider) {
      testProvider = await ApiProvider.create({
        name: 'razorpay',
        displayName: 'Razorpay',
        status: true
      });
      cleanupState.providerIds.push(testProvider.id);
    }

    const rzpSecret = 'test_rzp_secret_12345';
    const platformAccRes = await apiReq(baseUrl, 'POST', '/api/v1/payment-gateways/accounts', {
      token: adminToken,
      body: {
        name: `Platform Razorpay ${TS}`,
        apiProviderId: testProvider.id,
        apiKey: 'rzp_test_key_123',
        apiSecret: rzpSecret,
        isPaymentAccount: true,
        isPlatformAccount: true,
        status: true
      }
    });
    assert.equal(platformAccRes.status, 201);
    const platformAccId = platformAccRes.data.data.id;
    cleanupState.accountIds.push(platformAccId);

    // Ensure test has predictable active subscription with 15 days left so upgrade also tests proration credit!
    const fifteenDaysAhead = new Date(Date.now() + 15 * 24 * 60 * 60 * 1000);
    await ClientCompanyMaster.update(
      {
        subscription_expiry_date: fifteenDaysAhead,
        grace_until: new Date(fifteenDaysAhead.getTime() + 5 * 86400000),
        subscription_status: 'active'
      },
      { where: { id: testCompany.id } }
    );

    const previewUpgrade = await apiReq(baseUrl, 'POST', '/api/v1/partner-subscription/preview', {
      token: clientToken,
      body: { targetPlanId: proPlan.id, actionType: 'upgrade', cycles: 1 }
    });
    assert.equal(previewUpgrade.status, 200);
    assert.ok(previewUpgrade.data.preview.prorationCredit > 0, 'Proration credit applied for unused Starter days');

    // Simulate checkout order record + verify signature against Platform Razorpay Account
    // (Using local order creation to avoid outbound HTTP to Razorpay in offline test env)
    const upgradeTxnNo = `SUBTXN_UPG_${TS}`;
    const gwOrderId = `order_rzp_${TS}`;
    const gwPayId = `pay_rzp_${TS}`;
    const gwSig = crypto.createHmac('sha256', rzpSecret).update(`${gwOrderId}|${gwPayId}`).digest('hex');

    await PaymentTransaction.create({
      transactionNo: upgradeTxnNo,
      gymId: testCompany.id,
      companyId: testCompany.id,
      paymentPurpose: 'saas_subscription',
      userId: ownerUser.id,
      planId: proPlan.id,
      paymentAccountId: platformAccId,
      providerName: 'razorpay',
      gatewayOrderId: gwOrderId,
      amount: previewUpgrade.data.preview.netPayable,
      currency: 'INR',
      status: 'pending',
      metadata: { actionType: 'upgrade', cycles: 1 }
    });

    const verifyRes = await apiReq(baseUrl, 'POST', '/api/v1/partner-subscription/verify', {
      token: clientToken,
      body: {
        transactionNo: upgradeTxnNo,
        gatewayOrderId: gwOrderId,
        gatewayPaymentId: gwPayId,
        gatewaySignature: gwSig
      }
    });
    assert.equal(verifyRes.status, 200, `Expected verify 200, got ${verifyRes.status}: ${JSON.stringify(verifyRes.data)}`);
    assert.equal(verifyRes.data.evaluation?.plan?.id, proPlan.id);

    // Duplicate webhook hit must be 100% idempotent (must NOT create a second invoice or revenue entry!)
    const webhookRes = await apiReq(baseUrl, 'POST', '/api/v1/payment-gateways/webhook/razorpay', {
      body: {
        event: 'order.paid',
        payload: {
          order: { entity: { id: gwOrderId } },
          payment: { entity: { id: gwPayId, order_id: gwOrderId } }
        }
      }
    });
    assert.equal(webhookRes.status, 200);
    const txnRowsWithThisOrder = await PlatformRevenueEntry.count({
      where: { companyId: testCompany.id, referenceNo: upgradeTxnNo, isVoided: false }
    });
    assert.equal(txnRowsWithThisOrder, 1, 'Duplicate webhook did not duplicate revenue ledger entry');

    // Now on Pro plan -> 2nd branch creation MUST succeed AND Workouts right must be enabled!
    const branch2Ok = await apiReq(baseUrl, 'POST', '/api/v1/client-company/branches', {
      token: clientToken,
      body: { branchName: `Pro Second Branch ${TS}`, city: 'Pune' }
    });
    assert.equal(branch2Ok.status, 201, `Expected 2nd branch to succeed on Pro, got ${branch2Ok.status}: ${JSON.stringify(branch2Ok.data)}`);

    const meAfterPro = await apiReq(baseUrl, 'GET', '/api/v1/client-company/me', { token: clientToken });
    const hasWorkoutsNow = meAfterPro.data.rights.find((r) => r.pageId === workoutsMenu.id)?.viewRight;
    assert.equal(Boolean(hasWorkoutsNow), true, 'Pro upgrade automatically unlocked Workouts permission');
    pass('Upgraded Starter -> Pro with HMAC verification + webhook idempotency, unlocking 2nd branch and Pro menus');

    // =========================================================================
    // TEST 7: Admin Manual Revenue Entry, Voiding, Revenue Summary & Expiry Tracker
    // =========================================================================
    const manualRevRes = await apiReq(baseUrl, 'POST', '/api/v1/admin/billing/revenue/entries', {
      token: adminToken,
      body: {
        companyId: testCompany.id,
        entryType: 'setup_fee',
        direction: 'credit',
        amount: 5000,
        taxPercent: 18,
        paymentMode: 'bank_transfer',
        referenceNo: `NEFT_SETUP_${TS}`,
        notes: 'Onboarding setup fee',
        createInvoice: true
      }
    });
    assert.equal(manualRevRes.status, 201);
    const setupEntryId = manualRevRes.data.entry.id;
    cleanupState.revenueIds.push(setupEntryId);

    const voidEntryRes = await apiReq(baseUrl, 'POST', '/api/v1/admin/billing/revenue/entries', {
      token: adminToken,
      body: {
        companyId: testCompany.id,
        entryType: 'manual_income',
        direction: 'credit',
        amount: 999,
        paymentMode: 'cash',
        notes: 'Accidental duplicate entry to void'
      }
    });
    const toVoidId = voidEntryRes.data.entry.id;
    cleanupState.revenueIds.push(toVoidId);
    const voidRes = await apiReq(baseUrl, 'DELETE', `/api/v1/admin/billing/revenue/entries/${toVoidId}?reason=Duplicate`, {
      token: adminToken
    });
    assert.equal(voidRes.status, 200);

    const [revSummaryRes, subListRes] = await Promise.all([
      apiReq(baseUrl, 'GET', '/api/v1/admin/billing/revenue/summary', { token: adminToken }),
      apiReq(baseUrl, 'GET', `/api/v1/admin/billing/subscriptions?filter=active&search=${encodeURIComponent(String(TS))}`, { token: adminToken })
    ]);
    assert.equal(revSummaryRes.status, 200);
    assert.ok(revSummaryRes.data.kpis.totalLifetimeEarnings >= 5000, 'Admin revenue summary reflects collected earnings');
    assert.equal(subListRes.status, 200);
    assert.equal(subListRes.data.subscriptions.length, 1);
    assert.equal(subListRes.data.subscriptions[0].plan.id, proPlan.id);
    assert.ok(subListRes.data.subscriptions[0].lifetimePaid > 5000, 'Company lifetimePaid reflects subscription + setup fee minus voided');
    pass('Admin manual revenue entry, voiding, Revenue Summary & Subscriptions Tracker verified cleanly');

    console.log(`\n🎉 ALL ${passed} SAAS PLAN & BILLING INTEGRATION TESTS PASSED WITH 0 FAILURES!`);
  } finally {
    // Cleanup ALL synthetic records cleanly
    try {
      if (cleanupState.companyIds.length > 0) {
        await PlatformRevenueEntry.destroy({ where: { companyId: { [Op.in]: cleanupState.companyIds } } });
        await PlatformInvoice.destroy({ where: { companyId: { [Op.in]: cleanupState.companyIds } } });
        await CompanySubscription.destroy({ where: { companyId: { [Op.in]: cleanupState.companyIds } } });
        await PaymentTransaction.destroy({ where: { companyId: { [Op.in]: cleanupState.companyIds } } });
        await CompanyMasterRight.destroy({ where: { company_id: { [Op.in]: cleanupState.companyIds } } });
        const branchRows = await GymBranchMaster.findAll({ where: { companyId: { [Op.in]: cleanupState.companyIds } }, attributes: ['id'], raw: true });
        const branchIds = branchRows.map((b) => b.id);
        if (branchIds.length > 0) {
          await AttendanceSettings.destroy({ where: { branchId: { [Op.in]: branchIds } } });
          await ClientCompanyUserBranchAccess.destroy({ where: { branchId: { [Op.in]: branchIds } } });
        }
        await GymBranchMaster.destroy({ where: { companyId: { [Op.in]: cleanupState.companyIds } } });
        await GymMaster.destroy({ where: { id: { [Op.in]: cleanupState.companyIds } } });
        await Gym.destroy({ where: { id: { [Op.in]: cleanupState.companyIds } } });
        await ClientCompanyUser.destroy({ where: { companyId: { [Op.in]: cleanupState.companyIds } } });
        await ClientCompanyMaster.destroy({ where: { id: { [Op.in]: cleanupState.companyIds } } });
      }
      if (cleanupState.revenueIds.length > 0) {
        await PlatformRevenueEntry.destroy({ where: { id: { [Op.in]: cleanupState.revenueIds } } });
      }
      if (cleanupState.accountIds.length > 0) {
        await ApiAccount.destroy({ where: { id: { [Op.in]: cleanupState.accountIds } } });
      }
      if (cleanupState.priorPlatformAccountIds.length > 0) {
        await ApiAccount.update(
          { isPlatformAccount: true, accountScope: 'platform' },
          { where: { id: { [Op.in]: cleanupState.priorPlatformAccountIds } } }
        );
      }
      if (cleanupState.providerIds.length > 0) {
        await ApiProvider.destroy({ where: { id: { [Op.in]: cleanupState.providerIds } } });
      }
      if (cleanupState.planIds.length > 0) {
        await AdminPlanRight.destroy({ where: { admin_plan_id: { [Op.in]: cleanupState.planIds } } });
        await AdminPlan.destroy({ where: { id: { [Op.in]: cleanupState.planIds } } });
      }
      if (cleanupState.sessionIds.length > 0) {
        await UserSession.destroy({ where: { sessionId: { [Op.in]: cleanupState.sessionIds } } });
      }
      await PaymentWebhookLog.destroy({
        where: { payload: { [Op.contains]: { event: 'order.paid' } } }
      }).catch(() => {});
    } catch (cleanupErr) {
      console.error('Cleanup warning:', cleanupErr.message);
    }

    await new Promise((resolve) => server.close(resolve));
    await sequelize.close();
  }
};

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ SaaS Billing Flow Test Failed:', err);
    process.exit(1);
  });

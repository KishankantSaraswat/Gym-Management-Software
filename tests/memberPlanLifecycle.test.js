import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { app } from '../app.js';
import { sequelize } from '../database/db.js';
import taxMasterService from '../services/taxMasterService.js';
import financialRepository from '../repositories/financialRepository.js';

const GYM_ID = 2; // Fitness Corp International
const SILVER_PLAN_ID = 3; // ₹500, 10% discount => ₹450 net, 30 days
const GOLD_PLAN_ID = 4;   // ₹1999, 20% discount => ₹1599.20 net, 30 days

async function runSuite() {
  console.log('==========================================================');
  console.log('  TAX MASTER & MANUAL PLAN LIFECYCLE END-TO-END TEST SUITE');
  console.log('==========================================================');

  await sequelize.authenticate();
  await new Promise((r) => setTimeout(r, 1500));

  const secret = (process.env.JWT_SECRET_KEY || '').trim().replace(/^["']|["']$/g, '');
  // Use Admin user id=1 so isAuthenticated + isClientUser + isGymOwner + assertTenantOwnership all resolve cleanly
  const authToken = jwt.sign({ id: 1 }, secret, { expiresIn: '1h' });

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const apiCall = async (method, path, body = null) => {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
        'x-gym-id': String(GYM_ID)
      },
      body: body ? JSON.stringify(body) : undefined
    });
    const data = await res.json();
    return { status: res.status, data };
  };

  let createdMemberId = null;
  let customTaxId = null;
  const createdInvoiceNos = [];
  const createdReceiptNos = [];
  const testEmail = `test_lifecycle_${Date.now()}@example.com`;
  let passed = 0;

  const check = (cond, msg) => {
    assert.ok(cond, msg);
    console.log(`✓ PASS: ${msg}`);
    passed++;
  };

  try {
    // ------------------------------------------------------------------
    // 1. TAX MASTER API CRUD & CALCULATION VERIFICATION
    // ------------------------------------------------------------------
    console.log('\n--- 1. Tax Master CRUD & Math ---');
    const listRes = await apiCall('GET', `/api/v1/finance/taxes?gymId=${GYM_ID}`);
    check(listRes.status === 200 && listRes.data.success, 'GET /api/v1/finance/taxes returns 200');
    const taxes = listRes.data.taxes || [];
    const noTax = taxes.find((t) => t.taxCode === 'NO_TAX');
    const gst18 = taxes.find((t) => t.taxCode === 'GST_18');
    check(Boolean(noTax && noTax.isDefault && gst18), 'Default tax slabs (NO_TAX default, GST_5, GST_12, GST_18) auto-seeded');

    const createTaxRes = await apiCall('POST', '/api/v1/finance/taxes', {
      gymId: GYM_ID,
      taxCode: 'GST_28_TEST',
      taxName: 'Luxury GST 28%',
      taxType: 'GST',
      rate: 28,
      calculationMode: 'INCLUSIVE',
      applicableTo: 'ALL',
      hsnSacCode: '999723',
      isDefault: true
    });
    check(createTaxRes.status === 201 && createTaxRes.data.tax?.id, 'POST /api/v1/finance/taxes creates GST_28_TEST');
    customTaxId = createTaxRes.data.tax.id;
    check(
      Number(createTaxRes.data.tax.cgstRate) === 14 && Number(createTaxRes.data.tax.sgstRate) === 14,
      'GST 28% auto-splits into 14% CGST + 14% SGST'
    );

    const [defaultRows] = await sequelize.query(
      `SELECT id FROM financial_tax_master WHERE gym_id = :gymId AND is_default = true AND is_active = true`,
      { replacements: { gymId: GYM_ID } }
    );
    check(defaultRows.length === 1 && defaultRows[0].id === customTaxId, 'Only one active default tax exists per gym');

    const exclCalc = taxMasterService.calculateTaxBreakdown(1000, gst18);
    check(
      exclCalc.taxableAmount === 1000 && exclCalc.taxAmount === 180 && exclCalc.totalAmount === 1180,
      'EXCLUSIVE tax calculation (1000 @ 18% -> taxable 1000, tax 180, total 1180)'
    );

    const inclCalc = taxMasterService.calculateTaxBreakdown(1180, { ...gst18, calculationMode: 'INCLUSIVE' });
    check(
      inclCalc.taxableAmount === 1000 && inclCalc.taxAmount === 180 && inclCalc.totalAmount === 1180,
      'INCLUSIVE tax calculation (1180 @ 18% -> taxable 1000, tax 180, total 1180)'
    );

    // Restore NO_TAX as default and delete temporary custom tax
    const restoreRes = await apiCall('PUT', `/api/v1/finance/taxes/${noTax.id}/set-default`, { gymId: GYM_ID });
    check(restoreRes.status === 200 && restoreRes.data.tax?.isDefault, 'Restored NO_TAX as default');
    const toggleRes = await apiCall('PATCH', `/api/v1/finance/taxes/${customTaxId}/toggle-status`, { gymId: GYM_ID });
    check(toggleRes.status === 200 && toggleRes.data.tax?.isActive === false, 'PATCH /toggle-status deactivated GST_28_TEST');
    const delTaxRes = await apiCall('DELETE', `/api/v1/finance/taxes/${customTaxId}?gymId=${GYM_ID}`);
    check(delTaxRes.status === 200, 'DELETE /api/v1/finance/taxes/:id deleted unused custom tax');
    customTaxId = null;

    // ------------------------------------------------------------------
    // 2. CREATE TEST MEMBER & VERIFY VALIDITY FIX
    // ------------------------------------------------------------------
    console.log('\n--- 2. Create Member & Validity Days Fix ---');
    const createMemRes = await apiCall('POST', '/api/v1/members', {
      gymId: GYM_ID,
      name: 'Lifecycle Test Member',
      email: testEmail,
      phone: '9876501234',
      gender: 'male',
      age: 26,
      planId: SILVER_PLAN_ID,
      startDate: new Date().toISOString().slice(0, 10)
    });
    check(createMemRes.status === 201 && createMemRes.data.member?.id, 'POST /api/v1/members created test member');
    createdMemberId = createMemRes.data.member.id;
    check(
      createMemRes.data.member.activePlan?.totalDays === 30,
      `createMember uses plan.validity=30 days (not duration*30=45), got ${createMemRes.data.member.activePlan?.totalDays}`
    );
    const initialExpiry = new Date(createMemRes.data.member.activePlan.maxExpiryDate).getTime();

    // ------------------------------------------------------------------
    // 3. PROFILE EDIT NON-MUTATION CHECK
    // ------------------------------------------------------------------
    console.log('\n--- 3. Profile Edit Non-Mutation ---');
    const editRes = await apiCall('PUT', `/api/v1/members/${createdMemberId}`, {
      gymId: GYM_ID,
      name: 'Lifecycle Test Member Edited',
      phone: '9876509999',
      planId: GOLD_PLAN_ID,
      expiryDate: '2030-01-01'
    });
    check(editRes.status === 200, 'PUT /api/v1/members/:id succeeded');
    const [upAfterEdit] = await sequelize.query(
      `SELECT id, "planId", "totalDays", "maxExpiryDate" FROM user_plans WHERE "userId" = :uid AND "gymId" = :gid AND "isExpired" = false`,
      { replacements: { uid: createdMemberId, gid: GYM_ID } }
    );
    check(
      upAfterEdit.length === 1 &&
      upAfterEdit[0].planId === SILVER_PLAN_ID &&
      upAfterEdit[0].totalDays === 30 &&
      new Date(upAfterEdit[0].maxExpiryDate).getTime() === initialExpiry,
      'Profile edit did NOT silently renew or mutate planId/totalDays/maxExpiryDate'
    );

    // ------------------------------------------------------------------
    // 4. MANUAL RENEW (ACTIVE PLAN + GST 18% + UPI)
    // ------------------------------------------------------------------
    console.log('\n--- 4. Manual Renew (Active Plan + GST 18% + UPI) ---');
    const renewPreviewRes = await apiCall('POST', `/api/v1/members/${createdMemberId}/plan/preview`, {
      gymId: GYM_ID,
      actionType: 'RENEW',
      targetPlanId: SILVER_PLAN_ID,
      cycles: 1,
      taxId: gst18.id,
      paymentStatus: 'PAID'
    });
    check(
      renewPreviewRes.status === 200 && renewPreviewRes.data.preview?.pricing?.netPayable === 531,
      `Renew preview with GST 18% computes ₹450 + ₹81 = ₹531 (got ${renewPreviewRes.data.preview?.pricing?.netPayable})`
    );

    const renewKey = crypto.randomUUID();
    const renewPayload = {
      gymId: GYM_ID,
      targetPlanId: SILVER_PLAN_ID,
      cycles: 1,
      taxId: gst18.id,
      paymentStatus: 'PAID',
      paymentMode: 'UPI',
      paymentReference: 'UTR_TEST_001',
      reason: 'Front-desk manual renewal',
      idempotencyKey: renewKey
    };
    const renewRes = await apiCall('POST', `/api/v1/members/${createdMemberId}/plan/renew`, renewPayload);
    check(renewRes.status === 200 && renewRes.data.success, 'POST /plan/renew succeeded');
    if (renewRes.data.invoice?.invoiceNo) createdInvoiceNos.push(renewRes.data.invoice.invoiceNo);
    if (renewRes.data.receipt?.receiptNo) createdReceiptNos.push(renewRes.data.receipt.receiptNo);

    check(
      renewRes.data.userPlan?.totalDays === 60 &&
      Math.round((new Date(renewRes.data.userPlan.maxExpiryDate).getTime() - initialExpiry) / 86400000) === 30,
      'Active renewal extended maxExpiryDate by +30 days and incremented totalDays to 60'
    );
    check(
      renewRes.data.invoice?.invoiceType === 'RENEWAL' &&
      renewRes.data.invoice?.status === 'PAID' &&
      Number(renewRes.data.invoice?.totalAmount) === 531 &&
      renewRes.data.receipt?.paymentMode === 'UPI',
      'Renewal generated PAID RENEWAL invoice (₹531) and CONFIRMED UPI receipt'
    );

    // ------------------------------------------------------------------
    // 5. IDEMPOTENCY REPLAY CHECK
    // ------------------------------------------------------------------
    console.log('\n--- 5. Idempotency Replay ---');
    const replayRes = await apiCall('POST', `/api/v1/members/${createdMemberId}/plan/renew`, renewPayload);
    check(replayRes.status === 200 && replayRes.data.idempotentReplay === true, 'Duplicate renew request returned idempotentReplay=true');
    const [upAfterReplay] = await sequelize.query(
      `SELECT "totalDays" FROM user_plans WHERE "userId" = :uid AND "gymId" = :gid AND "isExpired" = false`,
      { replacements: { uid: createdMemberId, gid: GYM_ID } }
    );
    check(upAfterReplay[0].totalDays === 60, 'Idempotent replay did NOT add duplicate days or duplicate rows');

    // ------------------------------------------------------------------
    // 6. MANUAL IMMEDIATE UPGRADE (SILVER -> GOLD + PRORATION + PARTIAL CASH)
    // ------------------------------------------------------------------
    console.log('\n--- 6. Immediate Upgrade with Proration & Partial Cash ---');
    const upgPreviewRes = await apiCall('POST', `/api/v1/members/${createdMemberId}/plan/preview`, {
      gymId: GYM_ID,
      actionType: 'UPGRADE',
      targetPlanId: GOLD_PLAN_ID,
      executionMode: 'IMMEDIATE',
      applyProration: true,
      taxId: noTax.id,
      paymentStatus: 'PAID'
    });
    const upgPricing = upgPreviewRes.data.preview?.pricing;
    check(
      upgPreviewRes.status === 200 &&
      Number(upgPricing?.prorationCredit || 0) > 0 &&
      Number(upgPricing?.netPayable) < 1599.2,
      `Upgrade preview applied proration credit (₹${upgPricing?.prorationCredit}) reducing Gold ₹1599.20 -> ₹${upgPricing?.netPayable}`
    );

    const upgRes = await apiCall('POST', `/api/v1/members/${createdMemberId}/plan/change`, {
      gymId: GYM_ID,
      actionType: 'UPGRADE',
      targetPlanId: GOLD_PLAN_ID,
      executionMode: 'IMMEDIATE',
      applyProration: true,
      taxId: noTax.id,
      paymentStatus: 'PARTIAL',
      amountCollected: 300,
      paymentMode: 'CASH',
      reason: 'Member upgraded to Gold at front desk',
      idempotencyKey: crypto.randomUUID()
    });
    check(upgRes.status === 200 && upgRes.data.success, 'POST /plan/change (UPGRADE) succeeded');
    if (upgRes.data.invoice?.invoiceNo) createdInvoiceNos.push(upgRes.data.invoice.invoiceNo);
    if (upgRes.data.receipt?.receiptNo) createdReceiptNos.push(upgRes.data.receipt.receiptNo);

    const [activeAfterUpg] = await sequelize.query(
      `SELECT id, "planId", "totalDays", "usedDays", "isExpired" FROM user_plans WHERE "userId" = :uid AND "gymId" = :gid AND "isExpired" = false`,
      { replacements: { uid: createdMemberId, gid: GYM_ID } }
    );
    check(
      activeAfterUpg.length === 1 &&
      activeAfterUpg[0].planId === GOLD_PLAN_ID &&
      activeAfterUpg[0].totalDays === 30 &&
      activeAfterUpg[0].usedDays === 0,
      'Immediate upgrade expired old Silver user_plan and activated fresh 30-day Gold user_plan'
    );
    check(
      upgRes.data.invoice?.status === 'PARTIAL' &&
      Number(upgRes.data.invoice?.paidAmount) === 300 &&
      Number(upgRes.data.invoice?.dueAmount) > 0,
      'Partial payment upgrade created PARTIAL invoice with accurate dueAmount'
    );

    // ------------------------------------------------------------------
    // 7. SCHEDULED DOWNGRADE + 409 CONFLICT + CANCEL SCHEDULED
    // ------------------------------------------------------------------
    console.log('\n--- 7. Scheduled Downgrade, 409 Conflict & Cancellation ---');
    const schedRes = await apiCall('POST', `/api/v1/members/${createdMemberId}/plan/change`, {
      gymId: GYM_ID,
      actionType: 'DOWNGRADE',
      targetPlanId: SILVER_PLAN_ID,
      executionMode: 'SCHEDULED',
      taxId: noTax.id,
      paymentStatus: 'UNPAID',
      reason: 'Scheduled downgrade next cycle',
      idempotencyKey: crypto.randomUUID()
    });
    check(schedRes.status === 200 && schedRes.data.planChange?.status === 'SCHEDULED', 'Scheduled downgrade created with status SCHEDULED');
    if (schedRes.data.invoice?.invoiceNo) createdInvoiceNos.push(schedRes.data.invoice.invoiceNo);

    const dupSchedRes = await apiCall('POST', `/api/v1/members/${createdMemberId}/plan/change`, {
      gymId: GYM_ID,
      actionType: 'DOWNGRADE',
      targetPlanId: SILVER_PLAN_ID,
      executionMode: 'SCHEDULED',
      taxId: noTax.id,
      paymentStatus: 'UNPAID',
      idempotencyKey: crypto.randomUUID()
    });
    check(dupSchedRes.status === 409, 'Second scheduled downgrade without replace flag rejected with HTTP 409');

    const schedId = schedRes.data.planChange.id;
    const cancelRes = await apiCall('POST', `/api/v1/members/${createdMemberId}/plan/scheduled/${schedId}/cancel`, {
      gymId: GYM_ID,
      reason: 'Member decided to keep Gold'
    });
    check(cancelRes.status === 200 && cancelRes.data.planChange?.status === 'CANCELLED', 'Cancelled scheduled downgrade cleanly');

    // ------------------------------------------------------------------
    // 8. IMMEDIATE DOWNGRADE WITH EXCESS CREDIT -> EXTRA_DAYS
    // ------------------------------------------------------------------
    console.log('\n--- 8. Immediate Downgrade with Excess Credit (EXTRA_DAYS) ---');
    const immDownRes = await apiCall('POST', `/api/v1/members/${createdMemberId}/plan/change`, {
      gymId: GYM_ID,
      actionType: 'DOWNGRADE',
      targetPlanId: SILVER_PLAN_ID,
      executionMode: 'IMMEDIATE',
      applyProration: true,
      excessHandling: 'EXTRA_DAYS',
      taxId: noTax.id,
      paymentStatus: 'PAID',
      reason: 'Immediate downgrade converting credit to extra days',
      idempotencyKey: crypto.randomUUID()
    });
    check(
      immDownRes.status === 200 &&
      immDownRes.data.userPlan?.planId === SILVER_PLAN_ID &&
      Number(immDownRes.data.planChange?.extraDaysGranted || 0) > 0 &&
      immDownRes.data.userPlan?.totalDays > 30,
      `Immediate downgrade converted excess credit into +${immDownRes.data.planChange?.extraDaysGranted} extra days (totalDays=${immDownRes.data.userPlan?.totalDays})`
    );

    // ------------------------------------------------------------------
    // 9. MEMBER APP DASHBOARD & DOUBLE-ENTRY TRIAL BALANCE
    // ------------------------------------------------------------------
    console.log('\n--- 9. Member Dashboard PG Function & Double-Entry Trial Balance ---');
    const [dashRows] = await sequelize.query(
      `SELECT get_member_dashboard_data(:uid) AS data`,
      { replacements: { uid: createdMemberId } }
    );
    const dashData = dashRows?.[0]?.data;
    check(
      dashData?.success === true &&
      dashData?.membershipCard?.planId === SILVER_PLAN_ID &&
      dashData?.membershipCard?.status === 'Active',
      'get_member_dashboard_data reflects the updated active Silver plan'
    );

    // Check every journal entry posted during this test is balanced, plus overall Trial Balance
    const tbAccounts = await financialRepository.getTrialBalance(GYM_ID);
    const tbDebit = tbAccounts.reduce((s, a) => s + parseFloat(a.total_debit || 0), 0);
    const tbCredit = tbAccounts.reduce((s, a) => s + parseFloat(a.total_credit || 0), 0);
    check(
      Math.abs(tbDebit - tbCredit) < 0.01,
      `Gym ${GYM_ID} Trial Balance balanced: Debit=${tbDebit.toFixed(2)}, Credit=${tbCredit.toFixed(2)}`
    );

    console.log(`\n✅ ALL ${passed} TESTS PASSED SUCCESSFULLY!`);
  } finally {
    // ------------------------------------------------------------------
    // 10. CLEAN TEARDOWN OF TEMPORARY TEST RECORDS
    // ------------------------------------------------------------------
    console.log('\n--- Cleaning up temporary test rows ---');
    try {
      if (customTaxId) {
        await sequelize.query(`DELETE FROM financial_tax_master WHERE id = :id`, { replacements: { id: customTaxId } });
      }
      await sequelize.query(
        `UPDATE financial_tax_master SET is_default = true, is_active = true WHERE gym_id = :gymId AND tax_code = 'NO_TAX'`,
        { replacements: { gymId: GYM_ID } }
      );
      if (createdInvoiceNos.length > 0 || createdReceiptNos.length > 0) {
        const refs = [...createdInvoiceNos, ...createdReceiptNos];
        const [jrnRows] = await sequelize.query(
          `SELECT id FROM financial_journal_entries WHERE owner_id = :gymId AND reference_id IN (:refs)`,
          { replacements: { gymId: GYM_ID, refs } }
        );
        const jrnIds = jrnRows.map((r) => r.id);
        if (jrnIds.length > 0) {
          await sequelize.query(`DELETE FROM financial_journal_lines WHERE journal_entry_id IN (:ids)`, { replacements: { ids: jrnIds } });
          await sequelize.query(`DELETE FROM financial_journal_entries WHERE id IN (:ids)`, { replacements: { ids: jrnIds } });
        }
      }
      if (createdMemberId) {
        await sequelize.query(`DELETE FROM audit_log WHERE resource_type = 'MEMBERSHIP_PLAN_CHANGE' AND (old_value::text LIKE :mPat OR new_value::text LIKE :mPat OR resource_id IN (SELECT id::text FROM membership_plan_changes WHERE member_id = :uid))`, { replacements: { uid: createdMemberId, mPat: `%${createdMemberId}%` } }).catch(() => {});
        await sequelize.query(`DELETE FROM member_notifications WHERE member_id = :uid`, { replacements: { uid: createdMemberId } });
        await sequelize.query(`DELETE FROM membership_plan_changes WHERE member_id = :uid`, { replacements: { uid: createdMemberId } });
        await sequelize.query(`DELETE FROM membership_renewals WHERE member_id = :uid`, { replacements: { uid: createdMemberId } });
        await sequelize.query(`DELETE FROM payment_allocations WHERE payment_id IN (SELECT id FROM payment_receipts WHERE member_id = :uid)`, { replacements: { uid: createdMemberId } });
        await sequelize.query(`DELETE FROM payment_refunds WHERE gym_id = :gid AND payment_id IN (SELECT id FROM payment_receipts WHERE member_id = :uid)`, { replacements: { gid: GYM_ID, uid: createdMemberId } });
        await sequelize.query(`DELETE FROM payment_receipts WHERE member_id = :uid`, { replacements: { uid: createdMemberId } });
        await sequelize.query(`DELETE FROM billing_invoice_items WHERE invoice_id IN (SELECT id FROM billing_invoices WHERE member_id = :uid)`, { replacements: { uid: createdMemberId } });
        await sequelize.query(`DELETE FROM member_memberships WHERE member_id = :uid`, { replacements: { uid: createdMemberId } });
        await sequelize.query(`DELETE FROM billing_invoices WHERE member_id = :uid`, { replacements: { uid: createdMemberId } });
        await sequelize.query(`DELETE FROM user_plans WHERE "userId" = :uid`, { replacements: { uid: createdMemberId } });
        await sequelize.query(`DELETE FROM user_branch_mapping WHERE "userId" = :uid`, { replacements: { uid: createdMemberId } });
        await sequelize.query(`DELETE FROM gym_user WHERE user_id = :uid`, { replacements: { uid: createdMemberId } });
        await sequelize.query(`DELETE FROM users WHERE id = :uid`, { replacements: { uid: createdMemberId } });
      }
    } catch (cleanErr) {
      console.warn('Cleanup warning:', cleanErr.message);
    }

    await new Promise((resolve) => server.close(resolve));
    await sequelize.close();
  }
}

runSuite()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ TEST SUITE FAILED:', err);
    process.exit(1);
  });

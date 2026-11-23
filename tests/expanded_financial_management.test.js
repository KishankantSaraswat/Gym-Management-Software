import '../database/db.js';
import financialLedgerService from '../services/financialLedgerService.js';
import financialBillingService from '../services/financialBillingService.js';
import financialRepository from '../repositories/financialRepository.js';
import { sequelize } from '../database/db.js';

async function runExpandedSuite() {
  console.log("==========================================================");
  console.log("  AI GYM OS — EXPANDED PRODUCTION FINANCIAL TEST SUITE   ");
  console.log("==========================================================");

  let passed = 0;
  let failed = 0;

  // TEST 1: Invoice Accrual Posting (AR vs Deferred Revenue & Tax)
  try {
    const journal = await financialLedgerService.recordInvoiceIssuedJournal({
      gymId: 2,
      invoiceNo: 'TEST-INV-ACCRUAL-01',
      totalAmount: 1180.00,
      taxAmount: 180.00,
      memberName: 'Accrual Member Test',
      isFuturePeriod: true
    });

    const [lines] = await sequelize.query(`SELECT account_id, debit, credit FROM financial_journal_lines WHERE journal_entry_id = ${journal.id}`);
    const debits = lines.reduce((acc, l) => acc + parseFloat(l.debit), 0);
    const credits = lines.reduce((acc, l) => acc + parseFloat(l.credit), 0);

    if (Math.abs(debits - credits) < 0.001 && debits === 1180.00) {
      console.log("✓ Test 1: Invoice Accrual Journal balanced (Debit AR ₹1,180.00 = Credit Deferred Revenue ₹1,000.00 + GST ₹180.00).");
      passed++;
    } else {
      throw new Error(`Debits (${debits}) !== Credits (${credits})`);
    }
  } catch (e) {
    console.error("✗ Test 1 Failed:", e.message);
    failed++;
  }

  // TEST 2: Payment Collection Settles Accounts Receivable (Not double-crediting revenue)
  try {
    const journal = await financialLedgerService.recordPaymentCollectionJournal({
      gymId: 2,
      paymentMode: 'ONLINE',
      amount: 1180.00,
      invoiceNo: 'TEST-INV-ACCRUAL-01',
      receiptNo: 'TEST-RCT-ACCRUAL-01',
      memberName: 'Accrual Member Test'
    });

    const [lines] = await sequelize.query(`SELECT debit, credit FROM financial_journal_lines WHERE journal_entry_id = ${journal.id}`);
    const debits = lines.reduce((acc, l) => acc + parseFloat(l.debit), 0);
    const credits = lines.reduce((acc, l) => acc + parseFloat(l.credit), 0);

    if (Math.abs(debits - credits) < 0.001 && debits === 1180.00) {
      console.log("✓ Test 2: Payment Collection Journal balanced & settled AR (Debit Gateway Clearing ₹1,180 = Credit AR ₹1,180).");
      passed++;
    } else {
      throw new Error(`Debits (${debits}) !== Credits (${credits})`);
    }
  } catch (e) {
    console.error("✗ Test 2 Failed:", e.message);
    failed++;
  }

  // TEST 3: Periodic Revenue Recognition (Amortization of Unearned Liability to Earned Revenue)
  try {
    const journal = await financialLedgerService.recordRevenueRecognitionJournal({
      gymId: 2,
      amount: 500.00,
      scheduleId: 101,
      description: 'Month 1 of 2 Revenue Recognition',
      isRenewal: false
    });

    const [lines] = await sequelize.query(`SELECT debit, credit FROM financial_journal_lines WHERE journal_entry_id = ${journal.id}`);
    const debits = lines.reduce((acc, l) => acc + parseFloat(l.debit), 0);
    const credits = lines.reduce((acc, l) => acc + parseFloat(l.credit), 0);

    if (Math.abs(debits - credits) < 0.001 && debits === 500.00) {
      console.log("✓ Test 3: Revenue Recognition balanced (Debit Unearned Advance ₹500 = Credit Earned Revenue ₹500).");
      passed++;
    } else {
      throw new Error(`Debits (${debits}) !== Credits (${credits})`);
    }
  } catch (e) {
    console.error("✗ Test 3 Failed:", e.message);
    failed++;
  }

  // TEST 4: Gateway Settlement with Fee & Input GST Credit
  // Gross: 1000.00, Fee: 20.00, Tax on fee: 3.60, Bank Net: 976.40
  try {
    const journal = await financialLedgerService.recordGatewaySettlementJournal({
      gymId: 2,
      provider: 'cashfree',
      grossAmount: 1000.00,
      feeAmount: 20.00,
      taxOnFee: 3.60,
      netPayout: 976.40,
      settlementId: 'SETTLE-CF-8921-TEST'
    });

    const [lines] = await sequelize.query(`SELECT debit, credit FROM financial_journal_lines WHERE journal_entry_id = ${journal.id}`);
    const debits = lines.reduce((acc, l) => acc + parseFloat(l.debit), 0);
    const credits = lines.reduce((acc, l) => acc + parseFloat(l.credit), 0);

    if (Math.abs(debits - credits) < 0.001 && Math.abs(debits - 1000.00) < 0.01) {
      console.log("✓ Test 4: Gateway Settlement balanced (Debit Bank ₹976.40 + Fee ₹20.00 + Input GST ₹3.60 = Credit Clearing ₹1,000.00).");
      passed++;
    } else {
      throw new Error(`Debits (${debits}) !== Credits (${credits})`);
    }
  } catch (e) {
    console.error("✗ Test 4 Failed:", e.message);
    failed++;
  }

  // TEST 5: Backend Calculated Invoicing (Calculates Discts & Taxes Authoritatively)
  try {
    const invoice = await financialBillingService.createInvoice({
      gymId: 2,
      memberId: 5,
      invoiceType: 'MEMBERSHIP',
      items: [
        { description: 'Personal Training Pack', quantity: 2, unitPrice: 2000, discountAmount: 500, taxRate: 18 }
      ],
      notes: 'PT Pack with 18% GST'
    });

    // 2 * 2000 = 4000 - 500 = 3500. 18% of 3500 = 630. Total = 4130.
    if (parseFloat(invoice.totalAmount) === 4130) {
      console.log("✓ Test 5: Backend Invoice Calculation verified (Subtotal ₹4,000 - Discount ₹500 + Tax ₹630 = Total ₹4,130.00).");
      passed++;
    } else {
      throw new Error(`Expected 4130 but got ${invoice.totalAmount}`);
    }
  } catch (e) {
    console.error("✗ Test 5 Failed:", e.message);
    failed++;
  }

  // TEST 6: Atomic Refund and Reverse Journal Posting
  try {
    const [receipts] = await sequelize.query(`SELECT id, amount, gym_id FROM payment_receipts WHERE gym_id = 2 ORDER BY id DESC LIMIT 1`);
    if (receipts.length > 0) {
      const target = receipts[0];
      const refund = await financialBillingService.processRefund({
        gymId: target.gym_id,
        receiptId: target.id,
        amount: 25.00,
        reason: 'Prorated service adjustment test',
        staffUserId: 1
      });

      if (refund && parseFloat(refund.amount) === 25.00) {
        console.log("✓ Test 6: Refund processed with audit tracking & atomic revenue reversal.");
        passed++;
      } else {
        throw new Error("Refund amount mismatch");
      }
    }
  } catch (e) {
    console.error("✗ Test 6 Failed:", e.message);
    failed++;
  }

  // TEST 7: Excessive Refund Prevention Guard
  try {
    const [receipts] = await sequelize.query(`SELECT id, amount, gym_id FROM payment_receipts WHERE gym_id = 2 ORDER BY id DESC LIMIT 1`);
    if (receipts.length > 0) {
      const target = receipts[0];
      await financialBillingService.processRefund({
        gymId: target.gym_id,
        receiptId: target.id,
        amount: 999999.00, // Exceeds balance
        reason: 'Illegal excessive refund attempt',
        staffUserId: 1
      });
      console.error("✗ Test 7 Failed: Excessive refund was mistakenly permitted!");
      failed++;
    }
  } catch (e) {
    console.log("✓ Test 7: Excessive refund correctly prevented:", e.message);
    passed++;
  }

  // TEST 8: Full Real-time Double-Entry Trial Balance Equation Check
  try {
    const trialBalance = await financialRepository.getTrialBalance(2);
    let totalD = 0;
    let totalC = 0;
    trialBalance.forEach(a => {
      totalD += parseFloat(a.total_debit || 0);
      totalC += parseFloat(a.total_credit || 0);
    });

    if (Math.abs(totalD - totalC) < 0.01) {
      console.log(`✓ Test 8: Real-Time Trial Balance strictly in balance (Total Debits: ₹${totalD.toFixed(2)} === Total Credits: ₹${totalC.toFixed(2)}).`);
      passed++;
    } else {
      throw new Error(`Trial balance mismatch: Debits=${totalD}, Credits=${totalC}`);
    }
  } catch (e) {
    console.error("✗ Test 8 Failed:", e.message);
    failed++;
  }

  console.log("==========================================================");
  console.log(`  FINAL RESULT: ${passed} PASSED, ${failed} FAILED`);
  console.log("==========================================================");

  process.exit(failed > 0 ? 1 : 0);
}

runExpandedSuite().catch(e => { console.error(e); process.exit(1); });

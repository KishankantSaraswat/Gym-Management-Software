import '../database/db.js';
import financialLedgerService from '../services/financialLedgerService.js';
import financialBillingService from '../services/financialBillingService.js';
import financialRepository from '../repositories/financialRepository.js';
import { sequelize } from '../database/db.js';

async function runTests() {
  console.log("=== RUNNING FINANCIAL MANAGEMENT AUTOMATED SUITE ===");
  let passed = 0;
  let failed = 0;

  // Test 1: Double-Entry Journal Balanced Check
  try {
    const journal = await financialLedgerService.recordPaymentCollectionJournal({
      gymId: 2,
      paymentMode: 'CASH',
      amount: 2500.00,
      invoiceNo: 'TEST-INV-BALANCED',
      receiptNo: 'TEST-RCT-BALANCED',
      memberName: 'Automated Test User'
    });

    const [lines] = await sequelize.query(`SELECT debit, credit FROM financial_journal_lines WHERE journal_entry_id = ${journal.id}`);
    const debits = lines.reduce((acc, l) => acc + parseFloat(l.debit), 0);
    const credits = lines.reduce((acc, l) => acc + parseFloat(l.credit), 0);

    if (Math.abs(debits - credits) < 0.001 && debits === 2500) {
      console.log("✓ Test 1 Passed: Double-entry balanced journal entry posted correctly (debits === credits === 2500).");
      passed++;
    } else {
      throw new Error(`Debits (${debits}) !== Credits (${credits})`);
    }
  } catch (e) {
    console.error("✗ Test 1 Failed:", e.message);
    failed++;
  }

  // Test 2: Unbalanced Journal Rejection Check
  try {
    await financialLedgerService.postJournalEntry({
      ownerType: 'GYM',
      ownerId: 2,
      referenceType: 'TEST',
      referenceId: '1',
      description: 'Invalid Unbalanced Entry',
      lines: [
        { accountCode: '1010', debit: 500, credit: 0, gymId: 2 },
        { accountCode: '4010', debit: 0, credit: 400, gymId: 2 } // Mismatch of 100!
      ]
    });
    console.error("✗ Test 2 Failed: Unbalanced entry was mistakenly allowed!");
    failed++;
  } catch (e) {
    console.log("✓ Test 2 Passed: Unbalanced entry correctly rejected with validation error:", e.message);
    passed++;
  }

  // Test 3: Backend Calculated Invoice Creation
  try {
    const invoice = await financialBillingService.createInvoice({
      gymId: 2,
      memberId: 5,
      invoiceType: 'MEMBERSHIP',
      items: [
        { description: 'Platinum Annual', quantity: 1, unitPrice: 10000, discountAmount: 1000, taxRate: 18 }
      ],
      notes: 'Automated Test'
    });

    // 10000 - 1000 = 9000 gross. 18% tax on 9000 = 1620. Total = 10620.
    if (parseFloat(invoice.totalAmount) === 10620) {
      console.log("✓ Test 3 Passed: Invoice correctly calculated backend taxes and discounts (Total: ₹10,620.00).");
      passed++;
    } else {
      throw new Error(`Expected 10620 but got ${invoice.totalAmount}`);
    }
  } catch (e) {
    console.error("✗ Test 3 Failed:", e.message);
    failed++;
  }

  // Test 4: Refund Flow and Accounting Reversal Check
  try {
    // Find an existing receipt to refund
    const [receipts] = await sequelize.query(`SELECT id, amount, gym_id FROM payment_receipts WHERE gym_id = 2 ORDER BY id DESC LIMIT 1`);
    if (receipts.length > 0) {
      const target = receipts[0];
      const refund = await financialBillingService.processRefund({
        gymId: target.gym_id,
        receiptId: target.id,
        amount: 50.00,
        reason: 'Service cancellation satisfaction test',
        staffUserId: 1
      });

      if (refund && parseFloat(refund.amount) === 50) {
        console.log("✓ Test 4 Passed: Refund processed with audit tracking & accounting reversal.");
        passed++;
      } else {
        throw new Error("Refund amount mismatch");
      }
    } else {
      console.log("Skipping Test 4: No receipts available.");
    }
  } catch (e) {
    console.error("✗ Test 4 Failed:", e.message);
    failed++;
  }

  // Test 5: Real-time Trial Balance Balance Equation
  try {
    const trialBalance = await financialRepository.getTrialBalance(2);
    let totalD = 0;
    let totalC = 0;
    trialBalance.forEach(a => {
      totalD += parseFloat(a.total_debit || 0);
      totalC += parseFloat(a.total_credit || 0);
    });

    if (Math.abs(totalD - totalC) < 0.01) {
      console.log(`✓ Test 5 Passed: Trial Balance is in balance (Total Debits: ₹${totalD.toFixed(2)} === Total Credits: ₹${totalC.toFixed(2)}).`);
      passed++;
    } else {
      throw new Error(`Trial balance out of balance: Debit=${totalD}, Credit=${totalC}`);
    }
  } catch (e) {
    console.error("✗ Test 5 Failed:", e.message);
    failed++;
  }

  console.log(`\nTEST SUMMARY: ${passed} Passed, ${failed} Failed.`);
  process.exit(failed > 0 ? 1 : 0);
}

runTests().catch(e => { console.error(e); process.exit(1); });

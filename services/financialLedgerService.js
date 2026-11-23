import { sequelize } from "../database/db.js";
import {
  FinancialAccount,
  FinancialJournalEntry,
  FinancialJournalLine
} from "../models/financial_management_schema.js";
import ErrorHandler from "../middlewares/errorMiddlewares.js";

/**
 * Enterprise Double-Entry Financial Engine
 * Implements Accrual Accounting, Deferred Revenue, and Reversals.
 * Guarantees Total Debit === Total Credit on all posted entries.
 */
class FinancialLedgerService {
  /**
   * Post a balanced journal entry
   */
  async postJournalEntry(entryData, transaction = null) {
    const { ownerType = 'GYM', ownerId, branchId = null, entryType = 'Revenue', referenceType, referenceId, description, lines, createdBy = null } = entryData;

    if (!Array.isArray(lines) || lines.length < 2) {
      throw new ErrorHandler("A valid journal entry requires at least two lines.", 400);
    }

    let totalDebit = 0;
    let totalCredit = 0;

    for (const line of lines) {
      totalDebit += Number(line.debit || 0);
      totalCredit += Number(line.credit || 0);
    }

    if (Math.abs(totalDebit - totalCredit) > 0.009) {
      throw new ErrorHandler(`Unbalanced Journal Entry: Total Debit (${totalDebit.toFixed(2)}) must equal Total Credit (${totalCredit.toFixed(2)}).`, 400);
    }

    const execute = async (t) => {
      const entryNo = `JRN-${ownerId}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

      const journalEntry = await FinancialJournalEntry.create({
        ownerType,
        ownerId,
        branchId: branchId ? Number(branchId) : null,
        entryNo,
        entryType,
        referenceType,
        referenceId: String(referenceId || ''),
        description,
        totalDebit: totalDebit.toFixed(2),
        totalCredit: totalCredit.toFixed(2),
        transactionDate: new Date(),
        status: 'POSTED',
        createdBy
      }, { transaction: t });

      for (const line of lines) {
        let account = await FinancialAccount.findOne({
          where: { ownerType, ownerId, accountCode: line.accountCode },
          transaction: t
        });

        if (!account) {
          account = await FinancialAccount.create({
            ownerType,
            ownerId,
            accountCode: line.accountCode,
            accountName: line.accountName || `Account ${line.accountCode}`,
            accountType: line.accountType || 'REVENUE',
            isActive: true
          }, { transaction: t });
        }

        await FinancialJournalLine.create({
          journalEntryId: journalEntry.id,
          accountId: account.id,
          gymId: line.gymId || ownerId,
          debit: Number(line.debit || 0).toFixed(2),
          credit: Number(line.credit || 0).toFixed(2),
          description: line.description || description
        }, { transaction: t });
      }

      return journalEntry;
    };

    if (transaction) {
      return await execute(transaction);
    } else {
      return await sequelize.transaction(execute);
    }
  }

  /**
   * 1. INVOICE ISSUED (Accrual Accounting)
   * Debit: 1050 Accounts Receivable
   * Credit: 2020 Unearned Membership Advance (Deferred Revenue Liability) or 4010/4020 Earned Revenue
   * Credit: 2010 Tax Payable (GST if applicable)
   */
  async recordInvoiceIssuedJournal(
    { gymId, branchId = null, invoiceNo, totalAmount, taxAmount = 0, memberName = '', isFuturePeriod = true, revenueAccountCode = null, createdBy = null },
    transaction = null
  ) {
    const revenueAccount = isFuturePeriod ? '2020' : (revenueAccountCode || '4010'); // Deferred vs Earned
    const netRevenue = Number((Number(totalAmount) - Number(taxAmount)).toFixed(2));

    const lines = [
      {
        accountCode: '1050', // Accounts Receivable
        debit: Number(totalAmount).toFixed(2),
        credit: '0.00',
        gymId,
        description: `Receivable booked for invoice ${invoiceNo} (${memberName})`
      },
      {
        accountCode: revenueAccount, // Deferred Revenue or Immediate Revenue
        debit: '0.00',
        credit: Number(netRevenue).toFixed(2),
        gymId,
        description: isFuturePeriod ? `Unearned advance booked for ${invoiceNo}` : `Revenue booked for ${invoiceNo}`
      }
    ];

    if (Number(taxAmount) > 0) {
      lines.push({
        accountCode: '2010', // GST / Tax Payable
        debit: '0.00',
        credit: Number(taxAmount).toFixed(2),
        gymId,
        description: `GST liability booked for ${invoiceNo}`
      });
    }

    return await this.postJournalEntry({
      ownerType: 'GYM',
      ownerId: gymId,
      branchId,
      entryType: 'Revenue',
      referenceType: 'BILLING_INVOICE',
      referenceId: invoiceNo,
      description: `Invoice issued: ${invoiceNo}`,
      createdBy,
      lines
    }, transaction);
  }

  /**
   * 2. PAYMENT COLLECTED (Settles Accounts Receivable)
   * Debit: 1010 Cash in Hand, 1020 Bank Account (manual UPI/Card/Bank), or 1030/1040 Gateway Clearing
   * Credit: 1050 Accounts Receivable
   */
  async recordPaymentCollectionJournal(
    { gymId, branchId = null, paymentMode, amount, invoiceNo, receiptNo, memberName = '', createdBy = null },
    transaction = null
  ) {
    const normalizedMode = String(paymentMode || 'CASH').toUpperCase();
    let clearingAccount = '1030';
    if (normalizedMode === 'CASH') {
      clearingAccount = '1010';
    } else if (['UPI', 'CARD', 'BANK_TRANSFER', 'BANK', 'CHEQUE', 'NEFT', 'IMPS'].includes(normalizedMode)) {
      clearingAccount = '1020';
    } else if (normalizedMode === 'RAZORPAY') {
      clearingAccount = '1040';
    }

    const lines = [
      {
        accountCode: clearingAccount,
        debit: Number(amount).toFixed(2),
        credit: '0.00',
        gymId,
        description: `${normalizedMode} received for ${receiptNo} (${memberName})`
      },
      {
        accountCode: '1050', // Settle Accounts Receivable!
        debit: '0.00',
        credit: Number(amount).toFixed(2),
        gymId,
        description: `Accounts Receivable settled for invoice ${invoiceNo}`
      }
    ];

    return await this.postJournalEntry({
      ownerType: 'GYM',
      ownerId: gymId,
      branchId,
      entryType: 'Receipt',
      referenceType: 'PAYMENT_RECEIPT',
      referenceId: receiptNo,
      description: `Payment confirmed for ${receiptNo} - Settling ${invoiceNo}`,
      createdBy,
      lines
    }, transaction);
  }

  /**
   * 2B. CREDIT NOTE / REFUND ADJUSTMENT (Downgrade excess credit or manual adjustment)
   */
  async recordCreditAdjustmentJournal(
    { gymId, branchId = null, referenceNo, amount, taxAmount = 0, mode = 'CREDIT_NOTE', paymentMode = 'CASH', description = '', createdBy = null },
    transaction = null
  ) {
    const totalAmt = Number(amount || 0);
    if (totalAmt <= 0) return null;

    const taxAmt = Math.min(totalAmt, Number(taxAmount || 0));
    const netAmt = Number((totalAmt - taxAmt).toFixed(2));
    const normalizedMode = String(paymentMode || 'CASH').toUpperCase();

    let creditAccount = '2020';
    if (mode === 'REFUND') {
      creditAccount = normalizedMode === 'CASH' ? '1010' : '1020';
    }

    const lines = [];
    if (netAmt > 0) {
      lines.push({
        accountCode: '4010',
        debit: netAmt.toFixed(2),
        credit: '0.00',
        gymId,
        description: description || `Revenue reversal for ${referenceNo}`
      });
    }
    if (taxAmt > 0) {
      lines.push({
        accountCode: '2010',
        debit: taxAmt.toFixed(2),
        credit: '0.00',
        gymId,
        description: `Tax reversal for ${referenceNo}`
      });
    }
    lines.push({
      accountCode: creditAccount,
      debit: '0.00',
      credit: totalAmt.toFixed(2),
      gymId,
      description: mode === 'REFUND' ? `Refund outflow for ${referenceNo}` : `Member advance credit booked for ${referenceNo}`
    });

    return await this.postJournalEntry({
      ownerType: 'GYM',
      ownerId: gymId,
      branchId,
      entryType: 'Refund',
      referenceType: mode === 'REFUND' ? 'PAYMENT_REFUND' : 'CREDIT_NOTE',
      referenceId: referenceNo,
      description: description || `Credit adjustment (${mode}): ${referenceNo}`,
      createdBy,
      lines
    }, transaction);
  }

  /**
   * 3. PERIODIC REVENUE RECOGNITION (Earned from Unearned Liability)
   * Debit: 2020 Unearned Membership Advance (Decreases liability)
   * Credit: 4010/4020 Earned Revenue (Recognizes revenue)
   */
  async recordRevenueRecognitionJournal({ gymId, amount, scheduleId, description = '', isRenewal = false }, transaction = null) {
    const revenueAccount = isRenewal ? '4020' : '4010';

    const lines = [
      {
        accountCode: '2020', // Unearned Advance
        debit: Number(amount).toFixed(2),
        credit: '0.00',
        gymId,
        description: `Amortize unearned advance for schedule #${scheduleId}`
      },
      {
        accountCode: revenueAccount, // Earned Revenue
        debit: '0.00',
        credit: Number(amount).toFixed(2),
        gymId,
        description: `Revenue recognized for service delivery`
      }
    ];

    return await this.postJournalEntry({
      ownerType: 'GYM',
      ownerId: gymId,
      referenceType: 'REVENUE_RECOGNITION',
      referenceId: String(scheduleId),
      description: description || `Revenue recognition schedule #${scheduleId}`,
      lines
    }, transaction);
  }

  /**
   * 4. GATEWAY SETTLEMENT INTO BANK
   * Debit: 1020 Bank Account (Net Payout)
   * Debit: 5010 Gateway Fee Expense
   * Debit: 1060 Input GST Credit (GST on gateway fee)
   * Credit: 1030/1040 Gateway Clearing (Gross)
   */
  async recordGatewaySettlementJournal({ gymId, provider = 'cashfree', grossAmount, feeAmount, taxOnFee = 0, netPayout, settlementId }, transaction = null) {
    const clearingAccount = provider.toLowerCase() === 'razorpay' ? '1040' : '1030';

    const lines = [
      {
        accountCode: '1020', // Bank Account
        debit: Number(netPayout).toFixed(2),
        credit: '0.00',
        gymId,
        description: `Net gateway payout deposited to bank (${settlementId})`
      },
      {
        accountCode: '5010', // Gateway Charges
        debit: Number(feeAmount).toFixed(2),
        credit: '0.00',
        gymId,
        description: `Gateway processing fee for ${settlementId}`
      }
    ];

    if (Number(taxOnFee) > 0) {
      lines.push({
        accountCode: '1060', // Input GST Credit (Asset)
        debit: Number(taxOnFee).toFixed(2),
        credit: '0.00',
        gymId,
        description: `Input GST claimable on gateway fee for ${settlementId}`
      });
    }

    lines.push({
      accountCode: clearingAccount, // Clearing cleared to zero
      debit: '0.00',
      credit: Number(grossAmount).toFixed(2),
      gymId,
      description: `Gateway clearing balance settled (${settlementId})`
    });

    return await this.postJournalEntry({
      ownerType: 'GYM',
      ownerId: gymId,
      referenceType: 'GATEWAY_SETTLEMENT',
      referenceId: settlementId,
      description: `Gateway settlement completed: ${settlementId}`,
      lines
    }, transaction);
  }
}

export default new FinancialLedgerService();

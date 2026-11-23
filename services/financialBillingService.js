import financialRepository from "../repositories/financialRepository.js";
import financialLedgerService from "./financialLedgerService.js";
import { sequelize } from "../database/db.js";
import ErrorHandler from "../middlewares/errorMiddlewares.js";

class FinancialBillingService {
  /**
   * Create an invoice on backend (Never trusting client submitted totals)
   */
  async createInvoice({
    gymId,
    branchId = null,
    memberId,
    invoiceNo = null,
    invoiceType = 'MEMBERSHIP',
    items = [],
    notes = '',
    status = 'ISSUED',
    invoiceDate = new Date(),
    dueDate = null
  }) {
    if (!gymId || !memberId || !items.length) {
      throw new ErrorHandler("Missing required parameters to generate invoice.", 400);
    }

    let subtotal = 0;
    let totalDiscount = 0;
    let totalTax = 0;

    const validatedItems = items.map(item => {
      const qty = Math.max(1, parseInt(item.quantity || '1', 10));
      const price = parseFloat(item.unitPrice || 0);
      const discount = parseFloat(item.discountAmount || 0);
      const taxRate = parseFloat(item.taxRate !== undefined ? item.taxRate : 18);

      const lineGross = Math.max(0, price * qty - discount);
      const lineTax = (lineGross * taxRate) / 100;
      const lineTotal = lineGross + lineTax;

      subtotal += price * qty;
      totalDiscount += discount;
      totalTax += lineTax;

      return {
        item_type: item.itemType || 'PLAN',
        item_reference_id: item.itemReferenceId || null,
        description: item.description || 'Facility Service',
        quantity: qty,
        unit_price: price.toFixed(2),
        discount_amount: discount.toFixed(2),
        tax_amount: lineTax.toFixed(2),
        total_amount: lineTotal.toFixed(2)
      };
    });

    const finalTotal = parseFloat((subtotal - totalDiscount + totalTax).toFixed(2));
    const generatedInvoiceNo = invoiceNo || `INV-${gymId}-${Date.now().toString().slice(-5)}`;

    const transaction = await sequelize.transaction();
    try {
      const invoice = await financialRepository.createInvoice({
        gymId,
        branchId: branchId ? Number(branchId) : null,
        memberId,
        invoiceNo: generatedInvoiceNo,
        invoiceType,
        subtotal: subtotal.toFixed(2),
        discountAmount: totalDiscount.toFixed(2),
        taxAmount: totalTax.toFixed(2),
        totalAmount: finalTotal.toFixed(2),
        paidAmount: '0.00',
        dueAmount: finalTotal.toFixed(2),
        status: status.toUpperCase(),
        invoiceDate: invoiceDate || new Date(),
        dueDate: dueDate || invoiceDate || new Date(),
        notes
      }, validatedItems, transaction);

      // If status is ISSUED, record Accrual Journal Entry
      if (invoice.status === 'ISSUED') {
        await financialLedgerService.recordInvoiceIssuedJournal({
          gymId,
          branchId: branchId ? Number(branchId) : null,
          invoiceNo: generatedInvoiceNo,
          totalAmount: finalTotal,
          taxAmount: totalTax,
          memberName: `Member #${memberId}`,
          isFuturePeriod: false
        }, transaction);
      }

      await transaction.commit();
      return await financialRepository.findInvoiceById(invoice.id);
    } catch (err) {
      await transaction.rollback();
      throw err;
    }
  }

  /**
   * Process refund with verified receipt and balance checking
   */
  async processRefund({ gymId, receiptId, amount, reason, staffUserId }) {
    const transaction = await sequelize.transaction();
    try {
      const receipt = await financialRepository.findReceiptById(receiptId, gymId, transaction);
      if (!receipt) {
        throw new ErrorHandler("Payment receipt not found.", 404);
      }

      const totalRefunded = (receipt.refunds || []).reduce((acc, r) => acc + parseFloat(r.amount || 0), 0);
      const availableToRefund = parseFloat(receipt.amount) - totalRefunded;

      if (parseFloat(amount) > availableToRefund) {
        throw new ErrorHandler(`Refund amount (₹${amount}) exceeds maximum refundable balance (₹${availableToRefund.toFixed(2)}).`, 400);
      }

      const refundNo = `REF-${gymId}-${Date.now().toString().slice(-6)}`;
      const refund = await financialRepository.createRefund({
        paymentId: receipt.id,
        gymId,
        refundNo,
        amount: parseFloat(amount).toFixed(2),
        reason,
        status: 'SUCCESS',
        initiatedBy: staffUserId,
        approvedBy: staffUserId,
        refundedAt: new Date()
      }, transaction);

      // Post Reversal Double-Entry Ledger Entry
      await financialLedgerService.postJournalEntry({
        ownerType: 'GYM',
        ownerId: gymId,
        referenceType: 'PAYMENT_REFUND',
        referenceId: refundNo,
        description: `Refund processed for receipt ${receipt.receiptNo}: ${reason}`,
        createdBy: staffUserId,
        lines: [
          {
            accountCode: '4010', // Debit Revenue (reversal)
            debit: parseFloat(amount).toFixed(2),
            credit: '0.00',
            gymId,
            description: `Reversal of revenue for refund ${refundNo}`
          },
          {
            accountCode: receipt.paymentMode === 'CASH' ? '1010' : '1030', // Credit Cash or Clearing
            debit: '0.00',
            credit: parseFloat(amount).toFixed(2),
            gymId,
            description: `Outflow for refund ${refundNo}`
          }
        ]
      }, transaction);

      await transaction.commit();
      return refund;
    } catch (err) {
      await transaction.rollback();
      throw err;
    }
  }
}

export default new FinancialBillingService();

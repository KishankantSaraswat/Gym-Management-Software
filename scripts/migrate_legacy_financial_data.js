import '../database/db.js';
import { sequelize } from '../database/db.js';

async function migrate() {
  const transaction = await sequelize.transaction();
  try {
    console.log("Starting historical data extraction...");

    // 1. Chart of Accounts Default Seed (Owner: PLATFORM and GYM)
    const [gyms] = await sequelize.query(`SELECT id, gym_name FROM gym_master`, { transaction });

    for (const gym of gyms) {
      const standardAccounts = [
        { code: '1010', name: 'Cash in Hand', type: 'ASSET' },
        { code: '1020', name: 'Bank Account', type: 'ASSET' },
        { code: '1030', name: 'Cashfree Clearing', type: 'ASSET' },
        { code: '1040', name: 'Razorpay Clearing', type: 'ASSET' },
        { code: '2010', name: 'Tax Payable (GST)', type: 'LIABILITY' },
        { code: '2020', name: 'Unearned Membership Advance', type: 'LIABILITY' },
        { code: '4010', name: 'Membership Revenue', type: 'REVENUE' },
        { code: '4020', name: 'Renewal Revenue', type: 'REVENUE' },
        { code: '5010', name: 'Payment Gateway Charges', type: 'EXPENSE' },
        { code: '5020', name: 'Operating Expenses', type: 'EXPENSE' }
      ];

      for (const acc of standardAccounts) {
        await sequelize.query(`
          INSERT INTO financial_accounts (owner_type, owner_id, account_code, account_name, account_type, is_active, created_at)
          VALUES ('GYM', :gymId, :code, :name, :type, true, NOW())
          ON CONFLICT (owner_type, owner_id, account_code) DO NOTHING
        `, {
          replacements: { gymId: gym.id, code: acc.code, name: acc.name, type: acc.type },
          transaction
        });
      }
    }

    // Default Expense Categories
    const expenseCats = ['Rent', 'Electricity', 'Trainer Salaries', 'Equipment Maintenance', 'Marketing', 'Cleaning & Sanitation'];
    for (const gym of gyms) {
      for (const cat of expenseCats) {
        await sequelize.query(`
          INSERT INTO financial_expense_categories (gym_id, name, description, is_active)
          SELECT :gymId, :cat, :cat || ' expenses', true
          WHERE NOT EXISTS (
            SELECT 1 FROM financial_expense_categories WHERE gym_id = :gymId AND name = :cat
          )
        `, {
          replacements: { gymId: gym.id, cat },
          transaction
        });
      }
    }

    // 2. Migrate user_plans to member_memberships & create billing_invoices
    const [userPlans] = await sequelize.query(`SELECT * FROM user_plans`, { transaction });

    for (const up of userPlans) {
      // A. Create initial Billing Invoice
      const invNo = `INV-${up.gymId}-${up.id.toString().padStart(5, '0')}`;
      const [invRows] = await sequelize.query(`
        INSERT INTO billing_invoices (
          gym_id, member_id, invoice_no, invoice_type, subtotal, discount_amount, tax_amount, total_amount, paid_amount, due_amount, status, invoice_date, created_at
        ) VALUES (
          :gymId, :userId, :invNo, 'MEMBERSHIP', :amount, 0, 0, :amount, :amount, 0, 'PAID', :purchaseDate, :createdAt
        ) ON CONFLICT (gym_id, invoice_no) DO UPDATE SET updated_at = NOW() RETURNING id
      `, {
        replacements: {
          gymId: up.gymId,
          userId: up.userId,
          invNo,
          amount: up.amountDeducted || 0,
          purchaseDate: up.purchaseDate,
          createdAt: up.createdAt
        },
        transaction
      });
      const invoiceId = invRows[0].id;

      // Invoice item
      await sequelize.query(`
        INSERT INTO billing_invoice_items (
          invoice_id, item_type, item_reference_id, description, quantity, unit_price, total_amount, created_at
        ) VALUES (
          :invoiceId, 'PLAN', :planId, :desc, 1, :amount, :amount, :createdAt
        )
      `, {
        replacements: {
          invoiceId,
          planId: up.planId,
          desc: up.metadata?.planName || 'Membership Plan',
          amount: up.amountDeducted || 0,
          createdAt: up.createdAt
        },
        transaction
      });

      // B. Create member_memberships record
      const [memRows] = await sequelize.query(`
        INSERT INTO member_memberships (
          gym_id, member_id, plan_id, invoice_id, purchase_date, start_date, end_date, amount, amount_paid, status, legacy_user_plan_id, created_at
        ) VALUES (
          :gymId, :userId, :planId, :invoiceId, :purchaseDate, :purchaseDate, :maxExpiryDate, :amount, :amount, :status, :legacyId, :createdAt
        ) RETURNING id
      `, {
        replacements: {
          gymId: up.gymId,
          userId: up.userId,
          planId: up.planId,
          invoiceId,
          purchaseDate: up.purchaseDate,
          maxExpiryDate: up.maxExpiryDate,
          amount: up.amountDeducted || 0,
          status: up.isExpired ? 'EXPIRED' : 'ACTIVE',
          legacyId: up.id,
          createdAt: up.createdAt
        },
        transaction
      });
      const membershipId = memRows[0].id;

      // C. Create initial payment_receipt
      const receiptNo = `RCT-${up.gymId}-${up.id.toString().padStart(5, '0')}`;
      const [rctRows] = await sequelize.query(`
        INSERT INTO payment_receipts (
          gym_id, member_id, membership_id, invoice_id, receipt_no, payment_mode, payment_method, amount, status, paid_at, created_at
        ) VALUES (
          :gymId, :userId, :membershipId, :invoiceId, :receiptNo, 'ONLINE', 'UPI', :amount, 'CONFIRMED', :purchaseDate, :createdAt
        ) ON CONFLICT (gym_id, receipt_no) DO UPDATE SET updated_at = NOW() RETURNING id
      `, {
        replacements: {
          gymId: up.gymId,
          userId: up.userId,
          membershipId,
          invoiceId,
          receiptNo,
          amount: up.amountDeducted || 0,
          purchaseDate: up.purchaseDate,
          createdAt: up.createdAt
        },
        transaction
      });
      const receiptId = rctRows[0].id;

      // Allocation
      await sequelize.query(`
        INSERT INTO payment_allocations (payment_id, invoice_id, allocated_amount, created_at)
        VALUES (:receiptId, :invoiceId, :amount, :createdAt)
      `, {
        replacements: { receiptId, invoiceId, amount: up.amountDeducted || 0, createdAt: up.createdAt },
        transaction
      });

      // D. Extract metadata.renewalHistory into membership_renewals!
      const renewals = up.metadata?.renewalHistory || [];
      let prevEndDate = up.purchaseDate;

      for (let i = 0; i < renewals.length; i++) {
        const ren = renewals[i];
        const renAmount = ren.amount || 450;
        const renDate = ren.renewedAt || new Date();
        const renEndDate = ren.newExpiryDate || up.maxExpiryDate;
        const renInvNo = `REN-INV-${up.gymId}-${up.id}-${i + 1}`;

        // Renewal invoice
        const [renInvRows] = await sequelize.query(`
          INSERT INTO billing_invoices (
            gym_id, member_id, invoice_no, invoice_type, subtotal, discount_amount, tax_amount, total_amount, paid_amount, due_amount, status, invoice_date, created_at
          ) VALUES (
            :gymId, :userId, :renInvNo, 'RENEWAL', :amount, 0, 0, :amount, :amount, 0, 'PAID', :renDate, :renDate
          ) ON CONFLICT (gym_id, invoice_no) DO UPDATE SET updated_at = NOW() RETURNING id
        `, {
          replacements: {
            gymId: up.gymId,
            userId: up.userId,
            renInvNo,
            amount: renAmount,
            renDate
          },
          transaction
        });
        const renInvoiceId = renInvRows[0].id;

        // Renewal receipt
        const renReceiptNo = `REN-RCT-${up.gymId}-${up.id}-${i + 1}`;
        const [renRctRows] = await sequelize.query(`
          INSERT INTO payment_receipts (
            gym_id, member_id, membership_id, invoice_id, receipt_no, payment_mode, payment_method, provider_name, amount, status, reference_no, paid_at, created_at
          ) VALUES (
            :gymId, :userId, :membershipId, :renInvoiceId, :renReceiptNo, 'ONLINE', 'UPI', 'cashfree', :amount, 'CONFIRMED', :paymentId, :renDate, :renDate
          ) ON CONFLICT (gym_id, receipt_no) DO UPDATE SET updated_at = NOW() RETURNING id
        `, {
          replacements: {
            gymId: up.gymId,
            userId: up.userId,
            membershipId,
            renInvoiceId,
            renReceiptNo,
            amount: renAmount,
            paymentId: ren.paymentId || null,
            renDate
          },
          transaction
        });
        const renReceiptId = renRctRows[0].id;

        // Allocation
        await sequelize.query(`
          INSERT INTO payment_allocations (payment_id, invoice_id, allocated_amount, created_at)
          VALUES (:renReceiptId, :renInvoiceId, :amount, :renDate)
        `, {
          replacements: { renReceiptId, renInvoiceId, amount: renAmount, renDate },
          transaction
        });

        // Relational Renewal record
        await sequelize.query(`
          INSERT INTO membership_renewals (
            gym_id, member_id, membership_id, plan_id, previous_end_date, new_start_date, new_end_date, amount, invoice_id, payment_id, payment_status, renewal_status, renewed_at, wallet_transaction_id, created_at
          ) VALUES (
            :gymId, :userId, :membershipId, :planId, :prevEndDate, :renDate, :renEndDate, :amount, :renInvoiceId, :paymentId, 'COMPLETED', 'COMPLETED', :renDate, :walletTxnId, :renDate
          )
        `, {
          replacements: {
            gymId: up.gymId,
            userId: up.userId,
            membershipId,
            planId: up.planId,
            prevEndDate,
            renDate,
            renEndDate,
            amount: renAmount,
            renInvoiceId,
            paymentId: ren.paymentId,
            walletTxnId: ren.walletTransactionId || null
          },
          transaction
        });

        prevEndDate = renEndDate;
      }
    }

    await transaction.commit();
    console.log("Migration finished successfully with complete relational extraction!");
    process.exit(0);
  } catch (err) {
    await transaction.rollback();
    console.error("Migration rollback due to error:", err);
    process.exit(1);
  }
}

migrate();

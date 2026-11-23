import dotenv from 'dotenv';
dotenv.config({ path: './config/config.env' });

import { fileURLToPath } from 'url';
import { sequelize } from '../database/db.js';
import '../models/index.js';

export async function runSaasBillingMigration() {
  console.log('🚀 Starting SaaS Plan-Based Billing & Subscription Migration...');

  await sequelize.transaction(async (t) => {
    // 1. Extend admin_plans table
    const adminPlanColumns = [
      `ALTER TABLE admin_plans ADD COLUMN IF NOT EXISTS code VARCHAR(50)`,
      `ALTER TABLE admin_plans ADD COLUMN IF NOT EXISTS tagline VARCHAR(255)`,
      `ALTER TABLE admin_plans ADD COLUMN IF NOT EXISTS billing_cycle VARCHAR(30) DEFAULT 'monthly'`,
      `ALTER TABLE admin_plans ADD COLUMN IF NOT EXISTS trial_days INTEGER DEFAULT 0`,
      `ALTER TABLE admin_plans ADD COLUMN IF NOT EXISTS grace_days INTEGER DEFAULT 5`,
      `ALTER TABLE admin_plans ADD COLUMN IF NOT EXISTS discount_percent DECIMAL(5,2) DEFAULT 0`,
      `ALTER TABLE admin_plans ADD COLUMN IF NOT EXISTS tax_percent DECIMAL(5,2) DEFAULT 18`,
      `ALTER TABLE admin_plans ADD COLUMN IF NOT EXISTS is_tax_inclusive BOOLEAN DEFAULT false`,
      `ALTER TABLE admin_plans ADD COLUMN IF NOT EXISTS max_branches INTEGER`,
      `ALTER TABLE admin_plans ADD COLUMN IF NOT EXISTS max_staff_users INTEGER`,
      `ALTER TABLE admin_plans ADD COLUMN IF NOT EXISTS max_members INTEGER`,
      `ALTER TABLE admin_plans ADD COLUMN IF NOT EXISTS max_membership_plans INTEGER`,
      `ALTER TABLE admin_plans ADD COLUMN IF NOT EXISTS max_storage_mb INTEGER`,
      `ALTER TABLE admin_plans ADD COLUMN IF NOT EXISTS features_json JSONB DEFAULT '{"allowMultiBranch":true,"allowBranchPermissions":true,"allowDynamicPaymentGateway":true,"allowFinancialAccounting":true,"allowWorkoutManagement":true,"allowCustomBranding":false,"allowReportsExport":true}'::jsonb`,
      `ALTER TABLE admin_plans ADD COLUMN IF NOT EXISTS sort_order INTEGER DEFAULT 0`,
      `ALTER TABLE admin_plans ADD COLUMN IF NOT EXISTS is_popular BOOLEAN DEFAULT false`,
      `ALTER TABLE admin_plans ADD COLUMN IF NOT EXISTS is_public BOOLEAN DEFAULT true`
    ];
    for (const sql of adminPlanColumns) {
      await sequelize.query(sql, { transaction: t });
    }
    await sequelize.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_plans_code_unique ON admin_plans (code) WHERE code IS NOT NULL`,
      { transaction: t }
    );

    // 2. Extend client_company_master table
    const companyColumns = [
      `ALTER TABLE client_company_master ADD COLUMN IF NOT EXISTS current_plan_id INTEGER`,
      `ALTER TABLE client_company_master ADD COLUMN IF NOT EXISTS subscription_status VARCHAR(30) NOT NULL DEFAULT 'active'`,
      `ALTER TABLE client_company_master ADD COLUMN IF NOT EXISTS subscription_start_date TIMESTAMP WITH TIME ZONE`,
      `ALTER TABLE client_company_master ADD COLUMN IF NOT EXISTS subscription_expiry_date TIMESTAMP WITH TIME ZONE`,
      `ALTER TABLE client_company_master ADD COLUMN IF NOT EXISTS grace_until TIMESTAMP WITH TIME ZONE`,
      `ALTER TABLE client_company_master ADD COLUMN IF NOT EXISTS trial_ends_at TIMESTAMP WITH TIME ZONE`,
      `ALTER TABLE client_company_master ADD COLUMN IF NOT EXISTS auto_renew BOOLEAN NOT NULL DEFAULT false`,
      `ALTER TABLE client_company_master ADD COLUMN IF NOT EXISTS custom_quota_overrides JSONB DEFAULT '{}'::jsonb`,
      `ALTER TABLE client_company_master ADD COLUMN IF NOT EXISTS rights_override_mode VARCHAR(30) NOT NULL DEFAULT 'plan_synced'`
    ];
    for (const sql of companyColumns) {
      await sequelize.query(sql, { transaction: t });
    }

    // 3. Extend api_accounts & payment_transaction
    await sequelize.query(
      `ALTER TABLE api_accounts ADD COLUMN IF NOT EXISTS is_platform_account BOOLEAN DEFAULT false`,
      { transaction: t }
    );
    await sequelize.query(
      `ALTER TABLE api_accounts ADD COLUMN IF NOT EXISTS account_scope VARCHAR(20) DEFAULT 'client'`,
      { transaction: t }
    );
    await sequelize.query(
      `ALTER TABLE payment_transaction ADD COLUMN IF NOT EXISTS company_id INTEGER`,
      { transaction: t }
    );
    await sequelize.query(
      `ALTER TABLE payment_transaction ADD COLUMN IF NOT EXISTS subscription_id INTEGER`,
      { transaction: t }
    );
    await sequelize.query(
      `ALTER TABLE payment_transaction ADD COLUMN IF NOT EXISTS payment_purpose VARCHAR(30) NOT NULL DEFAULT 'member_plan'`,
      { transaction: t }
    );

    // 4. Create admin_plan_rights
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS admin_plan_rights (
        admin_plan_id INTEGER NOT NULL REFERENCES admin_plans(id) ON DELETE CASCADE,
        page_id INTEGER NOT NULL REFERENCES global_menu_master(id) ON DELETE CASCADE,
        view_right BOOLEAN NOT NULL DEFAULT false,
        add_right BOOLEAN NOT NULL DEFAULT false,
        edit_right BOOLEAN NOT NULL DEFAULT false,
        excel_right BOOLEAN NOT NULL DEFAULT false,
        delete_right BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (admin_plan_id, page_id)
      )
    `, { transaction: t });

    // 5. Create company_subscriptions
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS company_subscriptions (
        id SERIAL PRIMARY KEY,
        company_id INTEGER NOT NULL REFERENCES client_company_master(id) ON DELETE CASCADE,
        admin_plan_id INTEGER NOT NULL REFERENCES admin_plans(id),
        previous_plan_id INTEGER,
        action_type VARCHAR(30) NOT NULL DEFAULT 'new',
        status VARCHAR(30) NOT NULL DEFAULT 'pending',
        start_date TIMESTAMP WITH TIME ZONE NOT NULL,
        end_date TIMESTAMP WITH TIME ZONE NOT NULL,
        grace_until TIMESTAMP WITH TIME ZONE,
        base_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
        discount_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
        proration_credit DECIMAL(12,2) NOT NULL DEFAULT 0,
        tax_percent DECIMAL(5,2) NOT NULL DEFAULT 18,
        tax_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
        net_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
        amount_paid DECIMAL(12,2) NOT NULL DEFAULT 0,
        balance_due DECIMAL(12,2) NOT NULL DEFAULT 0,
        payment_status VARCHAR(20) NOT NULL DEFAULT 'unpaid',
        payment_mode VARCHAR(40),
        gateway_provider VARCHAR(40),
        gateway_order_id VARCHAR(255),
        gateway_payment_id VARCHAR(255),
        transaction_no VARCHAR(120),
        plan_snapshot_json JSONB,
        notes TEXT,
        created_by_admin_id INTEGER,
        created_by_client_user_id INTEGER,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      )
    `, { transaction: t });
    await sequelize.query(`CREATE INDEX IF NOT EXISTS idx_company_subs_company ON company_subscriptions (company_id, status)`, { transaction: t });
    await sequelize.query(`CREATE INDEX IF NOT EXISTS idx_company_subs_end_date ON company_subscriptions (end_date)`, { transaction: t });

    // 6. Create platform_invoices
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS platform_invoices (
        id SERIAL PRIMARY KEY,
        invoice_no VARCHAR(60) NOT NULL UNIQUE,
        company_id INTEGER NOT NULL REFERENCES client_company_master(id) ON DELETE CASCADE,
        subscription_id INTEGER REFERENCES company_subscriptions(id) ON DELETE SET NULL,
        invoice_type VARCHAR(30) NOT NULL DEFAULT 'subscription',
        subtotal DECIMAL(12,2) NOT NULL DEFAULT 0,
        discount_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
        proration_credit DECIMAL(12,2) NOT NULL DEFAULT 0,
        tax_percent DECIMAL(5,2) NOT NULL DEFAULT 18,
        tax_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
        total_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
        paid_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
        balance_due DECIMAL(12,2) NOT NULL DEFAULT 0,
        status VARCHAR(20) NOT NULL DEFAULT 'issued',
        issued_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
        due_date TIMESTAMP WITH TIME ZONE,
        paid_at TIMESTAMP WITH TIME ZONE,
        payment_mode VARCHAR(40),
        reference_no VARCHAR(150),
        line_items_json JSONB,
        billing_snapshot_json JSONB,
        notes TEXT,
        created_by VARCHAR(150),
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      )
    `, { transaction: t });
    await sequelize.query(`CREATE INDEX IF NOT EXISTS idx_platform_invoices_company ON platform_invoices (company_id, status)`, { transaction: t });

    // 7. Create platform_revenue_entries
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS platform_revenue_entries (
        id SERIAL PRIMARY KEY,
        entry_no VARCHAR(60) NOT NULL UNIQUE,
        company_id INTEGER REFERENCES client_company_master(id) ON DELETE SET NULL,
        subscription_id INTEGER REFERENCES company_subscriptions(id) ON DELETE SET NULL,
        invoice_id INTEGER REFERENCES platform_invoices(id) ON DELETE SET NULL,
        payment_transaction_id INTEGER,
        entry_type VARCHAR(40) NOT NULL DEFAULT 'subscription_payment',
        direction VARCHAR(10) NOT NULL DEFAULT 'credit',
        amount DECIMAL(12,2) NOT NULL DEFAULT 0,
        tax_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
        net_revenue DECIMAL(12,2) NOT NULL DEFAULT 0,
        payment_mode VARCHAR(40) NOT NULL DEFAULT 'online_gateway',
        gateway_provider VARCHAR(40),
        reference_no VARCHAR(150),
        received_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
        notes TEXT,
        is_voided BOOLEAN NOT NULL DEFAULT false,
        recorded_by VARCHAR(150),
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      )
    `, { transaction: t });
    await sequelize.query(`CREATE INDEX IF NOT EXISTS idx_platform_revenue_received ON platform_revenue_entries (received_at, is_voided)`, { transaction: t });
    await sequelize.query(`CREATE INDEX IF NOT EXISTS idx_platform_revenue_company ON platform_revenue_entries (company_id)`, { transaction: t });

    // 8. Seed / Activate Global Menus for Admin & Client SaaS Billing
    // 8a. Activate existing ADMIN_PLANS (/admin/plans) and REPORTS (/admin/revenue) if present
    await sequelize.query(`
      UPDATE global_menu_master
      SET is_active = true, menu_name = 'Subscription Plans', menu_label = 'Subscription Plans', icon = 'layers', sort_order = 7
      WHERE menu_code = 'ADMIN_PLANS' AND is_client_menu = false
    `, { transaction: t });

    await sequelize.query(`
      UPDATE global_menu_master
      SET is_active = true, menu_name = 'Platform Revenue', menu_label = 'Platform Revenue', route = '/admin/revenue', icon = 'trending-up', sort_order = 9
      WHERE menu_code = 'REPORTS' AND is_client_menu = false
    `, { transaction: t });

    // 8b. Insert ADMIN_CLIENT_SUBSCRIPTIONS if missing
    await sequelize.query(`
      INSERT INTO global_menu_master (
        parent_id, menu_code, menu_name, menu_label, route, icon, menu_type, sort_order, platform, is_active, is_client_menu, description, created_at, updated_at
      )
      SELECT NULL, 'ADMIN_CLIENT_SUBSCRIPTIONS', 'Subscriptions & Expiry', 'Subscriptions & Expiry', '/admin/subscriptions', 'shield-check', 'sidebar', 8, 'web', true, false, 'Manage gym company SaaS subscriptions, renewals, quotas and expiry tracking', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
      WHERE NOT EXISTS (
        SELECT 1 FROM global_menu_master WHERE menu_code = 'ADMIN_CLIENT_SUBSCRIPTIONS'
      )
    `, { transaction: t });

    // Ensure ADMIN_PLANS & ADMIN_CLIENT_SUBSCRIPTIONS & REPORTS are granted to Master Admin group(s)
    const [adminMenus] = await sequelize.query(`
      SELECT id FROM global_menu_master
      WHERE is_client_menu = false AND menu_code IN ('ADMIN_PLANS', 'ADMIN_CLIENT_SUBSCRIPTIONS', 'REPORTS')
    `, { transaction: t });
    const [masterGroups] = await sequelize.query(`
      SELECT id FROM users_group_master WHERE LOWER(group_name) LIKE '%master%' OR id = 1
    `, { transaction: t });

    for (const grp of masterGroups) {
      for (const m of adminMenus) {
        const [exists] = await sequelize.query(
          `SELECT id FROM users_group_rights WHERE group_id = :gid AND page_id = :pid LIMIT 1`,
          { replacements: { gid: grp.id, pid: m.id }, transaction: t }
        );
        if (exists.length === 0) {
          await sequelize.query(`
            INSERT INTO users_group_rights (group_id, page_id, view_right, add_right, edit_right, excel_right, delete_right, created_at, updated_at)
            VALUES (:gid, :pid, true, true, true, true, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
          `, { replacements: { gid: grp.id, pid: m.id }, transaction: t });
        } else {
          await sequelize.query(`
            UPDATE users_group_rights SET view_right = true, add_right = true, edit_right = true, excel_right = true, delete_right = true
            WHERE group_id = :gid AND page_id = :pid
          `, { replacements: { gid: grp.id, pid: m.id }, transaction: t });
        }
      }
    }

    // 8c. Insert CLIENT_MY_PLAN (/my-plan) client menu if missing
    await sequelize.query(`
      INSERT INTO global_menu_master (
        parent_id, menu_code, menu_name, menu_label, route, icon, menu_type, sort_order, platform, is_active, is_client_menu, description, created_at, updated_at
      )
      SELECT NULL, 'CLIENT_MY_PLAN', 'My Plan & Billing', 'My Plan & Billing', '/my-plan', 'credit-card', 'sidebar', 60, 'web', true, true, 'View active SaaS plan, quota usage, renew/upgrade subscription, and download platform GST invoices', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
      WHERE NOT EXISTS (
        SELECT 1 FROM global_menu_master WHERE menu_code = 'CLIENT_MY_PLAN'
      )
    `, { transaction: t });

    const [clientPlanMenuRows] = await sequelize.query(
      `SELECT id FROM global_menu_master WHERE menu_code = 'CLIENT_MY_PLAN' LIMIT 1`,
      { transaction: t }
    );
    const clientBillingPageId = clientPlanMenuRows[0]?.id;

    // Grant CLIENT_MY_PLAN to companies that already have company_master_rights configured
    if (clientBillingPageId) {
      await sequelize.query(`
        INSERT INTO company_master_rights (company_id, page_id, view_right, add_right, edit_right, excel_right, delete_right, created_at, updated_at)
        SELECT DISTINCT cmr.company_id, :pageId, true, true, true, true, false, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
        FROM company_master_rights cmr
        WHERE NOT EXISTS (
          SELECT 1 FROM company_master_rights x WHERE x.company_id = cmr.company_id AND x.page_id = :pageId
        )
      `, { replacements: { pageId: clientBillingPageId }, transaction: t });
    }

    // 9. Seed Starter / Growth / Enterprise plans ONLY if admin_plans has 0 rows
    const [existingPlans] = await sequelize.query(`SELECT COUNT(*)::int AS cnt FROM admin_plans`, { transaction: t });
    if ((existingPlans[0]?.cnt || 0) === 0) {
      const seedPlans = [
        {
          code: 'STARTER',
          name: 'Starter Gym Plan',
          tagline: 'Best for single-location fitness studios',
          description: 'Essential member management, attendance tracking, and single-branch operations.',
          billing_cycle: 'monthly',
          duration: 30,
          trial_days: 7,
          grace_days: 3,
          price: 999,
          discount_percent: 0,
          tax_percent: 18,
          is_tax_inclusive: false,
          max_branches: 1,
          max_staff_users: 3,
          max_members: 150,
          max_membership_plans: 5,
          max_storage_mb: 512,
          features_json: JSON.stringify({
            allowMultiBranch: false,
            allowBranchPermissions: false,
            allowDynamicPaymentGateway: true,
            allowFinancialAccounting: false,
            allowWorkoutManagement: true,
            allowCustomBranding: false,
            allowReportsExport: true
          }),
          sort_order: 1,
          is_popular: false,
          is_public: true
        },
        {
          code: 'GROWTH',
          name: 'Growth Multi-Branch',
          tagline: 'Built for growing multi-branch gyms',
          description: 'Multi-branch support, per-branch staff permissions, full GST accounting, and automated check-ins.',
          billing_cycle: 'monthly',
          duration: 30,
          trial_days: 14,
          grace_days: 5,
          price: 2499,
          discount_percent: 0,
          tax_percent: 18,
          is_tax_inclusive: false,
          max_branches: 3,
          max_staff_users: 15,
          max_members: 750,
          max_membership_plans: 20,
          max_storage_mb: 2048,
          features_json: JSON.stringify({
            allowMultiBranch: true,
            allowBranchPermissions: true,
            allowDynamicPaymentGateway: true,
            allowFinancialAccounting: true,
            allowWorkoutManagement: true,
            allowCustomBranding: true,
            allowReportsExport: true
          }),
          sort_order: 2,
          is_popular: true,
          is_public: true
        },
        {
          code: 'ENTERPRISE',
          name: 'Enterprise Chain',
          tagline: 'Unlimited scale for fitness chains & franchises',
          description: 'Unlimited branches, staff, members, complete RBAC, dynamic payment gateways, and full financial suite.',
          billing_cycle: 'yearly',
          duration: 365,
          trial_days: 14,
          grace_days: 7,
          price: 24999,
          discount_percent: 10,
          tax_percent: 18,
          is_tax_inclusive: false,
          max_branches: null,
          max_staff_users: null,
          max_members: null,
          max_membership_plans: null,
          max_storage_mb: null,
          features_json: JSON.stringify({
            allowMultiBranch: true,
            allowBranchPermissions: true,
            allowDynamicPaymentGateway: true,
            allowFinancialAccounting: true,
            allowWorkoutManagement: true,
            allowCustomBranding: true,
            allowReportsExport: true
          }),
          sort_order: 3,
          is_popular: false,
          is_public: true
        }
      ];

      const insertedPlans = [];
      for (const p of seedPlans) {
        const [rows] = await sequelize.query(`
          INSERT INTO admin_plans (
            code, name, tagline, description, billing_cycle, duration, trial_days, grace_days,
            price, discount_percent, tax_percent, is_tax_inclusive,
            max_branches, max_staff_users, max_members, max_membership_plans, max_storage_mb,
            features_json, sort_order, is_popular, is_public, "isActive", "createdAt", "updatedAt"
          ) VALUES (
            :code, :name, :tagline, :description, :billing_cycle, :duration, :trial_days, :grace_days,
            :price, :discount_percent, :tax_percent, :is_tax_inclusive,
            :max_branches, :max_staff_users, :max_members, :max_membership_plans, :max_storage_mb,
            CAST(:features_json AS jsonb), :sort_order, :is_popular, :is_public, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
          ) RETURNING id, code
        `, { replacements: p, transaction: t });
        insertedPlans.push(rows[0]);
      }

      // Seed admin_plan_rights based on active client menus
      const [clientMenus] = await sequelize.query(
        `SELECT id, menu_code, route FROM global_menu_master WHERE is_client_menu = true AND is_active = true`,
        { transaction: t }
      );

      const starterAllowedCodes = new Set([
        'CLIENT_DASHBOARD', 'CLIENT_PROFILE', 'CLIENT_USERS_ROLES', 'CLIENT_USER_MASTER',
        'CLIENT_USER_GROUPS', 'CLIENT_GROUP_PERMISSIONS', 'CLIENT_PLANS', 'CLIENT_ACTIVE_MEMBERS',
        'MEMBERS MASTER', 'CLIENT_CASH_PAYMENTS', 'CLIENT_PAYMENT_HISTORY', 'CLIENT_ANNOUNCEMENTS',
        'ATTENDANCE 1', 'ATTENDENCE', 'REPORT', 'ATTENDANCE SETTINGS', 'CLIENT_MY_PLAN'
      ]);

      for (const pl of insertedPlans) {
        for (const cm of clientMenus) {
          const allowView = pl.code === 'STARTER' ? starterAllowedCodes.has(cm.menu_code) : true;
          const allowMutate = allowView;
          await sequelize.query(`
            INSERT INTO admin_plan_rights (
              admin_plan_id, page_id, view_right, add_right, edit_right, excel_right, delete_right
            ) VALUES (:planId, :pageId, :v, :a, :e, :x, :d)
            ON CONFLICT (admin_plan_id, page_id) DO NOTHING
          `, {
            replacements: {
              planId: pl.id,
              pageId: cm.id,
              v: allowView,
              a: allowMutate,
              e: allowMutate,
              x: allowView && pl.code !== 'STARTER',
              d: allowView && pl.code !== 'STARTER'
            },
            transaction: t
          });
        }
      }
    }
  });

  console.log('✅ SaaS Plan-Based Billing & Subscription Migration completed successfully.');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runSaasBillingMigration()
    .then(async () => {
      await sequelize.close();
      process.exit(0);
    })
    .catch(async (err) => {
      console.error('❌ Migration failed:', err);
      await sequelize.close();
      process.exit(1);
    });
}

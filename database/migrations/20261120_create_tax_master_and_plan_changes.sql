-- Migration: Create financial_tax_master & membership_plan_changes tables + seed Tax Master menu
-- Purpose: Support dynamic gym Tax Master and complete manual Member Plan lifecycle (Renew, Upgrade, Downgrade)

-- 1. FINANCIAL TAX MASTER
CREATE TABLE IF NOT EXISTS financial_tax_master (
    id SERIAL PRIMARY KEY,
    gym_id INTEGER NOT NULL,
    tax_code VARCHAR(32) NOT NULL,
    tax_name VARCHAR(128) NOT NULL,
    tax_type VARCHAR(32) NOT NULL DEFAULT 'GST',
    rate DECIMAL(6, 2) NOT NULL DEFAULT 0.00,
    cgst_rate DECIMAL(6, 2) NOT NULL DEFAULT 0.00,
    sgst_rate DECIMAL(6, 2) NOT NULL DEFAULT 0.00,
    igst_rate DECIMAL(6, 2) NOT NULL DEFAULT 0.00,
    calculation_mode VARCHAR(20) NOT NULL DEFAULT 'EXCLUSIVE',
    applicable_to VARCHAR(32) NOT NULL DEFAULT 'ALL',
    hsn_sac_code VARCHAR(32),
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    description TEXT,
    created_by INTEGER,
    updated_by INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_tax_master_gym_code
ON financial_tax_master (gym_id, tax_code);

CREATE UNIQUE INDEX IF NOT EXISTS uq_tax_master_default_per_gym
ON financial_tax_master (gym_id)
WHERE is_default = true AND is_active = true;

-- 2. MEMBERSHIP PLAN CHANGES (RENEW / UPGRADE / DOWNGRADE / ASSIGN AUDIT & SCHEDULED QUEUE)
CREATE TABLE IF NOT EXISTS membership_plan_changes (
    id SERIAL PRIMARY KEY,
    gym_id INTEGER NOT NULL,
    member_id INTEGER NOT NULL REFERENCES users(id),
    change_type VARCHAR(20) NOT NULL,
    execution_mode VARCHAR(20) NOT NULL DEFAULT 'IMMEDIATE',
    status VARCHAR(20) NOT NULL DEFAULT 'COMPLETED',
    from_user_plan_id INTEGER,
    from_plan_id INTEGER,
    to_user_plan_id INTEGER,
    to_plan_id INTEGER NOT NULL,
    cycles INTEGER NOT NULL DEFAULT 1,
    effective_date TIMESTAMPTZ NOT NULL,
    previous_expiry_date TIMESTAMPTZ,
    new_expiry_date TIMESTAMPTZ NOT NULL,
    remaining_days_snapshot INTEGER NOT NULL DEFAULT 0,
    plan_base_price DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    plan_discount DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    proration_credit DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    manual_discount DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    tax_id INTEGER REFERENCES financial_tax_master(id) ON DELETE SET NULL,
    tax_name VARCHAR(128),
    tax_rate DECIMAL(6, 2) NOT NULL DEFAULT 0.00,
    tax_calculation_mode VARCHAR(20) NOT NULL DEFAULT 'EXCLUSIVE',
    tax_amount DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    cgst_amount DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    sgst_amount DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    igst_amount DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    net_payable DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    amount_collected DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    excess_credit DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    excess_handling VARCHAR(20) NOT NULL DEFAULT 'NONE',
    extra_days_granted INTEGER NOT NULL DEFAULT 0,
    payment_status VARCHAR(20) NOT NULL DEFAULT 'PAID',
    payment_mode VARCHAR(32),
    payment_reference VARCHAR(128),
    invoice_id INTEGER,
    receipt_id INTEGER,
    membership_renewal_id INTEGER,
    performed_by INTEGER,
    performed_by_name VARCHAR(150),
    reason TEXT,
    notes TEXT,
    idempotency_key VARCHAR(128) UNIQUE,
    executed_at TIMESTAMPTZ,
    cancelled_at TIMESTAMPTZ,
    cancelled_by INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_scheduled_plan_change_per_member_gym
ON membership_plan_changes (member_id, gym_id)
WHERE status = 'SCHEDULED';

CREATE INDEX IF NOT EXISTS idx_plan_changes_gym_member_created
ON membership_plan_changes (gym_id, member_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_plan_changes_status_effective
ON membership_plan_changes (status, effective_date);

-- 3. SEED TAX MASTER MENU UNDER FINANCIAL MANAGEMENT
DO $$
DECLARE
    v_parent_id INTEGER;
    v_tax_menu_id INTEGER;
BEGIN
    SELECT id INTO v_parent_id
    FROM global_menu_master
    WHERE is_client_menu = true
      AND (UPPER(menu_code) = 'FINANCIAL MANAGEMENT' OR UPPER(menu_name) = 'FINANCIAL MANAGEMENT')
    ORDER BY id ASC
    LIMIT 1;

    IF v_parent_id IS NOT NULL THEN
        INSERT INTO global_menu_master (
            parent_id, menu_code, menu_name, menu_label, route, icon,
            menu_type, sort_order, platform, is_active, is_client_menu,
            description, created_at, updated_at
        )
        VALUES (
            v_parent_id, 'TAX_MASTER', 'Tax Master', 'Tax Master', '/tax-master', 'percent',
            'sidebar', 56, 'web', true, true,
            'Manage GST and tax slabs for plans and invoices', NOW(), NOW()
        )
        ON CONFLICT (menu_code) DO NOTHING;

        SELECT id INTO v_tax_menu_id
        FROM global_menu_master
        WHERE menu_code = 'TAX_MASTER'
        LIMIT 1;

        IF v_tax_menu_id IS NOT NULL THEN
            INSERT INTO client_company_user_group_permission (
                company_id, group_id, page_id, view_right, add_right, edit_right, excel_right, delete_right, created_at, updated_at
            )
            SELECT DISTINCT
                gp.company_id, gp.group_id, v_tax_menu_id, true, true, true, true, true, NOW(), NOW()
            FROM client_company_user_group_permission gp
            WHERE gp.page_id IN (
                SELECT id FROM global_menu_master
                WHERE is_client_menu = true
                  AND (menu_code IN ('FINANCIAL MANAGEMENT', 'INVOICES1', 'INVOICES') OR id = v_parent_id)
            )
              AND gp.view_right = true
              AND NOT EXISTS (
                SELECT 1 FROM client_company_user_group_permission existing
                WHERE existing.company_id = gp.company_id
                  AND existing.group_id = gp.group_id
                  AND existing.page_id = v_tax_menu_id
            );
        END IF;
    END IF;
END $$;

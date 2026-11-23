-- ============================================================================
-- Migration: Multi-Branch Management & Per-Branch User Permissions
-- Idempotent migration for Company Branches, Branch Access, Branch Permissions,
-- Member Branch Transfers, Operational branch_id Scoping, and Backfill.
-- ============================================================================

-- 1. Extend gym_branch_master for Client Company multi-branch management
ALTER TABLE gym_branch_master
  ADD COLUMN IF NOT EXISTS company_id INTEGER REFERENCES client_company_master(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS is_main_branch BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS manager_user_id INTEGER NULL REFERENCES client_company_user(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS state VARCHAR(100) NULL,
  ADD COLUMN IF NOT EXISTS country VARCHAR(100) NOT NULL DEFAULT 'India',
  ADD COLUMN IF NOT EXISTS gstin VARCHAR(32) NULL,
  ADD COLUMN IF NOT EXISTS invoice_prefix VARCHAR(20) NULL,
  ADD COLUMN IF NOT EXISTS timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
  ADD COLUMN IF NOT EXISTS created_by INTEGER NULL,
  ADD COLUMN IF NOT EXISTS updated_by INTEGER NULL;

ALTER TABLE gym_branch_master ALTER COLUMN address SET DEFAULT '';

UPDATE gym_branch_master
SET company_id = gym_id
WHERE company_id IS NULL AND gym_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_gym_branch_master_main_per_company
  ON gym_branch_master(company_id)
  WHERE is_main_branch = TRUE;

CREATE UNIQUE INDEX IF NOT EXISTS uq_gym_branch_master_company_code
  ON gym_branch_master(company_id, branch_code);

CREATE INDEX IF NOT EXISTS idx_gym_branch_master_company_status
  ON gym_branch_master(company_id, status);

-- 2. Create client_company_user_branch_access (User <-> Branch assignment + optional branch role)
CREATE TABLE IF NOT EXISTS client_company_user_branch_access (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES client_company_master(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES client_company_user(id) ON DELETE CASCADE,
  branch_id INTEGER NOT NULL REFERENCES gym_branch_master(id) ON DELETE CASCADE,
  branch_group_id INTEGER NULL REFERENCES client_company_user_group(id) ON DELETE SET NULL,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  assigned_by INTEGER NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_ccu_branch_access UNIQUE (company_id, user_id, branch_id)
);

CREATE INDEX IF NOT EXISTS idx_ccu_branch_access_user
  ON client_company_user_branch_access(user_id, is_active);

CREATE INDEX IF NOT EXISTS idx_ccu_branch_access_branch
  ON client_company_user_branch_access(branch_id, is_active);

-- 3. Create client_company_user_branch_permission (Granular 5-flag menu overrides per branch)
CREATE TABLE IF NOT EXISTS client_company_user_branch_permission (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES client_company_master(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES client_company_user(id) ON DELETE CASCADE,
  branch_id INTEGER NOT NULL REFERENCES gym_branch_master(id) ON DELETE CASCADE,
  page_id INTEGER NOT NULL REFERENCES global_menu_master(id) ON DELETE CASCADE,
  view_right BOOLEAN NOT NULL DEFAULT FALSE,
  add_right BOOLEAN NOT NULL DEFAULT FALSE,
  edit_right BOOLEAN NOT NULL DEFAULT FALSE,
  delete_right BOOLEAN NOT NULL DEFAULT FALSE,
  excel_right BOOLEAN NOT NULL DEFAULT FALSE,
  created_by INTEGER NULL,
  updated_by INTEGER NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_ccu_branch_perm UNIQUE (company_id, user_id, branch_id, page_id)
);

CREATE INDEX IF NOT EXISTS idx_ccu_branch_perm_lookup
  ON client_company_user_branch_permission(company_id, user_id, branch_id);

-- 4. Create member_branch_transfers (Audit history for member branch transfers)
CREATE TABLE IF NOT EXISTS member_branch_transfers (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES client_company_master(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  from_branch_id INTEGER NULL REFERENCES gym_branch_master(id) ON DELETE SET NULL,
  to_branch_id INTEGER NOT NULL REFERENCES gym_branch_master(id) ON DELETE CASCADE,
  from_plan_id INTEGER NULL REFERENCES plans(id) ON DELETE SET NULL,
  to_plan_id INTEGER NULL REFERENCES plans(id) ON DELETE SET NULL,
  reason TEXT NULL,
  transferred_by INTEGER NULL,
  transferred_by_name VARCHAR(150) NULL,
  transferred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_member_branch_transfers_lookup
  ON member_branch_transfers(company_id, member_id, transferred_at DESC);

-- 5. Add branch_id to operational tables (Tax Master remains shared at company/gym level)
ALTER TABLE gym_user ADD COLUMN IF NOT EXISTS branch_id INTEGER NULL REFERENCES gym_branch_master(id) ON DELETE SET NULL;
ALTER TABLE plans ADD COLUMN IF NOT EXISTS branch_id INTEGER NULL REFERENCES gym_branch_master(id) ON DELETE SET NULL;
ALTER TABLE user_plans ADD COLUMN IF NOT EXISTS branch_id INTEGER NULL REFERENCES gym_branch_master(id) ON DELETE SET NULL;
ALTER TABLE member_memberships ADD COLUMN IF NOT EXISTS branch_id INTEGER NULL REFERENCES gym_branch_master(id) ON DELETE SET NULL;
ALTER TABLE membership_plan_changes ADD COLUMN IF NOT EXISTS branch_id INTEGER NULL REFERENCES gym_branch_master(id) ON DELETE SET NULL;
ALTER TABLE membership_renewals ADD COLUMN IF NOT EXISTS branch_id INTEGER NULL REFERENCES gym_branch_master(id) ON DELETE SET NULL;
ALTER TABLE member_attendance ADD COLUMN IF NOT EXISTS branch_id INTEGER NULL REFERENCES gym_branch_master(id) ON DELETE SET NULL;
ALTER TABLE attendance_settings ADD COLUMN IF NOT EXISTS branch_id INTEGER NULL REFERENCES gym_branch_master(id) ON DELETE SET NULL;
ALTER TABLE attendance_settings_history ADD COLUMN IF NOT EXISTS branch_id INTEGER NULL REFERENCES gym_branch_master(id) ON DELETE SET NULL;
ALTER TABLE billing_invoices ADD COLUMN IF NOT EXISTS branch_id INTEGER NULL REFERENCES gym_branch_master(id) ON DELETE SET NULL;
ALTER TABLE payment_receipts ADD COLUMN IF NOT EXISTS branch_id INTEGER NULL REFERENCES gym_branch_master(id) ON DELETE SET NULL;
ALTER TABLE financial_expenses ADD COLUMN IF NOT EXISTS branch_id INTEGER NULL REFERENCES gym_branch_master(id) ON DELETE SET NULL;
ALTER TABLE financial_journal_entries ADD COLUMN IF NOT EXISTS branch_id INTEGER NULL REFERENCES gym_branch_master(id) ON DELETE SET NULL;
ALTER TABLE financial_daily_closings ADD COLUMN IF NOT EXISTS branch_id INTEGER NULL REFERENCES gym_branch_master(id) ON DELETE SET NULL;
ALTER TABLE gym_announcements ADD COLUMN IF NOT EXISTS branch_id INTEGER NULL REFERENCES gym_branch_master(id) ON DELETE SET NULL;
ALTER TABLE member_workout_assignments ADD COLUMN IF NOT EXISTS branch_id INTEGER NULL REFERENCES gym_branch_master(id) ON DELETE SET NULL;
ALTER TABLE wallet_transactions ADD COLUMN IF NOT EXISTS branch_id INTEGER NULL REFERENCES gym_branch_master(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_gym_user_gym_branch ON gym_user(gym_id, branch_id);
CREATE INDEX IF NOT EXISTS idx_plans_gym_branch ON plans("gymId", branch_id);
CREATE INDEX IF NOT EXISTS idx_user_plans_gym_branch ON user_plans("gymId", branch_id);
CREATE INDEX IF NOT EXISTS idx_member_memberships_gym_branch ON member_memberships(gym_id, branch_id);
CREATE INDEX IF NOT EXISTS idx_member_attendance_client_branch ON member_attendance(client_id, branch_id, attendance_date);
CREATE INDEX IF NOT EXISTS idx_billing_invoices_gym_branch ON billing_invoices(gym_id, branch_id);
CREATE INDEX IF NOT EXISTS idx_payment_receipts_gym_branch ON payment_receipts(gym_id, branch_id);
CREATE INDEX IF NOT EXISTS idx_financial_expenses_gym_branch ON financial_expenses(gym_id, branch_id);
CREATE INDEX IF NOT EXISTS idx_financial_journal_entries_owner_branch ON financial_journal_entries(owner_id, branch_id);

-- 6. Replace single-gym unique constraints with branch-aware constraints
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'attendance_settings'::regclass
      AND contype = 'u'
      AND pg_get_constraintdef(oid) = 'UNIQUE (gym_id)'
  LOOP
    EXECUTE 'ALTER TABLE attendance_settings DROP CONSTRAINT IF EXISTS ' || quote_ident(r.conname);
  END LOOP;
END $$;

DROP INDEX IF EXISTS attendance_settings_gym_id_key;
DROP INDEX IF EXISTS attendance_settings_gym_id_key1;
DROP INDEX IF EXISTS uq_attendance_settings_gym_branch;
CREATE UNIQUE INDEX IF NOT EXISTS uq_attendance_settings_gym_branch
  ON attendance_settings(gym_id, branch_id);

ALTER TABLE financial_daily_closings DROP CONSTRAINT IF EXISTS uq_gym_daily_closing;
DROP INDEX IF EXISTS uq_gym_branch_daily_closing;
CREATE UNIQUE INDEX IF NOT EXISTS uq_gym_branch_daily_closing
  ON financial_daily_closings(gym_id, branch_id, closing_date);

-- 7. Seed missing gym_master rows for existing client_company_master rows
INSERT INTO gym_master (id, gym_code, gym_name, email, phone, status, created_at, updated_at)
SELECT
  ccm.id,
  'GYM_' || ccm.id,
  ccm.name,
  ccm.email,
  ccm.mobile_no,
  CASE WHEN ccm.status = 1 THEN 'active' ELSE 'inactive' END,
  NOW(),
  NOW()
FROM client_company_master ccm
WHERE NOT EXISTS (SELECT 1 FROM gym_master gm WHERE gm.id = ccm.id)
ON CONFLICT (id) DO NOTHING;

-- Advance gym_master sequence safely if rows were inserted with explicit IDs
SELECT setval(
  pg_get_serial_sequence('gym_master', 'id'),
  COALESCE((SELECT MAX(id) FROM gym_master), 1),
  TRUE
);

-- 8. Seed Default Main/HQ Branch for every company that lacks one
INSERT INTO gym_branch_master (
  gym_id, company_id, branch_code, branch_name, address,
  phone, contact_email, capacity, open_time, close_time,
  status, is_main_branch, invoice_prefix, timezone, created_at, updated_at
)
SELECT
  ccm.id,
  ccm.id,
  'HQ-01',
  ccm.name || ' - Head Office',
  COALESCE(NULLIF(TRIM(ccm.address), ''), 'Main Facility'),
  ccm.mobile_no,
  ccm.email,
  100,
  '06:00',
  '22:00',
  'active',
  TRUE,
  'HQ',
  'Asia/Kolkata',
  NOW(),
  NOW()
FROM client_company_master ccm
WHERE NOT EXISTS (
  SELECT 1 FROM gym_branch_master gbm
  WHERE gbm.company_id = ccm.id AND gbm.is_main_branch = TRUE
);

-- Ensure at least one branch per company is flagged is_main_branch if branches existed without it
UPDATE gym_branch_master gbm
SET is_main_branch = TRUE
WHERE gbm.id IN (
  SELECT DISTINCT ON (company_id) id
  FROM gym_branch_master
  WHERE company_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM gym_branch_master m
      WHERE m.company_id = gym_branch_master.company_id AND m.is_main_branch = TRUE
    )
  ORDER BY company_id, id ASC
);

-- 9. Auto-assign existing client_company_user staff to their company's Main/HQ branch
INSERT INTO client_company_user_branch_access (
  company_id, user_id, branch_id, branch_group_id, is_default, is_active, created_at, updated_at
)
SELECT
  ccu.company_id,
  ccu.id,
  gbm.id,
  NULL,
  TRUE,
  TRUE,
  NOW(),
  NOW()
FROM client_company_user ccu
JOIN gym_branch_master gbm
  ON gbm.company_id = ccu.company_id AND gbm.is_main_branch = TRUE
WHERE NOT EXISTS (
  SELECT 1 FROM client_company_user_branch_access acc
  WHERE acc.company_id = ccu.company_id AND acc.user_id = ccu.id
)
ON CONFLICT (company_id, user_id, branch_id) DO NOTHING;

-- 10. Backfill branch_id across operational tables to each company's HQ branch
UPDATE gym_user t
SET branch_id = gbm.id
FROM gym_branch_master gbm
WHERE gbm.company_id = t.gym_id AND gbm.is_main_branch = TRUE AND t.branch_id IS NULL;

UPDATE plans t
SET branch_id = gbm.id
FROM gym_branch_master gbm
WHERE gbm.company_id = t."gymId" AND gbm.is_main_branch = TRUE AND t.branch_id IS NULL;

UPDATE user_plans t
SET branch_id = gbm.id
FROM gym_branch_master gbm
WHERE gbm.company_id = t."gymId" AND gbm.is_main_branch = TRUE AND t.branch_id IS NULL;

UPDATE member_memberships t
SET branch_id = gbm.id
FROM gym_branch_master gbm
WHERE gbm.company_id = t.gym_id AND gbm.is_main_branch = TRUE AND t.branch_id IS NULL;

UPDATE membership_plan_changes t
SET branch_id = gbm.id
FROM gym_branch_master gbm
WHERE gbm.company_id = t.gym_id AND gbm.is_main_branch = TRUE AND t.branch_id IS NULL;

UPDATE membership_renewals t
SET branch_id = gbm.id
FROM gym_branch_master gbm
WHERE gbm.company_id = t.gym_id AND gbm.is_main_branch = TRUE AND t.branch_id IS NULL;

UPDATE member_attendance t
SET branch_id = gbm.id
FROM gym_branch_master gbm
WHERE gbm.company_id = t.client_id AND gbm.is_main_branch = TRUE AND t.branch_id IS NULL;

UPDATE attendance_settings t
SET branch_id = gbm.id
FROM gym_branch_master gbm
WHERE gbm.company_id = t.gym_id AND gbm.is_main_branch = TRUE AND t.branch_id IS NULL;

UPDATE attendance_settings_history t
SET branch_id = gbm.id
FROM gym_branch_master gbm
WHERE gbm.company_id = t.gym_id AND gbm.is_main_branch = TRUE AND t.branch_id IS NULL;

UPDATE billing_invoices t
SET branch_id = gbm.id
FROM gym_branch_master gbm
WHERE gbm.company_id = t.gym_id AND gbm.is_main_branch = TRUE AND t.branch_id IS NULL;

UPDATE payment_receipts t
SET branch_id = gbm.id
FROM gym_branch_master gbm
WHERE gbm.company_id = t.gym_id AND gbm.is_main_branch = TRUE AND t.branch_id IS NULL;

UPDATE financial_expenses t
SET branch_id = gbm.id
FROM gym_branch_master gbm
WHERE gbm.company_id = t.gym_id AND gbm.is_main_branch = TRUE AND t.branch_id IS NULL;

UPDATE financial_journal_entries t
SET branch_id = gbm.id
FROM gym_branch_master gbm
WHERE gbm.company_id = t.owner_id AND t.owner_type = 'GYM' AND gbm.is_main_branch = TRUE AND t.branch_id IS NULL;

UPDATE financial_daily_closings t
SET branch_id = gbm.id
FROM gym_branch_master gbm
WHERE gbm.company_id = t.gym_id AND gbm.is_main_branch = TRUE AND t.branch_id IS NULL;

UPDATE gym_announcements t
SET branch_id = gbm.id
FROM gym_branch_master gbm
WHERE gbm.company_id = t."gymId" AND gbm.is_main_branch = TRUE AND t.branch_id IS NULL;

UPDATE member_workout_assignments t
SET branch_id = gbm.id
FROM gym_branch_master gbm
WHERE gbm.company_id = t.gym_id AND gbm.is_main_branch = TRUE AND t.branch_id IS NULL;

UPDATE wallet_transactions t
SET branch_id = gbm.id
FROM gym_branch_master gbm
WHERE t.metadata IS NOT NULL
  AND (t.metadata->>'gymId') ~ '^\d+$'
  AND (t.metadata->>'gymId')::INTEGER = gbm.company_id
  AND gbm.is_main_branch = TRUE
  AND t.branch_id IS NULL;

-- 11. Seed Client Menus for Branch Master & Branch Permissions
INSERT INTO global_menu_master (
  parent_id, menu_code, menu_name, menu_label, route, icon,
  menu_type, sort_order, platform, is_client_menu, is_active, description, created_at, updated_at
)
SELECT
  NULL, 'CLIENT_BRANCH_MASTER', 'Branch Master', 'Branches', '/branches', 'git-branch',
  'sidebar', 2, 'web', TRUE, TRUE, 'Create and manage company gym branches', NOW(), NOW()
WHERE NOT EXISTS (
  SELECT 1 FROM global_menu_master WHERE menu_code = 'CLIENT_BRANCH_MASTER'
);

INSERT INTO global_menu_master (
  parent_id, menu_code, menu_name, menu_label, route, icon,
  menu_type, sort_order, platform, is_client_menu, is_active, description, created_at, updated_at
)
SELECT
  (SELECT id FROM global_menu_master WHERE menu_code = 'CLIENT_USERS_ROLES' LIMIT 1),
  'CLIENT_BRANCH_PERMISSIONS', 'Branch Permissions', 'Branch Permissions', '/branch-permissions', 'shield-check',
  'sidebar', 5, 'web', TRUE, TRUE, 'Assign user branch access and per-branch permissions', NOW(), NOW()
WHERE NOT EXISTS (
  SELECT 1 FROM global_menu_master WHERE menu_code = 'CLIENT_BRANCH_PERMISSIONS'
);

-- 12. Grant company_master_rights for newly seeded branch menus to companies that already configure rights
INSERT INTO company_master_rights (
  company_id, page_id, view_right, add_right, edit_right, delete_right, excel_right, created_at, updated_at
)
SELECT DISTINCT
  cmr.company_id,
  gmm.id,
  TRUE, TRUE, TRUE, TRUE, TRUE,
  NOW(), NOW()
FROM (SELECT DISTINCT company_id FROM company_master_rights) cmr
CROSS JOIN global_menu_master gmm
WHERE gmm.menu_code IN ('CLIENT_BRANCH_MASTER', 'CLIENT_BRANCH_PERMISSIONS')
  AND NOT EXISTS (
    SELECT 1 FROM company_master_rights existing
    WHERE existing.company_id = cmr.company_id AND existing.page_id = gmm.id
  );

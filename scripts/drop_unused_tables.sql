-- ============================================================================
-- SQL SCRIPT: DROP UNUSED & DEAD TABLES
-- Database: gymhood (PostgreSQL)
-- ============================================================================

BEGIN;

-- 1. Drop unused admin hierarchy duplicate tables
DROP TABLE IF EXISTS admin_user_permission CASCADE;
DROP TABLE IF EXISTS admin_user_group_permission CASCADE;
DROP TABLE IF EXISTS admin_user CASCADE;
DROP TABLE IF EXISTS admin_user_group CASCADE;
DROP TABLE IF EXISTS admin_company CASCADE;

-- 2. Drop unused legacy entity tables
DROP TABLE IF EXISTS admin_actions CASCADE;
DROP TABLE IF EXISTS progress_trackers CASCADE;

COMMIT;

-- ----------------------------------------------------------------------------
-- VERIFICATION: Confirms that all 7 tables have been removed
-- ----------------------------------------------------------------------------
SELECT table_name 
FROM information_schema.tables 
WHERE table_schema = 'public' 
  AND table_name IN (
    'admin_company',
    'admin_user',
    'admin_user_group',
    'admin_user_group_permission',
    'admin_user_permission',
    'admin_actions',
    'progress_trackers'
  );


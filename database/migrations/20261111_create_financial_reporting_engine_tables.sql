-- ============================================================================
-- AI GYM OS — Financial Reporting Engine Migrations
-- Phase 3: Reporting Entities, Saved Reports, Executions, and Schedules
-- ============================================================================

-- 1. Financial Saved Reports
CREATE TABLE IF NOT EXISTS financial_saved_reports (
    id SERIAL PRIMARY KEY,
    gym_id INTEGER NOT NULL REFERENCES gyms(id) ON DELETE CASCADE,
    report_key VARCHAR(64) NOT NULL,
    report_name VARCHAR(128) NOT NULL,
    category VARCHAR(64),
    configuration JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    is_shared BOOLEAN NOT NULL DEFAULT false,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_financial_saved_reports_gym ON financial_saved_reports(gym_id);
CREATE INDEX IF NOT EXISTS idx_financial_saved_reports_key ON financial_saved_reports(report_key);
CREATE INDEX IF NOT EXISTS idx_financial_saved_reports_active ON financial_saved_reports(is_active);

-- 2. Financial Report Executions (Audit Log & History)
CREATE TABLE IF NOT EXISTS financial_report_executions (
    id SERIAL PRIMARY KEY,
    gym_id INTEGER NOT NULL REFERENCES gyms(id) ON DELETE CASCADE,
    saved_report_id INTEGER REFERENCES financial_saved_reports(id) ON DELETE SET NULL,
    report_key VARCHAR(64) NOT NULL,
    report_name VARCHAR(128),
    requested_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    execution_status VARCHAR(32) NOT NULL DEFAULT 'COMPLETED',
    configuration_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    report_period_start DATE,
    report_period_end DATE,
    row_count INTEGER NOT NULL DEFAULT 0,
    file_reference VARCHAR(255),
    file_format VARCHAR(16) NOT NULL DEFAULT 'PDF',
    file_size VARCHAR(32) DEFAULT '1.2 MB',
    error_summary TEXT,
    completed_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_financial_report_executions_gym ON financial_report_executions(gym_id);
CREATE INDEX IF NOT EXISTS idx_financial_report_executions_key ON financial_report_executions(report_key);
CREATE INDEX IF NOT EXISTS idx_financial_report_executions_status ON financial_report_executions(execution_status);
CREATE INDEX IF NOT EXISTS idx_financial_report_executions_dates ON financial_report_executions(report_period_start, report_period_end);
CREATE INDEX IF NOT EXISTS idx_financial_report_executions_created ON financial_report_executions(created_at DESC);

-- 3. Ensure Financial Report Schedules has all required fields
CREATE TABLE IF NOT EXISTS financial_report_schedules (
    id SERIAL PRIMARY KEY,
    owner_type VARCHAR(32) NOT NULL DEFAULT 'GYM',
    owner_id INTEGER NOT NULL,
    report_id VARCHAR(64) NOT NULL,
    report_name VARCHAR(128) NOT NULL,
    category VARCHAR(64),
    frequency VARCHAR(32) NOT NULL DEFAULT 'Monthly',
    schedule_time VARCHAR(32) DEFAULT '09:00 AM',
    day_of_week INTEGER,
    day_of_month INTEGER DEFAULT 1,
    format VARCHAR(16) NOT NULL DEFAULT 'PDF',
    recipients JSONB NOT NULL DEFAULT '[]'::jsonb,
    include_charts BOOLEAN DEFAULT true,
    status VARCHAR(32) NOT NULL DEFAULT 'ACTIVE',
    last_run_at TIMESTAMP WITH TIME ZONE,
    next_run_at TIMESTAMP WITH TIME ZONE,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_financial_schedules_owner ON financial_report_schedules(owner_type, owner_id);
CREATE INDEX IF NOT EXISTS idx_financial_schedules_status ON financial_report_schedules(status);
CREATE INDEX IF NOT EXISTS idx_financial_schedules_next_run ON financial_report_schedules(next_run_at);

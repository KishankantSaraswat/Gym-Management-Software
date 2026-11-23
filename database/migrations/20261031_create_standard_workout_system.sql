-- ============================================================================
-- AI GYM OS: STANDARD WORKOUT MANAGEMENT MODULE
-- MIGRATION: 20261031_create_standard_workout_system.sql
-- ============================================================================

-- Common trigger function for updating updated_at timestamp
CREATE OR REPLACE FUNCTION fn_set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ----------------------------------------------------------------------------
-- 1. EXERCISE MASTER
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS exercise_master (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    gym_id INTEGER NULL,
    exercise_name VARCHAR(150) NOT NULL,
    exercise_code VARCHAR(50),
    description TEXT,

    muscle_group VARCHAR(80),
    secondary_muscle_groups TEXT[],
    equipment VARCHAR(100),
    exercise_type VARCHAR(50),

    difficulty_level VARCHAR(30)
        CHECK (difficulty_level IN ('beginner', 'intermediate', 'advanced')),

    instructions TEXT,
    image_url TEXT,
    video_url TEXT,

    is_global BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,

    created_by INTEGER,
    updated_by INTEGER,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT fk_exercise_gym
        FOREIGN KEY (gym_id) REFERENCES gyms(id) ON DELETE SET NULL,

    CONSTRAINT fk_exercise_created_by
        FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,

    CONSTRAINT fk_exercise_updated_by
        FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_exercise_gym ON exercise_master(gym_id);
CREATE INDEX IF NOT EXISTS idx_exercise_muscle_group ON exercise_master(muscle_group);
CREATE INDEX IF NOT EXISTS idx_exercise_active ON exercise_master(is_active);

-- ----------------------------------------------------------------------------
-- 2. WORKOUT MASTER
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS workout_master (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    gym_id INTEGER NOT NULL,

    workout_name VARCHAR(150) NOT NULL,
    workout_code VARCHAR(50),
    description TEXT,

    fitness_level VARCHAR(30)
        CHECK (fitness_level IN ('beginner', 'intermediate', 'advanced', 'all')),

    workout_goal VARCHAR(50),
    duration_days INTEGER NOT NULL DEFAULT 7,
    estimated_minutes INTEGER,

    is_active BOOLEAN NOT NULL DEFAULT TRUE,

    created_by INTEGER,
    updated_by INTEGER,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT fk_workout_gym
        FOREIGN KEY (gym_id) REFERENCES gyms(id) ON DELETE CASCADE,

    CONSTRAINT fk_workout_created_by
        FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,

    CONSTRAINT fk_workout_updated_by
        FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL,

    CONSTRAINT chk_workout_duration
        CHECK (duration_days > 0),

    CONSTRAINT chk_workout_minutes
        CHECK (estimated_minutes IS NULL OR estimated_minutes > 0)
);

CREATE INDEX IF NOT EXISTS idx_workout_gym ON workout_master(gym_id);
CREATE INDEX IF NOT EXISTS idx_workout_active ON workout_master(gym_id, is_active);

-- ----------------------------------------------------------------------------
-- 3. WORKOUT SCHEDULE
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS workout_schedule (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    workout_id BIGINT NOT NULL,

    day_number INTEGER NOT NULL,
    day_name VARCHAR(50) NOT NULL,

    day_type VARCHAR(20) NOT NULL DEFAULT 'workout'
        CHECK (day_type IN ('workout', 'rest')),

    description TEXT,
    estimated_minutes INTEGER,

    is_active BOOLEAN NOT NULL DEFAULT TRUE,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT fk_schedule_workout
        FOREIGN KEY (workout_id) REFERENCES workout_master(id) ON DELETE CASCADE,

    CONSTRAINT uq_workout_schedule_day
        UNIQUE (workout_id, day_number),

    CONSTRAINT chk_schedule_day
        CHECK (day_number > 0),

    CONSTRAINT chk_schedule_minutes
        CHECK (estimated_minutes IS NULL OR estimated_minutes > 0)
);

CREATE INDEX IF NOT EXISTS idx_schedule_workout ON workout_schedule(workout_id, day_number);

-- ----------------------------------------------------------------------------
-- 4. WORKOUT EXERCISES
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS workout_exercises (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    schedule_id BIGINT NOT NULL,
    exercise_id BIGINT NOT NULL,

    exercise_order INTEGER NOT NULL,

    default_sets INTEGER NOT NULL DEFAULT 3,
    default_reps INTEGER NOT NULL DEFAULT 12,

    default_weight NUMERIC(8,2),
    weight_unit VARCHAR(10) DEFAULT 'kg',

    default_rest_seconds INTEGER NOT NULL DEFAULT 60,

    notes TEXT,
    is_optional BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT fk_workout_exercise_schedule
        FOREIGN KEY (schedule_id) REFERENCES workout_schedule(id) ON DELETE CASCADE,

    CONSTRAINT fk_workout_exercise_master
        FOREIGN KEY (exercise_id) REFERENCES exercise_master(id),

    CONSTRAINT uq_schedule_exercise_order
        UNIQUE (schedule_id, exercise_order),

    CONSTRAINT chk_exercise_order
        CHECK (exercise_order > 0),

    CONSTRAINT chk_default_sets
        CHECK (default_sets > 0),

    CONSTRAINT chk_default_reps
        CHECK (default_reps > 0),

    CONSTRAINT chk_default_weight
        CHECK (default_weight IS NULL OR default_weight >= 0),

    CONSTRAINT chk_default_rest
        CHECK (default_rest_seconds >= 0),

    CONSTRAINT chk_weight_unit
        CHECK (weight_unit IN ('kg', 'lbs'))
);

CREATE INDEX IF NOT EXISTS idx_workout_exercises_schedule ON workout_exercises(schedule_id, exercise_order);
CREATE INDEX IF NOT EXISTS idx_workout_exercises_exercise ON workout_exercises(exercise_id);

-- ----------------------------------------------------------------------------
-- 5. MEMBER WORKOUT ASSIGNMENTS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS member_workout_assignments (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    gym_id INTEGER NOT NULL,
    member_id INTEGER NOT NULL,
    workout_id BIGINT NOT NULL,

    assigned_by INTEGER,

    start_date DATE NOT NULL,
    end_date DATE,

    status VARCHAR(20) NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'completed', 'paused', 'cancelled')),

    current_day_number INTEGER NOT NULL DEFAULT 1,

    assignment_notes TEXT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT fk_assignment_gym
        FOREIGN KEY (gym_id) REFERENCES gyms(id) ON DELETE CASCADE,

    CONSTRAINT fk_assignment_member
        FOREIGN KEY (member_id) REFERENCES users(id) ON DELETE CASCADE,

    CONSTRAINT fk_assignment_workout
        FOREIGN KEY (workout_id) REFERENCES workout_master(id),

    CONSTRAINT fk_assignment_assigned_by
        FOREIGN KEY (assigned_by) REFERENCES users(id) ON DELETE SET NULL,

    CONSTRAINT chk_assignment_dates
        CHECK (end_date IS NULL OR end_date >= start_date),

    CONSTRAINT chk_assignment_current_day
        CHECK (current_day_number > 0)
);

CREATE INDEX IF NOT EXISTS idx_member_workout_assignment ON member_workout_assignments(gym_id, member_id, status);
CREATE INDEX IF NOT EXISTS idx_assignment_workout ON member_workout_assignments(workout_id);
CREATE INDEX IF NOT EXISTS idx_assignment_dates ON member_workout_assignments(start_date, end_date);

CREATE UNIQUE INDEX IF NOT EXISTS uq_member_active_workout_assignment
ON member_workout_assignments(gym_id, member_id)
WHERE status = 'active';

-- ----------------------------------------------------------------------------
-- 6. MEMBER WORKOUT CUSTOMIZATIONS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS member_workout_customizations (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    assignment_id BIGINT NOT NULL,
    workout_exercise_id BIGINT NOT NULL,

    replacement_exercise_id BIGINT,

    custom_sets INTEGER,
    custom_reps INTEGER,
    custom_weight NUMERIC(8,2),
    custom_weight_unit VARCHAR(10) DEFAULT 'kg',
    custom_rest_seconds INTEGER,

    is_skipped BOOLEAN NOT NULL DEFAULT FALSE,

    customization_reason TEXT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT fk_customization_assignment
        FOREIGN KEY (assignment_id) REFERENCES member_workout_assignments(id) ON DELETE CASCADE,

    CONSTRAINT fk_customization_original_exercise
        FOREIGN KEY (workout_exercise_id) REFERENCES workout_exercises(id) ON DELETE CASCADE,

    CONSTRAINT fk_customization_replacement_exercise
        FOREIGN KEY (replacement_exercise_id) REFERENCES exercise_master(id),

    CONSTRAINT uq_member_exercise_customization
        UNIQUE (assignment_id, workout_exercise_id),

    CONSTRAINT chk_custom_sets
        CHECK (custom_sets IS NULL OR custom_sets > 0),

    CONSTRAINT chk_custom_reps
        CHECK (custom_reps IS NULL OR custom_reps > 0),

    CONSTRAINT chk_custom_weight
        CHECK (custom_weight IS NULL OR custom_weight >= 0),

    CONSTRAINT chk_custom_rest
        CHECK (custom_rest_seconds IS NULL OR custom_rest_seconds >= 0),

    CONSTRAINT chk_custom_weight_unit
        CHECK (custom_weight_unit IN ('kg', 'lbs'))
);

CREATE INDEX IF NOT EXISTS idx_member_customization_assignment ON member_workout_customizations(assignment_id);

-- ----------------------------------------------------------------------------
-- 7. MEMBER WORKOUT PROGRESS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS member_workout_progress (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    session_id UUID NOT NULL,

    assignment_id BIGINT NOT NULL,
    schedule_id BIGINT NOT NULL,
    workout_exercise_id BIGINT NOT NULL,
    exercise_id BIGINT NOT NULL,

    member_id INTEGER NOT NULL,
    gym_id INTEGER NOT NULL,

    workout_date DATE NOT NULL,
    set_number INTEGER NOT NULL,

    target_reps INTEGER,
    actual_reps INTEGER,

    target_weight NUMERIC(8,2),
    actual_weight NUMERIC(8,2),

    weight_unit VARCHAR(10) DEFAULT 'kg',

    is_completed BOOLEAN NOT NULL DEFAULT FALSE,
    completed_at TIMESTAMPTZ,

    notes TEXT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT fk_progress_assignment
        FOREIGN KEY (assignment_id) REFERENCES member_workout_assignments(id) ON DELETE CASCADE,

    CONSTRAINT fk_progress_schedule
        FOREIGN KEY (schedule_id) REFERENCES workout_schedule(id),

    CONSTRAINT fk_progress_workout_exercise
        FOREIGN KEY (workout_exercise_id) REFERENCES workout_exercises(id),

    CONSTRAINT fk_progress_exercise
        FOREIGN KEY (exercise_id) REFERENCES exercise_master(id),

    CONSTRAINT fk_progress_member
        FOREIGN KEY (member_id) REFERENCES users(id) ON DELETE CASCADE,

    CONSTRAINT fk_progress_gym
        FOREIGN KEY (gym_id) REFERENCES gyms(id) ON DELETE CASCADE,

    CONSTRAINT uq_progress_session_set
        UNIQUE (session_id, workout_exercise_id, set_number),

    CONSTRAINT chk_progress_set_number
        CHECK (set_number > 0),

    CONSTRAINT chk_progress_target_reps
        CHECK (target_reps IS NULL OR target_reps >= 0),

    CONSTRAINT chk_progress_actual_reps
        CHECK (actual_reps IS NULL OR actual_reps >= 0),

    CONSTRAINT chk_progress_target_weight
        CHECK (target_weight IS NULL OR target_weight >= 0),

    CONSTRAINT chk_progress_actual_weight
        CHECK (actual_weight IS NULL OR actual_weight >= 0),

    CONSTRAINT chk_progress_weight_unit
        CHECK (weight_unit IN ('kg', 'lbs')),

    CONSTRAINT chk_progress_completion
        CHECK (NOT is_completed OR completed_at IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_member_workout_progress ON member_workout_progress(member_id, workout_date DESC);
CREATE INDEX IF NOT EXISTS idx_progress_assignment ON member_workout_progress(assignment_id, workout_date);
CREATE INDEX IF NOT EXISTS idx_progress_session ON member_workout_progress(session_id);
CREATE INDEX IF NOT EXISTS idx_progress_gym_date ON member_workout_progress(gym_id, workout_date);

-- ----------------------------------------------------------------------------
-- 8. EXERCISE REPLACEMENT REQUESTS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS exercise_replacement_requests (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    gym_id INTEGER NOT NULL,
    member_id INTEGER NOT NULL,

    assignment_id BIGINT NOT NULL,
    workout_exercise_id BIGINT NOT NULL,

    current_exercise_id BIGINT NOT NULL,
    requested_exercise_id BIGINT,

    requested_exercise_name VARCHAR(150),
    request_reason TEXT NOT NULL,

    status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),

    reviewed_by INTEGER,
    reviewed_at TIMESTAMPTZ,
    reviewer_remarks TEXT,

    approved_exercise_id BIGINT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT fk_replacement_request_gym
        FOREIGN KEY (gym_id) REFERENCES gyms(id) ON DELETE CASCADE,

    CONSTRAINT fk_replacement_request_member
        FOREIGN KEY (member_id) REFERENCES users(id) ON DELETE CASCADE,

    CONSTRAINT fk_replacement_request_assignment
        FOREIGN KEY (assignment_id) REFERENCES member_workout_assignments(id) ON DELETE CASCADE,

    CONSTRAINT fk_replacement_request_workout_exercise
        FOREIGN KEY (workout_exercise_id) REFERENCES workout_exercises(id) ON DELETE CASCADE,

    CONSTRAINT fk_replacement_current_exercise
        FOREIGN KEY (current_exercise_id) REFERENCES exercise_master(id),

    CONSTRAINT fk_replacement_requested_exercise
        FOREIGN KEY (requested_exercise_id) REFERENCES exercise_master(id),

    CONSTRAINT fk_replacement_approved_exercise
        FOREIGN KEY (approved_exercise_id) REFERENCES exercise_master(id),

    CONSTRAINT fk_replacement_reviewer
        FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL,

    CONSTRAINT chk_replacement_request_target
        CHECK (
            requested_exercise_id IS NOT NULL
            OR requested_exercise_name IS NOT NULL
        )
);

CREATE INDEX IF NOT EXISTS idx_replacement_member ON exercise_replacement_requests(member_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_replacement_gym_status ON exercise_replacement_requests(gym_id, status);
CREATE INDEX IF NOT EXISTS idx_replacement_assignment ON exercise_replacement_requests(assignment_id);

-- ----------------------------------------------------------------------------
-- AUTO TRIGGER ATTACHMENTS
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'exercise_master',
        'workout_master',
        'workout_schedule',
        'workout_exercises',
        'member_workout_assignments',
        'member_workout_customizations',
        'member_workout_progress',
        'exercise_replacement_requests'
    ]
    LOOP
        EXECUTE format(
            'DROP TRIGGER IF EXISTS trg_%I_updated_at ON %I;
             CREATE TRIGGER trg_%I_updated_at
             BEFORE UPDATE ON %I
             FOR EACH ROW
             EXECUTE FUNCTION fn_set_updated_at();',
            tbl, tbl, tbl, tbl
        );
    END LOOP;
END;
$$;


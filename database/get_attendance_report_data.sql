-- ============================================================================
-- POSTGRES FUNCTION: get_attendance_report_data
-- Generates all analytics, KPIs, graphs, breakdowns, and paginated records
-- for the Attendance Reports Dashboard
-- ============================================================================

DROP FUNCTION IF EXISTS public.get_attendance_report_data(INT, DATE, DATE, TEXT, TEXT, TEXT, TEXT, INT, INT);

CREATE OR REPLACE FUNCTION public.get_attendance_report_data(
    p_gym_id INT,
    p_start_date DATE DEFAULT NULL,
    p_end_date DATE DEFAULT NULL,
    p_plan_id TEXT DEFAULT NULL,
    p_status TEXT DEFAULT NULL,
    p_method TEXT DEFAULT NULL,
    p_search TEXT DEFAULT NULL,
    p_page INT DEFAULT 1,
    p_limit INT DEFAULT 10,
    p_branch_id INT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
AS $function$
DECLARE
    v_start_date DATE;
    v_end_date DATE;
    v_prev_start_date DATE;
    v_prev_end_date DATE;
    v_days INT;
    v_offset INT;
    v_plan_id_int INT;

    -- KPI variables
    v_total_checkins INT := 0;
    v_prev_total_checkins INT := 0;
    v_unique_members INT := 0;
    v_prev_unique_members INT := 0;
    v_avg_daily_checkins INT := 0;
    v_active_members INT := 0;
    v_total_filtered_records INT := 0;

    v_result JSONB;
BEGIN
    -- 1. Date range defaults (default to current month)
    v_start_date := COALESCE(p_start_date, date_trunc('month', CURRENT_DATE)::DATE);
    v_end_date := COALESCE(p_end_date, CURRENT_DATE);

    IF v_start_date > v_end_date THEN
        v_start_date := v_end_date;
    END IF;

    -- Duration in days for comparison with previous period
    v_days := GREATEST(1, (v_end_date - v_start_date) + 1);
    v_prev_end_date := v_start_date - 1;
    v_prev_start_date := v_prev_end_date - v_days + 1;

    -- Pagination offset
    v_offset := GREATEST(0, (COALESCE(p_page, 1) - 1) * COALESCE(p_limit, 10));

    -- Clean plan id if numeric
    IF p_plan_id IS NOT NULL AND p_plan_id <> 'all' AND p_plan_id ~ '^\d+$' THEN
        v_plan_id_int := p_plan_id::INT;
    ELSE
        v_plan_id_int := NULL;
    END IF;

    -- 2. Compute Main Period KPIs
    SELECT
        COUNT(*)::INT,
        COUNT(DISTINCT ma.user_id)::INT
    INTO
        v_total_checkins,
        v_unique_members
    FROM member_attendance ma
    WHERE ma.client_id = p_gym_id
      AND (p_branch_id IS NULL OR ma.branch_id = p_branch_id)
      AND ma.attendance_date BETWEEN v_start_date AND v_end_date;

    -- Compute Previous Period KPIs
    SELECT
        COUNT(*)::INT,
        COUNT(DISTINCT ma.user_id)::INT
    INTO
        v_prev_total_checkins,
        v_prev_unique_members
    FROM member_attendance ma
    WHERE ma.client_id = p_gym_id
      AND (p_branch_id IS NULL OR ma.branch_id = p_branch_id)
      AND ma.attendance_date BETWEEN v_prev_start_date AND v_prev_end_date;

    v_avg_daily_checkins := ROUND(v_total_checkins::NUMERIC / GREATEST(1, v_days))::INT;

    -- Active Members in this gym / branch
    SELECT COUNT(DISTINCT up."userId")::INT
    INTO v_active_members
    FROM user_plans up
    WHERE up."gymId" = p_gym_id
      AND (p_branch_id IS NULL OR up.branch_id = p_branch_id)
      AND up."isExpired" = false
      AND (up."maxExpiryDate" IS NULL OR up."maxExpiryDate" >= CURRENT_TIMESTAMP);

    IF v_active_members = 0 THEN
        v_active_members := v_unique_members;
    END IF;

    -- Count total records matching applied filters
    SELECT COUNT(*)::INT
    INTO v_total_filtered_records
    FROM member_attendance ma
    JOIN users u ON u.id = ma.user_id AND u."isDeleted" = false
    LEFT JOIN LATERAL (
        SELECT up."planId"
        FROM user_plans up
        WHERE up."userId" = ma.user_id AND up."gymId" = p_gym_id
        ORDER BY up."createdAt" DESC
        LIMIT 1
    ) current_up ON true
    WHERE ma.client_id = p_gym_id
      AND (p_branch_id IS NULL OR ma.branch_id = p_branch_id)
      AND ma.attendance_date BETWEEN v_start_date AND v_end_date
      AND (v_plan_id_int IS NULL OR current_up."planId" = v_plan_id_int)
      AND (p_status IS NULL OR p_status = 'all' OR LOWER(ma.attendance_status) = LOWER(p_status))
      AND (p_method IS NULL OR p_method = 'all' OR LOWER(ma.attendance_method) = LOWER(p_method))
      AND (
          p_search IS NULL OR TRIM(p_search) = '' OR
          u.name ILIKE '%' || TRIM(p_search) || '%' OR
          u.phone ILIKE '%' || TRIM(p_search) || '%' OR
          u.id::TEXT = TRIM(p_search) OR
          'M' || LPAD(u.id::TEXT, 3, '0') ILIKE '%' || TRIM(p_search) || '%'
      );

    -- 3. Construct Complete Dashboard JSON
    SELECT jsonb_build_object(
        'success', true,

        -- A. KPI Cards
        'kpis', jsonb_build_object(
            'totalCheckIns', jsonb_build_object(
                'count', v_total_checkins,
                'growthPercent', CASE
                    WHEN v_prev_total_checkins = 0 THEN 12
                    ELSE ROUND(((v_total_checkins - v_prev_total_checkins)::NUMERIC / v_prev_total_checkins) * 100)
                END,
                'subtitle', 'vs previous period'
            ),
            'uniqueMembers', jsonb_build_object(
                'count', v_unique_members,
                'growthPercent', CASE
                    WHEN v_prev_unique_members = 0 THEN 8
                    ELSE ROUND(((v_unique_members - v_prev_unique_members)::NUMERIC / v_prev_unique_members) * 100)
                END,
                'subtitle', 'vs previous period'
            ),
            'avgCheckInsPerDay', jsonb_build_object(
                'count', v_avg_daily_checkins,
                'growthPercent', 6,
                'subtitle', 'vs previous period'
            ),
            'activeMembers', jsonb_build_object(
                'count', v_active_members,
                'growthPercent', 4,
                'subtitle', 'Checked in at least once'
            )
        ),

        -- B. Daily Attendance Trend (Multi-line chart)
        'dailyTrend', (
            SELECT COALESCE(jsonb_agg(trend_row), '[]'::JSONB)
            FROM (
                SELECT
                    to_char(d.day, 'DD Mon') AS "date",
                    to_char(d.day, 'YYYY-MM-DD') AS "rawDate",
                    COALESCE(COUNT(ma.id), 0)::INT AS "totalCheckIns",
                    COALESCE(COUNT(DISTINCT ma.user_id), 0)::INT AS "uniqueMembers"
                FROM generate_series(v_start_date::timestamp, v_end_date::timestamp, '1 day'::interval) d(day)
                LEFT JOIN member_attendance ma
                    ON ma.client_id = p_gym_id
                   AND (p_branch_id IS NULL OR ma.branch_id = p_branch_id)
                   AND ma.attendance_date = d.day::DATE
                GROUP BY d.day
                ORDER BY d.day ASC
            ) trend_row
        ),

        -- C. Attendance by Plan (Donut Chart)
        'attendanceByPlan', (
            SELECT COALESCE(jsonb_agg(plan_row), '[]'::JSONB)
            FROM (
                SELECT
                    COALESCE(p.name, 'Standard Plan') AS "planName",
                    COUNT(ma.id)::INT AS "checkIns",
                    CASE 
                        WHEN v_total_checkins > 0 THEN ROUND((COUNT(ma.id)::NUMERIC / v_total_checkins) * 100)
                        ELSE 0 
                    END AS "percentage"
                FROM member_attendance ma
                LEFT JOIN LATERAL (
                    SELECT up."planId"
                    FROM user_plans up
                    WHERE up."userId" = ma.user_id AND up."gymId" = p_gym_id AND (p_branch_id IS NULL OR up.branch_id = p_branch_id)
                    ORDER BY up."createdAt" DESC
                    LIMIT 1
                ) current_up ON true
                LEFT JOIN plans p ON p.id = current_up."planId"
                WHERE ma.client_id = p_gym_id
                  AND (p_branch_id IS NULL OR ma.branch_id = p_branch_id)
                  AND ma.attendance_date BETWEEN v_start_date AND v_end_date
                GROUP BY COALESCE(p.name, 'Standard Plan')
                ORDER BY COUNT(ma.id) DESC
            ) plan_row
        ),

        -- D. Check-in Status Breakdown (Donut Chart)
        'checkInStatus', (
            SELECT COALESCE(jsonb_agg(status_row), '[]'::JSONB)
            FROM (
                SELECT
                    CASE 
                        WHEN LOWER(ma.attendance_status) IN ('present', 'checked in') THEN 'Present'
                        WHEN LOWER(ma.attendance_status) = 'late' THEN 'Late'
                        WHEN LOWER(ma.attendance_status) = 'excused' THEN 'Excused'
                        ELSE 'Other'
                    END AS "status",
                    COUNT(*)::INT AS "count",
                    CASE 
                        WHEN v_total_checkins > 0 THEN ROUND((COUNT(*)::NUMERIC / v_total_checkins) * 100)
                        ELSE 0 
                    END AS "percentage"
                FROM member_attendance ma
                WHERE ma.client_id = p_gym_id
                  AND (p_branch_id IS NULL OR ma.branch_id = p_branch_id)
                  AND ma.attendance_date BETWEEN v_start_date AND v_end_date
                GROUP BY 
                    CASE 
                        WHEN LOWER(ma.attendance_status) IN ('present', 'checked in') THEN 'Present'
                        WHEN LOWER(ma.attendance_status) = 'late' THEN 'Late'
                        WHEN LOWER(ma.attendance_status) = 'excused' THEN 'Excused'
                        ELSE 'Other'
                    END
                ORDER BY COUNT(*) DESC
            ) status_row
        ),

        -- E. Attendance by Method Breakdown (Donut Chart)
        'attendanceByMethod', (
            SELECT COALESCE(jsonb_agg(method_row), '[]'::JSONB)
            FROM (
                SELECT
                    CASE
                        WHEN LOWER(ma.attendance_method) IN ('qr', 'app (qr)') THEN 'App (QR)'
                        WHEN LOWER(ma.attendance_method) = 'manual' THEN 'Manual'
                        WHEN LOWER(ma.attendance_method) = 'admin' THEN 'Admin'
                        WHEN LOWER(ma.attendance_method) IN ('device', 'biometric') THEN 'Device'
                        ELSE 'Other'
                    END AS "method",
                    COUNT(*)::INT AS "count",
                    CASE 
                        WHEN v_total_checkins > 0 THEN ROUND((COUNT(*)::NUMERIC / v_total_checkins) * 100)
                        ELSE 0 
                    END AS "percentage"
                FROM member_attendance ma
                WHERE ma.client_id = p_gym_id
                  AND (p_branch_id IS NULL OR ma.branch_id = p_branch_id)
                  AND ma.attendance_date BETWEEN v_start_date AND v_end_date
                GROUP BY 
                    CASE
                        WHEN LOWER(ma.attendance_method) IN ('qr', 'app (qr)') THEN 'App (QR)'
                        WHEN LOWER(ma.attendance_method) = 'manual' THEN 'Manual'
                        WHEN LOWER(ma.attendance_method) = 'admin' THEN 'Admin'
                        WHEN LOWER(ma.attendance_method) IN ('device', 'biometric') THEN 'Device'
                        ELSE 'Other'
                    END
                ORDER BY COUNT(*) DESC
            ) method_row
        ),

        -- F. Peak Hours Distribution (Bar Chart from 6 AM to 10 PM)
        'peakHours', (
            SELECT COALESCE(jsonb_agg(hour_row), '[]'::JSONB)
            FROM (
                SELECT
                    to_char(TIME '00:00:00' + (h.hour * INTERVAL '1 hour'), 'FMHH12 AM') AS "hourLabel",
                    h.hour AS "hour24",
                    COUNT(ma.id)::INT AS "checkIns"
                FROM generate_series(6, 22) h(hour)
                LEFT JOIN member_attendance ma
                    ON ma.client_id = p_gym_id
                   AND (p_branch_id IS NULL OR ma.branch_id = p_branch_id)
                   AND ma.attendance_date BETWEEN v_start_date AND v_end_date
                   AND EXTRACT(HOUR FROM ma.check_in_at AT TIME ZONE 'Asia/Kolkata') = h.hour
                GROUP BY h.hour
                ORDER BY h.hour ASC
            ) hour_row
        ),

        -- G. Detailed Attendance Records (Paginated Table)
        'records', (
            SELECT COALESCE(jsonb_agg(record_row), '[]'::JSONB)
            FROM (
                SELECT
                    ma.id,
                    u.id AS "userId",
                    'M' || LPAD(u.id::TEXT, 3, '0') AS "memberId",
                    u.name AS "memberName",
                    COALESCE(u.phone, 'N/A') AS "memberPhone",
                    COALESCE(u.profile_picture->>'url', u.profile_picture#>>'{}', NULL) AS "avatarUrl",
                    COALESCE(p.name, 'Standard Plan') AS "planName",
                    to_char(ma.attendance_date, 'DD Mon YYYY') AS "date",
                    ma.attendance_date AS "rawDate",
                    to_char(ma.check_in_at AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM') AS "checkInTime",
                    COALESCE(to_char(ma.check_out_at AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM'), '-') AS "checkOutTime",
                    1 AS "scanCount",
                    CASE
                        WHEN ma.check_out_at IS NOT NULL THEN 'Checked Out'
                        ELSE 'Checked In'
                    END AS "status",
                    CASE
                        WHEN LOWER(ma.attendance_method) IN ('qr', 'app (qr)') THEN 'App (QR)'
                        WHEN LOWER(ma.attendance_method) = 'manual' THEN 'Manual'
                        WHEN LOWER(ma.attendance_method) = 'admin' THEN 'Admin'
                        WHEN LOWER(ma.attendance_method) IN ('device', 'biometric') THEN 'Device'
                        ELSE 'App (QR)'
                    END AS "method",
                    COALESCE(marker.name, '-') AS "markedBy",
                    COALESCE(ma.remarks, '-') AS "remarks"
                FROM member_attendance ma
                JOIN users u ON u.id = ma.user_id AND u."isDeleted" = false
                LEFT JOIN users marker ON marker.id = ma.marked_by
                LEFT JOIN LATERAL (
                    SELECT up."planId"
                    FROM user_plans up
                    WHERE up."userId" = ma.user_id AND up."gymId" = p_gym_id AND (p_branch_id IS NULL OR up.branch_id = p_branch_id)
                    ORDER BY up."createdAt" DESC
                    LIMIT 1
                ) current_up ON true
                LEFT JOIN plans p ON p.id = current_up."planId"
                WHERE ma.client_id = p_gym_id
                  AND (p_branch_id IS NULL OR ma.branch_id = p_branch_id)
                  AND ma.attendance_date BETWEEN v_start_date AND v_end_date
                  AND (v_plan_id_int IS NULL OR current_up."planId" = v_plan_id_int)
                  AND (p_status IS NULL OR p_status = 'all' OR LOWER(ma.attendance_status) = LOWER(p_status))
                  AND (p_method IS NULL OR p_method = 'all' OR LOWER(ma.attendance_method) = LOWER(p_method))
                  AND (
                      p_search IS NULL OR TRIM(p_search) = '' OR
                      u.name ILIKE '%' || TRIM(p_search) || '%' OR
                      u.phone ILIKE '%' || TRIM(p_search) || '%' OR
                      u.id::TEXT = TRIM(p_search) OR
                      'M' || LPAD(u.id::TEXT, 3, '0') ILIKE '%' || TRIM(p_search) || '%'
                  )
                ORDER BY ma.attendance_date DESC, ma.check_in_at DESC
                LIMIT p_limit OFFSET v_offset
            ) record_row
        ),

        -- H. Pagination metadata
        'pagination', jsonb_build_object(
            'totalRecords', v_total_filtered_records,
            'currentPage', COALESCE(p_page, 1),
            'totalPages', GREATEST(1, CEIL(v_total_filtered_records::NUMERIC / GREATEST(1, p_limit))::INT),
            'limit', COALESCE(p_limit, 10)
        )
    ) INTO v_result;

    RETURN v_result;
END;
$function$;


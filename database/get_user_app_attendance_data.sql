-- ============================================================================
-- POSTGRES FUNCTION: get_user_app_attendance_data
-- Returns member-wise attendance stats, calendar markers, and recent logs
-- without branch display
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_user_app_attendance_data(
    p_user_id INT,
    p_year INT DEFAULT EXTRACT(YEAR FROM CURRENT_DATE)::INT,
    p_month INT DEFAULT EXTRACT(MONTH FROM CURRENT_DATE)::INT
)
RETURNS JSONB
LANGUAGE plpgsql
AS $function$
DECLARE
    v_start_date DATE;
    v_end_date DATE;
    v_gym_id INT;
    v_streak INT := 0;
    v_result JSONB;
BEGIN
    v_start_date := make_date(p_year, p_month, 1);
    v_end_date := (v_start_date + INTERVAL '1 month - 1 day')::DATE;

    -- 1. Identify active gym for this user
    SELECT up."gymId" INTO v_gym_id
    FROM user_plans up
    WHERE up."userId" = p_user_id
    ORDER BY up."createdAt" DESC
    LIMIT 1;

    -- 2. Calculate consecutive day streak from member_attendance
    WITH dates AS (
        SELECT DISTINCT attendance_date
        FROM member_attendance
        WHERE user_id = p_user_id
          AND attendance_date <= CURRENT_DATE
        ORDER BY attendance_date DESC
    ),
    numbered AS (
        SELECT
            attendance_date,
            (attendance_date - (ROW_NUMBER() OVER (ORDER BY attendance_date DESC))::INT) AS grp
        FROM dates
    )
    SELECT COUNT(*)::INT INTO v_streak
    FROM numbered
    WHERE grp = (SELECT grp FROM numbered WHERE attendance_date >= CURRENT_DATE - 1 LIMIT 1);

    v_streak := COALESCE(v_streak, 0);

    -- 3. Build response JSON
    SELECT jsonb_build_object(
        'gym', (
            SELECT jsonb_build_object(
                'id', g.id,
                'name', g.name,
                'status', CASE WHEN up."isExpired" = false THEN 'Active' ELSE 'Inactive' END
            )
            FROM gyms g
            LEFT JOIN user_plans up ON up."gymId" = g.id AND up."userId" = p_user_id
            WHERE g.id = v_gym_id
            LIMIT 1
        ),
        'stats', jsonb_build_object(
            'thisMonthVisits', (
                SELECT COUNT(*)::INT
                FROM member_attendance
                WHERE user_id = p_user_id 
                  AND attendance_date BETWEEN v_start_date AND v_end_date
            ),
            'totalVisits', (
                SELECT COUNT(*)::INT
                FROM member_attendance
                WHERE user_id = p_user_id
            ),
            'currentStreak', v_streak
        ),
        'calendar', jsonb_build_object(
            'year', p_year,
            'month', p_month,
            'presentDays', (
                SELECT COALESCE(jsonb_agg(EXTRACT(DAY FROM attendance_date)::INT ORDER BY attendance_date ASC), '[]'::jsonb)
                FROM member_attendance
                WHERE user_id = p_user_id
                  AND attendance_date BETWEEN v_start_date AND v_end_date
            ),
            'missedDays', '[]'::jsonb,
            'today', CASE
                WHEN p_year = EXTRACT(YEAR FROM CURRENT_DATE)::INT AND p_month = EXTRACT(MONTH FROM CURRENT_DATE)::INT
                THEN EXTRACT(DAY FROM CURRENT_DATE)::INT
                ELSE NULL
            END
        ),
        'recentCheckIns', (
            SELECT COALESCE(jsonb_agg(r), '[]'::jsonb)
            FROM (
                SELECT
                    ma.id,
                    EXTRACT(DAY FROM ma.attendance_date)::INT AS "date",
                    to_char(ma.attendance_date, 'Mon') AS "month",
                    to_char(ma.attendance_date, 'DD Mon YYYY') AS "dateFormatted",
                    to_char(ma.check_in_at AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM') AS "time",
                    (ma.attendance_date = CURRENT_DATE) AS "isToday",
                    'Checked in' AS "status"
                FROM member_attendance ma
                WHERE ma.user_id = p_user_id
                ORDER BY ma.attendance_date DESC, ma.check_in_at DESC
                LIMIT 5
            ) r
        )
    ) INTO v_result;

    RETURN v_result;
END;
$function$;

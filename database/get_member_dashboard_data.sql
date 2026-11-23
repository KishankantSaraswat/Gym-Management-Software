-- ============================================================================
-- POSTGRES FUNCTION: get_member_dashboard_data
-- Fixed to calculate streak & logs directly from member_attendance
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_member_dashboard_data(p_user_id integer)
RETURNS jsonb
LANGUAGE plpgsql
AS $function$
DECLARE
    v_streak INT := 0;
    v_week_streak INT := 0;
    v_result JSONB;
BEGIN
    -- Consecutive days streak from member_attendance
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

    -- Current week check-in count
    SELECT COUNT(DISTINCT attendance_date)::INT INTO v_week_streak
    FROM member_attendance
    WHERE user_id = p_user_id
      AND attendance_date >= date_trunc('week', CURRENT_DATE)::DATE;

    v_week_streak := COALESCE(v_week_streak, 0);

    SELECT jsonb_build_object(
        'success', true,

        -- 1. USER INFORMATION
        'user', (
            SELECT jsonb_build_object(
                'id', u.id,
                'name', u.name,
                'email', u.email,
                'phone', u.phone,
                'profilePicture', u.profile_picture,
                'unreadNotificationsCount', 3
            )
            FROM users u
            WHERE u.id = p_user_id AND u."isDeleted" = false
        ),

        -- 2. COMPANY / GYM & BRANCH INFORMATION
        'company', (
            SELECT jsonb_build_object(
                'gymId', g.id,
                'companyName', COALESCE(cm.name, gm.gym_name, g.name),
                'branchName', COALESCE(bm.branch_name, g.name),
                'logoUrl', COALESCE(gm.logo_url, (SELECT gm_media."logoUrl" FROM gym_media gm_media WHERE gm_media."gymId" = g.id LIMIT 1)),
                'address', COALESCE(bm.address, g.address),
                'city', bm.city,
                'status', g.status
            )
            FROM user_plans up
            JOIN gyms g ON g.id = up."gymId"
            LEFT JOIN client_master cm ON cm.id = g."clientId"
            LEFT JOIN gym_master gm ON gm.id = g."clientId"
            LEFT JOIN gym_branch_master bm ON bm.gym_id = g.id
            WHERE up."userId" = p_user_id 
              AND up."isExpired" = false
              AND (up."maxExpiryDate" IS NULL OR up."maxExpiryDate" >= CURRENT_TIMESTAMP)
            ORDER BY up."purchaseDate" DESC
            LIMIT 1
        ),

        -- 3. ACTIVE MEMBER PLAN & CARD VALIDATION DETAILS
        'membershipCard', (
            SELECT jsonb_build_object(
                'userPlanId', up.id,
                'planId', p.id,
                'planName', p.name,
                'planType', p."planType",
                'status', CASE 
                    WHEN up."isExpired" = false AND (up."maxExpiryDate" IS NULL OR up."maxExpiryDate" >= CURRENT_TIMESTAMP) THEN 'Active'
                    ELSE 'Expired'
                END,
                'purchaseDate', to_char(up."purchaseDate", 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                'validUntilDate', to_char(up."maxExpiryDate", 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                'validUntilFormatted', to_char(up."maxExpiryDate", 'DD Mon YYYY'),
                'daysLeft', GREATEST(0, DATE_PART('day', up."maxExpiryDate" - CURRENT_TIMESTAMP)::INT),
                'totalDays', up."totalDays",
                'usedDays', up."usedDays",
                'isTrainerIncluded', p."isTrainerIncluded"
            )
            FROM user_plans up
            JOIN plans p ON p.id = up."planId"
            WHERE up."userId" = p_user_id
              AND up."isExpired" = false
              AND (up."maxExpiryDate" IS NULL OR up."maxExpiryDate" >= CURRENT_TIMESTAMP)
            ORDER BY up."purchaseDate" DESC
            LIMIT 1
        ),

        -- 4. WEEKLY STREAK & LOGS
        'streakProgress', jsonb_build_object(
            'currentStreak', v_streak,
            'currentWeekStreak', v_week_streak,
            'thisWeekStreak', v_week_streak,
            'completionRatePercent', ROUND((v_week_streak::NUMERIC / 6.0) * 100)
        )
    ) INTO v_result;

    RETURN v_result;
END;
$function$;


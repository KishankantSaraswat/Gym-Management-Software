import cron from 'node-cron';
import { sequelize } from '../../database/db.js';
import { sendNotification } from '../../services/notification.service.js';
import { getCalendarDayDetails, getLocalCalendarDate } from '../../utils/dateUtils.js';

/**
 * 1. Membership Expiry Reminders (7, 3, 1 days before) & Membership Expired (On expiry date)
 */
export const runMembershipExpiryJob = async () => {
  try {
    const todayStr = getLocalCalendarDate(new Date(), 'Asia/Kolkata');
    const today = new Date(todayStr);

    // Fetch active user plans
    const [userPlans] = await sequelize.query(`
      SELECT 
        up.id, up."userId", up."gymId", up."planId", up."maxExpiryDate", up."isExpired",
        p.name as "planName",
        u.name as "userName", u.email, u.phone,
        cm.id as "companyId", cm.name as "companyName"
      FROM user_plans up
      JOIN plans p ON p.id = up."planId"
      JOIN users u ON u.id = up."userId"
      LEFT JOIN client_company_master cm ON cm.id = up."gymId"
      WHERE up."isExpired" = false AND up."maxExpiryDate" IS NOT NULL;
    `);

    for (const plan of userPlans) {
      const expiryDateStr = String(plan.maxExpiryDate).slice(0, 10);
      const expiryDate = new Date(expiryDateStr);
      const diffTime = expiryDate.getTime() - today.getTime();
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

      // 7, 3, 1 Days Before Expiry
      if ([7, 3, 1].includes(diffDays)) {
        const idempotencyKey = `MEM_EXPIRY_${plan.id}_${diffDays}D_${todayStr}`;
        await sendNotification({
          companyId: plan.companyId || 2,
          memberId: plan.userId,
          notificationType: 'MEMBERSHIP_EXPIRY_REMINDER',
          actionType: 'MEMBERSHIP',
          actionReferenceId: plan.id,
          idempotencyKey,
          variables: {
            plan_name: plan.planName,
            days_left: diffDays,
            expiry_date: expiryDateStr
          }
        });
      }

      // Expired Today (diffDays === 0)
      if (diffDays === 0) {
        const idempotencyKey = `MEM_EXPIRED_${plan.id}_${todayStr}`;
        await sendNotification({
          companyId: plan.companyId || 2,
          memberId: plan.userId,
          notificationType: 'MEMBERSHIP_EXPIRED',
          actionType: 'MEMBERSHIP',
          actionReferenceId: plan.id,
          idempotencyKey,
          variables: {
            plan_name: plan.planName,
            expiry_date: expiryDateStr
          }
        });
      }
    }
  } catch (err) {
    console.error('Error running membership expiry job:', err.message);
  }
};

/**
 * 2. Payment Reminders & Payment Overdue Notifications
 */
export const runPaymentReminderJob = async () => {
  try {
    const todayStr = getLocalCalendarDate(new Date(), 'Asia/Kolkata');

    // Pending wallet transactions or offline/cash dues
    const [pendingTxns] = await sequelize.query(`
      SELECT 
        wt.id, wt."userId", wt.amount, wt.status, wt."createdAt",
        wt.metadata,
        u.name as "userName"
      FROM wallet_transactions wt
      JOIN users u ON u.id = wt."userId"
      WHERE wt.status = 'Pending' AND wt.amount > 0;
    `);

    for (const txn of pendingTxns) {
      const createdDateStr = String(txn.createdAt).slice(0, 10);
      const daysPending = Math.floor((new Date(todayStr) - new Date(createdDateStr)) / (1000 * 60 * 60 * 24));

      if (daysPending <= 1) {
        // Payment Reminder
        const idempotencyKey = `PAY_REMIND_${txn.id}_${todayStr}`;
        await sendNotification({
          companyId: txn.metadata?.gymId || 2,
          memberId: txn.userId,
          notificationType: 'PAYMENT_REMINDER',
          actionType: 'PAYMENT',
          actionReferenceId: txn.id,
          idempotencyKey,
          variables: {
            amount: txn.amount,
            due_date: todayStr
          }
        });
      } else if (daysPending >= 2) {
        // Payment Overdue
        const idempotencyKey = `PAY_OVERDUE_${txn.id}_${todayStr}`;
        await sendNotification({
          companyId: txn.metadata?.gymId || 2,
          memberId: txn.userId,
          notificationType: 'PAYMENT_OVERDUE',
          actionType: 'PAYMENT',
          actionReferenceId: txn.id,
          idempotencyKey,
          variables: {
            amount: txn.amount,
            due_date: createdDateStr
          }
        });
      }
    }
  } catch (err) {
    console.error('Error running payment reminder job:', err.message);
  }
};

/**
 * 3. Daily Workout Reminders (Based on active plan and day of week)
 */
export const runWorkoutReminderJob = async () => {
  try {
    const todayStr = getLocalCalendarDate(new Date(), 'Asia/Kolkata');
    const dayDetails = getCalendarDayDetails(new Date(), 'Asia/Kolkata');

    const [activeAssignments] = await sequelize.query(`
      SELECT 
        mwa.id, mwa.member_id, mwa.gym_id,
        wm.workout_name,
        ws.day_name, ws.day_type
      FROM member_workout_assignments mwa
      JOIN workout_master wm ON wm.id = mwa.workout_id
      JOIN workout_schedule ws ON ws.workout_id = wm.id AND ws.day_number = ${dayDetails.dayNumber}
      WHERE mwa.status = 'active'
        AND mwa.start_date <= '${todayStr}'
        AND (mwa.end_date IS NULL OR mwa.end_date >= '${todayStr}');
    `);

    for (const a of activeAssignments) {
      if (a.day_type === 'workout') {
        const idempotencyKey = `WORKOUT_${a.id}_${dayDetails.dayNumber}_${todayStr}`;
        await sendNotification({
          companyId: a.gym_id || 2,
          memberId: a.member_id,
          notificationType: 'WORKOUT_REMINDER',
          actionType: 'WORKOUT',
          actionReferenceId: a.id,
          idempotencyKey,
          variables: {
            workout_day: a.day_name || dayDetails.dayLong
          }
        });
      }
    }
  } catch (err) {
    console.error('Error running workout reminder job:', err.message);
  }
};

/**
 * 4. Attendance Reminders (Members with no check-in for 3+ days)
 */
export const runAttendanceReminderJob = async () => {
  try {
    const todayStr = getLocalCalendarDate(new Date(), 'Asia/Kolkata');

    const [absentMembers] = await sequelize.query(`
      SELECT 
        gu.user_id, gu.gym_id,
        MAX(ma.attendance_date) as last_attendance
      FROM gym_user gu
      LEFT JOIN member_attendance ma ON ma.user_id = gu.user_id AND ma.client_id = gu.gym_id
      WHERE gu.status = 'active' AND gu.user_type = 'MEMBER'
      GROUP BY gu.user_id, gu.gym_id
      HAVING MAX(ma.attendance_date) IS NULL OR MAX(ma.attendance_date) <= (CURRENT_DATE - INTERVAL '3 days');
    `);

    for (const m of absentMembers) {
      const idempotencyKey = `ATTEND_ABSENT_${m.user_id}_${todayStr}`;
      await sendNotification({
        companyId: m.gym_id || 2,
        memberId: m.user_id,
        notificationType: 'ATTENDANCE_REMINDER',
        actionType: 'ATTENDANCE',
        actionReferenceId: m.user_id,
        idempotencyKey,
        variables: {
          missed_days: 3
        }
      });
    }
  } catch (err) {
    console.error('Error running attendance reminder job:', err.message);
  }
};

/**
 * Start Automated Reminder Scheduler
 */
export const initReminderScheduler = () => {
  // Run daily at 09:00 AM (Asia/Kolkata)
  cron.schedule('0 9 * * *', async () => {
    console.log('⏰ [Scheduler] Running morning reminder jobs...');
    await runMembershipExpiryJob();
    await runPaymentReminderJob();
    await runWorkoutReminderJob();
    await runAttendanceReminderJob();
  }, { timezone: 'Asia/Kolkata' });

  console.log('⏰ [Scheduler] Notification & Reminder cron scheduler initialized (Daily @ 09:00 AM Asia/Kolkata)');
};


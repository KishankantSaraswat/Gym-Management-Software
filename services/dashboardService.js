import geolib from 'geolib';
import { QueryTypes } from 'sequelize';
import { sequelize } from '../database/db.js';
import ErrorHandler from '../middlewares/errorMiddlewares.js';
import * as dashboardRepo from '../repositories/dashboardRepository.js';

const getWeekNumber = (date) => {
  const firstDayOfYear = new Date(date.getFullYear(), 0, 1);
  const pastDaysOfYear = (date - firstDayOfYear) / 86400000;
  return Math.ceil((pastDaysOfYear + firstDayOfYear.getDay() + 1) / 7);
};

function formatData(groupedData) {
  const dates = Object.keys(groupedData).sort();
  const totals = dates.map(date => groupedData[date].total);

  const allPlanIds = new Set();
  dates.forEach(date => {
    Object.keys(groupedData[date].plans).forEach(planId => {
      allPlanIds.add(planId);
    });
  });

  const planSeries = {};
  Array.from(allPlanIds).forEach(planId => {
    planSeries[planId] = dates.map(date =>
      groupedData[date].plans[planId] || 0
    );
  });

  return {
    dates,
    totals,
    planSeries
  };
}

async function processRevenueAnalytics(records, gymId) {
  const groupByTimePeriod = (records, period) => {
    const grouped = {};
    const planInfo = {};

    records.forEach(record => {
      const date = new Date(record.date || record.createdAt);
      let key;

      if (period === 'daily') {
        key = date.toISOString().split('T')[0];
      } else if (period === 'weekly') {
        const week = getWeekNumber(date);
        key = `${date.getFullYear()}-W${week}`;
      } else if (period === 'monthly') {
        key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      } else if (period === 'yearly') {
        key = date.getFullYear();
      }

      if (!grouped[key]) {
        grouped[key] = {
          total: 0,
          plans: {}
        };
      }

      const grossRevenue = record.revenue + (record.commission || 0);
      grouped[key].total += grossRevenue;

      const planId = record.planId;
      if (!grouped[key].plans[planId]) {
        grouped[key].plans[planId] = 0;
      }
      grouped[key].plans[planId] += grossRevenue;

      if (record.planId && !planInfo[planId]) {
        planInfo[planId] = {
          name: record.plan?.name || 'Unnamed Plan',
          planType: record.plan?.planType
        };
      }
    });

    return { grouped, planInfo };
  };

  const allWalletTransactions = await dashboardRepo.getCompletedDebitTransactions();
  const walletTransactions = allWalletTransactions.filter(txn => 
    txn.metadata && txn.metadata.gymId === gymId
  );

  let cashTotal = 0;
  let upiTotal = 0;
  const monthlyBreakdown = {};

  walletTransactions.forEach(txn => {
    const isCash = txn.razorpayOrderId && txn.razorpayOrderId.startsWith('CASH_');
    const date = new Date(txn.transactionDate || txn.createdAt);
    const monthKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;

    if (!monthlyBreakdown[monthKey]) {
      monthlyBreakdown[monthKey] = { cash: 0, upi: 0, total: 0 };
    }

    if (isCash) {
      cashTotal += txn.amount;
      monthlyBreakdown[monthKey].cash += txn.amount;
    } else {
      upiTotal += txn.amount;
      monthlyBreakdown[monthKey].upi += txn.amount;
    }
    monthlyBreakdown[monthKey].total += txn.amount;
  });

  const planBreakdown = {};
  records.forEach(record => {
    const grossRevenue = record.revenue + (record.commission || 0);
    const planId = record.planId;
    if (!planBreakdown[planId]) {
      planBreakdown[planId] = {
        name: record.plan?.name || 'Unnamed Plan',
        totalRevenue: 0,
        count: 0
      };
    }
    planBreakdown[planId].totalRevenue += grossRevenue;
    planBreakdown[planId].count += 1;
  });

  const dailyData = groupByTimePeriod(records, 'daily');
  const weeklyData = groupByTimePeriod(records, 'weekly');
  const monthlyData = groupByTimePeriod(records, 'monthly');
  const yearlyData = groupByTimePeriod(records, 'yearly');

  return {
    daily: formatData(dailyData.grouped),
    weekly: formatData(weeklyData.grouped),
    monthly: formatData(monthlyData.grouped),
    yearly: formatData(yearlyData.grouped),
    planInfo: dailyData.planInfo,
    planBreakdown,
    paymentMethodBreakdown: {
      cash: cashTotal,
      upi: upiTotal,
      total: cashTotal + upiTotal,
      byMonth: monthlyBreakdown
    }
  };
}

function calculatePlanDistribution(activeUserPlans) {
  const distribution = {
    totalActiveUsers: 0,
    byPlan: {}
  };

  activeUserPlans.forEach(userPlan => {
    if (!userPlan.planId) return;

    const planId = userPlan.planId.toString();

    if (!distribution.byPlan[planId]) {
      distribution.byPlan[planId] = {
        count: 0,
        planName: userPlan.plan?.name || 'Unnamed Plan',
        planType: userPlan.plan?.planType
      };
    }

    distribution.byPlan[planId].count++;
    distribution.totalActiveUsers++;
  });

  return distribution;
}

function calculateMemberGrowth(userPlans) {
  const groupByTimePeriod = (records, period) => {
    const grouped = {};

    records.forEach(record => {
      const date = new Date(record.purchaseDate);
      let key;

      if (period === 'daily') {
        key = date.toISOString().split('T')[0];
      } else if (period === 'weekly') {
        key = `${date.getFullYear()}-W${getWeekNumber(date)}`;
      } else if (period === 'monthly') {
        key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      } else if (period === 'yearly') {
        key = date.getFullYear();
      }

      if (!grouped[key]) grouped[key] = 0;
      grouped[key]++;
    });

    return grouped;
  };

  const formatGrowthData = (groupedData) => {
    const sortedDates = Object.keys(groupedData).sort();
    const counts = sortedDates.map(date => groupedData[date]);

    const cumulative = counts.reduce((acc, curr, i) => {
      acc.push(i === 0 ? curr : acc[i - 1] + curr);
      return acc;
    }, []);

    return {
      dates: sortedDates,
      counts,
      cumulative
    };
  };

  return {
    daily: formatGrowthData(groupByTimePeriod(userPlans, 'daily')),
    weekly: formatGrowthData(groupByTimePeriod(userPlans, 'weekly')),
    monthly: formatGrowthData(groupByTimePeriod(userPlans, 'monthly')),
    yearly: formatGrowthData(groupByTimePeriod(userPlans, 'yearly'))
  };
}

export const getGymDashboardStats = async (gymId, branchId = null) => {
  const gym = await dashboardRepo.getGymById(gymId);
  if (!gym) throw new ErrorHandler("Gym not found", 404);

  const activeMembersCount = await dashboardRepo.getActiveMembersCount(gymId, branchId);
  const allUsers = await dashboardRepo.getAllUsersWithLocation();

  const nearbyUsers = allUsers.filter(user => {
    if (!user.latitude || !user.longitude || !gym.latitude || !gym.longitude) return false;
    return geolib.getDistance(
      { latitude: user.latitude, longitude: user.longitude },
      { latitude: gym.latitude, longitude: gym.longitude }
    ) <= 15000;
  });

  return {
    totalActiveMembers: activeMembersCount,
    totalNearbyUsers: nearbyUsers.length,
    potentialCustomers: nearbyUsers.slice(0, 50),
    gymLocation: { latitude: gym.latitude, longitude: gym.longitude, address: gym.address }
  };
};

export const getRevenueAnalytics = async (gymId, ownerId, branchId = null) => {
  const gym = await dashboardRepo.getGymById(gymId, ownerId);
  if (!gym) throw new ErrorHandler("Gym not found or unauthorized", 404);

  if (!branchId) {
    const cachedData = await dashboardRepo.getAnalyticsCache(gym.id, 'revenue');
    const cutoffDate = new Date(Date.now() - 30 * 1000);

    if (cachedData?.updatedAt >= cutoffDate) {
      return cachedData.data;
    }
  }

  const allRecords = await dashboardRepo.getAllPlanRevenues(gym.id, branchId);
  const result = await processRevenueAnalytics(allRecords, gym.id);

  if (!branchId) {
    await dashboardRepo.updateAnalyticsCache(gym.id, 'revenue', result);
  }
  return result;
};

export const getMemberAnalytics = async (gymId, ownerId, branchId = null) => {
  const currentDate = new Date();
  const gym = await dashboardRepo.getGymById(gymId, ownerId);
  if (!gym) throw new ErrorHandler("Gym not found or unauthorized", 404);

  const activeUserPlans = await dashboardRepo.getActiveUserPlans(gym.id, branchId);
  const planDistribution = calculatePlanDistribution(activeUserPlans);

  const sevenDaysFromNow = new Date();
  sevenDaysFromNow.setDate(sevenDaysFromNow.getDate() + 7);
  const expiringSoonCount = await dashboardRepo.getExpiringSoonCount(gym.id, currentDate, sevenDaysFromNow, branchId);

  let memberGrowth;
  if (branchId) {
    const branchUserPlans = await dashboardRepo.getNewUserPlans(gym.id, null, branchId);
    memberGrowth = calculateMemberGrowth(branchUserPlans);
  } else {
    const cachedData = await dashboardRepo.getAnalyticsCache(gym.id, 'members');
    const cutoffDate = new Date(currentDate.getTime() - 30 * 1000);

    if (cachedData?.updatedAt >= cutoffDate) {
      memberGrowth = cachedData.data.memberGrowth;
    } else {
      const minPurchaseDate = cachedData?.updatedAt || null;
      const newUserPlans = await dashboardRepo.getNewUserPlans(gym.id, minPurchaseDate);
      const allUserPlans = cachedData
        ? [...cachedData.data.allUserPlans, ...newUserPlans]
        : newUserPlans;

      memberGrowth = calculateMemberGrowth(allUserPlans);

      await dashboardRepo.updateAnalyticsCache(gym.id, 'members', {
        planDistribution,
        memberGrowth,
        allUserPlans
      });
    }
  }

  return {
    planDistribution,
    memberGrowth,
    expiringSoon: expiringSoonCount
  };
};

export const getActiveMemberDetails = async (gymId, type, branchId = null) => {
  const sevenDaysFromNow = new Date();
  sevenDaysFromNow.setDate(sevenDaysFromNow.getDate() + 7);

  const userPlans = await dashboardRepo.getUserPlansList(gymId, type, sevenDaysFromNow, branchId);

  return userPlans.map(plan => {
    if (!plan.user) return null;

    const remainingDays = Math.max(0, Math.ceil((new Date(plan.maxExpiryDate) - new Date()) / (1000 * 60 * 60 * 24)));

    return {
      id: plan.user.id,
      planId: plan.id,
      name: plan.user.name,
      email: plan.user.email,
      phone: plan.user.phone,
      photo: plan.user.photo,
      gender: plan.user.gender,

      planName: plan.plan?.name || 'Unknown Plan',
      planType: plan.plan?.planType,

      joinDate: plan.purchaseDate,
      expiryDate: plan.maxExpiryDate,
      remainingDays: type === 'expired' ? 0 : remainingDays,

      totalDays: plan.totalDays,
      usedDays: plan.usedDays,
      status: type === 'expired' ? 'Expired' : 'Active'
    };
  }).filter(member => member !== null);
};

export const getSingleMemberDetails = async (planId) => {
  const userPlan = await dashboardRepo.getUserPlanById(planId);
  if (!userPlan) {
    throw new ErrorHandler("Member plan not found", 404);
  }

  const attendances = await dashboardRepo.getMemberAttendances(userPlan.gymId, userPlan.userId);

  let totalDurationMinutes = 0;
  attendances.forEach(att => {
    if (att.checkInAt && att.checkOutAt) {
      const durationMs = new Date(att.checkOutAt) - new Date(att.checkInAt);
      if (durationMs > 0) {
        totalDurationMinutes += Math.floor(durationMs / (1000 * 60));
      }
    }
  });

  const durationHours = (totalDurationMinutes / 60).toFixed(1);
  const remainingDays = Math.max(0, Math.ceil((new Date(userPlan.maxExpiryDate) - new Date()) / (1000 * 60 * 60 * 24)));

  return {
    id: userPlan.user?.id,
    planId: userPlan.id,
    name: userPlan.user?.name,
    email: userPlan.user?.email,
    phone: userPlan.user?.phone,
    photo: userPlan.user?.photo,
    gender: userPlan.user?.gender,

    planName: userPlan.plan?.name || 'Unknown Plan',
    planType: userPlan.plan?.planType,
    planDuration: userPlan.planDuration,

    amountDeducted: userPlan.amountDeducted,
    purchaseDate: userPlan.purchaseDate,
    usedDays: userPlan.usedDays,
    expiryDate: userPlan.maxExpiryDate,
    isExpired: userPlan.isExpired,
    remainingDays,

    workoutDurationHours: durationHours,
    refundHistory: userPlan.metadata?.refundHistory || []
  };
};

const computeDeltaPct = (currentVal, previousVal) => {
  const cur = Number(currentVal || 0);
  const prev = Number(previousVal || 0);
  if (prev > 0) return Math.round(((cur - prev) / prev) * 100);
  if (cur > 0) return 100;
  return null;
};

const normalizeSparkline = (values = []) => {
  const nums = values.map((v) => Math.max(0, Number(v || 0)));
  const max = Math.max(...nums, 0);
  if (max === 0) return nums.map(() => 12);
  return nums.map((v) => Math.max(12, Math.round((v / max) * 100)));
};

export const getGymDashboardOverview = async (
  gymId,
  { branchId = null, timeframe = 'week', method = 'all' } = {}
) => {
  const numericGymId = Number(gymId);
  const numericBranchId =
    branchId && !Number.isNaN(Number(branchId)) ? Number(branchId) : null;

  const gym = await dashboardRepo.getGymById(numericGymId);
  if (!gym) throw new ErrorHandler('Gym not found', 404);

  const normalizedTimeframe = ['week', 'month', '3months'].includes(timeframe)
    ? timeframe
    : 'week';
  const normalizedMethod = ['all', 'qr', 'manual'].includes(method)
    ? method
    : 'all';

  const branchClause = numericBranchId ? ' AND branch_id = :branchId' : '';
  const branchClauseAlias = (alias) =>
    numericBranchId ? ` AND ${alias}.branch_id = :branchId` : '';

  const methodClause =
    normalizedMethod === 'qr'
      ? ` AND LOWER(COALESCE(attendance_method, '')) = 'qr'`
      : normalizedMethod === 'manual'
        ? ` AND LOWER(COALESCE(attendance_method, '')) != 'qr'`
        : '';

  const baseParams = numericBranchId
    ? { gymId: numericGymId, branchId: numericBranchId }
    : { gymId: numericGymId };

  // Build attendance window SQL based on timeframe
  let seriesSql = '';
  let windowCompareSql = '';
  let comparisonLabel = 'vs prev week';
  let elapsedDaysInPeriod = 7;

  if (normalizedTimeframe === 'month') {
    comparisonLabel = 'vs last month';
    seriesSql = `
      WITH ist_now AS (
        SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date AS today
      ),
      month_bounds AS (
        SELECT
          DATE_TRUNC('month', today)::date AS m_start,
          (DATE_TRUNC('month', today) + INTERVAL '1 month - 1 day')::date AS m_end,
          today
        FROM ist_now
      ),
      buckets AS (
        SELECT
          1 AS idx,
          'Week 1' AS day_label,
          TO_CHAR(m_start, 'DD') || '-' || TO_CHAR(LEAST(m_start + 6, m_end), 'DD Mon') AS date_label,
          m_start AS w_start,
          LEAST(m_start + 6, m_end) AS w_end,
          (today BETWEEN m_start AND LEAST(m_start + 6, m_end)) AS is_today
        FROM month_bounds
        UNION ALL
        SELECT
          2,
          'Week 2',
          TO_CHAR(m_start + 7, 'DD') || '-' || TO_CHAR(LEAST(m_start + 13, m_end), 'DD Mon'),
          m_start + 7,
          LEAST(m_start + 13, m_end),
          (today BETWEEN m_start + 7 AND LEAST(m_start + 13, m_end))
        FROM month_bounds
        UNION ALL
        SELECT
          3,
          'Week 3',
          TO_CHAR(m_start + 14, 'DD') || '-' || TO_CHAR(LEAST(m_start + 20, m_end), 'DD Mon'),
          m_start + 14,
          LEAST(m_start + 20, m_end),
          (today BETWEEN m_start + 14 AND LEAST(m_start + 20, m_end))
        FROM month_bounds
        UNION ALL
        SELECT
          4,
          'Week 4+',
          TO_CHAR(m_start + 21, 'DD') || '-' || TO_CHAR(m_end, 'DD Mon'),
          m_start + 21,
          m_end,
          (today >= m_start + 21)
        FROM month_bounds
      )
      SELECT
        b.day_label,
        b.date_label,
        TO_CHAR(b.w_start, 'YYYY-MM-DD') AS iso_date,
        b.is_today,
        COUNT(ma.id)::int AS checkins,
        COUNT(DISTINCT ma.user_id)::int AS unique_members
      FROM buckets b
      LEFT JOIN member_attendance ma
        ON ma.client_id = :gymId
        ${branchClauseAlias('ma')}
        ${methodClause.replace(/attendance_method/g, 'ma.attendance_method')}
        AND ma.attendance_date BETWEEN b.w_start AND b.w_end
      GROUP BY b.idx, b.day_label, b.date_label, b.w_start, b.is_today
      ORDER BY b.idx ASC
    `;
    windowCompareSql = `
      WITH ist_now AS (
        SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date AS today
      ),
      bounds AS (
        SELECT
          DATE_TRUNC('month', today)::date AS cur_start,
          today AS cur_end,
          (DATE_TRUNC('month', today) - INTERVAL '1 month')::date AS prev_start,
          (DATE_TRUNC('month', today) - INTERVAL '1 day')::date AS prev_end,
          EXTRACT(DAY FROM today)::int AS cur_days,
          EXTRACT(DAY FROM (DATE_TRUNC('month', today) - INTERVAL '1 day'))::int AS prev_days
        FROM ist_now
      )
      SELECT
        (SELECT COUNT(*)::int FROM member_attendance ma, bounds b WHERE ma.client_id = :gymId ${branchClauseAlias('ma')} ${methodClause.replace(/attendance_method/g, 'ma.attendance_method')} AND ma.attendance_date BETWEEN b.cur_start AND b.cur_end) AS cur_checkins,
        (SELECT COUNT(DISTINCT ma.user_id)::int FROM member_attendance ma, bounds b WHERE ma.client_id = :gymId ${branchClauseAlias('ma')} ${methodClause.replace(/attendance_method/g, 'ma.attendance_method')} AND ma.attendance_date BETWEEN b.cur_start AND b.cur_end) AS cur_unique,
        (SELECT COUNT(*)::int FROM member_attendance ma, bounds b WHERE ma.client_id = :gymId ${branchClauseAlias('ma')} ${methodClause.replace(/attendance_method/g, 'ma.attendance_method')} AND ma.attendance_date BETWEEN b.prev_start AND b.prev_end) AS prev_checkins,
        (SELECT COUNT(DISTINCT ma.user_id)::int FROM member_attendance ma, bounds b WHERE ma.client_id = :gymId ${branchClauseAlias('ma')} ${methodClause.replace(/attendance_method/g, 'ma.attendance_method')} AND ma.attendance_date BETWEEN b.prev_start AND b.prev_end) AS prev_unique,
        (SELECT cur_days FROM bounds) AS cur_days,
        (SELECT prev_days FROM bounds) AS prev_days
    `;
  } else if (normalizedTimeframe === '3months') {
    comparisonLabel = 'vs prev 3 mos';
    seriesSql = `
      WITH ist_now AS (
        SELECT DATE_TRUNC('month', CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date AS cur_month
      )
      SELECT
        TO_CHAR(m.m_start, 'Mon') AS day_label,
        TO_CHAR(m.m_start, 'Mon YYYY') AS date_label,
        TO_CHAR(m.m_start, 'YYYY-MM-DD') AS iso_date,
        (m.m_start = (SELECT cur_month FROM ist_now)) AS is_today,
        COUNT(ma.id)::int AS checkins,
        COUNT(DISTINCT ma.user_id)::int AS unique_members
      FROM generate_series(
        (SELECT cur_month - INTERVAL '2 months' FROM ist_now),
        (SELECT cur_month FROM ist_now),
        INTERVAL '1 month'
      ) AS m(m_start)
      LEFT JOIN member_attendance ma
        ON ma.client_id = :gymId
        ${branchClauseAlias('ma')}
        ${methodClause.replace(/attendance_method/g, 'ma.attendance_method')}
        AND DATE_TRUNC('month', ma.attendance_date) = m.m_start
      GROUP BY m.m_start
      ORDER BY m.m_start ASC
    `;
    windowCompareSql = `
      WITH ist_now AS (
        SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date AS today
      ),
      bounds AS (
        SELECT
          (DATE_TRUNC('month', today) - INTERVAL '2 months')::date AS cur_start,
          today AS cur_end,
          (DATE_TRUNC('month', today) - INTERVAL '5 months')::date AS prev_start,
          (DATE_TRUNC('month', today) - INTERVAL '2 months' - INTERVAL '1 day')::date AS prev_end
        FROM ist_now
      )
      SELECT
        (SELECT COUNT(*)::int FROM member_attendance ma, bounds b WHERE ma.client_id = :gymId ${branchClauseAlias('ma')} ${methodClause.replace(/attendance_method/g, 'ma.attendance_method')} AND ma.attendance_date BETWEEN b.cur_start AND b.cur_end) AS cur_checkins,
        (SELECT COUNT(DISTINCT ma.user_id)::int FROM member_attendance ma, bounds b WHERE ma.client_id = :gymId ${branchClauseAlias('ma')} ${methodClause.replace(/attendance_method/g, 'ma.attendance_method')} AND ma.attendance_date BETWEEN b.cur_start AND b.cur_end) AS cur_unique,
        (SELECT COUNT(*)::int FROM member_attendance ma, bounds b WHERE ma.client_id = :gymId ${branchClauseAlias('ma')} ${methodClause.replace(/attendance_method/g, 'ma.attendance_method')} AND ma.attendance_date BETWEEN b.prev_start AND b.prev_end) AS prev_checkins,
        (SELECT COUNT(DISTINCT ma.user_id)::int FROM member_attendance ma, bounds b WHERE ma.client_id = :gymId ${branchClauseAlias('ma')} ${methodClause.replace(/attendance_method/g, 'ma.attendance_method')} AND ma.attendance_date BETWEEN b.prev_start AND b.prev_end) AS prev_unique,
        (SELECT GREATEST(1, (cur_end - cur_start + 1))::int FROM bounds) AS cur_days,
        (SELECT GREATEST(1, (prev_end - prev_start + 1))::int FROM bounds) AS prev_days
    `;
  } else {
    comparisonLabel = 'vs prev 7 days';
    elapsedDaysInPeriod = 7;
    seriesSql = `
      WITH ist_now AS (
        SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date AS today
      )
      SELECT
        TO_CHAR(d.day_date, 'Dy') AS day_label,
        TO_CHAR(d.day_date, 'DD Mon') AS date_label,
        TO_CHAR(d.day_date, 'YYYY-MM-DD') AS iso_date,
        (d.day_date = (SELECT today FROM ist_now)) AS is_today,
        COUNT(ma.id)::int AS checkins,
        COUNT(DISTINCT ma.user_id)::int AS unique_members
      FROM generate_series(
        (SELECT today - 6 FROM ist_now),
        (SELECT today FROM ist_now),
        INTERVAL '1 day'
      ) AS d(day_date)
      LEFT JOIN member_attendance ma
        ON ma.client_id = :gymId
        ${branchClauseAlias('ma')}
        ${methodClause.replace(/attendance_method/g, 'ma.attendance_method')}
        AND ma.attendance_date = d.day_date::date
      GROUP BY d.day_date
      ORDER BY d.day_date ASC
    `;
    windowCompareSql = `
      WITH ist_now AS (
        SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date AS today
      )
      SELECT
        (SELECT COUNT(*)::int FROM member_attendance ma, ist_now WHERE ma.client_id = :gymId ${branchClauseAlias('ma')} ${methodClause.replace(/attendance_method/g, 'ma.attendance_method')} AND ma.attendance_date BETWEEN ist_now.today - 6 AND ist_now.today) AS cur_checkins,
        (SELECT COUNT(DISTINCT ma.user_id)::int FROM member_attendance ma, ist_now WHERE ma.client_id = :gymId ${branchClauseAlias('ma')} ${methodClause.replace(/attendance_method/g, 'ma.attendance_method')} AND ma.attendance_date BETWEEN ist_now.today - 6 AND ist_now.today) AS cur_unique,
        (SELECT COUNT(*)::int FROM member_attendance ma, ist_now WHERE ma.client_id = :gymId ${branchClauseAlias('ma')} ${methodClause.replace(/attendance_method/g, 'ma.attendance_method')} AND ma.attendance_date BETWEEN ist_now.today - 13 AND ist_now.today - 7) AS prev_checkins,
        (SELECT COUNT(DISTINCT ma.user_id)::int FROM member_attendance ma, ist_now WHERE ma.client_id = :gymId ${branchClauseAlias('ma')} ${methodClause.replace(/attendance_method/g, 'ma.attendance_method')} AND ma.attendance_date BETWEEN ist_now.today - 13 AND ist_now.today - 7) AS prev_unique,
        7 AS cur_days,
        7 AS prev_days
    `;
  }

  const [
    branchAggregateRows,
    selectedBranchRows,
    memberKpiRows,
    memberSparkRows,
    receiptRevenueRows,
    receiptSparkRows,
    planRevenueFallbackRows,
    membershipBreakdownRows,
    todayAttendanceRows,
    attendanceSeriesRows,
    attendanceCompareRows,
    recentCheckinsRows,
    recentPaymentsRows,
    recentEnrollmentsRows,
    upcomingRenewalsRows
  ] = await Promise.all([
    sequelize.query(
      `SELECT COUNT(*)::int AS branch_count, COALESCE(SUM(capacity), 0)::int AS total_capacity
       FROM gym_branch_master
       WHERE company_id = :gymId AND status = 'active'`,
      { replacements: { gymId: numericGymId }, type: QueryTypes.SELECT }
    ),
    numericBranchId
      ? sequelize.query(
          `SELECT id, branch_name, city, address, capacity, status, is_main_branch
           FROM gym_branch_master
           WHERE id = :branchId`,
          { replacements: { branchId: numericBranchId }, type: QueryTypes.SELECT }
        )
      : Promise.resolve([]),
    sequelize.query(
      `SELECT
         COUNT(DISTINCT user_id)::int AS total_members,
         COUNT(DISTINCT CASE WHEN LOWER(COALESCE(status::text, 'active')) = 'active' THEN user_id END)::int AS active_members,
         COUNT(DISTINCT CASE WHEN DATE_TRUNC('month', created_at AT TIME ZONE 'Asia/Kolkata') = DATE_TRUNC('month', CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata') THEN user_id END)::int AS new_this_month,
         COUNT(DISTINCT CASE WHEN DATE_TRUNC('month', created_at AT TIME ZONE 'Asia/Kolkata') = DATE_TRUNC('month', CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata') - INTERVAL '1 month' THEN user_id END)::int AS new_last_month
       FROM gym_user
       WHERE gym_id = :gymId ${branchClause}`,
      { replacements: baseParams, type: QueryTypes.SELECT }
    ),
    sequelize.query(
      `SELECT COUNT(DISTINCT gu.user_id)::int AS cnt
       FROM generate_series(
         DATE_TRUNC('month', CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata') - INTERVAL '4 months',
         DATE_TRUNC('month', CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata'),
         INTERVAL '1 month'
       ) AS m(m_start)
       LEFT JOIN gym_user gu
         ON gu.gym_id = :gymId ${branchClauseAlias('gu')}
         AND DATE_TRUNC('month', gu.created_at AT TIME ZONE 'Asia/Kolkata') = m.m_start
       GROUP BY m.m_start
       ORDER BY m.m_start ASC`,
      { replacements: baseParams, type: QueryTypes.SELECT }
    ),
    sequelize.query(
      `SELECT
         COUNT(*)::int AS total_receipts,
         COALESCE(SUM(amount), 0)::float AS total_revenue,
         COALESCE(SUM(CASE WHEN DATE_TRUNC('month', paid_at AT TIME ZONE 'Asia/Kolkata') = DATE_TRUNC('month', CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata') THEN amount ELSE 0 END), 0)::float AS this_month_revenue,
         COALESCE(SUM(CASE WHEN DATE_TRUNC('month', paid_at AT TIME ZONE 'Asia/Kolkata') = DATE_TRUNC('month', CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata') - INTERVAL '1 month' THEN amount ELSE 0 END), 0)::float AS last_month_revenue
       FROM payment_receipts
       WHERE gym_id = :gymId AND UPPER(COALESCE(status, '')) = 'CONFIRMED' ${branchClause}`,
      { replacements: baseParams, type: QueryTypes.SELECT }
    ),
    sequelize.query(
      `SELECT COALESCE(SUM(pr.amount), 0)::float AS amt
       FROM generate_series(
         DATE_TRUNC('month', CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata') - INTERVAL '4 months',
         DATE_TRUNC('month', CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata'),
         INTERVAL '1 month'
       ) AS m(m_start)
       LEFT JOIN payment_receipts pr
         ON pr.gym_id = :gymId
         AND UPPER(COALESCE(pr.status, '')) = 'CONFIRMED'
         ${branchClauseAlias('pr')}
         AND DATE_TRUNC('month', pr.paid_at AT TIME ZONE 'Asia/Kolkata') = m.m_start
       GROUP BY m.m_start
       ORDER BY m.m_start ASC`,
      { replacements: baseParams, type: QueryTypes.SELECT }
    ),
    sequelize.query(
      `SELECT
         COALESCE(SUM(CASE WHEN DATE_TRUNC('month', gpr.date AT TIME ZONE 'Asia/Kolkata') = DATE_TRUNC('month', CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata') THEN gpr.revenue + COALESCE(gpr.commission, 0) ELSE 0 END), 0)::float AS this_month_revenue,
         COALESCE(SUM(CASE WHEN DATE_TRUNC('month', gpr.date AT TIME ZONE 'Asia/Kolkata') = DATE_TRUNC('month', CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata') - INTERVAL '1 month' THEN gpr.revenue + COALESCE(gpr.commission, 0) ELSE 0 END), 0)::float AS last_month_revenue
       FROM gym_plan_revenues gpr
       ${numericBranchId ? 'INNER JOIN plans p ON p.id = gpr."planId" AND p.branch_id = :branchId' : ''}
       WHERE gpr."gymId" = :gymId`,
      { replacements: baseParams, type: QueryTypes.SELECT }
    ),
    sequelize.query(
      `SELECT
         COUNT(*)::int AS total_plans,
         COUNT(CASE WHEN "isExpired" = false AND ("maxExpiryDate" IS NULL OR "maxExpiryDate" >= CURRENT_TIMESTAMP) THEN 1 END)::int AS active_memberships,
         COUNT(CASE WHEN "isExpired" = false AND ("maxExpiryDate" IS NULL OR "maxExpiryDate" > CURRENT_TIMESTAMP + INTERVAL '7 days') THEN 1 END)::int AS active_healthy,
         COUNT(CASE WHEN "isExpired" = false AND "maxExpiryDate" >= CURRENT_TIMESTAMP AND "maxExpiryDate" <= CURRENT_TIMESTAMP + INTERVAL '7 days' THEN 1 END)::int AS expiring_soon,
         COUNT(CASE WHEN "isExpired" = true OR ("maxExpiryDate" IS NOT NULL AND "maxExpiryDate" < CURRENT_TIMESTAMP) THEN 1 END)::int AS expired_count
       FROM user_plans
       WHERE "gymId" = :gymId ${branchClause}`,
      { replacements: baseParams, type: QueryTypes.SELECT }
    ),
    sequelize.query(
      `SELECT
         COUNT(*)::int AS today_checkins,
         COUNT(DISTINCT user_id)::int AS today_unique,
         MAX(check_in_at) AS last_checkin_at
       FROM member_attendance
       WHERE client_id = :gymId
         AND attendance_date = (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date
         ${branchClause}`,
      { replacements: baseParams, type: QueryTypes.SELECT }
    ),
    sequelize.query(seriesSql, { replacements: baseParams, type: QueryTypes.SELECT }),
    sequelize.query(windowCompareSql, { replacements: baseParams, type: QueryTypes.SELECT }),
    sequelize.query(
      `SELECT
         ma.id,
         u.name AS member_name,
         ma.attendance_method AS method,
         COALESCE(ma.check_in_at, ma.created_at) AS event_at,
         (ma.attendance_date = (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date) AS is_today
       FROM member_attendance ma
       LEFT JOIN users u ON u.id = ma.user_id
       WHERE ma.client_id = :gymId ${branchClauseAlias('ma')}
       ORDER BY COALESCE(ma.check_in_at, ma.created_at) DESC
       LIMIT 6`,
      { replacements: baseParams, type: QueryTypes.SELECT }
    ),
    sequelize.query(
      `SELECT
         pr.id,
         pr.amount::float AS amount,
         pr.payment_mode AS payment_mode,
         u.name AS member_name,
         pr.paid_at AS event_at,
         ((pr.paid_at AT TIME ZONE 'Asia/Kolkata')::date = (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date) AS is_today
       FROM payment_receipts pr
       LEFT JOIN users u ON u.id = pr.member_id
       WHERE pr.gym_id = :gymId
         AND UPPER(COALESCE(pr.status, '')) = 'CONFIRMED'
         ${branchClauseAlias('pr')}
       ORDER BY pr.paid_at DESC
       LIMIT 6`,
      { replacements: baseParams, type: QueryTypes.SELECT }
    ),
    sequelize.query(
      `SELECT
         up.id,
         u.name AS member_name,
         p.name AS plan_name,
         up."purchaseDate" AS event_at,
         ((up."purchaseDate" AT TIME ZONE 'Asia/Kolkata')::date = (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date) AS is_today
       FROM user_plans up
       LEFT JOIN users u ON u.id = up."userId"
       LEFT JOIN plans p ON p.id = up."planId"
       WHERE up."gymId" = :gymId ${branchClauseAlias('up')}
       ORDER BY up."purchaseDate" DESC
       LIMIT 6`,
      { replacements: baseParams, type: QueryTypes.SELECT }
    ),
    sequelize.query(
      `SELECT
         up.id,
         up."userId" AS "userId",
         u.name AS "memberName",
         u.email AS "memberEmail",
         u.phone AS "memberPhone",
         COALESCE(p.name, 'Membership Plan') AS "planName",
         up."maxExpiryDate" AS "expiryDate",
         GREATEST(0, CEIL(EXTRACT(EPOCH FROM (up."maxExpiryDate" - CURRENT_TIMESTAMP)) / 86400.0))::int AS "daysLeft"
       FROM user_plans up
       INNER JOIN users u ON u.id = up."userId"
       LEFT JOIN plans p ON p.id = up."planId"
       WHERE up."gymId" = :gymId
         AND up."isExpired" = false
         AND up."maxExpiryDate" IS NOT NULL
         AND up."maxExpiryDate" >= CURRENT_TIMESTAMP
         ${branchClauseAlias('up')}
       ORDER BY up."maxExpiryDate" ASC
       LIMIT 5`,
      { replacements: baseParams, type: QueryTypes.SELECT }
    )
  ]);

  const branchAgg = branchAggregateRows[0] || { branch_count: 0, total_capacity: 0 };
  const selectedBranch = selectedBranchRows[0] || null;
  const locationLabel = selectedBranch
    ? [selectedBranch.city, selectedBranch.address].filter(Boolean).join(', ') || selectedBranch.branch_name
    : gym.address || (branchAgg.branch_count > 0 ? `${branchAgg.branch_count} Active Branch${branchAgg.branch_count === 1 ? '' : 'es'}` : '');

  const branchCapacity = selectedBranch
    ? Number(selectedBranch.capacity || 0)
    : Number(branchAgg.total_capacity || gym.capacity || 0);

  const memberRow = memberKpiRows[0] || {};
  const totalMembers = Number(memberRow.total_members || 0);
  const activeMembers = Number(memberRow.active_members || 0);
  const newThisMonth = Number(memberRow.new_this_month || 0);
  const newLastMonth = Number(memberRow.new_last_month || 0);

  const receiptRow = receiptRevenueRows[0] || {};
  const useReceiptRevenue = Number(receiptRow.total_receipts || 0) > 0;
  const fallbackRevRow = planRevenueFallbackRows[0] || {};
  const monthlyRevenue = useReceiptRevenue
    ? Number(receiptRow.this_month_revenue || 0)
    : Number(fallbackRevRow.this_month_revenue || 0);
  const lastMonthRevenue = useReceiptRevenue
    ? Number(receiptRow.last_month_revenue || 0)
    : Number(fallbackRevRow.last_month_revenue || 0);

  const membershipRow = membershipBreakdownRows[0] || {};
  const activeMemberships = Number(membershipRow.active_memberships || 0);
  const activeHealthy = Number(membershipRow.active_healthy || 0);
  const expiringSoon = Number(membershipRow.expiring_soon || 0);
  const expiredCount = Number(membershipRow.expired_count || 0);
  const totalOverviewPlans = activeHealthy + expiringSoon + expiredCount;

  let activePct = 0;
  let expiringPct = 0;
  let expiredPct = 0;
  if (totalOverviewPlans > 0) {
    activePct = Math.round((activeHealthy / totalOverviewPlans) * 100);
    expiringPct = Math.round((expiringSoon / totalOverviewPlans) * 100);
    expiredPct = Math.max(0, 100 - activePct - expiringPct);
  }

  const membershipPercentage =
    totalMembers > 0 ? Math.min(100, Math.round((activeMemberships / totalMembers) * 100)) : 0;

  const todayAttRow = todayAttendanceRows[0] || {};
  const todayCheckins = Number(todayAttRow.today_checkins || 0);

  const maxBucketVal = Math.max(
    ...attendanceSeriesRows.map((r) => Number(r.checkins || 0)),
    0
  );
  const series = attendanceSeriesRows.map((r) => {
    const checkins = Number(r.checkins || 0);
    return {
      day: String(r.day_label || '').trim(),
      date: r.date_label,
      isoDate: r.iso_date,
      checkins,
      unique: Number(r.unique_members || 0),
      isToday: Boolean(r.is_today),
      isPeak: maxBucketVal > 0 && checkins === maxBucketVal
    };
  });

  const cmp = attendanceCompareRows[0] || {};
  const totalCheckins = Number(cmp.cur_checkins || 0);
  const uniqueMembers = Number(cmp.cur_unique || 0);
  const curDays = Math.max(1, Number(cmp.cur_days || elapsedDaysInPeriod));
  const prevDays = Math.max(1, Number(cmp.prev_days || curDays));
  const rawAvg = totalCheckins / curDays;
  const avgPerDay =
    totalCheckins === 0
      ? 0
      : rawAvg < 1
        ? Number(rawAvg.toFixed(2))
        : Number(rawAvg.toFixed(1));
  const prevAvgPerDay = Number(cmp.prev_checkins || 0) / prevDays;

  const mergedActivities = [
    ...recentCheckinsRows.map((r) => ({
      id: `checkin-${r.id}`,
      type: 'checkin',
      title: 'Member checked in',
      subtitle: `${r.member_name || 'Member'}${r.method ? ` (${String(r.method).toUpperCase()})` : ''}`,
      timestamp: r.event_at,
      isToday: Boolean(r.is_today)
    })),
    ...recentPaymentsRows.map((r) => ({
      id: `payment-${r.id}`,
      type: 'payment',
      title: 'Payment received',
      subtitle: `₹${Number(r.amount || 0).toLocaleString('en-IN')} • ${r.member_name || 'Member'}${r.payment_mode ? ` (${r.payment_mode})` : ''}`,
      timestamp: r.event_at,
      isToday: Boolean(r.is_today)
    })),
    ...recentEnrollmentsRows.map((r) => ({
      id: `enroll-${r.id}`,
      type: 'enrollment',
      title: 'Plan enrollment',
      subtitle: `${r.member_name || 'Member'} — ${r.plan_name || 'Membership Plan'}`,
      timestamp: r.event_at,
      isToday: Boolean(r.is_today)
    }))
  ]
    .filter((ev) => ev.timestamp)
    .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

  const todayEvents = mergedActivities.filter((e) => e.isToday);

  return {
    context: {
      gymId: numericGymId,
      branchId: numericBranchId,
      locationLabel,
      branchCount: Number(branchAgg.branch_count || 0),
      branchCapacity
    },
    kpis: {
      activeMembers,
      totalMembers,
      newMembersThisMonth: newThisMonth,
      newMembersLastMonth: newLastMonth,
      activeMemberGrowth: computeDeltaPct(newThisMonth, newLastMonth),
      monthlyRevenue,
      lastMonthRevenue,
      revenueGrowth: computeDeltaPct(monthlyRevenue, lastMonthRevenue),
      activeMemberships,
      membershipPercentage,
      todayCheckins,
      todayUnique: Number(todayAttRow.today_unique || 0),
      lastCheckinAt: todayAttRow.last_checkin_at || null,
      activeHealthy,
      expiringSoon,
      expiredCount,
      totalOverviewPlans,
      activePct,
      expiringPct,
      expiredPct,
      sparklines: {
        members: normalizeSparkline(memberSparkRows.map((r) => r.cnt)),
        revenue: normalizeSparkline(receiptSparkRows.map((r) => r.amt))
      }
    },
    attendance: {
      timeframe: normalizedTimeframe,
      method: normalizedMethod,
      series,
      summary: {
        totalCheckins,
        uniqueMembers,
        avgPerDay,
        checkinsDeltaPct: computeDeltaPct(totalCheckins, cmp.prev_checkins),
        avgDeltaPct: computeDeltaPct(avgPerDay, prevAvgPerDay),
        uniqueDeltaPct: computeDeltaPct(uniqueMembers, cmp.prev_unique),
        comparisonLabel
      }
    },
    activities: {
      scope: todayEvents.length > 0 ? 'today' : 'recent',
      todayCount: todayEvents.length,
      items: (todayEvents.length > 0 ? todayEvents : mergedActivities).slice(0, 5)
    },
    upcomingRenewals: upcomingRenewalsRows.map((r) => ({
      id: r.id,
      userId: r.userId,
      memberName: r.memberName || 'Member',
      memberEmail: r.memberEmail || '',
      memberPhone: r.memberPhone || '',
      planName: r.planName || 'Membership Plan',
      expiryDate: r.expiryDate,
      daysLeft: Number(r.daysLeft || 0)
    }))
  };
};


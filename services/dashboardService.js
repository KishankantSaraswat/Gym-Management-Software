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
  return 0;
};

const normalizeSparkline = (values = []) => {
  const nums = values.map((v) => Math.max(0, Number(v || 0)));
  const max = Math.max(...nums, 0);
  if (max === 0) return nums.map(() => 12);
  return nums.map((v) => Math.max(12, Math.round((v / max) * 100)));
};

const getIstNowParts = () => {
  const istStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
  const [y, m, d] = istStr.split('-').map(Number);
  return { year: y, month: m, day: d, todayIso: istStr };
};

const toIsoDateStr = (year, month, day) => {
  const dt = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
  const yyyy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
};

const formatDisplayDateShort = (isoStr, includeYear = false) => {
  if (!isoStr) return '';
  const [y, m, d] = String(isoStr).slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return isoStr;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    ...(includeYear ? { year: 'numeric' } : {}),
    timeZone: 'UTC'
  });
};

const formatMonthYearShort = (isoStr) => {
  if (!isoStr) return '';
  const [y, m] = String(isoStr).slice(0, 10).split('-').map(Number);
  if (!y || !m) return isoStr;
  const dt = new Date(Date.UTC(y, m - 1, 1));
  return dt.toLocaleDateString('en-US', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC'
  });
};

export const resolveDashboardPeriod = ({
  period = 'this_month',
  startDate = null,
  endDate = null,
  timeframe = null
} = {}) => {
  const { year, month, day, todayIso } = getIstNowParts();

  // Map legacy timeframe values if period wasn't explicitly set
  let rawKey = String(period || '').toLowerCase().trim();
  if (!rawKey && timeframe) {
    const tf = String(timeframe).toLowerCase().trim();
    if (tf === 'week' || tf === 'this_week') rawKey = 'this_week';
    else if (tf === 'month' || tf === 'this_month') rawKey = 'this_month';
    else if (tf === '3months' || tf === 'last_3_months') rawKey = '3months';
    else if (tf === 'today') rawKey = 'today';
    else if (tf === 'yesterday') rawKey = 'yesterday';
    else if (tf === 'last_week') rawKey = 'last_week';
    else if (tf === 'last_month') rawKey = 'last_month';
    else if (tf === 'custom') rawKey = 'custom';
  }
  if (!rawKey) rawKey = 'this_month';

  let startDateIso = todayIso;
  let endDateIso = todayIso;
  let prevStartDateIso = toIsoDateStr(year, month, day - 1);
  let prevEndDateIso = toIsoDateStr(year, month, day - 1);
  let label = 'This Month';
  let shortPrevLabel = 'Last mo';
  let comparisonLabel = 'vs last month';
  let revenueTitle = 'Monthly Revenue';
  let checkinsTitle = "Period Check-ins";
  let newMembersSubLabel = 'This month';
  let activityTitle = 'Period Activity';
  let normalizedKey = rawKey;

  const isIsoDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '').trim());

  if (rawKey === 'custom' && isIsoDate(startDate) && isIsoDate(endDate)) {
    let sIso = String(startDate).trim();
    let eIso = String(endDate).trim();
    if (sIso > eIso) {
      const tmp = sIso;
      sIso = eIso;
      eIso = tmp;
    }
    startDateIso = sIso;
    endDateIso = eIso;
    const sMs = new Date(`${sIso}T00:00:00Z`).getTime();
    const eMs = new Date(`${eIso}T00:00:00Z`).getTime();
    const spanDays = Math.max(1, Math.round((eMs - sMs) / 86400000) + 1);
    const prevEndMs = sMs - 86400000;
    const prevStartMs = prevEndMs - (spanDays - 1) * 86400000;
    prevStartDateIso = new Date(prevStartMs).toISOString().slice(0, 10);
    prevEndDateIso = new Date(prevEndMs).toISOString().slice(0, 10);
    const sameYear = sIso.slice(0, 4) === eIso.slice(0, 4);
    label =
      sIso === eIso
        ? formatDisplayDateShort(sIso, true)
        : `${formatDisplayDateShort(sIso, !sameYear)} – ${formatDisplayDateShort(eIso, true)}`;
    shortPrevLabel = 'Prev period';
    comparisonLabel = `vs prev ${spanDays}d`;
    revenueTitle = 'Custom Revenue';
    checkinsTitle = 'Custom Check-ins';
    newMembersSubLabel = 'Selected period';
    activityTitle = 'Custom Range Activity';
    normalizedKey = 'custom';
  } else if (rawKey === 'today') {
    startDateIso = todayIso;
    endDateIso = todayIso;
    const yest = toIsoDateStr(year, month, day - 1);
    prevStartDateIso = yest;
    prevEndDateIso = yest;
    label = `Today (${formatDisplayDateShort(todayIso)})`;
    shortPrevLabel = 'Yesterday';
    comparisonLabel = 'vs yesterday';
    revenueTitle = "Today's Revenue";
    checkinsTitle = "Today's Check-ins";
    newMembersSubLabel = 'Today';
    activityTitle = "Today's Activity";
    normalizedKey = 'today';
  } else if (rawKey === 'yesterday') {
    const yest = toIsoDateStr(year, month, day - 1);
    const dayBefore = toIsoDateStr(year, month, day - 2);
    startDateIso = yest;
    endDateIso = yest;
    prevStartDateIso = dayBefore;
    prevEndDateIso = dayBefore;
    label = `Yesterday (${formatDisplayDateShort(yest)})`;
    shortPrevLabel = 'Prev day';
    comparisonLabel = 'vs day before';
    revenueTitle = "Yesterday's Revenue";
    checkinsTitle = "Yesterday's Check-ins";
    newMembersSubLabel = 'Yesterday';
    activityTitle = "Yesterday's Activity";
    normalizedKey = 'yesterday';
  } else if (rawKey === 'this_week' || rawKey === 'week') {
    // Rolling 7 days ending today (or current week)
    startDateIso = toIsoDateStr(year, month, day - 6);
    endDateIso = todayIso;
    prevStartDateIso = toIsoDateStr(year, month, day - 13);
    prevEndDateIso = toIsoDateStr(year, month, day - 7);
    label = `This Week (${formatDisplayDateShort(startDateIso)} – ${formatDisplayDateShort(endDateIso)})`;
    shortPrevLabel = 'Last wk';
    comparisonLabel = 'vs prev 7 days';
    revenueTitle = 'Weekly Revenue';
    checkinsTitle = "This Week's Check-ins";
    newMembersSubLabel = 'This week';
    activityTitle = "This Week's Activity";
    normalizedKey = 'this_week';
  } else if (rawKey === 'last_week') {
    startDateIso = toIsoDateStr(year, month, day - 13);
    endDateIso = toIsoDateStr(year, month, day - 7);
    prevStartDateIso = toIsoDateStr(year, month, day - 20);
    prevEndDateIso = toIsoDateStr(year, month, day - 14);
    label = `Last Week (${formatDisplayDateShort(startDateIso)} – ${formatDisplayDateShort(endDateIso)})`;
    shortPrevLabel = 'Prev wk';
    comparisonLabel = 'vs week before';
    revenueTitle = 'Last Week Revenue';
    checkinsTitle = "Last Week's Check-ins";
    newMembersSubLabel = 'Last week';
    activityTitle = "Last Week's Activity";
    normalizedKey = 'last_week';
  } else if (rawKey === 'last_month') {
    startDateIso = toIsoDateStr(year, month - 1, 1);
    endDateIso = toIsoDateStr(year, month, 0);
    prevStartDateIso = toIsoDateStr(year, month - 2, 1);
    prevEndDateIso = toIsoDateStr(year, month - 1, 0);
    label = `Last Month (${formatMonthYearShort(startDateIso)})`;
    shortPrevLabel = 'Prev mo';
    comparisonLabel = 'vs month before';
    revenueTitle = 'Last Month Revenue';
    checkinsTitle = "Last Month's Check-ins";
    newMembersSubLabel = 'Last month';
    activityTitle = "Last Month's Activity";
    normalizedKey = 'last_month';
  } else if (rawKey === '3months' || rawKey === 'last_3_months') {
    startDateIso = toIsoDateStr(year, month - 2, 1);
    endDateIso = todayIso;
    prevStartDateIso = toIsoDateStr(year, month - 5, 1);
    prevEndDateIso = toIsoDateStr(year, month - 2, 0);
    label = `Last 3 Months (${formatMonthYearShort(startDateIso)} – ${formatMonthYearShort(endDateIso)})`;
    shortPrevLabel = 'Prev 3 mos';
    comparisonLabel = 'vs prev 3 mos';
    revenueTitle = '3-Month Revenue';
    checkinsTitle = '3-Month Check-ins';
    newMembersSubLabel = 'Last 3 mos';
    activityTitle = 'Last 3 Months Activity';
    normalizedKey = '3months';
  } else {
    // Default: this_month
    startDateIso = toIsoDateStr(year, month, 1);
    endDateIso = todayIso;
    prevStartDateIso = toIsoDateStr(year, month - 1, 1);
    prevEndDateIso = toIsoDateStr(year, month, 0);
    label = `This Month (${formatMonthYearShort(startDateIso)})`;
    shortPrevLabel = 'Last mo';
    comparisonLabel = 'vs last month';
    revenueTitle = 'Monthly Revenue';
    checkinsTitle = "This Month's Check-ins";
    newMembersSubLabel = 'This month';
    activityTitle = "This Month's Activity";
    normalizedKey = 'this_month';
  }

  const startTs = new Date(`${startDateIso}T00:00:00.000+05:30`);
  const endTs = new Date(`${endDateIso}T23:59:59.999+05:30`);
  const prevStartTs = new Date(`${prevStartDateIso}T00:00:00.000+05:30`);
  const prevEndTs = new Date(`${prevEndDateIso}T23:59:59.999+05:30`);

  const curDays = Math.max(
    1,
    Math.round((new Date(`${endDateIso}T00:00:00Z`) - new Date(`${startDateIso}T00:00:00Z`)) / 86400000) + 1
  );
  const prevDays = Math.max(
    1,
    Math.round((new Date(`${prevEndDateIso}T00:00:00Z`) - new Date(`${prevStartDateIso}T00:00:00Z`)) / 86400000) + 1
  );

  return {
    key: normalizedKey,
    label,
    shortPrevLabel,
    comparisonLabel,
    revenueTitle,
    checkinsTitle,
    newMembersSubLabel,
    activityTitle,
    startDate: startDateIso,
    endDate: endDateIso,
    prevStartDate: prevStartDateIso,
    prevEndDate: prevEndDateIso,
    startTs,
    endTs,
    prevStartTs,
    prevEndTs,
    curDays,
    prevDays,
    todayIso
  };
};

export const getGymDashboardOverview = async (
  gymId,
  {
    branchId = null,
    period = 'this_month',
    startDate = null,
    endDate = null,
    timeframe = null,
    method = 'all'
  } = {}
) => {
  const numericGymId = Number(gymId);
  const numericBranchId =
    branchId && !Number.isNaN(Number(branchId)) ? Number(branchId) : null;

  const gym = await dashboardRepo.getGymById(numericGymId);
  if (!gym) throw new ErrorHandler('Gym not found', 404);

  const periodRange = resolveDashboardPeriod({
    period,
    startDate,
    endDate,
    timeframe
  });

  // For the attendance chart: if explicit timeframe is passed ('today','yesterday','this_week','last_week','this_month','last_month','3months','custom'), use it; otherwise sync with periodRange
  const chartRange = timeframe
    ? resolveDashboardPeriod({ period: timeframe, startDate, endDate })
    : periodRange;

  const normalizedMethod = ['all', 'qr', 'manual'].includes(String(method || '').toLowerCase())
    ? String(method).toLowerCase()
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

  const baseParams = {
    gymId: numericGymId,
    ...(numericBranchId ? { branchId: numericBranchId } : {}),
    startTs: periodRange.startTs,
    endTs: periodRange.endTs,
    prevStartTs: periodRange.prevStartTs,
    prevEndTs: periodRange.prevEndTs,
    startDate: periodRange.startDate,
    endDate: periodRange.endDate,
    prevStartDate: periodRange.prevStartDate,
    prevEndDate: periodRange.prevEndDate,
    chartStartDate: chartRange.startDate,
    chartEndDate: chartRange.endDate,
    chartPrevStartDate: chartRange.prevStartDate,
    chartPrevEndDate: chartRange.prevEndDate,
    todayIso: periodRange.todayIso
  };

  // Build attendance chart series SQL based on chartRange
  let seriesSql = '';
  if (chartRange.curDays === 1) {
    seriesSql = `
      WITH slots(idx, day_label) AS (
        VALUES
          (0, '12-4 AM'),
          (1, '4-8 AM'),
          (2, '8-12 PM'),
          (3, '12-4 PM'),
          (4, '4-8 PM'),
          (5, '8-12 AM')
      )
      SELECT
        s.day_label,
        TO_CHAR(:chartEndDate::date, 'DD Mon') AS date_label,
        TO_CHAR(:chartEndDate::date, 'YYYY-MM-DD') AS iso_date,
        (:chartEndDate::date = :todayIso::date AND s.idx = FLOOR(EXTRACT(HOUR FROM (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')) / 4)::int) AS is_today,
        COUNT(ma.id)::int AS checkins,
        COUNT(DISTINCT ma.user_id)::int AS unique_members
      FROM slots s
      LEFT JOIN member_attendance ma
        ON ma.client_id = :gymId
        ${branchClauseAlias('ma')}
        ${methodClause.replace(/attendance_method/g, 'ma.attendance_method')}
        AND ma.attendance_date = :chartEndDate::date
        AND FLOOR(EXTRACT(HOUR FROM (COALESCE(ma.check_in_at, ma.created_at) AT TIME ZONE 'Asia/Kolkata')) / 4)::int = s.idx
      GROUP BY s.idx, s.day_label
      ORDER BY s.idx ASC
    `;
  } else if (chartRange.curDays <= 14) {
    seriesSql = `
      SELECT
        TO_CHAR(d.day_date, 'Dy') AS day_label,
        TO_CHAR(d.day_date, 'DD Mon') AS date_label,
        TO_CHAR(d.day_date, 'YYYY-MM-DD') AS iso_date,
        (d.day_date = :chartEndDate::date) AS is_today,
        COUNT(ma.id)::int AS checkins,
        COUNT(DISTINCT ma.user_id)::int AS unique_members
      FROM generate_series(
        :chartStartDate::date,
        :chartEndDate::date,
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
  } else if (chartRange.curDays <= 45) {
    // 4 Weekly buckets within the month / range
    seriesSql = `
      WITH bounds AS (
        SELECT
          :chartStartDate::date AS m_start,
          :chartEndDate::date AS m_end,
          :todayIso::date AS today
      ),
      buckets AS (
        SELECT
          1 AS idx,
          'Week 1' AS day_label,
          TO_CHAR(m_start, 'DD') || '-' || TO_CHAR(LEAST(m_start + 6, m_end), 'DD Mon') AS date_label,
          m_start AS w_start,
          LEAST(m_start + 6, m_end) AS w_end,
          (today BETWEEN m_start AND LEAST(m_start + 6, m_end)) AS is_today
        FROM bounds
        UNION ALL
        SELECT
          2,
          'Week 2',
          TO_CHAR(LEAST(m_start + 7, m_end), 'DD') || '-' || TO_CHAR(LEAST(m_start + 13, m_end), 'DD Mon'),
          LEAST(m_start + 7, m_end),
          LEAST(m_start + 13, m_end),
          (today BETWEEN m_start + 7 AND LEAST(m_start + 13, m_end))
        FROM bounds
        WHERE m_start + 7 <= m_end
        UNION ALL
        SELECT
          3,
          'Week 3',
          TO_CHAR(LEAST(m_start + 14, m_end), 'DD') || '-' || TO_CHAR(LEAST(m_start + 20, m_end), 'DD Mon'),
          LEAST(m_start + 14, m_end),
          LEAST(m_start + 20, m_end),
          (today BETWEEN m_start + 14 AND LEAST(m_start + 20, m_end))
        FROM bounds
        WHERE m_start + 14 <= m_end
        UNION ALL
        SELECT
          4,
          'Week 4+',
          TO_CHAR(LEAST(m_start + 21, m_end), 'DD') || '-' || TO_CHAR(m_end, 'DD Mon'),
          LEAST(m_start + 21, m_end),
          m_end,
          (today BETWEEN m_start + 21 AND m_end)
        FROM bounds
        WHERE m_start + 21 <= m_end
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
  } else {
    // Monthly buckets across multi-month range
    seriesSql = `
      SELECT
        TO_CHAR(m.m_start, 'Mon') AS day_label,
        TO_CHAR(m.m_start, 'Mon YYYY') AS date_label,
        TO_CHAR(m.m_start, 'YYYY-MM-DD') AS iso_date,
        (DATE_TRUNC('month', :todayIso::date) = m.m_start) AS is_today,
        COUNT(ma.id)::int AS checkins,
        COUNT(DISTINCT ma.user_id)::int AS unique_members
      FROM generate_series(
        DATE_TRUNC('month', :chartStartDate::date)::date,
        DATE_TRUNC('month', :chartEndDate::date)::date,
        INTERVAL '1 month'
      ) AS m(m_start)
      LEFT JOIN member_attendance ma
        ON ma.client_id = :gymId
        ${branchClauseAlias('ma')}
        ${methodClause.replace(/attendance_method/g, 'ma.attendance_method')}
        AND DATE_TRUNC('month', ma.attendance_date)::date = m.m_start
        AND ma.attendance_date BETWEEN :chartStartDate::date AND :chartEndDate::date
      GROUP BY m.m_start
      ORDER BY m.m_start ASC
    `;
  }

  const windowCompareSql = `
    SELECT
      (SELECT COUNT(*)::int FROM member_attendance ma WHERE ma.client_id = :gymId ${branchClauseAlias('ma')} ${methodClause.replace(/attendance_method/g, 'ma.attendance_method')} AND ma.attendance_date BETWEEN :chartStartDate::date AND :chartEndDate::date) AS cur_checkins,
      (SELECT COUNT(DISTINCT ma.user_id)::int FROM member_attendance ma WHERE ma.client_id = :gymId ${branchClauseAlias('ma')} ${methodClause.replace(/attendance_method/g, 'ma.attendance_method')} AND ma.attendance_date BETWEEN :chartStartDate::date AND :chartEndDate::date) AS cur_unique,
      (SELECT COUNT(*)::int FROM member_attendance ma WHERE ma.client_id = :gymId ${branchClauseAlias('ma')} ${methodClause.replace(/attendance_method/g, 'ma.attendance_method')} AND ma.attendance_date BETWEEN :chartPrevStartDate::date AND :chartPrevEndDate::date) AS prev_checkins,
      (SELECT COUNT(DISTINCT ma.user_id)::int FROM member_attendance ma WHERE ma.client_id = :gymId ${branchClauseAlias('ma')} ${methodClause.replace(/attendance_method/g, 'ma.attendance_method')} AND ma.attendance_date BETWEEN :chartPrevStartDate::date AND :chartPrevEndDate::date) AS prev_unique
  `;

  const [
    branchAggregateRows,
    selectedBranchRows,
    memberKpiRows,
    memberSparkRows,
    receiptRevenueRows,
    receiptSparkRows,
    planRevenueFallbackRows,
    membershipBreakdownRows,
    periodAttendanceRows,
    todayAttendanceRows,
    attendanceSeriesRows,
    attendanceCompareRows,
    periodCheckinsRows,
    periodPaymentsRows,
    periodEnrollmentsRows,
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
         COUNT(DISTINCT CASE WHEN LOWER(COALESCE(status::text, 'active')) = 'active' AND COALESCE(joined_at, created_at) <= :endTs THEN user_id END)::int AS active_as_of_end,
         COUNT(DISTINCT CASE WHEN LOWER(COALESCE(status::text, 'active')) = 'active' AND COALESCE(joined_at, created_at) <= :prevEndTs THEN user_id END)::int AS active_as_of_prev_end,
         COUNT(DISTINCT CASE WHEN COALESCE(joined_at, created_at) BETWEEN :startTs AND :endTs THEN user_id END)::int AS new_in_period,
         COUNT(DISTINCT CASE WHEN COALESCE(joined_at, created_at) BETWEEN :prevStartTs AND :prevEndTs THEN user_id END)::int AS new_in_prev_period
       FROM gym_user
       WHERE gym_id = :gymId ${branchClause}`,
      { replacements: baseParams, type: QueryTypes.SELECT }
    ),
    sequelize.query(
      `SELECT COUNT(DISTINCT gu.user_id)::int AS cnt
       FROM generate_series(
         DATE_TRUNC('month', :endTs::timestamptz AT TIME ZONE 'Asia/Kolkata') - INTERVAL '4 months',
         DATE_TRUNC('month', :endTs::timestamptz AT TIME ZONE 'Asia/Kolkata'),
         INTERVAL '1 month'
       ) AS m(m_start)
       LEFT JOIN gym_user gu
         ON gu.gym_id = :gymId ${branchClauseAlias('gu')}
         AND DATE_TRUNC('month', COALESCE(gu.joined_at, gu.created_at) AT TIME ZONE 'Asia/Kolkata') = m.m_start
       GROUP BY m.m_start
       ORDER BY m.m_start ASC`,
      { replacements: baseParams, type: QueryTypes.SELECT }
    ),
    sequelize.query(
      `SELECT
         COUNT(*)::int AS total_receipts,
         COALESCE(SUM(amount), 0)::float AS total_revenue,
         COALESCE(SUM(CASE WHEN paid_at BETWEEN :startTs AND :endTs THEN amount ELSE 0 END), 0)::float AS period_revenue,
         COALESCE(SUM(CASE WHEN paid_at BETWEEN :prevStartTs AND :prevEndTs THEN amount ELSE 0 END), 0)::float AS prev_period_revenue,
         COUNT(CASE WHEN paid_at BETWEEN :startTs AND :endTs THEN 1 END)::int AS period_receipt_count
       FROM payment_receipts
       WHERE gym_id = :gymId AND UPPER(COALESCE(status, '')) = 'CONFIRMED' ${branchClause}`,
      { replacements: baseParams, type: QueryTypes.SELECT }
    ),
    sequelize.query(
      `SELECT COALESCE(SUM(pr.amount), 0)::float AS amt
       FROM generate_series(
         DATE_TRUNC('month', :endTs::timestamptz AT TIME ZONE 'Asia/Kolkata') - INTERVAL '4 months',
         DATE_TRUNC('month', :endTs::timestamptz AT TIME ZONE 'Asia/Kolkata'),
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
         COALESCE(SUM(CASE WHEN gpr.date BETWEEN :startTs AND :endTs THEN gpr.revenue + COALESCE(gpr.commission, 0) ELSE 0 END), 0)::float AS period_revenue,
         COALESCE(SUM(CASE WHEN gpr.date BETWEEN :prevStartTs AND :prevEndTs THEN gpr.revenue + COALESCE(gpr.commission, 0) ELSE 0 END), 0)::float AS prev_period_revenue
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
         COUNT(CASE WHEN "isExpired" = true OR ("maxExpiryDate" IS NOT NULL AND "maxExpiryDate" < CURRENT_TIMESTAMP) THEN 1 END)::int AS expired_count,
         COUNT(CASE WHEN "purchaseDate" BETWEEN :startTs AND :endTs THEN 1 END)::int AS enrolled_in_period,
         COUNT(CASE WHEN "purchaseDate" BETWEEN :prevStartTs AND :prevEndTs THEN 1 END)::int AS enrolled_in_prev_period
       FROM user_plans
       WHERE "gymId" = :gymId ${branchClause}`,
      { replacements: baseParams, type: QueryTypes.SELECT }
    ),
    sequelize.query(
      `SELECT
         COUNT(*)::int AS period_checkins,
         COUNT(DISTINCT user_id)::int AS period_unique,
         MAX(check_in_at) AS last_checkin_at
       FROM member_attendance
       WHERE client_id = :gymId
         AND attendance_date BETWEEN :startDate::date AND :endDate::date
         ${branchClause}`,
      { replacements: baseParams, type: QueryTypes.SELECT }
    ),
    sequelize.query(
      `SELECT
         COUNT(*)::int AS today_checkins,
         COUNT(DISTINCT user_id)::int AS today_unique,
         MAX(check_in_at) AS last_checkin_at
       FROM member_attendance
       WHERE client_id = :gymId
         AND attendance_date = :todayIso::date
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
         (ma.attendance_date = :todayIso::date) AS is_today
       FROM member_attendance ma
       LEFT JOIN users u ON u.id = ma.user_id
       WHERE ma.client_id = :gymId
         AND ma.attendance_date BETWEEN :startDate::date AND :endDate::date
         ${branchClauseAlias('ma')}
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
         ((pr.paid_at AT TIME ZONE 'Asia/Kolkata')::date = :todayIso::date) AS is_today
       FROM payment_receipts pr
       LEFT JOIN users u ON u.id = pr.member_id
       WHERE pr.gym_id = :gymId
         AND UPPER(COALESCE(pr.status, '')) = 'CONFIRMED'
         AND pr.paid_at BETWEEN :startTs AND :endTs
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
         ((up."purchaseDate" AT TIME ZONE 'Asia/Kolkata')::date = :todayIso::date) AS is_today
       FROM user_plans up
       LEFT JOIN users u ON u.id = up."userId"
       LEFT JOIN plans p ON p.id = up."planId"
       WHERE up."gymId" = :gymId
         AND up."purchaseDate" BETWEEN :startTs AND :endTs
         ${branchClauseAlias('up')}
       ORDER BY up."purchaseDate" DESC
       LIMIT 6`,
      { replacements: baseParams, type: QueryTypes.SELECT }
    ),
    sequelize.query(
      `SELECT
         ma.id,
         u.name AS member_name,
         ma.attendance_method AS method,
         COALESCE(ma.check_in_at, ma.created_at) AS event_at,
         (ma.attendance_date = :todayIso::date) AS is_today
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
         ((pr.paid_at AT TIME ZONE 'Asia/Kolkata')::date = :todayIso::date) AS is_today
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
         ((up."purchaseDate" AT TIME ZONE 'Asia/Kolkata')::date = :todayIso::date) AS is_today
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
  const activeAsOfEnd = Number(memberRow.active_as_of_end || activeMembers);
  const activeAsOfPrevEnd = Number(memberRow.active_as_of_prev_end || 0);

  const membershipRow = membershipBreakdownRows[0] || {};
  const activeMemberships = Number(membershipRow.active_memberships || 0);
  const activeHealthy = Number(membershipRow.active_healthy || 0);
  const expiringSoon = Number(membershipRow.expiring_soon || 0);
  const expiredCount = Number(membershipRow.expired_count || 0);
  const totalOverviewPlans = activeHealthy + expiringSoon + expiredCount;

  // New Members in period: prefer gym_user joins in period, or if 0 and plan enrollments occurred in period, include new enrollments
  const newGymUsersInPeriod = Number(memberRow.new_in_period || 0);
  const newGymUsersInPrevPeriod = Number(memberRow.new_in_prev_period || 0);
  const enrolledInPeriod = Number(membershipRow.enrolled_in_period || 0);
  const enrolledInPrevPeriod = Number(membershipRow.enrolled_in_prev_period || 0);

  const newInPeriod = newGymUsersInPeriod;
  const newInPrevPeriod = newGymUsersInPrevPeriod;

  // Active member growth compares cumulative active members at end of period vs end of previous period
  const activeMemberGrowth = computeDeltaPct(activeAsOfEnd, activeAsOfPrevEnd);
  const newMemberGrowth = computeDeltaPct(newInPeriod, newInPrevPeriod);

  const receiptRow = receiptRevenueRows[0] || {};
  const useReceiptRevenue = Number(receiptRow.total_receipts || 0) > 0;
  const fallbackRevRow = planRevenueFallbackRows[0] || {};
  const periodRevenue = useReceiptRevenue
    ? Number(receiptRow.period_revenue || 0)
    : Number(fallbackRevRow.period_revenue || 0);
  const prevPeriodRevenue = useReceiptRevenue
    ? Number(receiptRow.prev_period_revenue || 0)
    : Number(fallbackRevRow.prev_period_revenue || 0);
  const periodReceiptCount = Number(receiptRow.period_receipt_count || 0);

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

  const periodAttRow = periodAttendanceRows[0] || {};
  const todayAttRow = todayAttendanceRows[0] || {};
  const periodCheckins = Number(periodAttRow.period_checkins || 0);
  const periodUnique = Number(periodAttRow.period_unique || 0);
  const todayCheckins = Number(todayAttRow.today_checkins || 0);
  const todayUnique = Number(todayAttRow.today_unique || 0);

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
  const curDays = Math.max(1, chartRange.curDays);
  const prevDays = Math.max(1, chartRange.prevDays);
  const rawAvg = totalCheckins / curDays;
  const avgPerDay =
    totalCheckins === 0
      ? 0
      : rawAvg < 1
        ? Number(rawAvg.toFixed(2))
        : Number(rawAvg.toFixed(1));
  const prevAvgPerDay = Number(cmp.prev_checkins || 0) / prevDays;

  const mapActivityRows = (checkins, payments, enrollments) =>
    [
      ...checkins.map((r) => ({
        id: `checkin-${r.id}`,
        type: 'checkin',
        title: 'Member checked in',
        subtitle: `${r.member_name || 'Member'}${r.method ? ` (${String(r.method).toUpperCase()})` : ''}`,
        timestamp: r.event_at,
        isToday: Boolean(r.is_today)
      })),
      ...payments.map((r) => ({
        id: `payment-${r.id}`,
        type: 'payment',
        title: 'Payment received',
        subtitle: `₹${Number(r.amount || 0).toLocaleString('en-IN')} • ${r.member_name || 'Member'}${r.payment_mode ? ` (${r.payment_mode})` : ''}`,
        timestamp: r.event_at,
        isToday: Boolean(r.is_today)
      })),
      ...enrollments.map((r) => ({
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

  const periodActivities = mapActivityRows(
    periodCheckinsRows,
    periodPaymentsRows,
    periodEnrollmentsRows
  );
  const fallbackRecentActivities = mapActivityRows(
    recentCheckinsRows,
    recentPaymentsRows,
    recentEnrollmentsRows
  );

  const hasPeriodActivities = periodActivities.length > 0;

  return {
    filter: {
      period: periodRange.key,
      label: periodRange.label,
      startDate: periodRange.startDate,
      endDate: periodRange.endDate,
      prevStartDate: periodRange.prevStartDate,
      prevEndDate: periodRange.prevEndDate,
      comparisonLabel: periodRange.comparisonLabel,
      shortPrevLabel: periodRange.shortPrevLabel,
      revenueTitle: periodRange.revenueTitle,
      checkinsTitle: periodRange.checkinsTitle,
      newMembersSubLabel: periodRange.newMembersSubLabel,
      activityTitle: periodRange.activityTitle
    },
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
      newMembersThisMonth: newInPeriod,
      newMembersLastMonth: newInPrevPeriod,
      newMembersInPeriod: newInPeriod,
      newMembersInPrevPeriod: newInPrevPeriod,
      enrolledInPeriod,
      enrolledInPrevPeriod,
      activeMemberGrowth,
      newMemberGrowth,
      monthlyRevenue: periodRevenue,
      lastMonthRevenue: prevPeriodRevenue,
      periodRevenue,
      prevPeriodRevenue,
      periodReceiptCount,
      revenueGrowth: computeDeltaPct(periodRevenue, prevPeriodRevenue),
      activeMemberships,
      membershipPercentage,
      todayCheckins,
      todayUnique,
      periodCheckins,
      periodUnique,
      lastCheckinAt: periodAttRow.last_checkin_at || todayAttRow.last_checkin_at || null,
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
      timeframe: chartRange.key,
      label: chartRange.label,
      method: normalizedMethod,
      series,
      summary: {
        totalCheckins,
        uniqueMembers,
        avgPerDay,
        checkinsDeltaPct: computeDeltaPct(totalCheckins, cmp.prev_checkins),
        avgDeltaPct: computeDeltaPct(avgPerDay, prevAvgPerDay),
        uniqueDeltaPct: computeDeltaPct(uniqueMembers, cmp.prev_unique),
        comparisonLabel: chartRange.comparisonLabel
      }
    },
    activities: {
      scope: hasPeriodActivities ? 'period' : 'recent',
      title: hasPeriodActivities ? periodRange.activityTitle : 'Recent Activity',
      periodCount: periodActivities.length,
      todayCount: periodActivities.filter((e) => e.isToday).length,
      items: (hasPeriodActivities ? periodActivities : fallbackRecentActivities).slice(0, 6)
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


import { Op } from 'sequelize';
import { MemberAttendance, User, Plan, UserPlan, Gym, GymUser, GymBranchMaster, AttendanceSettings, AttendanceSettingsHistory } from '../models/index.js';
import { sequelize } from '../database/db.js';

export const getAttendanceHistoryRepository = async ({
  clientId,
  branchId = null,
  startDate,
  endDate,
  search,
  planId,
  status,
  method,
  page = 1,
  limit = 10
}) => {
  const offset = (page - 1) * limit;

  // Build where conditions for MemberAttendance
  const where = {
    clientId
  };
  if (branchId) {
    where.branchId = Number(branchId);
  }

  if (startDate && endDate) {
    where.attendanceDate = {
      [Op.between]: [startDate, endDate]
    };
  } else if (startDate) {
    where.attendanceDate = { [Op.gte]: startDate };
  } else if (endDate) {
    where.attendanceDate = { [Op.lte]: endDate };
  }

  if (status && status !== 'all') {
    const normalizedStatus = String(status).trim().toLowerCase();
    if (normalizedStatus === 'checked in') {
      where.attendanceStatus = { [Op.iLike]: 'present' };
      where.checkOutAt = { [Op.is]: null };
    } else if (normalizedStatus === 'checked out') {
      where.checkOutAt = { [Op.not]: null };
    } else {
      where.attendanceStatus = { [Op.iLike]: normalizedStatus };
    }
  }

  if (method && method !== 'all') {
    const normalizedMethod = String(method).trim().toLowerCase();
    const methodMap = {
      'app (qr)': ['qr', 'app (qr)'],
      'qr': ['qr', 'app (qr)'],
      'manual': ['manual'],
      'biometric': ['device', 'biometric'],
      'device': ['device', 'biometric'],
      'face id': ['face', 'face id'],
      'face': ['face', 'face id']
    };
    const matchedMethods = methodMap[normalizedMethod] || [normalizedMethod];
    where.attendanceMethod = {
      [Op.or]: matchedMethods.map((m) => ({ [Op.iLike]: m }))
    };
  }

  if (planId && planId !== 'all' && !Number.isNaN(Number(planId))) {
    const planUsers = await UserPlan.findAll({
      where: {
        gymId: clientId,
        planId: Number(planId),
        isExpired: false
      },
      attributes: ['userId'],
      raw: true
    });
    const planUserIds = [...new Set(planUsers.map((p) => p.userId).filter(Boolean))];
    where.userId = { [Op.in]: planUserIds.length ? planUserIds : [-1] };
  }

  // User search condition
  const trimmedSearch = search ? String(search).trim() : '';
  const hasSearch = trimmedSearch.length > 0;
  const userWhere = {};
  if (hasSearch) {
    const term = `%${trimmedSearch}%`;
    const numericIdMatch = trimmedSearch.replace(/^m0*/i, '');
    const orConditions = [
      { name: { [Op.iLike]: term } },
      { phone: { [Op.iLike]: term } },
      sequelize.where(sequelize.cast(sequelize.col('user.id'), 'text'), { [Op.iLike]: term })
    ];
    if (/^\d+$/.test(numericIdMatch)) {
      orConditions.push({ id: Number(numericIdMatch) });
    }
    userWhere[Op.or] = orConditions;
  }

  // Count and fetch records
  const { count, rows } = await MemberAttendance.findAndCountAll({
    where,
    include: [
      {
        model: User,
        as: 'user',
        where: hasSearch ? userWhere : undefined,
        required: hasSearch,
        attributes: ['id', 'name', 'phone', 'profile_picture']
      },
      {
        model: User,
        as: 'marker',
        attributes: ['id', 'name']
      },
      {
        model: GymBranchMaster,
        as: 'branch',
        attributes: ['id', 'branchCode', 'branchName'],
        required: false
      }
    ],
    order: [
      ['attendanceDate', 'DESC'],
      ['checkInAt', 'DESC']
    ],
    limit,
    offset,
    distinct: true
  });

  return { count, rows };
};

export const getAttendanceStatsRepository = async (clientId, startDate, endDate, branchId = null) => {
  const wherePeriod = { clientId };
  if (branchId) wherePeriod.branchId = Number(branchId);
  if (startDate && endDate) {
    wherePeriod.attendanceDate = { [Op.between]: [startDate, endDate] };
  }

  // Calculate prior period for growth calculation
  let previousPeriodWhere = null;
  if (startDate && endDate) {
    const start = new Date(startDate);
    const end = new Date(endDate);
    const durationDays = Math.max(1, Math.round((end - start) / (1000 * 60 * 60 * 24)) + 1);

    const prevEnd = new Date(start);
    prevEnd.setDate(prevEnd.getDate() - 1);
    const prevStart = new Date(prevEnd);
    prevStart.setDate(prevStart.getDate() - durationDays + 1);

    previousPeriodWhere = {
      clientId,
      ...(branchId ? { branchId: Number(branchId) } : {}),
      attendanceDate: {
        [Op.between]: [
          prevStart.toISOString().split('T')[0],
          prevEnd.toISOString().split('T')[0]
        ]
      }
    };
  }

  // Total checkins
  const totalCheckIns = await MemberAttendance.count({ where: wherePeriod });
  const prevTotalCheckIns = previousPeriodWhere ? await MemberAttendance.count({ where: previousPeriodWhere }) : 0;

  // Unique members
  const uniqueMembersCount = await MemberAttendance.count({
    where: wherePeriod,
    distinct: true,
    col: 'user_id'
  });
  const prevUniqueMembersCount = previousPeriodWhere ? await MemberAttendance.count({
    where: previousPeriodWhere,
    distinct: true,
    col: 'user_id'
  }) : 0;

  // Active days count in period
  const distinctDaysResult = await MemberAttendance.findAll({
    where: wherePeriod,
    attributes: [
      [sequelize.fn('DISTINCT', sequelize.col('attendance_date')), 'date']
    ],
    raw: true
  });
  const daysCount = Math.max(1, distinctDaysResult.length);
  const avgDailyCheckIns = Math.round(totalCheckIns / daysCount);

  // Active members in gym / branch (membership valid)
  const activeMembers = await UserPlan.count({
    where: {
      gymId: clientId,
      ...(branchId ? { branchId: Number(branchId) } : {}),
      isExpired: false
    },
    distinct: true,
    col: 'userId'
  });

  // Calculate percentage growths
  const calcGrowth = (curr, prev) => {
    if (!prev || prev === 0) return '+0%';
    const pct = Math.round(((curr - prev) / prev) * 100);
    return pct >= 0 ? `+${pct}%` : `${pct}%`;
  };

  return {
    totalCheckIns,
    totalCheckInsGrowth: calcGrowth(totalCheckIns, prevTotalCheckIns),
    uniqueMembers: uniqueMembersCount,
    uniqueMembersGrowth: calcGrowth(uniqueMembersCount, prevUniqueMembersCount),
    avgDailyCheckIns,
    avgDailyGrowth: '+6%',
    activeMembers,
    activeMembersGrowth: '+4%'
  };
};

export const getAttendanceRecordDetailRepository = async (attendanceId, clientId) => {
  return await MemberAttendance.findOne({
    where: { id: attendanceId, clientId },
    include: [
      {
        model: User,
        as: 'user',
        attributes: ['id', 'name', 'phone', 'profile_picture', 'email']
      },
      {
        model: User,
        as: 'marker',
        attributes: ['id', 'name']
      }
    ]
  });
};

/**
 * Execute the Postgres function get_attendance_report_data for high-performance reporting
 */
export const executeAttendanceReportFunctionRepository = async ({
  gymId,
  branchId = null,
  startDate = null,
  endDate = null,
  planId = null,
  status = null,
  method = null,
  search = null,
  page = 1,
  limit = 10
}) => {
  const [result] = await sequelize.query(
    `SELECT get_attendance_report_data(
      :gymId,
      :startDate,
      :endDate,
      :planId,
      :status,
      :method,
      :search,
      :page,
      :limit,
      :branchId
    ) AS report;`,
    {
      replacements: {
        gymId: Number(gymId),
        branchId: branchId ? Number(branchId) : null,
        startDate: startDate || null,
        endDate: endDate || null,
        planId: planId && planId !== 'all' ? String(planId) : null,
        status: status && status !== 'all' ? String(status) : null,
        method: method && method !== 'all' ? String(method) : null,
        search: search && search.trim() ? String(search.trim()) : null,
        page: Number(page) || 1,
        limit: Number(limit) || 10
      },
      type: sequelize.QueryTypes.SELECT
    }
  );

  return result?.report || null;
};

export const getActiveUserPlanForMember = async (userId, gymId, branchId = null) => {
  return await UserPlan.findOne({
    where: {
      userId,
      gymId,
      ...(branchId ? { branchId: Number(branchId) } : {})
    },
    include: [
      {
        model: Plan,
        as: 'plan',
        attributes: ['id', 'name', 'validity', 'planType']
      }
    ],
    order: [['createdAt', 'DESC']]
  });
};

export const getGymActivePlansRepository = async (gymId, branchId = null) => {
  return await Plan.findAll({
    where: {
      gymId,
      ...(branchId ? { branchId: Number(branchId) } : {}),
      isActive: true
    },
    attributes: ['id', 'name', 'planType', 'validity', 'price'],
    order: [['price', 'ASC']]
  });
};

/**
 * Search members belonging to a gym/branch by name, phone, or ID
 */
export const searchMembersForAttendanceRepository = async (gymId, query, branchId = null) => {
  const userWhere = { isDeleted: false };

  if (query && query.trim()) {
    const term = `%${query.trim()}%`;
    const numericTerm = query.trim().replace(/^m/i, '');
    const orConditions = [
      { name: { [Op.iLike]: term } },
      { phone: { [Op.iLike]: term } },
      { email: { [Op.iLike]: term } }
    ];
    if (numericTerm && !isNaN(Number(numericTerm))) {
      orConditions.push({ id: Number(numericTerm) });
    }
    userWhere[Op.or] = orConditions;
  }

  // If scoped to a concrete branch, restrict searchable users to those enrolled in that branch
  let branchUserIds = null;
  if (branchId) {
    const branchMembers = await GymUser.findAll({
      where: { gymId: Number(gymId), branchId: Number(branchId), status: 'active' },
      attributes: ['userId'],
      raw: true
    });
    branchUserIds = branchMembers.map(m => m.userId);
    if (branchUserIds.length === 0) return [];
    userWhere.id = userWhere.id ? { [Op.and]: [userWhere.id, { [Op.in]: branchUserIds }] } : { [Op.in]: branchUserIds };
  }

  // Find users having active plan or mapping in this gym/branch
  const users = await User.findAll({
    where: userWhere,
    attributes: ['id', 'name', 'phone', 'email', 'profile_picture', 'createdAt'],
    include: [
      {
        model: UserPlan,
        as: 'userPlans',
        where: {
          gymId,
          ...(branchId ? { branchId: Number(branchId) } : {})
        },
        required: false,
        include: [{ model: Plan, as: 'plan', attributes: ['id', 'name', 'planType', 'validity'] }]
      }
    ],
    limit: 20
  });

  return users;
};

/**
 * Get attendance scan counts and stats for a member in a gym
 */
export const getMemberScanStatsRepository = async (userId, gymId, todayDateStr, startOfMonthStr, endOfMonthStr, branchId = null) => {
  const branchCond = branchId ? { branchId: Number(branchId) } : {};

  // Today count
  const todayCount = await MemberAttendance.count({
    where: {
      userId,
      clientId: gymId,
      ...branchCond,
      attendanceDate: todayDateStr
    }
  });

  // Month count
  const monthCount = await MemberAttendance.count({
    where: {
      userId,
      clientId: gymId,
      ...branchCond,
      attendanceDate: {
        [Op.between]: [startOfMonthStr, endOfMonthStr]
      }
    }
  });

  // Last check-in
  const lastAttendance = await MemberAttendance.findOne({
    where: {
      userId,
      clientId: gymId,
      ...branchCond
    },
    order: [['attendanceDate', 'DESC'], ['checkInAt', 'DESC']]
  });

  return {
    todayCount,
    monthCount,
    lastAttendance
  };
};

/**
 * Upsert or create manual attendance entry
 */
export const markManualAttendanceRepository = async ({
  gymId,
  branchId = null,
  userId,
  attendanceDate,
  checkInAt,
  attendanceMethod = 'Manual',
  attendanceStatus = 'present',
  markedBy,
  remarks
}) => {
  const existing = await MemberAttendance.findOne({
    where: {
      clientId: gymId,
      userId,
      attendanceDate
    }
  });

  if (existing) {
    existing.checkInAt = checkInAt || existing.checkInAt;
    existing.attendanceMethod = attendanceMethod;
    existing.attendanceStatus = attendanceStatus;
    existing.markedBy = markedBy || existing.markedBy;
    if (branchId && !existing.branchId) existing.branchId = Number(branchId);
    if (remarks !== undefined) existing.remarks = remarks;
    await existing.save();
    return { record: existing, isNew: false };
  }

  const created = await MemberAttendance.create({
    clientId: gymId,
    branchId: branchId ? Number(branchId) : null,
    userId,
    attendanceDate,
    checkInAt: checkInAt || new Date(),
    attendanceMethod,
    attendanceStatus,
    markedBy,
    remarks: remarks || null
  });

  return { record: created, isNew: true };
};

/**
 * Fetch or initialize branch/gym attendance settings
 */
export const getOrInitAttendanceSettingsRepository = async (gymId, branchId = null) => {
  const whereClause = branchId ? { gymId, branchId: Number(branchId) } : { gymId };
  let settings = await AttendanceSettings.findOne({ where: whereClause, order: [['id', 'ASC']] });

  if (!settings) {
    settings = await AttendanceSettings.create({
      gymId,
      branchId: branchId ? Number(branchId) : null,
      timezone: 'Asia/Kolkata',
      openingTime: '06:00',
      closingTime: '23:00',
      restrictCheckinToWorkingHours: true,
      qrEnabled: true,
      qrValidScope: 'this_branch',
      preventMultipleOpenSessions: true,
      autoCheckOut: false,
      autoCheckOutHours: 2,
      showSuccessMessage: true,
      defaultAttendanceMethod: 'Manual',
      defaultAttendanceStatus: 'present',
      requireActiveMembership: true,
      lateAfterMinutes: 15,
      allowManualPastDate: true,
      maxManualBackdateDays: 3,
      requireManualRemarks: false,
      notifyMemberOnCheckin: true,
      sendDailySummary: false,
      notifyAdminOnException: true
    });
  }

  return settings;
};

/**
 * Update attendance settings and record audit history
 */
export const updateAttendanceSettingsRepository = async (gymId, updateData, changedBy, branchId = null) => {
  const settings = await getOrInitAttendanceSettingsRepository(gymId, branchId);
  const oldValues = settings.toJSON();

  const allowed = [
    'openingTime',
    'closingTime',
    'restrictCheckinToWorkingHours',
    'qrEnabled',
    'qrValidScope',
    'qrSecretKey',
    'preventMultipleOpenSessions',
    'autoCheckOut',
    'autoCheckOutHours',
    'showSuccessMessage',
    'showMemberProfileOnCheckin',
    'defaultAttendanceMethod',
    'defaultAttendanceStatus',
    'requireActiveMembership',
    'lateAfterMinutes',
    'allowManualPastDate',
    'maxManualBackdateDays',
    'requireManualRemarks',
    'notifyMemberOnCheckin',
    'sendDailySummary',
    'notifyAdminOnException'
  ];

  const changesSummary = [];
  allowed.forEach(field => {
    if (updateData[field] !== undefined && updateData[field] !== settings[field]) {
      changesSummary.push(`Updated ${field}`);
      settings[field] = updateData[field];
    }
  });

  if (changedBy) {
    settings.updatedBy = changedBy;
  }

  await settings.save();

  if (changesSummary.length > 0) {
    const actionText = changesSummary.length > 2
      ? `${changesSummary.slice(0, 2).join(', ')} +${changesSummary.length - 2} more`
      : changesSummary.join(', ');

    await AttendanceSettingsHistory.create({
      gymId,
      branchId: branchId ? Number(branchId) : null,
      settingsId: settings.id,
      changedBy: changedBy || 1,
      action: actionText.slice(0, 255),
      oldValues,
      newValues: settings.toJSON()
    });
  }

  return settings;
};

/**
 * Fetch settings change history
 */
export const getAttendanceSettingsHistoryRepository = async (gymId, limit = 10, branchId = null) => {
  return await AttendanceSettingsHistory.findAll({
    where: {
      gymId,
      ...(branchId ? { branchId: Number(branchId) } : {})
    },
    order: [['created_at', 'DESC']],
    limit
  });
};

import * as attendanceRepo from '../repositories/attendanceRepository.js';
import { generateAttendanceQrToken } from '../utils/qrTokenHelper.js';
import { Op } from 'sequelize';
import { Gym, GymUser, GymBranchMaster, User, MemberAttendance, UserPlan, Plan } from '../models/index.js';
import ErrorHandler from '../middlewares/errorMiddlewares.js';
import crypto from 'crypto';

const formatTime = (dateObj) => {
  if (!dateObj) return null;
  const d = new Date(dateObj);
  if (isNaN(d.getTime())) return null;
  return d.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata'
  });
};

const formatDate = (dateStr) => {
  if (!dateStr) return null;
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata'
  });
};

const formatMethod = (method) => {
  if (!method) return 'App (QR)';
  const lower = method.toLowerCase();
  if (lower === 'qr' || lower === 'app (qr)') return 'App (QR)';
  if (lower === 'manual') return 'Manual';
  if (lower === 'device') return 'Biometric';
  if (lower === 'admin') return 'Admin Portal';
  return method;
};

const formatStatus = (status, checkOutAt) => {
  if (!status) return checkOutAt ? 'Checked Out' : 'Checked In';
  const lower = status.toLowerCase();
  if (lower === 'present') return checkOutAt ? 'Checked Out' : 'Checked In';
  if (lower === 'late') return 'Late';
  if (lower === 'excused') return 'Excused';
  return status;
};

export const fetchAttendanceHistoryService = async (queryParams) => {
  const { clientId, branchId = null, startDate, endDate, planId, page = 1, limit = 10 } = queryParams;

  const [stats, { count, rows }] = await Promise.all([
    attendanceRepo.getAttendanceStatsRepository(clientId, startDate, endDate, branchId),
    attendanceRepo.getAttendanceHistoryRepository(queryParams)
  ]);

  // Enrich each row with member active plan & scan count
  const enrichedRecords = await Promise.all(rows.map(async (row, index) => {
    const userPlan = await attendanceRepo.getActiveUserPlanForMember(row.userId, clientId);
    
    // Filter by planId if passed
    if (planId && planId !== 'all' && Number(userPlan?.planId) !== Number(planId)) {
      return null;
    }

    const planName = userPlan?.plan?.name || userPlan?.metadata?.planName || 'General Membership';
    const planExpiryDate = userPlan?.maxExpiryDate || null;
    const planValidityFormatted = planExpiryDate ? `Valid till ${formatDate(planExpiryDate)}` : 'Active';

    // Formatted Member ID (e.g. M001, M002)
    const formattedMemberId = `M${String(row.userId).padStart(3, '0')}`;

    return {
      id: row.id,
      memberId: formattedMemberId,
      userId: row.userId,
      memberName: row.user?.name || 'Member',
      memberPhone: row.user?.phone || 'N/A',
      avatarUrl: row.user?.profile_picture?.url || row.user?.profile_picture || null,
      plan: {
        id: userPlan?.planId || null,
        name: planName,
        validityText: planValidityFormatted,
        expiryDate: planExpiryDate
      },
      date: formatDate(row.attendanceDate),
      rawDate: row.attendanceDate,
      checkInTime: formatTime(row.checkInAt),
      checkOutTime: formatTime(row.checkOutAt),
      branchId: row.branchId || null,
      branchName: row.branch?.branchName || null,
      branchCode: row.branch?.branchCode || null,
      scanCountToday: 1,
      status: formatStatus(row.attendanceStatus, row.checkOutAt),
      method: formatMethod(row.attendanceMethod),
      remarks: row.remarks,
      markedBy: row.marker?.name || 'Self (Member App)'
    };
  }));

  const validRecords = enrichedRecords.filter(Boolean);

  return {
    stats,
    pagination: {
      totalRecords: count,
      currentPage: Number(page),
      totalPages: Math.ceil(count / Number(limit)) || 1,
      limit: Number(limit)
    },
    records: validRecords
  };
};

export const fetchAttendanceFilterOptionsService = async (gymId, branchId = null) => {
  const plans = await attendanceRepo.getGymActivePlansRepository(gymId, branchId);
  return {
    reportTypes: [
      { id: 'daily', name: 'Daily Report' },
      { id: 'weekly', name: 'Weekly Report' },
      { id: 'monthly', name: 'Monthly Report' },
      { id: 'custom', name: 'Custom Range' }
    ],
    plans: [
      { id: 'all', name: 'All Plans' },
      ...plans.map(p => ({
        id: p.id,
        name: p.name,
        planType: p.planType,
        validity: p.validity
      }))
    ],
    statuses: [
      { id: 'all', name: 'All Status' },
      { id: 'present', name: 'Checked In / Present' },
      { id: 'late', name: 'Late' },
      { id: 'excused', name: 'Excused' }
    ],
    methods: [
      { id: 'all', name: 'All Methods' },
      { id: 'qr', name: 'App (QR)' },
      { id: 'manual', name: 'Manual' },
      { id: 'admin', name: 'Admin' },
      { id: 'device', name: 'Device' }
    ]
  };
};

/**
 * 7. FETCH COMPLETE ATTENDANCE REPORT DASHBOARD VIA POSTGRES FUNCTION
 */
export const fetchAttendanceReportDashboardService = async (params) => {
  const reportData = await attendanceRepo.executeAttendanceReportFunctionRepository(params);
  if (!reportData) {
    throw new Error('Failed to generate attendance report');
  }
  return reportData;
};

export const fetchAttendanceRecordDetailService = async (attendanceId, clientId) => {
  const record = await attendanceRepo.getAttendanceRecordDetailRepository(attendanceId, clientId);
  if (!record) return null;

  const userPlan = await attendanceRepo.getActiveUserPlanForMember(record.userId, clientId);
  const now = new Date();
  const expiryDate = userPlan?.maxExpiryDate ? new Date(userPlan.maxExpiryDate) : null;
  const daysLeft = expiryDate ? Math.max(0, Math.ceil((expiryDate - now) / (1000 * 60 * 60 * 24))) : 0;

  const formattedMemberId = `M${String(record.userId).padStart(3, '0')}`;

  return {
    member: {
      userId: record.userId,
      memberId: formattedMemberId,
      name: record.user?.name || 'Member',
      phone: record.user?.phone || 'N/A',
      email: record.user?.email || null,
      avatarUrl: record.user?.profile_picture?.url || record.user?.profile_picture || null,
      membershipStatus: !userPlan?.isExpired ? 'Active Member' : 'Expired Member',
      planName: userPlan?.plan?.name || userPlan?.metadata?.planName || 'General Plan',
      validTill: expiryDate ? formatDate(expiryDate) : 'N/A',
      daysLeft
    },
    attendance: {
      id: record.id,
      date: formatDate(record.attendanceDate),
      rawDate: record.attendanceDate,
      checkInTime: formatTime(record.checkInAt),
      checkOutTime: formatTime(record.checkOutAt),
      scanCountToday: 1,
      status: formatStatus(record.attendanceStatus, record.checkOutAt),
      method: formatMethod(record.attendanceMethod),
      markedBy: record.marker?.name || 'Self (Member App)',
      remarks: record.remarks
    }
  };
};

export const exportAttendanceReportService = async (queryParams) => {
  // Fetch up to 5000 records for the requested period
  const historyData = await fetchAttendanceHistoryService({
    ...queryParams,
    page: 1,
    limit: 5000
  });

  const csvRows = [];
  csvRows.push(['#', 'Member ID', 'Member Name', 'Phone', 'Plan', 'Date', 'Check-In Time', 'Check-Out Time', 'Status', 'Method', 'Marked By'].join(','));

  historyData.records.forEach((rec, idx) => {
    const row = [
      idx + 1,
      `"${rec.memberId}"`,
      `"${rec.memberName.replace(/"/g, '""')}"`,
      `"${rec.memberPhone}"`,
      `"${rec.plan.name.replace(/"/g, '""')}"`,
      `"${rec.date}"`,
      `"${rec.checkInTime || '-'}"`,
      `"${rec.checkOutTime || '-'}"`,
      `"${rec.status}"`,
      `"${rec.method}"`,
      `"${rec.markedBy}"`
    ];
    csvRows.push(row.join(','));
  });

  return csvRows.join('\n');
};

/**
 * 5. SEARCH MEMBERS WITH ATTENDANCE STATS FOR MANUAL ATTENDANCE PAGE
 */
export const searchMembersForManualAttendanceService = async (gymId, query, branchId = null) => {
  const users = await attendanceRepo.searchMembersForAttendanceRepository(gymId, query, branchId);

  const now = new Date();
  const todayDateStr = now.toISOString().split('T')[0];
  const startOfMonthStr = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().split('T')[0];
  const endOfMonthStr = new Date(now.getFullYear(), now.getMonth() + 1, 0).toISOString().split('T')[0];

  const results = await Promise.all(users.map(async (user) => {
    // Latest active plan
    const userPlan = (user.userPlans || []).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0] || null;

    // Scan stats
    const stats = await attendanceRepo.getMemberScanStatsRepository(
      user.id,
      gymId,
      todayDateStr,
      startOfMonthStr,
      endOfMonthStr,
      branchId
    );

    const expiryDate = userPlan?.maxExpiryDate ? new Date(userPlan.maxExpiryDate) : null;
    const daysLeft = expiryDate ? Math.max(0, Math.ceil((expiryDate - now) / (1000 * 60 * 60 * 24))) : 0;
    const isPlanActive = userPlan && !userPlan.isExpired && (!expiryDate || expiryDate >= now);

    return {
      userId: user.id,
      memberId: `M${String(user.id).padStart(3, '0')}`,
      name: user.name,
      phone: user.phone || 'N/A',
      email: user.email || '',
      avatarUrl: user.profile_picture?.url || user.profile_picture || null,
      status: isPlanActive ? 'Active' : 'Inactive',
      memberStatusBadge: isPlanActive ? 'Active Member' : 'Inactive Member',
      joiningDate: formatDate(user.createdAt),
      plan: {
        id: userPlan?.planId || null,
        name: userPlan?.plan?.name || userPlan?.metadata?.planName || 'No Active Plan',
        membershipType: userPlan?.plan?.planType ? (userPlan.plan.planType.charAt(0).toUpperCase() + userPlan.plan.planType.slice(1)) : 'Monthly',
        validityDate: expiryDate ? formatDate(expiryDate) : 'N/A',
        validityText: expiryDate ? `${formatDate(expiryDate)} (${daysLeft} days left)` : 'N/A',
        daysLeft
      },
      stats: {
        scanCountToday: stats.todayCount,
        totalScansThisMonth: stats.monthCount,
        lastCheckInDate: stats.lastAttendance ? formatDate(stats.lastAttendance.attendanceDate) : 'Never',
        lastScanTime: stats.lastAttendance?.checkInAt ? formatTime(stats.lastAttendance.checkInAt) : 'Never'
      }
    };
  }));

  return results;
};

/**
 * 6. MARK MANUAL ATTENDANCE SERVICE
 */
export const addManualAttendanceService = async ({
  gymId,
  branchId = null,
  memberId,
  userId,
  attendanceDate,
  attendanceTime,
  method = 'Manual',
  status = 'present',
  remarks,
  markedBy
}) => {
  // Resolve numeric userId
  let effectiveUserId = userId;
  if (!effectiveUserId && memberId) {
    const rawNum = String(memberId).trim().replace(/^m/i, '');
    if (!isNaN(Number(rawNum))) {
      effectiveUserId = Number(rawNum);
    }
  }

  if (!effectiveUserId) {
    throw new Error('Valid member ID or userId is required');
  }

  // STRICT HOME-BRANCH CHECK-IN ENFORCEMENT (Manual Desk Check-In)
  if (branchId) {
    const homeGymUser = await GymUser.findOne({
      where: { userId: Number(effectiveUserId), gymId: Number(gymId) },
      include: [{ model: GymBranchMaster, as: 'branch', attributes: ['id', 'branchCode', 'branchName'], required: false }]
    });
    if (homeGymUser?.branchId && Number(homeGymUser.branchId) !== Number(branchId)) {
      const targetBranch = await GymBranchMaster.findByPk(Number(branchId));
      const homeName = homeGymUser.branch?.branchName || `Branch #${homeGymUser.branchId}`;
      const targetName = targetBranch?.branchName || `Branch #${branchId}`;
      throw new ErrorHandler(
        `Check-in denied: Member belongs to "${homeName}" and cannot sign in at "${targetName}". Transfer the member first.`,
        403
      );
    }
  }

  // Parse attendance date
  let resolvedDateStr = attendanceDate;
  if (!resolvedDateStr) {
    resolvedDateStr = new Date().toISOString().split('T')[0];
  } else {
    // If date string contains full timestamp or readable format, convert to YYYY-MM-DD
    const d = new Date(resolvedDateStr);
    if (!isNaN(d.getTime())) {
      resolvedDateStr = d.toISOString().split('T')[0];
    }
  }

  // Parse check-in datetime
  let checkInAt = new Date();
  if (attendanceTime) {
    // Support formats like "09:15 AM", "09:15", "14:30"
    const timeMatch = attendanceTime.match(/(\d{1,2}):(\d{2})(?:\s*(AM|PM))?/i);
    if (timeMatch) {
      let hours = parseInt(timeMatch[1], 10);
      const minutes = parseInt(timeMatch[2], 10);
      const meridian = timeMatch[3];

      if (meridian) {
        if (meridian.toUpperCase() === 'PM' && hours < 12) hours += 12;
        if (meridian.toUpperCase() === 'AM' && hours === 12) hours = 0;
      }

      checkInAt = new Date(`${resolvedDateStr}T${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:00`);
      if (isNaN(checkInAt.getTime())) {
        checkInAt = new Date();
      }
    }
  }

  const { record, isNew } = await attendanceRepo.markManualAttendanceRepository({
    gymId,
    branchId,
    userId: effectiveUserId,
    attendanceDate: resolvedDateStr,
    checkInAt,
    attendanceMethod: method || 'Manual',
    attendanceStatus: status || 'present',
    markedBy,
    remarks: remarks || null
  });

  // Fetch updated member scan stats for instant response
  const now = new Date();
  const startOfMonthStr = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().split('T')[0];
  const endOfMonthStr = new Date(now.getFullYear(), now.getMonth() + 1, 0).toISOString().split('T')[0];
  const updatedStats = await attendanceRepo.getMemberScanStatsRepository(
    effectiveUserId,
    gymId,
    resolvedDateStr,
    startOfMonthStr,
    endOfMonthStr,
    branchId
  );

  return {
    isNew,
    record: {
      id: record.id,
      branchId: record.branchId || branchId || null,
      attendanceDate: record.attendanceDate,
      checkInTime: formatTime(record.checkInAt),
      method: record.attendanceMethod,
      status: record.attendanceStatus,
      remarks: record.remarks
    },
    updatedStats: {
      scanCountToday: updatedStats.todayCount,
      totalScansThisMonth: updatedStats.monthCount,
      lastCheckInDate: formatDate(record.attendanceDate),
      lastScanTime: formatTime(record.checkInAt)
    }
  };
};

/**
 * 8. GET ATTENDANCE SETTINGS & LIVE QR FOR GYM / BRANCH
 */
export const getGymAttendanceSettingsService = async (gymId, branchId = null) => {
  const settings = await attendanceRepo.getOrInitAttendanceSettingsRepository(gymId, branchId);
  const history = await attendanceRepo.getAttendanceSettingsHistoryRepository(gymId, 5, branchId);
  const gym = await Gym.findByPk(gymId, { attributes: ['id', 'name', 'address'] });
  const branch = branchId ? await GymBranchMaster.findByPk(Number(branchId), { attributes: ['id', 'branchCode', 'branchName', 'address'] }) : null;

  // Generate live rotating dynamic QR token and static QR payload (scoped to branchId when present)
  const dynamicToken = generateAttendanceQrToken(gymId, 'dynamic', settings.qrSecretKey || '', branchId);
  const staticToken = generateAttendanceQrToken(gymId, 'static', settings.qrSecretKey || '', branchId);

  // Enrich history with user name
  const enrichedHistory = await Promise.all(history.map(async (h, idx) => {
    const user = await User.findByPk(h.changedBy, { attributes: ['name', 'role'] });
    const initials = (user?.name || 'Admin').split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase();
    return {
      id: h.id,
      changedBy: user?.name || 'Admin',
      role: user?.role || 'Admin',
      initials,
      action: h.action,
      dateFormatted: formatDate(h.created_at) + ', ' + formatTime(h.created_at)
    };
  }));

  return {
    settings: {
      id: settings.id,
      gymId: settings.gymId,
      branchId: settings.branchId || branchId || null,
      branchName: branch?.branchName || null,
      branchCode: branch?.branchCode || null,
      gymName: gym?.name || branch?.branchName || 'Gym',
      openingTime: settings.openingTime ? String(settings.openingTime).slice(0, 5) : '06:00',
      closingTime: settings.closingTime ? String(settings.closingTime).slice(0, 5) : '23:00',
      restrictCheckinToWorkingHours: settings.restrictCheckinToWorkingHours,
      qrEnabled: settings.qrEnabled,
      qrValidScope: settings.qrValidScope,
      preventMultipleOpenSessions: settings.preventMultipleOpenSessions,
      autoCheckOut: settings.autoCheckOut,
      autoCheckOutHours: settings.autoCheckOutHours,
      showSuccessMessage: settings.showSuccessMessage,
      showMemberProfileOnCheckin: Boolean(settings.showMemberProfileOnCheckin),
      defaultAttendanceMethod: settings.defaultAttendanceMethod,
      defaultAttendanceStatus: settings.defaultAttendanceStatus,
      requireActiveMembership: settings.requireActiveMembership,
      lateAfterMinutes: settings.lateAfterMinutes,
      allowManualPastDate: settings.allowManualPastDate,
      maxManualBackdateDays: settings.maxManualBackdateDays,
      requireManualRemarks: settings.requireManualRemarks,
      notifyMemberOnCheckin: settings.notifyMemberOnCheckin,
      sendDailySummary: settings.sendDailySummary,
      notifyAdminOnException: settings.notifyAdminOnException,
      updatedAtFormatted: formatDate(settings.updated_at) + ', ' + formatTime(settings.updated_at)
    },
    qrCode: {
      status: settings.qrEnabled ? 'Active' : 'Disabled',
      dynamicToken,
      staticToken,
      qrPayload: dynamicToken,
      refreshIntervalSeconds: 60,
      branchId: branch?.id || branchId || null,
      branchName: branch?.branchName || null,
      branchCode: branch?.branchCode || null,
      gymName: gym?.name || branch?.branchName || 'Gym'
    },
    history: enrichedHistory
  };
};

/**
 * 9. UPDATE ATTENDANCE SETTINGS
 */
export const updateGymAttendanceSettingsService = async (gymId, updateData, userId, branchId = null) => {
  await attendanceRepo.updateAttendanceSettingsRepository(gymId, updateData, userId, branchId);
  return await getGymAttendanceSettingsService(gymId, branchId);
};

/**
 * 10. REGENERATE QR CODE SECRET
 */
export const regenerateGymQrCodeService = async (gymId, userId, branchId = null) => {
  const newSecret = crypto.randomBytes(16).toString('hex');
  await attendanceRepo.updateAttendanceSettingsRepository(gymId, { qrSecretKey: newSecret }, userId, branchId);
  return await getGymAttendanceSettingsService(gymId, branchId);
};

/**
 * 11. GET RECENT CHECK-INS FOR LIVE DASHBOARD POPUP QUEUE
 */
export const getRecentCheckInsService = async (gymId, sinceIso = null, branchId = null) => {
  const settings = await attendanceRepo.getOrInitAttendanceSettingsRepository(gymId, branchId);
  const serverTime = new Date().toISOString();

  if (!settings?.showMemberProfileOnCheckin) {
    return {
      enabled: false,
      serverTime,
      checkIns: []
    };
  }

  const parsedSince = sinceIso ? new Date(sinceIso) : null;
  const sinceDate = parsedSince && !isNaN(parsedSince.getTime())
    ? parsedSince
    : new Date(Date.now() - 15000);

  const where = {
    clientId: Number(gymId),
    checkInAt: { [Op.gt]: sinceDate }
  };
  if (branchId) {
    where.branchId = Number(branchId);
  }

  const records = await MemberAttendance.findAll({
    where,
    include: [
      {
        model: User,
        as: 'user',
        attributes: ['id', 'name', 'email', 'phone', 'profile_picture', 'address']
      },
      {
        model: GymBranchMaster,
        as: 'branch',
        attributes: ['id', 'branchName', 'branchCode']
      }
    ],
    order: [['checkInAt', 'ASC']],
    limit: 20
  });

  if (!records.length) {
    return {
      enabled: true,
      serverTime,
      checkIns: []
    };
  }

  const userIds = [...new Set(records.map(r => r.userId).filter(Boolean))];
  const plans = await UserPlan.findAll({
    where: {
      userId: { [Op.in]: userIds },
      gymId: Number(gymId),
      isExpired: false
    },
    include: [{ model: Plan, as: 'plan', attributes: ['id', 'name'] }],
    order: [['createdAt', 'DESC']]
  });

  const planByUser = new Map();
  plans.forEach((p) => {
    if (!planByUser.has(p.userId)) {
      planByUser.set(p.userId, p);
    }
  });

  const checkIns = records.map((rec) => {
    const member = rec.user;
    const pic = member?.profile_picture;
    const profileImage = typeof pic === 'string' ? pic : (pic?.url || pic?.secure_url || null);
    const activePlan = planByUser.get(rec.userId);
    const remainingDays = activePlan
      ? Math.max(0, Number(activePlan.totalDays || 0) - Number(activePlan.usedDays || 0))
      : null;

    return {
      attendanceId: rec.id,
      userId: rec.userId,
      name: member?.name || 'Member',
      email: member?.email || '',
      phone: member?.phone || '',
      address: member?.address || '',
      profileImage,
      planName: activePlan?.plan?.name || null,
      remainingDays,
      maxExpiryDate: activePlan?.maxExpiryDate || null,
      branchId: rec.branchId || null,
      branchName: rec.branch?.branchName || null,
      checkInAt: rec.checkInAt,
      checkInTimeFormatted: formatTime(rec.checkInAt),
      status: rec.attendanceStatus || 'present',
      method: formatMethod(rec.attendanceMethod)
    };
  });

  return {
    enabled: true,
    serverTime,
    checkIns
  };
};

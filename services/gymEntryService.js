import {
  findActiveUserPlan,
  findDailyAttendance,
  findActiveCheckIn,
  createAttendance,
  findAttendanceByDate,
  findActiveAttendees,
  findUserAttendanceCount,
  findUserById,
  findGymById,
  findAllGyms,
  findOrCreateWalletTransaction,
  incrementUserWalletBalance,
  findGymAttendanceSettings,
  findMemberHomeGymUser,
  findBranchById
} from '../repositories/gymEntryRepository.js';
import { verifyAttendanceQrToken, peekAttendanceQrTokenMeta } from '../utils/qrTokenHelper.js';
import ErrorHandler from '../middlewares/errorMiddlewares.js';
import memberPlanLifecycleService from './memberPlanLifecycleService.js';
import { emitMemberCheckIn } from '../websocket/socket.server.js';

export const updateGymLog = async (userId, didWorkoutToday, gymId, userPlanId, currentDate = new Date()) => {
  // Maintained for backward compatibility: log daily attendance
  const today = (currentDate instanceof Date ? currentDate : new Date(currentDate)).toISOString().split("T")[0];
  let attendance = await findDailyAttendance(gymId, today, userId);
  if (!attendance && didWorkoutToday) {
    attendance = await createAttendance({
      clientId: gymId,
      userId,
      attendanceDate: today,
      checkInAt: currentDate,
      attendanceMethod: 'manual',
      attendanceStatus: 'present'
    });
  }
  return attendance;
};

export const processQrCheckIn = async (userId, userPlanId, options = {}) => {
  const currentDate = new Date();
  const checkInTime = currentDate;
  const today = currentDate.toISOString().split("T")[0];
  const { qrToken, gymId: overrideGymId, branchId: overrideBranchId } = options;

  let targetGymId = overrideGymId ? Number(overrideGymId) : null;
  let targetBranchId = overrideBranchId && !isNaN(Number(overrideBranchId)) ? Number(overrideBranchId) : null;

  // 1. DYNAMIC QR VERIFICATION (if qrToken provided)
  if (qrToken) {
    const tokenMeta = peekAttendanceQrTokenMeta(qrToken);
    if (!targetGymId && tokenMeta.gymId) {
      targetGymId = tokenMeta.gymId;
    }
    if (!targetBranchId && tokenMeta.branchId) {
      targetBranchId = tokenMeta.branchId;
    }

    let settingsForSecret = null;
    if (targetGymId) {
      settingsForSecret = await findGymAttendanceSettings(targetGymId, targetBranchId);
    }

    const verification = verifyAttendanceQrToken(
      qrToken,
      settingsForSecret?.qrSecretKey || '',
      90 // 90 seconds dynamic window
    );

    if (!verification.valid) {
      throw new Error(verification.error || "Invalid or expired QR code");
    }

    if (verification.gymId) {
      targetGymId = verification.gymId;
    }
    if (verification.branchId) {
      targetBranchId = verification.branchId;
    }
  }

  // 2. ACTIVE PLAN RESOLUTION (activate any due scheduled plan change first)
  await memberPlanLifecycleService
    .activateDueScheduledPlans({ memberId: userId, gymId: targetGymId || undefined })
    .catch(() => {});
  const userPlan = await findActiveUserPlan(userPlanId, userId, checkInTime);
  const resolvedGymId = targetGymId || userPlan?.gymId;

  if (!resolvedGymId) {
    throw new Error("Unable to identify gym for check-in");
  }

  // 2B. STRICT HOME-BRANCH CHECK-IN ENFORCEMENT (Member of Branch A cannot check in at Branch B)
  const homeGymUser = await findMemberHomeGymUser(userId, resolvedGymId);
  const memberHomeBranchId = homeGymUser?.branchId ? Number(homeGymUser.branchId) : (userPlan?.branchId ? Number(userPlan.branchId) : null);

  if (targetBranchId && memberHomeBranchId && Number(targetBranchId) !== Number(memberHomeBranchId)) {
    const targetBranch = await findBranchById(targetBranchId);
    const homeBranchName = homeGymUser?.branch?.branchName || `Branch #${memberHomeBranchId}`;
    const targetBranchName = targetBranch?.branchName || `Branch #${targetBranchId}`;
    throw new ErrorHandler(
      `Access denied: Your membership belongs to "${homeBranchName}". You cannot sign in at "${targetBranchName}".`,
      403
    );
  }

  const effectiveBranchId = targetBranchId || memberHomeBranchId || null;
  const activeBranchInfo = effectiveBranchId ? await findBranchById(effectiveBranchId) : null;

  // 3. FETCH ATTENDANCE SETTINGS & RULES (Branch-specific first, fallback to gym default)
  const settings = await findGymAttendanceSettings(resolvedGymId, effectiveBranchId);

  if (settings) {
    // Rule: QR Enabled Toggle
    if (settings.qrEnabled === false) {
      throw new Error("QR check-in is currently disabled for this gym. Please contact gym desk.");
    }

    // Rule: Working Hours Restriction
    if (settings.restrictCheckinToWorkingHours && settings.openingTime && settings.closingTime) {
      const nowTimeStr = checkInTime.toLocaleTimeString('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        timeZone: settings.timezone || 'Asia/Kolkata'
      });
      const openStr = String(settings.openingTime).slice(0, 5);
      const closeStr = String(settings.closingTime).slice(0, 5);

      if (nowTimeStr < openStr || nowTimeStr > closeStr) {
        throw new Error(`Gym is currently closed. Check-in is only allowed between ${openStr} and ${closeStr}.`);
      }
    }

    // Rule: Require Active Membership Validation
    if (settings.requireActiveMembership) {
      if (!userPlan || userPlan.isExpired || (userPlan.maxExpiryDate && new Date(userPlan.maxExpiryDate) < checkInTime)) {
        throw new Error("Active membership is required to check in.");
      }
    }

    // Rule: Prevent Multiple Open Sessions
    if (settings.preventMultipleOpenSessions) {
      const activeCheckIn = await findActiveCheckIn(resolvedGymId, today, userId);
      if (activeCheckIn) {
        throw new Error("You already have an active check-in session. Please check out first.");
      }
    }
  }

  if (!userPlan && !settings?.requireActiveMembership === false) {
    throw new Error("No active plan found");
  }

  // Check duplicate check-in today if preventMultipleOpenSessions not explicitly disabled
  const existingToday = await findDailyAttendance(resolvedGymId, today, userId);
  if (existingToday && existingToday.checkInAt && !existingToday.checkOutAt) {
    throw new Error("User already checked in the gym (duplicate request)");
  }

  if (userPlan) {
    userPlan.usedDays += 1;
    if (
      userPlan.usedDays >= userPlan.totalDays ||
      currentDate > userPlan.maxExpiryDate
    ) {
      userPlan.isExpired = true;
    }
    await userPlan.save();
  }

  // Auto Check-out calculation
  let durationHours = userPlan?.planDuration || 2;
  if (settings?.autoCheckOut && settings.autoCheckOutHours) {
    durationHours = settings.autoCheckOutHours;
  }
  const checkOutTime = new Date(
    checkInTime.getTime() + durationHours * 60 * 60 * 1000
  );

  // Late Status Calculation
  let attendanceStatus = 'present';
  if (settings?.lateAfterMinutes && settings.openingTime) {
    const [openH, openM] = String(settings.openingTime).split(':').map(Number);
    const openingTimestamp = new Date(checkInTime);
    openingTimestamp.setHours(openH, openM, 0, 0);
    const diffMinutes = Math.floor((checkInTime - openingTimestamp) / (1000 * 60));
    if (diffMinutes > settings.lateAfterMinutes) {
      attendanceStatus = 'late';
    }
  }

  let attendanceRecord;
  if (existingToday) {
    existingToday.checkInAt = checkInTime;
    existingToday.checkOutAt = null;
    existingToday.attendanceMethod = 'qr';
    existingToday.attendanceStatus = attendanceStatus;
    if (effectiveBranchId && !existingToday.branchId) {
      existingToday.branchId = effectiveBranchId;
    }
    await existingToday.save();
    attendanceRecord = existingToday;
  } else {
    attendanceRecord = await createAttendance({
      clientId: resolvedGymId,
      branchId: effectiveBranchId,
      userId,
      attendanceDate: today,
      checkInAt: checkInTime,
      attendanceMethod: 'qr',
      attendanceStatus,
      remarks: userPlan ? `Plan #${userPlan.id}` : 'General Entry'
    });
  }

  if (settings?.showMemberProfileOnCheckin) {
    try {
      const checkedInUser = await findUserById(userId);
      const pic = checkedInUser?.profile_picture;
      const profileImage = typeof pic === 'string' ? pic : (pic?.url || pic?.secure_url || null);
      emitMemberCheckIn(resolvedGymId, {
        attendanceId: attendanceRecord.id,
        userId,
        name: checkedInUser?.name || 'Member',
        email: checkedInUser?.email || '',
        phone: checkedInUser?.phone || '',
        profileImage,
        planName: userPlan?.plan?.name || userPlan?.planName || null,
        remainingDays: userPlan ? Math.max(0, userPlan.totalDays - userPlan.usedDays) : 0,
        maxExpiryDate: userPlan?.maxExpiryDate || null,
        branchId: effectiveBranchId,
        branchName: activeBranchInfo?.branchName || null,
        checkInAt: checkInTime.toISOString(),
        status: attendanceStatus,
        method: 'qr'
      });
    } catch (_) {
      // Non-fatal: do not block check-in response
    }
  }

  return {
    checkOutTime,
    remainingDays: userPlan ? Math.max(0, userPlan.totalDays - userPlan.usedDays) : 0,
    attendanceId: attendanceRecord.id,
    status: attendanceStatus,
    branchId: effectiveBranchId,
    branchName: activeBranchInfo?.branchName || null,
    showSuccessMessage: settings ? settings.showSuccessMessage : true
  };
};

export const processQrCheckOut = async (userId, gymId) => {
  const checkOutTime = new Date();
  const today = checkOutTime.toISOString().split("T")[0];

  const attendance = await findActiveCheckIn(gymId, today, userId);
  if (!attendance) {
    throw new Error("No active check-ins found for this gym on the given date.");
  }

  attendance.checkOutAt = checkOutTime;
  await attendance.save();
  return attendance;
};

const calculateStreak = (userGym, currentDate = new Date()) => {
  const arr = userGym.dateArray;
  const startingDate = new Date(userGym.startingDate);
  const msInDay = 1000 * 60 * 60 * 24;

  const start = new Date(startingDate.setHours(0, 0, 0, 0));
  let lastWorkoutIndex;

  if (currentDate) {
    const curr = new Date(currentDate.setHours(0, 0, 0, 0));
    const diffInDays = Math.floor((curr - start) / msInDay);
    lastWorkoutIndex = diffInDays;
  } else {
    lastWorkoutIndex = arr.length - 1;
    while (lastWorkoutIndex >= 0 && arr[lastWorkoutIndex] === -1) {
      lastWorkoutIndex--;
    }
  }

  if (lastWorkoutIndex < 0) {
    userGym.currentStreak = 0;
    return;
  }

  const workoutDate = new Date(userGym.startingDate);
  workoutDate.setDate(workoutDate.getDate() + lastWorkoutIndex);
  const dayOfWeek = workoutDate.getDay();

  const daysSinceSunday = (dayOfWeek + 6) % 7;
  const weekStartIndex = Math.max(0, lastWorkoutIndex - daysSinceSunday);

  let thisWeekStreak = 0;
  for (let i = weekStartIndex; i <= lastWorkoutIndex; i++) {
    if (arr[i] === 1) thisWeekStreak++;
  }

  if (thisWeekStreak >= 4) {
    if (dayOfWeek === 0) {
      userGym.currentWeekStreak += 1;
      userGym.thisWeekStreak = 0;
    } else {
      userGym.thisWeekStreak = thisWeekStreak;
    }
    userGym.currentStreak = userGym.currentWeekStreak * 7 + userGym.thisWeekStreak;
  } else if (thisWeekStreak < 4) {
    if (dayOfWeek === 0) {
      userGym.currentStreak = 0;
      userGym.currentWeekStreak = 0;
      userGym.thisWeekStreak = 0;
    } else {
      userGym.thisWeekStreak = thisWeekStreak;
    }
    userGym.currentStreak = userGym.currentWeekStreak * 7 + userGym.thisWeekStreak;
  }
};

export const processStreak = async (userId) => {
  const currentDate = new Date();
  
  let currentLog = await findUserGymLog(userId);
  if (!currentLog) {
    return null;
  }

  const daysSinceStart = Math.floor(
    (currentDate - currentLog.startingDate) / (1000 * 60 * 60 * 24)
  );
  const currentIndex = daysSinceStart % 300;

  const updatedDateArray = [...currentLog.dateArray];
  for (let i = currentIndex - 1; i >= 0; i--) {
    if (updatedDateArray[i] === -1) {
      updatedDateArray[i] = 0;
    } else {
      break;
    }
  }

  currentLog.dateArray = updatedDateArray;
  currentLog.changed('dateArray', true);
  
  calculateStreak(currentLog, currentDate);
  await currentLog.save();

  return currentLog;
};

export const fetchYearlyGymHeatmap = async (userId) => {
  return await findUserGymLog(userId);
};

export const fetchGymRegisterByDate = async (gymId, dateParam) => {
  const targetDate = dateParam
    ? new Date(dateParam).toISOString().split("T")[0]
    : new Date().toISOString().split("T")[0];

  const attendances = await findAttendanceByDate(gymId, targetDate);
  const register = attendances.map(att => ({
    id: att.id,
    userId: att.userId,
    userName: att.user?.name || 'Member',
    photo: att.user?.profile_picture?.url || att.user?.profile_picture || null,
    contactNo: att.user?.phone || null,
    checkInTime: att.checkInAt,
    checkOutTimeReal: att.checkOutAt,
    attendanceMethod: att.attendanceMethod,
    attendanceStatus: att.attendanceStatus,
    remarks: att.remarks
  }));

  if (settings?.showMemberProfileOnCheckin) {
    try {
      const checkedInUser = await findUserById(userId);
      const pic = checkedInUser?.profile_picture;
      const profileImage = typeof pic === 'string' ? pic : (pic?.url || pic?.secure_url || null);
      emitMemberCheckIn(resolvedGymId, {
        attendanceId: attendanceRecord.id,
        userId,
        name: checkedInUser?.name || 'Member',
        email: checkedInUser?.email || '',
        phone: checkedInUser?.phone || '',
        profileImage,
        planName: userPlan?.plan?.name || userPlan?.planName || null,
        remainingDays: userPlan ? Math.max(0, userPlan.totalDays - userPlan.usedDays) : 0,
        maxExpiryDate: userPlan?.maxExpiryDate || null,
        branchId: effectiveBranchId,
        branchName: activeBranchInfo?.branchName || null,
        checkInAt: checkInTime.toISOString(),
        status: attendanceStatus,
        method: 'qr'
      });
    } catch (_) {
      // Non-fatal: do not block check-in response
    }
  }

  return { register, date: targetDate };
};

export const fetchActiveUsers = async (gymId) => {
  const today = new Date().toISOString().split("T")[0];
  const activeAttendees = await findActiveAttendees(gymId, today);

  const activeUsers = activeAttendees.map(att => ({
    userId: att.userId,
    userName: att.user?.name || 'Member',
    checkInTime: att.checkInAt,
    checkOutTimeReal: att.checkOutAt
  }));

  if (settings?.showMemberProfileOnCheckin) {
    try {
      const checkedInUser = await findUserById(userId);
      const pic = checkedInUser?.profile_picture;
      const profileImage = typeof pic === 'string' ? pic : (pic?.url || pic?.secure_url || null);
      emitMemberCheckIn(resolvedGymId, {
        attendanceId: attendanceRecord.id,
        userId,
        name: checkedInUser?.name || 'Member',
        email: checkedInUser?.email || '',
        phone: checkedInUser?.phone || '',
        profileImage,
        planName: userPlan?.plan?.name || userPlan?.planName || null,
        remainingDays: userPlan ? Math.max(0, userPlan.totalDays - userPlan.usedDays) : 0,
        maxExpiryDate: userPlan?.maxExpiryDate || null,
        branchId: effectiveBranchId,
        branchName: activeBranchInfo?.branchName || null,
        checkInAt: checkInTime.toISOString(),
        status: attendanceStatus,
        method: 'qr'
      });
    } catch (_) {
      // Non-fatal: do not block check-in response
    }
  }

  return { activeUsers, expiredUsers: [] };
};

export const processCleanExpiredUsers = async (gymId) => {
  const today = new Date().toISOString().split("T")[0];
  const activeAttendees = await findActiveAttendees(gymId, today);
  const now = new Date();

  // Close any sessions still open at day cleanup
  const cleanedUsers = [];
  for (const att of activeAttendees) {
    att.checkOutAt = now;
    await att.save();
    cleanedUsers.push(att.userId);
  }

  if (settings?.showMemberProfileOnCheckin) {
    try {
      const checkedInUser = await findUserById(userId);
      const pic = checkedInUser?.profile_picture;
      const profileImage = typeof pic === 'string' ? pic : (pic?.url || pic?.secure_url || null);
      emitMemberCheckIn(resolvedGymId, {
        attendanceId: attendanceRecord.id,
        userId,
        name: checkedInUser?.name || 'Member',
        email: checkedInUser?.email || '',
        phone: checkedInUser?.phone || '',
        profileImage,
        planName: userPlan?.plan?.name || userPlan?.planName || null,
        remainingDays: userPlan ? Math.max(0, userPlan.totalDays - userPlan.usedDays) : 0,
        maxExpiryDate: userPlan?.maxExpiryDate || null,
        branchId: effectiveBranchId,
        branchName: activeBranchInfo?.branchName || null,
        checkInAt: checkInTime.toISOString(),
        status: attendanceStatus,
        method: 'qr'
      });
    } catch (_) {
      // Non-fatal: do not block check-in response
    }
  }

  return {
    cleanedUsers,
    count: cleanedUsers.length
  };
};

export const fetchActiveCapacity = async (gymId) => {
  const today = new Date().toISOString().split("T")[0];
  const now = new Date();

  const options = { timeZone: 'Asia/Kolkata' };
  const currentDay = now.toLocaleDateString('en-US', { ...options, weekday: 'long' }).toLowerCase();

  const timeFormatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
  const [istHour, istMinute] = timeFormatter.format(now).split(':').map(Number);
  const currentTime = istHour * 60 + istMinute;

  const gym = await findGymById(gymId);
  if (!gym) {
    throw new Error("Gym not found");
  }

  let activeShift = null;
  if (gym.shifts && gym.shifts.length > 0) {
    activeShift = gym.shifts.find((shift) => {
      if (!shift.day || shift.day.toLowerCase() !== currentDay) return false;
      const [startH, startM] = shift.startTime.split(":").map(Number);
      const [endH, endM] = shift.endTime.split(":").map(Number);
      const startTotal = startH * 60 + startM;
      const endTotal = endH * 60 + endM;

      if (endTotal > startTotal) {
        return currentTime >= startTotal && currentTime < endTotal;
      } else {
        return currentTime >= startTotal || currentTime < endTotal;
      }
    });
  }

  if (!activeShift) {
    if (settings?.showMemberProfileOnCheckin) {
    try {
      const checkedInUser = await findUserById(userId);
      const pic = checkedInUser?.profile_picture;
      const profileImage = typeof pic === 'string' ? pic : (pic?.url || pic?.secure_url || null);
      emitMemberCheckIn(resolvedGymId, {
        attendanceId: attendanceRecord.id,
        userId,
        name: checkedInUser?.name || 'Member',
        email: checkedInUser?.email || '',
        phone: checkedInUser?.phone || '',
        profileImage,
        planName: userPlan?.plan?.name || userPlan?.planName || null,
        remainingDays: userPlan ? Math.max(0, userPlan.totalDays - userPlan.usedDays) : 0,
        maxExpiryDate: userPlan?.maxExpiryDate || null,
        branchId: effectiveBranchId,
        branchName: activeBranchInfo?.branchName || null,
        checkInAt: checkInTime.toISOString(),
        status: attendanceStatus,
        method: 'qr'
      });
    } catch (_) {
      // Non-fatal: do not block check-in response
    }
  }

  return {
      isOpen: false,
      activeCount: 0,
      capacity: 0,
      message: "Gym is currently closed",
    };
  }

  const activeAttendees = await findActiveAttendees(gymId, today);

  if (settings?.showMemberProfileOnCheckin) {
    try {
      const checkedInUser = await findUserById(userId);
      const pic = checkedInUser?.profile_picture;
      const profileImage = typeof pic === 'string' ? pic : (pic?.url || pic?.secure_url || null);
      emitMemberCheckIn(resolvedGymId, {
        attendanceId: attendanceRecord.id,
        userId,
        name: checkedInUser?.name || 'Member',
        email: checkedInUser?.email || '',
        phone: checkedInUser?.phone || '',
        profileImage,
        planName: userPlan?.plan?.name || userPlan?.planName || null,
        remainingDays: userPlan ? Math.max(0, userPlan.totalDays - userPlan.usedDays) : 0,
        maxExpiryDate: userPlan?.maxExpiryDate || null,
        branchId: effectiveBranchId,
        branchName: activeBranchInfo?.branchName || null,
        checkInAt: checkInTime.toISOString(),
        status: attendanceStatus,
        method: 'qr'
      });
    } catch (_) {
      // Non-fatal: do not block check-in response
    }
  }

  return {
    isOpen: true,
    activeCount: activeAttendees.length,
    capacity: activeShift.capacity,
    shiftInfo: {
      name: activeShift.name,
      startTime: activeShift.startTime,
      endTime: activeShift.endTime,
      gender: activeShift.gender,
    }
  };
};

export const processGymDailyEarnings = async (testDate) => {
  const yesterday = testDate ? new Date(testDate) : new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const targetDateStr = yesterday.toISOString().split("T")[0];

  const gyms = await findAllGyms();

  for (const gym of gyms) {
    const gymId = gym.id;
    const gymOwnerId = gym.ownerId;

    const attendances = await findAttendanceByDate(gymId, targetDateStr);
    if (!attendances || attendances.length === 0) continue;

    // Daily earning per present attendee
    const totalAmount = attendances.length * 50; // standard daily rate fallback

    if (totalAmount > 0) {
      const tomorrow = new Date(yesterday);
      tomorrow.setDate(tomorrow.getDate() + 1);
      const [walletTxn] = await findOrCreateWalletTransaction(gymOwnerId, gymId, yesterday, yesterday, tomorrow);
      
      walletTxn.amount += totalAmount;
      await walletTxn.save();

      await incrementUserWalletBalance(gymOwnerId, totalAmount);
    }
  }
};

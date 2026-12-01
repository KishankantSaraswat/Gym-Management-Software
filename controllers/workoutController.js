import { catchAsyncErrors } from '../middlewares/catchAsyncErrors.js';
import ErrorHandler from '../middlewares/errorMiddlewares.js';
import authorizationService from '../services/authorizationService.js';
import * as workoutService from '../services/workoutService.js';
import { sequelize } from '../database/db.js';
import { resolveGymTimezone, getCalendarWeekRange, getCalendarDayDetails } from '../utils/dateUtils.js';

/**
 * Resolve gymId from query, body, headers, or token context
 */
const resolveGymId = async (req) => {
  let gymId = req.query.gymId || req.body.gymId || req.headers['x-gym-id'] || req.user?.gymId || req.user?.gyms?.[0]?.id || req.user?.companyId || req.gym?.id;
  
  if (!gymId && req.user?.id) {
    try {
      const [rows] = await sequelize.query(
        `SELECT gym_id FROM gym_user WHERE user_id = :userId AND status = 'active' ORDER BY id ASC LIMIT 1`,
        { replacements: { userId: req.user.id } }
      );
      if (rows && rows.length > 0) {
        gymId = rows[0].gym_id;
      }
    } catch (_) {}
  }

  if (!gymId) {
    throw new ErrorHandler('Gym ID is required. Please provide gymId in header (x-gym-id) or query parameter.', 400);
  }
  return Number(gymId);
};

// ============================================================================
// 1. EXERCISE CONTROLLER
// ============================================================================

export const createExercise = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  await authorizationService.assertTenantOwnership(req, gymId);

  const isGlobal = req.user.role === 'Admin' || req.user.isSuperAdmin ? Boolean(req.body.isGlobal) : false;
  const exercise = await workoutService.createExerciseService(req.body, gymId, req.user.id, isGlobal);

  res.status(201).json({
    success: true,
    message: 'Exercise created successfully.',
    exercise
  });
});

export const updateExercise = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  await authorizationService.assertTenantOwnership(req, gymId);

  const exercise = await workoutService.updateExerciseService(req.params.id, req.body, gymId, req.user.id);

  res.status(200).json({
    success: true,
    message: 'Exercise updated successfully.',
    exercise
  });
});

export const getExerciseDetail = catchAsyncErrors(async (req, res, next) => {
  const gymId = req.query.gymId || req.headers['x-gym-id'] || null;
  const exercise = await workoutService.getExerciseDetailService(req.params.id, gymId);

  res.status(200).json({
    success: true,
    exercise
  });
});

export const getExerciseLibraryStats = catchAsyncErrors(async (req, res, next) => {
  const gymId = req.query.gymId || req.headers['x-gym-id'] || req.user?.gymId || null;
  const stats = await workoutService.getExerciseLibraryStatsService(gymId ? Number(gymId) : null);

  res.status(200).json({
    success: true,
    data: stats
  });
});

export const getExerciseFilterOptions = catchAsyncErrors(async (req, res, next) => {
  const gymId = req.query.gymId || req.headers['x-gym-id'] || req.user?.gymId || null;
  const options = await workoutService.getExerciseFilterOptionsService(gymId ? Number(gymId) : null);

  res.status(200).json({
    success: true,
    data: options
  });
});

export const listExercises = catchAsyncErrors(async (req, res, next) => {
  const gymId = req.query.gymId || req.headers['x-gym-id'] || req.user?.gymId || null;
  const { search, muscleGroup, equipment, exerciseType, difficultyLevel, isActive, isGlobalOnly, page, limit } = req.query;

  const result = await workoutService.listExercisesService({
    gymId,
    search,
    muscleGroup,
    equipment,
    exerciseType,
    difficultyLevel,
    isActive: isActive !== undefined && isActive !== 'all' ? isActive === 'true' : undefined,
    isGlobalOnly: isGlobalOnly === 'true',
    page,
    limit
  });

  res.status(200).json({
    success: true,
    ...result
  });
});

export const toggleExerciseStatus = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  await authorizationService.assertTenantOwnership(req, gymId);

  const { isActive } = req.body;
  const exercise = await workoutService.toggleExerciseStatusService(req.params.id, gymId, req.user.id, Boolean(isActive));

  res.status(200).json({
    success: true,
    message: `Exercise ${isActive ? 'activated' : 'deactivated'} successfully.`,
    exercise
  });
});

// ============================================================================
// 2. WORKOUT TEMPLATES CONTROLLER
// ============================================================================

export const createWorkoutTemplate = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  await authorizationService.assertTenantOwnership(req, gymId);

  const workout = await workoutService.createWorkoutTemplateService(req.body, gymId, req.user.id);

  res.status(201).json({
    success: true,
    message: 'Workout template created successfully.',
    workout
  });
});

export const updateWorkoutTemplate = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  await authorizationService.assertTenantOwnership(req, gymId);

  const workout = await workoutService.updateWorkoutTemplateService(req.params.id, req.body, gymId, req.user.id);

  res.status(200).json({
    success: true,
    message: 'Workout template updated successfully.',
    workout
  });
});

export const getWorkoutDetail = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  const workout = await workoutService.getWorkoutDetailService(req.params.id, gymId);

  res.status(200).json({
    success: true,
    workout
  });
});

export const getWorkoutTemplateStats = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  const stats = await workoutService.getWorkoutTemplateStatsService(gymId);

  res.status(200).json({
    success: true,
    data: stats
  });
});

export const getWorkoutFilterOptions = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  const options = await workoutService.getWorkoutFilterOptionsService(gymId);

  res.status(200).json({
    success: true,
    data: options
  });
});

export const listWorkouts = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  const { search, fitnessLevel, workoutGoal, durationDays, isActive, page, limit } = req.query;

  const result = await workoutService.listWorkoutsService({
    gymId,
    search,
    fitnessLevel,
    workoutGoal,
    durationDays,
    isActive: isActive !== undefined && isActive !== 'all' ? isActive === 'true' : undefined,
    page,
    limit
  });

  res.status(200).json({
    success: true,
    ...result
  });
});

export const deleteWorkout = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  await authorizationService.assertTenantOwnership(req, gymId);

  await workoutService.deleteWorkoutService(req.params.id, gymId);

  res.status(200).json({
    success: true,
    message: 'Workout template deleted successfully.'
  });
});

// ============================================================================
// 3. WORKOUT SCHEDULE CONTROLLER
// ============================================================================

export const addScheduleDay = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  await authorizationService.assertTenantOwnership(req, gymId);

  const schedule = await workoutService.addWorkoutScheduleDayService(req.params.workoutId, req.body, gymId);

  res.status(201).json({
    success: true,
    message: 'Schedule day added successfully.',
    schedule
  });
});

export const updateScheduleDay = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  await authorizationService.assertTenantOwnership(req, gymId);

  const schedule = await workoutService.updateWorkoutScheduleDayService(req.params.id, req.body, gymId);

  res.status(200).json({
    success: true,
    message: 'Schedule day updated successfully.',
    schedule
  });
});

export const deleteScheduleDay = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  await authorizationService.assertTenantOwnership(req, gymId);

  await workoutService.deleteWorkoutScheduleDayService(req.params.id, gymId);

  res.status(200).json({
    success: true,
    message: 'Schedule day deleted successfully.'
  });
});

export const getWorkoutSchedule = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  const schedules = await workoutService.getWorkoutScheduleService(req.params.workoutId, gymId);

  res.status(200).json({
    success: true,
    schedules
  });
});

// ============================================================================
// 4. WORKOUT EXERCISES CONTROLLER
// ============================================================================

export const addExerciseToSchedule = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  await authorizationService.assertTenantOwnership(req, gymId);

  const record = await workoutService.addExerciseToScheduleService(req.params.scheduleId, req.body, gymId);

  res.status(201).json({
    success: true,
    message: 'Exercise added to workout day successfully.',
    record
  });
});

export const updateWorkoutExerciseConfig = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  await authorizationService.assertTenantOwnership(req, gymId);

  const record = await workoutService.updateWorkoutExerciseConfigService(req.params.id, req.body, gymId);

  res.status(200).json({
    success: true,
    message: 'Exercise configuration updated successfully.',
    record
  });
});

export const removeExerciseFromSchedule = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  await authorizationService.assertTenantOwnership(req, gymId);

  await workoutService.removeExerciseFromScheduleService(req.params.id, gymId);

  res.status(200).json({
    success: true,
    message: 'Exercise removed from workout day successfully.'
  });
});

// ============================================================================
// 5. MEMBER WORKOUT ASSIGNMENT CONTROLLER
// ============================================================================

export const assignWorkoutToMember = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  await authorizationService.assertTenantOwnership(req, gymId);

  const { memberId, workoutId, startDate, endDate, notes } = req.body;
  if (!memberId || !workoutId || !startDate) {
    throw new ErrorHandler('memberId, workoutId, and startDate are required.', 400);
  }

  const assignment = await workoutService.assignWorkoutToMemberService({
    gymId,
    memberId: Number(memberId),
    workoutId: Number(workoutId),
    startDate,
    endDate,
    notes,
    assignedBy: req.user.id
  });

  res.status(201).json({
    success: true,
    message: 'Workout assigned to member successfully.',
    assignment
  });
});

export const updateAssignmentStatus = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  await authorizationService.assertTenantOwnership(req, gymId);

  const { status, remarks } = req.body;
  const assignment = await workoutService.updateAssignmentStatusService(req.params.id, status, gymId, remarks);

  res.status(200).json({
    success: true,
    message: `Assignment status updated to ${status}.`,
    assignment
  });
});

export const getMemberActiveWorkout = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  const memberId = req.params.memberId || req.user.id;

  const assignment = await workoutService.getMemberActiveWorkoutService(gymId, memberId);

  res.status(200).json({
    success: true,
    assignment
  });
});

export const listMemberAssignments = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  const memberId = req.params.memberId || req.user.id;

  const assignments = await workoutService.listMemberAssignmentsHistoryService(gymId, memberId);

  res.status(200).json({
    success: true,
    assignments
  });
});

// ============================================================================
// 6. MEMBER WORKOUT CUSTOMIZATIONS CONTROLLER
// ============================================================================

export const customizeMemberExercise = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  const memberId = req.user.id; // Enforce security: always use JWT auth identity

  const custom = await workoutService.customizeMemberExerciseService({
    memberId,
    gymId,
    ...req.body
  });

  res.status(200).json({
    success: true,
    message: 'Exercise customized successfully.',
    custom
  });
});

export const resetSingleCustomization = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  const memberId = req.user.id;

  const result = await workoutService.resetSingleCustomizationService(memberId, gymId, req.params.workoutExerciseId);

  res.status(200).json(result);
});

export const resetAllCustomizations = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  const memberId = req.user.id;

  const result = await workoutService.resetAllMemberCustomizationsService(memberId, gymId);

  res.status(200).json(result);
});

// ============================================================================
// 7. EXERCISE REPLACEMENT REQUESTS CONTROLLER
// ============================================================================

export const submitReplacementRequest = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  const memberId = req.user.id;

  const request = await workoutService.submitReplacementRequestService({
    memberId,
    gymId,
    ...req.body
  });

  res.status(201).json({
    success: true,
    message: 'Exercise replacement request submitted for trainer review.',
    request
  });
});

export const reviewReplacementRequest = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  await authorizationService.assertTenantOwnership(req, gymId);

  const request = await workoutService.reviewReplacementRequestService(
    req.params.id,
    req.body,
    gymId,
    req.user.id
  );

  res.status(200).json({
    success: true,
    message: `Replacement request ${req.body.action} successfully.`,
    request
  });
});

export const listReplacementRequests = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  const isMemberRole = req.user.role === 'User';
  const memberId = isMemberRole ? req.user.id : req.query.memberId;

  const result = await workoutService.listReplacementRequestsService({
    gymId,
    memberId,
    status: req.query.status,
    page: req.query.page,
    limit: req.query.limit
  });

  res.status(200).json({
    success: true,
    ...result
  });
});

// ============================================================================
// 8. TODAY'S WORKOUT CONTROLLER (MOBILE DASHBOARD)
// ============================================================================

export const getTodayWorkout = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  const memberId = req.user.id;
  const targetDate = req.query.date || null;

  const data = await workoutService.getTodayWorkoutService(memberId, gymId, targetDate);

  res.status(200).json({
    success: true,
    data
  });
});

// ============================================================================
// 9. WORKOUT EXECUTION & PROGRESS CONTROLLER
// ============================================================================

export const startWorkoutSession = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  const memberId = req.user.id;

  const session = await workoutService.startWorkoutSessionService(memberId, gymId, req.body);

  res.status(200).json({
    success: true,
    ...session
  });
});

export const saveProgressSet = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  const memberId = req.user.id;

  const setProgress = await workoutService.saveProgressSetService(memberId, gymId, req.body);

  res.status(200).json({
    success: true,
    message: 'Set progress recorded successfully.',
    setProgress
  });
});

export const completeWorkoutSession = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  const memberId = req.user.id;

  const summary = await workoutService.completeWorkoutSessionService(memberId, gymId, req.body);

  res.status(200).json({
    success: true,
    ...summary
  });
});

// ============================================================================
// 10. WORKOUT HISTORY & PROGRESS REPORTS CONTROLLER
// ============================================================================

export const getWeeklyWorkoutProgress = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  const memberId = req.user.id;

  const data = await workoutService.getWeeklyWorkoutProgressService(memberId, gymId, req.query.date);

  res.status(200).json({
    success: true,
    data
  });
});

export const getWorkoutHistory = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  const memberId = req.user.role === 'User' ? req.user.id : req.query.memberId || req.user.id;

  const result = await workoutService.getWorkoutHistoryService({
    memberId,
    gymId,
    startDate: req.query.startDate,
    endDate: req.query.endDate,
    page: req.query.page,
    limit: req.query.limit
  });

  res.status(200).json({
    success: true,
    ...result
  });
});

// ============================================================================
// 11. MOBILE APP SPECIALIZED ENDPOINTS (/api/v1/app/workouts/*)
// ============================================================================

export const getAppMyPlan = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  const memberId = req.user.id;
  const weekOffset = Number(req.query.weekOffset) || 0;

  const activeAssignment = await workoutService.getMemberActiveWorkoutService(gymId, memberId);
  if (!activeAssignment || !activeAssignment.workout) {
    return res.status(200).json({
      success: true,
      data: null,
      message: 'No active workout plan assigned'
    });
  }

  const gymTimezone = await resolveGymTimezone(gymId);
  const todayWorkoutData = await workoutService.getTodayWorkoutService(memberId, gymId);
  const currentDayNum = todayWorkoutData?.currentDayNumber || 1;

  // Compute active week dates for navigation & completion history
  const weekRange = getCalendarWeekRange(new Date(), weekOffset, gymTimezone);
  const weeklyProgress = await workoutService.getWeeklyWorkoutProgressService(memberId, gymId, new Date(), weekOffset);

  const completedMap = new Map();
  (weeklyProgress.weekDays || []).forEach(wd => {
    completedMap.set(wd.dayNumber, wd.isCompleted);
  });

  const assignStartStr = String(activeAssignment.startDate).slice(0, 10);
  const workout = activeAssignment.workout;

  const schedules = (workout.schedules || []).map(sch => {
    const dayNum = Number(sch.dayNumber);
    const isCompleted = Boolean(completedMap.get(dayNum));
    const isRest = sch.dayType === 'rest';
    const dayDate = weekRange.days.find(d => d.dayNumber === dayNum)?.date;

    let status = 'upcoming';
    if (dayNum === Number(currentDayNum) && weekOffset === 0) {
      status = isRest ? 'rest' : 'today';
    } else if (isRest) {
      status = 'rest';
    } else if (isCompleted) {
      status = 'completed';
    } else if (dayDate && dayDate < assignStartStr) {
      // If this day occurred before the member's plan was even assigned, mark upcoming for the cycle
      status = 'upcoming';
    } else if (weekOffset < 0 || (weekOffset === 0 && dayNum < Number(currentDayNum))) {
      status = 'missed';
    }

    return {
      scheduleId: sch.id,
      dayNumber: sch.dayNumber,
      dayTitle: sch.dayName || `Day ${sch.dayNumber}`,
      targetMuscleGroup: sch.description?.replace('Target: ', '') || (isRest ? 'Rest & Recovery' : 'Full Body'),
      estimatedMinutes: sch.estimatedMinutes !== undefined ? sch.estimatedMinutes : (isRest ? 0 : 50),
      isRestDay: isRest,
      exercisesCount: (sch.workoutExercises || []).length,
      status,
      isCompleted
    };
  });

  res.status(200).json({
    success: true,
    data: {
      planId: workout.id,
      planName: workout.workoutName,
      planCode: workout.workoutCode,
      fitnessGoal: workout.workoutGoal || 'General Fitness',
      difficultyLevel: workout.fitnessLevel || 'intermediate',
      programType: 'Weekly Split',
      totalDurationDays: workout.durationDays || 42,
      currentCycleDay: currentDayNum,
      currentCalendarDay: todayWorkoutData?.calendarDay || 'Today',
      isTodayRestDay: Boolean(todayWorkoutData?.isRestDay),
      weekRange: {
        startDate: weekRange.startDate,
        endDate: weekRange.endDate,
        weekOffset
      },
      assignedBy: {
        trainerId: activeAssignment.assignedBy || 1,
        trainerName: 'Head Coach',
        assignedDate: activeAssignment.startDate
      },
      schedules
    }
  });
});

export const getAppDayDetails = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  const memberId = req.user.id;
  const scheduleId = req.params.scheduleId;

  const schedule = await workoutService.getScheduleDetailByIdService(scheduleId);
  if (!schedule) {
    throw new ErrorHandler('Workout schedule day not found', 404);
  }

  // Fetch progress for this member on this schedule day
  const today = new Date().toISOString().split('T')[0];
  const progressRecords = await workoutService.getProgressByDateService(memberId, gymId, today);
  const progressMap = new Map();
  (progressRecords || []).forEach(p => {
    progressMap.set(`${p.workoutExerciseId}_${p.setNumber}`, p);
  });

  const exercises = (schedule.workoutExercises || [])
    .filter(we => we.isActive)
    .sort((a, b) => a.exerciseOrder - b.exerciseOrder)
    .map(we => {
      const ex = we.exercise;
      const setsCount = Number(we.defaultSets) || 3;
      const loggedSets = [];

      for (let s = 1; s <= setsCount; s++) {
        const prog = progressMap.get(`${we.id}_${s}`);
        loggedSets.push({
          setId: prog?.id || s,
          setNumber: s,
          prescribedReps: we.defaultReps || '8 - 10',
          actualReps: prog?.actualReps || 10,
          actualWeight: prog?.actualWeight ? Number(prog.actualWeight) : (Number(we.defaultWeight) || 50),
          weightUnit: we.weightUnit || 'kg',
          isCompleted: prog?.isCompleted || false
        });
      }

      return {
        exerciseId: ex?.id || we.exerciseId,
        exerciseOrder: we.exerciseOrder,
        exerciseName: ex?.exerciseName || 'Exercise',
        exerciseCode: ex?.exerciseCode || '',
        muscleGroup: ex?.muscleGroup || 'Full Body',
        equipment: ex?.equipment || 'Dumbbells',
        thumbnailUrl: ex?.imageUrl || null,
        videoUrl: ex?.videoUrl || null,
        prescribedSets: setsCount,
        prescribedReps: we.defaultReps || '8 - 10',
        targetWeight: we.defaultWeight || 'Bodyweight',
        weightUnit: we.weightUnit || 'kg',
        restSeconds: we.defaultRestSeconds || 60,
        instructions: ex?.instructions || 'Controlled form and full range of motion.',
        isCompleted: loggedSets.every(s => s.isCompleted),
        loggedSets
      };
    });

  res.status(200).json({
    success: true,
    data: {
      scheduleId: schedule.id,
      dayTitle: schedule.dayName,
      dayNumber: schedule.dayNumber,
      targetMuscleGroup: schedule.description?.replace('Target: ', '') || 'Full Body',
      estimatedMinutes: schedule.estimatedMinutes || 50,
      totalExercises: exercises.length,
      exercises
    }
  });
});

export const getAppProgress = catchAsyncErrors(async (req, res, next) => {
  const gymId = await resolveGymId(req);
  const memberId = req.user.id;
  const weekOffset = Number(req.query.weekOffset) || 0;

  const weeklyData = await workoutService.getWeeklyWorkoutProgressService(memberId, gymId, new Date(), weekOffset);

  const daysFull = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const weekDays = (weeklyData.weekDays || []).map((wd, i) => ({
    dayName: daysFull[i] || wd.day,
    dayNumber: wd.dayNumber,
    date: wd.date,
    dayTitle: wd.dayTitle,
    isCompleted: Boolean(wd.completed),
    isRestDay: Boolean(wd.isRestDay)
  }));

  res.status(200).json({
    success: true,
    data: {
      weekLabel: `Week ${weekOffset === 0 ? 'This Week' : (weekOffset > 0 ? weekOffset + ' Ahead' : Math.abs(weekOffset) + ' Ago')}`,
      startDate: weeklyData.startDate,
      endDate: weeklyData.endDate,
      weeklyGoal: weeklyData.weeklyGoal || 6,
      completedCount: weeklyData.completed || 0,
      progressPercentage: weeklyData.percentage || 0,
      streakDays: weeklyData.completed || 0,
      weekDays
    }
  });
});



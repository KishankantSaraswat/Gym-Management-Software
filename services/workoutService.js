import { v4 as uuidv4 } from 'uuid';
import { sequelize } from '../database/db.js';
import ErrorHandler from '../middlewares/errorMiddlewares.js';
import * as workoutRepo from '../repositories/workoutRepository.js';
import { User, Gym, ClientCompanyMaster } from '../models/index.js';
import {
  resolveGymTimezone,
  getCalendarDayDetails,
  getCalendarWeekRange,
  getLocalCalendarDate
} from '../utils/dateUtils.js';

const resolveValidUserActorId = async (userId, transaction = null) => {
  if (!userId) return null;
  const user = await User.findByPk(userId, { attributes: ['id'], transaction });
  return user ? user.id : null;
};

const ensureGymRecordExists = async (gymId, transaction = null) => {
  if (!gymId) return null;
  const existing = await Gym.findByPk(gymId, { attributes: ['id'], transaction });
  if (existing) return existing.id;

  const company = await ClientCompanyMaster.findByPk(gymId, { transaction });
  if (!company) return null;

  let ownerId = company.client_id || null;
  if (ownerId) {
    const ownerExists = await User.findByPk(ownerId, { attributes: ['id'], transaction });
    if (!ownerExists) ownerId = null;
  }
  if (!ownerId) {
    const anyUser = await User.findOne({ attributes: ['id'], order: [['id', 'ASC']], transaction });
    ownerId = anyUser?.id || null;
  }
  if (!ownerId) return null;

  const [createdGym] = await Gym.findOrCreate({
    where: { id: company.id },
    defaults: {
      id: company.id,
      clientId: company.id,
      name: company.name || 'Gym Partner',
      address: company.address || 'N/A',
      latitude: 0,
      longitude: 0,
      pincode: null,
      capacity: 50,
      openTime: '06:00',
      closeTime: '22:00',
      contactEmail: company.email || 'info@gymshood.com',
      phone: company.mobile_no || '0000000000',
      ownerId
    },
    transaction
  });
  return createdGym.id;
};

// ============================================================================
// 1. EXERCISE LIBRARY MANAGEMENT SERVICE
// ============================================================================

export const createExerciseService = async (exerciseData, gymId, userId, isGlobalRequested = false) => {
  const isGlobal = isGlobalRequested === true;

  if (exerciseData.exerciseCode) {
    const existing = await workoutRepo.findExerciseByCode(exerciseData.exerciseCode, gymId);
    if (existing) {
      throw new ErrorHandler(`Exercise with code '${exerciseData.exerciseCode}' already exists in this gym/library.`, 400);
    }
  }

  if (!isGlobal) {
    await ensureGymRecordExists(gymId);
  }
  const actorUserId = await resolveValidUserActorId(userId);

  return await workoutRepo.createExercise({
    ...exerciseData,
    gymId: isGlobal ? null : gymId,
    isGlobal,
    createdBy: actorUserId,
    updatedBy: actorUserId
  });
};

export const updateExerciseService = async (id, exerciseData, gymId, userId) => {
  const exercise = await workoutRepo.findExerciseById(id);
  if (!exercise) {
    throw new ErrorHandler('Exercise not found.', 404);
  }

  // Permission check: Gym owners cannot modify global exercises unless super admin
  if (exercise.isGlobal) {
    throw new ErrorHandler('Global library exercises cannot be modified by gym owners.', 403);
  }

  if (exercise.gymId && Number(exercise.gymId) !== Number(gymId)) {
    throw new ErrorHandler('You do not have permission to modify exercises from another gym.', 403);
  }

  if (exerciseData.exerciseCode && exerciseData.exerciseCode !== exercise.exerciseCode) {
    const duplicate = await workoutRepo.findExerciseByCode(exerciseData.exerciseCode, gymId, id);
    if (duplicate) {
      throw new ErrorHandler(`Exercise with code '${exerciseData.exerciseCode}' already exists.`, 400);
    }
  }

  const actorUserId = await resolveValidUserActorId(userId);
  return await workoutRepo.updateExercise(id, {
    ...exerciseData,
    updatedBy: actorUserId
  });
};

export const getExerciseDetailService = async (id, gymId = null) => {
  const exercise = await workoutRepo.findExerciseById(id);
  if (!exercise) {
    throw new ErrorHandler('Exercise not found.', 404);
  }
  if (!exercise.isGlobal && gymId && Number(exercise.gymId) !== Number(gymId)) {
    throw new ErrorHandler('Access denied to this exercise.', 403);
  }
  return exercise;
};

export const listExercisesService = async ({
  gymId,
  search,
  muscleGroup,
  equipment,
  difficultyLevel,
  exerciseType,
  isActive,
  isGlobalOnly,
  page = 1,
  limit = 20
}) => {
  const safePage = Math.max(1, parseInt(page, 10) || 1);
  const safeLimit = Math.min(200, Math.max(1, parseInt(limit, 10) || 20));
  const offset = (safePage - 1) * safeLimit;
  const result = await workoutRepo.listExercises({
    gymId,
    search,
    muscleGroup,
    equipment,
    difficultyLevel,
    exerciseType,
    isActive,
    isGlobalOnly,
    limit: safeLimit,
    offset
  });

  // Calculate active and inactive counts for tabs
  const stats = await workoutRepo.getExerciseLibraryStats(gymId);

  return {
    total: result.count,
    activeCount: stats.activeExercises,
    inactiveCount: stats.inactiveExercises,
    page: safePage,
    limit: safeLimit,
    totalPages: Math.max(1, Math.ceil(result.count / safeLimit)),
    exercises: result.rows
  };
};

export const getExerciseLibraryStatsService = async (gymId) => {
  return await workoutRepo.getExerciseLibraryStats(gymId);
};

export const getExerciseFilterOptionsService = async (gymId) => {
  return await workoutRepo.getDistinctExerciseFilterOptions(gymId);
};

export const toggleExerciseStatusService = async (id, gymId, userId, isActive) => {
  const exercise = await workoutRepo.findExerciseById(id);
  if (!exercise) {
    throw new ErrorHandler('Exercise not found.', 404);
  }
  if (exercise.isGlobal) {
    throw new ErrorHandler('Global library exercises cannot be deactivated by gym owners.', 403);
  }
  if (Number(exercise.gymId) !== Number(gymId)) {
    throw new ErrorHandler('You do not have permission to modify this exercise.', 403);
  }

  if (isActive === false) {
    const usageCount = await workoutRepo.countExerciseUsages(id);
    if (usageCount > 0) {
      // Allow deactivation, but keep in mind workouts reference it
    }
  }

  const actorUserId = await resolveValidUserActorId(userId);
  return await workoutRepo.updateExercise(id, { isActive, updatedBy: actorUserId });
};

// ============================================================================
// 2. WORKOUT TEMPLATE SERVICE
// ============================================================================

export const createWorkoutTemplateService = async (workoutData, gymId, userId) => {
  const { workoutName, workoutCode, description, fitnessLevel, workoutGoal, durationDays, estimatedMinutes, schedules } = workoutData;

  if (workoutCode) {
    const existing = await workoutRepo.findWorkoutByCode(workoutCode, gymId);
    if (existing) {
      throw new ErrorHandler(`Workout template with code '${workoutCode}' already exists in this gym.`, 400);
    }
  }

  const t = await sequelize.transaction();
  try {
    await ensureGymRecordExists(gymId, t);
    const actorUserId = await resolveValidUserActorId(userId, t);

    const workout = await workoutRepo.createWorkout(
      {
        gymId,
        workoutName,
        workoutCode,
        description,
        fitnessLevel: fitnessLevel || 'all',
        workoutGoal,
        durationDays: Number(durationDays) || 7,
        estimatedMinutes: estimatedMinutes ? Number(estimatedMinutes) : null,
        isActive: true,
        createdBy: actorUserId,
        updatedBy: actorUserId
      },
      t
    );

    // If schedules array provided in initial creation
    if (Array.isArray(schedules) && schedules.length > 0) {
      for (const sched of schedules) {
        if (sched.dayNumber > (Number(durationDays) || 7)) {
          throw new ErrorHandler(`Day number ${sched.dayNumber} exceeds workout duration of ${durationDays} days.`, 400);
        }

        const createdSched = await workoutRepo.createSchedule(
          {
            workoutId: workout.id,
            dayNumber: sched.dayNumber,
            dayName: sched.dayName || `Day ${sched.dayNumber}`,
            dayType: sched.dayType || 'workout',
            description: sched.description,
            estimatedMinutes: sched.estimatedMinutes,
            isActive: sched.isActive !== false
          },
          t
        );

        if (sched.dayType !== 'rest' && Array.isArray(sched.exercises) && sched.exercises.length > 0) {
          for (let i = 0; i < sched.exercises.length; i++) {
            const ex = sched.exercises[i];
            await workoutRepo.createWorkoutExercise(
              {
                scheduleId: createdSched.id,
                exerciseId: ex.exerciseId,
                exerciseOrder: ex.exerciseOrder || i + 1,
                defaultSets: ex.defaultSets || 3,
                defaultReps: ex.defaultReps || 12,
                defaultWeight: ex.defaultWeight || null,
                weightUnit: ex.weightUnit || 'kg',
                defaultRestSeconds: ex.defaultRestSeconds !== undefined ? ex.defaultRestSeconds : 60,
                notes: ex.notes,
                isOptional: ex.isOptional || false,
                isActive: ex.isActive !== false
              },
              t
            );
          }
        }
      }
    }

    await t.commit();
    return await workoutRepo.findWorkoutById(workout.id);
  } catch (err) {
    await t.rollback();
    throw err;
  }
};

export const updateWorkoutTemplateService = async (id, data, gymId, userId) => {
  const workout = await workoutRepo.findWorkoutById(id);
  if (!workout) {
    throw new ErrorHandler('Workout template not found.', 404);
  }
  if (Number(workout.gymId) !== Number(gymId)) {
    throw new ErrorHandler('You do not have permission to modify this workout template.', 403);
  }

  if (data.workoutCode && data.workoutCode !== workout.workoutCode) {
    const existing = await workoutRepo.findWorkoutByCode(data.workoutCode, gymId, id);
    if (existing) {
      throw new ErrorHandler(`Workout template with code '${data.workoutCode}' already exists.`, 400);
    }
  }

  const { workoutName, workoutCode, description, fitnessLevel, workoutGoal, durationDays, estimatedMinutes, isDraft, isActive, schedules } = data;

  const t = await sequelize.transaction();
  try {
    const actorUserId = await resolveValidUserActorId(userId, t);
    await workoutRepo.updateWorkout(
      id,
      {
        workoutName: workoutName ?? workout.workoutName,
        workoutCode: workoutCode ?? workout.workoutCode,
        description: description ?? workout.description,
        fitnessLevel: fitnessLevel ?? workout.fitnessLevel,
        workoutGoal: workoutGoal ?? workout.workoutGoal,
        durationDays: durationDays !== undefined ? Number(durationDays) : workout.durationDays,
        estimatedMinutes: estimatedMinutes !== undefined ? Number(estimatedMinutes) : workout.estimatedMinutes,
        isActive: isActive !== undefined ? Boolean(isActive) : workout.isActive,
        updatedBy: actorUserId
      },
      t
    );

    // If schedules array is provided, sync schedules and their exercises atomically
    if (Array.isArray(schedules)) {
      // Find existing schedules to delete and replace
      const existingSchedules = await workoutRepo.getSchedulesByWorkoutId(id);
      for (const es of existingSchedules) {
        await workoutRepo.deleteSchedule(es.id, t);
      }

      for (const s of schedules) {
        const isRest = s.isRestDay === true || s.dayType === 'rest';
        const createdSched = await workoutRepo.createSchedule(
          {
            workoutId: id,
            dayNumber: s.dayNumber,
            dayName: s.dayTitle || s.dayName || `Day ${s.dayNumber}`,
            dayType: isRest ? 'rest' : 'workout',
            description: s.targetMuscleGroup ? `Target: ${s.targetMuscleGroup}` : s.description,
            estimatedMinutes: isRest ? 0 : (s.estimatedMinutes ? Number(s.estimatedMinutes) : 50),
            isActive: true
          },
          t
        );

        if (!isRest && Array.isArray(s.exercises) && s.exercises.length > 0) {
          for (let i = 0; i < s.exercises.length; i++) {
            const ex = s.exercises[i];
            const exId = ex.exerciseId || ex.id;
            if (!exId) continue;

            await workoutRepo.createWorkoutExercise(
              {
                scheduleId: createdSched.id,
                exerciseId: exId,
                exerciseOrder: ex.exerciseOrder || i + 1,
                defaultSets: ex.defaultSets ? Number(ex.defaultSets) : 3,
                defaultReps: String(ex.defaultReps || '10'),
                defaultWeight: String(ex.defaultWeight || ''),
                weightUnit: ex.weightUnit || 'kg',
                defaultRestSeconds: ex.defaultRestSeconds !== undefined ? Number(ex.defaultRestSeconds) : 60,
                notes: ex.notes || null,
                isOptional: Boolean(ex.isOptional),
                isActive: ex.isActive !== false
              },
              t
            );
          }
        }
      }
    }

    await t.commit();
    return await workoutRepo.findWorkoutById(id);
  } catch (err) {
    await t.rollback();
    throw err;
  }
};

export const getWorkoutDetailService = async (id, gymId) => {
  const workout = await workoutRepo.findWorkoutById(id);
  if (!workout) {
    throw new ErrorHandler('Workout template not found.', 404);
  }
  if (Number(workout.gymId) !== Number(gymId)) {
    throw new ErrorHandler('Access denied to this workout template.', 403);
  }
  return workout;
};

export const listWorkoutsService = async ({ gymId, search, fitnessLevel, workoutGoal, durationDays, isActive, page = 1, limit = 20 }) => {
  const safePage = Math.max(1, parseInt(page, 10) || 1);
  const safeLimit = Math.min(200, Math.max(1, parseInt(limit, 10) || 20));
  const offset = (safePage - 1) * safeLimit;
  const result = await workoutRepo.listWorkouts({
    gymId,
    search,
    fitnessLevel,
    workoutGoal,
    durationDays,
    isActive,
    limit: safeLimit,
    offset
  });

  const stats = await workoutRepo.getWorkoutTemplateStats(gymId);

  // Attach assignment counts to each workout
  const workoutsWithStats = await Promise.all(
    result.rows.map(async (w) => {
      const assignedCount = await workoutRepo.countWorkoutAssignments(w.id);
      return {
        ...w.toJSON(),
        assignedMembersCount: assignedCount
      };
    })
  );

  return {
    total: result.count,
    activeCount: stats.activeWorkouts,
    inactiveCount: stats.inactiveWorkouts,
    beginnerCount: stats.beginnerCount,
    intermediateCount: stats.intermediateCount,
    advancedCount: stats.advancedCount,
    page: safePage,
    limit: safeLimit,
    totalPages: Math.max(1, Math.ceil(result.count / safeLimit)),
    workouts: workoutsWithStats
  };
};

export const getWorkoutTemplateStatsService = async (gymId) => {
  return await workoutRepo.getWorkoutTemplateStats(gymId);
};

export const getWorkoutFilterOptionsService = async (gymId) => {
  return await workoutRepo.getDistinctWorkoutFilterOptions(gymId);
};

export const deleteWorkoutService = async (id, gymId) => {
  const workout = await workoutRepo.findWorkoutById(id);
  if (!workout) {
    throw new ErrorHandler('Workout template not found.', 404);
  }
  if (Number(workout.gymId) !== Number(gymId)) {
    throw new ErrorHandler('You do not have permission to delete this workout template.', 403);
  }

  const assignedCount = await workoutRepo.countWorkoutAssignments(id);
  if (assignedCount > 0) {
    throw new ErrorHandler('Cannot delete a workout template that has historical or active member assignments. Deactivate it instead.', 400);
  }

  return await workoutRepo.deleteWorkout(id);
};

// ============================================================================
// 3. WORKOUT SCHEDULE SERVICE
// ============================================================================

export const addWorkoutScheduleDayService = async (workoutId, scheduleData, gymId) => {
  const workout = await workoutRepo.findWorkoutById(workoutId);
  if (!workout) throw new ErrorHandler('Workout template not found.', 404);
  if (Number(workout.gymId) !== Number(gymId)) throw new ErrorHandler('Access denied.', 403);

  const { dayNumber, dayName, dayType, description, estimatedMinutes, exercises } = scheduleData;

  if (Number(dayNumber) > workout.durationDays) {
    throw new ErrorHandler(`Day number ${dayNumber} exceeds workout duration of ${workout.durationDays} days.`, 400);
  }

  const existing = await workoutRepo.findScheduleByWorkoutAndDay(workoutId, dayNumber);
  if (existing) {
    throw new ErrorHandler(`Day number ${dayNumber} already exists in this workout template.`, 400);
  }

  const t = await sequelize.transaction();
  try {
    const schedule = await workoutRepo.createSchedule(
      {
        workoutId,
        dayNumber,
        dayName,
        dayType: dayType || 'workout',
        description,
        estimatedMinutes,
        isActive: true
      },
      t
    );

    if (dayType !== 'rest' && Array.isArray(exercises) && exercises.length > 0) {
      for (let i = 0; i < exercises.length; i++) {
        const ex = exercises[i];
        await workoutRepo.createWorkoutExercise(
          {
            scheduleId: schedule.id,
            exerciseId: ex.exerciseId,
            exerciseOrder: ex.exerciseOrder || i + 1,
            defaultSets: ex.defaultSets || 3,
            defaultReps: ex.defaultReps || 12,
            defaultWeight: ex.defaultWeight || null,
            weightUnit: ex.weightUnit || 'kg',
            defaultRestSeconds: ex.defaultRestSeconds !== undefined ? ex.defaultRestSeconds : 60,
            notes: ex.notes,
            isOptional: ex.isOptional || false,
            isActive: true
          },
          t
        );
      }
    }

    await t.commit();
    return await workoutRepo.findScheduleById(schedule.id);
  } catch (err) {
    await t.rollback();
    throw err;
  }
};

export const updateWorkoutScheduleDayService = async (scheduleId, updateData, gymId) => {
  const schedule = await workoutRepo.findScheduleById(scheduleId);
  if (!schedule) throw new ErrorHandler('Workout schedule day not found.', 404);

  const workout = await workoutRepo.findWorkoutById(schedule.workoutId);
  if (Number(workout.gymId) !== Number(gymId)) throw new ErrorHandler('Access denied.', 403);

  if (updateData.dayNumber && Number(updateData.dayNumber) !== Number(schedule.dayNumber)) {
    if (Number(updateData.dayNumber) > workout.durationDays) {
      throw new ErrorHandler(`Day number exceeds workout duration (${workout.durationDays} days).`, 400);
    }
    const duplicate = await workoutRepo.findScheduleByWorkoutAndDay(schedule.workoutId, updateData.dayNumber, scheduleId);
    if (duplicate) {
      throw new ErrorHandler(`Day number ${updateData.dayNumber} is already occupied.`, 400);
    }
  }

  return await workoutRepo.updateSchedule(scheduleId, updateData);
};

export const deleteWorkoutScheduleDayService = async (scheduleId, gymId) => {
  const schedule = await workoutRepo.findScheduleById(scheduleId);
  if (!schedule) throw new ErrorHandler('Workout schedule day not found.', 404);

  const workout = await workoutRepo.findWorkoutById(schedule.workoutId);
  if (Number(workout.gymId) !== Number(gymId)) throw new ErrorHandler('Access denied.', 403);

  return await workoutRepo.deleteSchedule(scheduleId);
};

export const getWorkoutScheduleService = async (workoutId, gymId) => {
  const workout = await workoutRepo.findWorkoutById(workoutId);
  if (!workout) throw new ErrorHandler('Workout template not found.', 404);
  if (Number(workout.gymId) !== Number(gymId)) throw new ErrorHandler('Access denied.', 403);

  return await workoutRepo.getSchedulesByWorkoutId(workoutId);
};

export const getScheduleDetailByIdService = async (scheduleId) => {
  return await workoutRepo.findScheduleById(scheduleId);
};

export const getProgressByDateService = async (memberId, gymId, date) => {
  return await workoutRepo.getProgressByDate(memberId, gymId, date);
};

// ============================================================================
// 4. WORKOUT EXERCISE MANAGEMENT SERVICE
// ============================================================================

export const addExerciseToScheduleService = async (scheduleId, exerciseData, gymId) => {
  const schedule = await workoutRepo.findScheduleById(scheduleId);
  if (!schedule) throw new ErrorHandler('Workout schedule day not found.', 404);

  if (schedule.dayType === 'rest') {
    throw new ErrorHandler('Cannot add exercises to a designated rest day.', 400);
  }

  const exercise = await workoutRepo.findExerciseById(exerciseData.exerciseId);
  if (!exercise) throw new ErrorHandler('Exercise not found.', 404);
  if (!exercise.isGlobal && Number(exercise.gymId) !== Number(gymId)) {
    throw new ErrorHandler('This exercise does not belong to your gym or global library.', 403);
  }

  const existingOrder = await workoutRepo.findWorkoutExerciseByScheduleAndOrder(scheduleId, exerciseData.exerciseOrder);
  if (existingOrder) {
    throw new ErrorHandler(`Exercise order position ${exerciseData.exerciseOrder} is already in use for this day.`, 400);
  }

  return await workoutRepo.createWorkoutExercise({
    ...exerciseData,
    scheduleId,
    isActive: true
  });
};

export const updateWorkoutExerciseConfigService = async (workoutExerciseId, updateData, gymId) => {
  const record = await workoutRepo.findWorkoutExerciseById(workoutExerciseId);
  if (!record) throw new ErrorHandler('Workout exercise configuration not found.', 404);

  if (Number(record.schedule.workout.gymId) !== Number(gymId)) {
    throw new ErrorHandler('Access denied.', 403);
  }

  if (updateData.exerciseOrder && Number(updateData.exerciseOrder) !== Number(record.exerciseOrder)) {
    const existing = await workoutRepo.findWorkoutExerciseByScheduleAndOrder(record.scheduleId, updateData.exerciseOrder, workoutExerciseId);
    if (existing) {
      throw new ErrorHandler(`Exercise order position ${updateData.exerciseOrder} is already occupied.`, 400);
    }
  }

  return await workoutRepo.updateWorkoutExercise(workoutExerciseId, updateData);
};

export const removeExerciseFromScheduleService = async (workoutExerciseId, gymId) => {
  const record = await workoutRepo.findWorkoutExerciseById(workoutExerciseId);
  if (!record) throw new ErrorHandler('Workout exercise record not found.', 404);

  if (Number(record.schedule.workout.gymId) !== Number(gymId)) {
    throw new ErrorHandler('Access denied.', 403);
  }

  return await workoutRepo.deleteWorkoutExercise(workoutExerciseId);
};

// ============================================================================
// 5. MEMBER WORKOUT ASSIGNMENT SERVICE
// ============================================================================

export const assignWorkoutToMemberService = async ({ gymId, memberId, workoutId, startDate, endDate, notes, assignedBy }) => {
  const workout = await workoutRepo.findWorkoutById(workoutId);
  if (!workout) throw new ErrorHandler('Workout template not found.', 404);
  if (Number(workout.gymId) !== Number(gymId)) {
    throw new ErrorHandler('The workout template must belong to the selected gym.', 400);
  }
  if (!workout.isActive) {
    throw new ErrorHandler('Cannot assign an inactive workout template.', 400);
  }

  const existingActive = await workoutRepo.findActiveAssignment(gymId, memberId);
  if (existingActive) {
    throw new ErrorHandler(`Member already has an active workout assignment (${existingActive.workout?.workoutName || existingActive.id}). Complete or cancel it first before assigning a new one.`, 400);
  }

  if (endDate && new Date(endDate) < new Date(startDate)) {
    throw new ErrorHandler('End date cannot be earlier than start date.', 400);
  }

  await ensureGymRecordExists(gymId);
  const actorUserId = await resolveValidUserActorId(assignedBy);

  return await workoutRepo.createAssignment({
    gymId,
    memberId,
    workoutId,
    assignedBy: actorUserId,
    startDate,
    endDate: endDate || null,
    status: 'active',
    currentDayNumber: 1,
    assignmentNotes: notes
  });
};

export const updateAssignmentStatusService = async (assignmentId, status, gymId, remarks = null) => {
  const assignment = await workoutRepo.findAssignmentById(assignmentId);
  if (!assignment) throw new ErrorHandler('Workout assignment not found.', 404);
  if (Number(assignment.gymId) !== Number(gymId)) throw new ErrorHandler('Access denied.', 403);

  const validStatuses = ['active', 'completed', 'paused', 'cancelled'];
  if (!validStatuses.includes(status)) {
    throw new ErrorHandler(`Invalid status '${status}'. Valid values: ${validStatuses.join(', ')}`, 400);
  }

  const updatePayload = { status };
  if (status === 'completed' && !assignment.endDate) {
    updatePayload.endDate = new Date().toISOString().split('T')[0];
  }
  if (remarks) {
    updatePayload.assignmentNotes = assignment.assignmentNotes ? `${assignment.assignmentNotes}\n[${status.toUpperCase()}]: ${remarks}` : `[${status.toUpperCase()}]: ${remarks}`;
  }

  return await workoutRepo.updateAssignment(assignmentId, updatePayload);
};

export const getMemberActiveWorkoutService = async (gymId, memberId) => {
  return await workoutRepo.findActiveAssignment(gymId, memberId);
};

export const listMemberAssignmentsHistoryService = async (gymId, memberId) => {
  return await workoutRepo.listMemberAssignments(gymId, memberId);
};

// ============================================================================
// 6. MEMBER WORKOUT CUSTOMIZATION SERVICE
// ============================================================================

export const customizeMemberExerciseService = async ({ memberId, gymId, workoutExerciseId, customSets, customReps, customWeight, customWeightUnit, customRestSeconds, isSkipped, replacementExerciseId, reason }) => {
  const activeAssignment = await workoutRepo.findActiveAssignment(gymId, memberId);
  if (!activeAssignment) {
    throw new ErrorHandler('You do not have an active workout assignment to customize.', 404);
  }

  const workoutExercise = await workoutRepo.findWorkoutExerciseById(workoutExerciseId);
  if (!workoutExercise) {
    throw new ErrorHandler('Workout exercise not found in template.', 404);
  }

  if (Number(workoutExercise.schedule.workoutId) !== Number(activeAssignment.workoutId)) {
    throw new ErrorHandler('This exercise does not belong to your currently assigned workout.', 403);
  }

  if (replacementExerciseId) {
    const replacement = await workoutRepo.findExerciseById(replacementExerciseId);
    if (!replacement || !replacement.isActive) {
      throw new ErrorHandler('Replacement exercise not found or is currently inactive.', 400);
    }
    if (!replacement.isGlobal && Number(replacement.gymId) !== Number(gymId)) {
      throw new ErrorHandler('Replacement exercise must belong to your gym or global exercise library.', 403);
    }
  }

  if (isSkipped && !workoutExercise.isOptional) {
    // Member wants to skip non-optional exercise: allowed with reason logged
  }

  return await workoutRepo.upsertCustomization({
    assignmentId: activeAssignment.id,
    workoutExerciseId,
    replacementExerciseId: replacementExerciseId || null,
    customSets: customSets !== undefined ? customSets : null,
    customReps: customReps !== undefined ? customReps : null,
    customWeight: customWeight !== undefined ? customWeight : null,
    customWeightUnit: customWeightUnit || 'kg',
    customRestSeconds: customRestSeconds !== undefined ? customRestSeconds : null,
    isSkipped: Boolean(isSkipped),
    customizationReason: reason || null
  });
};

export const resetSingleCustomizationService = async (memberId, gymId, workoutExerciseId) => {
  const activeAssignment = await workoutRepo.findActiveAssignment(gymId, memberId);
  if (!activeAssignment) throw new ErrorHandler('Active workout assignment not found.', 404);

  const customRecord = await workoutRepo.findCustomization(activeAssignment.id, workoutExerciseId);
  if (!customRecord) throw new ErrorHandler('No custom adjustments exist for this exercise.', 404);

  await workoutRepo.deleteCustomization(customRecord.id);
  return { success: true, message: 'Exercise reset to gym template default values.' };
};

export const resetAllMemberCustomizationsService = async (memberId, gymId) => {
  const activeAssignment = await workoutRepo.findActiveAssignment(gymId, memberId);
  if (!activeAssignment) throw new ErrorHandler('Active workout assignment not found.', 404);

  await workoutRepo.resetAllCustomizations(activeAssignment.id);
  return { success: true, message: 'All workout customizations reset to gym default values.' };
};

// ============================================================================
// 7. EXERCISE REPLACEMENT REQUESTS SERVICE
// ============================================================================

export const submitReplacementRequestService = async ({ memberId, gymId, workoutExerciseId, currentExerciseId, requestedExerciseId, requestedExerciseName, requestReason }) => {
  const activeAssignment = await workoutRepo.findActiveAssignment(gymId, memberId);
  if (!activeAssignment) {
    throw new ErrorHandler('You do not have an active workout assignment.', 404);
  }

  if (!requestedExerciseId && (!requestedExerciseName || !requestedExerciseName.trim())) {
    throw new ErrorHandler('Please specify either an existing exercise from the library or provide an exercise name.', 400);
  }

  if (requestedExerciseId) {
    const ex = await workoutRepo.findExerciseById(requestedExerciseId);
    if (!ex) throw new ErrorHandler('Selected requested exercise not found.', 404);
  }

  return await workoutRepo.createReplacementRequest({
    gymId,
    memberId,
    assignmentId: activeAssignment.id,
    workoutExerciseId,
    currentExerciseId,
    requestedExerciseId: requestedExerciseId || null,
    requestedExerciseName: requestedExerciseName || null,
    requestReason,
    status: 'pending'
  });
};

export const reviewReplacementRequestService = async (requestId, { action, reviewerRemarks, approvedExerciseId }, gymId, reviewerId) => {
  const req = await workoutRepo.findReplacementRequestById(requestId);
  if (!req) throw new ErrorHandler('Replacement request not found.', 404);
  if (Number(req.gymId) !== Number(gymId)) throw new ErrorHandler('Access denied.', 403);

  if (req.status !== 'pending') {
    throw new ErrorHandler(`Request has already been ${req.status}.`, 400);
  }

  const actorReviewerId = await resolveValidUserActorId(reviewerId);

  if (action === 'approved') {
    const finalExerciseId = approvedExerciseId || req.requestedExerciseId;
    if (!finalExerciseId) {
      throw new ErrorHandler('Please provide an approvedExerciseId from the library to approve this request.', 400);
    }

    const t = await sequelize.transaction();
    try {
      await workoutRepo.updateReplacementRequest(
        requestId,
        {
          status: 'approved',
          reviewedBy: actorReviewerId,
          reviewedAt: new Date(),
          reviewerRemarks,
          approvedExerciseId: finalExerciseId
        },
        t
      );

      // Auto-apply to member workout customizations
      await workoutRepo.upsertCustomization(
        {
          assignmentId: req.assignmentId,
          workoutExerciseId: req.workoutExerciseId,
          replacementExerciseId: finalExerciseId,
          customizationReason: `Trainer approved replacement: ${reviewerRemarks || 'Standard approval'}`
        },
        t
      );

      await t.commit();
      return await workoutRepo.findReplacementRequestById(requestId);
    } catch (err) {
      await t.rollback();
      throw err;
    }
  } else if (action === 'rejected') {
    return await workoutRepo.updateReplacementRequest(requestId, {
      status: 'rejected',
      reviewedBy: actorReviewerId,
      reviewedAt: new Date(),
      reviewerRemarks
    });
  } else {
    throw new ErrorHandler("Action must be 'approved' or 'rejected'.", 400);
  }
};

export const listReplacementRequestsService = async ({ gymId, memberId, status, page = 1, limit = 20 }) => {
  const offset = (Number(page) - 1) * Number(limit);
  const result = await workoutRepo.listReplacementRequests({
    gymId,
    memberId,
    status,
    limit: Number(limit),
    offset
  });

  return {
    total: result.count,
    page: Number(page),
    limit: Number(limit),
    totalPages: Math.ceil(result.count / Number(limit)),
    requests: result.rows
  };
};

// ============================================================================
// 8. TODAY'S WORKOUT SERVICE (MOBILE DASHBOARD)
// ============================================================================

export const getTodayWorkoutService = async (memberId, gymId, targetDate = null) => {
  const gymTimezone = await resolveGymTimezone(gymId);

  // Determine local calendar date & weekday using configured gym timezone
  const dateObj = targetDate ? new Date(targetDate) : new Date();
  const calendarDetails = getCalendarDayDetails(dateObj, gymTimezone);
  const workoutDate = targetDate ? (String(targetDate).includes('T') ? calendarDetails.dateStr : String(targetDate).slice(0, 10)) : calendarDetails.dateStr;
  const currentDayNumber = calendarDetails.dayNumber; // Fixed 1 = Mon ... 7 = Sun

  const assignment = await workoutRepo.findActiveAssignment(gymId, memberId);
  if (!assignment) {
    return {
      hasActivePlan: false,
      hasWorkoutToday: false,
      isRestDay: false,
      message: 'No active workout plan assigned. Please ask your trainer or gym owner to assign a workout plan.'
    };
  }

  // Validate assignment active date range strictly by date strings (YYYY-MM-DD)
  const assignStartStr = String(assignment.startDate).slice(0, 10);
  const assignEndStr = assignment.endDate ? String(assignment.endDate).slice(0, 10) : null;

  if (workoutDate < assignStartStr) {
    return {
      hasActivePlan: false,
      hasWorkoutToday: false,
      isRestDay: false,
      assignmentId: assignment.id,
      workoutName: assignment.workout?.workoutName,
      message: `Workout plan starts on ${assignStartStr}.`
    };
  }

  if (assignEndStr && workoutDate > assignEndStr) {
    return {
      hasActivePlan: false,
      hasWorkoutToday: false,
      isRestDay: false,
      assignmentId: assignment.id,
      workoutName: assignment.workout?.workoutName,
      message: `Workout plan expired on ${assignEndStr}.`
    };
  }

  // Find scheduled day matching today's fixed calendar dayNumber (1 = Mon ... 7 = Sun)
  const schedules = assignment.workout?.schedules || [];
  const scheduleDay = schedules.find((s) => Number(s.dayNumber) === Number(currentDayNumber));

  if (!scheduleDay) {
    return {
      hasActivePlan: true,
      hasWorkoutToday: false,
      isRestDay: false,
      assignmentId: assignment.id,
      workoutName: assignment.workout?.workoutName,
      currentDayNumber,
      calendarDay: calendarDetails.dayLong,
      workoutDate,
      message: 'No schedule configured for today.'
    };
  }

  if (scheduleDay.dayType === 'rest') {
    return {
      hasActivePlan: true,
      hasWorkoutToday: false,
      isRestDay: true,
      assignmentId: assignment.id,
      workoutId: assignment.workout?.id,
      workoutName: assignment.workout?.workoutName,
      scheduleId: scheduleDay.id,
      currentDayNumber,
      calendarDay: calendarDetails.dayLong,
      workoutDate,
      dayName: scheduleDay.dayName,
      dayType: 'rest',
      description: scheduleDay.description || 'Rest & Recovery Day',
      message: 'Today is scheduled as a recovery rest day.'
    };
  }

  // Fetch customizations for this assignment
  const customizations = await workoutRepo.getCustomizationsByAssignment(assignment.id);
  const customMap = new Map();
  customizations.forEach((c) => customMap.set(String(c.workoutExerciseId), c));

  // Fetch progress for this date
  const progressRecords = await workoutRepo.getProgressByDate(memberId, gymId, workoutDate);
  const progressMap = new Map();
  progressRecords.forEach((p) => {
    const key = `${p.workoutExerciseId}_${p.setNumber}`;
    progressMap.set(key, p);
  });

  // Calculate muscle groups and exercises
  const muscleGroupsSet = new Set();
  let totalExercises = 0;
  let completedExercises = 0;

  const exercises = (scheduleDay.workoutExercises || [])
    .filter((we) => we.isActive)
    .sort((a, b) => a.exerciseOrder - b.exerciseOrder)
    .map((we) => {
      totalExercises++;
      const custom = customMap.get(String(we.id));
      const effectiveExercise = custom?.replacementExercise || we.exercise;

      if (effectiveExercise?.muscleGroup) {
        muscleGroupsSet.add(effectiveExercise.muscleGroup);
      }

      const totalSets = custom?.customSets || we.defaultSets;
      const targetReps = custom?.customReps || we.defaultReps;
      const targetWeight = custom?.customWeight !== undefined && custom?.customWeight !== null ? custom.customWeight : we.defaultWeight;
      const weightUnit = custom?.customWeightUnit || we.weightUnit;
      const restSeconds = custom?.customRestSeconds !== undefined && custom?.customRestSeconds !== null ? custom.customRestSeconds : we.defaultRestSeconds;

      // Check set progress
      const setList = [];
      let exerciseCompletedSets = 0;

      for (let s = 1; s <= totalSets; s++) {
        const prog = progressMap.get(`${we.id}_${s}`);
        const isDone = prog?.isCompleted || false;
        if (isDone) exerciseCompletedSets++;

        setList.push({
          setNumber: s,
          targetReps,
          actualReps: prog?.actualReps || null,
          targetWeight,
          actualWeight: prog?.actualWeight || null,
          weightUnit,
          isCompleted: isDone,
          completedAt: prog?.completedAt || null
        });
      }

      const isExerciseFinished = totalSets > 0 && exerciseCompletedSets === totalSets;
      if (isExerciseFinished) completedExercises++;

      return {
        workoutExerciseId: we.id,
        exerciseId: effectiveExercise?.id,
        exerciseName: effectiveExercise?.exerciseName,
        muscleGroup: effectiveExercise?.muscleGroup,
        equipment: effectiveExercise?.equipment,
        difficultyLevel: effectiveExercise?.difficultyLevel,
        imageUrl: effectiveExercise?.imageUrl,
        videoUrl: effectiveExercise?.videoUrl,
        instructions: effectiveExercise?.instructions,
        exerciseOrder: we.exerciseOrder,
        isOptional: we.isOptional,
        isSkipped: custom?.isSkipped || false,
        isReplaced: Boolean(custom?.replacementExerciseId),
        replacementExercise: custom?.replacementExercise || null,
        isCustomized: Boolean(custom),
        targetValues: {
          sets: totalSets,
          reps: targetReps,
          weight: targetWeight,
          weightUnit,
          restSeconds
        },
        gymDefaultValues: {
          sets: we.defaultSets,
          reps: we.defaultReps,
          weight: we.defaultWeight,
          weightUnit: we.weightUnit,
          restSeconds: we.defaultRestSeconds
        },
        sets: setList,
        isCompleted: isExerciseFinished
      };
    });

  const completionPercentage = totalExercises > 0 ? Math.round((completedExercises / totalExercises) * 100) : 0;

  return {
    hasActivePlan: true,
    hasWorkoutToday: true,
    assignmentId: assignment.id,
    workoutId: assignment.workout.id,
    workoutName: assignment.workout.workoutName,
    workoutGoal: assignment.workout.workoutGoal,
    currentDayNumber,
    calendarDay: calendarDetails.dayLong,
    workoutDate,
    scheduleId: scheduleDay.id,
    dayName: scheduleDay.dayName,
    dayType: scheduleDay.dayType,
    estimatedMinutes: scheduleDay.estimatedMinutes || assignment.workout.estimatedMinutes || 45,
    muscleGroups: Array.from(muscleGroupsSet),
    totalExercises,
    completedExercises,
    completionPercentage,
    isCompleted: totalExercises > 0 && completedExercises === totalExercises,
    isRestDay: false,
    exercises
  };
};

// ============================================================================
// 9. WORKOUT EXECUTION & PROGRESS SERVICE
// ============================================================================

export const startWorkoutSessionService = async (memberId, gymId, { assignmentId, scheduleId, workoutDate }) => {
  const date = workoutDate || new Date().toISOString().split('T')[0];

  // If session already started for this date, reuse same session ID
  const latestSession = await workoutRepo.getLatestActiveSession(memberId, gymId, date);
  const sessionId = latestSession ? latestSession.sessionId : uuidv4();

  return {
    sessionId,
    workoutDate: date,
    message: latestSession ? 'Resumed active workout session.' : 'New workout session started.'
  };
};

export const saveProgressSetService = async (memberId, gymId, setData) => {
  const {
    sessionId,
    assignmentId,
    scheduleId,
    workoutExerciseId,
    exerciseId,
    workoutDate,
    setNumber,
    targetReps,
    actualReps,
    targetWeight,
    actualWeight,
    weightUnit,
    isCompleted = true,
    notes
  } = setData;

  const date = workoutDate || new Date().toISOString().split('T')[0];

  // Auto-resolve active assignment if not passed
  let resolvedAssignmentId = assignmentId;
  if (!resolvedAssignmentId) {
    const active = await workoutRepo.findActiveAssignment(gymId, memberId);
    if (active) resolvedAssignmentId = active.id;
  }

  // Auto-resolve workoutExerciseId if missing
  let resolvedWorkoutExerciseId = workoutExerciseId;
  if (!resolvedWorkoutExerciseId && scheduleId && exerciseId) {
    const we = await workoutRepo.findWorkoutExerciseByScheduleAndExercise(scheduleId, exerciseId);
    if (we) resolvedWorkoutExerciseId = we.id;
  }

  return await workoutRepo.upsertProgressSet({
    sessionId: sessionId || null,
    assignmentId: resolvedAssignmentId || null,
    scheduleId,
    workoutExerciseId: resolvedWorkoutExerciseId || null,
    exerciseId,
    memberId,
    gymId,
    workoutDate: date,
    setNumber: Number(setNumber) || 1,
    targetReps: targetReps ? Number(targetReps) : null,
    actualReps: actualReps !== undefined ? Number(actualReps) : null,
    targetWeight: targetWeight ? Number(targetWeight) : null,
    actualWeight: actualWeight !== undefined ? Number(actualWeight) : null,
    weightUnit: weightUnit || 'kg',
    isCompleted: isCompleted !== false,
    completedAt: isCompleted !== false ? new Date() : null,
    notes
  });
};

export const completeWorkoutSessionService = async (memberId, gymId, { sessionId, scheduleId, totalDurationMinutes, caloriesBurned, difficultyRating, notes, workoutDate }) => {
  const date = workoutDate || new Date().toISOString().split('T')[0];
  let progressRecords = [];
  if (sessionId) {
    progressRecords = await workoutRepo.getProgressBySession(sessionId);
  } else {
    progressRecords = await workoutRepo.getProgressByDate(memberId, gymId, date);
  }

  const completedSets = progressRecords.filter((p) => p.isCompleted).length;
  return {
    success: true,
    message: 'Workout session completed successfully!',
    sessionId: sessionId || null,
    scheduleId: scheduleId || null,
    workoutDate: date,
    totalDurationMinutes: totalDurationMinutes || null,
    caloriesBurned: caloriesBurned || null,
    difficultyRating: difficultyRating || null,
    totalLoggedSets: progressRecords.length,
    completedSets,
    isFullyCompleted: completedSets > 0
  };
};

// ============================================================================
// 10. WORKOUT HISTORY & PROGRESS REPORTS SERVICE
// ============================================================================

export const getWeeklyWorkoutProgressService = async (memberId, gymId, refDate = null, weekOffset = 0) => {
  const gymTimezone = await resolveGymTimezone(gymId);

  // Calculate Monday through Sunday dates using gym timezone and weekOffset
  const dateObj = refDate ? new Date(refDate) : new Date();
  const weekRange = getCalendarWeekRange(dateObj, Number(weekOffset) || 0, gymTimezone);

  const startDate = weekRange.startDate;
  const endDate = weekRange.endDate;

  // Retrieve active assignment to determine weekly rest days and schedules
  const assignment = await workoutRepo.findActiveAssignment(gymId, memberId);
  const schedules = assignment?.workout?.schedules || [];
  const scheduleDayMap = new Map();
  schedules.forEach((s) => scheduleDayMap.set(Number(s.dayNumber), s));

  // Get completed progress records for member across this week
  const progressResult = await workoutRepo.getMemberProgressHistory({
    memberId,
    gymId,
    startDate,
    endDate,
    limit: 1000
  });

  // Group completed workout dates
  const completedDateSet = new Set();
  progressResult.rows.forEach((p) => {
    if (p.isCompleted) {
      completedDateSet.add(p.workoutDate);
    }
  });

  let totalRestDays = 0;
  let totalScheduledWorkouts = 0;

  const weekDays = weekRange.days.map((wd) => {
    const sch = scheduleDayMap.get(wd.dayNumber);
    const isRest = sch ? sch.dayType === 'rest' : wd.dayNumber === 7;
    const isCompleted = completedDateSet.has(wd.date);

    if (isRest) {
      totalRestDays++;
    } else {
      totalScheduledWorkouts++;
    }

    let dayTitle = 'Scheduled';
    if (isCompleted) {
      dayTitle = 'Workout Completed';
    } else if (isRest) {
      dayTitle = 'Rest Day';
    }

    return {
      day: wd.dayName,
      dayNumber: wd.dayNumber,
      date: wd.date,
      dayTitle,
      completed: isCompleted,
      isCompleted,
      isRestDay: isRest,
      scheduleId: sch?.id || null
    };
  });

  const completedCount = completedDateSet.size;
  // Weekly goal equals non-rest workout days (defaults to 6 if no schedules)
  const weeklyGoal = totalScheduledWorkouts > 0 ? totalScheduledWorkouts : 6;
  const percentage = Math.min(100, Math.round((completedCount / weeklyGoal) * 100));

  return {
    startDate,
    endDate,
    weeklyGoal,
    completed: completedCount,
    percentage,
    weekDays
  };
};

export const getWorkoutHistoryService = async ({ memberId, gymId, startDate, endDate, page = 1, limit = 20 }) => {
  const offset = (Number(page) - 1) * Number(limit);
  const result = await workoutRepo.getMemberProgressHistory({
    memberId,
    gymId,
    startDate,
    endDate,
    limit: Number(limit),
    offset
  });

  return {
    total: result.count,
    page: Number(page),
    limit: Number(limit),
    totalPages: Math.ceil(result.count / Number(limit)),
    history: result.rows
  };
};


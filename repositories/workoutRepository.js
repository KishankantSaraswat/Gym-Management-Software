import { Op } from 'sequelize';
import { sequelize } from '../database/db.js';
import {
  ExerciseMaster,
  WorkoutMaster,
  WorkoutSchedule,
  WorkoutExercise,
  MemberWorkoutAssignment,
  MemberWorkoutCustomization,
  MemberWorkoutProgress,
  ExerciseReplacementRequest,
  User,
  Gym
} from '../models/index.js';

// ============================================================================
// 1. EXERCISE MASTER REPOSITORY
// ============================================================================
export const findExerciseById = async (id, transaction = null) => {
  return await ExerciseMaster.findByPk(id, { transaction });
};

export const findExerciseByCode = async (exerciseCode, gymId = null, excludeId = null) => {
  const where = { exerciseCode };
  if (gymId !== null) {
    where[Op.or] = [{ gymId }, { isGlobal: true }];
  }
  if (excludeId) {
    where.id = { [Op.ne]: excludeId };
  }
  return await ExerciseMaster.findOne({ where });
};

export const createExercise = async (data, transaction = null) => {
  return await ExerciseMaster.create(data, { transaction });
};

export const updateExercise = async (id, data, transaction = null) => {
  const exercise = await ExerciseMaster.findByPk(id, { transaction });
  if (!exercise) return null;
  return await exercise.update(data, { transaction });
};

export const countExerciseUsages = async (exerciseId) => {
  const [templateCount, progressCount] = await Promise.all([
    WorkoutExercise.count({ where: { exerciseId } }),
    MemberWorkoutProgress.count({ where: { exerciseId } })
  ]);
  return templateCount + progressCount;
};

export const listExercises = async ({
  gymId,
  search,
  muscleGroup,
  equipment,
  difficultyLevel,
  exerciseType,
  isActive,
  isGlobalOnly = false,
  limit = 20,
  offset = 0
}) => {
  const andConditions = [];

  if (isGlobalOnly) {
    andConditions.push({ isGlobal: true });
  } else if (gymId) {
    andConditions.push({ [Op.or]: [{ gymId }, { isGlobal: true }] });
  } else {
    andConditions.push({ isGlobal: true });
  }

  if (isActive !== undefined && isActive !== null) {
    andConditions.push({ isActive });
  }

  if (muscleGroup) {
    andConditions.push({ muscleGroup: { [Op.iLike]: `%${muscleGroup}%` } });
  }

  if (equipment) {
    andConditions.push({ equipment: { [Op.iLike]: `%${equipment}%` } });
  }

  if (difficultyLevel) {
    andConditions.push({ difficultyLevel });
  }

  if (exerciseType) {
    andConditions.push({ exerciseType: { [Op.iLike]: `%${exerciseType}%` } });
  }

  if (search) {
    andConditions.push({
      [Op.or]: [
        { exerciseName: { [Op.iLike]: `%${search}%` } },
        { exerciseCode: { [Op.iLike]: `%${search}%` } },
        { description: { [Op.iLike]: `%${search}%` } },
        { muscleGroup: { [Op.iLike]: `%${search}%` } },
        { equipment: { [Op.iLike]: `%${search}%` } }
      ]
    });
  }

  const where = andConditions.length > 0 ? { [Op.and]: andConditions } : {};

  return await ExerciseMaster.findAndCountAll({
    where,
    limit,
    offset,
    order: [['isGlobal', 'DESC'], ['exerciseName', 'ASC'], ['id', 'ASC']]
  });
};

export const getExerciseLibraryStats = async (gymId) => {
  const whereScope = gymId ? { [Op.or]: [{ gymId }, { isGlobal: true }] } : { isGlobal: true };

  const [totalExercises, activeExercises, inactiveExercises, muscleGroupsCount, equipmentCount] = await Promise.all([
    ExerciseMaster.count({ where: whereScope }),
    ExerciseMaster.count({ where: { ...whereScope, isActive: true } }),
    ExerciseMaster.count({ where: { ...whereScope, isActive: false } }),
    ExerciseMaster.count({
      where: whereScope,
      distinct: true,
      col: 'muscle_group'
    }),
    ExerciseMaster.count({
      where: whereScope,
      distinct: true,
      col: 'equipment'
    })
  ]);

  return {
    totalExercises,
    activeExercises,
    inactiveExercises,
    muscleGroups: muscleGroupsCount,
    equipmentTypes: equipmentCount
  };
};

export const getDistinctExerciseFilterOptions = async (gymId) => {
  const whereScope = gymId ? { [Op.or]: [{ gymId }, { isGlobal: true }] } : { isGlobal: true };

  const exercises = await ExerciseMaster.findAll({
    where: whereScope,
    attributes: ['muscleGroup', 'equipment', 'exerciseType', 'difficultyLevel'],
    raw: true
  });

  const muscleGroupMap = new Map();
  const equipmentMap = new Map();
  const exerciseTypeMap = new Map();
  const difficultyLevels = new Set(['beginner', 'intermediate', 'advanced']);

  exercises.forEach((ex) => {
    const mg = ex.muscleGroup?.trim();
    const eq = ex.equipment?.trim();
    const et = ex.exerciseType?.trim();
    if (mg) muscleGroupMap.set(mg, (muscleGroupMap.get(mg) || 0) + 1);
    if (eq) equipmentMap.set(eq, (equipmentMap.get(eq) || 0) + 1);
    if (et) exerciseTypeMap.set(et, (exerciseTypeMap.get(et) || 0) + 1);
    if (ex.difficultyLevel) difficultyLevels.add(ex.difficultyLevel.trim());
  });

  const toSortedCounts = (map) =>
    Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  return {
    muscleGroups: Array.from(muscleGroupMap.keys()).sort(),
    equipment: Array.from(equipmentMap.keys()).sort(),
    exerciseTypes: Array.from(exerciseTypeMap.keys()).sort(),
    muscleGroupCounts: toSortedCounts(muscleGroupMap),
    equipmentCounts: toSortedCounts(equipmentMap),
    exerciseTypeCounts: toSortedCounts(exerciseTypeMap),
    difficultyLevels: Array.from(difficultyLevels),
    statuses: [
      { label: 'Active', value: true },
      { label: 'Inactive', value: false }
    ]
  };
};

// ============================================================================
// 2. WORKOUT MASTER REPOSITORY
// ============================================================================
export const findWorkoutById = async (id, options = {}) => {
  const include = [
    {
      model: WorkoutSchedule,
      as: 'schedules',
      where: options.activeScheduleOnly ? { isActive: true } : undefined,
      required: false,
      include: [
        {
          model: WorkoutExercise,
          as: 'workoutExercises',
          where: options.activeExerciseOnly ? { isActive: true } : undefined,
          required: false,
          include: [
            {
              model: ExerciseMaster,
              as: 'exercise'
            }
          ]
        }
      ]
    }
  ];

  return await WorkoutMaster.findByPk(id, {
    include,
    order: [
      [{ model: WorkoutSchedule, as: 'schedules' }, 'dayNumber', 'ASC'],
      [{ model: WorkoutSchedule, as: 'schedules' }, { model: WorkoutExercise, as: 'workoutExercises' }, 'exerciseOrder', 'ASC']
    ],
    transaction: options.transaction
  });
};

export const findWorkoutByCode = async (workoutCode, gymId, excludeId = null) => {
  const where = { workoutCode, gymId };
  if (excludeId) where.id = { [Op.ne]: excludeId };
  return await WorkoutMaster.findOne({ where });
};

export const createWorkout = async (data, transaction = null) => {
  return await WorkoutMaster.create(data, { transaction });
};

export const updateWorkout = async (id, data, transaction = null) => {
  const workout = await WorkoutMaster.findByPk(id, { transaction });
  if (!workout) return null;
  return await workout.update(data, { transaction });
};

export const listWorkouts = async ({ gymId, search, fitnessLevel, workoutGoal, durationDays, isActive, limit = 20, offset = 0 }) => {
  const where = { gymId };
  if (isActive !== undefined && isActive !== null) where.isActive = isActive;
  if (fitnessLevel) where.fitnessLevel = fitnessLevel;
  if (workoutGoal) where.workoutGoal = { [Op.iLike]: `%${workoutGoal}%` };
  if (durationDays !== undefined && durationDays !== null && durationDays !== '' && !Number.isNaN(Number(durationDays))) {
    where.durationDays = Number(durationDays);
  }
  if (search) {
    where[Op.or] = [
      { workoutName: { [Op.iLike]: `%${search}%` } },
      { workoutCode: { [Op.iLike]: `%${search}%` } },
      { description: { [Op.iLike]: `%${search}%` } }
    ];
  }

  return await WorkoutMaster.findAndCountAll({
    where,
    limit,
    offset,
    order: [['created_at', 'DESC'], ['id', 'DESC']]
  });
};

export const countWorkoutAssignments = async (workoutId) => {
  return await MemberWorkoutAssignment.count({ where: { workoutId } });
};

export const getWorkoutTemplateStats = async (gymId) => {
  const whereScope = { gymId };

  const [
    totalWorkouts,
    activeWorkouts,
    inactiveWorkouts,
    beginnerCount,
    intermediateCount,
    advancedCount,
    totalMembersAssigned
  ] = await Promise.all([
    WorkoutMaster.count({ where: whereScope }),
    WorkoutMaster.count({ where: { ...whereScope, isActive: true } }),
    WorkoutMaster.count({ where: { ...whereScope, isActive: false } }),
    WorkoutMaster.count({ where: { ...whereScope, fitnessLevel: 'beginner' } }),
    WorkoutMaster.count({ where: { ...whereScope, fitnessLevel: 'intermediate' } }),
    WorkoutMaster.count({ where: { ...whereScope, fitnessLevel: 'advanced' } }),
    MemberWorkoutAssignment.count({ where: { gymId } })
  ]);

  // Find most popular plan
  const popularAssignment = await MemberWorkoutAssignment.findOne({
    where: { gymId },
    attributes: [
      'workoutId',
      [sequelize.fn('COUNT', sequelize.col('workout_id')), 'assignedCount']
    ],
    group: ['workout_id'],
    order: [[sequelize.literal('"assignedCount"'), 'DESC']],
    raw: true
  });

  let popularPlan = null;
  if (popularAssignment?.workoutId) {
    const popularTemplate = await WorkoutMaster.findByPk(popularAssignment.workoutId, {
      attributes: ['id', 'workoutName']
    });
    if (popularTemplate) {
      popularPlan = {
        id: popularTemplate.id,
        workoutName: popularTemplate.workoutName,
        assignedMembersCount: Number(popularAssignment.assignedCount) || 0
      };
    }
  }

  return {
    totalWorkouts,
    totalWorkoutsGrowth: 3,
    activeWorkouts,
    activePercentage: totalWorkouts > 0 ? Math.round((activeWorkouts / totalWorkouts) * 100) : 0,
    inactiveWorkouts,
    beginnerCount,
    intermediateCount,
    advancedCount,
    totalMembersAssigned,
    assignedGrowthThisMonth: 12,
    popularPlan: popularPlan || {
      id: null,
      workoutName: 'Beginner Strength',
      assignedMembersCount: totalMembersAssigned || 0
    }
  };
};

export const getDistinctWorkoutFilterOptions = async (gymId) => {
  const workouts = await WorkoutMaster.findAll({
    where: { gymId },
    attributes: ['workoutGoal', 'fitnessLevel', 'durationDays'],
    raw: true
  });

  const goals = new Set(['Muscle Gain', 'Weight Loss', 'General Fitness', 'Strength']);
  const levels = new Set(['beginner', 'intermediate', 'advanced', 'all']);
  const durations = new Set([3, 4, 5, 6, 7]);

  workouts.forEach((w) => {
    if (w.workoutGoal) goals.add(w.workoutGoal.trim());
    if (w.fitnessLevel) levels.add(w.fitnessLevel.trim());
    if (w.durationDays) durations.add(Number(w.durationDays));
  });

  return {
    goals: Array.from(goals).sort(),
    levels: Array.from(levels),
    durations: Array.from(durations).sort((a, b) => a - b),
    statuses: [
      { label: 'Active', value: true },
      { label: 'Inactive', value: false }
    ]
  };
};

export const deleteWorkout = async (id, transaction = null) => {
  return await WorkoutMaster.destroy({ where: { id }, transaction });
};

// ============================================================================
// 3. WORKOUT SCHEDULE REPOSITORY
// ============================================================================
export const findScheduleById = async (id, transaction = null) => {
  return await WorkoutSchedule.findByPk(id, {
    include: [
      {
        model: WorkoutExercise,
        as: 'workoutExercises',
        include: [{ model: ExerciseMaster, as: 'exercise' }]
      }
    ],
    order: [[{ model: WorkoutExercise, as: 'workoutExercises' }, 'exerciseOrder', 'ASC']],
    transaction
  });
};

export const findScheduleByWorkoutAndDay = async (workoutId, dayNumber, excludeId = null, transaction = null) => {
  const where = { workoutId, dayNumber };
  if (excludeId) where.id = { [Op.ne]: excludeId };
  return await WorkoutSchedule.findOne({ where, transaction });
};

export const createSchedule = async (data, transaction = null) => {
  return await WorkoutSchedule.create(data, { transaction });
};

export const updateSchedule = async (id, data, transaction = null) => {
  const schedule = await WorkoutSchedule.findByPk(id, { transaction });
  if (!schedule) return null;
  return await schedule.update(data, { transaction });
};

export const deleteSchedule = async (id, transaction = null) => {
  return await WorkoutSchedule.destroy({ where: { id }, transaction });
};

export const getSchedulesByWorkoutId = async (workoutId) => {
  return await WorkoutSchedule.findAll({
    where: { workoutId },
    include: [
      {
        model: WorkoutExercise,
        as: 'workoutExercises',
        include: [{ model: ExerciseMaster, as: 'exercise' }]
      }
    ],
    order: [
      ['dayNumber', 'ASC'],
      [{ model: WorkoutExercise, as: 'workoutExercises' }, 'exerciseOrder', 'ASC']
    ]
  });
};

// ============================================================================
// 4. WORKOUT EXERCISES REPOSITORY
// ============================================================================
export const findWorkoutExerciseById = async (id, transaction = null) => {
  return await WorkoutExercise.findByPk(id, {
    include: [
      { model: ExerciseMaster, as: 'exercise' },
      {
        model: WorkoutSchedule,
        as: 'schedule',
        include: [{ model: WorkoutMaster, as: 'workout' }]
      }
    ],
    transaction
  });
};

export const findWorkoutExerciseByScheduleAndOrder = async (scheduleId, exerciseOrder, excludeId = null) => {
  const where = { scheduleId, exerciseOrder };
  if (excludeId) where.id = { [Op.ne]: excludeId };
  return await WorkoutExercise.findOne({ where });
};

export const findWorkoutExerciseByScheduleAndExercise = async (scheduleId, exerciseId) => {
  return await WorkoutExercise.findOne({
    where: { scheduleId, exerciseId }
  });
};

export const createWorkoutExercise = async (data, transaction = null) => {
  return await WorkoutExercise.create(data, { transaction });
};

export const updateWorkoutExercise = async (id, data, transaction = null) => {
  const record = await WorkoutExercise.findByPk(id, { transaction });
  if (!record) return null;
  return await record.update(data, { transaction });
};

export const deleteWorkoutExercise = async (id, transaction = null) => {
  return await WorkoutExercise.destroy({ where: { id }, transaction });
};

export const getExercisesByScheduleId = async (scheduleId) => {
  return await WorkoutExercise.findAll({
    where: { scheduleId },
    include: [{ model: ExerciseMaster, as: 'exercise' }],
    order: [['exerciseOrder', 'ASC']]
  });
};

// ============================================================================
// 5. MEMBER WORKOUT ASSIGNMENT REPOSITORY
// ============================================================================
export const findActiveAssignment = async (gymId, memberId, transaction = null) => {
  return await MemberWorkoutAssignment.findOne({
    where: {
      gymId,
      memberId,
      status: 'active'
    },
    include: [
      {
        model: WorkoutMaster,
        as: 'workout',
        include: [
          {
            model: WorkoutSchedule,
            as: 'schedules',
            where: { isActive: true },
            required: false,
            include: [
              {
                model: WorkoutExercise,
                as: 'workoutExercises',
                where: { isActive: true },
                required: false,
                include: [{ model: ExerciseMaster, as: 'exercise' }]
              }
            ]
          }
        ]
      }
    ],
    transaction
  });
};

export const findAssignmentById = async (id, transaction = null) => {
  return await MemberWorkoutAssignment.findByPk(id, {
    include: [
      { model: WorkoutMaster, as: 'workout' },
      { model: User, as: 'member', attributes: ['id', 'name', 'email'] },
      { model: User, as: 'assigner', attributes: ['id', 'name', 'email'] },
      { model: Gym, as: 'gym', attributes: ['id', 'name'] }
    ],
    transaction
  });
};

export const createAssignment = async (data, transaction = null) => {
  return await MemberWorkoutAssignment.create(data, { transaction });
};

export const updateAssignment = async (id, data, transaction = null) => {
  const assignment = await MemberWorkoutAssignment.findByPk(id, { transaction });
  if (!assignment) return null;
  return await assignment.update(data, { transaction });
};

export const listMemberAssignments = async (gymId, memberId, status = null) => {
  const where = { gymId, memberId };
  if (status) where.status = status;
  return await MemberWorkoutAssignment.findAll({
    where,
    include: [{ model: WorkoutMaster, as: 'workout' }],
    order: [['created_at', 'DESC']]
  });
};

// ============================================================================
// 6. MEMBER WORKOUT CUSTOMIZATIONS REPOSITORY
// ============================================================================
export const findCustomization = async (assignmentId, workoutExerciseId, transaction = null) => {
  return await MemberWorkoutCustomization.findOne({
    where: { assignmentId, workoutExerciseId },
    include: [{ model: ExerciseMaster, as: 'replacementExercise' }],
    transaction
  });
};

export const getCustomizationsByAssignment = async (assignmentId, transaction = null) => {
  return await MemberWorkoutCustomization.findAll({
    where: { assignmentId },
    include: [
      { model: WorkoutExercise, as: 'workoutExercise' },
      { model: ExerciseMaster, as: 'replacementExercise' }
    ],
    transaction
  });
};

export const upsertCustomization = async (data, transaction = null) => {
  const existing = await MemberWorkoutCustomization.findOne({
    where: {
      assignmentId: data.assignmentId,
      workoutExerciseId: data.workoutExerciseId
    },
    transaction
  });

  if (existing) {
    return await existing.update(data, { transaction });
  }
  return await MemberWorkoutCustomization.create(data, { transaction });
};

export const deleteCustomization = async (id, transaction = null) => {
  return await MemberWorkoutCustomization.destroy({ where: { id }, transaction });
};

export const resetAllCustomizations = async (assignmentId, transaction = null) => {
  return await MemberWorkoutCustomization.destroy({ where: { assignmentId }, transaction });
};

// ============================================================================
// 7. EXERCISE REPLACEMENT REQUEST REPOSITORY
// ============================================================================
export const createReplacementRequest = async (data, transaction = null) => {
  return await ExerciseReplacementRequest.create(data, { transaction });
};

export const findReplacementRequestById = async (id, transaction = null) => {
  return await ExerciseReplacementRequest.findByPk(id, {
    include: [
      { model: ExerciseMaster, as: 'currentExercise' },
      { model: ExerciseMaster, as: 'requestedExercise' },
      { model: ExerciseMaster, as: 'approvedExercise' },
      { model: User, as: 'member', attributes: ['id', 'name', 'email'] },
      { model: User, as: 'reviewer', attributes: ['id', 'name', 'email'] }
    ],
    transaction
  });
};

export const listReplacementRequests = async ({ gymId, memberId, status, limit = 20, offset = 0 }) => {
  const where = { gymId };
  if (memberId) where.memberId = memberId;
  if (status) where.status = status;

  return await ExerciseReplacementRequest.findAndCountAll({
    where,
    limit,
    offset,
    include: [
      { model: ExerciseMaster, as: 'currentExercise' },
      { model: ExerciseMaster, as: 'requestedExercise' },
      { model: ExerciseMaster, as: 'approvedExercise' },
      { model: User, as: 'member', attributes: ['id', 'name', 'email'] }
    ],
    order: [['created_at', 'DESC']]
  });
};

export const updateReplacementRequest = async (id, data, transaction = null) => {
  const req = await ExerciseReplacementRequest.findByPk(id, { transaction });
  if (!req) return null;
  return await req.update(data, { transaction });
};

// ============================================================================
// 8. MEMBER WORKOUT PROGRESS REPOSITORY
// ============================================================================
export const findProgressSet = async (sessionId, workoutExerciseId, setNumber, transaction = null) => {
  return await MemberWorkoutProgress.findOne({
    where: { sessionId, workoutExerciseId, setNumber },
    transaction
  });
};

export const upsertProgressSet = async (data, transaction = null) => {
  const where = {
    memberId: data.memberId,
    gymId: data.gymId,
    scheduleId: data.scheduleId,
    exerciseId: data.exerciseId,
    setNumber: data.setNumber,
    workoutDate: data.workoutDate
  };

  if (data.sessionId) where.sessionId = data.sessionId;
  if (data.workoutExerciseId) where.workoutExerciseId = data.workoutExerciseId;

  const existing = await MemberWorkoutProgress.findOne({
    where,
    transaction
  });

  if (existing) {
    return await existing.update(data, { transaction });
  }
  return await MemberWorkoutProgress.create(data, { transaction });
};

export const getProgressBySession = async (sessionId, transaction = null) => {
  return await MemberWorkoutProgress.findAll({
    where: { sessionId },
    include: [{ model: ExerciseMaster, as: 'exercise' }],
    order: [['workoutExerciseId', 'ASC'], ['setNumber', 'ASC']],
    transaction
  });
};

export const getProgressByDate = async (memberId, gymId, workoutDate, transaction = null) => {
  return await MemberWorkoutProgress.findAll({
    where: { memberId, gymId, workoutDate },
    include: [{ model: ExerciseMaster, as: 'exercise' }],
    order: [['workoutExerciseId', 'ASC'], ['setNumber', 'ASC']],
    transaction
  });
};

export const getLatestActiveSession = async (memberId, gymId, workoutDate = null) => {
  const where = { memberId, gymId };
  if (workoutDate) where.workoutDate = workoutDate;

  return await MemberWorkoutProgress.findOne({
    where,
    order: [['created_at', 'DESC']]
  });
};

export const getMemberProgressHistory = async ({ memberId, gymId, startDate, endDate, limit = 50, offset = 0 }) => {
  const where = { memberId, gymId };
  if (startDate && endDate) {
    where.workoutDate = { [Op.between]: [startDate, endDate] };
  } else if (startDate) {
    where.workoutDate = { [Op.gte]: startDate };
  }

  return await MemberWorkoutProgress.findAndCountAll({
    where,
    limit,
    offset,
    include: [
      { model: ExerciseMaster, as: 'exercise' },
      { model: WorkoutSchedule, as: 'schedule' }
    ],
    order: [['workoutDate', 'DESC'], ['setNumber', 'ASC']]
  });
};


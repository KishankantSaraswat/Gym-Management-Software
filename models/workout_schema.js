import { DataTypes } from 'sequelize';
import { sequelize } from '../database/db.js';

/**
 * 1. Exercise Master Model
 */
export const ExerciseMaster = sequelize.define('ExerciseMaster', {
  id: {
    type: DataTypes.BIGINT,
    autoIncrement: true,
    primaryKey: true
  },
  gymId: {
    type: DataTypes.INTEGER,
    allowNull: true,
    field: 'gym_id'
  },
  exerciseName: {
    type: DataTypes.STRING(150),
    allowNull: false,
    field: 'exercise_name'
  },
  exerciseCode: {
    type: DataTypes.STRING(50),
    allowNull: true,
    field: 'exercise_code'
  },
  description: {
    type: DataTypes.TEXT,
    allowNull: true
  },
  muscleGroup: {
    type: DataTypes.STRING(80),
    allowNull: true,
    field: 'muscle_group'
  },
  secondaryMuscleGroups: {
    type: DataTypes.ARRAY(DataTypes.TEXT),
    allowNull: true,
    field: 'secondary_muscle_groups'
  },
  equipment: {
    type: DataTypes.STRING(100),
    allowNull: true
  },
  exerciseType: {
    type: DataTypes.STRING(50),
    allowNull: true,
    field: 'exercise_type'
  },
  difficultyLevel: {
    type: DataTypes.ENUM('beginner', 'intermediate', 'advanced'),
    allowNull: true,
    field: 'difficulty_level'
  },
  instructions: {
    type: DataTypes.TEXT,
    allowNull: true
  },
  imageUrl: {
    type: DataTypes.TEXT,
    allowNull: true,
    field: 'image_url'
  },
  videoUrl: {
    type: DataTypes.TEXT,
    allowNull: true,
    field: 'video_url'
  },
  isGlobal: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: false,
    field: 'is_global'
  },
  isActive: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: true,
    field: 'is_active'
  },
  createdBy: {
    type: DataTypes.INTEGER,
    allowNull: true,
    field: 'created_by'
  },
  updatedBy: {
    type: DataTypes.INTEGER,
    allowNull: true,
    field: 'updated_by'
  }
}, {
  tableName: 'exercise_master',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at'
});

/**
 * 2. Workout Master Model
 */
export const WorkoutMaster = sequelize.define('WorkoutMaster', {
  id: {
    type: DataTypes.BIGINT,
    autoIncrement: true,
    primaryKey: true
  },
  gymId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'gym_id'
  },
  workoutName: {
    type: DataTypes.STRING(150),
    allowNull: false,
    field: 'workout_name'
  },
  workoutCode: {
    type: DataTypes.STRING(50),
    allowNull: true,
    field: 'workout_code'
  },
  description: {
    type: DataTypes.TEXT,
    allowNull: true
  },
  fitnessLevel: {
    type: DataTypes.ENUM('beginner', 'intermediate', 'advanced', 'all'),
    allowNull: true,
    defaultValue: 'all',
    field: 'fitness_level'
  },
  workoutGoal: {
    type: DataTypes.STRING(50),
    allowNull: true,
    field: 'workout_goal'
  },
  durationDays: {
    type: DataTypes.INTEGER,
    allowNull: false,
    defaultValue: 7,
    field: 'duration_days',
    validate: { min: 1 }
  },
  estimatedMinutes: {
    type: DataTypes.INTEGER,
    allowNull: true,
    field: 'estimated_minutes',
    validate: { min: 0 }
  },
  isActive: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: true,
    field: 'is_active'
  },
  createdBy: {
    type: DataTypes.INTEGER,
    allowNull: true,
    field: 'created_by'
  },
  updatedBy: {
    type: DataTypes.INTEGER,
    allowNull: true,
    field: 'updated_by'
  }
}, {
  tableName: 'workout_master',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at'
});

/**
 * 3. Workout Schedule Model
 */
export const WorkoutSchedule = sequelize.define('WorkoutSchedule', {
  id: {
    type: DataTypes.BIGINT,
    autoIncrement: true,
    primaryKey: true
  },
  workoutId: {
    type: DataTypes.BIGINT,
    allowNull: false,
    field: 'workout_id'
  },
  dayNumber: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'day_number',
    validate: { min: 1 }
  },
  dayName: {
    type: DataTypes.STRING(50),
    allowNull: false,
    field: 'day_name'
  },
  dayType: {
    type: DataTypes.ENUM('workout', 'rest'),
    allowNull: false,
    defaultValue: 'workout',
    field: 'day_type'
  },
  description: {
    type: DataTypes.TEXT,
    allowNull: true
  },
  estimatedMinutes: {
    type: DataTypes.INTEGER,
    allowNull: true,
    field: 'estimated_minutes',
    validate: { min: 0 }
  },
  isActive: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: true,
    field: 'is_active'
  }
}, {
  tableName: 'workout_schedule',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at'
});

/**
 * 4. Workout Exercises Model
 */
export const WorkoutExercise = sequelize.define('WorkoutExercise', {
  id: {
    type: DataTypes.BIGINT,
    autoIncrement: true,
    primaryKey: true
  },
  scheduleId: {
    type: DataTypes.BIGINT,
    allowNull: false,
    field: 'schedule_id'
  },
  exerciseId: {
    type: DataTypes.BIGINT,
    allowNull: false,
    field: 'exercise_id'
  },
  exerciseOrder: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'exercise_order',
    validate: { min: 1 }
  },
  defaultSets: {
    type: DataTypes.INTEGER,
    allowNull: false,
    defaultValue: 3,
    field: 'default_sets',
    validate: { min: 1 }
  },
  defaultReps: {
    type: DataTypes.STRING(50),
    allowNull: false,
    defaultValue: '12',
    field: 'default_reps'
  },
  defaultWeight: {
    type: DataTypes.STRING(50),
    allowNull: true,
    field: 'default_weight'
  },
  weightUnit: {
    type: DataTypes.STRING(10),
    defaultValue: 'kg',
    field: 'weight_unit',
    validate: { isIn: [['kg', 'lbs']] }
  },
  defaultRestSeconds: {
    type: DataTypes.INTEGER,
    allowNull: false,
    defaultValue: 60,
    field: 'default_rest_seconds',
    validate: { min: 0 }
  },
  notes: {
    type: DataTypes.TEXT,
    allowNull: true
  },
  isOptional: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: false,
    field: 'is_optional'
  },
  isActive: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: true,
    field: 'is_active'
  }
}, {
  tableName: 'workout_exercises',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at'
});

/**
 * 5. Member Workout Assignments Model
 */
export const MemberWorkoutAssignment = sequelize.define('MemberWorkoutAssignment', {
  id: {
    type: DataTypes.BIGINT,
    autoIncrement: true,
    primaryKey: true
  },
  gymId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'gym_id'
  },
  branchId: {
    type: DataTypes.INTEGER,
    allowNull: true,
    field: 'branch_id'
  },
  memberId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'member_id'
  },
  workoutId: {
    type: DataTypes.BIGINT,
    allowNull: false,
    field: 'workout_id'
  },
  assignedBy: {
    type: DataTypes.INTEGER,
    allowNull: true,
    field: 'assigned_by'
  },
  startDate: {
    type: DataTypes.DATEONLY,
    allowNull: false,
    field: 'start_date'
  },
  endDate: {
    type: DataTypes.DATEONLY,
    allowNull: true,
    field: 'end_date'
  },
  status: {
    type: DataTypes.ENUM('active', 'completed', 'paused', 'cancelled'),
    allowNull: false,
    defaultValue: 'active'
  },
  currentDayNumber: {
    type: DataTypes.INTEGER,
    allowNull: false,
    defaultValue: 1,
    field: 'current_day_number',
    validate: { min: 1 }
  },
  assignmentNotes: {
    type: DataTypes.TEXT,
    allowNull: true,
    field: 'assignment_notes'
  }
}, {
  tableName: 'member_workout_assignments',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at'
});

/**
 * 6. Member Workout Customizations Model
 */
export const MemberWorkoutCustomization = sequelize.define('MemberWorkoutCustomization', {
  id: {
    type: DataTypes.BIGINT,
    autoIncrement: true,
    primaryKey: true
  },
  assignmentId: {
    type: DataTypes.BIGINT,
    allowNull: false,
    field: 'assignment_id'
  },
  workoutExerciseId: {
    type: DataTypes.BIGINT,
    allowNull: false,
    field: 'workout_exercise_id'
  },
  replacementExerciseId: {
    type: DataTypes.BIGINT,
    allowNull: true,
    field: 'replacement_exercise_id'
  },
  customSets: {
    type: DataTypes.INTEGER,
    allowNull: true,
    field: 'custom_sets',
    validate: { min: 1 }
  },
  customReps: {
    type: DataTypes.INTEGER,
    allowNull: true,
    field: 'custom_reps',
    validate: { min: 1 }
  },
  customWeight: {
    type: DataTypes.DECIMAL(8, 2),
    allowNull: true,
    field: 'custom_weight',
    validate: { min: 0 }
  },
  customWeightUnit: {
    type: DataTypes.STRING(10),
    defaultValue: 'kg',
    field: 'custom_weight_unit',
    validate: { isIn: [['kg', 'lbs']] }
  },
  customRestSeconds: {
    type: DataTypes.INTEGER,
    allowNull: true,
    field: 'custom_rest_seconds',
    validate: { min: 0 }
  },
  isSkipped: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: false,
    field: 'is_skipped'
  },
  customizationReason: {
    type: DataTypes.TEXT,
    allowNull: true,
    field: 'customization_reason'
  }
}, {
  tableName: 'member_workout_customizations',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at'
});

/**
 * 7. Member Workout Progress Model
 */
export const MemberWorkoutProgress = sequelize.define('MemberWorkoutProgress', {
  id: {
    type: DataTypes.BIGINT,
    autoIncrement: true,
    primaryKey: true
  },
  sessionId: {
    type: DataTypes.UUID,
    allowNull: true,
    field: 'session_id'
  },
  assignmentId: {
    type: DataTypes.BIGINT,
    allowNull: true,
    field: 'assignment_id'
  },
  scheduleId: {
    type: DataTypes.BIGINT,
    allowNull: false,
    field: 'schedule_id'
  },
  workoutExerciseId: {
    type: DataTypes.BIGINT,
    allowNull: true,
    field: 'workout_exercise_id'
  },
  exerciseId: {
    type: DataTypes.BIGINT,
    allowNull: false,
    field: 'exercise_id'
  },
  memberId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'member_id'
  },
  gymId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'gym_id'
  },
  workoutDate: {
    type: DataTypes.DATEONLY,
    allowNull: false,
    field: 'workout_date'
  },
  setNumber: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'set_number',
    validate: { min: 1 }
  },
  targetReps: {
    type: DataTypes.INTEGER,
    allowNull: true,
    field: 'target_reps',
    validate: { min: 0 }
  },
  actualReps: {
    type: DataTypes.INTEGER,
    allowNull: true,
    field: 'actual_reps',
    validate: { min: 0 }
  },
  targetWeight: {
    type: DataTypes.DECIMAL(8, 2),
    allowNull: true,
    field: 'target_weight',
    validate: { min: 0 }
  },
  actualWeight: {
    type: DataTypes.DECIMAL(8, 2),
    allowNull: true,
    field: 'actual_weight',
    validate: { min: 0 }
  },
  weightUnit: {
    type: DataTypes.STRING(10),
    defaultValue: 'kg',
    field: 'weight_unit',
    validate: { isIn: [['kg', 'lbs']] }
  },
  isCompleted: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: false,
    field: 'is_completed'
  },
  completedAt: {
    type: DataTypes.DATE,
    allowNull: true,
    field: 'completed_at'
  },
  notes: {
    type: DataTypes.TEXT,
    allowNull: true
  }
}, {
  tableName: 'member_workout_progress',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at'
});

/**
 * 8. Exercise Replacement Requests Model
 */
export const ExerciseReplacementRequest = sequelize.define('ExerciseReplacementRequest', {
  id: {
    type: DataTypes.BIGINT,
    autoIncrement: true,
    primaryKey: true
  },
  gymId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'gym_id'
  },
  memberId: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'member_id'
  },
  assignmentId: {
    type: DataTypes.BIGINT,
    allowNull: false,
    field: 'assignment_id'
  },
  workoutExerciseId: {
    type: DataTypes.BIGINT,
    allowNull: false,
    field: 'workout_exercise_id'
  },
  currentExerciseId: {
    type: DataTypes.BIGINT,
    allowNull: false,
    field: 'current_exercise_id'
  },
  requestedExerciseId: {
    type: DataTypes.BIGINT,
    allowNull: true,
    field: 'requested_exercise_id'
  },
  requestedExerciseName: {
    type: DataTypes.STRING(150),
    allowNull: true,
    field: 'requested_exercise_name'
  },
  requestReason: {
    type: DataTypes.TEXT,
    allowNull: false,
    field: 'request_reason'
  },
  status: {
    type: DataTypes.ENUM('pending', 'approved', 'rejected', 'cancelled'),
    allowNull: false,
    defaultValue: 'pending'
  },
  reviewedBy: {
    type: DataTypes.INTEGER,
    allowNull: true,
    field: 'reviewed_by'
  },
  reviewedAt: {
    type: DataTypes.DATE,
    allowNull: true,
    field: 'reviewed_at'
  },
  reviewerRemarks: {
    type: DataTypes.TEXT,
    allowNull: true,
    field: 'reviewer_remarks'
  },
  approvedExerciseId: {
    type: DataTypes.BIGINT,
    allowNull: true,
    field: 'approved_exercise_id'
  }
}, {
  tableName: 'exercise_replacement_requests',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at'
});


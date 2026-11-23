import express from 'express';
import {
  // 1. Exercises
  getExerciseLibraryStats,
  getExerciseFilterOptions,
  createExercise,
  updateExercise,
  getExerciseDetail,
  listExercises,
  toggleExerciseStatus,

  // 2. Workout Templates
  getWorkoutTemplateStats,
  getWorkoutFilterOptions,
  createWorkoutTemplate,
  updateWorkoutTemplate,
  getWorkoutDetail,
  listWorkouts,
  deleteWorkout,

  // 3. Workout Schedule
  addScheduleDay,
  updateScheduleDay,
  deleteScheduleDay,
  getWorkoutSchedule,

  // 4. Workout Exercises
  addExerciseToSchedule,
  updateWorkoutExerciseConfig,
  removeExerciseFromSchedule,

  // 5. Member Assignments
  assignWorkoutToMember,
  updateAssignmentStatus,
  getMemberActiveWorkout,
  listMemberAssignments,

  // 6. Member Customizations
  customizeMemberExercise,
  resetSingleCustomization,
  resetAllCustomizations,

  // 7. Exercise Replacement Requests
  submitReplacementRequest,
  reviewReplacementRequest,
  listReplacementRequests,

  // 8. Mobile Today's Workout
  getTodayWorkout,
  getAppMyPlan,
  getAppDayDetails,
  getAppProgress,

  // 9. Workout Execution & Progress
  startWorkoutSession,
  saveProgressSet,
  completeWorkoutSession,

  // 10. History & Progress Reports
  getWeeklyWorkoutProgress,
  getWorkoutHistory
} from '../controllers/workoutController.js';
import { isAuthenticated, isGymOwner, isSubscriptionActive } from '../middlewares/authMiddleware.js';

const router = express.Router();

// ============================================================================
// 1. EXERCISE LIBRARY ROUTES (/api/v1/workouts/exercises)
// ============================================================================
router.get('/exercises/stats', isAuthenticated, isSubscriptionActive, getExerciseLibraryStats);
router.get('/exercises/filter-options', isAuthenticated, isSubscriptionActive, getExerciseFilterOptions);
router.get('/exercises', isAuthenticated, isSubscriptionActive, listExercises);
router.get('/exercises/:id', isAuthenticated, isSubscriptionActive, getExerciseDetail);
router.post('/exercises', isAuthenticated, isGymOwner, isSubscriptionActive, createExercise);
router.put('/exercises/:id', isAuthenticated, isGymOwner, isSubscriptionActive, updateExercise);
router.patch('/exercises/:id/status', isAuthenticated, isGymOwner, isSubscriptionActive, toggleExerciseStatus);

// ============================================================================
// 2. WORKOUT TEMPLATES ROUTES (/api/v1/workouts/templates)
// ============================================================================
router.get('/templates/stats', isAuthenticated, isSubscriptionActive, getWorkoutTemplateStats);
router.get('/templates/filter-options', isAuthenticated, isSubscriptionActive, getWorkoutFilterOptions);
router.get('/templates', isAuthenticated, isSubscriptionActive, listWorkouts);
router.get('/templates/:id', isAuthenticated, isSubscriptionActive, getWorkoutDetail);
router.post('/templates', isAuthenticated, isGymOwner, isSubscriptionActive, createWorkoutTemplate);
router.put('/templates/:id', isAuthenticated, isGymOwner, isSubscriptionActive, updateWorkoutTemplate);
router.delete('/templates/:id', isAuthenticated, isGymOwner, isSubscriptionActive, deleteWorkout);

// ============================================================================
// 3. WORKOUT SCHEDULE ROUTES (/api/v1/workouts/schedules)
// ============================================================================
router.get('/templates/:workoutId/schedules', isAuthenticated, isSubscriptionActive, getWorkoutSchedule);
router.post('/templates/:workoutId/schedules', isAuthenticated, isGymOwner, isSubscriptionActive, addScheduleDay);
router.put('/schedules/:id', isAuthenticated, isGymOwner, isSubscriptionActive, updateScheduleDay);
router.delete('/schedules/:id', isAuthenticated, isGymOwner, isSubscriptionActive, deleteScheduleDay);

// ============================================================================
// 4. WORKOUT EXERCISE ROUTES (/api/v1/workouts/schedule-exercises)
// ============================================================================
router.post('/schedules/:scheduleId/exercises', isAuthenticated, isGymOwner, isSubscriptionActive, addExerciseToSchedule);
router.put('/schedule-exercises/:id', isAuthenticated, isGymOwner, isSubscriptionActive, updateWorkoutExerciseConfig);
router.delete('/schedule-exercises/:id', isAuthenticated, isGymOwner, isSubscriptionActive, removeExerciseFromSchedule);

// ============================================================================
// 5. MEMBER ASSIGNMENT ROUTES (/api/v1/workouts/assignments)
// ============================================================================
router.post('/assignments', isAuthenticated, isGymOwner, isSubscriptionActive, assignWorkoutToMember);
router.patch('/assignments/:id/status', isAuthenticated, isGymOwner, isSubscriptionActive, updateAssignmentStatus);
router.get('/assignments/active', isAuthenticated, getMemberActiveWorkout);
router.get('/assignments/member/:memberId', isAuthenticated, isGymOwner, isSubscriptionActive, listMemberAssignments);
router.get('/assignments/my-history', isAuthenticated, listMemberAssignments);

// ============================================================================
// 6. MEMBER CUSTOMIZATION ROUTES (/api/v1/workouts/customizations)
// ============================================================================
router.post('/customizations', isAuthenticated, customizeMemberExercise);
router.delete('/customizations/exercise/:workoutExerciseId', isAuthenticated, resetSingleCustomization);
router.delete('/customizations/reset-all', isAuthenticated, resetAllCustomizations);

// ============================================================================
// 7. EXERCISE REPLACEMENT REQUESTS (/api/v1/workouts/replacement-requests)
// ============================================================================
router.post('/replacement-requests', isAuthenticated, submitReplacementRequest);
router.get('/replacement-requests', isAuthenticated, listReplacementRequests);
router.patch('/replacement-requests/:id/review', isAuthenticated, isGymOwner, reviewReplacementRequest);

// ============================================================================
// 8. MOBILE APP: TODAY'S WORKOUT (/api/v1/workouts/today)
// ============================================================================
router.get('/today', isAuthenticated, getTodayWorkout);

// ============================================================================
// 9. WORKOUT EXECUTION & PROGRESS (/api/v1/workouts/progress)
// ============================================================================
router.post('/progress/session/start', isAuthenticated, startWorkoutSession);
router.post('/progress/set', isAuthenticated, saveProgressSet);
router.post('/progress/session/complete', isAuthenticated, completeWorkoutSession);

// ============================================================================
// 10. HISTORY & REPORTS (/api/v1/workouts/weekly-progress, /history)
// ============================================================================
router.get('/weekly-progress', isAuthenticated, getWeeklyWorkoutProgress);
router.get('/history', isAuthenticated, getWorkoutHistory);

// ============================================================================
// 11. MOBILE APP SPECIALIZED ENDPOINTS
// ============================================================================
router.get('/my-plan', isAuthenticated, getAppMyPlan);
router.get('/days/:scheduleId', isAuthenticated, getAppDayDetails);
router.get('/progress', isAuthenticated, getAppProgress);
router.post('/log-set', isAuthenticated, saveProgressSet);
router.post('/complete-day', isAuthenticated, completeWorkoutSession);

export default router;


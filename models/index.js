import {
  Client,
  UserGymMapping,
  User,
  Gym,
  VerificationDocument,
  GymMedia,
  Plan,
  GymPlanRevenue,
  AnalyticsCache,
  MemberAttendance,
  AttendanceSettings,
  AttendanceSettingsHistory,
  GymRating,
  WalletTransaction,
  UserPlan,
  UserFitnessProfile,
  SettlementRequest,
  GymAnnouncement,
  Announcement,
  AdminPlan,
  GymSubscription,
  UserData,
  AdminUser
} from './schema.js';

import {
  ExerciseMaster,
  WorkoutMaster,
  WorkoutSchedule,
  WorkoutExercise,
  MemberWorkoutAssignment,
  MemberWorkoutCustomization,
  MemberWorkoutProgress,
  ExerciseReplacementRequest
} from './workout_schema.js';

import {
  GymMaster,
  GymBranchMaster,
  GymUser,
  GymBranchUser,
  UserGroupMaster,
  GymUserGroup,
  UserPermissionMaster,
  UserGroupPermission,
  GymPermission,
  ClientMenuMaster,
  ClientMenuPermission,
  UserSession,
  AuditLog
} from './multi_tenant_schema.js';

import {
  UserGroup,
  UserGroupRight,
  UserMasterRight,
  UserBranchRight,
  CompanyMasterRight
} from './rights_schema.js';

import { ClientCompanyMaster } from './client_company_schema.js';
import {
  ClientCompanyUserGroup,
  ClientCompanyUser,
  ClientCompanyUserGroupPermission,
  ClientCompanyUserPermission,
  ClientCompanyUserBranchAccess,
  ClientCompanyUserBranchPermission,
  MemberBranchTransfer,
} from './client_hierarchy_schema.js';
import { GlobalMenuMaster } from './global_menu_schema.js';
import {
  AdminPlanRight,
  CompanySubscription,
  PlatformInvoice,
  PlatformRevenueEntry
} from './saas_billing_schema.js';

export function setupAssociations() {
  // =========================================================================
  // 1. MULTI-TENANT SAAS & RBAC ASSOCIATIONS
  // =========================================================================

  // GymMaster (Tenant) <-> User (Owner)
  User.hasMany(GymMaster, { foreignKey: 'owner_id', as: 'ownedTenants' });
  GymMaster.belongsTo(User, { foreignKey: 'owner_id', as: 'owner' });

  // GymMaster <-> GymBranchMaster (Branches)
  GymMaster.hasMany(GymBranchMaster, { foreignKey: 'gym_id', as: 'branches' });
  GymBranchMaster.belongsTo(GymMaster, { foreignKey: 'gym_id', as: 'tenant' });

  // User <-> GymMaster (via GymUser)
  User.hasMany(GymUser, { foreignKey: 'user_id', as: 'tenantMemberships' });
  GymUser.belongsTo(User, { foreignKey: 'user_id', as: 'user' });
  GymMaster.hasMany(GymUser, { foreignKey: 'gym_id', as: 'members' });
  GymUser.belongsTo(GymMaster, { foreignKey: 'gym_id', as: 'gym' });

  // GymUser <-> GymBranchMaster (via GymBranchUser)
  GymUser.hasMany(GymBranchUser, { foreignKey: 'gym_user_id', as: 'branchAccessList' });
  GymBranchUser.belongsTo(GymUser, { foreignKey: 'gym_user_id', as: 'gymUser' });
  GymBranchMaster.hasMany(GymBranchUser, { foreignKey: 'branch_id', as: 'assignedUsers' });
  GymBranchUser.belongsTo(GymBranchMaster, { foreignKey: 'branch_id', as: 'branch' });

  // GymUser <-> UserGroupMaster (via GymUserGroup)
  GymUser.hasMany(GymUserGroup, { foreignKey: 'gym_user_id', as: 'roles' });
  GymUserGroup.belongsTo(GymUser, { foreignKey: 'gym_user_id', as: 'gymUser' });
  UserGroupMaster.hasMany(GymUserGroup, { foreignKey: 'group_id', as: 'assignedGymUsers' });
  GymUserGroup.belongsTo(UserGroupMaster, { foreignKey: 'group_id', as: 'group' });

  // UserGroupMaster <-> UserPermissionMaster (via UserGroupPermission)
  UserGroupMaster.hasMany(UserGroupPermission, { foreignKey: 'group_id', as: 'permissions' });
  UserGroupPermission.belongsTo(UserGroupMaster, { foreignKey: 'group_id', as: 'group' });
  UserPermissionMaster.hasMany(UserGroupPermission, { foreignKey: 'permission_id', as: 'groupMappings' });
  UserGroupPermission.belongsTo(UserPermissionMaster, { foreignKey: 'permission_id', as: 'permission' });

  // GymMaster <-> UserPermissionMaster (via GymPermission Feature Flags)
  GymMaster.hasMany(GymPermission, { foreignKey: 'gym_id', as: 'featurePermissions' });
  GymPermission.belongsTo(GymMaster, { foreignKey: 'gym_id', as: 'gym' });
  UserPermissionMaster.hasMany(GymPermission, { foreignKey: 'permission_id', as: 'gymFeatureMappings' });
  GymPermission.belongsTo(UserPermissionMaster, { foreignKey: 'permission_id', as: 'permission' });

  // ClientMenuMaster <-> UserPermissionMaster (via ClientMenuPermission)
  ClientMenuMaster.hasMany(ClientMenuPermission, { foreignKey: 'menu_id', as: 'menuPermissions' });
  ClientMenuPermission.belongsTo(ClientMenuMaster, { foreignKey: 'menu_id', as: 'menu' });
  UserPermissionMaster.hasMany(ClientMenuPermission, { foreignKey: 'permission_id', as: 'menuMappings' });
  ClientMenuPermission.belongsTo(UserPermissionMaster, { foreignKey: 'permission_id', as: 'permission' });

  // Self-referencing menu tree
  ClientMenuMaster.hasMany(ClientMenuMaster, { foreignKey: 'parent_id', as: 'children' });
  ClientMenuMaster.belongsTo(ClientMenuMaster, { foreignKey: 'parent_id', as: 'parent' });

  // User <-> UserSession
  User.hasMany(UserSession, { foreignKey: 'user_id', as: 'sessions' });
  UserSession.belongsTo(User, { foreignKey: 'user_id', as: 'user' });

  // GymMaster <-> AuditLog
  GymMaster.hasMany(AuditLog, { foreignKey: 'gym_id', as: 'auditLogs' });
  AuditLog.belongsTo(GymMaster, { foreignKey: 'gym_id', as: 'gym' });

  // AdminUser Master Relationships (Manager, Audit Users)
  AdminUser.belongsTo(User, { foreignKey: 'manager_id', as: 'manager' });
  User.hasMany(AdminUser, { foreignKey: 'manager_id', as: 'managedAdmins' });
  AdminUser.belongsTo(User, { foreignKey: 'cr_usr', as: 'creator' });
  AdminUser.belongsTo(User, { foreignKey: 'md_usr', as: 'modifier' });

  // UserGroup (users_group_master) & AdminUser Relationships
  AdminUser.belongsTo(UserGroup, { foreignKey: 'group_id', as: 'group' });
  UserGroup.hasMany(AdminUser, { foreignKey: 'group_id', as: 'adminUsers' });

  // UserGroupRight (users_group_rights) <-> UserGroup & ClientMenuMaster
  UserGroup.hasMany(UserGroupRight, { foreignKey: 'group_id', as: 'groupRights' });
  UserGroupRight.belongsTo(UserGroup, { foreignKey: 'group_id', as: 'group' });
  UserGroupRight.belongsTo(ClientMenuMaster, { foreignKey: 'page_id', as: 'menu' });
  ClientMenuMaster.hasMany(UserGroupRight, { foreignKey: 'page_id', as: 'groupRights' });

  // UserMasterRight (users_master_rights) <-> User, AdminUser & ClientMenuMaster
  User.hasMany(UserMasterRight, { foreignKey: 'user_id', as: 'masterRights' });
  UserMasterRight.belongsTo(User, { foreignKey: 'user_id', as: 'user' });
  AdminUser.hasMany(UserMasterRight, { foreignKey: 'user_id', as: 'adminRights' });
  UserMasterRight.belongsTo(AdminUser, { foreignKey: 'user_id', as: 'admin' });
  UserMasterRight.belongsTo(ClientMenuMaster, { foreignKey: 'page_id', as: 'menu' });
  ClientMenuMaster.hasMany(UserMasterRight, { foreignKey: 'page_id', as: 'userMasterRights' });

  // UserBranchRight (user_branch_rights) <-> User & AdminUser
  User.hasMany(UserBranchRight, { foreignKey: 'user_id', as: 'branchRights' });
  UserBranchRight.belongsTo(User, { foreignKey: 'user_id', as: 'user' });
  AdminUser.hasMany(UserBranchRight, { foreignKey: 'user_id', as: 'adminBranchRights' });
  UserBranchRight.belongsTo(AdminUser, { foreignKey: 'user_id', as: 'admin' });

  // =========================================================================
  // 2. LEGACY / BACKWARD-COMPATIBLE ASSOCIATIONS
  // =========================================================================

  // 1A. Client & User (Owner)
  User.hasMany(Client, { foreignKey: 'ownerId', as: 'ownedClients' });
  Client.belongsTo(User, { foreignKey: 'ownerId', as: 'owner' });

  // 1B. Client & Gym (Branch)
  Client.hasMany(Gym, { foreignKey: 'clientId', as: 'branches' });
  Gym.belongsTo(Client, { foreignKey: 'clientId', as: 'client' });

  // 1C. User Branch Mapping
  User.hasMany(UserGymMapping, { foreignKey: 'userId', as: 'branchMappings' });
  UserGymMapping.belongsTo(User, { foreignKey: 'userId', as: 'user' });
  Gym.hasMany(UserGymMapping, { foreignKey: 'gymId', as: 'userMappings' });
  UserGymMapping.belongsTo(Gym, { foreignKey: 'gymId', as: 'gym' });

  // 1. User & Gym
  User.hasMany(Gym, { foreignKey: 'ownerId', as: 'gyms' });
  Gym.belongsTo(User, { foreignKey: 'ownerId', as: 'owner' });

  // 2. Gym & VerificationDocument
  Gym.hasOne(VerificationDocument, { foreignKey: 'gymId', as: 'verificationDocument' });
  VerificationDocument.belongsTo(Gym, { foreignKey: 'gymId', as: 'gym' });

  // 3. Gym & GymMedia
  Gym.hasOne(GymMedia, { foreignKey: 'gymId', as: 'media' });
  GymMedia.belongsTo(Gym, { foreignKey: 'gymId', as: 'gym' });

  // 4. Gym & Plan
  Gym.hasMany(Plan, { foreignKey: 'gymId', as: 'plans' });
  Plan.belongsTo(Gym, { foreignKey: 'gymId', as: 'gym' });

  // 5. GymPlanRevenue & Plan / Gym
  Plan.hasMany(GymPlanRevenue, { foreignKey: 'planId', as: 'planRevenues' });
  GymPlanRevenue.belongsTo(Plan, { foreignKey: 'planId', as: 'plan' });
  Gym.hasMany(GymPlanRevenue, { foreignKey: 'gymId', as: 'gymRevenues' });
  // 6. Member Attendance
  Gym.hasMany(MemberAttendance, { foreignKey: 'clientId', as: 'attendances' });
  MemberAttendance.belongsTo(Gym, { foreignKey: 'clientId', as: 'gym' });
  User.hasMany(MemberAttendance, { foreignKey: 'userId', as: 'attendances' });
  MemberAttendance.belongsTo(User, { foreignKey: 'userId', as: 'user' });
  MemberAttendance.belongsTo(User, { foreignKey: 'markedBy', as: 'marker' });

  // 7. Attendance Settings & History
  Gym.hasOne(AttendanceSettings, { foreignKey: 'gym_id', as: 'attendanceSettings' });
  AttendanceSettings.belongsTo(Gym, { foreignKey: 'gym_id', as: 'gym' });
  Gym.hasMany(AttendanceSettingsHistory, { foreignKey: 'gym_id', as: 'attendanceSettingsHistory' });
  AttendanceSettingsHistory.belongsTo(Gym, { foreignKey: 'gym_id', as: 'gym' });

  // 8. GymRating & User / Gym
  User.hasMany(GymRating, { foreignKey: 'userId', as: 'ratings' });
  GymRating.belongsTo(User, { foreignKey: 'userId', as: 'user' });
  Gym.hasMany(GymRating, { foreignKey: 'gymId', as: 'ratings' });
  GymRating.belongsTo(Gym, { foreignKey: 'gymId', as: 'gym' });

  // 10. User & WalletTransaction
  User.hasMany(WalletTransaction, { foreignKey: 'userId', as: 'walletTransactions' });
  WalletTransaction.belongsTo(User, { foreignKey: 'userId', as: 'user' });

  // 11. UserPlan & User / Gym / Plan
  User.hasMany(UserPlan, { foreignKey: 'userId', as: 'userPlans' });
  UserPlan.belongsTo(User, { foreignKey: 'userId', as: 'user' });
  Gym.hasMany(UserPlan, { foreignKey: 'gymId', as: 'userPlans' });
  UserPlan.belongsTo(Gym, { foreignKey: 'gymId', as: 'gym' });
  Plan.hasMany(UserPlan, { foreignKey: 'planId', as: 'userPlans' });
  UserPlan.belongsTo(Plan, { foreignKey: 'planId', as: 'plan' });

  // 12. User & UserFitnessProfile
  User.hasOne(UserFitnessProfile, { foreignKey: 'userId', as: 'fitnessProfile' });
  UserFitnessProfile.belongsTo(User, { foreignKey: 'userId', as: 'user' });

  // 13. SettlementRequest & Gym / Owner (User)
  Gym.hasMany(SettlementRequest, { foreignKey: 'gymId', as: 'settlementRequests' });
  SettlementRequest.belongsTo(Gym, { foreignKey: 'gymId', as: 'gym' });
  User.hasMany(SettlementRequest, { foreignKey: 'ownerId', as: 'settlementRequests' });
  SettlementRequest.belongsTo(User, { foreignKey: 'ownerId', as: 'owner' });

  // 15. GymAnnouncement & Gym / User
  Gym.hasMany(GymAnnouncement, { foreignKey: 'gymId', as: 'announcements' });
  GymAnnouncement.belongsTo(Gym, { foreignKey: 'gymId', as: 'gym' });
  User.hasMany(GymAnnouncement, { foreignKey: 'createdBy', as: 'gymAnnouncements' });
  GymAnnouncement.belongsTo(User, { foreignKey: 'createdBy', as: 'creator' });

  // 15b. Announcement & User
  User.hasMany(Announcement, { foreignKey: 'createdBy', as: 'announcements' });
  Announcement.belongsTo(User, { foreignKey: 'createdBy', as: 'creator' });

  // 15c. Gym & AdminPlan (assigned plan)
  Gym.belongsTo(AdminPlan, { foreignKey: 'assignedPlanId', as: 'assignedPlan' });
  AdminPlan.hasMany(Gym, { foreignKey: 'assignedPlanId', as: 'assignedGyms' });

  // 16. AdminPlan & GymSubscription / Gym
  AdminPlan.hasMany(GymSubscription, { foreignKey: 'adminPlanId', as: 'subscriptions' });
  GymSubscription.belongsTo(AdminPlan, { foreignKey: 'adminPlanId', as: 'adminPlan' });
  Gym.hasMany(GymSubscription, { foreignKey: 'gymId', as: 'subscriptions' });
  GymSubscription.belongsTo(Gym, { foreignKey: 'gymId', as: 'gym' });

  // 17. User & UserData
  User.hasOne(UserData, { foreignKey: 'userId', as: 'userData' });
  UserData.belongsTo(User, { foreignKey: 'userId', as: 'user' });

  // =========================================================================
  // 18. STANDARD WORKOUT MODULE ASSOCIATIONS
  // =========================================================================

  // ExerciseMaster <-> Gym & User
  Gym.hasMany(ExerciseMaster, { foreignKey: 'gymId', as: 'exercises' });
  ExerciseMaster.belongsTo(Gym, { foreignKey: 'gymId', as: 'gym' });
  ExerciseMaster.belongsTo(User, { foreignKey: 'createdBy', as: 'creator' });
  ExerciseMaster.belongsTo(User, { foreignKey: 'updatedBy', as: 'updater' });

  // WorkoutMaster <-> Gym & WorkoutSchedule
  Gym.hasMany(WorkoutMaster, { foreignKey: 'gymId', as: 'workoutTemplates' });
  WorkoutMaster.belongsTo(Gym, { foreignKey: 'gymId', as: 'gym' });
  WorkoutMaster.belongsTo(User, { foreignKey: 'createdBy', as: 'creator' });
  WorkoutMaster.belongsTo(User, { foreignKey: 'updatedBy', as: 'updater' });

  WorkoutMaster.hasMany(WorkoutSchedule, { foreignKey: 'workoutId', as: 'schedules', onDelete: 'CASCADE' });
  WorkoutSchedule.belongsTo(WorkoutMaster, { foreignKey: 'workoutId', as: 'workout' });

  // WorkoutSchedule <-> WorkoutExercise <-> ExerciseMaster
  WorkoutSchedule.hasMany(WorkoutExercise, { foreignKey: 'scheduleId', as: 'workoutExercises', onDelete: 'CASCADE' });
  WorkoutExercise.belongsTo(WorkoutSchedule, { foreignKey: 'scheduleId', as: 'schedule' });

  ExerciseMaster.hasMany(WorkoutExercise, { foreignKey: 'exerciseId', as: 'templateUsages' });
  WorkoutExercise.belongsTo(ExerciseMaster, { foreignKey: 'exerciseId', as: 'exercise' });

  // MemberWorkoutAssignment associations
  Gym.hasMany(MemberWorkoutAssignment, { foreignKey: 'gymId', as: 'memberWorkoutAssignments' });
  MemberWorkoutAssignment.belongsTo(Gym, { foreignKey: 'gymId', as: 'gym' });

  User.hasMany(MemberWorkoutAssignment, { foreignKey: 'memberId', as: 'workoutAssignments' });
  MemberWorkoutAssignment.belongsTo(User, { foreignKey: 'memberId', as: 'member' });
  MemberWorkoutAssignment.belongsTo(User, { foreignKey: 'assignedBy', as: 'assigner' });

  WorkoutMaster.hasMany(MemberWorkoutAssignment, { foreignKey: 'workoutId', as: 'memberAssignments' });
  MemberWorkoutAssignment.belongsTo(WorkoutMaster, { foreignKey: 'workoutId', as: 'workout' });

  // MemberWorkoutCustomization associations
  MemberWorkoutAssignment.hasMany(MemberWorkoutCustomization, { foreignKey: 'assignmentId', as: 'customizations', onDelete: 'CASCADE' });
  MemberWorkoutCustomization.belongsTo(MemberWorkoutAssignment, { foreignKey: 'assignmentId', as: 'assignment' });

  WorkoutExercise.hasMany(MemberWorkoutCustomization, { foreignKey: 'workoutExerciseId', as: 'customizations', onDelete: 'CASCADE' });
  MemberWorkoutCustomization.belongsTo(WorkoutExercise, { foreignKey: 'workoutExerciseId', as: 'workoutExercise' });

  ExerciseMaster.hasMany(MemberWorkoutCustomization, { foreignKey: 'replacementExerciseId', as: 'replacements' });
  MemberWorkoutCustomization.belongsTo(ExerciseMaster, { foreignKey: 'replacementExerciseId', as: 'replacementExercise' });

  // MemberWorkoutProgress associations
  MemberWorkoutAssignment.hasMany(MemberWorkoutProgress, { foreignKey: 'assignmentId', as: 'progressRecords', onDelete: 'CASCADE' });
  MemberWorkoutProgress.belongsTo(MemberWorkoutAssignment, { foreignKey: 'assignmentId', as: 'assignment' });

  WorkoutSchedule.hasMany(MemberWorkoutProgress, { foreignKey: 'scheduleId', as: 'progressRecords' });
  MemberWorkoutProgress.belongsTo(WorkoutSchedule, { foreignKey: 'scheduleId', as: 'schedule' });

  WorkoutExercise.hasMany(MemberWorkoutProgress, { foreignKey: 'workoutExerciseId', as: 'progressRecords' });
  MemberWorkoutProgress.belongsTo(WorkoutExercise, { foreignKey: 'workoutExerciseId', as: 'workoutExercise' });

  ExerciseMaster.hasMany(MemberWorkoutProgress, { foreignKey: 'exerciseId', as: 'progressRecords' });
  MemberWorkoutProgress.belongsTo(ExerciseMaster, { foreignKey: 'exerciseId', as: 'exercise' });

  User.hasMany(MemberWorkoutProgress, { foreignKey: 'memberId', as: 'workoutProgress' });
  MemberWorkoutProgress.belongsTo(User, { foreignKey: 'memberId', as: 'member' });

  Gym.hasMany(MemberWorkoutProgress, { foreignKey: 'gymId', as: 'workoutProgress' });
  MemberWorkoutProgress.belongsTo(Gym, { foreignKey: 'gymId', as: 'gym' });

  // ExerciseReplacementRequest associations
  Gym.hasMany(ExerciseReplacementRequest, { foreignKey: 'gymId', as: 'replacementRequests' });
  ExerciseReplacementRequest.belongsTo(Gym, { foreignKey: 'gymId', as: 'gym' });

  User.hasMany(ExerciseReplacementRequest, { foreignKey: 'memberId', as: 'memberReplacementRequests' });
  ExerciseReplacementRequest.belongsTo(User, { foreignKey: 'memberId', as: 'member' });
  ExerciseReplacementRequest.belongsTo(User, { foreignKey: 'reviewedBy', as: 'reviewer' });

  MemberWorkoutAssignment.hasMany(ExerciseReplacementRequest, { foreignKey: 'assignmentId', as: 'replacementRequests', onDelete: 'CASCADE' });
  ExerciseReplacementRequest.belongsTo(MemberWorkoutAssignment, { foreignKey: 'assignmentId', as: 'assignment' });

  WorkoutExercise.hasMany(ExerciseReplacementRequest, { foreignKey: 'workoutExerciseId', as: 'replacementRequests', onDelete: 'CASCADE' });
  ExerciseReplacementRequest.belongsTo(WorkoutExercise, { foreignKey: 'workoutExerciseId', as: 'workoutExercise' });

  ExerciseMaster.hasMany(ExerciseReplacementRequest, { foreignKey: 'currentExerciseId', as: 'replacedFromRequests' });
  ExerciseReplacementRequest.belongsTo(ExerciseMaster, { foreignKey: 'currentExerciseId', as: 'currentExercise' });

  ExerciseMaster.hasMany(ExerciseReplacementRequest, { foreignKey: 'requestedExerciseId', as: 'requestedForRequests' });
  ExerciseReplacementRequest.belongsTo(ExerciseMaster, { foreignKey: 'requestedExerciseId', as: 'requestedExercise' });

  ExerciseMaster.hasMany(ExerciseReplacementRequest, { foreignKey: 'approvedExerciseId', as: 'approvedAsRequests' });
  ExerciseReplacementRequest.belongsTo(ExerciseMaster, { foreignKey: 'approvedExerciseId', as: 'approvedExercise' });

  // =========================================================================
  // 19. MULTI-BRANCH & PER-BRANCH PERMISSIONS ASSOCIATIONS
  // =========================================================================
  ClientCompanyMaster.hasMany(GymBranchMaster, { foreignKey: 'company_id', as: 'branches' });
  GymBranchMaster.belongsTo(ClientCompanyMaster, { foreignKey: 'company_id', as: 'company' });
  GymBranchMaster.belongsTo(ClientCompanyUser, { foreignKey: 'manager_user_id', as: 'manager' });

  ClientCompanyUser.hasMany(ClientCompanyUserBranchAccess, { foreignKey: 'user_id', as: 'branchAccesses' });
  ClientCompanyUserBranchAccess.belongsTo(ClientCompanyUser, { foreignKey: 'user_id', as: 'user' });
  ClientCompanyUserBranchAccess.belongsTo(GymBranchMaster, { foreignKey: 'branch_id', as: 'branch' });
  ClientCompanyUserBranchAccess.belongsTo(ClientCompanyUserGroup, { foreignKey: 'branch_group_id', as: 'branchGroup' });
  GymBranchMaster.hasMany(ClientCompanyUserBranchAccess, { foreignKey: 'branch_id', as: 'staffAccesses' });

  ClientCompanyUser.hasMany(ClientCompanyUserBranchPermission, { foreignKey: 'user_id', as: 'branchPermissions' });
  ClientCompanyUserBranchPermission.belongsTo(ClientCompanyUser, { foreignKey: 'user_id', as: 'user' });
  ClientCompanyUserBranchPermission.belongsTo(GymBranchMaster, { foreignKey: 'branch_id', as: 'branch' });

  GymUser.belongsTo(GymBranchMaster, { foreignKey: 'branch_id', as: 'branch' });
  GymBranchMaster.hasMany(GymUser, { foreignKey: 'branch_id', as: 'members' });

  Plan.belongsTo(GymBranchMaster, { foreignKey: 'branch_id', as: 'branch' });
  GymBranchMaster.hasMany(Plan, { foreignKey: 'branch_id', as: 'plans' });

  UserPlan.belongsTo(GymBranchMaster, { foreignKey: 'branch_id', as: 'branch' });
  MemberAttendance.belongsTo(GymBranchMaster, { foreignKey: 'branch_id', as: 'branch' });
  AttendanceSettings.belongsTo(GymBranchMaster, { foreignKey: 'branch_id', as: 'branch' });

  MemberBranchTransfer.belongsTo(User, { foreignKey: 'member_id', as: 'member' });
  MemberBranchTransfer.belongsTo(GymBranchMaster, { foreignKey: 'from_branch_id', as: 'fromBranch' });
  MemberBranchTransfer.belongsTo(GymBranchMaster, { foreignKey: 'to_branch_id', as: 'toBranch' });

  // =========================================================================
  // 20. ADMIN SAAS PLAN, SUBSCRIPTION, INVOICING & REVENUE ASSOCIATIONS
  // =========================================================================
  AdminPlan.hasMany(AdminPlanRight, { foreignKey: 'admin_plan_id', as: 'planRights', onDelete: 'CASCADE' });
  AdminPlanRight.belongsTo(AdminPlan, { foreignKey: 'admin_plan_id', as: 'plan' });
  AdminPlanRight.belongsTo(GlobalMenuMaster, { foreignKey: 'page_id', as: 'menu' });
  GlobalMenuMaster.hasMany(AdminPlanRight, { foreignKey: 'page_id', as: 'planRights' });

  ClientCompanyMaster.belongsTo(AdminPlan, { foreignKey: 'current_plan_id', as: 'currentPlan' });
  AdminPlan.hasMany(ClientCompanyMaster, { foreignKey: 'current_plan_id', as: 'companies' });

  ClientCompanyMaster.hasMany(CompanySubscription, { foreignKey: 'company_id', as: 'subscriptions' });
  CompanySubscription.belongsTo(ClientCompanyMaster, { foreignKey: 'company_id', as: 'company' });
  CompanySubscription.belongsTo(AdminPlan, { foreignKey: 'admin_plan_id', as: 'adminPlan' });
  CompanySubscription.belongsTo(AdminPlan, { foreignKey: 'previous_plan_id', as: 'previousPlan' });
  AdminPlan.hasMany(CompanySubscription, { foreignKey: 'admin_plan_id', as: 'companySubscriptions' });

  ClientCompanyMaster.hasMany(PlatformInvoice, { foreignKey: 'company_id', as: 'platformInvoices' });
  PlatformInvoice.belongsTo(ClientCompanyMaster, { foreignKey: 'company_id', as: 'company' });
  CompanySubscription.hasMany(PlatformInvoice, { foreignKey: 'subscription_id', as: 'invoices' });
  PlatformInvoice.belongsTo(CompanySubscription, { foreignKey: 'subscription_id', as: 'subscription' });

  ClientCompanyMaster.hasMany(PlatformRevenueEntry, { foreignKey: 'company_id', as: 'revenueEntries' });
  PlatformRevenueEntry.belongsTo(ClientCompanyMaster, { foreignKey: 'company_id', as: 'company' });
  PlatformRevenueEntry.belongsTo(CompanySubscription, { foreignKey: 'subscription_id', as: 'subscription' });
  PlatformRevenueEntry.belongsTo(PlatformInvoice, { foreignKey: 'invoice_id', as: 'invoice' });
  PlatformInvoice.hasMany(PlatformRevenueEntry, { foreignKey: 'invoice_id', as: 'revenueEntries' });
}

// Execute associations setup immediately
setupAssociations();

// Export models
export {
  // Target Multi-Tenant Entities
  GymMaster,
  GymBranchMaster,
  GymUser,
  GymBranchUser,
  UserGroupMaster,
  GymUserGroup,
  UserPermissionMaster,
  UserGroupPermission,
  GymPermission,
  ClientMenuMaster,
  ClientMenuPermission,
  UserSession,
  AuditLog,

  // Legacy entities for complete compatibility
  Client,
  UserGymMapping,
  User,
  Gym,
  VerificationDocument,
  GymMedia,
  Plan,
  GymPlanRevenue,
  AnalyticsCache,
  MemberAttendance,
  AttendanceSettings,
  AttendanceSettingsHistory,
  GymRating,
  WalletTransaction,
  UserPlan,
  UserFitnessProfile,
  SettlementRequest,
  GymAnnouncement,
  Announcement,
  AdminPlan,
  GymSubscription,
  UserData,
  AdminUser,
  UserGroup,
  UserGroupRight,
  UserMasterRight,
  UserBranchRight,
  CompanyMasterRight,
  ClientCompanyMaster,
  // Client Company Hierarchy Models
  ClientCompanyUserGroup,
  ClientCompanyUser,
  ClientCompanyUserGroupPermission,
  ClientCompanyUserPermission,
  ClientCompanyUserBranchAccess,
  ClientCompanyUserBranchPermission,
  MemberBranchTransfer,
  GlobalMenuMaster,

  // Standard Workout Management Entities
  ExerciseMaster,
  WorkoutMaster,
  WorkoutSchedule,
  WorkoutExercise,
  MemberWorkoutAssignment,
  MemberWorkoutCustomization,
  MemberWorkoutProgress,
  ExerciseReplacementRequest,

  // Admin SaaS Plan, Subscriptions & Platform Revenue
  AdminPlanRight,
  CompanySubscription,
  PlatformInvoice,
  PlatformRevenueEntry
};

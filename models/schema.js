import { DataTypes } from 'sequelize';
import { sequelize } from '../database/db.js';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import bcrypt from 'bcrypt';
import { AdminUser } from './admin_user_schema.js';

// 1. Unified User
const User = sequelize.define('User', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  name: { type: DataTypes.STRING, allowNull: false },
  email: { type: DataTypes.STRING, allowNull: false, unique: true, validate: { isEmail: true } },
  registrationSessionId: { type: DataTypes.STRING, defaultValue: null },
  isPwdAuth: { type: DataTypes.BOOLEAN, defaultValue: false },
  password: { type: DataTypes.STRING },
  tempPassword: { type: DataTypes.STRING },
  googleId: { type: DataTypes.STRING },
  role: { type: DataTypes.ENUM('User', 'GymOwner', 'Admin'), defaultValue: 'User' },
  isSuperAdmin: { type: DataTypes.BOOLEAN, defaultValue: false },
  walletBalance: { type: DataTypes.FLOAT, defaultValue: 0 },
  address: { type: DataTypes.STRING },
  pincode: { type: DataTypes.STRING },
  latitude: { type: DataTypes.FLOAT },
  longitude: { type: DataTypes.FLOAT },
  phone: { type: DataTypes.STRING },
  profile_picture: { type: DataTypes.JSONB },
  accountVerified: { type: DataTypes.BOOLEAN, defaultValue: false },
  pwdSetupAttempts: { type: DataTypes.JSONB, defaultValue: { count: 0 } },
  forgotPasswordAttempts: { type: DataTypes.INTEGER, defaultValue: 0 },
  forgotPasswordAttemptsExpire: { type: DataTypes.DATE },
  verificationCode: { type: DataTypes.INTEGER },
  verificationCodeExpire: { type: DataTypes.DATE },
  resetPasswordToken: { type: DataTypes.STRING },
  resetPasswordExpire: { type: DataTypes.DATE },
  resetPasswordOTP: { type: DataTypes.INTEGER },
  resetPasswordOTPExpire: { type: DataTypes.DATE },
  resetPasswordSessionId: { type: DataTypes.STRING },
  resetPasswordSessionExpire: { type: DataTypes.DATE },
  loginOTP: { type: DataTypes.INTEGER },
  loginOTPExpire: { type: DataTypes.DATE },
  isDeleted: { type: DataTypes.BOOLEAN, defaultValue: false },
  fcmToken: { type: DataTypes.STRING },
  themeColor: { type: DataTypes.STRING(30), defaultValue: 'base', field: 'theme_color' },
  themeMode: { type: DataTypes.STRING(20), defaultValue: 'dark', field: 'theme_mode' }
}, { tableName: 'users', timestamps: true });

User.prototype.generateVerificationCode = function () {
  const firstDigit = Math.floor(Math.random() * 9) + 1;
  const remainingDigits = Math.floor(Math.random() * 10000).toString().padStart(4, "0");
  const code = parseInt(firstDigit + remainingDigits, 10);
  this.verificationCode = code;
  this.verificationCodeExpire = new Date(Date.now() + 15 * 60 * 1000);
  return code;
};

User.prototype.generateToken = function () {
  const secret = (process.env.JWT_SECRET_KEY || '').trim().replace(/^["']|["']$/g, '');
  return jwt.sign({ id: this.id }, secret, {
    expiresIn: process.env.JWT_EXPIRE || "7d",
  });
};

User.prototype.getResetPasswordToken = function () {
  const resetToken = crypto.randomBytes(20).toString("hex");
  this.resetPasswordToken = crypto.createHash("sha256").update(resetToken).digest("hex");
  this.resetPasswordExpire = new Date(Date.now() + 15 * 60 * 1000);
  return resetToken;
};

User.prototype.comparePassword = async function (password) {
  if (!this.password) return false;
  return await bcrypt.compare(password, this.password);
};

Object.defineProperty(User.prototype, '_id', { get() { return this.id; } });
Object.defineProperty(User.prototype, 'photo', {
  get() {
    return this.profile_picture?.url || this.profile_picture || null;
  }
});
Object.defineProperty(User.prototype, 'location', {
  get() {
    return {
      address: this.address,
      pincode: this.pincode,
      coordinates: [this.longitude || 0, this.latitude || 0]
    };
  }
});

User.findById = (id) => (!id ? Promise.resolve(null) : User.findByPk(id));
User.findOneByEmail = (email) => (!email ? Promise.resolve(null) : User.findOne({ where: { email: email.toLowerCase() } }));


// 1A. Client (Tenant Master)
const Client = sequelize.define('Client', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  name: { type: DataTypes.STRING, allowNull: false },
  contactEmail: { type: DataTypes.STRING },
  contactPhone: { type: DataTypes.STRING },
  ownerId: { type: DataTypes.INTEGER, allowNull: false },
  status: { type: DataTypes.ENUM('active', 'inactive', 'suspended'), defaultValue: 'active' },
  isDeleted: { type: DataTypes.BOOLEAN, defaultValue: false }
}, { tableName: 'client_master', timestamps: true });

Object.defineProperty(Client.prototype, '_id', { get() { return this.id; } });
Client.findById = (id) => (!id ? Promise.resolve(null) : Client.findByPk(id));


// 2. Gym (Branch)
const Gym = sequelize.define('Gym', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  clientId: { type: DataTypes.INTEGER, allowNull: true }, // Added for SaaS Tenant
  name: { type: DataTypes.STRING, allowNull: false },
  gymSlogan: { type: DataTypes.STRING(500) },
  address: { type: DataTypes.STRING, allowNull: false },
  latitude: { type: DataTypes.FLOAT, allowNull: false },
  longitude: { type: DataTypes.FLOAT, allowNull: false },
  pincode: { type: DataTypes.STRING },
  capacity: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
  openTime: { type: DataTypes.STRING, allowNull: false },
  closeTime: { type: DataTypes.STRING, allowNull: false },
  contactEmail: { type: DataTypes.STRING, allowNull: false },
  phone: { type: DataTypes.STRING, allowNull: false },
  alternatePhone: { type: DataTypes.STRING },
  gymType: { type: DataTypes.ENUM('unisex', 'men-only', 'women-only', 'fitness-studio'), defaultValue: 'unisex' },
  facilities: { type: DataTypes.JSONB, defaultValue: [] },
  onboardingStep: { type: DataTypes.INTEGER, defaultValue: 1 },
  onboardingStatus: { type: DataTypes.ENUM('pending', 'completed'), defaultValue: 'pending' },
  about: { type: DataTypes.TEXT },
  equipmentList: { type: DataTypes.JSONB, defaultValue: [] },
  status: { type: DataTypes.ENUM('open', 'closed', 'maintenance'), defaultValue: 'open' },
  avgRating: { type: DataTypes.FLOAT, defaultValue: 0 },
  isVerified: { type: DataTypes.BOOLEAN, defaultValue: false },
  isDeleted: { type: DataTypes.BOOLEAN, defaultValue: false },
  mediaId: { type: DataTypes.INTEGER },
  ownerId: { type: DataTypes.INTEGER, allowNull: false },
  verificationDocumentsId: { type: DataTypes.INTEGER },
  shifts: { type: DataTypes.JSONB, defaultValue: [] },
  razorpayAccountId: { type: DataTypes.STRING },
  kycVerified: { type: DataTypes.BOOLEAN, defaultValue: false },
  kycNotes: { type: DataTypes.STRING },
  commissionRate: { type: DataTypes.FLOAT, defaultValue: 0 },
  assignedPlanId: { type: DataTypes.INTEGER },
  subscriptionStatus: { type: DataTypes.ENUM('pending', 'active', 'expired'), defaultValue: 'pending' },
  subscriptionExpiry: { type: DataTypes.DATE }
}, { tableName: 'gyms', timestamps: true });

Object.defineProperty(Gym.prototype, '_id', { get() { return this.id; } });
Object.defineProperty(Gym.prototype, 'location', {
  get() {
    return {
      address: this.address,
      pincode: this.pincode,
      coordinates: [this.longitude || 0, this.latitude || 0]
    };
  },
  set(val) {
    if (!val) return;
    if (typeof val === 'string') {
      this.address = val;
    } else if (typeof val === 'object') {
      if (val.address !== undefined) this.address = val.address;
      if (val.pincode !== undefined) this.pincode = val.pincode;
      if (Array.isArray(val.coordinates) && val.coordinates.length >= 2) {
        this.longitude = val.coordinates[0];
        this.latitude = val.coordinates[1];
      }
    }
  }
});
Gym.findById = (id) => (!id ? Promise.resolve(null) : Gym.findByPk(id));


// 2B. User Branch Mapping
const UserGymMapping = sequelize.define('UserGymMapping', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  userId: { type: DataTypes.INTEGER, allowNull: false },
  gymId: { type: DataTypes.INTEGER, allowNull: false },
  roleId: { type: DataTypes.INTEGER }, // To map to user_group_master later
  isPrimary: { type: DataTypes.BOOLEAN, defaultValue: false },
  status: { type: DataTypes.ENUM('active', 'inactive'), defaultValue: 'active' }
}, { tableName: 'user_branch_mapping', timestamps: true });

Object.defineProperty(UserGymMapping.prototype, '_id', { get() { return this.id; } });
UserGymMapping.findById = (id) => (!id ? Promise.resolve(null) : UserGymMapping.findByPk(id));

// 3. Verification Document
const VerificationDocument = sequelize.define('VerificationDocument', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  gymId: { type: DataTypes.INTEGER, allowNull: false, unique: true },
  documentUrls: { type: DataTypes.JSONB, defaultValue: [] },
  gstUrl: { type: DataTypes.STRING },
  idProofUrl: { type: DataTypes.STRING },
  certificationUrl: { type: DataTypes.STRING }
}, { tableName: 'verification_documents', timestamps: true });

Object.defineProperty(VerificationDocument.prototype, '_id', { get() { return this.id; } });
VerificationDocument.findById = (id) => VerificationDocument.findByPk(id);


// 4. Gym Media
const GymMedia = sequelize.define('GymMedia', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  gymId: { type: DataTypes.INTEGER, allowNull: false },
  mediaUrls: { type: DataTypes.JSONB, defaultValue: [] },
  logoUrl: { type: DataTypes.STRING },
  bannerPhotoUrl: { type: DataTypes.STRING },
  frontPhotoUrl: { type: DataTypes.STRING },
  receptionPhotoUrl: { type: DataTypes.STRING },
  workoutFloorPhotoUrl: { type: DataTypes.STRING },
  lockerRoomPhotoUrl: { type: DataTypes.STRING },
  trainerTeamPhotoUrl: { type: DataTypes.STRING }
}, { tableName: 'gym_media', timestamps: true });

Object.defineProperty(GymMedia.prototype, '_id', { get() { return this.id; } });
GymMedia.findById = (id) => GymMedia.findByPk(id);


// 5. Plan
const Plan = sequelize.define('Plan', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  gymId: { type: DataTypes.INTEGER, allowNull: false },
  branchId: { type: DataTypes.INTEGER, allowNull: true, field: 'branch_id' },
  name: { type: DataTypes.STRING, allowNull: false },
  validity: { type: DataTypes.INTEGER, allowNull: false },
  price: { type: DataTypes.FLOAT, allowNull: false },
  discountPercent: { type: DataTypes.FLOAT, defaultValue: 0 },
  duration: { type: DataTypes.FLOAT, allowNull: false },
  features: { type: DataTypes.TEXT },
  planType: { type: DataTypes.STRING },
  isTrainerIncluded: { type: DataTypes.BOOLEAN, defaultValue: false },
  maxExpiryFactor: { type: DataTypes.FLOAT, defaultValue: 1 },
  isActive: { type: DataTypes.BOOLEAN, defaultValue: true },
  lastUpdatedAt: { type: DataTypes.DATE, defaultValue: DataTypes.NOW }
}, { tableName: 'plans', timestamps: true });

Object.defineProperty(Plan.prototype, '_id', { get() { return this.id; } });
Plan.findById = (id) => Plan.findByPk(id);


// 6. Gym Plan Revenue & Analytics Cache
const GymPlanRevenue = sequelize.define('GymPlanRevenue', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  planId: { type: DataTypes.INTEGER, allowNull: false },
  gymId: { type: DataTypes.INTEGER, allowNull: false },
  date: { type: DataTypes.DATE, allowNull: false },
  revenue: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
  commission: { type: DataTypes.FLOAT, defaultValue: 0 }
}, { tableName: 'gym_plan_revenues', timestamps: true });

const AnalyticsCache = sequelize.define('AnalyticsCache', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  gymId: { type: DataTypes.INTEGER, allowNull: false },
  type: { type: DataTypes.ENUM('revenue', 'members'), allowNull: false },
  data: { type: DataTypes.JSONB, allowNull: false }
}, { tableName: 'analytics_cache', timestamps: true });

Object.defineProperty(GymPlanRevenue.prototype, '_id', { get() { return this.id; } });
Object.defineProperty(AnalyticsCache.prototype, '_id', { get() { return this.id; } });


// 7. Member Attendance
const MemberAttendance = sequelize.define('MemberAttendance', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  clientId: { type: DataTypes.INTEGER, allowNull: false, field: 'client_id' },
  branchId: { type: DataTypes.INTEGER, allowNull: true, field: 'branch_id' },
  userId: { type: DataTypes.INTEGER, allowNull: false, field: 'user_id' },
  attendanceDate: { type: DataTypes.DATEONLY, allowNull: false, field: 'attendance_date' },
  checkInAt: { type: DataTypes.DATE, field: 'check_in_at' },
  checkOutAt: { type: DataTypes.DATE, field: 'check_out_at' },
  attendanceMethod: { type: DataTypes.STRING(50), defaultValue: 'manual', field: 'attendance_method' },
  attendanceStatus: { type: DataTypes.STRING(50), defaultValue: 'present', field: 'attendance_status' },
  markedBy: { type: DataTypes.INTEGER, allowNull: true, field: 'marked_by' },
  remarks: { type: DataTypes.TEXT }
}, {
  tableName: 'member_attendance',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at',
  indexes: [
    {
      unique: true,
      fields: ['client_id', 'user_id', 'attendance_date']
    }
  ]
});

Object.defineProperty(MemberAttendance.prototype, '_id', { get() { return this.id; } });
MemberAttendance.findById = (id) => MemberAttendance.findByPk(id);


// 8. Attendance Settings & History
const AttendanceSettings = sequelize.define('AttendanceSettings', {
  id: { type: DataTypes.BIGINT, autoIncrement: true, primaryKey: true },
  gymId: { type: DataTypes.BIGINT, allowNull: false, field: 'gym_id' },
  branchId: { type: DataTypes.INTEGER, allowNull: true, field: 'branch_id' },
  timezone: { type: DataTypes.STRING(60), allowNull: false, defaultValue: 'Asia/Kolkata' },
  openingTime: { type: DataTypes.TIME, allowNull: false, defaultValue: '06:00', field: 'opening_time' },
  closingTime: { type: DataTypes.TIME, allowNull: false, defaultValue: '23:00', field: 'closing_time' },
  restrictCheckinToWorkingHours: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false, field: 'restrict_checkin_to_working_hours' },
  qrEnabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true, field: 'qr_enabled' },
  qrValidScope: { type: DataTypes.STRING(50), allowNull: false, defaultValue: 'this_branch', field: 'qr_valid_scope' },
  qrSecretKey: { type: DataTypes.STRING(100), allowNull: true, field: 'qr_secret_key' },
  preventMultipleOpenSessions: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true, field: 'prevent_multiple_open_sessions' },
  autoCheckOut: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false, field: 'auto_check_out' },
  autoCheckOutHours: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 2, field: 'auto_check_out_hours' },
  showSuccessMessage: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true, field: 'show_success_message' },
  showMemberProfileOnCheckin: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false, field: 'show_member_profile_on_checkin' },
  defaultAttendanceMethod: { type: DataTypes.STRING(50), allowNull: false, defaultValue: 'Manual', field: 'default_attendance_method' },
  defaultAttendanceStatus: { type: DataTypes.STRING(50), allowNull: false, defaultValue: 'present', field: 'default_attendance_status' },
  requireActiveMembership: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true, field: 'require_active_membership' },
  lateAfterMinutes: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 15, field: 'late_after_minutes' },
  allowManualPastDate: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false, field: 'allow_manual_past_date' },
  maxManualBackdateDays: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0, field: 'max_manual_backdate_days' },
  requireManualRemarks: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false, field: 'require_manual_remarks' },
  notifyMemberOnCheckin: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true, field: 'notify_member_on_checkin' },
  sendDailySummary: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false, field: 'send_daily_summary' },
  notifyAdminOnException: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true, field: 'notify_admin_on_exception' },
  updatedBy: { type: DataTypes.BIGINT, field: 'updated_by' }
}, {
  tableName: 'attendance_settings',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at',
  indexes: [
    {
      unique: true,
      name: 'uq_attendance_settings_gym_branch',
      fields: ['gym_id', 'branch_id']
    }
  ]
});

const AttendanceSettingsHistory = sequelize.define('AttendanceSettingsHistory', {
  id: { type: DataTypes.BIGINT, autoIncrement: true, primaryKey: true },
  gymId: { type: DataTypes.BIGINT, allowNull: false, field: 'gym_id' },
  branchId: { type: DataTypes.INTEGER, allowNull: true, field: 'branch_id' },
  settingsId: { type: DataTypes.BIGINT, field: 'settings_id' },
  changedBy: { type: DataTypes.BIGINT, allowNull: false, field: 'changed_by' },
  action: { type: DataTypes.STRING(255), allowNull: false },
  oldValues: { type: DataTypes.JSONB, field: 'old_values' },
  newValues: { type: DataTypes.JSONB, field: 'new_values' }
}, {
  tableName: 'attendance_settings_history',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: false
});


// 9. Gym Rating
const GymRating = sequelize.define('GymRating', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  userId: { type: DataTypes.INTEGER, allowNull: false },
  gymId: { type: DataTypes.INTEGER, allowNull: false },
  rating: { type: DataTypes.FLOAT, allowNull: false },
  feedback: { type: DataTypes.TEXT }
}, { tableName: 'gym_ratings', timestamps: true });

Object.defineProperty(GymRating.prototype, '_id', { get() { return this.id; } });
GymRating.findById = (id) => GymRating.findByPk(id);


// 11. Wallet Transaction
const WalletTransaction = sequelize.define('WalletTransaction', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  userId: { type: DataTypes.INTEGER, allowNull: false },
  branchId: { type: DataTypes.INTEGER, allowNull: true, field: 'branch_id' },
  amount: { type: DataTypes.FLOAT, allowNull: false },
  type: { type: DataTypes.ENUM('Credit', 'Debit'), allowNull: false },
  status: { type: DataTypes.ENUM('Pending', 'Completed', 'Failed', 'Refunded', 'Pending Approval', 'Rejected'), defaultValue: 'Pending' },
  razorpayOrderId: { type: DataTypes.STRING },
  razorpayPaymentId: { type: DataTypes.STRING },
  razorpayRefundId: { type: DataTypes.STRING },
  reason: { type: DataTypes.STRING },
  transactionDate: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
  adminTransferTxnId: { type: DataTypes.STRING },
  adminNotes: { type: DataTypes.TEXT },
  metadata: { type: DataTypes.JSONB }
}, { tableName: 'wallet_transactions', timestamps: true });

Object.defineProperty(WalletTransaction.prototype, '_id', { get() { return this.id; } });
WalletTransaction.findById = (id) => WalletTransaction.findByPk(id);


// 12. User Plan
const UserPlan = sequelize.define('UserPlan', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  userId: { type: DataTypes.INTEGER, allowNull: false },
  gymId: { type: DataTypes.INTEGER, allowNull: false },
  branchId: { type: DataTypes.INTEGER, allowNull: true, field: 'branch_id' },
  planId: { type: DataTypes.INTEGER, allowNull: false },
  perDayCost: { type: DataTypes.FLOAT, allowNull: false },
  planDuration: { type: DataTypes.INTEGER, allowNull: false },
  amountDeducted: { type: DataTypes.FLOAT, allowNull: false },
  purchaseDate: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
  usedDays: { type: DataTypes.INTEGER, defaultValue: 0 },
  totalDays: { type: DataTypes.INTEGER, allowNull: false },
  maxExpiryDate: { type: DataTypes.DATE },
  isExpired: { type: DataTypes.BOOLEAN, defaultValue: false },
  metadata: { type: DataTypes.JSONB }
}, { tableName: 'user_plans', timestamps: true });

Object.defineProperty(UserPlan.prototype, '_id', { get() { return this.id; } });
UserPlan.findById = (id) => UserPlan.findByPk(id);


// 13. User Fitness Profile
const UserFitnessProfile = sequelize.define('UserFitnessProfile', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  userId: { type: DataTypes.INTEGER, allowNull: false, unique: true },
  age: { type: DataTypes.INTEGER },
  gender: { type: DataTypes.STRING },
  height: { type: DataTypes.FLOAT },
  weight: { type: DataTypes.FLOAT },
  bmi: { type: DataTypes.FLOAT },
  bodyFatPercent: { type: DataTypes.FLOAT },
  bodyMeasurement: { type: DataTypes.JSONB },
  goal: { type: DataTypes.ENUM('Weight Loss', 'Muscle Gain', 'Maintenance', 'Endurance', 'Other') },
  targetWeight: { type: DataTypes.FLOAT },
  goalTimeFrame: { type: DataTypes.STRING },
  activityLevel: { type: DataTypes.ENUM('Sedentary', 'Lightly Active', 'Moderately Active', 'Very Active', 'Extremely Active') },
  fitnessLevel: { type: DataTypes.ENUM('Beginner', 'Intermediate', 'Advanced') },
  trainingHistory: { type: DataTypes.TEXT },
  preferredWorkoutTime: { type: DataTypes.STRING },
  injuriesOrConstraints: { type: DataTypes.TEXT },
  preferredWorkoutType: { type: DataTypes.JSONB },
  availability: { type: DataTypes.JSONB },
  preTrainingLocation: { type: DataTypes.ENUM('Gym', 'Home', 'Outdoor', 'Studio') },
  dietType: { type: DataTypes.ENUM('Vegetarian', 'Vegan', 'Keto', 'Paleo', 'Mediterranean', 'Flexitarian', 'Other') },
  caloricIntakeGoal: { type: DataTypes.INTEGER }
}, { tableName: 'user_fitness_profiles', timestamps: true });

Object.defineProperty(UserFitnessProfile.prototype, '_id', { get() { return this.id; } });
UserFitnessProfile.findById = (id) => UserFitnessProfile.findByPk(id);


// 14. Settlement Request
const SettlementRequest = sequelize.define('SettlementRequest', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  gymId: { type: DataTypes.INTEGER, allowNull: false },
  ownerId: { type: DataTypes.INTEGER, allowNull: false },
  amount: { type: DataTypes.FLOAT, allowNull: false },
  status: { type: DataTypes.ENUM('Pending', 'Approved', 'Rejected'), defaultValue: 'Pending' },
  bankDetails: { type: DataTypes.JSONB },
  adminNotes: { type: DataTypes.TEXT },
  transactionId: { type: DataTypes.STRING },
  requestedAt: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
  processedAt: { type: DataTypes.DATE }
}, { tableName: 'settlement_requests', timestamps: true });

Object.defineProperty(SettlementRequest.prototype, '_id', { get() { return this.id; } });
SettlementRequest.findById = (id) => SettlementRequest.findByPk(id);


// 16. Announcements
const GymAnnouncement = sequelize.define('GymAnnouncement', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  gymId: { type: DataTypes.INTEGER, allowNull: false },
  branchId: { type: DataTypes.INTEGER, allowNull: true, field: 'branch_id' },
  createdBy: { type: DataTypes.INTEGER },
  message: { type: DataTypes.TEXT, allowNull: false },
  targetUsers: { type: DataTypes.JSONB, defaultValue: [] }
}, { tableName: 'gym_announcements', timestamps: true });

const Announcement = sequelize.define('Announcement', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  title: { type: DataTypes.STRING },
  message: { type: DataTypes.TEXT, allowNull: false },
  createdBy: { type: DataTypes.INTEGER },
  targetType: { type: DataTypes.ENUM('ALL', 'ALL_USERS', 'ALL_GYMS', 'SPECIFIC_GYMS', 'SPECIFIC_USERS'), defaultValue: 'ALL_USERS' },
  targetGyms: { type: DataTypes.JSONB, defaultValue: [] },
  targetUsers: { type: DataTypes.JSONB, defaultValue: [] }
}, { tableName: 'admin_announcements', timestamps: true });

Object.defineProperty(GymAnnouncement.prototype, '_id', { get() { return this.id; } });
Object.defineProperty(Announcement.prototype, '_id', { get() { return this.id; } });


// 17. Admin Plan
const AdminPlan = sequelize.define('AdminPlan', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  code: { type: DataTypes.STRING(50), allowNull: true, unique: true },
  name: { type: DataTypes.STRING, allowNull: false },
  tagline: { type: DataTypes.STRING(255), allowNull: true },
  description: { type: DataTypes.TEXT },
  billingCycle: { type: DataTypes.STRING(30), defaultValue: 'monthly', field: 'billing_cycle' },
  duration: { type: DataTypes.INTEGER, allowNull: false },
  trialDays: { type: DataTypes.INTEGER, defaultValue: 0, field: 'trial_days' },
  graceDays: { type: DataTypes.INTEGER, defaultValue: 5, field: 'grace_days' },
  price: { type: DataTypes.FLOAT, allowNull: false },
  discountPercent: { type: DataTypes.DECIMAL(5, 2), defaultValue: 0, field: 'discount_percent' },
  taxPercent: { type: DataTypes.DECIMAL(5, 2), defaultValue: 18, field: 'tax_percent' },
  isTaxInclusive: { type: DataTypes.BOOLEAN, defaultValue: false, field: 'is_tax_inclusive' },
  maxBranches: { type: DataTypes.INTEGER, allowNull: true, field: 'max_branches' },
  maxStaffUsers: { type: DataTypes.INTEGER, allowNull: true, field: 'max_staff_users' },
  maxMembers: { type: DataTypes.INTEGER, allowNull: true, field: 'max_members' },
  maxMembershipPlans: { type: DataTypes.INTEGER, allowNull: true, field: 'max_membership_plans' },
  maxStorageMb: { type: DataTypes.INTEGER, allowNull: true, field: 'max_storage_mb' },
  featuresJson: {
    type: DataTypes.JSONB,
    defaultValue: {
      allowMultiBranch: true,
      allowBranchPermissions: true,
      allowDynamicPaymentGateway: true,
      allowFinancialAccounting: true,
      allowWorkoutManagement: true,
      allowCustomBranding: false,
      allowReportsExport: true
    },
    field: 'features_json'
  },
  sortOrder: { type: DataTypes.INTEGER, defaultValue: 0, field: 'sort_order' },
  isPopular: { type: DataTypes.BOOLEAN, defaultValue: false, field: 'is_popular' },
  isPublic: { type: DataTypes.BOOLEAN, defaultValue: true, field: 'is_public' },
  isActive: { type: DataTypes.BOOLEAN, defaultValue: true }
}, { tableName: 'admin_plans', timestamps: true });

Object.defineProperty(AdminPlan.prototype, '_id', { get() { return this.id; } });
AdminPlan.findById = (id) => AdminPlan.findByPk(id);


// 18. Gym Subscription
const GymSubscription = sequelize.define('GymSubscription', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  gymId: { type: DataTypes.INTEGER, allowNull: false },
  adminPlanId: { type: DataTypes.INTEGER, allowNull: false },
  startDate: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  endDate: { type: DataTypes.DATE, allowNull: false },
  status: { type: DataTypes.ENUM('pending', 'active', 'expired'), defaultValue: 'pending' },
  paymentId: { type: DataTypes.STRING },
  orderId: { type: DataTypes.STRING },
  amountPaid: { type: DataTypes.FLOAT }
}, { tableName: 'gym_subscriptions', timestamps: true });

Object.defineProperty(GymSubscription.prototype, '_id', { get() { return this.id; } });
GymSubscription.findById = (id) => GymSubscription.findByPk(id);


// 19. User Data
const UserData = sequelize.define('UserData', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  userId: { type: DataTypes.INTEGER, allowNull: false, unique: true },
  gender: { type: DataTypes.ENUM('Male', 'Female', 'Other') },
  dob: { type: DataTypes.DATE },
  weight: { type: DataTypes.FLOAT },
  height: { type: DataTypes.FLOAT },
  location: { type: DataTypes.STRING },
  workoutExperience: { type: DataTypes.ENUM('Beginner', 'Intermediate', 'Advanced') },
  jobProfile: { type: DataTypes.ENUM('Student', 'Employee', 'Self-employed', 'Business person') },
  bodyType: { type: DataTypes.ENUM('Ectomorph', 'Mesomorph', 'Endomorph') },
  sleepHoursPerDay: { type: DataTypes.FLOAT },
  smokingStatus: { type: DataTypes.ENUM('Non-smoker', 'Occasional', 'Regular', 'Heavy') },
  alcoholConsumption: { type: DataTypes.ENUM('None', 'Social', 'Moderate', 'Regular') },
  dailyWaterIntake: { type: DataTypes.FLOAT },
  foodAllergies: { type: DataTypes.STRING },
  foodType: { type: DataTypes.ENUM('Vegetarian', 'Non-Vegetarian', 'Vegan', 'Eggetarian') },
  income: { type: DataTypes.ENUM('Less than 4 LPA', '4-9 LPA', '9+ LPA') },
  pastInjury: { type: DataTypes.STRING },
  preferredGymTime: { type: DataTypes.ENUM('Early Morning (5-8 AM)', 'Morning (8-11 AM)', 'Afternoon (12-4 PM)', 'Evening (5-8 PM)', 'Night (8-11 PM)') }
}, { tableName: 'user_datas', timestamps: true });

Object.defineProperty(UserData.prototype, '_id', { get() { return this.id; } });
UserData.findById = (id) => UserData.findByPk(id);


// Centralized export block at the bottom of schema.js
export {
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
};

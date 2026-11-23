import { DataTypes } from 'sequelize';
import { sequelize } from '../database/db.js';

// 1. Notification Template (Global or Company-Specific)
export const NotificationTemplate = sequelize.define('NotificationTemplate', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  companyId: { type: DataTypes.INTEGER, allowNull: true, field: 'company_id' },
  notificationType: { type: DataTypes.STRING(60), allowNull: false, field: 'notification_type' },
  title: { type: DataTypes.STRING(255), allowNull: false },
  message: { type: DataTypes.TEXT, allowNull: false },
  isActive: { type: DataTypes.BOOLEAN, defaultValue: true, field: 'is_active' }
}, {
  tableName: 'notification_templates',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at'
});

// 2. Notification Settings (Gym-level reminder intervals & triggers)
export const NotificationSetting = sequelize.define('NotificationSetting', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  companyId: { type: DataTypes.INTEGER, allowNull: false, field: 'company_id' },
  notificationType: { type: DataTypes.STRING(60), allowNull: false, field: 'notification_type' },
  isEnabled: { type: DataTypes.BOOLEAN, defaultValue: true, field: 'is_enabled' },
  reminderIntervals: { type: DataTypes.JSONB, defaultValue: [7, 3, 1], field: 'reminder_intervals' },
  configuration: { type: DataTypes.JSONB, defaultValue: {}, field: 'configuration' }
}, {
  tableName: 'notification_settings',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at'
});

// 3. Member Notification Preferences
export const MemberNotificationPreference = sequelize.define('MemberNotificationPreference', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  companyId: { type: DataTypes.INTEGER, allowNull: true, field: 'company_id' },
  memberId: { type: DataTypes.INTEGER, allowNull: false, field: 'member_id' },
  notificationType: { type: DataTypes.STRING(60), allowNull: false, field: 'notification_type' },
  isEnabled: { type: DataTypes.BOOLEAN, defaultValue: true, field: 'is_enabled' },
  preferredWorkoutTime: { type: DataTypes.TIME, allowNull: true, field: 'preferred_workout_time' },
  timezone: { type: DataTypes.STRING(60), defaultValue: 'Asia/Kolkata' }
}, {
  tableName: 'member_notification_preferences',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at'
});

// 4. Member Notifications (Persistent notification inbox)
export const MemberNotification = sequelize.define('MemberNotification', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  companyId: { type: DataTypes.INTEGER, allowNull: true, field: 'company_id' },
  memberId: { type: DataTypes.INTEGER, allowNull: false, field: 'member_id' },
  notificationType: { type: DataTypes.STRING(60), allowNull: false, field: 'notification_type' },
  title: { type: DataTypes.STRING(255), allowNull: false },
  message: { type: DataTypes.TEXT, allowNull: false },
  actionType: { type: DataTypes.STRING(50), allowNull: true, field: 'action_type' }, // PAYMENT, MEMBERSHIP, WORKOUT, ATTENDANCE
  actionReferenceId: { type: DataTypes.STRING(100), allowNull: true, field: 'action_reference_id' },
  isRead: { type: DataTypes.BOOLEAN, defaultValue: false, field: 'is_read' },
  readAt: { type: DataTypes.DATE, allowNull: true, field: 'read_at' },
  idempotencyKey: { type: DataTypes.STRING(150), allowNull: true, unique: true, field: 'idempotency_key' },
  metadata: { type: DataTypes.JSONB, allowNull: true }
}, {
  tableName: 'member_notifications',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at'
});

// 5. Notification Delivery Logs
export const NotificationDeliveryLog = sequelize.define('NotificationDeliveryLog', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  companyId: { type: DataTypes.INTEGER, allowNull: true, field: 'company_id' },
  memberNotificationId: { type: DataTypes.INTEGER, allowNull: false, field: 'member_notification_id' },
  channel: { type: DataTypes.STRING(30), defaultValue: 'WEBSOCKET' },
  deliveryStatus: { type: DataTypes.STRING(30), defaultValue: 'PENDING', field: 'delivery_status' },
  attemptedAt: { type: DataTypes.DATE, defaultValue: DataTypes.NOW, field: 'attempted_at' },
  deliveredAt: { type: DataTypes.DATE, allowNull: true, field: 'delivered_at' },
  errorMessage: { type: DataTypes.TEXT, allowNull: true, field: 'error_message' }
}, {
  tableName: 'notification_delivery_logs',
  timestamps: false
});

// Associations
MemberNotification.hasMany(NotificationDeliveryLog, { foreignKey: 'member_notification_id', as: 'deliveryLogs' });
NotificationDeliveryLog.belongsTo(MemberNotification, { foreignKey: 'member_notification_id', as: 'notification' });


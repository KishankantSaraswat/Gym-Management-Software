import { Op } from 'sequelize';
import {
  MemberNotification,
  NotificationTemplate,
  NotificationSetting,
  MemberNotificationPreference,
  NotificationDeliveryLog
} from '../models/notification_schema.js';

// ============================================================================
// 1. MEMBER NOTIFICATIONS REPOSITORY
// ============================================================================
export const createNotification = async (data) => {
  return await MemberNotification.create(data);
};

export const findNotificationByIdAndMember = async (id, memberId) => {
  return await MemberNotification.findOne({
    where: { id, memberId }
  });
};

export const listMemberNotifications = async ({ memberId, isRead, notificationType, page = 1, limit = 20 }) => {
  const where = { memberId };
  if (isRead !== undefined && isRead !== null && isRead !== '') {
    where.isRead = isRead === 'true' || isRead === true;
  }
  if (notificationType) {
    where.notificationType = notificationType;
  }

  const offset = (Number(page) - 1) * Number(limit);
  return await MemberNotification.findAndCountAll({
    where,
    limit: Number(limit),
    offset,
    order: [['created_at', 'DESC']]
  });
};

export const countUnreadNotifications = async (memberId) => {
  return await MemberNotification.count({
    where: { memberId, isRead: false }
  });
};

export const markNotificationAsRead = async (id, memberId) => {
  const notif = await MemberNotification.findOne({ where: { id, memberId } });
  if (!notif) return null;
  return await notif.update({ isRead: true, readAt: new Date() });
};

export const markAllNotificationsAsRead = async (memberId) => {
  return await MemberNotification.update(
    { isRead: true, readAt: new Date() },
    { where: { memberId, isRead: false } }
  );
};

export const deleteMemberNotification = async (id, memberId) => {
  const notif = await MemberNotification.findOne({ where: { id, memberId } });
  if (!notif) return null;
  await notif.destroy();
  return true;
};

// ============================================================================
// 2. TEMPLATES & SETTINGS REPOSITORY
// ============================================================================
export const findTemplate = async (notificationType, companyId = null) => {
  let template = null;
  if (companyId) {
    template = await NotificationTemplate.findOne({
      where: { notificationType, companyId, isActive: true }
    });
  }
  if (!template) {
    template = await NotificationTemplate.findOne({
      where: { notificationType, isActive: true }
    });
  }
  return template;
};

export const listTemplates = async (companyId = null) => {
  const where = {};
  if (companyId) where.companyId = companyId;
  return await NotificationTemplate.findAll({ where, order: [['id', 'ASC']] });
};

export const findSetting = async (notificationType, companyId) => {
  return await NotificationSetting.findOne({
    where: { notificationType, companyId }
  });
};

export const listSettings = async (companyId) => {
  return await NotificationSetting.findAll({
    where: { companyId },
    order: [['id', 'ASC']]
  });
};

export const upsertSetting = async (companyId, notificationType, updateData) => {
  const [setting, created] = await NotificationSetting.findOrCreate({
    where: { companyId, notificationType },
    defaults: { companyId, notificationType, ...updateData }
  });
  if (!created) {
    await setting.update(updateData);
  }
  return setting;
};

// ============================================================================
// 3. MEMBER PREFERENCES
// ============================================================================
export const findMemberPreference = async (memberId, notificationType) => {
  return await MemberNotificationPreference.findOne({
    where: { memberId, notificationType }
  });
};

// ============================================================================
// 4. DELIVERY LOGS
// ============================================================================
export const createDeliveryLog = async (data) => {
  try {
    return await NotificationDeliveryLog.create(data);
  } catch (err) {
    console.error('Error creating delivery log:', err.message);
  }
};


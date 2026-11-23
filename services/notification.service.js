import * as notifRepo from '../repositories/notificationRepository.js';
import {
  emitMemberNotification,
  emitNotificationRead,
  emitNotificationReadAll,
  emitUnreadCountSync
} from '../websocket/socket.server.js';
import ErrorHandler from '../middlewares/errorMiddlewares.js';

// Default Fallback Templates for the 8 core notification types
const DEFAULT_NOTIFICATION_TEMPLATES = {
  PAYMENT_REMINDER: {
    title: 'Payment Reminder 💳',
    message: 'Your payment of ₹{{amount}} is due on {{due_date}}.'
  },
  PAYMENT_OVERDUE: {
    title: 'Payment Overdue ⚠️',
    message: 'Your payment of ₹{{amount}} is overdue. Please settle your dues to avoid service interruption.'
  },
  MEMBERSHIP_EXPIRY_REMINDER: {
    title: 'Membership Expiry Reminder 📅',
    message: 'Your {{plan_name}} membership expires in {{days_left}} day(s) on {{expiry_date}}.'
  },
  MEMBERSHIP_EXPIRED: {
    title: 'Membership Expired ❌',
    message: 'Your {{plan_name}} membership has expired today. Renew now to continue accessing the gym.'
  },
  PAYMENT_SUCCESSFUL: {
    title: 'Payment Successful ✅',
    message: 'Your payment of ₹{{amount}} was successfully processed. Transaction Ref: {{txn_no}}.'
  },
  MEMBERSHIP_RENEWED: {
    title: 'Membership Renewed 🎉',
    message: 'Your {{plan_name}} membership has been renewed until {{expiry_date}}!'
  },
  MEMBERSHIP_PLAN_CHANGED: {
    title: 'Membership Plan Updated 🔄',
    message: 'Your membership has been {{action_label}} to {{plan_name}}, valid until {{expiry_date}}.'
  },
  WORKOUT_REMINDER: {
    title: 'Workout Reminder 💪',
    message: 'Time for your workout! Today is scheduled: {{workout_day}}.'
  },
  ATTENDANCE_REMINDER: {
    title: 'Attendance Reminder 🏋️',
    message: 'We miss you at the gym! You haven\'t checked in for {{missed_days}} days. Keep your streak alive!'
  }
};

/**
 * Replace placeholders like {{amount}} in strings
 */
const interpolate = (templateStr, vars = {}) => {
  if (!templateStr || typeof templateStr !== 'string') return '';
  return templateStr.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key) => {
    return vars[key] !== undefined && vars[key] !== null ? String(vars[key]) : match;
  });
};

/**
 * Generate and dispatch a notification (Saves to DB, then Emits via WebSocket)
 */
export const sendNotification = async ({
  companyId,
  memberId,
  notificationType,
  title = null,
  message = null,
  actionType = null,
  actionReferenceId = null,
  idempotencyKey = null,
  variables = {},
  data = {},
  metadata = {}
}) => {
  const mergedVars = { ...data, ...variables };

  // 1. Check member preference
  const pref = await notifRepo.findMemberPreference(memberId, notificationType);
  if (pref && pref.isEnabled === false) {
    return { skipped: true, reason: 'Member disabled this notification type' };
  }

  // 2. Resolve template
  let finalTitle = title;
  let finalMessage = message;

  if (!finalTitle || !finalMessage) {
    const dbTemplate = await notifRepo.findTemplate(notificationType, companyId);
    const defaultTemplate = DEFAULT_NOTIFICATION_TEMPLATES[notificationType] || {
      title: 'Gym Notification 🔔',
      message: 'You have a new update from your gym.'
    };

    finalTitle = finalTitle || interpolate(dbTemplate?.title || defaultTemplate.title, mergedVars);
    finalMessage = finalMessage || interpolate(dbTemplate?.message || defaultTemplate.message, mergedVars);
  }

  // 3. Save to PostgreSQL first (with idempotency handling)
  let notification;
  try {
    notification = await notifRepo.createNotification({
      companyId: companyId || null,
      memberId,
      notificationType,
      title: finalTitle,
      message: finalMessage,
      actionType,
      actionReferenceId: actionReferenceId ? String(actionReferenceId) : null,
      isRead: false,
      idempotencyKey: idempotencyKey || null,
      metadata
    });
  } catch (err) {
    // Unique constraint violation on idempotency_key prevents duplicate reminders
    if (err.name === 'SequelizeUniqueConstraintError' || err.message?.includes('duplicate key')) {
      return { skipped: true, reason: 'Duplicate notification ignored by idempotency key' };
    }
    throw err;
  }

  // 4. Calculate unread count & Emit via WebSockets
  let unreadCount = 0;
  try {
    unreadCount = await notifRepo.countUnreadNotifications(memberId);
    emitMemberNotification(memberId, notification, unreadCount);

    await notifRepo.createDeliveryLog({
      companyId: companyId || null,
      memberNotificationId: notification.id,
      channel: 'WEBSOCKET',
      deliveryStatus: 'DELIVERED',
      deliveredAt: new Date()
    });
  } catch (wsErr) {
    await notifRepo.createDeliveryLog({
      companyId: companyId || null,
      memberNotificationId: notification.id,
      channel: 'WEBSOCKET',
      deliveryStatus: 'OFFLINE_STORED',
      errorMessage: wsErr.message
    });
  }

  return {
    success: true,
    notification,
    unreadCount
  };
};

// ============================================================================
// MEMBER INBOX SERVICES
// ============================================================================
export const getMemberNotificationsService = async (memberId, query = {}) => {
  const q = query || {};
  const result = await notifRepo.listMemberNotifications({
    memberId,
    isRead: q.is_read !== undefined ? q.is_read : q.isRead,
    notificationType: q.notification_type || q.notificationType,
    page: q.page || 1,
    limit: q.limit || 20
  });

  const unreadCount = await notifRepo.countUnreadNotifications(memberId);

  return {
    total: result.count,
    page: Number(q.page || 1),
    limit: Number(q.limit || 20),
    totalPages: Math.ceil(result.count / Number(q.limit || 20)),
    unreadCount,
    notifications: result.rows
  };
};

export const getUnreadCountService = async (memberId) => {
  const unreadCount = await notifRepo.countUnreadNotifications(memberId);
  return { unread_count: unreadCount };
};

export const markNotificationReadService = async (id, memberId) => {
  const notif = await notifRepo.markNotificationAsRead(id, memberId);
  if (!notif) {
    throw new ErrorHandler('Notification not found', 404);
  }
  const unreadCount = await notifRepo.countUnreadNotifications(memberId);
  emitNotificationRead(memberId, id, unreadCount);
  return { success: true, notification: notif, unread_count: unreadCount };
};

export const markAllNotificationsReadService = async (memberId) => {
  await notifRepo.markAllNotificationsAsRead(memberId);
  emitNotificationReadAll(memberId);
  return { success: true, message: 'All notifications marked as read', unread_count: 0 };
};

export const deleteNotificationService = async (id, memberId) => {
  const deleted = await notifRepo.deleteMemberNotification(id, memberId);
  if (!deleted) {
    throw new ErrorHandler('Notification not found', 404);
  }
  const unreadCount = await notifRepo.countUnreadNotifications(memberId);
  emitUnreadCountSync(memberId, unreadCount);
  return { success: true, message: 'Notification deleted successfully' };
};

// ============================================================================
// ADMIN SETTINGS & TEMPLATES SERVICES
// ============================================================================
export const getAdminNotificationSettingsService = async (companyId) => {
  const settings = await notifRepo.listSettings(companyId);
  const templates = await notifRepo.listTemplates(companyId);
  return { settings, templates };
};

export const updateNotificationSettingService = async (companyId, notificationType, data) => {
  return await notifRepo.upsertSetting(companyId, notificationType, data);
};


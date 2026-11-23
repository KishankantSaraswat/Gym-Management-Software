import { catchAsyncErrors } from '../middlewares/catchAsyncErrors.js';
import ErrorHandler from '../middlewares/errorMiddlewares.js';
import * as notifService from '../services/notification.service.js';

// ============================================================================
// MEMBER NOTIFICATIONS CONTROLLERS
// ============================================================================

/**
 * GET /api/v1/app/notifications
 */
export const getMemberNotifications = catchAsyncErrors(async (req, res, next) => {
  const memberId = req.user.id;
  const result = await notifService.getMemberNotificationsService(memberId, req.query);
  res.status(200).json({
    success: true,
    data: result
  });
});

/**
 * GET /api/v1/app/notifications/unread-count
 */
export const getUnreadCount = catchAsyncErrors(async (req, res, next) => {
  const memberId = req.user.id;
  const result = await notifService.getUnreadCountService(memberId);
  res.status(200).json({
    success: true,
    data: result
  });
});

/**
 * PATCH /api/v1/app/notifications/:id/read
 */
export const markNotificationRead = catchAsyncErrors(async (req, res, next) => {
  const memberId = req.user.id;
  const { id } = req.params;
  const result = await notifService.markNotificationReadService(id, memberId);
  res.status(200).json(result);
});

/**
 * PATCH /api/v1/app/notifications/read-all
 */
export const markAllNotificationsRead = catchAsyncErrors(async (req, res, next) => {
  const memberId = req.user.id;
  const result = await notifService.markAllNotificationsReadService(memberId);
  res.status(200).json(result);
});

/**
 * DELETE /api/v1/app/notifications/:id
 */
export const deleteNotification = catchAsyncErrors(async (req, res, next) => {
  const memberId = req.user.id;
  const { id } = req.params;
  const result = await notifService.deleteNotificationService(id, memberId);
  res.status(200).json(result);
});

// ============================================================================
// ADMIN NOTIFICATION SETTINGS & TEMPLATES
// ============================================================================

/**
 * GET /api/v1/notifications/admin/settings
 */
export const getAdminNotificationSettings = catchAsyncErrors(async (req, res, next) => {
  const companyId = req.query.companyId || req.user.companyId || 2;
  const result = await notifService.getAdminNotificationSettingsService(companyId);
  res.status(200).json({
    success: true,
    data: result
  });
});

/**
 * PUT /api/v1/notifications/admin/settings/:notificationType
 */
export const updateNotificationSetting = catchAsyncErrors(async (req, res, next) => {
  const companyId = req.body.companyId || req.user.companyId || 2;
  const { notificationType } = req.params;
  const result = await notifService.updateNotificationSettingService(companyId, notificationType, req.body);
  res.status(200).json({
    success: true,
    message: 'Notification settings updated successfully',
    data: result
  });
});


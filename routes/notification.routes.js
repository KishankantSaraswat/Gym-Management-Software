import express from 'express';
import { isAuthenticated, isAdmin } from '../middlewares/authMiddleware.js';
import * as notifCtrl from '../controllers/notification.controller.js';

const router = express.Router();

// ============================================================================
// MEMBER INBOX ENDPOINTS (/api/v1/app/notifications)
// ============================================================================
router.get('/unread-count', isAuthenticated, notifCtrl.getUnreadCount);
router.patch('/read-all', isAuthenticated, notifCtrl.markAllNotificationsRead);
router.patch('/:id/read', isAuthenticated, notifCtrl.markNotificationRead);
router.delete('/:id', isAuthenticated, notifCtrl.deleteNotification);
router.get('/', isAuthenticated, notifCtrl.getMemberNotifications);

// ============================================================================
// ADMIN SETTINGS ENDPOINTS
// ============================================================================
router.get('/admin/settings', isAuthenticated, isAdmin, notifCtrl.getAdminNotificationSettings);
router.put('/admin/settings/:notificationType', isAuthenticated, isAdmin, notifCtrl.updateNotificationSetting);

export default router;


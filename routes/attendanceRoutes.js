import express from 'express';
import {
  getAttendanceHistory,
  getAttendanceFilterOptions,
  getAttendanceRecordDetail,
  exportAttendanceReport,
  searchMembersForAttendance,
  addManualAttendance,
  getAttendanceReportDashboard,
  getMyAttendanceData,
  getGymAttendanceSettings,
  updateGymAttendanceSettings,
  regenerateGymQrCode,
  getRecentCheckIns
} from '../controllers/attendanceController.js';
import { isAuthenticated, isGymOwner, isSubscriptionActive } from '../middlewares/authMiddleware.js';

const router = express.Router();

/**
 * =========================================================================
 * ATTENDANCE HISTORY & REPORTING API ROUTES (/api/v1/attendance)
 * =========================================================================
 * 
 * GET /api/v1/attendance/history        - Get KPI cards + paginated attendance records with filters
 * GET /api/v1/attendance/filter-options - Get plans, statuses, and method dropdown options
 * GET /api/v1/attendance/records/:id    - Get detailed check-in record for right-side drawer
 * GET /api/v1/attendance/export         - Export filtered records as CSV/Excel report
 */

router.get('/my-attendance', isAuthenticated, getMyAttendanceData);
router.get('/settings', isAuthenticated, isGymOwner, isSubscriptionActive, getGymAttendanceSettings);
router.get('/recent-checkins', isAuthenticated, isGymOwner, isSubscriptionActive, getRecentCheckIns);
router.put('/settings', isAuthenticated, isGymOwner, isSubscriptionActive, updateGymAttendanceSettings);
router.post('/settings/regenerate-qr', isAuthenticated, isGymOwner, isSubscriptionActive, regenerateGymQrCode);
router.get('/history', isAuthenticated, isGymOwner, isSubscriptionActive, getAttendanceHistory);
router.get('/report', isAuthenticated, isGymOwner, isSubscriptionActive, getAttendanceReportDashboard);
router.get('/filter-options', isAuthenticated, isGymOwner, isSubscriptionActive, getAttendanceFilterOptions);
router.get('/members/search', isAuthenticated, isGymOwner, isSubscriptionActive, searchMembersForAttendance);
router.post('/manual', isAuthenticated, isGymOwner, isSubscriptionActive, addManualAttendance);
router.get('/records/:id', isAuthenticated, isGymOwner, isSubscriptionActive, getAttendanceRecordDetail);
router.get('/export', isAuthenticated, isGymOwner, isSubscriptionActive, exportAttendanceReport);

export default router;

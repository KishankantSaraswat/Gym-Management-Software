import { catchAsyncErrors } from '../middlewares/catchAsyncErrors.js';
import ErrorHandler from '../middlewares/errorMiddlewares.js';
import * as attendanceService from '../services/attendanceService.js';
import authorizationService from '../services/authorizationService.js';
import branchContextService from '../services/branchContextService.js';
import { sequelize } from '../database/db.js';

/**
 * Resolve gymId from query or authenticated user context
 */
const resolveGymId = (req) => {
  const gymId = req.query.gymId || req.body?.gymId || req.user?.companyId || req.authContext?.company_id || req.headers['x-gym-id'] || req.user?.gymId || req.user?.gyms?.[0]?.id;
  if (!gymId) {
    throw new ErrorHandler("Gym ID is required. Please provide gymId in query or header.", 400);
  }
  return Number(gymId);
};

const resolveReadBranchId = async (req) => {
  const where = await branchContextService.buildBranchWhere(req, {
    column: 'branchId',
    explicitBranchId: req.query?.branchId
  });
  return where.branchId || null;
};

/**
 * 1. GET ATTENDANCE HISTORY & KPI STATS
 * GET /api/v1/attendance/history
 */
export const getAttendanceHistory = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  await authorizationService.assertTenantOwnership(req, gymId);
  const branchId = await resolveReadBranchId(req);

  const {
    startDate,
    endDate,
    search,
    planId,
    status,
    method,
    page = 1,
    limit = 10
  } = req.query;

  const result = await attendanceService.fetchAttendanceHistoryService({
    clientId: gymId,
    branchId,
    startDate,
    endDate,
    search,
    planId,
    status,
    method,
    page: Number(page),
    limit: Number(limit)
  });

  res.status(200).json({
    success: true,
    message: "Attendance history retrieved successfully",
    ...result
  });
});

/**
 * 2. GET ATTENDANCE FILTER OPTIONS (PLANS, STATUSES, METHODS)
 * GET /api/v1/attendance/filter-options
 */
export const getAttendanceFilterOptions = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  await authorizationService.assertTenantOwnership(req, gymId);
  const branchId = await resolveReadBranchId(req);

  const filterOptions = await attendanceService.fetchAttendanceFilterOptionsService(gymId, branchId);

  res.status(200).json({
    success: true,
    data: filterOptions
  });
});

/**
 * 3. GET SINGLE ATTENDANCE RECORD DETAILS FOR DRAWER
 * GET /api/v1/attendance/records/:id
 */
export const getAttendanceRecordDetail = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  await authorizationService.assertTenantOwnership(req, gymId);

  const { id } = req.params;
  const detail = await attendanceService.fetchAttendanceRecordDetailService(id, gymId);

  if (!detail) {
    return next(new ErrorHandler("Attendance record not found", 404));
  }

  res.status(200).json({
    success: true,
    data: detail
  });
});

/**
 * 4. EXPORT ATTENDANCE REPORT (CSV)
 * GET /api/v1/attendance/export
 */
export const exportAttendanceReport = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  await authorizationService.assertTenantOwnership(req, gymId);
  const branchId = await resolveReadBranchId(req);

  const {
    startDate,
    endDate,
    search,
    planId,
    status,
    method
  } = req.query;

  const csvContent = await attendanceService.exportAttendanceReportService({
    clientId: gymId,
    branchId,
    startDate,
    endDate,
    search,
    planId,
    status,
    method
  });

  const filename = `Attendance_Report_${startDate || 'all'}_to_${endDate || 'all'}.csv`;

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.status(200).send(csvContent);
});

/**
 * 5. SEARCH MEMBERS FOR MANUAL ATTENDANCE
 * GET /api/v1/attendance/members/search
 */
export const searchMembersForAttendance = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  await authorizationService.assertTenantOwnership(req, gymId);
  const branchId = await resolveReadBranchId(req);

  const { query } = req.query;
  const members = await attendanceService.searchMembersForManualAttendanceService(gymId, query, branchId);

  res.status(200).json({
    success: true,
    data: members
  });
});

/**
 * 6. MARK MANUAL ATTENDANCE
 * POST /api/v1/attendance/manual
 */
export const addManualAttendance = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  await authorizationService.assertTenantOwnership(req, gymId);
  const branchId = await branchContextService.resolveWriteBranchId(req, req.body?.branchId);

  const {
    memberId,
    userId,
    attendanceDate,
    attendanceTime,
    method = 'Manual',
    status = 'present',
    remarks
  } = req.body;

  if (!memberId && !userId) {
    return next(new ErrorHandler("Member ID or userId is required", 400));
  }

  const result = await attendanceService.addManualAttendanceService({
    gymId,
    branchId,
    memberId,
    userId,
    attendanceDate,
    attendanceTime,
    method,
    status,
    remarks,
    markedBy: req.user?.id
  });

  res.status(200).json({
    success: true,
    message: result.isNew ? "Attendance marked successfully" : "Attendance updated successfully",
    ...result
  });
});

/**
 * 7. GET COMPLETE ATTENDANCE REPORT DASHBOARD VIA POSTGRES FUNCTION
 * GET /api/v1/attendance/report
 */
export const getAttendanceReportDashboard = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  await authorizationService.assertTenantOwnership(req, gymId);
  const branchId = await resolveReadBranchId(req);

  const {
    startDate,
    endDate,
    planId,
    status,
    method,
    search,
    page = 1,
    limit = 10
  } = req.query;

  const reportData = await attendanceService.fetchAttendanceReportDashboardService({
    gymId,
    branchId,
    startDate,
    endDate,
    planId,
    status,
    method,
    search,
    page: Number(page) || 1,
    limit: Number(limit) || 10
  });

  res.status(200).json(reportData);
});

/**
 * 8. GET MEMBER-WISE APP ATTENDANCE DATA (Mobile App)
 * GET /api/v1/attendance/my-attendance
 */
export const getMyAttendanceData = catchAsyncErrors(async (req, res, next) => {
  const userId = req.user.id;
  const month = req.query.month || new Date().getMonth() + 1;
  const year = req.query.year || new Date().getFullYear();

  const [result] = await sequelize.query(
    `SELECT get_user_app_attendance_data(:userId, :year, :month) AS data;`,
    {
      replacements: { userId, year: Number(year), month: Number(month) },
      type: sequelize.QueryTypes.SELECT
    }
  );

  res.status(200).json({
    success: true,
    data: result?.data || null
  });
});

/**
 * 9. GET ATTENDANCE SETTINGS & LIVE QR
 * GET /api/v1/attendance/settings
 */
export const getGymAttendanceSettings = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  await authorizationService.assertTenantOwnership(req, gymId);
  const branchId = await branchContextService.resolveWriteBranchId(req, req.query?.branchId, { requireConcreteForAll: false });

  const data = await attendanceService.getGymAttendanceSettingsService(gymId, branchId);

  res.status(200).json({
    success: true,
    data
  });
});

/**
 * 10. UPDATE ATTENDANCE SETTINGS
 * PUT /api/v1/attendance/settings
 */
export const updateGymAttendanceSettings = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  await authorizationService.assertTenantOwnership(req, gymId);
  const branchId = await branchContextService.resolveWriteBranchId(req, req.body?.branchId || req.query?.branchId, { requireConcreteForAll: false });

  const data = await attendanceService.updateGymAttendanceSettingsService(gymId, req.body, req.user?.id, branchId);

  res.status(200).json({
    success: true,
    message: "Attendance settings updated successfully",
    data
  });
});

/**
 * 11. REGENERATE QR CODE
 * POST /api/v1/attendance/settings/regenerate-qr
 */
export const regenerateGymQrCode = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  await authorizationService.assertTenantOwnership(req, gymId);
  const branchId = await branchContextService.resolveWriteBranchId(req, req.body?.branchId || req.query?.branchId, { requireConcreteForAll: false });

  const data = await attendanceService.regenerateGymQrCodeService(gymId, req.user?.id, branchId);

  res.status(200).json({
    success: true,
    message: "New QR code generated successfully",
    data
  });
});

/**
 * 12. GET RECENT CHECK-INS FOR LIVE DASHBOARD POPUP QUEUE
 * GET /api/v1/attendance/recent-checkins
 */
export const getRecentCheckIns = catchAsyncErrors(async (req, res, next) => {
  const gymId = resolveGymId(req);
  await authorizationService.assertTenantOwnership(req, gymId);
  const branchWhere = await branchContextService.buildBranchWhere(req, {
    column: 'branchId',
    explicitBranchId: req.query?.branchId
  });
  const branchId = branchWhere.branchId && typeof branchWhere.branchId === 'number'
    ? branchWhere.branchId
    : null;

  const data = await attendanceService.getRecentCheckInsService(
    gymId,
    req.query?.since || null,
    branchId
  );

  res.status(200).json({
    success: true,
    data
  });
});

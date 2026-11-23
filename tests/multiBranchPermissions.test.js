import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import { sequelize } from '../database/db.js';
import {
  AttendanceSettings,
  ClientCompanyMaster,
  ClientCompanyUser,
  ClientCompanyUserBranchAccess,
  ClientCompanyUserBranchPermission,
  ClientCompanyUserGroup,
  ClientCompanyUserGroupPermission,
  CompanyMasterRight,
  GlobalMenuMaster,
  GymBranchMaster,
  GymUser,
  MemberAttendance,
  MemberBranchTransfer,
  Plan,
  User,
  UserFitnessProfile,
  UserPlan
} from '../models/index.js';
import { FinancialTaxMaster } from '../models/financial_management_schema.js';
import branchMasterService from '../services/branchMasterService.js';
import branchContextService from '../services/branchContextService.js';
import * as branchController from '../controllers/branchController.js';
import * as memberController from '../controllers/memberController.js';
import * as dashboardService from '../services/dashboardService.js';
import { processQrCheckIn, processQrCheckOut } from '../services/gymEntryService.js';
import { addManualAttendanceService } from '../services/attendanceService.js';
import { generateAttendanceQrToken } from '../utils/qrTokenHelper.js';
import { getCompleteFinancialDashboard } from '../controllers/financialManagementController.js';

const COMPANY_ID = 2;
const TS = Date.now();

const createdIds = {
  attendanceIds: [],
  transferIds: [],
  userPlanIds: [],
  gymUserIds: [],
  profileUserIds: [],
  userIds: [],
  planIds: [],
  staffIds: [],
  groupIds: [],
  branchIds: []
};

const invokeExpressHandler = (handler, reqOverrides = {}) => {
  return new Promise((resolve, reject) => {
    const resState = { statusCode: 200, body: null };
    const req = {
      params: {},
      query: {},
      body: {},
      headers: {},
      isClientCompanyUser: true,
      ...reqOverrides
    };
    const res = {
      status(code) {
        resState.statusCode = code;
        return this;
      },
      json(payload) {
        resState.body = payload;
        resolve(resState);
        return this;
      }
    };
    const next = (err) => {
      if (err) reject(err);
      else resolve(resState);
    };
    Promise.resolve(handler(req, res, next)).catch(reject);
  });
};

const runTests = async () => {
  let passed = 0;
  const pass = (label) => {
    passed++;
    console.log(`✅ [PASS ${passed}] ${label}`);
  };

  try {
    await sequelize.authenticate();

    const company = await ClientCompanyMaster.findByPk(COMPANY_ID);
    assert.ok(company, 'Seeded Company #2 must exist');

    const ownerUser = await ClientCompanyUser.findOne({
      where: { companyId: COMPANY_ID, isCompanyOwner: true, status: true },
      order: [['id', 'ASC']]
    });
    assert.ok(ownerUser, 'Seeded Company #2 Owner must exist');

    const mainBranch = await branchContextService.ensureDefaultMainBranch(COMPANY_ID);
    assert.ok(mainBranch && mainBranch.isMainBranch, 'Company #2 Main HQ branch must exist');

    // =========================================================================
    // TEST 1: Branch CRUD, Auto-Provisioning AttendanceSettings & Delete Guard
    // =========================================================================
    const southBranch = await branchMasterService.createBranch(
      COMPANY_ID,
      {
        branchName: `South Test Branch ${TS}`,
        branchCode: `ST-${String(TS).slice(-5)}`,
        city: 'New Delhi',
        state: 'Delhi',
        capacity: 80,
        openTime: '00:00',
        closeTime: '23:59',
        status: 'active'
      },
      ownerUser
    );
    createdIds.branchIds.push(southBranch.id);

    const northBranch = await branchMasterService.createBranch(
      COMPANY_ID,
      {
        branchName: `North Test Branch ${TS}`,
        branchCode: `NT-${String(TS).slice(-5)}`,
        city: 'Noida',
        state: 'UP',
        capacity: 120,
        openTime: '00:00',
        closeTime: '23:59',
        status: 'active'
      },
      ownerUser
    );
    createdIds.branchIds.push(northBranch.id);

    const [southSettings, northSettings] = await Promise.all([
      AttendanceSettings.findOne({ where: { gymId: COMPANY_ID, branchId: southBranch.id } }),
      AttendanceSettings.findOne({ where: { gymId: COMPANY_ID, branchId: northBranch.id } })
    ]);
    assert.ok(southSettings && southSettings.qrSecretKey, 'South branch AttendanceSettings auto-provisioned');
    assert.ok(northSettings && northSettings.qrSecretKey, 'North branch AttendanceSettings auto-provisioned');

    // Disable working hours check for test settings so tests are clock-independent
    await AttendanceSettings.update(
      { restrictCheckinToWorkingHours: false },
      { where: { id: [southSettings.id, northSettings.id] } }
    );

    // Deleting Main HQ branch must throw 400
    await assert.rejects(
      () => branchMasterService.deleteBranch(COMPANY_ID, mainBranch.id),
      (err) => err.statusCode === 400,
      'Deleting Main HQ branch must be rejected with 400'
    );

    // Status toggle check
    await branchMasterService.toggleBranchStatus(COMPANY_ID, northBranch.id, 'inactive');
    const toggledRow = await GymBranchMaster.findByPk(northBranch.id);
    assert.equal(toggledRow.status, 'inactive');
    await branchMasterService.toggleBranchStatus(COMPANY_ID, northBranch.id, 'active');

    // listBranches must execute count & collection subqueries cleanly
    const listedBranches = await branchMasterService.listBranches(COMPANY_ID, {
      user: ownerUser,
      isClientCompanyUser: true
    });
    assert.ok(Array.isArray(listedBranches), 'listBranches returns array');
    const southRow = listedBranches.find((b) => Number(b.id) === Number(southBranch.id));
    const northRow = listedBranches.find((b) => Number(b.id) === Number(northBranch.id));
    assert.ok(southRow && northRow, 'listBranches includes South & North test branches');
    assert.equal(typeof southRow.activeMembersCount, 'number');
    assert.equal(typeof southRow.staffCount, 'number');
    assert.equal(typeof southRow.plansCount, 'number');
    assert.equal(typeof southRow.monthlyCollection, 'number');
    pass('Branch CRUD, listBranches aggregates, auto-provisioned AttendanceSettings, status toggle & HQ delete guard');

    // =========================================================================
    // TEST 2: Per-Branch 4-Tier RBAC Permissions & Strict Context Boundaries
    // =========================================================================
    const activeMenus = await GlobalMenuMaster.findAll({
      where: { isActive: true, isClientMenu: true },
      attributes: ['id'],
      raw: true
    });
    const activeMenuIds = activeMenus.map((m) => Number(m.id));
    const allowedCompanyRight = await CompanyMasterRight.findOne({
      where: {
        company_id: COMPANY_ID,
        page_id: activeMenuIds,
        view_right: true,
        add_right: true
      },
      order: [['page_id', 'ASC']]
    });
    assert.ok(allowedCompanyRight, 'Company #2 must have an active client menu right with view_right & add_right');
    const testPageId = Number(allowedCompanyRight.page_id);

    const [globalGroup, southGroup, northGroup] = await Promise.all([
      ClientCompanyUserGroup.create({ companyId: COMPANY_ID, group_name: `GlobalRole_${TS}`, status: true }),
      ClientCompanyUserGroup.create({ companyId: COMPANY_ID, group_name: `SouthMgr_${TS}`, status: true }),
      ClientCompanyUserGroup.create({ companyId: COMPANY_ID, group_name: `NorthStaff_${TS}`, status: true })
    ]);
    createdIds.groupIds.push(globalGroup.id, southGroup.id, northGroup.id);

    await ClientCompanyUserGroupPermission.bulkCreate([
      {
        companyId: COMPANY_ID,
        groupId: globalGroup.id,
        pageId: testPageId,
        viewRight: true,
        addRight: false,
        editRight: false,
        deleteRight: false,
        excelRight: false
      },
      {
        companyId: COMPANY_ID,
        groupId: southGroup.id,
        pageId: testPageId,
        viewRight: true,
        addRight: true,
        editRight: true,
        deleteRight: false,
        excelRight: true
      },
      {
        companyId: COMPANY_ID,
        groupId: northGroup.id,
        pageId: testPageId,
        viewRight: true,
        addRight: false,
        editRight: false,
        deleteRight: false,
        excelRight: false
      }
    ]);

    const hashedPwd = await bcrypt.hash('TestPass@123', 10);
    const staffUser = await ClientCompanyUser.create({
      companyId: COMPANY_ID,
      groupId: globalGroup.id,
      name: `Branch Staff ${TS}`,
      email: `branchstaff_${TS}@example.com`,
      loginId: `staff_${TS}`,
      password: hashedPwd,
      isCompanyOwner: false,
      status: true
    });
    createdIds.staffIds.push(staffUser.id);

    await branchMasterService.saveUserBranchAssignments(
      COMPANY_ID,
      staffUser.id,
      [
        { branchId: southBranch.id, isDefault: true, branchGroupId: southGroup.id },
        { branchId: northBranch.id, isDefault: false, branchGroupId: northGroup.id }
      ],
      ownerUser
    );

    const southMenusRes = await branchContextService.resolveClientUserMenusForBranch(staffUser, company, southBranch.id);
    const northMenusRes = await branchContextService.resolveClientUserMenusForBranch(staffUser, company, northBranch.id);

    const southPageRight = southMenusRes.effectiveRights.find((r) => Number(r.pageId) === testPageId);
    const northPageRight = northMenusRes.effectiveRights.find((r) => Number(r.pageId) === testPageId);
    assert.ok(southPageRight && northPageRight, 'Test page right must resolve for both branches');
    assert.equal(southPageRight.addRight, true, 'South branch role grants addRight=true');
    assert.equal(northPageRight.addRight, false, 'North branch role grants addRight=false');

    // Tier-1 custom per-branch override on North
    await branchMasterService.saveUserBranchRights(
      COMPANY_ID,
      staffUser.id,
      northBranch.id,
      {
        grantAccess: true,
        isDefault: false,
        branchGroupId: northGroup.id,
        rights: [
          { pageId: testPageId, viewRight: true, addRight: true, editRight: false, deleteRight: true, excelRight: false }
        ]
      },
      ownerUser
    );
    const northOverriddenRes = await branchContextService.resolveClientUserMenusForBranch(staffUser, company, northBranch.id);
    const northOverriddenPage = northOverriddenRes.effectiveRights.find((r) => Number(r.pageId) === testPageId);
    assert.equal(northOverriddenPage.addRight, true, 'Tier-1 branch override elevates addRight on North');

    // Reset branch overrides restores branch group role
    await branchMasterService.resetUserBranchRights(COMPANY_ID, staffUser.id, northBranch.id);
    const northResetRes = await branchContextService.resolveClientUserMenusForBranch(staffUser, company, northBranch.id);
    const northResetPage = northResetRes.effectiveRights.find((r) => Number(r.pageId) === testPageId);
    assert.equal(northResetPage.addRight, false, 'Resetting North overrides restores northGroup addRight=false');

    // Copy South rights -> North
    await branchMasterService.copyUserBranchRights(COMPANY_ID, staffUser.id, northBranch.id, southBranch.id, ownerUser);
    const northCopiedRes = await branchContextService.resolveClientUserMenusForBranch(staffUser, company, northBranch.id);
    const northCopiedPage = northCopiedRes.effectiveRights.find((r) => Number(r.pageId) === testPageId);
    assert.equal(northCopiedPage.addRight, true, 'Copying South rights applies southGroup addRight=true to North');

    // Non-owner staff blocked with 403 on unassigned HQ branch & ALL mode
    await assert.rejects(
      () => branchContextService.resolveClientUserBranchContext(staffUser, mainBranch.id, { allowFallback: false }),
      (err) => err.statusCode === 403,
      'Staff must receive 403 for unassigned branch'
    );
    await assert.rejects(
      () => branchContextService.resolveClientUserBranchContext(staffUser, 'ALL', { allowFallback: false }),
      (err) => err.statusCode === 403,
      'Non-owner staff must receive 403 for ALL consolidated mode'
    );

    // SuperAdmin/legacy User request without query.companyId resolves companyId from x-gym-id header
    const superAdminUser = { id: 1, isSuperAdmin: true, role: 'Admin' };
    const [superBranchesRes, superMatrixRes, superSwitchRes] = await Promise.all([
      invokeExpressHandler(branchController.getUserBranches, {
        isClientCompanyUser: false,
        user: superAdminUser,
        headers: { 'x-gym-id': String(COMPANY_ID) },
        params: { userId: String(staffUser.id) }
      }),
      invokeExpressHandler(branchController.getUserBranchRightsMatrix, {
        isClientCompanyUser: false,
        user: superAdminUser,
        headers: { 'x-gym-id': String(COMPANY_ID) },
        params: { userId: String(staffUser.id), branchId: String(southBranch.id) }
      }),
      invokeExpressHandler(branchController.switchActiveBranch, {
        isClientCompanyUser: false,
        user: superAdminUser,
        headers: { 'x-gym-id': String(COMPANY_ID) },
        body: { branchId: southBranch.id }
      })
    ]);
    assert.equal(superBranchesRes.statusCode, 200);
    assert.ok(Array.isArray(superBranchesRes.body?.branches), 'SuperAdmin getUserBranches returns branches');
    assert.equal(superMatrixRes.statusCode, 200);
    assert.ok(Array.isArray(superMatrixRes.body?.rights), 'SuperAdmin getUserBranchRightsMatrix returns rights');
    assert.equal(superSwitchRes.statusCode, 200);
    assert.equal(Number(superSwitchRes.body?.activeBranchId), Number(southBranch.id));
    pass('4-tier per-branch RBAC cascade, custom override, reset, copy, SuperAdmin header fallback & 403 context guard');

    // =========================================================================
    // TEST 3: Strictly Branch-Only Plans & Member Enrolment Validation
    // =========================================================================
    const southPlan = await Plan.create({
      gymId: COMPANY_ID,
      branchId: southBranch.id,
      name: `South Plan ${TS}`,
      validity: 30,
      price: 1500,
      discountPercent: 0,
      duration: 2,
      planType: 'monthly',
      isActive: true
    });
    const northPlan = await Plan.create({
      gymId: COMPANY_ID,
      branchId: northBranch.id,
      name: `North Plan ${TS}`,
      validity: 60,
      price: 2500,
      discountPercent: 0,
      duration: 2,
      planType: 'monthly',
      isActive: true
    });
    createdIds.planIds.push(southPlan.id, northPlan.id);

    const ownerCtx = {
      mode: 'SINGLE',
      activeBranchId: southBranch.id,
      allowedBranchIds: [mainBranch.id, southBranch.id, northBranch.id],
      canAccessAllBranches: true,
      companyId: COMPANY_ID
    };

    // Enrolling South member with North plan must fail with 400
    await assert.rejects(
      () => invokeExpressHandler(memberController.createMember, {
        user: { ...ownerUser.toJSON(), companyId: COMPANY_ID, isCompanyOwner: true },
        branchContext: ownerCtx,
        body: {
          gymId: COMPANY_ID,
          branchId: southBranch.id,
          name: `Cross Plan Fail ${TS}`,
          email: `crossfail_${TS}@example.com`,
          phone: '9876500001',
          planId: northPlan.id
        }
      }),
      (err) => err.statusCode === 400,
      'Creating South member with North plan must reject with 400'
    );

    // Enrolling South member with South plan must succeed with 201
    const createRes = await invokeExpressHandler(memberController.createMember, {
      user: { ...ownerUser.toJSON(), companyId: COMPANY_ID, isCompanyOwner: true },
      branchContext: ownerCtx,
      body: {
        gymId: COMPANY_ID,
        branchId: southBranch.id,
        name: `South Member ${TS}`,
        email: `southmember_${TS}@example.com`,
        phone: `98765${String(TS).slice(-5)}`,
        planId: southPlan.id
      }
    });
    assert.equal(createRes.statusCode, 201);
    const memberId = createRes.body.member.id;
    const userPlanId = createRes.body.member.activePlan.id;
    createdIds.userIds.push(memberId);
    createdIds.profileUserIds.push(memberId);
    createdIds.gymUserIds.push(memberId);
    createdIds.userPlanIds.push(userPlanId);

    const enrolledGymUser = await GymUser.findOne({ where: { userId: memberId, gymId: COMPANY_ID } });
    assert.equal(Number(enrolledGymUser.branchId), Number(southBranch.id), 'Member GymUser stamped to South branch');
    pass('Strictly branch-only Plans enforced & Member enrolled to South branch');

    // =========================================================================
    // TEST 4: Strict Check-In Branch Isolation (QR & Manual Desk Check-In)
    // =========================================================================
    const northQrToken = generateAttendanceQrToken(COMPANY_ID, 'dynamic', northSettings.qrSecretKey, northBranch.id);
    const southQrToken = generateAttendanceQrToken(COMPANY_ID, 'dynamic', southSettings.qrSecretKey, southBranch.id);

    // QR check-in at North must throw 403 for South member
    await assert.rejects(
      () => processQrCheckIn(memberId, userPlanId, { qrToken: northQrToken }),
      (err) => err.statusCode === 403,
      'South member QR check-in at North branch must be blocked with 403'
    );

    // Manual check-in at North must throw 403 for South member
    await assert.rejects(
      () => addManualAttendanceService({
        gymId: COMPANY_ID,
        branchId: northBranch.id,
        userId: memberId,
        remarks: 'Test blocked manual check-in',
        markedBy: ownerUser.id
      }),
      (err) => err.statusCode === 403,
      'South member manual check-in at North branch must be blocked with 403'
    );

    // QR check-in at South must succeed
    const southAttendance = await processQrCheckIn(memberId, userPlanId, { qrToken: southQrToken });
    createdIds.attendanceIds.push(southAttendance.attendanceId);
    assert.equal(Number(southAttendance.branchId), Number(southBranch.id));
    await processQrCheckOut(memberId, COMPANY_ID);
    pass('Strict branch check-in isolation (North QR/Manual blocked 403, South QR allowed)');

    // =========================================================================
    // TEST 5: Member Branch Transfer & Post-Transfer Isolation Flip
    // =========================================================================
    const transferRes = await invokeExpressHandler(memberController.transferMemberBranch, {
      user: { ...ownerUser.toJSON(), companyId: COMPANY_ID, isCompanyOwner: true },
      branchContext: { ...ownerCtx, mode: 'ALL', activeBranchId: null },
      params: { id: String(memberId) },
      body: {
        gymId: COMPANY_ID,
        toBranchId: northBranch.id,
        targetPlanId: northPlan.id,
        reason: 'Relocated to North Sector'
      }
    });
    assert.equal(transferRes.statusCode, 200);
    if (transferRes.body?.transfer?.id) {
      createdIds.transferIds.push(transferRes.body.transfer.id);
    }

    const updatedGymUser = await GymUser.findOne({ where: { userId: memberId, gymId: COMPANY_ID } });
    const updatedUserPlan = await UserPlan.findByPk(userPlanId);
    assert.equal(Number(updatedGymUser.branchId), Number(northBranch.id), 'GymUser branchId updated to North');
    assert.equal(Number(updatedUserPlan.branchId), Number(northBranch.id), 'UserPlan branchId updated to North');

    // Now South check-in must FAIL (403) and North check-in must SUCCEED
    await assert.rejects(
      () => processQrCheckIn(memberId, userPlanId, { qrToken: southQrToken }),
      (err) => err.statusCode === 403,
      'Transferred North member must now be blocked (403) at South branch'
    );
    await assert.rejects(
      () => addManualAttendanceService({
        gymId: COMPANY_ID,
        branchId: southBranch.id,
        userId: memberId,
        remarks: 'Post-transfer blocked South desk check-in',
        markedBy: ownerUser.id
      }),
      (err) => err.statusCode === 403
    );

    const northAttendance = await addManualAttendanceService({
      gymId: COMPANY_ID,
      branchId: northBranch.id,
      userId: memberId,
      attendanceDate: '2026-11-18',
      attendanceTime: '08:30 AM',
      remarks: 'Post-transfer North manual check-in',
      markedBy: ownerUser.id
    });
    createdIds.attendanceIds.push(northAttendance.record.id);
    assert.equal(Number(northAttendance.record.branchId), Number(northBranch.id));
    pass('Member branch transfer updates Home Branch, audit log & flips check-in boundary');

    // =========================================================================
    // TEST 6: Dashboard Branch Scoping, Shared Tax Master & Branch Breakdown
    // =========================================================================
    const [southStats, northStats, companyTaxes, financeDashboardRes] = await Promise.all([
      dashboardService.getGymDashboardStats(COMPANY_ID, southBranch.id),
      dashboardService.getGymDashboardStats(COMPANY_ID, northBranch.id),
      FinancialTaxMaster.findAll({ where: { gymId: COMPANY_ID } }),
      invokeExpressHandler(getCompleteFinancialDashboard, {
        user: { ...ownerUser.toJSON(), companyId: COMPANY_ID, isCompanyOwner: true },
        branchContext: { mode: 'ALL', activeBranchId: null, canAccessAllBranches: true, companyId: COMPANY_ID },
        query: { gymId: String(COMPANY_ID), timeframe: 'this_month' }
      })
    ]);

    assert.equal(southStats.totalActiveMembers, 0, 'South branch should have 0 active members after transfer');
    assert.equal(northStats.totalActiveMembers, 1, 'North branch should have 1 active member after transfer');
    assert.ok(Array.isArray(companyTaxes), 'Tax Master remains shared across company');

    const breakdown = financeDashboardRes.body?.data?.branchBreakdown || [];
    assert.ok(breakdown.some((b) => Number(b.branchId) === Number(southBranch.id)), 'branchBreakdown includes South');
    assert.ok(breakdown.some((b) => Number(b.branchId) === Number(northBranch.id)), 'branchBreakdown includes North');
    pass('Dashboard branch filtering, shared Tax Master & Owner ALL branchBreakdown');

    console.log(`\n🎉 ALL ${passed} MULTI-BRANCH INTEGRATION TEST SUITES PASSED WITH 0 FAILURES!\n`);
  } finally {
    // Cleanup in strict FK-safe order
    try {
      const auditEntityIds = createdIds.userIds.concat(createdIds.branchIds).concat(createdIds.userPlanIds);
      if (auditEntityIds.length > 0) {
        await sequelize.query(`DELETE FROM audit_logs WHERE entity_id IN (:entityIds)`, {
          replacements: { entityIds: auditEntityIds }
        }).catch(() => {});
      }

      if (createdIds.attendanceIds.length > 0) {
        await MemberAttendance.destroy({ where: { id: createdIds.attendanceIds.filter(Boolean) } }).catch(() => {});
      }
      if (createdIds.branchIds.length > 0) {
        await MemberAttendance.destroy({ where: { branchId: createdIds.branchIds } }).catch(() => {});
      }
      if (createdIds.userIds.length > 0) {
        await MemberAttendance.destroy({ where: { userId: createdIds.userIds } }).catch(() => {});
      }
      if (createdIds.transferIds.length > 0) {
        await MemberBranchTransfer.destroy({ where: { id: createdIds.transferIds } }).catch(() => {});
      }
      if (createdIds.branchIds.length > 0) {
        await MemberBranchTransfer.destroy({ where: { toBranchId: createdIds.branchIds } }).catch(() => {});
        await MemberBranchTransfer.destroy({ where: { fromBranchId: createdIds.branchIds } }).catch(() => {});
      }
      if (createdIds.userPlanIds.length > 0) {
        await UserPlan.destroy({ where: { id: createdIds.userPlanIds } }).catch(() => {});
      }
      if (createdIds.gymUserIds.length > 0) {
        await GymUser.destroy({ where: { userId: createdIds.gymUserIds, gymId: COMPANY_ID } }).catch(() => {});
      }
      if (createdIds.profileUserIds.length > 0) {
        await UserFitnessProfile.destroy({ where: { userId: createdIds.profileUserIds } }).catch(() => {});
      }
      if (createdIds.userIds.length > 0) {
        await User.destroy({ where: { id: createdIds.userIds } }).catch(() => {});
      }
      if (createdIds.planIds.length > 0) {
        await Plan.destroy({ where: { id: createdIds.planIds } }).catch(() => {});
      }
      if (createdIds.branchIds.length > 0) {
        await AttendanceSettings.destroy({ where: { branchId: createdIds.branchIds } }).catch(() => {});
        await ClientCompanyUserBranchPermission.destroy({ where: { branchId: createdIds.branchIds } }).catch(() => {});
        await ClientCompanyUserBranchAccess.destroy({ where: { branchId: createdIds.branchIds } }).catch(() => {});
      }
      if (createdIds.staffIds.length > 0) {
        await ClientCompanyUser.destroy({ where: { id: createdIds.staffIds } }).catch(() => {});
      }
      if (createdIds.groupIds.length > 0) {
        await ClientCompanyUserGroupPermission.destroy({ where: { groupId: createdIds.groupIds } }).catch(() => {});
        await ClientCompanyUserGroup.destroy({ where: { id: createdIds.groupIds } }).catch(() => {});
      }
      if (createdIds.branchIds.length > 0) {
        await GymBranchMaster.destroy({ where: { id: createdIds.branchIds } }).catch(() => {});
      }
      await branchContextService.invalidateBranchPermissionCache(COMPANY_ID).catch(() => {});
    } catch (cleanupErr) {
      console.error('Cleanup warning:', cleanupErr?.message);
    }
  }
};

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Test suite failed:', err);
    process.exit(1);
  });

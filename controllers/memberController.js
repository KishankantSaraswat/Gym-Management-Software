import { catchAsyncErrors } from '../middlewares/catchAsyncErrors.js';
import ErrorHandler from '../middlewares/errorMiddlewares.js';
import {
  User,
  UserPlan,
  Plan,
  GymUser,
  GymBranchMaster,
  MemberBranchTransfer,
  UserGymMapping,
  UserFitnessProfile,
  Gym,
  GymMaster,
  ClientCompanyMaster
} from '../models/index.js';
import {
  MemberMembership,
  MembershipPlanChange
} from '../models/financial_associations.js';
import { sequelize } from '../database/db.js';
import { Op } from 'sequelize';
import bcrypt from 'bcrypt';
import authorizationService from '../services/authorizationService.js';
import branchContextService from '../services/branchContextService.js';
import memberPlanLifecycleService from '../services/memberPlanLifecycleService.js';
import {
  calculatePlanValidityDays,
  calculatePlanNetPrice
} from '../utils/planValidityHelper.js';

/**
 * Helper to resolve gym and verify access
 */
const resolveGymAndAuthorize = async (req, gymId) => {
  if (!gymId) {
    throw new ErrorHandler("Gym ID is required", 400);
  }

  // Check tenant ownership/authorization
  await authorizationService.assertTenantOwnership(req, gymId);

  // Verify Gym or ClientCompanyMaster exists
  let gym = await Gym.findByPk(gymId);
  if (!gym) {
    const company = await ClientCompanyMaster.findByPk(gymId);
    if (!company) {
      throw new ErrorHandler("Gym / Company not found", 404);
    }
  }

  return gymId;
};

/**
 * 1. CREATE MEMBER
 * POST /api/v1/members
 * Payload:
 * {
 *   gymId: number,
 *   name: string,
 *   email: string,
 *   phone?: string,
 *   password?: string,
 *   gender?: string,
 *   age?: number,
 *   height?: number,
 *   weight?: number,
 *   planId?: number,
 *   startDate?: string,
 *   profilePicture?: any
 * }
 */
export const createMember = catchAsyncErrors(async (req, res, next) => {
  const {
    gymId: rawGymId,
    branchId: rawBranchId,
    name,
    email,
    phone,
    password,
    gender,
    age,
    height,
    weight,
    planId,
    startDate,
    profilePicture
  } = req.body;

  const gymId = rawGymId || req.user?.companyId || req.authContext?.company_id || req.headers['x-gym-id'];
  await resolveGymAndAuthorize(req, gymId);
  const branchId = await branchContextService.resolveWriteBranchId(req, rawBranchId);

  if (!name || !name.trim()) {
    return next(new ErrorHandler("Member name is required", 400));
  }
  if (!email || !email.trim()) {
    return next(new ErrorHandler("Member email is required", 400));
  }

  const branchRecord = branchId ? await GymBranchMaster.findByPk(branchId) : null;
  const normalizedEmail = email.trim().toLowerCase();

  // Execute in database transaction to maintain consistency across tables
  const result = await sequelize.transaction(async (t) => {
    // 1. Check or Create User
    let user = await User.findOne({
      where: { email: normalizedEmail, isDeleted: false },
      transaction: t
    });

    let defaultPasswordHash = null;
    if (password) {
      defaultPasswordHash = await bcrypt.hash(password, 10);
    } else {
      defaultPasswordHash = await bcrypt.hash("Gymshood@" + Math.floor(1000 + Math.random() * 9000), 10);
    }

    if (!user) {
      user = await User.create({
        name: name.trim(),
        email: normalizedEmail,
        phone: phone || null,
        password: defaultPasswordHash,
        isPwdAuth: true,
        accountVerified: true,
        role: 'User',
        profile_picture: profilePicture || null
      }, { transaction: t });
    } else {
      if (phone) user.phone = phone;
      if (profilePicture) user.profile_picture = profilePicture;
      await user.save({ transaction: t });
    }

    // 2. Add / Update Gym Membership in gym_user (home branch) and user_branch_mapping
    let gymMembership = null;
    gymMembership = await GymUser.findOne({
      where: { userId: user.id, gymId: Number(gymId) },
      transaction: t
    });

    if (!gymMembership) {
      gymMembership = await GymUser.create({
        userId: user.id,
        gymId: Number(gymId),
        branchId: branchId || null,
        userType: 'MEMBER',
        status: 'active',
        joinedAt: startDate ? new Date(startDate) : new Date()
      }, { transaction: t });
    } else {
      if (branchId && gymMembership.branchId && Number(gymMembership.branchId) !== Number(branchId) && gymMembership.status === 'active') {
        throw new ErrorHandler("Member is already active in another branch. Use 'Transfer Branch' to move branches.", 409);
      }
      if (!gymMembership.branchId && branchId) {
        gymMembership.branchId = branchId;
      }
      gymMembership.status = 'active';
      await gymMembership.save({ transaction: t });
    }

    // Maintain UserGymMapping for legacy compatibility
    const [branchMapping] = await UserGymMapping.findOrCreate({
      where: { userId: user.id, gymId: Number(gymId) },
      defaults: { status: 'active', isPrimary: true },
      transaction: t
    });
    if (branchMapping && branchMapping.status !== 'active') {
      branchMapping.status = 'active';
      await branchMapping.save({ transaction: t });
    }

    // 3. User Fitness Profile (Optional)
    let fitnessProfile = null;
    if (gender || age || height || weight) {
      fitnessProfile = await UserFitnessProfile.findOne({
        where: { userId: user.id },
        transaction: t
      });

      if (!fitnessProfile) {
        fitnessProfile = await UserFitnessProfile.create({
          userId: user.id,
          gender: gender || null,
          age: age ? Number(age) : null,
          height: height ? Number(height) : null,
          weight: weight ? Number(weight) : null
        }, { transaction: t });
      } else {
        if (gender) fitnessProfile.gender = gender;
        if (age) fitnessProfile.age = Number(age);
        if (height) fitnessProfile.height = Number(height);
        if (weight) fitnessProfile.weight = Number(weight);
        await fitnessProfile.save({ transaction: t });
      }
    }

    // 4. Assign Plan (Optional - Strictly branch-only)
    let userPlan = null;
    if (planId) {
      const plan = await Plan.findByPk(planId, { transaction: t });
      if (!plan) {
        throw new ErrorHandler("Selected membership plan not found", 404);
      }
      if (plan.branchId && branchId && Number(plan.branchId) !== Number(branchId)) {
        throw new ErrorHandler("Selected plan belongs to a different branch. Choose a plan belonging to the member's branch.", 400);
      }

      const purchaseDate = startDate ? new Date(startDate) : new Date();
      const planDurationDays = calculatePlanValidityDays(plan);
      const netPrice = calculatePlanNetPrice(plan);
      const maxExpiryDate = new Date(purchaseDate.getTime() + planDurationDays * 86400000);

      // Ensure any stale active plan for this user/gym is expired first
      await UserPlan.update(
        { isExpired: true },
        { where: { userId: user.id, gymId: Number(gymId), isExpired: false }, transaction: t }
      );

      userPlan = await UserPlan.create({
        userId: user.id,
        gymId: Number(gymId),
        branchId: branchId || plan.branchId || null,
        planId: plan.id,
        perDayCost: netPrice ? Number((netPrice / planDurationDays).toFixed(2)) : 0,
        planDuration: planDurationDays,
        amountDeducted: netPrice,
        purchaseDate,
        totalDays: planDurationDays,
        usedDays: 0,
        maxExpiryDate,
        isExpired: false,
        metadata: {
          assignedBy: req.user?.id,
          planName: plan.name,
          planType: plan.planType,
          branchId: branchId || null
        }
      }, { transaction: t });

      const gymMaster = await GymMaster.findByPk(Number(gymId), { transaction: t });
      if (gymMaster) {
        await MemberMembership.create({
          gymId: Number(gymId),
          branchId: branchId || plan.branchId || null,
          memberId: user.id,
          planId: plan.id,
          purchaseDate,
          startDate: purchaseDate,
          endDate: maxExpiryDate,
          amount: netPrice.toFixed(2),
          amountPaid: netPrice.toFixed(2),
          status: 'ACTIVE',
          autoRenew: false,
          legacyUserPlanId: userPlan.id
        }, { transaction: t });
      }
    }

    return { user, gymMembership, fitnessProfile, userPlan };
  });

  const memberData = {
    id: result.user.id,
    name: result.user.name,
    email: result.user.email,
    phone: result.user.phone,
    profilePicture: result.user.profile_picture,
    branchId: result.gymMembership?.branchId || branchId || null,
    branchName: branchRecord?.branchName || null,
    branchCode: branchRecord?.branchCode || null,
    membershipStatus: result.gymMembership?.status || 'active',
    joinedAt: result.gymMembership?.joinedAt || new Date(),
    fitnessProfile: result.fitnessProfile,
    activePlan: result.userPlan
  };

  res.status(201).json({
    success: true,
    message: "Member added successfully",
    member: memberData
  });
});

/**
 * 2. GET ALL MEMBERS (List with search, status filter, branch scoping, pagination)
 * GET /api/v1/members?gymId=1&status=active&search=john&page=1&limit=20
 */
export const getMembers = catchAsyncErrors(async (req, res, next) => {
  const gymId = req.query.gymId || req.user?.companyId || req.authContext?.company_id || req.headers['x-gym-id'];
  await resolveGymAndAuthorize(req, gymId);

  const { status, search, page = 1, limit = 50, branchId: explicitBranchId } = req.query;
  const pageNum = Math.max(1, parseInt(page, 10));
  const limitNum = Math.max(1, Math.min(100, parseInt(limit, 10)));
  const offset = (pageNum - 1) * limitNum;

  const branchWhere = await branchContextService.buildBranchWhere(req, {
    column: 'branchId',
    explicitBranchId
  });

  // Find users in gym_user scoped by active branch (or all company branches in ALL mode)
  const gymUserWhere = { gymId: Number(gymId), ...branchWhere };
  if (status && status !== 'all') {
    gymUserWhere.status = status;
  }

  // Filter by user search (name, email, phone)
  const userWhere = { isDeleted: false };
  if (search && search.trim()) {
    const s = `%${search.trim()}%`;
    userWhere[Op.or] = [
      { name: { [Op.iLike]: s } },
      { email: { [Op.iLike]: s } },
      { phone: { [Op.iLike]: s } }
    ];
  }

  const { count, rows } = await GymUser.findAndCountAll({
    where: gymUserWhere,
    include: [
      {
        model: User,
        as: 'user',
        where: userWhere,
        attributes: ['id', 'name', 'email', 'phone', 'profile_picture', 'role']
      },
      {
        model: GymBranchMaster,
        as: 'branch',
        attributes: ['id', 'branchCode', 'branchName', 'city', 'isMainBranch'],
        required: false
      }
    ],
    order: [['joined_at', 'DESC'], ['id', 'DESC']],
    limit: limitNum,
    offset
  });

  const memberUserIds = rows.map(r => r.userId);

  // Fetch fitness profiles, active/latest plans, and scheduled plan changes in parallel
  const [fitnessProfiles, activePlans, scheduledChanges] = await Promise.all([
    memberUserIds.length > 0
      ? UserFitnessProfile.findAll({ where: { userId: { [Op.in]: memberUserIds } } })
      : [],
    memberUserIds.length > 0
      ? UserPlan.findAll({
          where: {
            userId: { [Op.in]: memberUserIds },
            gymId: Number(gymId)
          },
          include: [{ model: Plan, as: 'plan', attributes: ['id', 'name', 'planType', 'validity', 'duration', 'price', 'discountPercent'] }],
          order: [['isExpired', 'ASC'], ['maxExpiryDate', 'DESC'], ['id', 'DESC']]
        })
      : [],
    memberUserIds.length > 0
      ? MembershipPlanChange.findAll({
          where: {
            memberId: { [Op.in]: memberUserIds },
            gymId: Number(gymId),
            status: 'SCHEDULED'
          },
          include: [{ model: Plan, as: 'toPlan', attributes: ['id', 'name', 'price', 'validity'] }],
          order: [['id', 'DESC']]
        })
      : []
  ]);

  const fitnessMap = new Map();
  fitnessProfiles.forEach(fp => fitnessMap.set(fp.userId, fp));

  const planMap = new Map();
  activePlans.forEach(p => {
    if (!planMap.has(p.userId)) {
      planMap.set(p.userId, p);
    }
  });

  const scheduledMap = new Map();
  scheduledChanges.forEach(sc => {
    if (!scheduledMap.has(sc.memberId)) {
      scheduledMap.set(sc.memberId, sc);
    }
  });

  const members = rows.map(item => {
    const u = item.user;
    const plan = planMap.get(item.userId);
    const fitness = fitnessMap.get(item.userId);
    const scheduled = scheduledMap.get(item.userId) || null;

    let remainingDays = 0;
    if (plan && plan.maxExpiryDate && !plan.isExpired) {
      remainingDays = Math.max(0, Math.ceil((new Date(plan.maxExpiryDate) - new Date()) / (1000 * 60 * 60 * 24)));
    }

    return {
      id: u.id,
      gymUserId: item.id,
      name: u.name,
      email: u.email,
      phone: u.phone,
      profilePicture: u.profile_picture?.url || u.profile_picture || null,
      profile_picture: u.profile_picture || null,
      branchId: item.branchId || null,
      branchName: item.branch?.branchName || null,
      branchCode: item.branch?.branchCode || null,
      status: item.status,
      joinedAt: item.joinedAt,
      fitnessProfile: fitness || null,
      plan: plan ? {
        id: plan.id,
        planId: plan.planId,
        planName: plan.plan?.name || 'Custom Plan',
        planType: plan.plan?.planType,
        purchaseDate: plan.purchaseDate,
        expiryDate: plan.maxExpiryDate,
        totalDays: plan.totalDays,
        usedDays: plan.usedDays,
        remainingDays,
        amountDeducted: plan.amountDeducted,
        isExpired: plan.isExpired || remainingDays === 0
      } : null,
      scheduledPlanChange: scheduled ? {
        id: scheduled.id,
        changeType: scheduled.changeType,
        toPlanId: scheduled.toPlanId,
        toPlanName: scheduled.toPlan?.name || 'Target Plan',
        effectiveDate: scheduled.effectiveDate,
        newExpiryDate: scheduled.newExpiryDate
      } : null
    };
  });

  res.status(200).json({
    success: true,
    count,
    page: pageNum,
    totalPages: Math.ceil(count / limitNum),
    members
  });
});

/**
 * 3. GET SINGLE MEMBER BY ID
 * GET /api/v1/members/:id?gymId=1
 */
export const getMemberById = catchAsyncErrors(async (req, res, next) => {
  const { id } = req.params;
  const gymId = req.query.gymId || req.user?.companyId || req.authContext?.company_id || req.headers['x-gym-id'];
  await resolveGymAndAuthorize(req, gymId);

  const user = await User.findOne({
    where: { id, isDeleted: false },
    attributes: ['id', 'name', 'email', 'phone', 'address', 'pincode', 'profile_picture', 'createdAt']
  });

  if (!user) {
    return next(new ErrorHandler("Member not found", 404));
  }

  await memberPlanLifecycleService.activateDueScheduledPlans({ gymId: Number(gymId), memberId: Number(id) }).catch(() => {});

  const [gymMembership, fitnessProfile, plans, scheduledPlanChange, planChangeHistory, branchTransferHistory] = await Promise.all([
    GymUser.findOne({
      where: { userId: id, gymId: Number(gymId) },
      include: [{ model: GymBranchMaster, as: 'branch', attributes: ['id', 'branchCode', 'branchName', 'city', 'isMainBranch'], required: false }]
    }),
    UserFitnessProfile.findOne({ where: { userId: id } }),
    UserPlan.findAll({
      where: { userId: id, gymId: Number(gymId) },
      include: [{ model: Plan, as: 'plan', attributes: ['id', 'name', 'planType', 'validity', 'duration', 'price', 'discountPercent'] }],
      order: [['isExpired', 'ASC'], ['maxExpiryDate', 'DESC'], ['purchaseDate', 'DESC']]
    }),
    MembershipPlanChange.findOne({
      where: { memberId: Number(id), gymId: Number(gymId), status: 'SCHEDULED' },
      include: [{ model: Plan, as: 'toPlan', attributes: ['id', 'name', 'price', 'validity'] }],
      order: [['id', 'DESC']]
    }),
    MembershipPlanChange.findAll({
      where: { memberId: Number(id), gymId: Number(gymId) },
      include: [
        { model: Plan, as: 'fromPlan', attributes: ['id', 'name', 'price'] },
        { model: Plan, as: 'toPlan', attributes: ['id', 'name', 'price'] }
      ],
      order: [['createdAt', 'DESC'], ['id', 'DESC']],
      limit: 20
    }),
    MemberBranchTransfer.findAll({
      where: { companyId: Number(gymId), memberId: Number(id) },
      include: [
        { model: GymBranchMaster, as: 'fromBranch', attributes: ['id', 'branchCode', 'branchName'], required: false },
        { model: GymBranchMaster, as: 'toBranch', attributes: ['id', 'branchCode', 'branchName'], required: false }
      ],
      order: [['transferredAt', 'DESC'], ['id', 'DESC']],
      limit: 10
    })
  ]);

  if (gymMembership?.branchId) {
    await authorizationService.assertBranchAccess(req, gymId, gymMembership.branchId);
  }

  res.status(200).json({
    success: true,
    member: {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      address: user.address,
      pincode: user.pincode,
      profilePicture: user.profile_picture,
      branchId: gymMembership?.branchId || null,
      branchName: gymMembership?.branch?.branchName || null,
      branchCode: gymMembership?.branch?.branchCode || null,
      membership: gymMembership || null,
      fitnessProfile: fitnessProfile || null,
      plans: plans || [],
      scheduledPlanChange: scheduledPlanChange || null,
      planChangeHistory: planChangeHistory || [],
      branchTransferHistory: branchTransferHistory || []
    }
  });
});

/**
 * 4. UPDATE MEMBER
 * PUT /api/v1/members/:id
 * Payload:
 * {
 *   gymId: number,
 *   name?: string,
 *   email?: string,
 *   phone?: string,
 *   gender?: string,
 *   age?: number,
 *   height?: number,
 *   weight?: number,
 *   status?: string, // 'active' | 'inactive' | 'suspended'
 *   profilePicture?: any,
 *   planId?: number,
 *   expiryDate?: string
 * }
 */
export const updateMember = catchAsyncErrors(async (req, res, next) => {
  const { id } = req.params;
  const {
    gymId: rawGymId,
    name,
    email,
    password,
    phone,
    gender,
    age,
    height,
    weight,
    status,
    profilePicture,
    planId,
    expiryDate
  } = req.body;

  const gymId = rawGymId || req.user?.companyId || req.authContext?.company_id || req.headers['x-gym-id'];
  await resolveGymAndAuthorize(req, gymId);

  const user = await User.findOne({ where: { id, isDeleted: false } });
  if (!user) {
    return next(new ErrorHandler("Member not found", 404));
  }

  const existingGymMember = await GymUser.findOne({ where: { userId: id, gymId: Number(gymId) } });
  if (existingGymMember?.branchId) {
    await authorizationService.assertBranchAccess(req, gymId, existingGymMember.branchId);
  }

  await sequelize.transaction(async (t) => {
    // 1. Update User info
    if (name) user.name = name.trim();
    if (phone !== undefined) user.phone = phone;
    if (profilePicture !== undefined) user.profile_picture = profilePicture;
    if (password && password.trim()) {
      user.password = await bcrypt.hash(password.trim(), 10);
      user.isPwdAuth = true;
    }
    if (email && email.trim().toLowerCase() !== user.email) {
      const existing = await User.findOne({
        where: { email: email.trim().toLowerCase(), id: { [Op.ne]: id }, isDeleted: false },
        transaction: t
      });
      if (existing) {
        throw new ErrorHandler("Email is already taken by another user", 409);
      }
      user.email = email.trim().toLowerCase();
    }
    await user.save({ transaction: t });

    // 2. Update Gym Membership status
    let gymMembership = await GymUser.findOne({
      where: { userId: id, gymId: Number(gymId) },
      transaction: t
    });

    if (gymMembership) {
      if (status) gymMembership.status = status;
      await gymMembership.save({ transaction: t });
    } else if (status) {
      gymMembership = await GymUser.create({
        userId: id,
        gymId: Number(gymId),
        status,
        userType: 'MEMBER'
      }, { transaction: t });
    }

    // 3. Update Fitness Profile
    if (gender !== undefined || age !== undefined || height !== undefined || weight !== undefined) {
      let fitnessProfile = await UserFitnessProfile.findOne({
        where: { userId: id },
        transaction: t
      });

      if (!fitnessProfile) {
        await UserFitnessProfile.create({
          userId: id,
          gender: gender || null,
          age: age ? Number(age) : null,
          height: height ? Number(height) : null,
          weight: weight ? Number(weight) : null
        }, { transaction: t });
      } else {
        if (gender !== undefined) fitnessProfile.gender = gender;
        if (age !== undefined) fitnessProfile.age = Number(age);
        if (height !== undefined) fitnessProfile.height = Number(height);
        if (weight !== undefined) fitnessProfile.weight = Number(weight);
        await fitnessProfile.save({ transaction: t });
      }
    }

    // 4. Plan lifecycle mutations are intentionally decoupled from PUT /api/v1/members/:id.
    //    Use /api/v1/members/:id/plan/renew and /api/v1/members/:id/plan/change instead.
  });

  res.status(200).json({
    success: true,
    message: "Member updated successfully"
  });
});

/**
 * 5. DELETE MEMBER (Soft delete / Deactivate from Gym)
 * DELETE /api/v1/members/:id?gymId=1
 */
export const deleteMember = catchAsyncErrors(async (req, res, next) => {
  const { id } = req.params;
  const gymId = req.query.gymId || req.body?.gymId || req.user?.companyId || req.authContext?.company_id || req.headers['x-gym-id'];
  await resolveGymAndAuthorize(req, gymId);

  const user = await User.findByPk(id);
  if (!user) {
    return next(new ErrorHandler("Member not found", 404));
  }

  const existingGymMember = await GymUser.findOne({ where: { userId: id, gymId: Number(gymId) } });
  if (existingGymMember?.branchId) {
    await authorizationService.assertBranchAccess(req, gymId, existingGymMember.branchId);
  }

  await sequelize.transaction(async (t) => {
    // 1. Mark gym_user membership as inactive or deleted
    const gymMembership = await GymUser.findOne({
      where: { userId: id, gymId: Number(gymId) },
      transaction: t
    });

    if (gymMembership) {
      gymMembership.status = 'inactive';
      await gymMembership.save({ transaction: t });
    }

    // 2. Mark active user plans in this gym as expired
    await UserPlan.update(
      { isExpired: true },
      {
        where: { userId: id, gymId: Number(gymId), isExpired: false },
        transaction: t
      }
    );
  });

  res.status(200).json({
    success: true,
    message: "Member successfully deactivated/removed from gym"
  });
});

/**
 * 5B. TRANSFER MEMBER TO ANOTHER BRANCH
 * POST /api/v1/members/:id/transfer-branch
 * Body: { gymId?, toBranchId, targetPlanId?, reason? }
 */
export const transferMemberBranch = catchAsyncErrors(async (req, res, next) => {
  const { id } = req.params;
  const gymId = req.body?.gymId || req.query?.gymId || req.user?.companyId || req.authContext?.company_id || req.headers['x-gym-id'];
  await resolveGymAndAuthorize(req, gymId);

  const { toBranchId, targetPlanId = null, reason = '' } = req.body || {};
  if (!toBranchId || isNaN(Number(toBranchId))) {
    return next(new ErrorHandler("Target branch ID (toBranchId) is required.", 400));
  }

  const destBranchId = Number(toBranchId);
  const member = await User.findOne({ where: { id: Number(id), isDeleted: false } });
  if (!member) {
    return next(new ErrorHandler("Member not found.", 404));
  }

  const targetBranch = await GymBranchMaster.findOne({
    where: { id: destBranchId, companyId: Number(gymId) }
  });
  if (!targetBranch) {
    return next(new ErrorHandler("Target branch not found for your company.", 404));
  }
  if (targetBranch.status !== 'active') {
    return next(new ErrorHandler("Cannot transfer a member to an inactive branch.", 400));
  }

  const gymMembership = await GymUser.findOne({
    where: { userId: member.id, gymId: Number(gymId) }
  });
  if (!gymMembership) {
    return next(new ErrorHandler("Member enrollment record not found for this company.", 404));
  }

  const fromBranchId = gymMembership.branchId ? Number(gymMembership.branchId) : null;
  if (fromBranchId && fromBranchId === destBranchId) {
    return next(new ErrorHandler("Member is already enrolled in the selected branch.", 400));
  }

  // Caller must have access to source (if present) and destination branches
  if (fromBranchId) {
    await authorizationService.assertBranchAccess(req, gymId, fromBranchId);
  }
  await authorizationService.assertBranchAccess(req, gymId, destBranchId);

  if (targetPlanId) {
    const destPlan = await Plan.findByPk(Number(targetPlanId));
    if (!destPlan || Number(destPlan.gymId) !== Number(gymId) || !destPlan.isActive) {
      return next(new ErrorHandler("Selected target branch plan is invalid or inactive.", 400));
    }
    if (destPlan.branchId && Number(destPlan.branchId) !== destBranchId) {
      return next(new ErrorHandler("Selected plan does not belong to the target branch.", 400));
    }
  }

  const txResult = await sequelize.transaction(async (t) => {
    const activeUserPlan = await UserPlan.findOne({
      where: { userId: member.id, gymId: Number(gymId), isExpired: false },
      order: [['maxExpiryDate', 'DESC'], ['id', 'DESC']],
      transaction: t,
      lock: t.LOCK.UPDATE
    });

    const fromPlanId = activeUserPlan?.planId || null;

    gymMembership.branchId = destBranchId;
    await gymMembership.save({ transaction: t });

    if (activeUserPlan) {
      activeUserPlan.branchId = destBranchId;
      if (targetPlanId) {
        activeUserPlan.planId = Number(targetPlanId);
      }
      activeUserPlan.metadata = {
        ...(activeUserPlan.metadata || {}),
        transferredAt: new Date().toISOString(),
        transferredFromBranchId: fromBranchId,
        transferredToBranchId: destBranchId,
        transferReason: reason || null
      };
      await activeUserPlan.save({ transaction: t });
    }

    await MemberMembership.update(
      {
        branchId: destBranchId,
        ...(targetPlanId ? { planId: Number(targetPlanId) } : {})
      },
      {
        where: { gymId: Number(gymId), memberId: member.id, status: { [Op.in]: ['ACTIVE', 'SCHEDULED'] } },
        transaction: t
      }
    );

    await MembershipPlanChange.update(
      { branchId: destBranchId },
      {
        where: { gymId: Number(gymId), memberId: member.id, status: 'SCHEDULED' },
        transaction: t
      }
    );

    const transferRecord = await MemberBranchTransfer.create({
      companyId: Number(gymId),
      memberId: member.id,
      fromBranchId,
      toBranchId: destBranchId,
      fromPlanId,
      toPlanId: targetPlanId ? Number(targetPlanId) : fromPlanId,
      reason: reason ? String(reason).trim() : null,
      transferredBy: req.user?.id || null,
      transferredByName: req.user?.name || req.user?.email || 'Staff',
      transferredAt: new Date()
    }, { transaction: t });

    return transferRecord;
  });

  res.status(200).json({
    success: true,
    message: `Member '${member.name}' transferred to '${targetBranch.branchName}' successfully.`,
    transfer: txResult,
    member: {
      id: member.id,
      name: member.name,
      branchId: targetBranch.id,
      branchName: targetBranch.branchName,
      branchCode: targetBranch.branchCode
    }
  });
});

/**
 * 6. GET MEMBER DASHBOARD DATA
 * POST /api/v1/members/dashboard
 * Payload (optional if authenticated): { userId: 5 }
 */
export const getMemberDashboardData = catchAsyncErrors(async (req, res, next) => {
  const targetUserId = req.body.userId || req.user?.id;

  if (!targetUserId) {
    return next(new ErrorHandler("User ID is required", 400));
  }

  await memberPlanLifecycleService.activateDueScheduledPlans({ memberId: Number(targetUserId) }).catch(() => {});

  const [result] = await sequelize.query(
    `SELECT get_member_dashboard_data(:userId) AS data;`,
    {
      replacements: { userId: targetUserId },
      type: sequelize.QueryTypes.SELECT
    }
  );

  if (!result || !result.data) {
    return next(new ErrorHandler("Unable to fetch member dashboard data", 404));
  }

  res.status(200).json(result.data);
});


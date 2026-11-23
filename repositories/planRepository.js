import { Plan, Gym, GymBranchMaster } from "../models/index.js";

export const findVerifiedGymByOwner = async (gymId, ownerId, isClientCompanyUser = false) => {
  const gym = await Gym.findOne({
    where: {
      id: gymId,
      ownerId,
      isVerified: true
    }
  });

  if (gym) return gym;

  // Fallback: check ClientCompanyMaster (Company is our Gym)
  const { ClientCompanyMaster, ClientCompanyUser } = await import("../models/index.js");
  const company = await ClientCompanyMaster.findByPk(gymId);
  if (company && (company.status === 1 || company.status === true)) {
    const clientUser = await ClientCompanyUser.findOne({
      where: { id: ownerId, companyId: company.id, status: true }
    });
    if (clientUser) {
      return {
        id: company.id,
        name: company.name,
        ownerId: clientUser.id,
        isVerified: true,
        status: 'open',
        company,
        isClientCompany: true
      };
    }
  }

  return null;
};

export const findGymByOwner = async (gymId, ownerId) => {
  const gym = await Gym.findOne({
    where: {
      id: gymId,
      ownerId
    }
  });
  if (gym) return gym;

  const { ClientCompanyMaster, ClientCompanyUser } = await import("../models/index.js");
  const company = await ClientCompanyMaster.findByPk(gymId);
  if (company) {
    const clientUser = await ClientCompanyUser.findOne({
      where: { id: ownerId, companyId: company.id, status: true }
    });
    if (clientUser) {
      return {
        id: company.id,
        name: company.name,
        ownerId: clientUser.id,
        company
      };
    }
  }
  return null;
};

export const findGymById = async (gymId, transaction = null) => {
  const gym = await Gym.findByPk(gymId, { transaction });
  if (gym) return gym;

  // Fallback: check ClientCompanyMaster (Company is our Gym)
  const { ClientCompanyMaster } = await import("../models/index.js");
  const company = await ClientCompanyMaster.findByPk(gymId, { transaction });
  if (company && (company.status === 1 || company.status === true)) {
    return {
      id: company.id,
      name: company.name,
      isVerified: true,
      status: 'open',
      company
    };
  }
  return null;
};

export const createPlan = async (planData) => {
  return await Plan.create(planData);
};

export const findActivePlansByGym = async (gymId, branchWhere = {}) => {
  return await Plan.findAll({
    where: { gymId, ...branchWhere, isActive: true },
    include: [
      { model: GymBranchMaster, as: 'branch', attributes: ['id', 'branchCode', 'branchName'], required: false }
    ],
    order: [['price', 'ASC']]
  });
};

export const findPlanNameById = async (id) => {
  return await Plan.findByPk(id, { attributes: ["name"] });
};

export const findAllPlansByGym = async (gymId, branchWhere = {}) => {
  return await Plan.findAll({
    where: { gymId, ...branchWhere },
    include: [
      { model: GymBranchMaster, as: 'branch', attributes: ['id', 'branchCode', 'branchName'], required: false }
    ],
    order: [['createdAt', 'DESC']]
  });
};

export const findPlanById = async (planId, transaction = null, includes = []) => {
  const includeOptions = [];
  if (Array.isArray(includes) && includes.includes('gym')) {
    includeOptions.push({ model: Gym, as: 'gym' });
  }
  return await Plan.findByPk(planId, {
    include: includeOptions.length > 0 ? includeOptions : undefined,
    transaction
  });
};

export const updatePlanRecord = async (plan, updateData) => {
  if (updateData.name !== undefined) plan.name = updateData.name;
  if (updateData.price !== undefined) plan.price = updateData.price;
  if (updateData.discountPercent !== undefined) plan.discountPercent = updateData.discountPercent;
  if (updateData.features !== undefined) plan.features = updateData.features;
  if (updateData.duration !== undefined) plan.duration = updateData.duration;
  if (updateData.isTrainerIncluded !== undefined) plan.isTrainerIncluded = updateData.isTrainerIncluded;
  if (updateData.isActive !== undefined) plan.isActive = updateData.isActive;
  
  return await plan.save();
};

export const findGymByOwnerId = async (ownerId) => {
  return await Gym.findOne({ where: { ownerId } });
};

export const updateUserPlanExpiryStatus = async (userId) => {
  const { UserPlan } = await import("../models/index.js");
  const { Op } = await import("sequelize");
  const now = new Date();

  await UserPlan.update(
    { isExpired: true },
    {
      where: {
        userId,
        isExpired: false,
        maxExpiryDate: { [Op.lt]: now }
      }
    }
  );
};

export const findUserPlans = async (userId) => {
  const { UserPlan, Plan, Gym } = await import("../models/index.js");

  return await UserPlan.findAll({
    where: { userId },
    include: [
      {
        model: Plan,
        as: 'plan',
        attributes: ['id', 'name', 'price', 'planType', 'validity', 'duration', 'features', 'isTrainerIncluded']
      },
      {
        model: Gym,
        as: 'gym',
        attributes: ['id', 'name', 'address', 'phone']
      }
    ],
    order: [['purchaseDate', 'DESC']]
  });
};

export const findPurchasedPlans = async (gymId) => {
  const { UserPlan, Plan, User } = await import("../models/index.js");

  return await UserPlan.findAll({
    where: { gymId },
    include: [
      {
        model: Plan,
        as: 'plan',
        attributes: ['id', 'name', 'price', 'validity']
      },
      {
        model: User,
        as: 'user',
        attributes: ['id', 'name', 'email', 'phone']
      }
    ],
    order: [['purchaseDate', 'DESC']]
  });
};

export const findUserPlan = async (whereClause, transaction = null, lock = null) => {
  const { UserPlan, Plan, Gym } = await import("../models/index.js");

  const resolvedLock = lock
    ? (typeof lock === "object" && lock.of ? lock : { level: lock.level || lock, of: UserPlan })
    : undefined;

  return await UserPlan.findOne({
    where: whereClause,
    include: [
      { model: Plan, as: 'plan', required: !!lock },
      { model: Gym, as: 'gym', required: !!lock }
    ],
    transaction,
    lock: resolvedLock
  });
};

export const findUserPlanById = async (id, transaction = null, lock = null) => {
  const { UserPlan, Plan, Gym } = await import("../models/index.js");

  const resolvedLock = lock
    ? (typeof lock === "object" && lock.of ? lock : { level: lock.level || lock, of: UserPlan })
    : undefined;

  return await UserPlan.findByPk(id, {
    include: [
      { model: Plan, as: 'plan', required: !!lock },
      { model: Gym, as: 'gym', required: !!lock }
    ],
    transaction,
    lock: resolvedLock
  });
};

export const createUserPlan = async (data, transaction = null) => {
  const { UserPlan } = await import("../models/index.js");
  return await UserPlan.create(data, { transaction });
};

export const updateUserPlan = async (userPlan, transaction = null) => {
  return await userPlan.save({ transaction });
};

/**
 * Find the single active user membership for a user in a gym.
 * Defined as: isExpired = false AND maxExpiryDate >= CURRENT_TIMESTAMP
 */
export const findActiveUserPlan = async (userId, gymId, transaction = null, lock = null) => {
  const { UserPlan, Plan } = await import("../models/index.js");
  const { Op } = await import("sequelize");
  const now = new Date();

  const resolvedLock = lock
    ? (typeof lock === "object" && lock.of ? lock : { level: lock.level || lock, of: UserPlan })
    : undefined;

  return await UserPlan.findOne({
    where: {
      userId,
      gymId,
      isExpired: false,
      maxExpiryDate: { [Op.gte]: now }
    },
    include: [
      { model: Plan, as: 'plan', required: !!lock }
    ],
    order: [['maxExpiryDate', 'DESC']],
    transaction,
    lock: resolvedLock
  });
};

export const updateUserPlanExpiry = async (userPlanId, newExpiryDate, additionalDays = 0, transaction = null) => {
  const { UserPlan } = await import("../models/index.js");
  const userPlan = await UserPlan.findByPk(userPlanId, { transaction });
  if (!userPlan) {
    throw new Error("User plan not found");
  }
  userPlan.maxExpiryDate = newExpiryDate;
  userPlan.isExpired = false;
  if (additionalDays > 0) {
    userPlan.totalDays = (userPlan.totalDays || 0) + additionalDays;
  }
  return await userPlan.save({ transaction });
};



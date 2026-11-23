import { Op } from 'sequelize';
import { UserPlan, MemberAttendance, GymPlanRevenue, AnalyticsCache, Gym, User, WalletTransaction, Plan } from "../models/index.js";

export const getGymById = async (gymId, ownerId = null) => {
  let gym = null;
  if (ownerId) {
    gym = await Gym.findOne({ where: { id: gymId, ownerId } });
  } else {
    gym = await Gym.findByPk(gymId);
  }

  if (gym) return gym;

  // Fallback to ClientCompanyMaster (Company is our Gym)
  const { ClientCompanyMaster } = await import("../models/index.js");
  const company = await ClientCompanyMaster.findByPk(gymId);
  if (company) {
    return {
      id: company.id,
      name: company.name,
      contactEmail: company.email,
      phone: company.mobile_no,
      address: company.address,
      latitude: company.latitude || 28.6139,
      longitude: company.longitude || 77.2090,
      status: company.status ? 'open' : 'closed',
      companyId: company.id,
      company
    };
  }

  return null;
};

export const getActiveMembersCount = async (gymId, branchId = null) => {
  return await UserPlan.count({
    where: {
      gymId,
      isExpired: false,
      ...(branchId ? { branchId: Number(branchId) } : {})
    }
  });
};

export const getAllUsersWithLocation = async () => {
  return await User.findAll({
    where: {
      role: 'User',
      latitude: { [Op.ne]: null },
      longitude: { [Op.ne]: null }
    },
    attributes: ['id', 'name', 'email', 'latitude', 'longitude', 'profile_picture']
  });
};

export const getAnalyticsCache = async (gymId, type) => {
  return await AnalyticsCache.findOne({
    where: { gymId, type }
  });
};

export const updateAnalyticsCache = async (gymId, type, data) => {
  const [cache, created] = await AnalyticsCache.findOrCreate({
    where: { gymId, type },
    defaults: { data, updatedAt: new Date() }
  });
  
  if (!created) {
    cache.data = data;
    cache.updatedAt = new Date();
    await cache.save();
  }
  return cache;
};

export const getAllPlanRevenues = async (gymId, branchId = null) => {
  return await GymPlanRevenue.findAll({
    where: { gymId },
    include: [{
      model: Plan,
      as: 'plan',
      attributes: ['name', 'planType', 'branchId'],
      ...(branchId ? { where: { branchId: Number(branchId) }, required: true } : {})
    }]
  });
};

export const getCompletedDebitTransactions = async () => {
  return await WalletTransaction.findAll({
    where: {
      status: 'Completed',
      type: 'Debit'
    }
  });
};

export const getActiveUserPlans = async (gymId, branchId = null) => {
  return await UserPlan.findAll({
    where: {
      gymId,
      isExpired: false,
      ...(branchId ? { branchId: Number(branchId) } : {})
    },
    include: [{ model: Plan, as: 'plan', attributes: ['name', 'planType'] }]
  });
};

export const getExpiringSoonCount = async (gymId, currentDate, sevenDaysFromNow, branchId = null) => {
  return await UserPlan.count({
    where: {
      gymId,
      isExpired: false,
      ...(branchId ? { branchId: Number(branchId) } : {}),
      maxExpiryDate: { [Op.lte]: sevenDaysFromNow, [Op.gte]: currentDate }
    }
  });
};

export const getNewUserPlans = async (gymId, minPurchaseDate = null, branchId = null) => {
  const query = { gymId };
  if (branchId) {
    query.branchId = Number(branchId);
  }
  if (minPurchaseDate) {
    query.purchaseDate = { [Op.gte]: minPurchaseDate };
  }
  return await UserPlan.findAll({ where: query });
};

export const getUserPlansList = async (gymId, type, sevenDaysFromNow = null, branchId = null) => {
  const query = { gymId };
  if (branchId) {
    query.branchId = Number(branchId);
  }
  if (type === 'expired') {
    query.isExpired = true;
  } else if (type === 'expiring') {
    query.isExpired = false;
    if (sevenDaysFromNow) {
      query.maxExpiryDate = {
        [Op.gte]: new Date(),
        [Op.lte]: sevenDaysFromNow
      };
    }
  } else {
    // Default to active
    query.isExpired = false;
  }

  return await UserPlan.findAll({
    where: query,
    include: [
      {
        model: User,
        as: 'user',
        attributes: ['id', 'name', 'email', 'phone', 'photo', 'gender']
      },
      {
        model: Plan,
        as: 'plan',
        attributes: ['id', 'name', 'planType', 'duration']
      }
    ],
    order: [['purchaseDate', 'DESC']]
  });
};

export const getUserPlanById = async (planId) => {
  return await UserPlan.findByPk(planId, {
    include: [
      {
        model: User,
        as: 'user',
        attributes: ['id', 'name', 'email', 'phone', 'photo', 'gender']
      },
      {
        model: Plan,
        as: 'plan',
        attributes: ['id', 'name', 'planType', 'duration']
      }
    ]
  });
};

export const getMemberAttendances = async (clientId, userId = null) => {
  const where = { clientId };
  if (userId) where.userId = userId;
  return await MemberAttendance.findAll({
    where,
    attributes: ['id', 'userId', 'checkInAt', 'checkOutAt', 'attendanceDate', 'attendanceStatus']
  });
};

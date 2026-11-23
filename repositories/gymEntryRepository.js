import { Op } from 'sequelize';
import { MemberAttendance, UserPlan, Plan, Gym, GymUser, GymBranchMaster, WalletTransaction, User, AttendanceSettings } from "../models/index.js";

export const findActiveUserPlan = async (userPlanId, userId, checkInTime) => {
  const where = {
    userId,
    isExpired: false,
    maxExpiryDate: { [Op.gte]: checkInTime }
  };
  if (userPlanId) {
    where.id = userPlanId;
  }
  return await UserPlan.findOne({
    where,
    order: [['createdAt', 'DESC']]
  });
};

export const findDailyAttendance = async (clientId, attendanceDate, userId) => {
  return await MemberAttendance.findOne({
    where: {
      clientId,
      attendanceDate,
      userId
    }
  });
};

export const findActiveCheckIn = async (clientId, attendanceDate, userId) => {
  return await MemberAttendance.findOne({
    where: {
      clientId,
      attendanceDate,
      userId,
      checkInAt: { [Op.ne]: null },
      checkOutAt: null
    }
  });
};

export const createAttendance = async (attendanceData) => {
  return await MemberAttendance.create(attendanceData);
};

export const findAttendanceByDate = async (clientId, attendanceDate) => {
  return await MemberAttendance.findAll({
    where: { clientId, attendanceDate },
    include: [
      {
        model: User,
        as: 'user',
        attributes: ['id', 'name', 'email', 'phone', 'profile_picture']
      }
    ],
    order: [['checkInAt', 'DESC']]
  });
};

export const findActiveAttendees = async (clientId, attendanceDate) => {
  return await MemberAttendance.findAll({
    where: {
      clientId,
      attendanceDate,
      checkInAt: { [Op.ne]: null },
      checkOutAt: null
    },
    include: [
      {
        model: User,
        as: 'user',
        attributes: ['id', 'name', 'email', 'phone', 'profile_picture']
      }
    ]
  });
};

export const findUserAttendanceCount = async (userId) => {
  return await MemberAttendance.count({
    where: {
      userId,
      attendanceStatus: 'present'
    }
  });
};

export const findUserById = async (userId, attributes) => {
  return await User.findByPk(userId, { attributes });
};

export const findGymById = async (gymId) => {
  return await Gym.findByPk(gymId);
};

export const findAllGyms = async () => {
  return await Gym.findAll();
};

export const findOrCreateWalletTransaction = async (userId, gymId, transactionDate, yesterday, tomorrow) => {
  return await WalletTransaction.findOrCreate({
    where: {
      userId,
      reason: "gymDailyEarning",
      transactionDate: {
        [Op.gte]: yesterday,
        [Op.lt]: tomorrow
      },
      gymId,
    },
    defaults: {
      type: "Credit",
      status: "Pending",
      transactionDate: transactionDate,
      reason: "gymDailyEarning",
      gymId,
      amount: 0
    }
  });
};

export const incrementUserWalletBalance = async (userId, amount) => {
  return await User.increment('walletBalance', { by: amount, where: { id: userId } });
};

export const findGymAttendanceSettings = async (gymId, branchId = null) => {
  if (branchId) {
    const branchSettings = await AttendanceSettings.findOne({
      where: { gymId, branchId: Number(branchId) }
    });
    if (branchSettings) return branchSettings;
  }
  return await AttendanceSettings.findOne({
    where: { gymId },
    order: [['id', 'ASC']]
  });
};

export const findMemberHomeGymUser = async (userId, gymId) => {
  return await GymUser.findOne({
    where: { userId: Number(userId), gymId: Number(gymId) },
    include: [{ model: GymBranchMaster, as: 'branch', attributes: ['id', 'branchCode', 'branchName', 'status'], required: false }]
  });
};

export const findBranchById = async (branchId) => {
  return branchId ? await GymBranchMaster.findByPk(Number(branchId)) : null;
};

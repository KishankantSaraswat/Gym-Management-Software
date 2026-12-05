import * as gymRepo from '../repositories/gymRepository.js';
import ErrorHandler from "../middlewares/errorMiddlewares.js";
import { sequelize } from '../database/db.js';
import { sendPushNotification } from "../utils/notificationUtils.js";
import { Op } from 'sequelize';
import { User, GymMedia, VerificationDocument, Gym, GymAnnouncement, ClientCompanyMaster } from "../models/index.js";
import authorizationService from "./authorizationService.js";

export const registerGymService = async (userData, gymData) => {
  if (userData.role !== 'GymOwner') {
    throw new ErrorHandler("Only gym owners can register gyms", 403);
  }

  const { GymMaster, GymBranchMaster, GymUser, GymBranchUser, GymUserGroup, UserGroupMaster, GymPermission, UserPermissionMaster } = await import('../models/index.js');

  // Check if owner already has a tenant in gym_master
  let gymMaster = await GymMaster.findOne({ where: { ownerId: userData.id, status: 'active' } });

  if (gymMaster) {
    let maxBranches = 10;

    const currentBranchCount = await GymBranchMaster.count({ where: { gymId: gymMaster.id } });
    if (currentBranchCount >= maxBranches) {
      throw new ErrorHandler(`Your current subscription allows a maximum of ${maxBranches} branch(es). Please upgrade to PRO or ENTERPRISE to add more branches.`, 403);
    }
  }

  const { location, coordinates, ...rest } = gymData;
  const address = location || gymData.address || '';
  const longitude = Array.isArray(coordinates) ? coordinates[0] : (gymData.longitude || 0);
  const latitude = Array.isArray(coordinates) ? coordinates[1] : (gymData.latitude || 0);

  // Use transaction to ensure complete integrity across tenant, branch, and RBAC tables
  return await sequelize.transaction(async (t) => {
    // 1. Create GymMaster tenant if first gym
    if (!gymMaster) {
      const tenantCode = 'GYM_' + Date.now();
      gymMaster = await GymMaster.create({
        gymCode: tenantCode,
        gymName: gymData.name,
        email: gymData.contactEmail,
        phone: gymData.phone,
        ownerId: userData.id,
        status: 'active'
      }, { transaction: t });

      // Create GymUser membership as OWNER
      const gymUser = await GymUser.create({
        userId: userData.id,
        gymId: gymMaster.id,
        userType: 'OWNER',
        status: 'active'
      }, { transaction: t });

      // Assign GYM_OWNER role
      const ownerGroup = await UserGroupMaster.findOne({ where: { groupCode: 'GYM_OWNER' } });
      if (ownerGroup) {
        await GymUserGroup.create({
          gymUserId: gymUser.id,
          groupId: ownerGroup.id,
          isPrimary: true,
          isActive: true
        }, { transaction: t });
      }

      // Initialize all permissions in gym_permission
      const allPerms = await UserPermissionMaster.findAll({ where: { isActive: true } });
      for (const p of allPerms) {
        await GymPermission.findOrCreate({
          where: { gymId: gymMaster.id, permissionId: p.id },
          defaults: { isEnabled: true },
          transaction: t
        });
      }
    }

    // 2. Create the branch in gym_branch_master
    const branchCode = 'BR_' + (gymData.name ? gymData.name.replace(/\s+/g, '_').toUpperCase().substring(0, 8) : 'HQ') + '_' + Math.floor(1000 + Math.random() * 9000);
    const branch = await GymBranchMaster.create({
      gymId: gymMaster.id,
      branchCode,
      branchName: gymData.name,
      address,
      latitude,
      longitude,
      pincode: gymData.pincode || null,
      phone: gymData.phone,
      contactEmail: gymData.contactEmail,
      capacity: gymData.capacity || 50,
      openTime: gymData.openTime || '06:00',
      closeTime: gymData.closeTime || '22:00',
      status: 'active'
    }, { transaction: t });

    // 3. Create legacy gym record for backward compatibility
    const legacyGym = await gymRepo.createGym({
      ...rest,
      id: branch.id,
      clientId: gymMaster.id,
      address,
      longitude,
      latitude,
      ownerId: userData.id,
    }, { transaction: t });

    // 4. Assign branch access to owner in gym_branch_user
    const gymUser = await GymUser.findOne({ where: { userId: userData.id, gymId: gymMaster.id }, transaction: t });
    if (gymUser) {
      await GymBranchUser.findOrCreate({
        where: { gymId: gymMaster.id, branchId: branch.id, gymUserId: gymUser.id },
        defaults: { isActive: true },
        transaction: t
      });
    }

    return legacyGym;
  });
};

async function resolveFallbackOwnerId(company, transaction) {
  let fallbackOwnerId = company?.client_id || null;
  if (fallbackOwnerId) {
    const ownerExists = await User.findByPk(fallbackOwnerId, { attributes: ['id'], transaction });
    if (!ownerExists) fallbackOwnerId = null;
  }
  if (!fallbackOwnerId) {
    const anyUser = await User.findOne({ attributes: ['id'], order: [['id', 'ASC']], transaction });
    fallbackOwnerId = anyUser?.id || null;
  }
  return fallbackOwnerId;
}

/**
 * Resolve and authorize the target Gym record for media/profile updates across
 * legacy single-gym owners and multi-tenant ClientCompanyUser/GymBranchMaster accounts.
 */
async function resolveAuthorizedGym(userId, context = {}, transaction) {
  const { gymId, user, branchContext, isClientCompanyUser } = context;
  const isCompanyUser = Boolean(isClientCompanyUser || user?.companyId);
  const parsedGymId = gymId ? Number(gymId) : null;

  if (parsedGymId && !Number.isNaN(parsedGymId)) {
    let gym = await gymRepo.findGymById(parsedGymId, { transaction });
    if (gym) {
      const isLegacyOwner = !isClientCompanyUser && Number(gym.ownerId) === Number(userId);
      const isCompanyMember = Boolean(
        isCompanyUser &&
        user?.companyId &&
        (
          Number(gym.clientId) === Number(user.companyId) ||
          (gym.clientId == null && Number(gym.id) === Number(user.companyId)) ||
          branchContext?.availableBranches?.some(b => Number(b.id) === parsedGymId)
        )
      );
      if (isLegacyOwner || isCompanyMember) {
        return gym;
      }
    }

    if (isCompanyUser && user?.companyId) {
      const { GymBranchMaster } = await import('../models/index.js');
      const company = await ClientCompanyMaster.findByPk(user.companyId, { transaction });
      const branch = await GymBranchMaster.findByPk(parsedGymId, { transaction });
      const belongsToCompany = branch && (
        Number(branch.companyId) === Number(user.companyId) ||
        Number(branch.gymId) === Number(user.companyId) ||
        branchContext?.availableBranches?.some(b => Number(b.id) === parsedGymId)
      );

      if (belongsToCompany) {
        const fallbackOwnerId = await resolveFallbackOwnerId(company, transaction);
        if (fallbackOwnerId) {
          [gym] = await Gym.findOrCreate({
            where: { id: branch.id },
            defaults: {
              id: branch.id,
              clientId: branch.companyId || branch.gymId || user.companyId,
              name: branch.branchName || company?.name || 'Gym Branch',
              address: branch.address || company?.address || 'N/A',
              latitude: branch.latitude ?? 0,
              longitude: branch.longitude ?? 0,
              pincode: branch.pincode || null,
              capacity: branch.capacity || 50,
              openTime: branch.openTime || '06:00',
              closeTime: branch.closeTime || '22:00',
              contactEmail: branch.contactEmail || company?.email || user.email || 'info@gymshood.com',
              phone: branch.phone || company?.mobile_no || '0000000000',
              ownerId: fallbackOwnerId
            },
            transaction
          });
          return gym;
        }
      }

      // getGymsByOwnerService returns id = company.id for ClientCompanyUser accounts
      if (company && Number(parsedGymId) === Number(user.companyId)) {
        const fallbackOwnerId = await resolveFallbackOwnerId(company, transaction);
        if (fallbackOwnerId) {
          [gym] = await Gym.findOrCreate({
            where: { id: company.id },
            defaults: {
              id: company.id,
              clientId: company.id,
              name: company.name || 'Gym Partner',
              address: company.address || 'N/A',
              latitude: 0,
              longitude: 0,
              pincode: null,
              capacity: 50,
              openTime: '06:00',
              closeTime: '22:00',
              contactEmail: company.email || user.email || 'info@gymshood.com',
              phone: company.mobile_no || '0000000000',
              ownerId: fallbackOwnerId
            },
            transaction
          });
          return gym;
        }
      }
    }
  }

  return await gymRepo.findGymByOwnerId(userId, { transaction });
}

export const addUpdateGymMediaService = async (userId, mediaData, context = {}) => {
  return await sequelize.transaction(async (t) => {
    const {
      mediaUrls = [],
      logoUrl,
      bannerPhotoUrl,
      frontPhotoUrl,
      receptionPhotoUrl,
      workoutFloorPhotoUrl,
      lockerRoomPhotoUrl,
      trainerTeamPhotoUrl
    } = mediaData;

    if ((mediaUrls !== undefined && mediaUrls !== null && !Array.isArray(mediaUrls)) || (logoUrl && typeof logoUrl !== 'string')) {
      throw new ErrorHandler("Invalid media data format", 400);
    }

    const safeMediaUrls = Array.isArray(mediaUrls)
      ? mediaUrls.filter(url => typeof url === 'string' && url.trim() !== "")
      : [];

    const gym = await resolveAuthorizedGym(userId, context, t);
    if (!gym) {
      throw new ErrorHandler("Gym not found or unauthorized", 404);
    }

    let mediaDoc = await gymRepo.findGymMediaByGymId(gym.id, { transaction: t });

    if (mediaDoc) {
      mediaDoc.mediaUrls = safeMediaUrls;
      if (logoUrl && logoUrl.trim() !== "") mediaDoc.logoUrl = logoUrl;
      if (bannerPhotoUrl) mediaDoc.bannerPhotoUrl = bannerPhotoUrl;
      if (frontPhotoUrl) mediaDoc.frontPhotoUrl = frontPhotoUrl;
      if (receptionPhotoUrl) mediaDoc.receptionPhotoUrl = receptionPhotoUrl;
      if (workoutFloorPhotoUrl) mediaDoc.workoutFloorPhotoUrl = workoutFloorPhotoUrl;
      if (lockerRoomPhotoUrl) mediaDoc.lockerRoomPhotoUrl = lockerRoomPhotoUrl;
      if (trainerTeamPhotoUrl) mediaDoc.trainerTeamPhotoUrl = trainerTeamPhotoUrl;

      await mediaDoc.save({ transaction: t });
    } else {
      mediaDoc = await gymRepo.createGymMedia({
        gymId: gym.id,
        mediaUrls: safeMediaUrls,
        logoUrl: logoUrl?.trim() || "",
        bannerPhotoUrl,
        frontPhotoUrl,
        receptionPhotoUrl,
        workoutFloorPhotoUrl,
        lockerRoomPhotoUrl,
        trainerTeamPhotoUrl
      }, { transaction: t });
    }

    return mediaDoc;
  });
};

export const getGymDetailsService = async (gymId) => {
  const gym = await gymRepo.findGymById(gymId, {
    include: [
      { model: GymMedia, as: 'media' },
      { model: User, as: 'owner', attributes: ['name', 'email', 'phone'] }
    ]
  });

  if (!gym || gym.isDeleted) {
    throw new ErrorHandler("Gym not found", 404);
  }

  return gym;
};

export const updateGymService = async (gymId, userId, updateData, context = {}) => {
  const updates = Object.keys(updateData);
  const allowedUpdates = ['name', 'capacity', 'openTime', 'closeTime',
    'contactEmail', 'phone', 'alternatePhone', 'about', 'shifts', 'gymSlogan', 'equipmentList',
    'gymType', 'facilities', 'onboardingStep', 'onboardingStatus', 'pincode', 'location'];

  const isValidOperation = updates.every(update => allowedUpdates.includes(update));

  if (!isValidOperation) {
    throw new ErrorHandler("Invalid updates!", 400);
  }

  const isCompanyUser = Boolean(context.isClientCompanyUser || context.user?.companyId);
  const gym = isCompanyUser
    ? await resolveAuthorizedGym(userId, { gymId, ...context })
    : await gymRepo.findGymByIdAndOwner(gymId, userId);

  if (!gym) {
    console.log("❌ Gym not found or not authorized for ID:", gymId, "User:", userId);
    throw new ErrorHandler("Gym not found or not authorized", 404);
  }

  updates.forEach(update => {
    if (update === 'equipmentList') {
      if (!Array.isArray(updateData.equipmentList)) {
        throw new ErrorHandler("equipmentList must be an array", 400);
      }
      gym.equipmentList = updateData.equipmentList;
    } else if (update === 'location') {
      if (typeof updateData.location === 'object' && updateData.location !== null) {
        if (updateData.location.address !== undefined) gym.address = updateData.location.address;
        if (updateData.location.pincode !== undefined) gym.pincode = updateData.location.pincode;
        if (Array.isArray(updateData.location.coordinates) && updateData.location.coordinates.length >= 2) {
          gym.longitude = updateData.location.coordinates[0];
          gym.latitude = updateData.location.coordinates[1];
        }
      } else if (typeof updateData.location === 'string') {
        gym.address = updateData.location;
      }
    } else if (update === 'gymType') {
      const val = (updateData.gymType || '').toLowerCase().trim();
      const validTypes = ['unisex', 'men-only', 'women-only', 'fitness-studio'];
      if (validTypes.includes(val)) {
        gym.gymType = val;
      } else if (val.includes('men') && !val.includes('women') && !val.includes('unisex')) {
        gym.gymType = 'men-only';
      } else if (val.includes('women')) {
        gym.gymType = 'women-only';
      } else if (val.includes('studio') || val.includes('fitness')) {
        gym.gymType = 'fitness-studio';
      } else {
        gym.gymType = 'unisex';
      }
    } else {
      gym[update] = updateData[update];
    }
  });

  await gym.save();
  return gym;
};

export const getAllGymsService = async (queryData) => {
  const { status, search, near } = queryData;
  const query = { isDeleted: false };

  if (status) query.status = status;
  if (search) query.name = { [Op.iLike]: '%' + search + '%' };

  let orderOptions = [];

  if (near) {
    const [lat, lng, radius] = near.split(',').map(Number);
    const delta = (radius || 5000) / 111320;
    
    query.latitude = { [Op.between]: [lat - delta, lat + delta] };
    query.longitude = { [Op.between]: [lng - delta, lng + delta] };
    
    orderOptions.push([sequelize.literal(`ABS(latitude - ${lat}) + ABS(longitude - ${lng})`), 'ASC']);
  }

  const gyms = await gymRepo.findAllGyms({
    where: query,
    include: [
      { model: GymMedia, as: 'media' },
      { model: User, as: 'owner', attributes: ['name'] }
    ],
    order: orderOptions.length > 0 ? orderOptions : undefined
  });

  return gyms;
};

export const getGymsByOwnerService = async (user, bodyData = {}) => {
  const { ClientCompanyMaster, ClientCompanyUser } = await import('../models/index.js');

  // If user is a ClientCompanyUser or linked to a company, return the client company as the gym partner entity
  let company = null;
  if (user.companyId) {
    company = await ClientCompanyMaster.findByPk(user.companyId);
  } else if (user.email) {
    company = await ClientCompanyMaster.findOne({ where: { email: user.email } });
  }

  if (company) {
    const [existingGym, mediaDoc] = await Promise.all([
      gymRepo.findGymById(company.id),
      gymRepo.findGymMediaByGymId(company.id)
    ]);

    const companyGymObject = {
      ...(existingGym ? existingGym.toJSON() : {}),
      id: company.id,
      name: existingGym?.name || company.name,
      contactEmail: existingGym?.contactEmail || company.email,
      phone: existingGym?.phone || company.mobile_no,
      address: existingGym?.address || company.address,
      website: company.website,
      status: company.status ? 'active' : 'inactive',
      isVerified: true,
      onboardingStatus: 'completed',
      subscriptionStatus: 'active',
      isDeleted: false,
      ownerId: user.id,
      companyId: company.id,
      company,
      media: mediaDoc || null
    };
    return [companyGymObject];
  }

  const query = { isDeleted: false };

  if (user.role !== 'Admin' && !user.isSuperAdmin) {
    const { GymMaster, GymUser, GymBranchUser } = await import('../models/index.js');
    const tenant = await GymMaster.findOne({ where: { ownerId: user.id } });
    if (tenant) {
      query[Op.or] = [
        { clientId: tenant.id },
        { ownerId: user.id }
      ];
    } else {
      const branchMappings = await GymBranchUser.findAll({
        include: [{
          model: GymUser,
          as: 'gymUser',
          where: { userId: user.id, status: 'active' }
        }],
        where: { isActive: true }
      });
      const branchIds = branchMappings.map(b => b.branchId);
      query.id = { [Op.in]: branchIds.length ? branchIds : [-1] };
    }
  } else if (bodyData.gymIds && (user.role === 'Admin' || user.isSuperAdmin)) {
    query.id = { [Op.in]: bodyData.gymIds };
  }

  const gyms = await gymRepo.findAllGyms({
    where: query,
    include: [
      { model: User, as: 'owner', attributes: ['name', 'email'] },
      { model: VerificationDocument, as: 'verificationDocument' },
      { model: GymMedia, as: 'media' }
    ]
  });

  return gyms;
};

export const toggleGymStatusService = async (userId) => {
  const gym = await gymRepo.findGymByOwnerId(userId);

  if (!gym) {
    throw new ErrorHandler("Gym not found or unauthorized", 404);
  }

  gym.status = gym.status === 'open' ? 'closed' : 'open';
  await gym.save();
  
  return gym;
};

export const addUpdateVerificationDocumentsService = async (userId, docData) => {
  const { documentUrls = [], gstUrl, idProofUrl, certificationUrl } = docData;
  
  const gym = await gymRepo.findGymByOwnerId(userId);
  if (!gym) {
    throw new ErrorHandler('Gym not found for this user.', 404);
  }

  if (gym.isVerified) {
    throw new ErrorHandler("Cannot update documents after verification", 400);
  }

  const isPdf = (url) => typeof url === 'string' && url.toLowerCase().endsWith('.pdf');

  if ((gstUrl && !isPdf(gstUrl)) ||
    (idProofUrl && !isPdf(idProofUrl)) ||
    (certificationUrl && !isPdf(certificationUrl))) {
    throw new ErrorHandler("Verification documents must be PDF files", 400);
  }

  const [doc, created] = await gymRepo.upsertVerificationDocument({
    gymId: gym.id,
    documentUrls,
    gstUrl,
    idProofUrl,
    certificationUrl
  }, { returning: true });

  return doc;
};

export const createGymAnnouncementService = async (actorOrUserId, message, options = {}) => {
  if (!message) throw new ErrorHandler("Message required", 400);

  const { branchId = null, isClientCompanyUser = false } = options;
  const actorObj = typeof actorOrUserId === 'object' && actorOrUserId !== null ? actorOrUserId : null;
  const rawUserId = actorObj ? actorObj.id : actorOrUserId;
  const companyId = actorObj?.companyId || null;

  let gym = null;
  let gymName = '';
  let safeCreatedBy = null;

  if (isClientCompanyUser || companyId) {
    const targetGymId = Number(companyId);
    gym = await gymRepo.findGymById(targetGymId);
    const company = !gym ? await ClientCompanyMaster.findByPk(targetGymId) : null;
    if (!gym && !company) {
      throw new ErrorHandler('Gym or company not found for this user.', 404);
    }
    gymName = gym?.name || company?.name || 'Facility';
    if (gym?.ownerId) {
      const ownerRow = await User.findByPk(gym.ownerId, { attributes: ['id'] });
      safeCreatedBy = ownerRow ? ownerRow.id : null;
    }
  } else {
    gym = await gymRepo.findGymByOwnerId(rawUserId);
    if (!gym) {
      throw new ErrorHandler('Gym not found for this user.', 404);
    }
    gymName = gym.name;
    safeCreatedBy = rawUserId;
  }

  const gymId = Number(gym?.id || companyId);
  const resolvedBranchId = branchId ? Number(branchId) : null;

  const activePlans = await gymRepo.getActiveUserPlansByGymId(gymId, resolvedBranchId);
  const targetUsers = activePlans.map(p => p.userId);
  console.log(`📢 Announcement being created for Gym ${gymName}. Resolved ${targetUsers.length} target users.`);

  const announcement = await gymRepo.createAnnouncement({
    gymId,
    branchId: resolvedBranchId,
    message,
    targetUsers,
    createdBy: safeCreatedBy
  });

  if (targetUsers.length > 0) {
    console.log("🚀 Triggering push notification utility...");
    sendPushNotification(
      targetUsers,
      `New Announcement from ${gymName}`,
      message,
      { type: "GYM_ANNOUNCEMENT", gymId: gymId.toString(), ...(resolvedBranchId ? { branchId: String(resolvedBranchId) } : {}) }
    );
  } else {
    console.warn("⚠️ No target users found with active plans to send notifications to.");
  }

  return announcement;
};

export const getUserAnnouncementsByGymService = async (user, branchId = null, options = {}) => {
  const userId = user.id;
  const role = user.role;
  const isClientUser = Boolean(options.isClientCompanyUser || user.companyId);
  let gymIds = [];
  let memberBranchIds = [];

  if (isClientUser && user.companyId) {
    gymIds = [Number(user.companyId)];
  } else if (role === 'GymOwner') {
    const ownerGym = await gymRepo.findGymByOwnerId(userId, { attributes: ['id'] });
    if (ownerGym) {
      gymIds = [ownerGym.id];
    }
  } else {
    const userPlans = await gymRepo.findUserPlansByUserId(userId);
    gymIds = userPlans.map(plan => plan.gymId);
    memberBranchIds = userPlans.map(plan => plan.branchId).filter(Boolean);
  }

  if (!gymIds.length) {
    return [];
  }

  const where = { gymId: { [Op.in]: gymIds } };
  if (branchId) {
    where[Op.or] = [{ branchId: Number(branchId) }, { branchId: null }];
  } else if (!isClientUser && role !== 'GymOwner' && memberBranchIds.length > 0) {
    where[Op.or] = [{ branchId: null }, { branchId: { [Op.in]: memberBranchIds } }];
  }

  const announcements = await gymRepo.findAnnouncements({
    where,
    attributes: ['id', 'message', 'gymId', 'branchId', 'createdAt', 'updatedAt'],
    include: [
      {
        model: Gym,
        as: 'gym',
        attributes: ['name'],
        include: [
          {
            model: GymMedia,
            as: 'media',
            attributes: ['logoUrl']
          }
        ]
      }
    ],
    order: [['createdAt', 'DESC']]
  });

  return announcements;
};

export const deleteGymAnnouncementService = async (announcementId, actorOrUserId, req = null) => {
  const actorObj = typeof actorOrUserId === 'object' && actorOrUserId !== null ? actorOrUserId : null;
  const companyId = actorObj?.companyId || null;
  const userId = actorObj ? actorObj.id : actorOrUserId;

  if (companyId) {
    const announcement = await GymAnnouncement.findByPk(announcementId);
    if (!announcement || Number(announcement.gymId) !== Number(companyId)) {
      throw new ErrorHandler("Announcement not found or unauthorized", 404);
    }
    if (req && announcement.branchId) {
      await authorizationService.assertBranchAccess(req, announcement.gymId, announcement.branchId);
    }
    await announcement.destroy();
    return;
  }

  const deletedCount = await gymRepo.deleteAnnouncement({
    id: announcementId,
    createdBy: userId
  });

  if (deletedCount === 0) {
    throw new ErrorHandler("Announcement not found or unauthorized", 404);
  }
};

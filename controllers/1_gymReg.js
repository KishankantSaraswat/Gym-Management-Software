import { catchAsyncErrors } from "../middlewares/catchAsyncErrors.js";
import * as gymService from "../services/gymService.js";
import branchContextService from "../services/branchContextService.js";

export const registerGym = catchAsyncErrors(async (req, res, next) => {
  console.log("📩 Received Gym Registration Request:", req.body);
  console.log("👤 User ID from token:", req.user?.id);

  const gym = await gymService.registerGymService(req.user, req.body);

  res.status(201).json({
    success: true,
    message: "Gym registered successfully. Waiting for admin verification.",
    gym
  });
});

export const addUpdateGymMedia = catchAsyncErrors(async (req, res, next) => {
  const mediaDoc = await gymService.addUpdateGymMediaService(req.user.id, req.body, {
    gymId: req.params.gymId,
    user: req.user,
    branchContext: req.branchContext,
    isClientCompanyUser: req.isClientCompanyUser
  });

  res.status(200).json({
    success: true,
    message: "Media updated successfully",
    media: mediaDoc
  });
});

export const getGymDetails = catchAsyncErrors(async (req, res, next) => {
  const gym = await gymService.getGymDetailsService(req.params.id);

  res.status(200).json({
    success: true,
    gym
  });
});

export const updateGym = catchAsyncErrors(async (req, res, next) => {
  const gym = await gymService.updateGymService(req.params.id, req.user.id, req.body, {
    user: req.user,
    branchContext: req.branchContext,
    isClientCompanyUser: req.isClientCompanyUser
  });

  res.status(200).json({
    success: true,
    message: "Gym updated successfully",
    gym
  });
});

export const getAllGyms = catchAsyncErrors(async (req, res, next) => {
  const gyms = await gymService.getAllGymsService(req.query);

  res.status(200).json({
    success: true,
    count: gyms.length,
    gyms
  });
});

export const getGymsByOwner = catchAsyncErrors(async (req, res, next) => {
  const gyms = await gymService.getGymsByOwnerService(req.user, req.body);

  res.status(200).json({ success: true, gyms });
});

export const toggleGymStatus = catchAsyncErrors(async (req, res, next) => {
  const gym = await gymService.toggleGymStatusService(req.user.id);

  res.status(200).json({ success: true, gym });
});

export const addUpdateVerificationDocuments = catchAsyncErrors(async (req, res, next) => {
  const doc = await gymService.addUpdateVerificationDocumentsService(req.user.id, req.body);

  res.status(200).json({ success: true, message: "Documents updated", doc });
});

export const createGymAnnouncement = catchAsyncErrors(async (req, res, next) => {
  const branchId = (req.isClientCompanyUser || req.user?.role === 'GymOwner')
    ? await branchContextService.resolveWriteBranchId(req, req.body?.branchId, { requireConcreteForAll: false })
    : (req.body?.branchId || null);
  const announcement = await gymService.createGymAnnouncementService(req.user, req.body.message, {
    branchId,
    isClientCompanyUser: Boolean(req.isClientCompanyUser)
  });

  res.status(201).json({ success: true, announcement });
});

export const getUserAnnouncementsByGym = catchAsyncErrors(async (req, res, next) => {
  const branchWhere = (req.isClientCompanyUser || req.user?.role === 'GymOwner')
    ? await branchContextService.buildBranchWhere(req, {
        column: 'branchId',
        explicitBranchId: req.query.branchId
      })
    : {};
  const announcements = await gymService.getUserAnnouncementsByGymService(
    req.user,
    branchWhere.branchId || null,
    { isClientCompanyUser: Boolean(req.isClientCompanyUser) }
  );

  res.status(200).json({ success: true, announcements });
});

export const deleteGymAnnouncement = catchAsyncErrors(async (req, res, next) => {
  await gymService.deleteGymAnnouncementService(req.params.announcementId, req.user, req);

  res.status(200).json({ success: true, message: "Announcement deleted" });
});

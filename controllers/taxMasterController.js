import { catchAsyncErrors } from "../middlewares/catchAsyncErrors.js";
import ErrorHandler from "../middlewares/errorMiddlewares.js";
import taxMasterService from "../services/taxMasterService.js";
import { assertTenantOwnership } from "../services/authorizationService.js";

const resolveGymId = async (req) => {
  const gymId =
    req.body?.gymId ||
    req.query?.gymId ||
    req.user?.companyId ||
    req.authContext?.company_id ||
    req.authContext?.gym?.id ||
    req.headers["x-gym-id"];

  if (!gymId) {
    throw new ErrorHandler("Gym ID is required", 400);
  }

  await assertTenantOwnership(req, gymId);
  return Number(gymId);
};

export const listTaxes = catchAsyncErrors(async (req, res) => {
  const gymId = await resolveGymId(req);
  const result = await taxMasterService.listTaxes(gymId, req.query);
  res.status(200).json({
    success: true,
    ...result
  });
});

export const getActiveTaxes = catchAsyncErrors(async (req, res) => {
  const gymId = await resolveGymId(req);
  const result = await taxMasterService.getActiveTaxes(gymId, req.query.applicableTo || null);
  res.status(200).json({
    success: true,
    ...result
  });
});

export const getTaxById = catchAsyncErrors(async (req, res) => {
  const gymId = await resolveGymId(req);
  const tax = await taxMasterService.getTaxById(req.params.id, gymId);
  res.status(200).json({
    success: true,
    tax
  });
});

export const createTax = catchAsyncErrors(async (req, res) => {
  const gymId = await resolveGymId(req);
  const tax = await taxMasterService.createTax(gymId, req.body, req.user?.id || null);
  res.status(201).json({
    success: true,
    message: "Tax slab created successfully.",
    tax
  });
});

export const updateTax = catchAsyncErrors(async (req, res) => {
  const gymId = await resolveGymId(req);
  const tax = await taxMasterService.updateTax(req.params.id, gymId, req.body, req.user?.id || null);
  res.status(200).json({
    success: true,
    message: "Tax slab updated successfully.",
    tax
  });
});

export const toggleTaxStatus = catchAsyncErrors(async (req, res) => {
  const gymId = await resolveGymId(req);
  const tax = await taxMasterService.toggleTaxStatus(req.params.id, gymId, req.user?.id || null);
  res.status(200).json({
    success: true,
    message: `Tax slab ${tax.isActive ? "activated" : "deactivated"} successfully.`,
    tax
  });
});

export const setDefaultTax = catchAsyncErrors(async (req, res) => {
  const gymId = await resolveGymId(req);
  const tax = await taxMasterService.setDefaultTax(req.params.id, gymId, req.user?.id || null);
  res.status(200).json({
    success: true,
    message: `"${tax.taxName}" set as default tax slab.`,
    tax
  });
});

export const deleteTax = catchAsyncErrors(async (req, res) => {
  const gymId = await resolveGymId(req);
  const result = await taxMasterService.deleteTax(req.params.id, gymId, req.user?.id || null);
  res.status(200).json({
    success: true,
    ...result
  });
});

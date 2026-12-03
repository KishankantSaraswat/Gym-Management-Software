import { catchAsyncErrors } from "../middlewares/catchAsyncErrors.js";
import ErrorHandler from "../middlewares/errorMiddlewares.js";
import * as authService from "../services/authService.js";
import { sendToken } from "../utils/sendToken.js";
import { sendVerificationCode } from "../utils/sendVerificationCode.js";
import sessionService from "../services/sessionService.js";
import masterAuthzService from "../services/masterAuthzService.js";
import auditService from "../services/auditService.js";
import { GymUser, UserPlan, UserGymMapping, Gym } from "../models/index.js";
import path from "path";

/**
 * Helper to resolve user's primary gymId if not explicitly provided in login payload
 */
const resolveDefaultUserGymId = async (userId) => {
  if (!userId) return null;
  try {
    const gu = await GymUser.findOne({ where: { userId, status: 'active' }, order: [['id', 'DESC']] });
    if (gu && gu.gymId) return gu.gymId;

    const up = await UserPlan.findOne({ where: { userId, isExpired: false }, order: [['id', 'DESC']] });
    if (up && up.gymId) return up.gymId;

    const ubm = await UserGymMapping.findOne({ where: { userId }, order: [['id', 'DESC']] });
    if (ubm && ubm.gymId) return ubm.gymId;

    const owned = await Gym.findOne({ where: { ownerId: userId }, order: [['id', 'DESC']] });
    if (owned) return owned.id;
  } catch (err) {
    console.warn("Could not resolve default user gym ID:", err.message);
  }
  return null;
};

export const register = catchAsyncErrors(async (req, res, next) => {
  const { name, email, password, role } = req.body;
  if (!name || !email || !password || !role) {
    return next(new ErrorHandler("Please enter all fields.", 400));
  }

  const { user, verificationCode, registrationSessionId } = await authService.registerUser(req.body);

  try {
    await sendVerificationCode(verificationCode, email, res, registrationSessionId);
  } catch (error) {
    user.verificationCode = null;
    user.verificationCodeExpire = null;
    await user.save();
    return next(new ErrorHandler("Failed to send verification email.", 500));
  }
});

export const verifyOTP = catchAsyncErrors(async (req, res, next) => {
  const { otp } = req.body;
  const email = req.cookies.email || req.body.email;
  const registrationSessionId = req.cookies.reg_session || req.body.registrationSessionId;

  if (!email || !otp || !registrationSessionId) {
    return next(new ErrorHandler("Required fields are missing.", 400));
  }

  const result = await authService.verifyOTP(email, otp, registrationSessionId);

  if (result.alreadyVerified) {
    return res.status(200).json({ success: true, message: result.message });
  }

  await sendToken(result.user, 200, "Account verified successfully.", res, {
    ipAddress: req.ip,
    userAgent: req.headers['user-agent']
  });
});

export const login = catchAsyncErrors(async (req, res, next) => {
  const { email, password, role, gymId, branchId, consent, forceLogin } = req.body;
  
  if (!email || !password || !role) {
    return next(new ErrorHandler("Please enter all fields.", 400));
  }

  const user = await authService.loginUser(email, password, role);

  // Active Session Detection
  const hasActive = await sessionService.hasActiveSession(user.id, 'User');
  const userConsent = consent === true || consent === 'true' || forceLogin === true || forceLogin === 'true';

  if (hasActive && !userConsent) {
    return res.status(409).json({
      success: false,
      code: "SESSION_ACTIVE",
      requireConsent: true,
      require_consent: true,
      isAlreadyLoggedIn: true,
      message: "You are already logged in on another browser or device. Do you want to log in here?"
    });
  }

  // If active session exists and consent is granted, invalidate previous sessions
  if (hasActive) {
    await sessionService.revokeAllUserSessions(user.id, 'User');
  }

  const effectiveGymId = gymId || await resolveDefaultUserGymId(user.id);

  await sendToken(user, 200, "User login successfully.", res, {
    gymId: effectiveGymId,
    branchId,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
    minimal: true
  });
});

export const googleLogin = catchAsyncErrors(async (req, res, next) => {
  const { token, role, gymId, branchId, consent } = req.body;
  if (!token || !role) return next(new ErrorHandler("either token or role is missing.", 400));
  
  const user = await authService.googleLogin(token, role);

  // Active Session Detection
  const hasActive = await sessionService.hasActiveSession(user.id, 'User');
  const userConsent = consent === true || consent === 'true';

  if (hasActive && !userConsent) {
    return res.status(409).json({
      success: false,
      code: "SESSION_ACTIVE",
      requireConsent: true,
      require_consent: true,
      isAlreadyLoggedIn: true,
      message: "You are already logged in on another browser or device. Do you want to log in here?"
    });
  }

  if (hasActive) {
    await sessionService.revokeAllUserSessions(user.id, 'User');
  }

  const effectiveGymId = gymId || await resolveDefaultUserGymId(user.id);

  await sendToken(user, 200, "Google Login successful", res, {
    gymId: effectiveGymId,
    branchId,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent']
  });
});

export const logout = catchAsyncErrors(async (req, res, next) => {
  if (req.sessionId) {
    await sessionService.revokeSession(req.sessionId);
  }
  
  if (req.user) {
    auditService.log({
      actorUserId: req.user.id,
      action: 'LOGOUT',
      resourceType: 'AUTH_SESSION',
      resourceId: req.sessionId
    });
  }

  res.status(200)
    .cookie("gymshood_token", "", { expires: new Date(0), httpOnly: true })
    .json({ success: true, message: "Logged out successfully." });
});

/**
 * Authorization Context API (GET /api/v1/auth/me and GET /auth/me)
 * Returns authenticated user, active tenant gym, active branch, active subscription,
 * effective role, permissions, dynamic menus, and switcher options.
 */
export const getMe = catchAsyncErrors(async (req, res, next) => {
  const requestedGymId = req.headers['x-gym-id'] || req.query.gymId;
  const requestedBranchId = req.headers['x-branch-id'] || req.query.branchId;

  // Resolve authorization context (using Redis cache)
  const authContext = await masterAuthzService.resolveAuthContext(
    req.user.id,
    requestedGymId,
    requestedBranchId
  );

  res.status(200).json({
    success: true,
    ...authContext
  });
});

/**
 * Switch Active Gym or Branch (POST /api/v1/auth/switch-gym)
 */
export const switchGym = catchAsyncErrors(async (req, res, next) => {
  const { gymId, branchId } = req.body;
  if (!gymId) {
    return next(new ErrorHandler("Target gym ID is required.", 400));
  }

  // Refresh auth context for target gym/branch
  const newAuthContext = await masterAuthzService.resolveAuthContext(
    req.user.id,
    gymId,
    branchId,
    true
  );

  // Issue updated compact JWT token
  const { token, sessionId } = await sessionService.createSession({
    user: req.user,
    gymId,
    branchId,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent']
  });

  res.status(200).json({
    success: true,
    message: `Switched to ${newAuthContext.gym?.name || 'gym'} successfully`,
    token,
    session_id: sessionId,
    authContext: newAuthContext
  });
});

export const getUser = catchAsyncErrors(async (req, res, next) => {
  const user = req.user;
  res.status(200).json({ success: true, user });
});

export const updateUserProfile = catchAsyncErrors(async (req, res, next) => {
  const userId = req.user.id;
  const user = await authService.updateUserProfile(userId, req.body);

  res.status(200).json({
    success: true,
    message: "Profile updated successfully",
    user,
  });
});

export const prepareUserAvatarUpload = catchAsyncErrors(async (req, res, next) => {
  req.uploadFolder = "user";

  let resolvedClientId =
    req.authContext?.company_id ??
    req.gym?.clientId ??
    req.gym?.id ??
    req.user?.companyId ??
    req.user?.clientId ??
    req.headers["x-client-id"] ??
    req.query?.clientId ??
    null;

  if (!resolvedClientId && req.user?.id) {
    const latestPlan = await UserPlan.findOne({
      where: { userId: req.user.id },
      include: [{ model: Gym, as: "gym", attributes: ["id", "clientId"], required: false }],
      order: [["id", "DESC"]],
    }).catch(() => null);

    resolvedClientId =
      latestPlan?.gym?.clientId || latestPlan?.gym?.id || latestPlan?.gymId || null;

    if (!resolvedClientId) {
      const gymId = await resolveDefaultUserGymId(req.user.id);
      if (gymId) {
        const gym = await Gym.findByPk(gymId, { attributes: ["id", "clientId"] }).catch(() => null);
        resolvedClientId = gym?.clientId || gym?.id || gymId;
      }
    }
  }

  if (resolvedClientId !== null && resolvedClientId !== undefined && String(resolvedClientId).trim() !== "") {
    req.uploadClientId = resolvedClientId;
  }

  next();
});

export const uploadUserProfilePicture = catchAsyncErrors(async (req, res, next) => {
  if (!req.file) {
    return next(new ErrorHandler("No profile image uploaded.", 400));
  }

  const uploadsPath = path.join(process.cwd(), "uploads");
  const relativePath = path.relative(uploadsPath, req.file.path).split(path.sep).join("/");
  const fileUrl = `/files/${relativePath}`;
  const profilePicture = { url: fileUrl, public_id: null };

  const user = await authService.updateUserProfile(req.user.id, {
    profile_picture: profilePicture,
  });

  res.status(200).json({
    success: true,
    message: "Profile picture updated successfully",
    url: fileUrl,
    path: relativePath,
    profile_picture: profilePicture,
    user,
  });
});

export const forgotPassword = catchAsyncErrors(async (req, res, next) => {
  if (!req.body.email) return next(new ErrorHandler("Email is required.", 400));

  const user = await authService.forgotPassword(req.body.email);

  res.status(200).json({
    success: true,
    message: `OTP sent to ${user.email} successfully.`,
  });
});

export const verifyResetOTP = catchAsyncErrors(async (req, res, next) => {
  const { email, otp } = req.body;

  if (!email || !otp) {
    return next(new ErrorHandler("Email and OTP are required.", 400));
  }

  const resetSessionId = await authService.verifyResetOTP(email, otp);

  res.status(200).json({
    success: true,
    message: "OTP verified successfully.",
    resetSessionId,
  });
});

export const resetPassword = catchAsyncErrors(async (req, res, next) => {
  const { resetSessionId, password, confirmPassword } = req.body;

  if (!resetSessionId) {
    return next(new ErrorHandler("Reset session ID is required.", 400));
  }

  const user = await authService.resetPassword(resetSessionId, password, confirmPassword);
  
  await sendToken(user, 200, "Password reset successfully. Please log in again.", res);
});

export const updateFcmToken = catchAsyncErrors(async (req, res, next) => {
  const { fcmToken } = req.body;
  if (!fcmToken) {
    return next(new ErrorHandler("FCM token is required.", 400));
  }

  await authService.updateFcmToken(req.user.id, fcmToken);

  res.status(200).json({
    success: true,
    message: "FCM token updated successfully",
  });
});

// ============================================================================
// LOGIN WITH OTP CONTROLLERS
// ============================================================================

export const requestLoginOTP = catchAsyncErrors(async (req, res, next) => {
  const { email, role } = req.body;
  if (!email) {
    return next(new ErrorHandler("Email is required.", 400));
  }

  const result = await authService.requestLoginOTP(email, role);

  res.status(200).json({
    success: true,
    message: `Login OTP sent successfully to ${result.email}`,
    data: result
  });
});

export const loginWithOTP = catchAsyncErrors(async (req, res, next) => {
  const { email, otp, gymId } = req.body;
  if (!email || !otp) {
    return next(new ErrorHandler("Email and OTP are required.", 400));
  }

  const user = await authService.verifyLoginOTP(email, otp);

  // Resolve gym context
  const resolvedGymId = gymId || await resolveDefaultUserGymId(user.id);

  // sendToken automatically invokes sessionService.createSession({ user, ... })
  await sendToken(user, 200, "Logged in successfully with OTP", res, {
    gymId: resolvedGymId,
    ipAddress: req.ip || req.headers['x-forwarded-for'],
    userAgent: req.headers['user-agent']
  });
});

/**
 * Update User Personalized Theme (Color & Mode)
 * PATCH /api/v1/auth/theme or PATCH /api/v1/users/theme
 * Headers: Authorization: Bearer <TOKEN>
 * Body: { themeColor: 'violet', themeMode: 'dark' }
 */
export const updateUserTheme = catchAsyncErrors(async (req, res, next) => {
  const { themeColor, themeMode, theme, mode } = req.body;
  const color = themeColor || theme;
  const tMode = themeMode || mode;

  if (!color && !tMode) {
    return next(new ErrorHandler("Please provide themeColor or themeMode.", 400));
  }

  const updates = {};
  if (color) updates.themeColor = color;
  if (tMode) updates.themeMode = tMode;

  // 1. If Client Company User
  if (req.isClientCompanyUser || req.user?.constructor?.name === 'ClientCompanyUser') {
    const { ClientCompanyUser } = await import('../models/client_hierarchy_schema.js');
    const cUser = await ClientCompanyUser.findByPk(req.user.id);
    if (cUser) {
      if (color) cUser.themeColor = color;
      if (tMode) cUser.themeMode = tMode;
      await cUser.save({ validate: false });
      return res.status(200).json({
        success: true,
        message: "Theme preferences saved successfully.",
        themeColor: cUser.themeColor,
        themeMode: cUser.themeMode
      });
    }
  }

  // 2. Default Unified User / Admin / GymOwner
  const { User } = await import('../models/index.js');
  const user = await User.findByPk(req.user.id);
  if (!user) {
    return next(new ErrorHandler("User not found.", 404));
  }

  if (color) user.themeColor = color;
  if (tMode) user.themeMode = tMode;
  await user.save({ validate: false });

  res.status(200).json({
    success: true,
    message: "Theme preferences saved successfully.",
    themeColor: user.themeColor,
    themeMode: user.themeMode
  });
});

import { ClientCompanyMaster, Client, GymMaster, User, ClientCompanyUser, Gym, AdminPlan } from '../models/index.js';
import { catchAsyncErrors } from '../middlewares/catchAsyncErrors.js';
import ErrorHandler from '../middlewares/errorMiddlewares.js';
import sessionService from '../services/sessionService.js';
import { sequelize } from '../database/db.js';
import bcrypt from 'bcrypt';
import crypto from 'crypto';
import { sendSystemEnvEmail } from '../utils/sendSystemEnvEmail.js';
import { assignPlanToCompany, evaluateCompanySubscription } from '../services/companySubscriptionService.js';

/**
 * Add / Create a new Company
 * POST /api/v1/company or POST /company
 */
export const createCompany = catchAsyncErrors(async (req, res, next) => {
  const {
    client_id,
    name,
    email,
    mobile_no,
    website,
    address,
    smtp_email,
    smtp_password,
    smtp_email_server,
    smtp_port,
    smtp_cc_email,
    enable_ssl,
    verify_ssl,
    cc_to_smtp_email,
    emailserver,
    pagesize,
    mailassignlimit,
    assigntimegap,
    acesstoken,
    sendmailmanualasiign,
    serverkey,
    senderkey,
    companylogo,
    backgroundImage,
    background_image,
    status = 1,
    message,
    is_valid,
    opt,
    has_filter_conversation,
    auto_generate_password = 0,
    admin_change_password = 0,
    admin_reset_password = 0,
    admin_reset_password_days,
    admin_previous_password_reused,
    admin_enable_otp,
    agent_change_password,
    agent_reset_password,
    agent_reset_password_days,
    agent_previous_password_reused,
    agent_enable_otp,
    otp_attempt_count,
    password_sms_api,
    sms_template,
    auto_logout_session_time,
    api_access_token,
    draft_time,
    date_difference = '31',
    allowSelfServicePortal = 0,
    client_portal_domains,
    hide_captcha,
    bannerJson,
    // Master user details provided with company creation
    userName,
    username,
    userLoginId,
    login_id,
    userEmail,
    userPassword,
    password,
    userPhone,
    phone
  } = req.body;

  if (!name) {
    return next(new ErrorHandler("Company name is required.", 400));
  }

  const created_by = req.user?.email || req.user?.name || req.body.created_by || 'admin';
  const created_date = new Date();

  // Create Company in transaction
  const result = await sequelize.transaction(async (t) => {
    const company = await ClientCompanyMaster.create({
      client_id: client_id || null,
      name: name.trim(),
      email: email ? email.trim() : null,
      mobile_no: mobile_no || null,
      website: website || null,
      address: address || null,
      smtp_email: smtp_email || null,
      smtp_password: smtp_password || null,
      smtp_email_server: smtp_email_server || null,
      smtp_port: smtp_port || null,
      smtp_cc_email: smtp_cc_email || null,
      enable_ssl: enable_ssl !== undefined ? enable_ssl : null,
      verify_ssl: verify_ssl !== undefined ? verify_ssl : null,
      cc_to_smtp_email: cc_to_smtp_email !== undefined ? cc_to_smtp_email : null,
      emailserver: emailserver || null,
      pagesize: pagesize || null,
      mailassignlimit: mailassignlimit || null,
      assigntimegap: assigntimegap || null,
      acesstoken: acesstoken || null,
      sendmailmanualasiign: sendmailmanualasiign !== undefined ? sendmailmanualasiign : null,
      serverkey: serverkey || null,
      senderkey: senderkey || null,
      companylogo: companylogo || null,
      backgroundImage: backgroundImage || background_image || null,
      created_by,
      created_date,
      status: status !== undefined ? status : 1,
      message: message || null,
      is_valid: is_valid !== undefined ? is_valid : null,
      opt: opt || null,
      has_filter_conversation: has_filter_conversation !== undefined ? has_filter_conversation : null,
      auto_generate_password,
      admin_change_password,
      admin_reset_password,
      admin_reset_password_days: admin_reset_password_days || null,
      admin_previous_password_reused: admin_previous_password_reused !== undefined ? admin_previous_password_reused : null,
      admin_enable_otp: admin_enable_otp !== undefined ? admin_enable_otp : null,
      agent_change_password: agent_change_password !== undefined ? agent_change_password : null,
      agent_reset_password: agent_reset_password !== undefined ? agent_reset_password : null,
      agent_reset_password_days: agent_reset_password_days || null,
      agent_previous_password_reused: agent_previous_password_reused !== undefined ? agent_previous_password_reused : null,
      agent_enable_otp: agent_enable_otp !== undefined ? agent_enable_otp : null,
      otp_attempt_count: otp_attempt_count || null,
      password_sms_api: password_sms_api || null,
      sms_template: sms_template || null,
      auto_logout_session_time: auto_logout_session_time || null,
      api_access_token: api_access_token || null,
      draft_time: draft_time || null,
      date_difference: date_difference || '31',
      allowSelfServicePortal,
      client_portal_domains: client_portal_domains || null,
      hide_captcha: hide_captcha !== undefined ? hide_captcha : null,
      bannerJson: bannerJson || null
    }, { transaction: t });

    // Auto-create company's first master user
    const resolvedEmail = (userEmail || email || '').trim().toLowerCase() || `admin@company${company.id}.com`;
    const resolvedPassword = password || userPassword || 'Company@123';
    const resolvedName = (userName || name || 'Company Admin').trim();
    const resolvedLoginId = (login_id || userLoginId || resolvedEmail).trim();
    const resolvedUsername = (username || resolvedEmail.split('@')[0]).trim();
    const resolvedPhone = phone || userPhone || mobile_no || null;

    let masterUser = null;
    const existingUser = await ClientCompanyUser.findOne({
      where: { email: resolvedEmail },
      transaction: t
    });

    if (!existingUser) {
      masterUser = await ClientCompanyUser.create({
        companyId: company.id,
        groupId: null,
        managerId: null,
        name: resolvedName,
        username: resolvedUsername,
        loginId: resolvedLoginId,
        email: resolvedEmail,
        password: resolvedPassword,
        phone: resolvedPhone,
        isCompanyOwner: true,
        status: true,
        isActive: true,
        crUsr: req.user?.id || null
      }, { transaction: t });
    }

    // Auto-create/sync Gym facility record for this Company (Company = Gym)
    const existingGym = await Gym.findByPk(company.id, { transaction: t });
    if (!existingGym) {
      const legacyOwnerUser =
        (await User.findOne({ where: { email: resolvedEmail }, attributes: ['id'], transaction: t })) ||
        (await User.findOne({ order: [['id', 'ASC']], attributes: ['id'], transaction: t }));
      if (legacyOwnerUser) {
        await Gym.create({
          id: company.id,
          name: company.name,
          contactEmail: company.email || resolvedEmail,
          phone: company.mobile_no || resolvedPhone || '9999999999',
          address: company.address || 'Main Branch',
          latitude: 28.6139,
          longitude: 77.2090,
          capacity: 100,
          openTime: '06:00',
          closeTime: '22:00',
          ownerId: legacyOwnerUser.id,
          clientId: null,
          isVerified: true,
          subscriptionStatus: 'active',
          status: 'open'
        }, { transaction: t });
      }
    }

    return { company, masterUser };
  });

  const selectedPlanId = req.body.plan_id || req.body.current_plan_id || null;
  let subscriptionResult = null;
  if (selectedPlanId) {
    subscriptionResult = await assignPlanToCompany({
      companyId: result.company.id,
      planId: Number(selectedPlanId),
      billingMode: req.body.billing_mode || 'trial',
      cycles: req.body.cycles || 1,
      manualDiscount: req.body.manual_discount || 0,
      paymentMode: req.body.payment_mode || 'cash',
      amountPaid: req.body.amount_paid,
      referenceNo: req.body.reference_no || null,
      notes: req.body.subscription_notes || 'Assigned at company onboarding',
      syncRights: req.body.sync_rights !== false,
      adminId: req.user?.id || null,
      adminLabel: req.user?.email || req.user?.name || 'Admin'
    });
  }

  const freshCompany = selectedPlanId ? await ClientCompanyMaster.findByPk(result.company.id) : result.company;

  const responseData = {
    success: true,
    message: "Company and master user created successfully.",
    company: freshCompany,
    subscription: subscriptionResult?.evaluation || null
  };

  if (result.masterUser) {
    const userJson = result.masterUser.toJSON();
    delete userJson.password;
    responseData.masterUser = userJson;
  }

  res.status(201).json(responseData);
});

/**
 * Get all Companies
 * GET /api/v1/company or GET /company
 */
export const getAllCompanies = catchAsyncErrors(async (req, res, next) => {
  const { client_id, status } = req.query;
  const where = {};

  if (client_id) where.client_id = client_id;
  if (status !== undefined) where.status = status;

  const companies = await ClientCompanyMaster.findAll({
    where,
    include: [
      {
        model: AdminPlan,
        as: 'currentPlan',
        attributes: ['id', 'code', 'name', 'price', 'duration', 'billingCycle', 'taxPercent', 'graceDays'],
        required: false
      }
    ],
    order: [['id', 'DESC']]
  });

  const now = new Date();
  const msPerDay = 1000 * 60 * 60 * 24;
  const enriched = companies.map((c) => {
    const json = c.toJSON();
    const exp = json.subscription_expiry_date ? new Date(json.subscription_expiry_date) : null;
    const grace = json.grace_until ? new Date(json.grace_until) : null;
    let effectiveStatus = json.subscription_status || 'active';
    let daysRemaining = null;
    if (json.status === 0 || json.status === false || effectiveStatus === 'suspended') {
      effectiveStatus = 'suspended';
    } else if (exp) {
      if (now <= exp) {
        daysRemaining = Math.max(0, Math.ceil((exp.getTime() - now.getTime()) / msPerDay));
      } else if (grace && now <= grace) {
        effectiveStatus = 'grace';
        daysRemaining = 0;
      } else {
        effectiveStatus = 'expired';
        daysRemaining = -Math.max(1, Math.ceil((now.getTime() - exp.getTime()) / msPerDay));
      }
    }
    return {
      ...json,
      effectiveSubscriptionStatus: effectiveStatus,
      daysRemaining
    };
  });

  res.status(200).json({
    success: true,
    count: enriched.length,
    companies: enriched
  });
});

/**
 * Get Company By ID
 * GET /api/v1/company/:id
 */
export const getCompanyById = catchAsyncErrors(async (req, res, next) => {
  const { id } = req.params;
  const company = await ClientCompanyMaster.findByPk(id, {
    include: [
      {
        model: AdminPlan,
        as: 'currentPlan',
        attributes: ['id', 'code', 'name', 'price', 'duration', 'billingCycle', 'taxPercent', 'graceDays'],
        required: false
      }
    ]
  });

  if (!company) {
    return next(new ErrorHandler(`Company with ID ${id} not found.`, 404));
  }

  const subscription = await evaluateCompanySubscription(company);

  res.status(200).json({
    success: true,
    company: {
      ...company.toJSON(),
      subscription
    }
  });
});

/**
 * Update Company Details
 * PUT /api/v1/company/:id
 */
export const updateCompany = catchAsyncErrors(async (req, res, next) => {
  const { id } = req.params;
  const company = await ClientCompanyMaster.findByPk(id);

  if (!company) {
    return next(new ErrorHandler(`Company with ID ${id} not found.`, 404));
  }

  const modified_by = req.user?.email || req.user?.name || req.body.modified_by || 'admin';
  const modified_date = new Date();

  await company.update({
    ...req.body,
    modified_by,
    modified_date
  });

  res.status(200).json({
    success: true,
    message: "Company updated successfully.",
    company
  });
});

/**
 * Delete Company
 * DELETE /api/v1/company/:id
 */
export const deleteCompany = catchAsyncErrors(async (req, res, next) => {
  const { id } = req.params;
  const company = await ClientCompanyMaster.findByPk(id);

  if (!company) {
    return next(new ErrorHandler(`Company with ID ${id} not found.`, 404));
  }

  await company.destroy();

  res.status(200).json({
    success: true,
    message: "Company deleted successfully."
  });
});

/**
 * Company Partner / GymOwner Login API
 * POST /api/v1/company/login or POST /company/login
 * Body: { email, password, gymId, branchId }
 */
export const companyLogin = catchAsyncErrors(async (req, res, next) => {
  const { email, password, gymId, branchId } = req.body;

  if (!email || !password) {
    return next(new ErrorHandler("Please enter company email and password.", 400));
  }

  const normalizedEmail = email.trim().toLowerCase();

  // 1. First check if this is a Company User (client_company_user)
  const companyUser = await ClientCompanyUser.findOne({
    where: sequelize.where(
      sequelize.fn('LOWER', sequelize.col('email')),
      normalizedEmail
    )
  });

  if (companyUser) {
    const isUserActive = companyUser.status !== false && companyUser.isActive !== false;
    if (!isUserActive) {
      return next(new ErrorHandler("Your company account is inactive. Please contact your company administrator.", 403));
    }

    const isMatch = await bcrypt.compare(password, companyUser.password);
    if (!isMatch) {
      return next(new ErrorHandler("Invalid email or password.", 401));
    }

    const company = await ClientCompanyMaster.findByPk(companyUser.companyId);

    const cookieExpireDays = parseInt(process.env.COOKIE_EXPIRE || '7', 10);
    const { token, sessionId } = await sessionService.createSession({
      user: {
        id: companyUser.id,
        authz_version: 1
      },
      userType: 'CompanyUser',
      gymId: gymId || companyUser.companyId,
      branchId: branchId || null,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
      expiresInDays: cookieExpireDays
    });

    const cookieOptions = {
      expires: new Date(Date.now() + cookieExpireDays * 24 * 60 * 60 * 1000),
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
    };

    const userData = companyUser.toJSON ? companyUser.toJSON() : { ...companyUser };
    delete userData.password;

    return res.status(200)
      .cookie("gymshood_token", token, cookieOptions)
      .json({
        success: true,
        message: "Company user logged in successfully.",
        role: companyUser.isCompanyOwner ? "CompanyOwner" : "CompanyUser",
        userType: "CompanyUser",
        token,
        session_id: sessionId,
        user: userData,
        company
      });
  }

  // 2. Otherwise locate primary company record (for GymOwner / Partner login)
  const company = await ClientCompanyMaster.findOne({
    where: sequelize.where(
      sequelize.fn('LOWER', sequelize.col('email')),
      normalizedEmail
    )
  });

  if (!company) {
    return next(new ErrorHandler("No company or user found registered with this email.", 404));
  }

  // 2. Resolve linked gym partner / GymOwner user
  let partnerUser = null;

  if (company.client_id) {
    const client = await Client.findByPk(company.client_id);
    if (client && client.ownerId) {
      partnerUser = await User.findByPk(client.ownerId);
    }
    if (!partnerUser) {
      const gymMaster = await GymMaster.findByPk(company.client_id);
      if (gymMaster && gymMaster.ownerId) {
        partnerUser = await User.findByPk(gymMaster.ownerId);
      }
    }
    if (!partnerUser) {
      const directUser = await User.findByPk(company.client_id);
      if (directUser) {
        partnerUser = directUser;
      }
    }
  }

  if (!partnerUser) {
    partnerUser = await User.findOne({
      where: {
        email: normalizedEmail,
        role: 'GymOwner'
      }
    });
  }

  if (!partnerUser) {
    partnerUser = await User.findOne({
      where: { email: normalizedEmail }
    });
  }

  if (!partnerUser) {
    return next(new ErrorHandler("No gym partner or owner account is associated with this company.", 404));
  }

  // 3. Verify password
  const isMatch = await partnerUser.comparePassword(password);
  if (!isMatch) {
    return next(new ErrorHandler("Invalid email or password.", 401));
  }

  // Active Session Detection
  const hasActive = await sessionService.hasActiveSession(partnerUser.id, 'User');
  const userConsent = req.body.consent === true || req.body.consent === 'true';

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
    await sessionService.revokeAllUserSessions(partnerUser.id, 'User');
  }

  // 4. Ensure partner role is GymOwner
  if (partnerUser.role !== 'GymOwner') {
    partnerUser.role = 'GymOwner';
    await partnerUser.save();
  }

  // 5. Create GymOwner session with warm Redis context
  const cookieExpireDays = parseInt(process.env.COOKIE_EXPIRE || '7', 10);
  const { token, sessionId } = await sessionService.createSession({
    user: partnerUser,
    userType: 'User',
    gymId: gymId || null,
    branchId: branchId || null,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
    expiresInDays: cookieExpireDays
  });

  const cookieOptions = {
    expires: new Date(Date.now() + cookieExpireDays * 24 * 60 * 60 * 1000),
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
  };

  const userData = partnerUser.toJSON ? partnerUser.toJSON() : { ...partnerUser };
  delete userData.password;
  delete userData.tempPassword;
  delete userData.resetPasswordToken;
  delete userData.verificationCode;

  res.status(200)
    .cookie("gymshood_token", token, cookieOptions)
    .json({
      success: true,
      message: "Gym partner logged in successfully via company email.",
      role: "GymOwner",
      token,
      session_id: sessionId,
      user: userData,
      company
    });
});

/**
 * Company / Client Partner Forgot Password (Request OTP via .env SMTP)
 * POST /api/v1/company/password/forgot or POST /company/password/forgot
 * Body: { email }
 */
export const forgotCompanyPassword = catchAsyncErrors(async (req, res, next) => {
  const { email } = req.body;
  if (!email) {
    return next(new ErrorHandler("Company email is required.", 400));
  }

  const normalizedEmail = email.trim().toLowerCase();

  // 1. Check if this is a company user (client_company_user)
  const companyUser = await ClientCompanyUser.findOne({
    where: sequelize.where(
      sequelize.fn('LOWER', sequelize.col('email')),
      normalizedEmail
    )
  });

  if (companyUser) {
    const company = await ClientCompanyMaster.findByPk(companyUser.companyId);
    const companyName = company?.name || "Company Portal";

    const resetOTP = Math.floor(100000 + Math.random() * 900000);
    companyUser.resetPasswordOtp = resetOTP;
    companyUser.resetPasswordOtpExpire = new Date(Date.now() + 15 * 60 * 1000);
    await companyUser.save({ validate: false });

    const emailHtml = `
      <div style="font-family: Arial, sans-serif; max-width: 500px; margin: auto; padding: 25px; border: 1px solid #e2e8f0; border-radius: 12px; background-color: #ffffff; text-align: center; box-shadow: 0 4px 12px rgba(0,0,0,0.06);">
        <h2 style="color: #0f172a; margin-bottom: 8px;">Company User Password Reset</h2>
        <p style="font-size: 14px; color: #64748b; margin-top: 0;">For <strong>${companyName}</strong></p>
        
        <p style="font-size: 15px; color: #334155;">Use the One-Time Password (OTP) below to reset your password:</p>
        
        <div style="font-size: 30px; font-weight: bold; letter-spacing: 5px; color: #f97316; padding: 14px 24px; border: 2px dashed #f97316; display: inline-block; margin: 18px 0; border-radius: 8px; background-color: #fff7ed;">
          ${resetOTP}
        </div>
        
        <p style="font-size: 13px; color: #64748b;">This OTP is valid for 15 minutes. Please do not share it with anyone.</p>
        <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 20px 0;">
        <p style="font-size: 12px; color: #94a3b8;">Sent securely by AI Gym OS Platform System Mailer</p>
      </div>
    `;

    await sendSystemEnvEmail({
      to: companyUser.email,
      subject: `🔐 Reset Password OTP for ${companyName} - AI Gym OS`,
      html: emailHtml
    });

    return res.status(200).json({
      success: true,
      message: `Password reset OTP has been sent to ${companyUser.email} via platform system mailer.`
    });
  }

  // 2. Otherwise locate company
  const company = await ClientCompanyMaster.findOne({
    where: sequelize.where(
      sequelize.fn('LOWER', sequelize.col('email')),
      normalizedEmail
    )
  });

  if (!company) {
    return next(new ErrorHandler("No company found registered with this email.", 404));
  }

  // 2. Locate associated owner/admin user
  let partnerUser = null;
  if (company.client_id) {
    const client = await Client.findByPk(company.client_id);
    if (client && client.ownerId) partnerUser = await User.findByPk(client.ownerId);
    if (!partnerUser) {
      const gymMaster = await GymMaster.findByPk(company.client_id);
      if (gymMaster && gymMaster.ownerId) partnerUser = await User.findByPk(gymMaster.ownerId);
    }
    if (!partnerUser) partnerUser = await User.findByPk(company.client_id);
  }

  if (!partnerUser) {
    partnerUser = await User.findOne({ where: { email: normalizedEmail, role: 'GymOwner' } });
  }
  if (!partnerUser) {
    partnerUser = await User.findOne({ where: { email: normalizedEmail } });
  }

  if (!partnerUser) {
    return next(new ErrorHandler("No administrative user account linked with this company.", 404));
  }

  // 3. Generate 6-digit OTP
  const resetOTP = Math.floor(100000 + Math.random() * 900000);
  partnerUser.resetPasswordOTP = resetOTP;
  partnerUser.resetPasswordOTPExpire = new Date(Date.now() + 15 * 60 * 1000);
  await partnerUser.save({ validate: false });

  // 4. Send email strictly via system .env email account
  const emailHtml = `
    <div style="font-family: Arial, sans-serif; max-width: 500px; margin: auto; padding: 25px; border: 1px solid #e2e8f0; border-radius: 12px; background-color: #ffffff; text-align: center; box-shadow: 0 4px 12px rgba(0,0,0,0.06);">
      <h2 style="color: #0f172a; margin-bottom: 8px;">Company Password Reset</h2>
      <p style="font-size: 14px; color: #64748b; margin-top: 0;">For <strong>${company.name}</strong></p>
      
      <p style="font-size: 15px; color: #334155;">Use the One-Time Password (OTP) below to reset your company administration password:</p>
      
      <div style="font-size: 30px; font-weight: bold; letter-spacing: 5px; color: #f97316; padding: 14px 24px; border: 2px dashed #f97316; display: inline-block; margin: 18px 0; border-radius: 8px; background-color: #fff7ed;">
        ${resetOTP}
      </div>
      
      <p style="font-size: 13px; color: #64748b;">This OTP is valid for 15 minutes. Please do not share it with anyone.</p>
      <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 20px 0;">
      <p style="font-size: 12px; color: #94a3b8;">Sent securely by AI Gym OS Platform System Mailer</p>
    </div>
  `;

  await sendSystemEnvEmail({
    to: partnerUser.email,
    subject: `🔐 Reset Password OTP for ${company.name} - AI Gym OS`,
    html: emailHtml
  });

  res.status(200).json({
    success: true,
    message: `Password reset OTP has been sent to ${partnerUser.email} via platform system mailer.`
  });
});

/**
 * Company / Client Partner Verify Reset OTP
 * POST /api/v1/company/password/verify-otp or POST /company/password/verify-otp
 * Body: { email, otp }
 */
export const verifyCompanyResetOTP = catchAsyncErrors(async (req, res, next) => {
  const { email, otp } = req.body;
  if (!email || !otp) {
    return next(new ErrorHandler("Company email and OTP are required.", 400));
  }

  const normalizedEmail = email.trim().toLowerCase();

  // 1. Check company user (client_company_user)
  const companyUser = await ClientCompanyUser.findOne({
    where: sequelize.where(
      sequelize.fn('LOWER', sequelize.col('email')),
      normalizedEmail
    )
  });

  if (companyUser) {
    if (!companyUser.resetPasswordOtp) {
      return next(new ErrorHandler("No active reset request found for this email.", 400));
    }

    if (companyUser.resetPasswordOtp !== Number(otp)) {
      return next(new ErrorHandler("Invalid OTP.", 400));
    }

    if (new Date(companyUser.resetPasswordOtpExpire).getTime() < Date.now()) {
      return next(new ErrorHandler("OTP has expired. Please request a new one.", 400));
    }

    const resetSessionId = crypto.randomUUID();
    companyUser.resetSessionId = resetSessionId;
    companyUser.resetSessionExpire = new Date(Date.now() + 15 * 60 * 1000);
    companyUser.resetPasswordOtp = null;
    companyUser.resetPasswordOtpExpire = null;
    await companyUser.save({ validate: false });

    return res.status(200).json({
      success: true,
      message: "OTP verified successfully.",
      resetSessionId
    });
  }

  // 2. Otherwise check partner user
  const user = await User.findOne({
    where: { email: normalizedEmail }
  });

  if (!user || !user.resetPasswordOTP) {
    return next(new ErrorHandler("No active reset request found for this email.", 400));
  }

  if (user.resetPasswordOTP !== Number(otp)) {
    return next(new ErrorHandler("Invalid OTP.", 400));
  }

  if (new Date(user.resetPasswordOTPExpire).getTime() < Date.now()) {
    return next(new ErrorHandler("OTP has expired. Please request a new one.", 400));
  }

  const resetSessionId = crypto.randomUUID();
  user.resetPasswordSessionId = resetSessionId;
  user.resetPasswordSessionExpire = new Date(Date.now() + 15 * 60 * 1000);
  user.resetPasswordOTP = null;
  user.resetPasswordOTPExpire = null;
  await user.save({ validate: false });

  res.status(200).json({
    success: true,
    message: "OTP verified successfully.",
    resetSessionId
  });
});

/**
 * Company / Client Partner Reset Password (using resetSessionId)
 * PUT /api/v1/company/password/reset or PUT /company/password/reset
 * Body: { resetSessionId, newPassword, confirmPassword }
 */
export const resetCompanyPassword = catchAsyncErrors(async (req, res, next) => {
  const { resetSessionId, newPassword, confirmPassword } = req.body;

  if (!resetSessionId || !newPassword) {
    return next(new ErrorHandler("Reset session ID and new password are required.", 400));
  }

  if (confirmPassword && newPassword !== confirmPassword) {
    return next(new ErrorHandler("Passwords do not match.", 400));
  }

  if (newPassword.length < 6 || newPassword.length > 25) {
    return next(new ErrorHandler("Password must be between 6 and 25 characters.", 400));
  }

  // Check company user
  const companyUser = await ClientCompanyUser.findOne({
    where: { resetSessionId }
  });

  if (companyUser) {
    if (new Date(companyUser.resetSessionExpire).getTime() < Date.now()) {
      return next(new ErrorHandler("Reset session has expired. Please request a new OTP.", 400));
    }

    companyUser.password = await bcrypt.hash(newPassword, 10);
    companyUser.resetSessionId = null;
    companyUser.resetSessionExpire = null;
    await companyUser.save({ validate: false });

    return res.status(200).json({
      success: true,
      message: "Company password updated successfully. Please log in with your new password."
    });
  }

  // Check partner user
  const user = await User.findOne({
    where: { resetPasswordSessionId }
  });

  if (!user) {
    return next(new ErrorHandler("Invalid or expired reset session.", 400));
  }

  if (new Date(user.resetPasswordSessionExpire).getTime() < Date.now()) {
    return next(new ErrorHandler("Reset session has expired. Please request a new OTP.", 400));
  }

  // Update password
  user.password = await bcrypt.hash(newPassword, 10);
  user.resetPasswordSessionId = null;
  user.resetPasswordSessionExpire = null;
  user.resetPasswordToken = null;
  user.resetPasswordExpire = null;
  await user.save();

  res.status(200).json({
    success: true,
    message: "Company administration password updated successfully. Please log in with your new password."
  });
});

/**
 * Company / Client Partner Update Password (Logged-in Authenticated User)
 * PUT /api/v1/company/password/update or PUT /company/password/update
 * Headers: Authorization: Bearer <TOKEN>
 * Body: { oldPassword, newPassword, confirmPassword }
 */
export const updateCompanyPassword = catchAsyncErrors(async (req, res, next) => {
  const { oldPassword, newPassword, confirmPassword } = req.body;

  if (!oldPassword || !newPassword) {
    return next(new ErrorHandler("Please provide current password and new password.", 400));
  }

  if (confirmPassword && newPassword !== confirmPassword) {
    return next(new ErrorHandler("New passwords do not match.", 400));
  }

  if (newPassword.length < 6 || newPassword.length > 25) {
    return next(new ErrorHandler("Password must be between 6 and 25 characters.", 400));
  }

  const user = await User.findByPk(req.user.id);
  if (!user) {
    return next(new ErrorHandler("User not found.", 404));
  }

  const isMatch = await user.comparePassword(oldPassword);
  if (!isMatch) {
    return next(new ErrorHandler("Current password is incorrect.", 400));
  }

  if (oldPassword === newPassword) {
    return next(new ErrorHandler("New password cannot be the same as the current password.", 400));
  }

  user.password = await bcrypt.hash(newPassword, 10);
  await user.save();

  res.status(200).json({
    success: true,
    message: "Company password changed successfully."
  });
});

/**
 * Company Partner Request Login OTP (Uses Platform .env Email Account)
 * POST /api/v1/company/login/otp/request or POST /company/login/otp/request
 * Body: { email }
 */
export const requestCompanyLoginOTP = catchAsyncErrors(async (req, res, next) => {
  const { email } = req.body;
  if (!email) {
    return next(new ErrorHandler("Company email is required.", 400));
  }

  const normalizedEmail = email.trim().toLowerCase();

  // 1. First check if this is a company user (client_company_user)
  const companyUser = await ClientCompanyUser.findOne({
    where: sequelize.where(
      sequelize.fn('LOWER', sequelize.col('email')),
      normalizedEmail
    )
  });

  if (companyUser) {
    const isUserActive = companyUser.status !== false && companyUser.isActive !== false;
    if (!isUserActive) {
      return next(new ErrorHandler("Your company account is inactive. Please contact your company administrator.", 403));
    }

    const company = await ClientCompanyMaster.findByPk(companyUser.companyId);
    const companyName = company?.name || "Company Portal";

    const loginOTP = Math.floor(100000 + Math.random() * 900000);
    companyUser.loginOtp = loginOTP;
    companyUser.loginOtpExpire = new Date(Date.now() + 10 * 60 * 1000);
    await companyUser.save({ validate: false });

    const emailHtml = `
      <div style="font-family: Arial, sans-serif; max-width: 500px; margin: auto; padding: 25px; border: 1px solid #e2e8f0; border-radius: 12px; background-color: #ffffff; text-align: center; box-shadow: 0 4px 12px rgba(0,0,0,0.06);">
        <h2 style="color: #0f172a; margin-bottom: 8px;">Company User Login OTP</h2>
        <p style="font-size: 14px; color: #64748b; margin-top: 0;">For <strong>${companyName}</strong></p>
        
        <p style="font-size: 15px; color: #334155;">Use the One-Time Password (OTP) below to securely log in to your account:</p>
        
        <div style="font-size: 30px; font-weight: bold; letter-spacing: 5px; color: #f97316; padding: 14px 24px; border: 2px dashed #f97316; display: inline-block; margin: 18px 0; border-radius: 8px; background-color: #fff7ed;">
          ${loginOTP}
        </div>
        
        <p style="font-size: 13px; color: #64748b;">This OTP is valid for 10 minutes. Please do not share it with anyone.</p>
        <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 20px 0;">
        <p style="font-size: 12px; color: #94a3b8;">Sent securely by AI Gym OS Platform System Mailer</p>
      </div>
    `;

    await sendSystemEnvEmail({
      to: companyUser.email,
      subject: `🔑 Login OTP for ${companyName} - AI Gym OS`,
      html: emailHtml
    });

    return res.status(200).json({
      success: true,
      message: `Login OTP sent successfully to ${companyUser.email} via platform system mailer.`,
      data: {
        email: companyUser.email,
        companyName,
        expiresIn: "10 minutes"
      }
    });
  }

  // 2. Otherwise locate primary company record
  const company = await ClientCompanyMaster.findOne({
    where: sequelize.where(
      sequelize.fn('LOWER', sequelize.col('email')),
      normalizedEmail
    )
  });

  if (!company) {
    return next(new ErrorHandler("No company found registered with this email.", 404));
  }

  // 2. Locate associated owner/admin user
  let partnerUser = null;
  if (company.client_id) {
    const client = await Client.findByPk(company.client_id);
    if (client && client.ownerId) partnerUser = await User.findByPk(client.ownerId);
    if (!partnerUser) {
      const gymMaster = await GymMaster.findByPk(company.client_id);
      if (gymMaster && gymMaster.ownerId) partnerUser = await User.findByPk(gymMaster.ownerId);
    }
    if (!partnerUser) partnerUser = await User.findByPk(company.client_id);
  }

  if (!partnerUser) {
    partnerUser = await User.findOne({ where: { email: normalizedEmail, role: 'GymOwner' } });
  }
  if (!partnerUser) {
    partnerUser = await User.findOne({ where: { email: normalizedEmail } });
  }

  if (!partnerUser) {
    return next(new ErrorHandler("No administrative user account linked with this company.", 404));
  }

  // 3. Generate 6-digit OTP
  const loginOTP = Math.floor(100000 + Math.random() * 900000);
  partnerUser.loginOTP = loginOTP;
  partnerUser.loginOTPExpire = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes
  await partnerUser.save({ validate: false });

  // 4. Send email strictly using system .env email
  const emailHtml = `
    <div style="font-family: Arial, sans-serif; max-width: 500px; margin: auto; padding: 25px; border: 1px solid #e2e8f0; border-radius: 12px; background-color: #ffffff; text-align: center; box-shadow: 0 4px 12px rgba(0,0,0,0.06);">
      <h2 style="color: #0f172a; margin-bottom: 8px;">Company Login OTP</h2>
      <p style="font-size: 14px; color: #64748b; margin-top: 0;">For <strong>${company.name}</strong></p>
      
      <p style="font-size: 15px; color: #334155;">Use the One-Time Password (OTP) below to securely log in to your company dashboard:</p>
      
      <div style="font-size: 30px; font-weight: bold; letter-spacing: 5px; color: #f97316; padding: 14px 24px; border: 2px dashed #f97316; display: inline-block; margin: 18px 0; border-radius: 8px; background-color: #fff7ed;">
        ${loginOTP}
      </div>
      
      <p style="font-size: 13px; color: #64748b;">This OTP is valid for 10 minutes. Please do not share it with anyone.</p>
      <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 20px 0;">
      <p style="font-size: 12px; color: #94a3b8;">Sent securely by AI Gym OS Platform System Mailer</p>
    </div>
  `;

  await sendSystemEnvEmail({
    to: partnerUser.email,
    subject: `🔑 Login OTP for ${company.name} - AI Gym OS`,
    html: emailHtml
  });

  res.status(200).json({
    success: true,
    message: `Login OTP sent successfully to ${partnerUser.email} via platform system mailer.`,
    data: {
      email: partnerUser.email,
      companyName: company.name,
      expiresIn: "10 minutes"
    }
  });
});

/**
 * Company Partner Verify Login OTP & Authenticate
 * POST /api/v1/company/login/otp/verify or POST /company/login-with-otp
 * Body: { email, otp, gymId, branchId }
 */
export const companyLoginWithOTP = catchAsyncErrors(async (req, res, next) => {
  const { email, otp, gymId, branchId } = req.body;
  if (!email || !otp) {
    return next(new ErrorHandler("Company email and OTP are required.", 400));
  }

  const normalizedEmail = email.trim().toLowerCase();

  // 1. First check if this is a company user (client_company_user)
  const companyUser = await ClientCompanyUser.findOne({
    where: sequelize.where(
      sequelize.fn('LOWER', sequelize.col('email')),
      normalizedEmail
    )
  });

  if (companyUser) {
    const isUserActive = companyUser.status !== false && companyUser.isActive !== false;
    if (!isUserActive) {
      return next(new ErrorHandler("Your company account is inactive. Please contact your company administrator.", 403));
    }

    if (!companyUser.loginOtp) {
      return next(new ErrorHandler("No login OTP requested. Please request an OTP first.", 400));
    }

    if (String(companyUser.loginOtp).trim() !== String(otp).trim()) {
      return next(new ErrorHandler("Invalid OTP.", 400));
    }

    if (new Date(companyUser.loginOtpExpire).getTime() < Date.now()) {
      return next(new ErrorHandler("Login OTP has expired. Please request a new one.", 400));
    }

    // Clear OTP upon success
    companyUser.loginOtp = null;
    companyUser.loginOtpExpire = null;
    await companyUser.save({ validate: false });

    const company = await ClientCompanyMaster.findByPk(companyUser.companyId);

    const cookieExpireDays = parseInt(process.env.COOKIE_EXPIRE || '7', 10);
    const { token, sessionId } = await sessionService.createSession({
      user: {
        id: companyUser.id,
        authz_version: 1
      },
      userType: 'CompanyUser',
      gymId: gymId || companyUser.companyId,
      branchId: branchId || null,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
      expiresInDays: cookieExpireDays
    });

    const cookieOptions = {
      expires: new Date(Date.now() + cookieExpireDays * 24 * 60 * 60 * 1000),
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
    };

    const userData = companyUser.toJSON ? companyUser.toJSON() : { ...companyUser };
    delete userData.password;

    return res.status(200)
      .cookie("gymshood_token", token, cookieOptions)
      .json({
        success: true,
        message: "Company user logged in successfully with OTP.",
        role: companyUser.isCompanyOwner ? "CompanyOwner" : "CompanyUser",
        userType: "CompanyUser",
        token,
        session_id: sessionId,
        user: userData,
        company
      });
  }

  // 2. Otherwise locate primary company record
  const company = await ClientCompanyMaster.findOne({
    where: sequelize.where(
      sequelize.fn('LOWER', sequelize.col('email')),
      normalizedEmail
    )
  });

  if (!company) {
    return next(new ErrorHandler("No company found registered with this email.", 404));
  }

  // 2. Locate associated owner/admin user
  let partnerUser = null;
  if (company.client_id) {
    const client = await Client.findByPk(company.client_id);
    if (client && client.ownerId) partnerUser = await User.findByPk(client.ownerId);
    if (!partnerUser) {
      const gymMaster = await GymMaster.findByPk(company.client_id);
      if (gymMaster && gymMaster.ownerId) partnerUser = await User.findByPk(gymMaster.ownerId);
    }
    if (!partnerUser) partnerUser = await User.findByPk(company.client_id);
  }

  if (!partnerUser) {
    partnerUser = await User.findOne({ where: { email: normalizedEmail, role: 'GymOwner' } });
  }
  if (!partnerUser) {
    partnerUser = await User.findOne({ where: { email: normalizedEmail } });
  }

  if (!partnerUser || !partnerUser.loginOTP) {
    return next(new ErrorHandler("No login OTP requested. Please request an OTP first.", 400));
  }

  // 3. Verify OTP & expiry
  if (partnerUser.loginOTP !== Number(otp)) {
    return next(new ErrorHandler("Invalid OTP.", 400));
  }

  if (new Date(partnerUser.loginOTPExpire).getTime() < Date.now()) {
    return next(new ErrorHandler("Login OTP has expired. Please request a new one.", 400));
  }

  // Clear OTP upon success
  partnerUser.loginOTP = null;
  partnerUser.loginOTPExpire = null;

  if (partnerUser.role !== 'GymOwner') {
    partnerUser.role = 'GymOwner';
  }
  await partnerUser.save({ validate: false });

  // 4. Create unified session
  const cookieExpireDays = parseInt(process.env.COOKIE_EXPIRE || '7', 10);
  const { token, sessionId } = await sessionService.createSession({
    user: partnerUser,
    userType: 'User',
    gymId: gymId || company.id || null,
    branchId: branchId || null,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
    expiresInDays: cookieExpireDays
  });

  const cookieOptions = {
    expires: new Date(Date.now() + cookieExpireDays * 24 * 60 * 60 * 1000),
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
  };

  const userData = partnerUser.toJSON ? partnerUser.toJSON() : { ...partnerUser };
  delete userData.password;
  delete userData.tempPassword;
  delete userData.resetPasswordToken;
  delete userData.verificationCode;

  res.status(200)
    .cookie("gymshood_token", token, cookieOptions)
    .json({
      success: true,
      message: "Company partner logged in successfully with OTP.",
      role: "GymOwner",
      token,
      session_id: sessionId,
      user: userData,
      company
    });
});


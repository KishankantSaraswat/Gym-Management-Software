import nodemailer from "nodemailer";
import { ClientCompanyMaster } from "../models/client_company_schema.js";
import { sequelize } from "../database/db.js";

/**
 * Resolves the company ID for a user or recipient email.
 * Checks user_plans or gym ownership or defaults to active primary company.
 */
export const resolveCompanyForUser = async (userId, userEmail, explicitCompanyId = null) => {
  if (explicitCompanyId) {
    const comp = await ClientCompanyMaster.findByPk(explicitCompanyId);
    if (comp && comp.smtp_email && comp.smtp_password) return comp;
  }

  // 1. If user ID is available, check user's gym in user_plans
  if (userId) {
    try {
      const [userPlans] = await sequelize.query(
        `SELECT "gymId" FROM user_plans WHERE "userId" = :userId ORDER BY id DESC LIMIT 1`,
        { replacements: { userId } }
      );
      if (userPlans && userPlans.length > 0 && userPlans[0].gymId) {
        const comp = await ClientCompanyMaster.findByPk(userPlans[0].gymId);
        if (comp && comp.smtp_email && comp.smtp_password) return comp;
      }
    } catch (e) {
      // ignore
    }
  }

  // 2. Check if user is a GymOwner whose gym maps to client_company_master
  if (userEmail) {
    try {
      const comp = await ClientCompanyMaster.findOne({
        where: sequelize.where(
          sequelize.fn('LOWER', sequelize.col('email')),
          userEmail.trim().toLowerCase()
        )
      });
      if (comp && comp.smtp_email && comp.smtp_password) return comp;
    } catch (e) {
      // ignore
    }
  }

  // 3. Fallback: Find first active company with configured SMTP (e.g. ID 2)
  const defaultCompany = await ClientCompanyMaster.findOne({
    where: {
      status: 1
    },
    order: [
      [sequelize.literal(`CASE WHEN smtp_email IS NOT NULL AND smtp_password IS NOT NULL THEN 0 ELSE 1 END`), 'ASC'],
      ['id', 'ASC']
    ]
  });

  return defaultCompany;
};

/**
 * Sends an email using SMTP configuration from client_company_master table.
 * If company SMTP is not configured, gracefully falls back to system .env SMTP.
 */
export const sendCompanyEmail = async ({
  companyId = null,
  userId = null,
  to,
  subject,
  html,
  message = null // alias for html
}) => {
  const content = html || message;
  const company = await resolveCompanyForUser(userId, to, companyId);

  let transporter;
  let fromAddress;
  let companyName = company?.name || "AI Gym OS";

  if (company && company.smtp_email && company.smtp_password) {
    const port = parseInt(company.smtp_port || "587");
    const isSecure = port === 465 || company.enable_ssl === 1 && port === 465;

    transporter = nodemailer.createTransport({
      host: company.smtp_email_server || "smtp.gmail.com",
      port: port,
      secure: isSecure,
      auth: {
        user: company.smtp_email,
        pass: company.smtp_password.trim(),
      },
      tls: {
        rejectUnauthorized: company.verify_ssl === 1,
      },
    });

    fromAddress = `"${company.name || 'GymHood'}" <${company.smtp_email}>`;
    console.log(`📧 [Company SMTP] Dispatching email via Company: ${company.name} (${company.smtp_email}) -> ${to}`);
  } else {
    // System fallback
    console.log(`⚠️ [Company SMTP] No company SMTP found. Falling back to system SMTP (.env) for ${to}`);
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || "smtp.gmail.com",
      port: parseInt(process.env.SMTP_PORT || "587"),
      secure: parseInt(process.env.SMTP_PORT) === 465,
      auth: {
        user: process.env.SMTP_USER || process.env.SMTP_MAIL,
        pass: (process.env.SMTP_PASSWORD || "").trim(),
      },
      tls: {
        rejectUnauthorized: false
      }
    });
    fromAddress = process.env.SMTP_USER || process.env.SMTP_MAIL || "no-reply@gymhood.com";
  }

  const mailOptions = {
    from: fromAddress,
    to,
    subject,
    html: content,
  };

  if (company?.smtp_cc_email) {
    mailOptions.cc = company.smtp_cc_email;
  }

  try {
    const info = await transporter.sendMail(mailOptions);
    console.log(`✅ [Email Sent] Successfully delivered to ${to} (MessageId: ${info.messageId})`);
    return { success: true, messageId: info.messageId, companyName };
  } catch (error) {
    console.error(`❌ [Email Error] Failed sending email to ${to}:`, error.message);
    throw error;
  }
};


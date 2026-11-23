import nodemailer from "nodemailer";

/**
 * Dispatches an email strictly using the system .env SMTP configuration.
 * Used for platform admin, client onboarding, and company-level account recovery.
 */
export const sendSystemEnvEmail = async ({ to, subject, html, message = null }) => {
  const content = html || message;

  const smtpHost = process.env.SMTP_HOST || "smtp.gmail.com";
  const smtpPort = parseInt(process.env.SMTP_PORT || "587", 10);
  const smtpUser = (process.env.SMTP_USER || process.env.SMTP_MAIL || "").trim();
  const smtpPassword = (process.env.SMTP_PASSWORD || "").trim();
  const isSecure = smtpPort === 465;

  const transporter = nodemailer.createTransport({
    host: smtpHost,
    port: smtpPort,
    secure: isSecure,
    auth: {
      user: smtpUser,
      pass: smtpPassword,
    },
    tls: {
      rejectUnauthorized: false
    }
  });

  const mailOptions = {
    from: `"AI Gym OS Platform" <${smtpUser}>`,
    to,
    subject,
    html: content,
  };

  try {
    console.log(`📧 [Platform .env SMTP] Dispatching email to: ${to} (Host: ${smtpHost}, User: ${smtpUser})`);
    const info = await transporter.sendMail(mailOptions);
    console.log(`✅ [Platform .env SMTP] Email delivered to ${to} (MessageId: ${info.messageId})`);
    return { success: true, messageId: info.messageId };
  } catch (error) {
    console.error(`❌ [Platform .env SMTP Error] Failed sending email to ${to}:`, error.message);
    throw error;
  }
};


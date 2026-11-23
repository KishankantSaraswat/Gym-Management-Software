import { sendCompanyEmail } from "./sendCompanyEmail.js";

/**
 * Universal email dispatcher: Uses Company SMTP from client_company_master table,
 * with fallback to system .env SMTP.
 */
export const sendEmail = async ({ to, subject, message, html, companyId = null, userId = null }) => {
    return await sendCompanyEmail({
        companyId,
        userId,
        to,
        subject,
        html: html || message
    });
};

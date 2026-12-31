import { SITE } from "@/config/seo";

export type ApplicationOtpEmail = Readonly<{
  subject: "CyberNet Careers | Verify Your Email";
  text: string;
  html: string;
}>;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function buildApplicationOtpEmail(
  validatedFullName: string,
  otp: string,
  expiryMinutes: number,
): ApplicationOtpEmail {
  if (!/^\d{6}$/.test(otp)) throw new TypeError("Application verification OTP must be six digits.");
  if (!Number.isInteger(expiryMinutes) || expiryMinutes < 1 || expiryMinutes > 60) {
    throw new RangeError("Application verification OTP expiry must be between 1 and 60 minutes.");
  }

  const normalizedName = validatedFullName
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const firstName = normalizedName.split(" ", 1)[0]?.slice(0, 80) || "there";
  const safeFirstName = escapeHtml(firstName);
  const safeOtp = escapeHtml(otp);
  const expiry = `${expiryMinutes} minutes`;
  const preheader = `Your secure email verification code is valid for ${expiry}.`;
  const year = new Date().getFullYear();
  const logoUrl = `${SITE.url}/logos/CompanyLogo.png`;

  const digits = [...safeOtp].map((digit) => `
    <td width="48" height="56" align="center" valign="middle" style="width:48px;height:56px;border:1px solid #bfdbfe;border-radius:10px;background-color:#ffffff;color:#123fae;font-family:Arial,Helvetica,sans-serif;font-size:28px;font-weight:700;line-height:56px;">
      ${digit}
    </td>
  `).join('<td width="7" style="width:7px;font-size:0;line-height:0;">&nbsp;</td>');

  const text = [
    preheader,
    "",
    `Hello ${firstName},`,
    "",
    "Enter this secure code to verify your email address:",
    "",
    otp,
    "",
    `This code is valid for ${expiry}.`,
    "Never share this code. CyberNet Careers will not ask you to disclose it. If you did not request it, you can ignore this email.",
    "",
    "Regards,",
    "CyberNet Careers Team",
    SITE.url,
    "Automated security email. Please do not reply.",
    `© ${year} CyberNet Careers. All rights reserved.`,
  ].join("\n");

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta name="color-scheme" content="light">
    <title>Verify Your Email | CyberNet Careers</title>
  </head>
  <body style="margin:0;padding:0;background-color:#f1f6ff;color:#0f172a;font-family:Arial,Helvetica,sans-serif;">
    <div style="display:none!important;visibility:hidden;opacity:0;color:transparent;height:0;width:0;overflow:hidden;mso-hide:all;">${escapeHtml(preheader)}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background-color:#f1f6ff;">
      <tr>
        <td align="center" style="padding:28px 12px;">
          <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;border:1px solid #dbe5f3;border-radius:18px;background-color:#ffffff;">
            <tr>
              <td align="center" style="padding:25px 24px 21px;border-bottom:1px solid #e8eef8;">
                <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                  <tr>
                    <td width="48" valign="middle" style="width:48px;padding-right:11px;">
                      <img src="${logoUrl}" width="44" height="44" alt="CyberNet Technology logo" style="display:block;width:44px;height:44px;object-fit:contain;border:0;">
                    </td>
                    <td valign="middle" style="font-family:Arial,Helvetica,sans-serif;text-align:left;">
                      <div style="font-size:18px;font-weight:700;line-height:24px;color:#0f172a;">CyberNet Careers</div>
                      <div style="font-size:11px;font-weight:600;line-height:17px;letter-spacing:1.1px;text-transform:uppercase;color:#52627a;">CyberNet Technology</div>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:30px 26px 10px;">
                <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 auto 14px;">
                  <tr>
                    <td width="44" height="44" align="center" valign="middle" style="width:44px;height:44px;border:1px solid #bfdbfe;border-radius:22px;background-color:#eff6ff;color:#1748bd;font-family:Arial,Helvetica,sans-serif;font-size:23px;font-weight:700;line-height:44px;">&#10003;</td>
                  </tr>
                </table>
                <div style="font-size:10px;font-weight:700;line-height:16px;letter-spacing:1.6px;text-transform:uppercase;color:#1748bd;">Secure email verification</div>
                <h1 style="margin:8px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:26px;font-weight:700;line-height:34px;color:#0f172a;">Verify Your Email</h1>
                <p style="margin:16px 0 0;font-size:15px;line-height:24px;color:#334155;">Hello ${safeFirstName},</p>
                <p style="margin:5px 0 0;font-size:14px;line-height:22px;color:#52627a;">Use this secure code to verify your email address.</p>
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:19px 18px 0;">
                <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 auto;border-collapse:separate;">
                  <tr>${digits}</tr>
                </table>
                <p style="margin:12px 0 0;font-size:12px;line-height:18px;color:#52627a;">Enter the six digits above on the application page.</p>
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:14px 24px 0;">
                <p style="margin:0;font-size:14px;line-height:22px;color:#334155;">This code is valid for <strong style="color:#123fae;">${expiry}</strong>.</p>
              </td>
            </tr>
            <tr>
              <td style="padding:20px 26px 0;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border:1px solid #dbeafe;border-radius:12px;background-color:#f5f9ff;">
                  <tr>
                    <td style="padding:14px 16px;font-size:13px;line-height:20px;color:#334155;">
                      <strong style="color:#0f172a;">Security reminder</strong><br>
                      Never share this code. CyberNet Careers will not ask you to disclose it. If you did not request it, you can ignore this email.
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:22px 26px 25px;font-size:14px;line-height:22px;color:#334155;">
                Regards,<br>
                <strong style="color:#0f172a;">CyberNet Careers Team</strong>
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:17px 18px;border-top:1px solid #e8eef8;background-color:#f8fafc;font-size:11px;line-height:18px;color:#52627a;">
                <a href="${SITE.url}" style="color:#1748bd;text-decoration:underline;">www.cncareers.me</a><br>
                Automated security email. Please do not reply.<br>
                &copy; ${year} CyberNet Careers. All rights reserved.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject: "CyberNet Careers | Verify Your Email", text, html };
}

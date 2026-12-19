import nodemailer from "nodemailer";

const user = process.env.SMTP_USER;
const pass = process.env.SMTP_PASS;

const service = process.env.SMTP_SERVICE || "gmail"; // gmail preset is fine
export const transporter = nodemailer.createTransport({ service, auth: { user, pass } });

export interface ExpiryReminderEmailItem {
  name: string;
  brand?: string | null;
  quantity: number;
  expiryDate: Date;
  daysUntil: number;
}

export async function sendVerificationEmail(to: string, name: string, code: string) {
  const from = process.env.SMTP_FROM || user!;
  const appName = "Dexio";
  const html = `
    <div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif; max-width:520px; margin:auto;">
      <h2>Verify your ${appName} account</h2>
      <p>Hi ${name || "there"}, use this code (expires in <b>15 minutes</b>):</p>
      <div style="font-size:28px; letter-spacing:6px; font-weight:700; padding:12px 0;">${code}</div>
    </div>`;
  const text = `Your ${appName} verification code: ${code} (expires in 15 minutes)`;
  return transporter.sendMail({ from, to, subject: `${appName} verification code`, text, html });
}

export async function sendExpiryReminderEmail(
  to: string,
  name: string,
  items: ExpiryReminderEmailItem[],
  options?: { householdName?: string }
) {
  if (!items.length) return;
  const from = process.env.SMTP_FROM || user!;
  const appName = "Dexio";
  const householdName = options?.householdName;
  const locale = process.env.EMAIL_LOCALE || "en-US";
  const dateFormatter = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
  const sorted = [...items].sort(
    (a, b) => a.expiryDate.getTime() - b.expiryDate.getTime()
  );
  const htmlRows = sorted
    .map(({ name: itemName, brand, quantity, expiryDate, daysUntil }) => {
      const formattedDate = dateFormatter.format(expiryDate);
      const absDays = Math.abs(daysUntil);
      const dayLabel =
        daysUntil < 0
          ? `${absDays} day${absDays === 1 ? "" : "s"} overdue`
          : daysUntil === 0
          ? "expires today"
          : `in ${daysUntil} day${daysUntil === 1 ? "" : "s"}`;
      const brandLabel = brand
        ? `<span style="color:#555">${brand}</span>`
        : "";
      return `
        <tr>
          <td style="padding:8px 12px; border-bottom:1px solid #eee;">
            <div style="font-weight:600;">${itemName}</div>
            ${brandLabel}
          </td>
          <td style="padding:8px 12px; border-bottom:1px solid #eee; text-align:center;">${quantity}</td>
          <td style="padding:8px 12px; border-bottom:1px solid #eee;">${formattedDate}</td>
          <td style="padding:8px 12px; border-bottom:1px solid #eee;">${dayLabel}</td>
        </tr>`;
    })
    .join("");
  const textLines = sorted.map(({ name: itemName, brand, quantity, expiryDate, daysUntil }) => {
    const formattedDate = dateFormatter.format(expiryDate);
    const absDays = Math.abs(daysUntil);
    const relative =
      daysUntil < 0
        ? `${absDays} day${absDays === 1 ? "" : "s"} overdue`
        : daysUntil === 0
        ? "expires today"
        : `in ${daysUntil} day${daysUntil === 1 ? "" : "s"}`;
    const brandLabel = brand ? ` (${brand})` : "";
    return `- ${itemName}${brandLabel} | qty: ${quantity} | ${formattedDate} (${relative})`;
  });
  const greetingName = name || "there";
  const householdLine = householdName ? ` in ${householdName}` : "";
  const html = `
    <div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif; max-width:560px; margin:auto; color:#222;">
      <h2 style="margin-bottom:16px;">${appName} - Expiration Reminder</h2>
      <p>Hi ${greetingName}, the following items are expiring soon${householdLine}:</p>
      <table style="width:100%; border-collapse:collapse; font-size:14px;">
        <thead>
          <tr style="text-align:left; background:#f7f7f7; color:#111;">
            <th style="padding:8px 12px;">Item</th>
            <th style="padding:8px 12px; text-align:center;">Quantity</th>
            <th style="padding:8px 12px;">Expires On</th>
            <th style="padding:8px 12px;">Time Left</th>
          </tr>
        </thead>
        <tbody>
          ${htmlRows}
        </tbody>
      </table>
      <p style="margin-top:16px;">Open the Dexio app to review your inventory and decide what to do next.</p>
    </div>`;
  const text = `Hi ${greetingName},\n\nThese items are expiring soon${householdLine}:\n${textLines.join(
    "\n"
  )}\n\nOpen the Dexio app to review your inventory and take action.`;
  const subject = householdName
    ? `${appName} | Expiration reminder (${householdName})`
    : `${appName} | Expiration reminder`;
  return transporter.sendMail({ from, to, subject, text, html });
}

export async function sendPasswordResetEmail(to: string, name: string, code: string) {
  const from = process.env.SMTP_FROM || user!;
  const appName = "Dexio";
  const html = `
    <div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif; max-width:520px; margin:auto;">
      <h2>Reset your ${appName} password</h2>
      <p>Hi ${name || "there"}, enter this code in the app (expires in <b>15 minutes</b>):</p>
      <div style="font-size:28px; letter-spacing:6px; font-weight:700; padding:12px 0;">${code}</div>
      <p>If you didn't request this, you can ignore this email.</p>
    </div>`;
  const text = `Your ${appName} reset code: ${code} (expires in 15 minutes)`;
  return transporter.sendMail({ from, to, subject: `${appName} password reset`, text, html });
}

export interface HouseholdInviteEmailParams {
  toEmail: string;
  creatorName: string;
  householdName: string;
  code: string;
  expiresMinutes?: number;
}

export async function sendHouseholdInviteEmail({
  toEmail,
  creatorName,
  householdName,
  code,
  expiresMinutes = 15,
}: HouseholdInviteEmailParams) {
  const from = process.env.SMTP_FROM || user!;
  const appName = "Dexio";
  const safeCreator = creatorName || "a Dexio member";
  const safeHousehold = householdName || "Dexio household";
  const html = `
    <div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif; max-width:520px; margin:auto;">
      <h2>${safeCreator} invited you to ${safeHousehold}</h2>
      <p>Enter this code in the Dexio app within <b>${expiresMinutes} minutes</b> to join their household:</p>
      <div style="font-size:28px; letter-spacing:6px; font-weight:700; padding:12px 0;">${code}</div>
      <p>If you weren't expecting this invitation, you can ignore this email.</p>
    </div>`;
  const text = `${safeCreator} invited you to ${safeHousehold} on ${appName}. Use this code within ${expiresMinutes} minutes: ${code}`;
  const subject = `${appName} invite code`;
  console.log(
    `[mailer] Household invite email -> ${toEmail} | creator=${safeCreator} | household=${safeHousehold} | code=${code} | expiresIn=${expiresMinutes}m`
  );
  return transporter.sendMail({ from, to: toEmail, subject, text, html });
}

import "server-only";
import nodemailer from "nodemailer";
import { createLogger } from "@ominiflow/shared";

const log = createLogger("web.mail");
let transport: nodemailer.Transporter | null = null;

export const appUrl = () => (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");

/**
 * Sends via SMTP_URL when configured. Without SMTP the message (including its link) is
 * written to the server log so self-hosted / development setups still work.
 */
export async function sendMail(to: string, subject: string, text: string) {
  if (!process.env.SMTP_URL) {
    log.info("email (SMTP_URL not set — logged instead of sent)", { to, subject, text });
    return { delivered: false };
  }
  transport ??= nodemailer.createTransport(process.env.SMTP_URL);
  await transport.sendMail({ from: process.env.EMAIL_FROM ?? "OminiFlow AI <no-reply@localhost>", to, subject, text });
  return { delivered: true };
}

export const emails = {
  verify: (name: string, token: string) => ({
    subject: "Verify your OminiFlow AI email",
    text: `Hi ${name},\n\nConfirm your email address:\n${appUrl()}/verify-email?token=${token}\n\nThis link expires in 24 hours.`,
  }),
  reset: (name: string, token: string) => ({
    subject: "Reset your OminiFlow AI password",
    text: `Hi ${name},\n\nReset your password:\n${appUrl()}/reset-password?token=${token}\n\nThis link expires in 1 hour. If you didn't ask for this, ignore this email.`,
  }),
  invite: (workspace: string, inviter: string, token: string) => ({
    subject: `${inviter} invited you to ${workspace} on OminiFlow AI`,
    text: `${inviter} invited you to join the "${workspace}" workspace.\n\nAccept: ${appUrl()}/invite/${token}\n\nThis invitation expires in 7 days.`,
  }),
};

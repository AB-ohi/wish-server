import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { Router } from "express";
import nodemailer from "nodemailer";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { env } from "../config/env.js";
import { PlanEmailVerification } from "../models/PlanEmailVerification.js";

const router = Router();
const sendLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 3,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_request, response) => response.status(429).json({ error: { code: "OTP_RATE_LIMITED", message: "Too many code requests. Try again later." } }),
});
const verifyLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_request, response) => response.status(429).json({ error: { code: "OTP_RATE_LIMITED", message: "Too many code attempts. Try again later." } }),
});
const sendSchema = z.object({
  email: z.email().max(254).transform((value) => value.trim().toLowerCase()),
  turnstileToken: z.string().min(1).max(2048),
});
const verifySchema = z.object({
  email: z.email().max(254).transform((value) => value.trim().toLowerCase()),
  verificationId: z.string().regex(/^[a-f0-9]{48}$/),
  code: z.string().regex(/^\d{6}$/),
});
const TEST_TURNSTILE_SECRET = "1x0000000000000000000000000000000AA";
const OTP_TTL_MS = 10 * 60 * 1000;
const RESEND_DELAY_MS = 60 * 1000;
const EMAIL_WINDOW_MS = 60 * 60 * 1000;
const MAX_SENDS_PER_EMAIL = 3;
const MAX_CODE_ATTEMPTS = 5;

function hashCode(email, code) {
  return createHmac("sha256", env.JWT_ACCESS_SECRET).update(`${email}:${code}`).digest();
}

async function validateTurnstile(token, request) {
  const secret = env.TURNSTILE_SECRET_KEY || (env.NODE_ENV === "development" ? TEST_TURNSTILE_SECRET : "");
  if (!secret) return { configured: false, success: false };
  const body = new URLSearchParams({ secret, response: token });
  if (request.ip) body.set("remoteip", request.ip);
  try {
    const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(5000),
    });
    const result = await response.json().catch(() => ({}));
    return { configured: true, success: response.ok && result.success === true };
  } catch {
    return { configured: true, success: false };
  }
}

async function sendCodeEmail(email, code) {
  if (!env.GMAIL_SMTP_USER || !env.GMAIL_APP_PASSWORD) return false;
  const transporter = nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user: env.GMAIL_SMTP_USER, pass: env.GMAIL_APP_PASSWORD.replace(/\s/g, "") },
  });
  const text = [
    "WISH · PLANNER",
    "Verify your email",
    "Enter this code on the Wish planner to continue:",
    `  ${code}`,
    "This code expires in 10 minutes and can only be used once.",
    "If you did not request this code, you can safely ignore this email.",
  ].join("\n\n");
  const html = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
  <body style="margin:0;padding:0;background:#f6f2ef;font-family:Arial,Helvetica,sans-serif;color:#342725">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0">Your Wish plan verification code is ready. It expires in 10 minutes.</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f6f2ef;padding:32px 12px">
      <tr><td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px">
          <tr><td style="padding:0 0 18px;text-align:center">
            <span style="font-family:Georgia,serif;font-size:30px;font-weight:bold;letter-spacing:-1px;color:#342725">wish<span style="color:#a95f65">.</span></span>
            <div style="margin-top:5px;font-size:10px;font-weight:bold;letter-spacing:2px;color:#938780">WEDDING PLANNER</div>
          </td></tr>
          <tr><td style="padding:34px 32px 30px;background:#ffffff;border:1px solid #eee5df;border-radius:18px">
            <div style="font-size:10px;font-weight:bold;letter-spacing:1.8px;color:#a95f65">PLAN EMAIL VERIFICATION</div>
            <h1 style="margin:12px 0 10px;font-family:Georgia,serif;font-size:28px;line-height:1.25;font-weight:normal;color:#342725">Your day starts with a little check.</h1>
            <p style="margin:0;font-size:15px;line-height:1.7;color:#756b65">Enter this one-time code on the Wish planner to verify your email and continue with your plan.</p>
            <div style="margin:25px 0 20px;padding:20px 12px;text-align:center;background:#fbf6f3;border:1px solid #f0e3dd;border-radius:12px">
              <div style="margin-bottom:8px;font-size:10px;font-weight:bold;letter-spacing:1.8px;color:#948780">YOUR VERIFICATION CODE</div>
              <div style="font-family:Arial,Helvetica,sans-serif;font-size:34px;line-height:1.2;font-weight:bold;letter-spacing:9px;color:#a95f65">${code}</div>
            </div>
            <p style="margin:0;font-size:13px;line-height:1.7;color:#756b65"><strong style="color:#514541">This code expires in 10 minutes</strong> and can only be used once.</p>
            <p style="margin:15px 0 0;font-size:12px;line-height:1.7;color:#938780">If you did not request this code, you can safely ignore this email. Your plan will not be submitted without verification.</p>
          </td></tr>
          <tr><td style="padding:18px 12px 0;text-align:center;font-size:11px;line-height:1.6;color:#a09890">A little help for your forever kind of day.<br>Wish Wedding Planner</td></tr>
        </table>
      </td></tr>
    </table>
  </body>
</html>`;
  try {
    await transporter.sendMail({
      from: `Wish <${env.GMAIL_SMTP_USER}>`,
      to: email,
      subject: "Your Wish plan verification code",
      text,
      html,
    });
  } finally {
    transporter.close();
  }
  return true;
}

router.post("/email/send", sendLimit, async (request, response) => {
  const parsed = sendSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: { code: "INVALID_EMAIL_VERIFICATION", message: "Enter a valid email and complete the bot check." } });
  if (!env.GMAIL_SMTP_USER || !env.GMAIL_APP_PASSWORD) {
    return response.status(503).json({ error: { code: "EMAIL_DELIVERY_NOT_CONFIGURED", message: "Email verification is not configured yet." } });
  }

  const turnstile = await validateTurnstile(parsed.data.turnstileToken, request);
  if (!turnstile.configured) return response.status(503).json({ error: { code: "TURNSTILE_NOT_CONFIGURED", message: "Bot verification is not configured yet." } });
  if (!turnstile.success) return response.status(400).json({ error: { code: "BOT_CHECK_FAILED", message: "Complete the bot check and try again." } });

  const now = new Date();
  let verification = await PlanEmailVerification.findOne({ email: parsed.data.email });
  if (verification && now - verification.lastSentAt < RESEND_DELAY_MS) {
    return response.status(429).json({ error: { code: "OTP_RESEND_WAIT", message: "Wait a minute before requesting another code." } });
  }
  if (verification && now - verification.windowStartedAt < EMAIL_WINDOW_MS && verification.sendCount >= MAX_SENDS_PER_EMAIL) {
    return response.status(429).json({ error: { code: "OTP_EMAIL_RATE_LIMITED", message: "Too many codes were sent to this email. Try again later." } });
  }

  const code = String(randomInt(100000, 1000000));
  const challengeId = randomBytes(24).toString("hex");
  const sameWindow = verification && now - verification.windowStartedAt < EMAIL_WINDOW_MS;
  if (!verification) verification = new PlanEmailVerification({ email: parsed.data.email });
  verification.challengeId = challengeId;
  verification.codeHash = hashCode(parsed.data.email, code).toString("hex");
  verification.expiresAt = new Date(now.getTime() + OTP_TTL_MS);
  verification.attempts = 0;
  verification.verifiedAt = null;
  verification.consumedAt = null;
  verification.lastSentAt = now;
  verification.windowStartedAt = sameWindow ? verification.windowStartedAt : now;
  verification.sendCount = sameWindow ? verification.sendCount + 1 : 1;
  await verification.save();

  try {
    await sendCodeEmail(parsed.data.email, code);
  } catch {
    verification.expiresAt = new Date();
    await verification.save();
    return response.status(502).json({ error: { code: "EMAIL_DELIVERY_FAILED", message: "Could not send the verification email. Try again later." } });
  }
  return response.json({ verificationId: challengeId, expiresInSeconds: OTP_TTL_MS / 1000 });
});

router.post("/email/verify", verifyLimit, async (request, response) => {
  const parsed = verifySchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: { code: "INVALID_EMAIL_CODE", message: "Enter the six-digit code from your email." } });
  const verification = await PlanEmailVerification.findOne({
    email: parsed.data.email,
    challengeId: parsed.data.verificationId,
    expiresAt: { $gt: new Date() },
    consumedAt: null,
  }).select("+codeHash");
  if (!verification) return response.status(400).json({ error: { code: "EMAIL_CODE_EXPIRED", message: "That code expired. Request a new one." } });
  if (verification.verifiedAt) return response.json({ verified: true, verificationId: verification.challengeId });
  if (verification.attempts >= MAX_CODE_ATTEMPTS) return response.status(429).json({ error: { code: "EMAIL_CODE_ATTEMPTS_EXCEEDED", message: "Too many incorrect codes. Request a new one." } });

  const expected = Buffer.from(verification.codeHash, "hex");
  const submitted = hashCode(parsed.data.email, parsed.data.code);
  if (expected.length !== submitted.length || !timingSafeEqual(expected, submitted)) {
    verification.attempts += 1;
    await verification.save();
    return response.status(400).json({ error: { code: "EMAIL_CODE_INCORRECT", message: "That code is incorrect. Check it and try again." } });
  }
  verification.verifiedAt = new Date();
  await verification.save();
  return response.json({ verified: true, verificationId: verification.challengeId });
});

export default router;

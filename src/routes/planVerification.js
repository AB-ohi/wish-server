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
  await transporter.sendMail({
    from: `Wish <${env.GMAIL_SMTP_USER}>`,
    to: email,
    subject: "Your Wish plan verification code",
    text: `Your Wish verification code is ${code}. It expires in 10 minutes. If you did not request this code, you can ignore this email.`,
    html: `<div style="font-family:Arial,sans-serif;color:#342725;max-width:520px;margin:auto"><p style="font-size:13px;color:#8b7d77">WISH PLAN VERIFICATION</p><h1 style="font-size:24px">Verify your email</h1><p>Enter this code to continue submitting your plan:</p><p style="font-size:32px;font-weight:700;letter-spacing:8px;color:#a95f65">${code}</p><p style="font-size:13px;color:#83766f">This code expires in 10 minutes. If you did not request it, ignore this email.</p></div>`,
  });
  transporter.close();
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

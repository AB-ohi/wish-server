import "dotenv/config";
import { z } from "zod";

const optionalEnv = z.preprocess((value) => value === "" ? undefined : value, z.string().trim().min(1).optional());

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CLIENT_ORIGIN: z.string().min(1).default("http://localhost:3000"),
  MONGODB_URI: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_ACCESS_TTL: z.string().default("15m"),
  CLOUDINARY_CLOUD_NAME: optionalEnv,
  CLOUDINARY_API_KEY: optionalEnv,
  CLOUDINARY_API_SECRET: optionalEnv,
  TURNSTILE_SECRET_KEY: optionalEnv,
  GMAIL_SMTP_USER: optionalEnv,
  GMAIL_APP_PASSWORD: optionalEnv,
  BUSINESS_TIME_ZONE: z.string().default("Asia/Dhaka"),
  TRUST_PROXY: z.enum(["true", "false"]).default("false"),
  ADMIN_EMAIL: z.email().optional(),
  ADMIN_PASSWORD: z.string().min(12).optional(),
});

export const env = envSchema.parse(process.env);
export const allowedOrigins = env.CLIENT_ORIGIN.split(",").map((origin) => origin.trim()).filter(Boolean);
export const trustProxy = env.TRUST_PROXY === "true";

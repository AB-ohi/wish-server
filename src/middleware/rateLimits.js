import { rateLimit } from "express-rate-limit";

const standardOptions = {
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_request, response) => {
    response.status(429).json({ error: { code: "RATE_LIMITED", message: "Too many requests. Please try again later." } });
  },
};

export const loginRateLimit = rateLimit({
  ...standardOptions,
  windowMs: 15 * 60 * 1000,
  limit: 5,
  message: "Too many login attempts.",
});

export const planRequestRateLimit = rateLimit({
  ...standardOptions,
  windowMs: 60 * 60 * 1000,
  limit: 8,
  message: "Too many plan requests.",
});

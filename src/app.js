import express from "express";
import cors from "cors";
import helmet from "helmet";
import mongoose from "mongoose";
import { fileURLToPath } from "node:url";
import { allowedOrigins, trustProxy } from "./config/env.js";
import authRoutes from "./routes/auth.js";
import planRequestRoutes from "./routes/planRequests.js";
import planVerificationRoutes from "./routes/planVerification.js";
import customerAccountRoutes from "./routes/customerAccounts.js";
import adminUserRoutes from "./routes/adminUsers.js";
import adminCustomerRoutes from "./routes/adminCustomers.js";
import catalogRoutes from "./routes/catalog.js";
import publicCatalogRoutes from "./routes/publicCatalog.js";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", trustProxy ? 1 : false);

  app.use(helmet());
  app.use(cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
      const error = new Error("Origin is not allowed.");
      error.statusCode = 403;
      return callback(error);
    },
    methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
    credentials: false,
    maxAge: 600,
  }));
  app.use(express.json({ limit: "64kb", strict: true }));
  app.use("/uploads", express.static(fileURLToPath(new URL("../uploads/", import.meta.url)), { dotfiles: "deny", index: false, maxAge: "7d" }));

  app.get("/api/health", (_request, response) => {
    const connected = mongoose.connection.readyState === 1;
    return response.status(connected ? 200 : 503).json({ status: connected ? "ok" : "database-unavailable" });
  });
  app.use("/api/auth", authRoutes);
  app.use("/api/admin/users", adminUserRoutes);
  app.use("/api/admin/customers", adminCustomerRoutes);
  app.use("/api/admin/catalog", catalogRoutes);
  app.use("/api/catalog", publicCatalogRoutes);
  app.use("/api/plan-requests", planRequestRoutes);
  app.use("/api/plan-verification", planVerificationRoutes);
  app.use("/api/customer-accounts", customerAccountRoutes);

  app.use((_request, response) => {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "The requested API route was not found." } });
  });

  app.use((error, _request, response, _next) => {
    if (error?.type === "entity.too.large") {
      return response.status(413).json({ error: { code: "PAYLOAD_TOO_LARGE", message: "The request is too large." } });
    }
    const statusCode = Number.isInteger(error?.statusCode) ? error.statusCode : 500;
    if (statusCode >= 500) console.error("Unhandled API error", error?.name ?? "Error");
    return response.status(statusCode).json({
      error: {
        code: statusCode >= 500 ? "INTERNAL_ERROR" : "REQUEST_REJECTED",
        message: statusCode >= 500 ? "The request could not be completed." : error.message,
      },
    });
  });

  return app;
}
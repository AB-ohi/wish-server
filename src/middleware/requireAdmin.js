import jwt from "jsonwebtoken";
import { AdminUser } from "../models/AdminUser.js";
import { env } from "../config/env.js";

export async function requireTeamUser(request, response, next) {
  const authorization = request.get("authorization") ?? "";
  const [scheme, token] = authorization.split(" ");

  if (scheme !== "Bearer" || !token) {
    return response.status(401).json({ error: { code: "AUTH_REQUIRED", message: "Team access is required." } });
  }

  try {
    const payload = jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: ["HS256"] });
    const user = await AdminUser.findById(payload.sub).select("role active email").lean();
    if (!user || !user.active || !["admin", "manager", "staff"].includes(user.role)) {
      return response.status(401).json({ error: { code: "AUTH_INVALID", message: "The team session is not valid." } });
    }
    request.admin = { id: String(user._id), email: user.email, role: user.role };
    return next();
  } catch {
    return response.status(401).json({ error: { code: "AUTH_INVALID", message: "The team session is not valid." } });
  }
}

export async function requireAdmin(request, response, next) {
  await requireTeamUser(request, response, (error) => {
    if (error) return next(error);
    if (request.admin.role !== "admin") {
      return response.status(403).json({ error: { code: "ADMIN_REQUIRED", message: "Administrator access is required." } });
    }
    return next();
  });
}

export async function requireManager(request, response, next) {
  await requireTeamUser(request, response, (error) => {
    if (error) return next(error);
    if (!["admin", "manager"].includes(request.admin.role)) {
      return response.status(403).json({ error: { code: "MANAGER_REQUIRED", message: "Manager access is required to change plan status." } });
    }
    return next();
  });
}

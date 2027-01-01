import jwt from "jsonwebtoken";
import { CustomerAccount } from "../models/CustomerAccount.js";
import { env } from "../config/env.js";

export async function requireCustomerUser(request, response, next) {
  const authorization = request.get("authorization") ?? "";
  const [scheme, token] = authorization.split(" ");
  if (scheme !== "Bearer" || !token) {
    return response.status(401).json({ error: { code: "AUTH_REQUIRED", message: "Sign in to view your account." } });
  }
  try {
    const payload = jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: ["HS256"] });
    if (payload.role !== "customer") throw new Error("Invalid customer role.");
    const account = await CustomerAccount.findById(payload.sub).select("name email phone active").lean();
    if (!account || account.active === false) return response.status(401).json({ error: { code: "AUTH_INVALID", message: "This customer session is no longer valid." } });
    request.customer = { id: String(account._id), name: account.name, email: account.email, phone: account.phone };
    return next();
  } catch {
    return response.status(401).json({ error: { code: "AUTH_INVALID", message: "This customer session is no longer valid." } });
  }
}
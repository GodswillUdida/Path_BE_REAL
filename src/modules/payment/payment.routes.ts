// src/modules/payment/payment.routes.ts
import { Router } from "express";
import {
  initializePaymentController,
  verifyPaymentController, // ← new
  paystackWebhookController,
} from "./payment.controller";
import { authGuard } from "../../middleware/authGuard";
import { otpLimiter } from "../../middleware/Ratelimiter.middleware";

const r = Router();

// Public payment routes (match your frontend API_BASE calls)
r.post("/paystack/initialize", authGuard, initializePaymentController);
r.get("/verify",
  authGuard,
  verifyPaymentController);

// Webhook – raw body parser applied ONLY to this route (correct & secure)
r.post(
  "/webhook/paystack",
  paystackWebhookController,
);

export default r;

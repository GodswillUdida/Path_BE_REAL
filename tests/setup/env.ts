// Minimal environment for modules that read process.env at import time.
// External services (Redis/BullMQ, email) are mocked per test file.

// Vite/Vitest may expose BASE_URL="/".
// Override it because envConfig validates BASE_URL as a full URL.
process.env.BASE_URL = "https://app.example.test";

process.env.NODE_ENV = "test";
process.env.ACCESS_COOKIE_NAME ??= "access_token";
process.env.REFRESH_COOKIE_NAME ??= "refresh_token";
process.env.BCRYPT_SALT_ROUNDS ??= "4";
process.env.FRONTEND_URL ??= "https://app.example.test";
process.env.BACKEND_URL ??= "https://api.example.test";

// Test-only placeholders for modules that validate envConfig at import time.
// External integrations are mocked; these values are never production secrets.
process.env.ADMIN_EMAIL ??= "admin@example.test";
process.env.EMAIL_USER ??= "mailer@example.test";
process.env.BUNNY_STREAM_API_KEY ??= "test-bunny-stream-key";
process.env.BUNNY_STREAM_LIBRARY_ID ??= "1";
process.env.BUNNY_STREAM_SIGNING_KEY ??= "test-bunny-signing-key";
process.env.BUNNY_STREAM_READONLY_API_KEY ??= "test-bunny-readonly-key";
process.env.BUNNY_STORAGE_PASSWORD ??= "test-bunny-storage-password";
process.env.BUNNY_STORAGE_ZONE_NAME ??= "test-storage-zone";
process.env.BUNNY_STORAGE_PULL_ZONE_HOST ??= "storage.example.test";
process.env.CLOUDINARY_API_KEY ??= "test-cloudinary-key";
process.env.CLOUDINARY_API_SECRET ??= "test-cloudinary-secret";
process.env.CLOUDINARY_CLOUD_NAME ??= "test-cloud";
process.env.G_ID ??= "test-google-client-id";
process.env.G_REFRESH_TOKEN ??= "test-google-refresh-token";
process.env.G_SECRET ??= "test-google-client-secret";
process.env.G_URL ??= "https://accounts.google.test";
process.env.G_CALLBACK_URL ??= "https://api.example.test/auth/google/callback";
process.env.JWT_ACCESS_SECRET ??= "test-access-secret";
process.env.JWT_REFRESH_SECRET ??= "test-refresh-secret";
process.env.VERIFIED_TOKEN_SECRET ??= "test-verified-token-secret-at-least-32-characters";
process.env.MAIL_FROM ??= "noreply@example.test";
process.env.RESEND_API_KEY ??= "test-resend-api-key";
process.env.RESEND_FROM ??= "noreply@example.test";
process.env.PAYSTACK_PUBLIC_KEY ??= "test-paystack-public-key";
process.env.PAYSTACK_SECRET_KEY ??= "test-paystack-secret-key";
process.env.PAYSTACK_WEBHOOK_SECRET ??= "test-paystack-webhook-secret";

// Dedicated test-only secret; never use this value in production.
process.env.PENDING_REGISTRATION_SECRET =
  "test-only-pending-registration-secret-32chars";
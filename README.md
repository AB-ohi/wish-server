# Wish Server

Express API for the Wish wedding planner. Requires Node.js 22+ and MongoDB.

## Setup

1. Copy `.env.example` to `.env`.
2. Set `MONGODB_URI` to your local MongoDB or Atlas connection string.
3. Replace `JWT_ACCESS_SECRET` with a private random value (at least 32 characters).
4. Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` to the first admin account credentials.
5. Install and start:

```powershell
npm.cmd install
npm.cmd run admin:create
npm.cmd run dev
```

The API listens on `http://localhost:4000` by default. Keep `.env` private and never commit it.

## Routes

- `GET /api/health` — process and MongoDB connection status
- `POST /api/plan-requests` — submit a plan request without an account
- `POST /api/auth/login` — admin login, returns a short-lived JWT
- `GET /api/auth/me` — current admin (Bearer token required)
- `GET /api/plan-requests` — admin list with `page`, `limit`, optional `status`
- `GET /api/plan-requests/:id` — admin request detail
- `PATCH /api/plan-requests/:id/status` — admin status update

There is no public admin signup. Create the first admin with the CLI command above; the password is stored as a bcrypt hash. Login and public submissions have rate limits. Requests are validated on the server, and the estimated plan total is only a planning estimate, not a payment amount.

The default rate limit store is in memory. For a multi-instance production deployment, configure a shared rate-limit store and set `TRUST_PROXY` to match the actual hosting proxy setup.

## Cloudinary image uploads

Set these server-only values in `.env` to enable CMS image uploads:

```env
CLOUDINARY_CLOUD_NAME=your_cloud_name
CLOUDINARY_API_KEY=your_api_key
CLOUDINARY_API_SECRET=your_api_secret
```

The API accepts a validated JPG, PNG or WebP image, signs the upload on the server, and stores it in the `wish/catalog` Cloudinary folder. The secret is never sent to the browser. Catalog records keep the Cloudinary secure URL and public ID.
## Plan email verification and bot protection

Plan submission requires a one-time email code and a valid Cloudflare Turnstile token before the code is sent. Verification codes expire after 10 minutes, with resend and attempt limits.

For local development, the checked-in `.env.example` and app `.env.example` use Cloudflare's official test keys. These always-pass keys are for local testing only. In production, create a Turnstile widget and set its real site key as `NEXT_PUBLIC_TURNSTILE_SITE_KEY` in the Wish app environment, and its secret as `TURNSTILE_SECRET_KEY` in this API's `.env`.

For Gmail delivery, enable 2-Step Verification on a dedicated Wish Gmail account, create a Google App Password, then set `GMAIL_SMTP_USER` and `GMAIL_APP_PASSWORD` in this API's `.env`. Do not use the account's normal password or commit `.env`.

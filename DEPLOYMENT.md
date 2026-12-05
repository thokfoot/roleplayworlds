# Deployment Guide (Server + Cloudflare Pages + GitHub)

This repo supports two topologies. Both are automated by the workflows in `.github/workflows/`.

## Option A: Single-Server Container (Simplest — Render / Railway / Fly.io / VPS)
1. Push this folder to a GitHub repository.
2. Deploy using the included `Dockerfile` on Render, Railway, Fly.io, or any Docker VPS.
3. Attach a persistent volume to `/app/server/data` and `/app/server/storage`.
4. Set environment variables (see `server/.env.example`):
   - `NODE_ENV=production` (startup refuses unsafe production values)
   - `JWT_SECRET` = strong random 64-char secret
   - `DEMO_OTP_MODE=false` (real OTP delivery is configured via the channels below — no code edits needed)
   - `TELEGRAM_BOT_TOKEN` + `TELEGRAM_BOT_USERNAME` (recommended: free per-message OTP delivery; users link their number from the login modal)
   - `TELEGRAM_WEBHOOK_SECRET` (optional but recommended; verified via `X-Telegram-Bot-Api-Secret-Token` and passed to `setWebhook` as `secret_token`)
   - `RESEND_API_KEY` + `OTP_EMAIL_FROM` (optional email fallback; the server calls the Resend HTTP API directly)
   - `OTP_WEBHOOK_URL=https://...` (optional SMS adapter; the server POSTs `{phone, code, message}` and fails closed on non-2xx)
   - `PAYMENT_MODE=disabled` for the text-only pilot (sandbox is rejected in production; a real gateway integration is still required before enabling payments)
   - `MEDIA_UPLOADS_ENABLED=false` for the text-only pilot
   - `CLIENT_ORIGIN=https://yourdomain.com`
   - `GOOGLE_TRANSLATE_API_KEY` (optional; required for chat translation; restrict to Cloud Translation API and, where possible, the server egress IP)
   - `PORT` (default 4000)
5. Schedule `npm run backup` (or call `node server/scripts/backup-db.mjs`) on the host daily; snapshots go to `server/data/backups/` with retention `BACKUP_KEEP` (default 14).

### Render (Blueprint or dashboard)
`render.yaml` deploys the single container (API + WebSocket + built PWA) on the Starter plan
with a 1 GB disk at `/data`. Blueprints cannot store secrets, so `CLIENT_ORIGIN`, `JWT_SECRET`,
`BACKUP_ENCRYPTION_KEY`, `TELEGRAM_*`, `RESEND_API_KEY` and `OTP_EMAIL_FROM` are prompted at
creation (`sync: false`) — take their values from your local `server/.env`.

- Health check path: `/api/health`; the service must stay on one instance (SQLite + in-memory WebSocket hub).
- `CLIENT_ORIGIN` must be the service's public URL (`https://<service>.onrender.com`), not localhost.
- Disks are mounted root-owned, so `docker-entrypoint.sh` chowns `/data` and then drops to the `node` user.
- After the first successful deploy, register the Telegram webhook against that URL:
  `CLIENT_ORIGIN=https://<service>.onrender.com npm --prefix server run telegram:webhook`
- Free plan has no disk and sleeps after idle time; use Starter or larger for real data.

## Option B: Cloudflare Pages (Frontend PWA) + API Server + Supabase
1. **Frontend on Cloudflare Pages** — automated by `.github/workflows/deploy-pages.yml`:
   - Repo secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`
   - Repo variable: `VITE_API_BASE=https://your-api-server.com` (optional `CLOUDFLARE_PAGES_PROJECT`, default `roleplay-worlds`)
   - Build: `client/` → `npm run build` → `client/dist` (also configured in `client/wrangler.toml`)
   - Manual/dashboard alternative: root dir `client`, build `npm run build`, output `dist`.
2. **Backend API + WebSockets:**
   - Host `server/` on Render/Railway/Fly.io (Pages is static; WebSockets + upload scanning run on Node).
   - Set repo variable `API_HEALTH_URL` so `.github/workflows/keep-alive.yml` pings it every 10 min and prevents free-tier idle/pause.
3. **Database Migration to Supabase:**
   - Run `supabase/schema.sql` in the Supabase SQL Editor when moving beyond single-instance SQLite. Note: the runtime currently uses SQLite; the Supabase schema is the documented migration path, not yet wired into `server/src/db.js`.

## Production Pre-Launch Checklist
- [ ] Set `DEMO_OTP_MODE=false` and configure at least one OTP channel: Telegram (`TELEGRAM_BOT_TOKEN` + `TELEGRAM_BOT_USERNAME`), email (`RESEND_API_KEY` + `OTP_EMAIL_FROM`), or an SMS provider via `OTP_WEBHOOK_URL` (startup refuses to run with none). Register the webhook with `npm --prefix server run telegram:webhook` (uses `CLIENT_ORIGIN`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` and prints `getWebhookInfo`).
- [ ] Obtain written payment-gateway approval (Razorpay/Cashfree) for the Bold Romantic Non-Explicit Roleplay category — otherwise keep `PAYMENT_MODE=disabled` and hide paid seats.
- [ ] Plug AWS Rekognition / Sightengine into `server/src/mediaModeration.js` (default is `local_heuristic`); set `MEDIA_UPLOADS_ENABLED=true` only after that.
- [ ] Verify gateway webhook signatures before unlocking seats.
- [ ] Enable and monitor the daily `npm run backup` job; confirm restore works.
- [ ] Legal review of Terms, Privacy Policy, Community Guidelines, IT Rules 2021 grievance officer, DPDP Act notices, and CA confirmation of GST + Section 194-O TDS.

## Credentials only you can supply (code is ready)
| Item | Where | Status |
|---|---|---|
| `JWT_SECRET`, `CLIENT_ORIGIN` | host env / `server/.env` | set at deploy |
| Cloudflare `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | GitHub repo secrets | create in Cloudflare dashboard |
| `VITE_API_BASE`, `API_HEALTH_URL` | GitHub repo variables | set after API host exists |
| Telegram OTP bot | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME` env | create with @BotFather, then run `npm --prefix server run telegram:webhook` |
| Email OTP (optional) | `RESEND_API_KEY`, `OTP_EMAIL_FROM` env | Resend account + verified sender domain |
| SMS OTP provider (optional) | `OTP_WEBHOOK_URL` env | set at deploy (webhook receives `{phone, code, message}`) |
| Google Cloud Translation | `GOOGLE_TRANSLATE_API_KEY` server env | optional; chat text is sent to Google only when a user enables translation |
| Razorpay/Cashfree keys + approval | `paymentRoutes.js` | integrate + webhook verify |
| Rekognition/Sightengine key | `mediaModeration.js` | integrate + env |
| Supabase project URL/key | runtime data layer | only after SQLite→Supabase migration |

## Option C: Low-cost VPS with Docker Compose (recommended for SQLite)

Cheapest reliable target: **Hetzner Cloud CX22** (~EUR 3.79/month) with a 40 GB disk.
Oracle Cloud Always Free is a zero-cost alternative. Free plans at Render/Railway/Fly do
not include a persistent disk, so SQLite data would be lost on restart.

1. Point an A record (for example `api.example.com`) at the VPS.
2. `cp deploy/.env.production.example .env.production` and fill every value.
3. `echo "DOMAIN=api.example.com" > .env`
4. `docker compose up -d --build`
5. Caddy provisions TLS automatically; check `https://api.example.com/api/health`.

The compose stack keeps SQLite and encrypted backups in the `rw_data` volume
(`DB_PATH=/data/roleplay.sqlite`). Copy `/data/backups` off the host or set `BACKUP_S3_*`.
Privacy Policy and Terms of Service are now served in-app from the footer; have counsel
review the copy before launch.

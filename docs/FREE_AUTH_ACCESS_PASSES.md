# Free Authentication & Special Access Passes

Status: implemented and verified on 2026-12-06. Server suite 112/112, client
build clean, and an end-to-end run against an upgraded copy of the demo
database.

---

## 1. Implementation assessment

### Reused (no migration away from the existing backend)

| Existing component | Reused for |
| --- | --- |
| Express + `node:sqlite` (`server/src/db.js`) | same API process, same database, same migrations runner |
| `signToken` / JWT middleware (`server/src/auth.js`) | sessions, extended with a session generation (`sv`) |
| `security_audit_logs`, `moderation_audit_logs` | pass creation/redemption/revocation audit |
| `rate_limit_counters` + `createRateLimiter` | every new auth and redemption endpoint |
| `createUserWithStarterCharacter` | account creation for email/Google sign-up |
| `CLIENT_ORIGIN`, Resend key, admin bypass tokens | CORS, optional mail delivery, Admin bootstrap |
| `AdminPanel` + `AdminNav` + section components | the new Special Access Pass Manager |
| `ProfileView` | the new Sign-in & security section |

### Why not Firebase / Auth0 / Clerk

Nothing in the requirements needs them. The existing backend already issues its
own sessions, owns the user table and has audit + rate limiting. Adding an
external identity provider would introduce a paid tier above its free MAU cap,
duplicate the user model, and break the invite-only/admin flows that already
work. The only missing pieces were **verification primitives**, which are
standards-based and free: WebAuthn (browser + `node:crypto`) and Google OIDC
(public JWKS + `node:crypto`).

### Required database changes (see §3)

1. `users.phone` must become optional (SQLite table rebuild).
2. New identity, passkey, challenge, pass and redemption tables.
3. `users.session_version`, `admin_tier`, `admin_permissions_json`,
   `email`, `email_verified_at`, `master_pass_granted_at`.

### Blockers / limits found

| Item | Reality |
| --- | --- |
| Google Sign-In | free, but needs an operator-created OAuth Web client id. Without `GOOGLE_CLIENT_ID` the endpoint answers `503 GOOGLE_NOT_CONFIGURED` and the UI says so; email and passkeys still work. |
| Email OTP | needs a sender. Resend free plan: 3,000 emails/month and 100/day, $0, no card ([Resend quotas](https://resend.com/docs/knowledge-base/account-quotas-and-limits), [pricing](https://resend.com/pricing)). In development `AUTH_DEMO_EMAIL_CODE=true` logs the code instead, so testing costs nothing. |
| Google cost | Sign in with Google is Google's OpenID Connect identity layer; Google documents no per-authentication charge ([OIDC docs](https://developers.google.com/identity/protocols/oauth2/openid-connect)). Only other Google APIs are billed. |
| Passkeys | free and local to the device. No biometric data is transmitted or stored — only a public key and a signature counter. |
| SMS / voice OTP | deliberately not implemented. No phone number is collected for new accounts. |

---

## 2. What a member can do

- Sign up / sign in with **email OTP**, **passkey**, or **Google**.
- Link methods to one account; every method resolves to the same `users.id`.
- Register and remove passkeys from **Account → Sign-in & security**.
- Recover access through any remaining method (email is the recovery path when a
  passkey is lost); removing the *last* method is refused.
- Redeem a Special Access Pass at signup or later in settings.

---

## 3. Database migration

### Migration 12 — `free-auth-identities-passkeys-and-access-passes`

It is a **standalone** migration because it rebuilds `users` (SQLite cannot drop
`NOT NULL` in place, and the rebuild needs foreign keys off outside a
transaction). It is a single transaction, runs `PRAGMA foreign_key_check` before
committing, and is idempotent on re-run.

`users` changes:

| Column | Purpose |
| --- | --- |
| `phone` | now nullable (legacy accounts keep theirs) |
| `email`, `email_verified_at` | primary address for email/Google accounts |
| `session_version` | bumping it invalidates every previously issued token |
| `admin_tier` | `root`, `delegated`, or empty |
| `admin_permissions_json` | explicit permission list for delegated admins |
| `master_pass_granted_at` | distinguishes pass-granted Story Masters |

New tables:

| Table | Contents |
| --- | --- |
| `auth_identities` | one row per linked method (`email`, `google`), unique `(provider, provider_subject)` and `(user_id, provider)` |
| `email_login_codes` | SHA-256 hash of the 6-digit code, purpose (`login`/`link`), attempt counter, expiry |
| `webauthn_credentials` | credential id, **public key JWK**, algorithm, signature counter, label |
| `webauthn_challenges` | single-use registration/authentication challenges |
| `access_passes` | pass number, **SHA-256 hash of the code**, prefix, type, permissions, max uses, redeemed count, expiry, revocation |
| `access_pass_redemptions` | user, pass, previous/granted role, IP hash, timestamp, unique `(pass_id, user_id)` |

Migration also promotes **pre-existing** admins to `admin_tier = 'root'`. Admins
created through an ADMIN_PASS are always `delegated` and never promoted.

---

## 4. Roles and permissions

| Role | How it is obtained | What it can do |
| --- | --- | --- |
| `participant` | normal signup | member features |
| `master` | Master Pass, or legacy self-serve upgrade | Story Master Studio, host rooms |
| `admin` + `delegated` | ADMIN_PASS | only the permissions listed on that pass |
| `admin` + `root` | server-side provisioning (`npm run admin:invite`, direct role grant) | everything, including issuing/revoking Admin Passes |

- Master and Admin stay separate; a Master Pass on an admin account is refused
  rather than downgrading it.
- Delegated admins are confined by a route→permission map in `adminRoutes.js`;
  **unmapped admin areas are denied**, not defaulted open.
- `passes.admin` is checked against `admin_tier === 'root'`: a delegated admin
  cannot mint another Admin Pass even with `passes.view`/`passes.master`.

Permission keys: `admin.view`, `moderation.reports|media|words|appeals`,
`users.view|status|kyc|roles|bypass`, `rooms.manage|passes`, `platform.manage`,
`finance.view`, `audit.view`, `passes.view|master|admin`.

---

## 5. API surface

### `/api/auth` (new, mounted before the legacy router)

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/signup-requirements` | provider availability + RP id |
| POST | `/email/request-code` | `{email, purpose?}`; rate-limited per IP **and** address |
| POST | `/email/verify` | `{email, code, profile…, pass_code?}`; sign-in, signup or link |
| POST | `/google` | `{credential, profile…, pass_code?}` |
| POST | `/google/link` | links Google to the signed-in account |
| POST | `/passkey/register/options` \| `/verify` | registration ceremony |
| POST | `/passkey/login/options` \| `/verify` | authentication ceremony |
| DELETE | `/passkey/:id` | refuses to remove the last method |
| GET | `/methods` | linked methods + passkeys |
| GET | `/access` | role, admin tier/permissions, studio access |
| POST | `/passes/validate` | checks a code without consuming it |
| POST | `/passes/redeem` | atomic redemption |

### `/api/admin/passes` (Root Admin / scoped)

| Method | Path | Guard |
| --- | --- | --- |
| GET | `/` | `passes.view` |
| POST | `/` | `passes.view`; **Admin Pass requires Root** |
| POST | `/:id/revoke` | `passes.view`; Admin Pass requires Root |
| GET | `/audit` | `passes.view` |
| POST | `/users/:userId/revoke-role` | **Root only** |

---

## 6. Security controls

- **Codes**: 100 bits from `crypto.randomBytes`, Crockford-style base32
  (`RW-MST-…` / `RW-ADM-…`). Only `sha256(normalised code)` is stored; the
  plaintext appears once in the creation response. Lists show the prefix only.
- **Atomic redemption**: `BEGIN IMMEDIATE` + conditional
  `UPDATE … WHERE redeemed_count < max_redemptions`, redemption insert and role
  assignment in the same transaction. Concurrent redemptions cannot both win;
  `UNIQUE(pass_id, user_id)` blocks replay by the same account.
- **No client-trusted roles**: `role`, `admin_tier` in a signup body are ignored;
  authorization reads the row loaded by `requireAuth` on every request.
- **Session invalidation**: `session_version` is part of the JWT; revoking a role
  bumps it, so existing tokens answer `401 SESSION_REVOKED`.
- **Rate limits**: request-code (IP/address), verify (IP), Google, passkey,
  pass validation, and redemption (IP + per-user) all use the existing
  SQLite-backed limiter.
- **Passkeys**: challenge, origin, RP ID hash, user-presence flag and the
  assertion signature are verified; the counter must advance (or be 0 for synced
  passkeys). Challenges are single-use.
- **Email codes**: hashed, single-use, 10-minute expiry, 6-attempt cap.
- **Audit**: pass creation/revocation in `moderation_audit_logs`; redemption,
  role revocation, passkey and Google link events in `security_audit_logs`.

---

## 7. Verification evidence

### Automated — `cd server && npm test` → 113/113 pass

`tests/freeAuthAccessPasses.test.js` (23 tests) runs a **real P-256
authenticator** (CBOR attestation object + DER signature) and verifies a **real
RS256 Google ID token** against a locally generated JWKS:

- email OTP signup/login, phone stays `null`, code hashed and single-use
- Google signup, reuse, wrong audience/issuer/expiry/unverified email, tampered signature
- Google links to an existing email account (no duplicate)
- passkey registration + login + counter advance + challenge replay refusal
- passkey wrong origin / bad signature / unknown credential
- attestation `none` with a non-empty statement refused, nothing stored
- a refused redemption is written to the security audit trail
- passkey removal, last-method protection, recovery via email
- linking an email owned by someone else refused
- Master Pass → `master`, never admin; Admin Pass → delegated with exact permissions
- delegated admin: allowed area 200, finance 403, cannot issue/revoke Admin Pass
- expired / revoked / reused pass rejection
- 5 concurrent redemptions of a single-use pass → exactly 1 success
- client-supplied `role: "admin"` ignored; Master Pass refused on an admin
- role revocation → participant, `session_version` bump, old token 401, audit rows
- pass list never echoes a redeemable code
- signup-time pass validation does not consume the pass
- migration 12 on a synthetic legacy database preserves the account, keeps its
  phone, promotes the admin to Root and makes `phone` optional

### Manual end-to-end (real server, upgraded copy of the demo DB)

`demo3.sqlite` → copied to `demo4.sqlite`, then started with the new code, which
applied migration 12 to live data. Results:

```
admin login (visual_admin)     200 admin root true
create Admin Pass              201 PASS-… RW-ADM-…  ['admin.view','moderation.reports']
redeem on rohan_rp             200 admin delegated false  ['admin.view','moderation.reports']
GET /api/admin/summary         200
GET /api/admin/finances        403 ADMIN_PERMISSION_REQUIRED
issue Admin Pass (delegated)   403 (refused)
email request-code             200 dev_log
email signup                   200 created=true participant, email stored
email login again              200 created=false same user id
passkey register options       200 rp_id=localhost, 2 algorithms
participant → /api/admin/passes 403
Master Pass redeem             200 master, is_root_admin=false
pass audit                     200 2 creations, 2 redemptions
```

### Client

`cd client && npm run build` → exit 0 (only the existing chunk-size warning).

### Live Google key path

No client id is configured, so a real Google sign-in could not be performed, but
the network half of the verifier was exercised against Google itself:

```
GET https://www.googleapis.com/oauth2/v3/certs   200, 2 keys
forged token with a real kid                     GOOGLE_BAD_TOKEN
                                                 "signature did not verify"
```

Key discovery, `kid` selection and RS256 verification therefore work against the
live JWKS; only the interactive exchange needs `GOOGLE_CLIENT_ID`.

### UI walkthrough (Vite dev server + API, Chromium)

Screenshots are in `docs/screenshots/`.

| Step | Result |
| --- | --- |
| Sign Up modal, email tab | renders with the optional pass field and appeal link (`auth-email-desktop.png`) |
| Request code for a new address | verify step shows the development code (`auth-email-code-desktop.png`) |
| Create account (username, DOB, guidelines) | modal closes, token stored, profile shows the new user (`auth-signup-filled-desktop.png`) |
| Profile → Sign-in & security | Email **Linked**, Google "not configured", passkeys empty, access `Participant` (`security-panel-desktop.png`) |
| Add an email to a legacy phone account | code request → verify → card flips to `LINKED` with the address (`link-email-form-desktop.png`, `link-email-linked-desktop.png`) |
| Menu → Admin Panel | console loads with no error banner (`admin-console-fixed-desktop.png`) |
| Special Access Passes | form, pass list, redemptions and creation log (`pass-manager-desktop.png`) |
| Generate Admin Pass | plaintext shown once with Copy, list refreshes to `ACTIVE 0/1` (`pass-generated-code-desktop.png`) |
| Redeem that pass in the profile | "Current access: Admin (delegated pass)" |
| Delegated admin with no permissions | `/api/admin/summary`, `/finances`, `/passes` all `403 ADMIN_PERMISSION_REQUIRED` |
| Root revokes the role | `200`, `revoked_role: admin`; the old user token then returns `401 SESSION_REVOKED` |
| 390 px viewport | home and the sign-in sheet render without overflow (`home-mobile-390.png`, `auth-email-mobile-390.png`) |

The walkthrough also caught one real bug, now fixed: `AdminPanel` destructured
one response fewer than it fetched, so `appRes` was undefined and the console
showed `appRes is not defined` while later panels stayed empty.

---

## 8. Implementation status

**Implemented**
- Email OTP, Google Sign-In, passkey signup/login, multi-method linking, recovery.
- Settings can **add an email** to an account that has none (legacy phone accounts),
  using the same hashed-code link flow; an address owned by another account is refused.
- Passkey register/login/remove, last-method protection, no biometric storage.
- Master Pass and Admin Pass, signup-time and settings redemption.
- Pass Manager: generate (type, expiry including never, max redemptions, note,
  permissions), one-time plaintext + copy, revoke, redemption status, audit.
- Backend validation, atomic assignment, replay/concurrency protection,
  rate limits, session revocation, audit logging.
- Root Admin protection: no universal key, CLI provisioning by email or phone,
  Root-only Admin Pass issuance.
- Profile UI: Sign-in & security section; Admin UI: Special Access Passes section.

**Needs deployment credentials (code complete)**
- Google Sign-In: unit-tested against a local JWKS and against Google's live
  certificate endpoint (2 keys, forged signature rejected). An interactive
  sign-in still needs `GOOGLE_CLIENT_ID` for the deployed origin.
- Email OTP: verified through the development log path; a real Resend send needs
  a working `RESEND_API_KEY` and a verified `OTP_EMAIL_FROM`.
- Passkeys: verified with a software authenticator (real CBOR attestation and
  DER signature) and real option requests over HTTP; no physical authenticator
  was tapped in this environment.

**Deliberate limits**
- Rate limiting uses the shared SQLite database, so every API process on the same
  database enforces the same counters; multi-region limits would need a shared
  store.
- Attestation: `fmt: none` carrying a non-empty statement is rejected; other
  formats are accepted for the ceremony but their statement signature is not
  interpreted.
- A refused redemption is written to the security audit trail
  (`pass_redeem_failed`), so guessed or replayed codes are reviewable.
- Legacy phone OTP and the phone-based appeal remain for existing accounts only;
  new accounts never collect a phone number.

---

## 9. Deployment checklist

1. `AUTH_DEMO_EMAIL_CODE=false` (production startup rejects `true`).
2. `WEBAUTHN_RP_ID=your.domain` and `WEBAUTHN_ORIGINS=https://your.domain`
   (production startup rejects `localhost`).
3. `RESEND_API_KEY` + `OTP_EMAIL_FROM` for email codes.
4. `GOOGLE_CLIENT_ID` from a Google Cloud OAuth Web client; add the deployed
   origin to its authorised JavaScript origins.
5. Provision the first Root Admin once, server-side:
   `npm run admin:invite -- --username owner --email owner@your.domain`
6. Optional: `MASTER_PASS_REQUIRED=true` to close self-serve Master signup.

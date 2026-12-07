# Platform Expansion — Communities, My Space, Activities

This document records the Phase 1–5 build of the social/companionship layer on top of
Roleplay Worlds, while keeping every safety non-negotiable from the Phase 0 audit.

## Non-negotiables kept

| Rule | Status |
| --- | --- |
| Payments / checkout | Disabled (`payment_mode: disabled`), `/api/payments/checkout` still returns 503 |
| Media uploads | Disabled (`media_uploads_enabled: false`) |
| Explicit adult module | Not built (`explicit_adult_roleplay: false`) |
| Minors | No minor spaces; communities are 18+ only |
| Direct messages | Disabled (`direct_messages: false`) until a separate safety review |
| Story Worlds | Unchanged; `rooms` / `room_seats` constraints untouched |

Communities use a **separate** `community_sessions` model so the existing room
lifecycle, seat limits and story-room rules stay backward compatible.

## Data model

New tables in `server/src/db.js`:

- `community_categories`, `communities`, `community_members`
- `community_sessions`, `community_session_messages`, `community_session_tickets`
- `user_interests`, `user_preferences`
- `activity_templates`, `activity_sessions`
- `feature_flags`
- `account_deletion_requests`
- `security_audit_logs`, `moderation_audit_logs`
- `community_host_follows`, `community_reports`, `session_reminders`
- `schema_migrations` (versioned migration ledger)

`user_preferences` gains `notification_prefs_json` (server-synced notification
choices).

`users` gains `age_band`, `adult_verified`, `deleted_at`.

`community_members.status` is the invitation model: `active`, `pending` (join
request / invite), `removed`. There is no separate invitations table.

## API surface

### Communities — `/api/communities`

- `GET /` — discovery with `category`, `language`, `live=1`, `q`, `limit`, `offset`.
  Private communities never leak names, member counts or sessions unless the caller
  is an active member.
- `POST /` — create; the creator becomes host.
- `GET /:id` — detail; private communities return `locked: true` and no member list.
- `PATCH /:id` — host or moderator.
- `POST /:id/join` — direct join for public, `pending` for private.
- `POST /:id/leave`
- `GET /:id/members` — members only for private communities; public handles and roles
  only, never phone numbers.
- `GET /:id/requests` + `POST /:id/requests/:userId/approve|reject` — managers only.
- `POST /:id/members/:userId/role` — host only (`member` / `moderator`).
- `POST /:id/members/:userId/remove` — host or moderator (moderators cannot remove moderators).
- `GET /:id/sessions`, `POST /:id/sessions` — managers; public members may start a session.
- `POST /sessions/:sessionId/start|end`, `GET|POST /sessions/:sessionId/messages`
- `POST /sessions/:sessionId/ws-ticket` — 60-second, single-use ticket for the WS hub.

### My Space — `/api/me`

- `GET|PATCH /preferences` — interface language, profile visibility, age visibility,
  text scale, community language preference.
- `GET|PUT /interests` — up to 12 interests from the fixed taxonomy.
- `GET /communities`, `GET /invitations`, `POST /invitations/:id/accept|decline`.
- `GET /export` — JSON download of account data (no password hash, no phone of others).
- `POST /account/delete`, `POST /account/delete/cancel`, `GET /deletion-request`.

### Activities — `/api/activities`

- `GET /` — activity templates (`quiz`, `word_game`, `guess_song`, `prompt`).
- `POST /sessions/:sessionId/start` — host starts a template; answer keys are never
  serialized. Round state is stored server-side as JSON.
- `POST /sessions/:sessionId/answer` — one answer per round per member; scoring happens
  server-side and only the leaderboard is returned.
- `POST /sessions/:sessionId/next` — host advances the round.
- `GET /sessions/:sessionId` — state + leaderboard without answer keys.

### Public profile — `/api/users/:id/public`

Respects `profile_visibility` (`public`, `members`, `private`) and
`age_visibility` (`hidden`, `band`). Interests, age band and community count are
returned only when allowed; phone numbers are never returned.

### Admin — `/api/admin`

`/communities`, `/communities/:id/status`, `/categories` (GET/POST/PATCH),
`/feature-flags` (GET/PATCH), `/sessions`, `/analytics`. All admin-only (403
for participants), protected flags (`monetization`, `media_uploads`,
`explicit_adult_roleplay`, `direct_messages`) stay off.

The admin console has a **Platform** section (`AdminNav` → Platform) with five
tabs: Communities (suspend / restore / archive), Categories (add, hide/show),
Feature Flags (protected flags are disabled in the UI and the API), Community
Sessions and Analytics. Host and moderator tools never reach this console.

## Real-time

`server/src/wsHub.js` now supports both story rooms and community sessions:
`session:<id>` broadcast channels, `community_session_tickets` for one-time
authorization, membership/block re-checks before writes, and word masking via
`applyWordMasking`. Session chat logs masked text to `security_audit_logs`
(`word_mask_events` requires a room id).

## Client

New views: `CommunitiesView`, `CommunityView`, `GamesView`, `MySpaceView`.
Home adds Communities, Games and Safety sections. Navigation gains a mobile bottom
bar (Home / Explore / Create / Communities / My Space) and desktop links
(Explore / Communities / Games / Live / How it works).

Text scaling sets the root `font-size` (16/18/20 px) from `My Space → Language`,
and the interface language applies from the same screen. Locale switching already
sets `document.documentElement.dir` in `I18nProvider`.

## Interest-based discovery

`GET /api/communities` accepts `interest=<category slug>` and `mine=1`.
`mine=1` is only personalized for a signed-in caller: it limits results to
communities whose category matches one of the caller's saved interests. Hidden
(`is_active = 0`) categories never match either filter, and anonymous
`mine=1` is ignored. The Communities page exposes a "Matches my interests"
option for signed-in members.

## Reminders, followed hosts and community reports

- `POST /api/communities/:id/follow` / `DELETE` follows (or unfollows) the
  community's host; `GET /api/me/following` lists followed hosts and
  `DELETE /api/me/following/:hostId` unfollows from My Space. A host's new
  community notifies followers whose `followed_hosts` preference is on.
- `session_reminders` records one reminder per session/member. A 60-second
  sweep (`sendDueSessionReminders`) notifies active members 30 minutes before a
  scheduled session starts, skips the host, and respects `session_reminders`.
  Scheduling a session also notifies members whose `community_updates`
  preference is on.
- Notification choices are stored server-side in
  `user_preferences.notification_prefs_json` (seven on/off keys) and exposed
  through `GET/PATCH /api/me/preferences`, so they sync across devices.
- `POST /api/communities/:id/report` files a community report with
  duplication protection and category-based priority. Admins review reports in
  the Platform console (`GET /api/admin/community-reports`,
  `PATCH /api/admin/community-reports/:id`); hosts never see reporter
  identities. `community_reports` is separate from room/user `reports`.

## Schema migrations

`server/src/schemaMigrations.js` records numbered, single-shot migrations in
`schema_migrations` inside an immediate transaction. Version 1 is the existing
baseline (kept idempotent for fresh and existing databases); versions 2–5 add
notification preferences, host follows, community reports and session
reminders. A failed migration rolls back and applied versions never re-run.

## i18n

All 12 locales cover every `en.json` key (930 strings plus `_meta`; the ten
older files also keep two retired `menu.chat*` keys). The 10 locales added here
(`ar`, `bn`, `de`, `es`, `fr`, `id`, `ja`, `ko`, `pt-BR`, `ta`) have a value
for every `en.json` key, including all eight ICU plural messages and the
two placeholder-count strings, and their
`_meta.complete` is true, so the selector enables them. Placeholders such as
`{count}` and `{date}` are preserved. Translations are a first pass and still
benefit from native-speaker review for tone.

## Tests

- `server/tests/platformExtras.test.js` — notification preferences, followed
  hosts + notifications, session reminders, community reports and the
  migration runner.
- `server/tests/community.test.js` — community lifecycle, private approval,
  role permissions, session chat masking, preferences/interests/privacy,
  account deletion, activities and admin guards.
- `client/tests/socialFilters.test.js` — discovery filters and label helpers.
- Existing `server/tests/app.test.js` unchanged and passing.

Baseline after expansion: server **64/64**, client **10/10**, client build passing.

## Known limitations

- The 10 added locales use a machine-assisted first pass; native-speaker review
  remains for tone.
- Schema migrations are forward-only single-shot steps; there are no down
  migrations.
- Community invitations are accepted from My Space; there is no separate
  invitation inbox page.
- The Platform Community Reports tab and the interest toggle were verified by
  build and API tests, not clicked through in a browser.
- Server runs on the host machine only; public deployment needs the production
  env (`JWT_SECRET`, `CLIENT_ORIGIN`, `BACKUP_ENCRYPTION_KEY`, `DEMO_OTP_MODE=false`,
  `DATABASE_PATH` on persistent storage).
- Story episode rooms still require the legacy room workflow; community sessions do
  not support voice/video.
- Direct messages, payments, media uploads and explicit adult content remain disabled
  by design.

## Account appeals (schema v6, added in the final pass)

Restricted accounts (muted, suspended or banned) can appeal **without weakening
login**: the appeal route is public, proves control of the account phone with the
same OTP flow, and never issues a session token.

- `account_appeals` (v6) stores one open appeal per account, the message,
  status (`pending`/`under_review`/`approved`/`rejected`), decision note and
  reviewing admin. `schema_migrations` is applied in ascending version order.
- `POST /api/auth/appeal` verifies a fresh OTP, refuses active accounts and
  duplicate open appeals, marks the OTP used, notifies every admin and writes a
  security audit entry.
- `GET/PATCH /api/admin/appeals` list appeals with the account's current status;
  approving calls the same `applyAccountStatus` path that clears seats and live
  rooms, sets the account back to active, notifies the user and writes a
  moderation audit entry. Rejecting keeps the restriction.
- The login modal has a "Restricted account? Submit an appeal" entry that opens a
  dedicated phone → OTP → message form, so suspended/banned users never need an
  authenticated session to appeal.
- Admin console → Safety & Moderation → Account Appeals reviews and decides
  appeals. UI strings exist in all 12 locales.
- Covered by `server/tests/platformExtras.test.js` (suspended account appeal,
  duplicate refusal, admin approval lifting the restriction).

# Phase 0 — Existing Project Audit vs. the New Product Specification

**Status:** read-only audit. No application code, database schema, UI or configuration was changed.
**Audited revision:** `c178af6` on `thokfoot-batch-1-security-concurrency` (working tree clean, 4 commits ahead of origin).
**Baseline checks run during the audit:** `server: npm test` → 72/72 pass · `client: npm test` → 10/10 pass · `client: npm run build` → success (1.29 MB JS bundle, 340 kB gzip).

This document answers one question: *what does the codebase already do, and what exactly is missing before the "multi-generation community platform" spec can be built on it.*

---

## 1. What the product is today

The shipped code is **Roleplay Worlds, story-worlds first**: a phone-OTP PWA where people create characters, join or host live text roleplay rooms, watch as spectators, take part in polls and recaps, and — added most recently — discover, create and join **communities** that host scheduled text sessions.

A multi-generation community platform is **a different centre of gravity**: communities and group conversation become the product, and Story Worlds becomes one category inside it. That reframing, not the feature list, is the largest piece of work in this spec.

What is genuinely reusable: hardened auth, role/permission model, moderation and audit plumbing, communities CRUD with private/approval access control, WebSocket text chat with word masking, activities/quizzes, 12-locale i18n with RTL, text scaling, admin panel, encrypted backups, and a passing test suite.

---

## 2. Architecture inventory

| Area | Implementation | Location |
|---|---|---|
| Client | React 19 + Vite 6 + Tailwind v4, no router library (state machine in `App.jsx`) | `client/src/App.jsx:382-1036` |
| Server | Express 4, ~16 route modules, `node:sqlite`, `ws` | `server/src/app.js:56-72` |
| Realtime | One WS hub, channels `room:<id>` and `session:<id>`, ticket auth | `server/src/wsHub.js:9-11,154` |
| Data | SQLite baseline + 7 versioned migrations | `server/src/db.js:131-641`, `server/src/schemaMigrations.js:1-120` |
| Auth | Phone OTP (10-digit IN), JWT, `demo` / `otp_webhook` / `invite_only` modes | `server/src/routes/authRoutes.js:163-235`, `server/src/config.js:27-32` |
| OTP delivery | Telegram → Resend email → generic SMS webhook, fail-closed 502 | `server/src/otpDelivery.js:118-150` |
| Safety | Reports, blocks, moderation actions, word masking, audit logs, appeals | `server/src/routes/safetyRoutes.js`, `server/src/wordMasker.js`, `db.js:381-431` |
| Admin | 4-section panel: Accounts & Access, Safety, Rooms, Platform, Finance & Audit | `client/src/components/admin/AdminNav.jsx:8-52` |
| i18n | 12 complete locales, 951 keys (en), `dir` applied to `<html>` | `client/src/i18n/index.js:21`, `I18nProvider.jsx:19-26` |
| Build/deploy | Docker single-server or Pages + API, CI tests + build | `Dockerfile`, `.github/workflows/` |

---

## 3. Requirement-by-requirement gap matrix

Legend: **HAVE** = works today · **PARTIAL** = exists but does not satisfy the spec · **MISSING** = not in the codebase.

### §1–2 Role selection and signup

| Requirement | Status | Evidence / gap |
|---|---|---|
| Two primary choices after login (Audience / Group Owner) | **HAVE** (visual) | `OnboardingModal.jsx` renders two image cards with the spec's copy and CTAs; result saved to `user_preferences.primary_mode` (`audience`/`owner`/`both`) |
| Choice drives where you land | **PARTIAL** | Audience → `communities`, Owner → `studio` (room creation) — `App.jsx:1104-1106`. No owner *dashboard* exists yet |
| Role switcher in account menu | **PARTIAL** | Only a `<select>` inside My Space (`MySpaceView.jsx:393-394`), not the account menu; hidden behind a scroll |
| Signup fields: display name, username, email **or** phone, password, DOB, interface language, terms | **PARTIAL** | `verify-otp` accepts `username`, `display_name`, `dob_declared`, `guidelines_accepted`, `role` (`authRoutes.js:180-231`). **No password, no email/phone choice (phone only), no language at signup, one combined checkbox** |
| Username uniqueness surfaced to the user | **MISSING** | Server silently suffixes a collision (`db.js:108-112`) |
| Age assurance (not just a checkbox) | **MISSING** | Self-declared DOB, 18+ gate only (`authRoutes.js:204-214`). No verification provider, no `age_assurance_status` field |
| Full DOB never public | **HAVE** | Public profile exposes an optional band only (`safetyRoutes.js:418`) |

### §3 Age-group architecture

| Requirement | Status | Evidence / gap |
|---|---|---|
| Audience age bands 13-17 / 18-24 / 25-44 / 45-59 / 60+ | **MISSING** | `users.age_band` exists as an empty column (`db.js:650-651`), never written |
| Age-eligible community spaces | **PARTIAL (locked)** | `communities.age_group` + `min_age` columns exist, but the validator rejects anything except `adults` and the insert hardcodes `'adults', 18` (`communityRoutes.js:156-162, 285`); the baseline CHECK is `audience IN ('adults')` (`db.js:512`) |
| Server-side enforcement | **MISSING** | No join/list filter consults age; nothing compares a viewer's band to a community's band |
| Adults not discoverable to minors | **MISSING (N/A today)** | Only adults exist, so the rule is vacuously true — it must be built with the bands, not after |
| No DM between minors and adults | **HAVE (N/A today)** | Direct messages are disabled platform-wide (`user_preferences.dm_policy` forced `'disabled'`, `/api/health` reports `direct_messages: false`) |
| Under-13 disabled | **HAVE** | 18+ DOB gate refuses registration |
| Hosts cannot override age | **PARTIAL** | Hosts cannot set any age at all today; needs an explicit rule once bands exist |

### §4–5 Audience home and discovery

| Requirement | Status | Evidence / gap |
|---|---|---|
| Audience home with hero + search | **PARTIAL** | The home page is the story-worlds hero with carousel, live rooms, worlds (`HomeView.jsx:323-921`). Community search lives only on the communities page |
| Interest / category cards (17 spec categories) | **PARTIAL** | 13 categories (`taxonomy.js:12-26`) and 24 interest keys (`taxonomy.js:28-33`). Missing: *Friendship & Conversations, Senior Companionship, Culture (separate), Games & Activities (separate), Story Worlds* |
| Recommended communities | **PARTIAL** | `GET /api/communities?interest=` and `?mine=1` give transparent category matching; no recommendation UI section on home |
| Live conversations list | **PARTIAL** | Sessions are returned inside a community, and `?live=1` filters communities. No cross-platform "live conversations" feed |
| Popular activities | **HAVE (data) / PARTIAL (UI)** | 5 built-in activity templates (`taxonomy.js:38+`), sessions start them; no discovery surface for activities |
| Recently joined / recently visited | **MISSING** | No recency tracking beyond `community_members.joined_at` |
| Filters: category, language, age, public/private, topic, active now, scheduled | **PARTIAL** | category, language, public/private, `live=1`, free-text, interests (`communityRoutes.js:219-272`). **Missing: age group, scheduled, topic other than category** |
| Private data hidden from non-members | **HAVE** | Detail returns `locked: true` with empty members/sessions (`communityRoutes.js:328-371`); members and sessions endpoints 403 for non-members |
| No fake counts / fake live state | **HAVE** | Member counts, `live_session_count` and message counts are all SQL counts, no seeded activity. Demo *accounts* are seeded in non-production only (`db.js:937-945`) |

### §6 Community detail page

| Requirement | Status | Evidence / gap |
|---|---|---|
| Cover, name, description, owner, rules, language, age, member count, join button | **PARTIAL** | All present except **cover artwork** (no image column; cards are text-only — `CommunitiesView.jsx:13-60`) and an age label that is meaningful |
| Upcoming activities / discussion topics | **PARTIAL** | Sessions are the "activities"; there is no persistent discussion-topic list |
| Sections after joining: General Chat, Topic Discussions, Activities, Announcements, Events | **MISSING** | Only per-session chat exists. No persistent community chat, no topics, no announcements module |
| Owners can toggle sections | **MISSING** | No `sections_json` or equivalent |

### §7 Group chat experience

| Requirement | Status | Evidence / gap |
|---|---|---|
| Three-column desktop / one-column mobile chat | **PARTIAL** | Session chat panel inside `CommunityView.jsx:373-500`; single column at all widths, community info inline, no left rail / right info column |
| Text messages, reliable delivery, history | **HAVE (scoped)** | Text-only, masked in place, `community_session_messages` (`communityRoutes.js:866-941`), 30 msg/min per user + 60/min per IP |
| Reply, emoji reaction, edit, delete, pin | **MISSING** | No columns or endpoints for any of them |
| Polls, announcements | **PARTIAL** | Polls exist in story rooms (`room_polls`), not in community chat; no announcements |
| Report message / block user / mute notifications | **PARTIAL/MISSING** | Report targets are `user|master|message|media|room|system_mask_alert` — **no community-message target** (`db.js:390`); block exists but **is not enforced in community session chat** (only `roomRoutes.js:264,645` and `wsHub.js:86,111`) |
| No voice/video/media uploads | **HAVE** | Text only; uploads off by default and gated in production (`config.js:83,106-108`) |

### §8–9 Owner experience

| Requirement | Status | Evidence / gap |
|---|---|---|
| Create-community wizard with 6 steps | **PARTIAL** | One modal form with name, description, category, language, visibility, max, rules (`CommunitiesView.jsx:339+`, `communityRoutes.js:274-327`). **No age step, interests, purpose, cover, per-section settings, or review step** |
| Owner dashboard (members, requests, reports, analytics) | **PARTIAL** | Management UI is inline in the community page (`CommunityView.jsx:509-700`). **No dashboard, no owner analytics, no owner-facing reports queue** |
| Members: approve, remove, mute, suspend, assign moderators | **PARTIAL** | approve/reject/role/remove implemented (`communityRoutes.js:609-706`); **mute/suspend not implemented** |
| Owners have no platform-wide powers | **HAVE** | `requireRole('admin')` guards all admin routes (`app.js:71`, `adminRoutes.js`) |

### §10 My Communities

| Requirement | Status | Evidence / gap |
|---|---|---|
| Central list of joined communities | **PARTIAL** | `GET /api/me/communities` + a `mineOnly` filter in the communities page (`meRoutes.js:249-272`, `CommunitiesView.jsx`) |
| Unread counts, recent activity, upcoming events | **MISSING** | No read cursor, no unread aggregation |

### §11 Senior-friendly accessibility

| Requirement | Status | Evidence / gap |
|---|---|---|
| Text size adjustment | **PARTIAL** | `text_scale` normal/large/xlarge → root `font-size` 16/18/20 px (`App.jsx:92-95`). Control is a select in My Space, **not A+/A− buttons** |
| High contrast option | **MISSING** | Single dark palette only |
| Reduce animations | **PARTIAL** | OS `prefers-reduced-motion` respected (`index.css:54,73`); no in-app toggle |
| Large touch targets, focus ring, labelled icons | **HAVE** | `.rw-btn` min-heights, `:focus-visible` ring (`index.css:67`), `aria-label`/`aria-current` throughout, dialog focus trap (`hooks/useDialogA11y.js`) |
| Skip link, keyboard nav audit | **MISSING** | No skip-to-content link; no keyboard-nav test |
| Screen-reader support | **PARTIAL** | Semantic landmarks and ARIA exist; never tested with a screen reader |

### §12 AI-generated artwork

| Requirement | Status | Evidence / gap |
|---|---|---|
| Consistent illustration set | **PARTIAL (not AI-generated at runtime)** | 16 worlds × JPG+SVG (32 files) in `client/public/worlds`, plus avatar set. Checked in, consistent direction, **no generation workflow in the repo and nothing that claims runtime generation** |
| Community covers, category art, empty states, onboarding art | **MISSING** | Onboarding reuses world art (`OnboardingModal.jsx:8-40`); no empty-state or category illustrations |
| Generated vs uploaded images distinguishable | **HAVE** | Uploaded media is watermarked and served via `/api/media/:id/view`; static art is served from `/worlds` and `/avatars` |

### §13 Story Worlds preservation

| Requirement | Status | Evidence / gap |
|---|---|---|
| Discovery, live rooms, characters, preview, cast, spectator, recaps | **HAVE** | `roomRoutes.js` (955 lines), `RoomView.jsx` (1270), `themes`, `characters`, `room_seats`, `room_spectators`, recap lines in `HomeView.jsx:38`, polls, AI NPC responder |
| Story Worlds as one category in the wider platform | **MISSING** | It is currently the *default* product surface, not a category |

### §14 Notifications

| Requirement | Status | Evidence / gap |
|---|---|---|
| Notification types: announcement, approval, message, reply, event reminder, moderator announcement, invitation | **PARTIAL** | Implemented: join request, join approved, role change, removed, invite, session scheduled, report received, followed-host community, appeal received. **Missing: new-message, reply, event reminder delivery (table `session_reminders` exists, `sessionReminders.js` schedules), moderator announcement** |
| User control over preferences | **HAVE** | `user_preferences.notification_prefs_json` + sanitizer + UI toggles (`notificationPrefs.js`, `MySpaceView.jsx:507+`) |
| No promotional notifications by default | **HAVE** | Only event-driven notifications |

### §15 Safety and moderation

| Requirement | Status | Evidence / gap |
|---|---|---|
| Report user / message / community | **PARTIAL** | user, message (room), media, room, community, public profile. No community-chat message target |
| Block user, enforced server-side | **PARTIAL** | Enforced in story rooms and room WS; **not in community session chat** |
| Mute user | **MISSING** | No per-user mute |
| Community rules, moderation queue, owner/moderator permissions | **PARTIAL** | Rules field and role checks exist; queue is admin-only; no owner queue |
| Admin escalation, suspension/ban, audit logs | **HAVE** | `moderation_actions`, `moderation_audit_logs`, `security_audit_logs`, account status + auto-lift, appeals |
| Report status tracking | **HAVE** | `/api/reports/my-reports` returns status |
| No fake verification badges | **HAVE** | Badges are character/role tags, no verification claim |

### §16 Admin panel

**HAVE, and broader than the spec asks**: users & KYC, bypass links, room passes, reports, profile-photo review, media queue, word dictionary, appeals, live/ended rooms, communities, community reports, categories, feature flags, community sessions, analytics, finances, audit logs. Protected by `requireRole('admin')` and the hardened auth model (JWT secret ≥32 chars enforced, no demo OTP in production, invite/bypass tokens).

### §17 Languages

**HAVE** for the 12 listed languages, including Arabic RTL (`I18nProvider.jsx:21-22`), with interface language and community language as separate preferences (`meRoutes.js:67-95`). Note: `server/src/googleTranslation.js` exists for optional server-side translation — must not be marketed as real-time chat translation.

### §18 Visual design system

**HAVE** a real design system: "stage noir" tokens, `.rw-*` component classes, responsive breakpoints, documented in `docs/FRONTEND_REDESIGN_RECORD.md`. **PARTIAL** against this spec: the palette is dark cinematic (fuchsia/ember on near-black), not the "soft, welcoming community-centre" light palette the spec describes — a direction decision for Phase 1, not a bug.

### §19 Monetization

**PARTIAL** — the money path is genuinely off: `PAYMENT_MODE` defaults to `disabled`, production config refuses to start otherwise (`config.js:97-99`), and checkout/payout endpoints return `503` (`paymentRoutes.js:27,155`). But the **UI does not hide prices or buy buttons**: cast-seat and spectator prices plus "Unlock" CTAs render from the room payload (`RoomView.jsx:643,713,886`) and the studio offers a payout request (`App.jsx:776`). Spec §19 forbids both during the testing phase — this is the one monetization item that needs a client fix, not just configuration.

### §20–21 Phases and acceptance criteria

| Phase | Real starting point |
|---|---|
| 0 Audit | This document |
| 1 Foundation | Mostly present: role selection card, community create/join/private, discovery, session chat. Missing: age bands (locked), persistent group chat, signup fields, owner dashboard |
| 2 Social | Mostly missing: unread counts, reply/reactions, event reminders delivery, member mute |
| 3 Story Worlds integration | Present but inverted: story worlds must be demoted into a category without breaking rooms/recaps |
| 4 Accessibility & localization | Strong i18n + text scale; missing high-contrast toggle, A+/A− controls, skip link, RTL visual QA |
| 5 Safety & ops | Strong admin/audit/backup; missing age assurance, owner moderation queue, block enforcement in community chat |
| 6 Monetization | Correctly blocked |

---

## 4. Security gaps found (ordered by risk)

1. **Age architecture is scaffolding only.** `age_group` is hardcoded `'adults'` at insert and rejected by validation, while `users.age_band` is never written. Any spec-compliant age gating must be built server-side before teen bands open, including list/detail/join filters. The `communities.audience` CHECK `IN ('adults')` also requires a table rebuild (SQLite cannot alter a CHECK) — a migration-8 risk to plan, not to rush.
2. **Blocks do not apply to community session chat.** `communityRoutes.js` session message read/write never consults `user_blocks`, and `broadcastToSession` only filters room-style events. Blocking must actually prevent interaction (spec §15), so this is a real violation of the criterion today.
3. **No report target for community chat messages.** Reports can cover users and communities, but not a specific session message.
4. **Owner/moderation boundary is thin.** Moderators can edit community settings (`communityRoutes.js:460-486` accepts any manager) — spec §9 implies settings belong to the owner.
5. **Signup trust model differs from the spec.** Phone OTP only, no password, single guidelines checkbox, no age assurance provider, no email. Adding email/password means new credential storage, reset flow and rate limits — not a field addition.
6. **Payment prices and buy buttons still render while payments are disabled.** The server correctly refuses checkout with `503` (`paymentRoutes.js:27,155`), but `RoomView` still shows formatted prices and "Unlock" CTAs from `room.cast_price_inr` / `room.spectator_price_inr` (`RoomView.jsx:643,713,886`), and the studio still offers a payout request that displays a settled amount (`App.jsx:776`). Spec §19 forbids showing payment buttons or prices during the testing phase, so this needs a UI gate, not only a server refusal. Payments themselves are NOT live: `PAYMENT_MODE=disabled` is enforced at boot in production.
7. **No rate limit on community detail/members reads**; listing is `LIMIT 50`, acceptable, but per-community member enumeration is open for public communities by design.

---

## 5. Schema work the spec implies (design only, nothing applied)

Next migration version is **8** (`schemaMigrations.js` currently ends at 7).

*Modify*
- `users`: `email` (nullable, unique), `password_hash` (nullable), `age_band` backfill + write path, `age_assurance_status`, keep `dob_declared` non-public.
- `communities`: widen `age_group` (table rebuild for the CHECK), align `min_age`, add `cover_image`, `sections_json`, `purpose`, `interests_json`, `require_approval` (separate from `visibility='private'`).
- `community_members`: `muted_until`, `last_read_at` (unread counts).
- `reports`: add `reported_entity_type` value `community_message`.
- `notifications`: kinds for message/reply/event reminder/announcement.

*Add*
- `community_channels` (general / topic / announcement / events) and `community_messages` (content, masked_content, reply_to_id, edited_at, deleted_at, pinned_at).
- `community_message_reactions`.
- `community_moderation_queue` or reuse `reports` scoped to community (owner view).
- `community_events` unless sessions are reused as events (recommend reusing `community_sessions` with `kind`).

*Not to be added now*: anything for payments, media, or minors until Phase 5 approval.

---

## 6. What is safe to reuse as-is

- Auth middleware, JWT, OTP delivery (Telegram/email/webhook), invite-only mode, production config guard.
- `requireRole`, account-status gating, audit logging, rate limiter, `notificationPrefs`.
- Community CRUD, private/locked payload shape, join/approval state machine, host follow, community reports.
- Session chat transport (tickets + WS + masking + rate limits) as the base for persistent channels.
- Activity templates and session runner.
- i18n provider, 12 locales, RTL handling, `formatNumber/Date/Currency`.
- Dialog a11y hook, `.rw-*` primitives, text scale plumbing.
- Admin panel and its views.
- Encrypted backup/restore scripts, Docker/CI.

## 7. Decisions needed before Phase 1 starts

1. **Visual direction**: keep the dark cinematic system and extend it, or move to the spec's light "community centre" palette? This determines whether Phase 1 is additive or a re-skin.
2. **Story Worlds placement**: a first-class category on the new home, or a separate tab? Criterion 14 requires zero breakage either way.
3. **Auth**: keep phone-OTP as the only credential (deviating from the spec's signup fields), or add email+password as a second method?
4. **Age rollout**: bands visible in UI from day one with adults-only enablement, or hidden until assurance exists? (Recommend the former: ship the model, gate the minors.)
5. **Community chat model**: one persistent `general` channel plus topic channels, or keep session-scoped chat and add a single general channel?
6. **Artwork pipeline**: which approved generation workflow produces the ~30 new illustrations (categories, hero, empty states), and where the generated files live (`client/public` is already the convention).

No code, schema, UI or configuration has been modified by this audit. Awaiting review and approval before Phase 1.

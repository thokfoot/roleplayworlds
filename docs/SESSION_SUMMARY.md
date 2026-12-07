# Session Summary — Multi-Generation Community Platform Build

**Last updated:** 2026-12-05
**Branch:** `thokfoot-batch-1-security-concurrency`
**Latest feature slice:** uncommitted *permanent communities, channels, events and owner tools* pass
**Working tree:** modified · **6 commits ahead of `origin`, not pushed**

This is the running handoff. It records what was done, why, what was actually
verified, and the exact next steps, so the next session can start without
re-reading the whole history. Read `docs/PHASE0_AUDIT.md` for the gap analysis
against the product spec, and `docs/PLATFORM_EXPANSION.md` for the earlier
Phase 1–5 social layer.

### Update 2026-12-05 — permanent-community pass (uncommitted)

Migration **v9** separates the community from the session: new `join_policy`,
`cover_key`, `archived_at`, `last_activity_at`; channel description/active/
read-only/default flags; reactions, per-channel reads, mutes; and
`community_events` with a nullable `session_id` that is set to NULL if a session
is removed. Private communities are backfilled to approval. There is no delete
path for a community, only `archived_at`.

Server: `communityRoutes.js` gained `GET /mine`, `GET /events/upcoming`,
owner-only channel CRUD (12 active-channel cap), read markers, paginated and
searchable channel history, message edit/soft delete/pin/reactions, community
and channel mute, event create/edit/cancel, and the moderation queue. Join now
returns `active` for open/invite and `pending` only for approval. Tests:
`communityLifecycle.test.js` (6) added; `platformExtras.test.js` expects v1–9;
**82/82 pass, exit 0**.

Client: new `CommunityChat`, `MyCommunitiesView`, `OwnerDashboardView` and
`CreateCommunityWizard`; `CommunityView` embeds persistent chat plus events and
host tools; discover cards show real counts, language and join policy; home has
your communities and upcoming events; desktop top nav is Home / Discover /
My Communities / Story Worlds / Live Activities with notifications and an
account menu, mobile bottom nav is Home / Discover / My Communities /
Activities / My Space. Build passes (exit 0, chunk-size warning only).

Docs: `docs/COMMUNITY_PLATFORM.md` records the model, permissions, API and
pending items; `docs/wireframes.html` now has frames 15–23; ten screenshots in
`docs/screenshots/`. A mobile chat overflow found during the seeded run was
fixed with `min-w-0` grid columns. Not verified: realtime (chat polls every 6 s),
live sessions in the browser, screen readers, high contrast.

---

## 1. What the project is now, and what it is becoming

The shipped code is **Roleplay Worlds, story-worlds first**: a phone-OTP PWA
where people create characters, host or join live text roleplay rooms, watch as
spectators, take part in polls and recaps, and (most recently) discover, create
and join **communities** that run scheduled text sessions.

The target product is a **multi-generation community platform**: communities and
group conversation become the centre of gravity, and Story Worlds becomes one
category inside it. That reframing — not the feature list — is the bulk of the
remaining work. Everything shipped so far is additive: no Story Worlds table,
room lifecycle, seat rule, recap or poll was changed.

---

## 2. Session timeline (what was actually done)

### 2.1 Backup before touching anything

- Annotated tag **`backup/pre-spec-20261205-1918`** marks the exact tree from
  before the spec work started. To inspect or restore:
  `git show backup/pre-spec-20261205-1918 --stat`.

### 2.2 Phase 0 audit — `fb4057a`

`docs/PHASE0_AUDIT.md` (read-only audit at revision `c178af6`):

- Inventory of the client, server, schema, tests and deploy setup.
- Gap matrix: what the spec asks for vs. what exists, per section.
- Reuse candidates (auth, roles, moderation, community CRUD, WS chat, i18n,
  admin console, backups) and rebuild candidates (home, navigation, chat model).
- Proposed schema additions and the six decisions that had to be made before
  Phase 1. All six were subsequently decided (see §3).
- One correction applied to the audit: the **payments section was wrong** —
  payments default to `disabled`, and `/api/payments/checkout` returns 503.

### 2.3 First spec slice — `da178e8` (15 files, +1246 / −48)

**Server**

- `server/src/ageBands.js` (new) — the whole age model in one place:
  `AGE_BANDS` (`all_adults` 18+, `adults_18_24`, `adults_25_44`, `adults_45_59`,
  `adults_60_plus`), `DISABLED_AGE_BANDS` (teens/children, rejected everywhere),
  `ageFromDob` (UTC-safe whole years), `bandForAge`, `normalizeAgeBand`
  (`adults` → `all_adults`), `bandMinAge`, `isAgeEligible`, `isDisabledAgeBand`.
- `server/src/schemaMigrations.js` — **migration 8** `age-bands-and-community-chat`
  (the array is sorted by version, so 8 is defined before 7):
  - backfills `users.age_band` from the declared DOB already on file,
  - normalises `communities.age_group` and derives `communities.min_age`,
  - creates `community_channels` (`general`/`topic`/`announcement`/`events`),
  - creates `community_messages` (masked content, `reply_to_id`, `pinned_at`,
    `edited_at`, `deleted_at` — columns exist, endpoints do not yet),
  - creates `community_message_reports` with its own status CHECK,
  - gives every existing community a `general` channel.
- `server/src/routes/communityRoutes.js` — age enforcement and chat:
  - list/detail filter by eligibility (viewer age ≥ `min_age`), anonymous
    visitors still see the catalogue;
  - creating or patching a community with a teen/child band or a band younger
    than the owner's own is refused (server-side, not UI-only);
  - `GET /:id/channels`, `GET /channels/:channelId/messages`,
    `POST /channels/:channelId/messages` (rate-limited, word-masked),
    `POST /messages/:messageId/report`, `GET /:id/moderation`,
    `PATCH /:id/moderation/:reportId`;
  - `ensureGeneralChannel` keeps chat reachable for communities created
    before migration 8;
  - `BLOCKED_SENDER_CLAUSE` hides messages from anyone the member blocked;
  - `PATCH /:id` is owner-only.
- `server/tests/communityChatAge.test.js` (new, 4 tests): age gating on list and
  detail, chat + block filtering, message report → moderator queue, and the
  moderator permission boundary.

**Client**

- `App.jsx` — role switch (`switchMode`) that persists `primary_mode`, plus the
  inline safety / inbox / theme-detail / studio pages.
- `AppChrome.jsx` — avatar menu **role switcher** (Audience ⇄ Group Owner) and
  the nav wiring; audience and owner are choices, never a lock-in.
- `CommunitiesView.jsx` — age-band filter and badges, and an age picker in the
  create form.
- `CommunityView.jsx` — rules → chat → sessions stacked (no tabs), chat is
  members-only, 320 px scroll area, per-message **Report** only.
- `ReportModal.jsx` + `lib/social.js` — new `community_message` report target
  and `AGE_BAND_OPTIONS` / `ageBandLabel`.
- `i18n/locales/en.json` — new English keys only; the other 11 locales fall
  back to English until translated.

### 2.4 Flow chart, wireframes and UI/UX write-up (no repo change)

Delivered as a Freebuff doc artifact rather than a repo file:

- **"Site Flow, Wireframes & UI/UX — Roleplay Worlds"**
- Link: `/#artifact=01a246bd-2bd9-7645-886b-02f86e408851`
- ~144 blocks, 8 sections:
  1. Navigation model — the 15 `nav` values in `App.jsx`
     (`home` default, `flow`, `lobby`, `explore`, `communities`, `community`,
     `games`, `myspace`, `profile`, `characters`, `studio`, `safety`,
     `notifications`, `referrals`, `theme-detail`, `admin`) and the
     `activeRoomId` overlay.
  2. Master site flow chart + the signed-in loop.
  3. Six journey charts (first visit, join a community, host a community,
     switch role, report something, story room).
  4. Twelve wireframes (desktop + mobile) for the main surfaces.
  5. Design system: tokens `#08060d` / `#d946ef` / `#f5b544` / `#f7f3ea` and
     the `rw-*` class vocabulary in `client/src/index.css`.
  6. Screen-by-screen UX notes (states, empty states, error states).
  7. Cross-cutting: accessibility, i18n/RTL, state model.
  8. Ten structural gaps.
- Two claims were corrected against the code after writing: the community page
  has **no tabs**, and message rows carry **only a report flag** (no reply).

---

## 3. Decisions made (and the reasoning to preserve)

| Decision | Choice | Why |
| --- | --- | --- |
| Age model | Adult bands only: 18+, 18-24, 25-44, 45-59, 60+ | Signup already refuses under-18 and collects DOB; teen/child bands stay closed until age assurance and minor moderation exist |
| Eligibility rule | Viewer age ≥ the space's `min_age` | An older member can enter a younger-skewing adult space; the reverse is refused |
| Who may create which band | Own band or younger, never younger than the owner | Stops an 18-year-old opening a 60+ space they cannot moderate |
| Community chat transport | REST + 5 s polling, not a new WebSocket channel kind | Reuses auth, masking and rate limits; no new WS protocol surface |
| Message reports | New `community_message_reports` table | The `reports` CHECK constraint would need a full table rebuild to add a target |
| i18n | English keys only, other locales fall back | 12-locale translation is a separate, reviewable pass |
| Flow/wireframe deliverable | Doc artifact, not a repo file | It is a document to read, not code; the repo stays source-only |
| Role model | Audience / Group Owner chosen after login, switchable | Spec forbids role lock-in |

**Non-negotiables still standing (do not regress):**

- Payments **disabled** (`payment_mode: disabled`), checkout returns 503.
- Media uploads **disabled** (`media_uploads_enabled: false`).
- No minor spaces, no fake members/counts/verification badges.
- Direct messages remain disabled pending a safety review.
- Story Worlds rooms, seats, recaps and polls untouched.
- Report and block enforced server-side, not just hidden in the UI.
- No claims of real-time image generation or real-time translation.

---

## 4. Verification record

Run **before** commit `da178e8`, on the exact committed tree:

| Check | Command | Result |
| --- | --- | --- |
| Server tests | `cd server && npm test` | **76/76 pass** (72 before + 4 new) |
| Client tests | `cd client && npm test` | **10/10 pass** |
| Client build | `cd client && npm run build` | exit 0 |

Browser-verified in the running preview at the time: age filter on the community
list, a `25-44` badge rendering from the API value, sending a chat message in a
joined community, and Owner mode persisting `primary_mode=owner` across reload.

**Not verified (be explicit next time):** RTL visual layout, high-contrast and
text-scaling passes, the moderation queue UI with a real report, and any
chat behaviour under two simultaneous clients. Tests were not re-run at commit
time because no file changed between the run and the commit.

---

## 5. How to run this locally

Server (port 4200 so the owner's 4000 server is untouched):

```bash
cd server
DATABASE_PATH=./tmp/dev.sqlite DEMO_OTP_MODE=true \
PORT=4200 CLIENT_ORIGIN=http://127.0.0.1:5175 npm run dev
```

Client:

```bash
cd client
VITE_API_BASE=http://127.0.0.1:4200 npx vite --host 127.0.0.1 --port 5175
```

Demo sign-in (no SMS):

1. `POST /api/auth/request-otp` with `{ "phone": "9876543210" }`
2. Response contains `demo_otp: "123456"`
3. `POST /api/auth/verify-otp` with
   `{ phone, otp, username, display_name, dob_declared, guidelines_accepted: true }`

Ports/processes from the last session: client `127.0.0.1:5175`, API
`127.0.0.1:4200` (temp SQLite). Stop the client with
`taskkill //PID <pid> //F`; find the API with
`netstat -ano | grep ":4200.*LISTENING"`.

> **Never touch port 4000.** That is the owner's own long-running server
> (production config, `otp_webhook`, Telegram).

---

## 6. Known blockers and gotchas

1. **Teen and child bands are blocked** on age assurance plus a moderation model
   for minors. The spec permits this deferral; the API rejects those values.
2. **`communities.audience` has `CHECK (audience IN ('adults'))`.** Any
   non-adult audience value needs a SQLite table rebuild (create-new, copy,
   drop, rename) in a migration — `ALTER TABLE` cannot change a CHECK.
3. **The repo lives outside the Freebuff workspace**
   (`C:\Users\Mind\.copilot\copilot-worktrees\roleplay-worlds\thokfoot-effective-fortnight`).
   File tools that resolve inside the workspace fail there; use
   `run_terminal_command` with `cd "<repo>"` and `sed`/`grep`/`cat`.
4. **Never run migrations against the project's configured database.** Use a
   throwaway `DATABASE_PATH` for every local run.
5. Migration 8 is defined **before** version 7 in the source array; the array is
   sorted by version at runtime. Keep new migrations' placement sane and their
   version numbers unique.
6. Doc artifacts: `replaceBlock` needs the block index **and** its current hash;
   append with `appendToTab` on `tab-1`.

---

## 7. Next steps, in the order I would take them

### Phase 1 remainder — finish the community surface

- Owner dashboard: membership growth, join requests, reports, session
  attendance, with real numbers only (no invented counts).
- Create-community wizard: steps for name/purpose → category → age band →
  visibility → rules → first session, instead of one long form.
- Add the four missing categories so the picker and the API agree.

### Phase 2 — conversation quality

- Unread counts and a `last_read_at` per member per channel (polling already in
  place; this is the missing state).
- Mute a channel, reply threads (the `reply_to_id` column exists), reactions
  (needs a table), edit/delete/pin (columns exist, endpoints do not).
- Announcement and events channel kinds (already allowed by the CHECK).

### Phase 3 — Story Worlds as a category

- Demote Story Worlds into a community category without touching `rooms`,
  `room_seats`, recaps or polls. Criterion: existing story flows keep passing
  their tests unchanged.

### Phase 4 — accessibility and i18n hardening

- High-contrast toggle, A+/A− text scaling, skip link, focus order and RTL
  visual QA (Arabic, Urdu, Hebrew locales already exist in the provider).
- Translate the new community strings into the 11 non-English locales.

### Phase 5 — minors, payments, media (only with explicit approval)

Everything here stays blocked by design until age assurance, moderation and
payment review are all signed off.

---

## 8. File index

| Path | What it is |
| --- | --- |
| `docs/PHASE0_AUDIT.md` | Spec-vs-code gap analysis, reuse plan, schema proposal |
| `docs/SESSION_SUMMARY.md` | **This file** — running handoff |
| `docs/wireframes.html` | Low-fidelity wireframes for every primary screen (desktop + mobile), with per-frame annotations |
| `docs/PLATFORM_EXPANSION.md` | Record of the earlier Phase 1–5 social layer |
| `docs/FRONTEND_REDESIGN_RECORD.md` | Home page / desktop redesign record |
| `server/src/ageBands.js` | Age band model and helpers (single source of truth) |
| `server/src/schemaMigrations.js` | Migrations, including v8 age bands + chat |
| `server/src/routes/communityRoutes.js` | Community CRUD, chat, reports, moderation |
| `server/tests/communityChatAge.test.js` | Age gating, chat, block, report, moderator tests |
| `client/src/App.jsx` | `nav` state machine, role switch, inline pages |
| `client/src/components/AppChrome.jsx` | Desktop nav/sidebar, mobile top bar, role switcher |
| `client/src/components/CommunityView.jsx` | Rules → chat → sessions, members-only chat |
| `client/src/components/CommunitiesView.jsx` | Catalogue, age filter/badges, create form |
| `client/src/lib/social.js` | Categories, interests, age-band options |
| `client/src/index.css` | Design tokens and every `rw-*` primitive |

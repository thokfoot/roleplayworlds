# Community Platform — Redesign Audit & Change Record

Status: working tree changes, not committed.
Branch: `release/production-launch` (base `7c0b7b8`).

This pass reviewed the existing implementation against the permanent-community
brief and made a coordinated change where the UI did not match the implemented
product. It did **not** rebuild the community data model: that model already
shipped in migrations v8–v9 and is covered by tests. The gaps were in the
Audience experience, not the domain.

---

## 1. What was already implemented

| Requirement | Where it lives | Status |
| --- | --- | --- |
| Community is the durable record | `communities` table | Implemented |
| Separate temporary sessions | `community_sessions` (+ `session_id` FK on events) | Implemented |
| Persistent channels | `community_channels` | Implemented |
| Persistent channel messages | `community_messages` (edit, delete, pin, reply) | Implemented |
| Reactions / reads / mutes | `community_message_reactions`, `community_channel_reads`, `community_mutes` | Implemented |
| Membership + approval / invite | `community_members`, `join_policy`, `/:id/join`, `/:id/requests/*` | Implemented |
| Owner / moderator permissions | `communityRoutes.js` role checks; tests "only the host changes roles…" | Implemented |
| Events | `community_events`, owner dashboard Events tab | Implemented |
| Moderation queue | `community_message_reports`, `/:id/moderation` | Implemented |
| Archive without deleting history | `/:id/archive`, test "Archive stops new access without deleting…" | Implemented |
| Discovery API | `GET /api/communities` with query, category, language, visibility, age, live, mine | Implemented |
| Personal hub API | `GET /api/communities/mine` (unread, last message, next event) | Implemented |
| Create wizard | `CreateCommunityWizard.jsx` (identity, access, audience, channels) | Implemented |
| Owner dashboard | `OwnerDashboardView.jsx` (overview, channels, events, members, moderation, settings) | Implemented |
| My Space preferences | `MySpaceView.jsx` (language, text scale, interests, privacy) | Implemented |
| Adult-only bands | `ageBands.js`, server-side eligibility checks | Implemented (teens closed) |

Lifecycle separation is explicit in migration v9: a session references its
community, never the reverse; ending a session updates only the session row.
Test: *"Permanent community: ending a live session leaves the community,
channels and history intact"*.

---

## 2. Product-model correction

The first pass of this work treated the permanent-community system as the
primary product and rewrote the primary navigation around it. That was wrong.
Roleplay Worlds is chat-room-first, and the required journey remains:

> Choose genre → Explore theme → View story world → Enter chat room →
> Participate or spectate.

That navigation change has been reverted. Communities stay a first-class
*secondary* feature: the backend, migrations v8–v9, routes, moderation, owner
tools and existing data are untouched, and the surviving Audience entry points
are the home page section, My Space and the account menu.

### What the first pass got wrong

1. **Communities replaced Genres and Explore Rooms** in the desktop bar and
   displaced Story Worlds from the mobile bar, so primary discovery no longer
   matched the product.
2. **`GenresView` and `FlowView` became unreachable.** The routes stayed in
   `App.jsx`, but the only links to them were removed.
3. **`RoomsView` survived only through a "See all" button gated on
   `rooms.length > 0`**, so an empty database left no route to the rooms list.
4. **A bar labelled "Live Activities" called the scroll-to-Live-Rooms action**,
   claiming an Activities screen it never opened.
5. **Home faked a hierarchy**: the community section was numbered 01, ahead of
   Live Rooms and Story Worlds.

---

## 3. Changes in this correction

### `client/src/components/AppChrome.jsx`

- Desktop links restored to **Home · Genres & Themes · Explore Rooms · Live
  Rooms · Story Worlds · How It Works**, with the original ids `lobby`,
  `genres`, `rooms`, `live`, `explore`, `flow`.
- The Live Rooms entry keeps its label and its scroll action together, so the
  label no longer promises an Activities screen.
- The account menu gained a **Communities** entry (`nav.communities`) so the
  secondary feature remains reachable from desktop chrome.

### `client/src/App.jsx`

- Bottom navigation restored to **Home · Genres · Rooms · Story Worlds · My
  Space**, ids `lobby`, `genres`, `rooms`, `explore`, `myspace`. Every tab opens
  its own screen; My Space keeps its auth gate.
- Removed the now-unused `Trophy` and `Users` imports and the `my-communities`
  auth guard on the top bar (that destination is no longer a primary link).

### `client/src/components/HomeView.jsx`

- The community section is kept but moved **below Live Rooms and Story
  Worlds**: Live Rooms 01, Story Worlds 02, Explore communities 03, Games 04,
  How It Works 05, Recaps 06, Safety 07. The last two also fix a duplicate
  "05" introduced by the first pass.
- Removed the unused `currentUser` prop added earlier.
- Card content is unchanged and still real-data only: member counts, live badge
  only when `live_session_count > 0`, real event rows, honest empty state.

### `client/src/i18n/locales/en.json`, `hi.json`

- Kept `home.discoverCommunities` (used by the home sub-heading); removed
  `nav.discoverShort` and `nav.activitiesShort`, which no longer have a slot.

### Backend

- No change. `git diff server/` is empty: migrations v8–v9, the 45 community
  routes, moderation, the owner dashboard and existing community data are
  untouched. No payment, media-upload or auth setting was modified.

---

## 4. Verification

| Check | Command | Result |
| --- | --- | --- |
| Client production build | `cd client && npx vite build` | pass (exit 0) |
| Client tests | `cd client && npm test` | 10/10 pass |
| Server tests | `cd server && npm test` | 116/116 pass |
| Server diff | `git diff --stat server/` | empty |
| Desktop nav 1280 / 1440 | browser inspection | Home · Genres & Themes · Explore Rooms · Live Rooms · Story Worlds · How It Works; no horizontal overflow (1265 < 1280, 1425 < 1440) |
| Desktop nav targets | click each link | Home → hero; Genres & Themes → Genres catalogue; Explore Rooms → rooms list (empty DB); Live Rooms → smooth-scrolls the home page to `#live-rooms` (verified at 1440: scrollY 488, section top 96 px); Story Worlds → story library; How It Works → 5-step flow |
| Mobile nav 320 / 390 / 768 | browser inspection | Home · Genres · Rooms · Story Worlds · My space; labels untruncated at 320 px (no overflow: 305 < 320, 376 < 390, 753 < 768) |
| Mobile nav targets | tap each tab | Home → hero; Genres → catalogue; Rooms → rooms list; Story Worlds → story library; My space → auth modal when signed out |
| Rooms with empty database | `GET /api/rooms` → `{"rooms":[]}` | rooms list still opens with zero rooms, via the nav entry rather than a `rooms.length` gate |
| Home section order | DOM order + full-page screenshot | `live-rooms`, `story-worlds`, `communities`, `games`, `how`; numbered 01–05 |
| Communities reachability | click "All communities" in the home section | opens the Communities screen ("Find your people") |

### Seeded verification pass (temporary data, removed afterwards)

A throwaway account (`audit_tester`, email `audit.verify2@example.com`) signed
up through the real email-code API on the local dev database. With it, one
community ("Audit Book Circle"), one scheduled event and one live session were
created through the real endpoints, verified, and then deleted again.

| Surface | Observed |
| --- | --- |
| Home `#communities` section | "YOUR COMMUNITIES" card with name, category, a "1 live" badge, real "1 members" count and an "Open" action; "UPCOMING EVENTS" row with community name, formatted start time and SCHEDULED badge |
| Account menu at 1440 | 11 items including **Communities**, between "My space" and "Profile"; clicking it opened the Communities screen |
| Communities screen | Seeded card with 1 member, 1 live, language, join policy, "Hosted by Audit Tester" and a host badge |
| My Space | "My communities 1 — Audit Book Circle — ACTIVE · HOST" |
| Cleanup | communities, members, channels, messages, events and sessions back to 0; users back to 5; browser signed out; home shows the honest empty state again |

Environment notes from that pass: the dev database was still on schema version
7, so starting the current server applied migrations up to version 12 (a copy of
the database was taken beforehand and all seed rows were removed by id). The API
process now runs with `NODE_ENV=development`; the previously running process used
`NODE_ENV=production` together with a non-localhost `WEBAUTHN_RP_ID` that is not
recorded in the worktree, so that exact configuration was not reproduced.

The Live Rooms entry was re-checked with a real mouse click once the preview
tab was actually visible: the home page smooth-scrolled to `#live-rooms`
(scrollY 488, section top 96 px, clear of the sticky header). An earlier attempt
saw no movement because the tab was hidden and Chromium dropped the scroll; that
was a harness limitation, not app behaviour.

---

## 5. Remaining gaps against the brief

These are real and not claimed as done:

1. **High-contrast mode** — text scaling exists in My Space; a contrast toggle
   does not.
2. **Standalone moderator dashboard** — moderation is an owner-dashboard tab,
   correctly role-gated, but there is no separate moderator landing route.
3. **Month/calendar view for events** — events are a chronological list with
   create/edit; no calendar grid.
4. **Dedicated search-results screen** — search is inline filtering on Discover,
   not a results page.
5. **Community activity/game screen** — activities exist at platform level and
   inside sessions; there is no in-community activity surface.
6. **Member profile pages** — the member directory lists public handles only; no
   per-member profile route.
7. **Deletion request flow** — archive is implemented and confirmed in the
   owner dashboard; owner-requested permanent deletion is not.
8. **Wireframes for the community screens** — `docs/wireframes.html` still
   predates this pass; this record documents the shipped layouts instead.
9. **Deployed verification** — none; this is local only, and the worktree
   changes are uncommitted.

---

## 6. How to re-check

```bash
# API
cd server && PORT=4000 npm start
# Client
cd client && npx vite --host 127.0.0.1 --port 5173
```

1. Home at 1280: Live Rooms 01, Story Worlds 02, Explore communities 03.
2. Desktop bar: the six primary links above open the six screens listed.
3. Mobile at 320/390: bottom bar reads Home / Genres / Rooms / Story Worlds /
   My space, with Story Worlds openable as a tab.
4. Delete all rows from `rooms` (or use a fresh DB) and confirm Explore Rooms
   still opens from the bar.
5. Signed in: the account menu shows **Communities**, and My Space lists joined
   communities.
6. End a live session and confirm the community, channels and message history
   remain (covered by the server test, but worth a manual pass).

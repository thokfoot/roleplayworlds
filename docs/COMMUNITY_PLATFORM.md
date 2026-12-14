> **LEGACY / NOT THE PRODUCT DIRECTION.** The permanent-community platform described here is rejected and not reachable from the primary navigation. It remains in the codebase for rollback only. Current product architecture: `docs/ROOM_FIRST_ARCHITECTURE.md`.

# Permanent Communities — Architecture and Implementation Record

**Date:** 2026-12-05
**Branch:** `thokfoot-batch-1-security-concurrency`
**Scope:** replace the session-oriented community model with permanent communities,
persistent channels and separate events/sessions.

This document records what is actually in the code, what was verified, and what
remains a proposal. It is not a feature wish list. Anything marked *pending* has
no working implementation behind it.

---

## 1. Product model

The durable hierarchy is:

**Platform → Community → Members → Channels → Messages**

Temporary activity sits beside it, not above it:

**Community → Events → Live sessions**

A community row is never a session. `community_sessions` still has its own
lifecycle and parent-independent rows. Ending a session, emptying a channel or
cancelling an event touches only that object; the community, its memberships and
its channel history stay.

| Event | Community | Membership | Channels | Messages |
| --- | --- | --- | --- | --- |
| Last member leaves | stays | removed for that user | stay | stay |
| Session ends | stays | stay | stay | stay |
| Event cancelled | stays | stay | stay | stay |
| Channel disabled | stays | stay | hidden, row kept | stay |
| Community archived | stays (archived_at set) | stay | stay | stay |

Archive is not delete. There is no hard delete path for a community in the API;
`POST /:id/archive` only sets `archived_at` and hides the space.

---

## 2. Data model (migration v9)

Existing tables reused: `communities`, `community_members`,
`community_channels`, `community_messages`, `community_sessions`,
`community_reports`.

Migration `9 — permanent-communities-channels-events` adds:

| Object | Purpose |
| --- | --- |
| `communities.join_policy` | `open` / `approval` / `invite`, independent of visibility |
| `communities.cover_key` | named cover token, no stock image URL |
| `communities.archived_at` | soft archive timestamp |
| `communities.last_activity_at` | maintained by a trigger on message insert |
| `community_channels.description` | one-line purpose shown to members |
| `community_channels.is_active` | disabling keeps the row and history |
| `community_channels.is_read_only` | announcement channels |
| `community_channels.is_default` | marks the seeded general channel |
| `community_message_reactions` | `(message_id, user_id, emoji)` primary key |
| `community_channel_reads` | per-user unread marker per channel |
| `community_mutes` | community mute and channel mute (`channel_id = 0` for the whole community) |
| `community_events` | scheduled object with its own status and optional `session_id` |

Indexes added for pinned messages, member status lookups and upcoming events.

### Relationships and deletion behaviour

- `community_events.community_id` → `communities(id)`; events die only with the
  community row itself, which the API does not delete.
- `community_events.session_id` → `community_sessions(id) ON DELETE SET NULL`, so
  deleting a session cannot delete the event or its community.
- Reactions, reads and mutes cascade from their message/channel/user, not from a
  session.
- Reports keep referencing the message; message deletion is soft
  (`deleted_at`), so moderation history survives.

### Migration safety

- Runs inside `BEGIN IMMEDIATE` per migration, as the existing runner already did.
- Only `ADD COLUMN` with constant defaults, `CREATE TABLE IF NOT EXISTS`,
  `CREATE INDEX IF NOT EXISTS`, `CREATE TRIGGER IF NOT EXISTS`, and two backfills.
- No `DROP`, no `DELETE`, no table rebuild.
- `last_activity_at` is backfilled from each community's `created_at`; no new
  timestamps are invented.
- Existing private communities are backfilled to `join_policy = 'approval'`,
  preserving the behaviour they had before the column existed.
- `platformExtras.test.js` now asserts migrations `[1..9]`.

---

## 3. Permissions

Server-side checks in `communityRoutes.js`; the client never sends a role.

| Action | Visitor | Member | Moderator | Owner |
| --- | --- | --- | --- | --- |
| Read public community, channels metadata | yes | yes | yes | yes |
| Read private community | no | yes | yes | yes |
| Read channel messages | public preview rules | member | member | member |
| Post in a channel | no | yes (not read-only) | yes | yes |
| Edit/delete own message | — | yes | yes | yes |
| Pin / unpin | no | no | yes | yes |
| Create / rename / disable channel | no | no | **no** | yes |
| Change visibility, join policy, rules, limit | no | no | **no** | yes |
| Approve/reject join requests | no | no | yes | yes |
| Assign/remove moderator, remove member | no | no | yes (not owner) | yes |
| Schedule / cancel event | no | no | yes | yes |
| Archive community | no | no | **no** | yes |
| Platform admin tools | staff only | staff only | staff only | staff only |

Owner powers are scoped to communities the user owns (`isOwner`), not to a
global mode. Moderator powers require an active membership with role
`moderator`. Owner mode in the UI changes navigation only; every endpoint
re-checks membership.

---

## 4. API changes

Added or changed under `/api/communities`:

| Method and path | Change |
| --- | --- |
| `GET /` | filters by category, language, visibility, age band, live state; returns real member counts |
| `POST /` | validates `join_policy`, `cover_key`, `age_group`; rejects teen/child bands with 400 |
| `GET /mine` | memberships with role, unread total, last message, next event |
| `GET /events/upcoming` | events from the caller's communities only |
| `GET /:id` | adds `join_policy`, `cover_key`, `archived_at`, viewer role |
| `PATCH /:id` | owner-only settings update (identity, access, rules, limit) |
| `POST /:id/join` | `open`/`invite` → `active`; `approval` → `pending` |
| `POST /:id/leave` | owner cannot leave; must archive |
| `POST /:id/archive` | owner-only soft archive |
| `GET /:id/channels` | includes description, read-only flag, mute state, unread count |
| `POST /:id/channels` | owner-only; 12 active-channel limit; 409 on duplicate name |
| `PATCH /:id/channels/:channelId` | owner-only; rename, description, read-only, disable |
| `DELETE /:id/channels/:channelId` | owner-only; refuses the default general channel; disables rather than deletes |
| `POST /channels/:channelId/read` | stores the unread marker |
| `GET /channels/:channelId/messages` | paginated history (`before`, `limit`) plus `search` |
| `POST /channels/:channelId/messages` | membership + read-only + capacity checks; optional `reply_to_id` |
| `PATCH /messages/:messageId` | author-only edit |
| `DELETE /messages/:messageId` | author or moderator/owner; soft delete |
| `POST /messages/:messageId/pin` | moderator/owner |
| `POST /messages/:messageId/reactions` | toggles one emoji per user |
| `POST /:id/mute`, `DELETE /:id/mute` | community mute |
| `POST /:id/events` | moderator/owner; `title`, `kind`, `starts_at`, `location` |
| `PATCH /:id/events/:eventId`, `DELETE /:id/events/:eventId` | edit or cancel an event |
| `GET /:id/moderation`, `PATCH /:id/moderation/:reportId` | moderator queue |

Sessions keep their existing endpoints (`/:id/sessions`,
`/sessions/:sessionId/start|end|ws-ticket|messages`). No session endpoint was
removed or re-pointed at a channel.

---

## 5. Frontend surfaces

| Surface | Component | Navigation id |
| --- | --- | --- |
| Discover communities | `CommunitiesView` | `communities` |
| Community home + persistent chat + events | `CommunityView` + `community/CommunityChat` | `community` |
| My Communities hub | `MyCommunitiesView` | `my-communities` |
| Owner/moderation dashboard | `OwnerDashboardView` | `owner-dashboard` |
| Create wizard | `CreateCommunityWizard` | modal from discover/hub |
| Home personal sections | `HomeView` | `lobby` |
| My Space (text size, preferences) | `MySpaceView` | `myspace` |

Desktop top navigation is now **Home · Discover Communities · My Communities ·
Story Worlds · Live Activities**, plus a Notifications button and an account menu
(My Space, Profile, Group Owner Dashboard, Characters, Master Studio, Safety,
Notifications, Referrals, mode switch, sign out). Mobile bottom navigation is
**Home · Discover · My Communities · Activities · My Space**.

Chat polls every six seconds (`CommunityChat`) — it is not a WebSocket channel
feed. History, replies, reactions, pins, edits, soft deletes, search, unread
markers and mutes all round-trip through the API.

---

## 6. Verification

- **Server tests:** `cd server && npm test` → **82 pass / 0 fail**, exit 0.
  Includes the new `communityLifecycle.test.js` (6 tests): session isolation,
  leave/rejoin with history intact, join-policy outcomes, owner-only channel
  control with history retention, chat actions/unread/reactions/pins/deletes,
  and archive safety.
- **Client build:** `cd client && npm run build` → success, exit 0; only the
  existing chunk-size warning.
- **Manual, seeded run:** temp SQLite with three adult accounts, two owned
  communities, one 60+ community, channels, messages, a reply, a reaction, a
  pin, unread markers and an event. Discover, community chat, My Communities,
  owner dashboard and all three wizard steps were opened at 1280 px and the
  first three at 390 px. A horizontal overflow in the chat grid was found at
  390 px and fixed with `min-w-0` on both grid columns and
  `minmax(0, …)` tracks; page `scrollWidth` now equals `clientWidth` (376).
- **Screenshots:** `docs/screenshots/` — ten images listed in section 8.

### What was not verified

- No second simultaneous browser session, so multi-user presence and live
  message arrival are not exercised. Chat uses polling, not push.
- Live sessions were not started in the seeded run; the session endpoints and
  Story Worlds flows are covered by the existing suite, not by a new click-through.
- No real mobile device, screen reader, or 200% browser zoom pass.
- High-contrast and reduced-motion modes do not exist; see pending items.

---

## 7. Pending, with reasons

| Item | Why it is not shipped |
| --- | --- |
| Per-room / per-community language filter for live rooms | the room record has no language field; filtering would be client-side fiction |
| Separate Join vs Log-in flow | backend has a single OTP entry point |
| Privacy / Terms pages | no pages exist in the app; footer links open the safety surface |
| Event month calendar | events render as a list; a real calendar needs month-range API support and was not built |
| Member profile page | directory shows public handle and role only; no profile route exists |
| Notification preferences screen | notification toggles live in My Space; no dedicated preferences page |
| High contrast / reduced motion | labelled *proposed* in the wireframe; not implemented |
| Dedicated moderation queue for all reports | community moderation tab lists community reports; platform-wide queue is admin-only |
| Teen / child communities | blocked by design; server rejects disabled age bands |
| Payments, media uploads, adult-content features | remain disabled (`PAYMENT_MODE=disabled`, `MEDIA_UPLOADS_ENABLED=false`) |
| Direct messages | intentionally absent |

---

## 8. Screenshot index

| File | Surface |
| --- | --- |
| `communities-discover-desktop-1280.png` | Discover, filters, real counts |
| `communities-discover-mobile-390.png` | Discover at 390 px |
| `community-chat-desktop-1280.png` | Channel rail, pinned message, replies, reactions |
| `community-chat-mobile-390.png` | Same conversation at 390 px |
| `my-communities-desktop-1280.png` | Role, unread, next event |
| `my-communities-mobile-390.png` | Personal hub at 390 px |
| `owner-dashboard-desktop-1280.png` | Overview, real counters, events |
| `create-community-step1-desktop-1280.png` | Identity and cover token |
| `create-community-step2-desktop-1280.png` | Audience, access, join policy |
| `create-community-step3-desktop-1280.png` | Starting channels and rules |

---

## 9. Running it

```bash
# API
cd server && npm run dev

# client (separate terminal)
cd client && npm run dev

# checks
cd server && npm test
cd client && npm run build
```

For a fresh demo, seed users through the normal OTP flow or a throwaway script
against a separate `DB_PATH`; never seed the configured production database.
The screenshots above came from a temporary SQLite file and a server on
`127.0.0.1:4010`, not from the default `server/data` database.

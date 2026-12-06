# Room-First Architecture (current product direction)

Date: 6 December 2026

The permanent Community platform is **not** the product direction. It remains in the
codebase as legacy, quarantined functionality and is not reachable from the primary
navigation or the Home page. The primary experience is a genre → theme → visual world
→ temporary chat room flow.

## Navigation (implemented)

Desktop top bar: Home · Genres & Themes · Explore Rooms · Live Rooms · Story Worlds ·
How It Works. Account menu: My Space, Profile, Characters, Studio, Safety,
Notifications, Referrals, plus Audience / Host mode.

Mobile bottom bar: Home · Genres · Rooms · Story Worlds · My Space. The old
"Live Activities" slot was replaced by Genres.

Removed from primary navigation: Discover Communities, My Communities, Owner Dashboard.
Home no longer renders the "Your communities", upcoming community events, or community
catalogue sections.

## Catalogue model

- **Genre** — catalogue metadata (`server/src/taxonomy.js` `GENRES`,
  `client/src/lib/genres.js`). 19 genres are seeded, including Fantasy, Romance,
  Mystery, Thriller, Horror, Adventure, Science Fiction, Comedy, Historical,
  Supernatural, Anime-inspired, Gaming, Casual Conversations, Friendship, Travel,
  Education, Hobbies, Drama, General Discussion.
- **Theme** — reusable story/world record. It owns `genre`, `thumbnail_url`,
  `background_url`, `visual_status`, `visual_provider`, `visual_generated_at`,
  `visual_prompt`, `visual_seed` and its generated files in `theme_assets`.
- **Room** — a temporary instance of a theme, with its own host, seats, duration,
  status, capacity and recap. Many rooms may use the same theme over time.
- **Participant / character** — existing seats and character records; joining a room
  creates no permanent membership.

## Genres & Themes screen (`client/src/components/GenresView.jsx`)

Two levels on one route (`nav === 'genres'`):

1. **Genre grid** — every genre with its theme count, live-room count and a large
   thumbnail taken from one of its themes.
2. **Genre detail** — search by theme title/description/atmosphere, language filter,
   and a card per theme with thumbnail, description, genre and language labels. Each
   card opens the theme detail (cast, atmosphere, host/enter actions) before anything
   is joined or hosted.

Story Worlds (`nav === 'explore'`) stays a separate, broader discovery surface; Explore
Rooms stays the live-room lobby. No permanent community is created anywhere in this flow.

## Room setup (Studio form → `POST /api/rooms`)

| Field | Values |
| --- | --- |
| `theme_id` | existing theme (sets default title/description/roles) |
| `title` | up to 80 chars |
| `topic` | up to 250 chars, shown as the room premise |
| `room_type` | `live` or `scheduled` |
| `scheduled_start_at` | ISO time, 1 minute to 14 days ahead, required for `scheduled` |
| `language_code` | ISO 639-1 (`en`, `hi`); otherwise inherits the theme language |
| `capacity` | 2–6 total seats (1 host + up to 5 cast) |
| `duration_minutes` | 20, 30 or 40 |
| `spectator_access` | `open_preview` or `approval_only` |
| `cast_price_inr` / `spectator_price_inr` | accepted but the payment UI stays disabled |

Unchanged seat model: seat 1 is the host, seats 2–5 are cast roles, seat 6 is the
flexible extra cast seat. `POST /api/rooms/:id/seats/:n/ai-npc` fills a cast seat with
an AI character (seat 2–6, never a real participant's seat). A scheduled room is stored
as `status = 'live'` with `scheduled_start_at` in the future; joining before that time
returns **403 `ROOM_NOT_STARTED`**, and joining cast beyond `capacity` returns
**409 `ROOM_FULL`**.

## Migrations

- `server/src/schemaMigrations.js` version 10 `theme-genres-and-visual-assets`:
  `themes.genre` (backfilled from `category`), `thumbnail_url`, `background_url`,
  `visual_status`, `visual_provider`, `visual_generated_at`.
- version 11 `ai-visuals-avatar-generation-and-room-setup`:
  - `themes.visual_prompt`, `themes.visual_seed`
  - `theme_assets` table (`theme_id`, `kind`, `asset_key`, `url`, `provider`, `model`,
    `prompt`, `seed`, `created_at`, unique per theme/kind/asset_key)
  - `rooms.room_type`, `rooms.capacity`, `rooms.scheduled_start_at`, `rooms.topic`
  - `characters.avatar_ai_generated`

## AI theme visuals (implemented, provider-pluggable)

`server/src/imageGeneration.js` builds one prompt family per theme from its title,
genre, description and atmosphere: thumbnail, room background and one portrait per cast
role. Every asset shares the genre style block and a deterministic seed family
(`assetSeedFor`), so the world looks like one production.

Server-side provider configuration (`server/.env`, never the client):

| Variable | Meaning | Default |
| --- | --- | --- |
| `IMAGE_PROVIDER` | `aihorde` / `pollinations` / `openai` | `aihorde` |
| `IMAGE_API_KEY` | provider key; AI Horde and Pollinations work without one | empty |
| `IMAGE_MODEL` | provider model override | provider default |
| `IMAGE_BASE_URL` | self-hosted or proxy endpoint | provider default |
| `IMAGE_OUTPUT_DIR` | asset directory | `client/public/generated` |
| `IMAGE_TIMEOUT_MS` | per-image timeout | 300000 |
| `IMAGE_CONCURRENCY` | parallel workers (forced to 1 on keyless tiers) | 2 |

Endpoints:

- `GET /api/themes/visual-provider` — provider, `configured`, `needs_key`, `anonymous`.
  Returns no secret material.
- `POST /api/themes/:id/visuals` — theme owner or admin only.
  - never runs on a page visit: the client only calls it from an explicit action
  - when `visual_status = 'generated'` and the thumbnail and background exist, it
    answers `{ cached: true }` and generates nothing
  - `regenerate: true` is admin-only and replaces existing art
  - a run reuses files already on disk for the same deterministic seed, so a partial
    failed run resumes instead of re-billing every asset
  - no provider or no key → **503 `VISUAL_PROVIDER_NOT_CONFIGURED`** with the curated
    fallback; a provider error → **502 `VISUAL_GENERATION_FAILED`** with per-asset
    failures. A curated fallback is never labelled as AI-generated
    (`visual_status = 'fallback'`, `is_ai_generated: false`)
  - on success it writes the files, records `theme_assets`, sets
    `visual_status = 'generated'`, stores the seed family and points each cast role's
    portrait at its generated file.

Keyless providers are rate limited (AI Horde's anonymous queue is slow under load;
Pollinations allows one image per 45 seconds per IP). The adapter honours the provider's
`retry after` hint, spaces keyless submissions and retries 402/429/5xx responses.

## AI avatars (implemented)

- `POST /api/themes/:id/avatar-options` `{ role_name, count }` returns 1–4 portrait
  options in the theme's art direction and stores them under
  `client/public/generated/avatars/`.
- `client/src/components/AvatarStudioModal.jsx` offers those options next to the
  existing curated avatars. Picking one sets the character's `avatar_url` and marks
  `avatar_ai_generated = 1`; the UI labels it "AI portrait".
- A user's real profile photo is never replaced automatically: the modal only writes to
  the character the user is editing, and the profile photo control is untouched.

## AI characters in live rooms (scripted, by design)

`server/src/aiNpcResponder.js` is **not** a language model. Each role key (tte,
chaiwala, co-passenger, stranger, runaway, driver, ex, boss, journalist, barista,
artist, generic) has a pool of pre-written lines; a reply is chosen by keyword match on
the latest message, then by which AI spoke least recently, and is inserted after a
read pause plus a typing delay (`AI_TYPING_MIN_MS` / `AI_TYPING_MAX_MS`). The chosen
line is stored through the same word masker as human messages.

This keeps rooms at zero inference cost and fully predictable, at the price of not
understanding arbitrary conversation. To make these seats model-backed, replace the
body of `generateAiNpcLine()` (single seam used by `scheduleAiNpcReply()`) with a
server-side provider call, keep the same masking, and keep the scripted pool as the
fallback when the provider is unconfigured or fails.
- AI characters are visually distinguished in rooms (AI badge on AI NPC seats).

## Legacy communities

Communities remain in the database and in their own routes/components; they are linked
from none of the primary navigation, the Home page or the room flow. Nothing was
dropped, so the data and screens still work if reached directly.

## Verification (6 December 2026)

- `cd server && npm test` — 90/90 pass, exit 0 (includes
  `tests/aiVisualsAndRoomSetup.test.js`: generation + cache + admin-only regeneration,
  avatar options, room setup fields, capacity and scheduled-start enforcement).
- `cd client && npm run build` — pass, exit 0 (chunk-size warning only);
  `client/dist/generated/` contains the theme and avatar images.
- **Real theme generation** (`IMAGE_PROVIDER=pollinations`, anonymous, theme 6
  "Haunted Haveli: Room 13", genre mystery, 5 roles):
  `POST /api/themes/6/visuals` returned `200`, `partial: false`, `failures: []`,
  `portraits: 5`, theme `visual_status: 'generated'`, `is_ai_generated: true`.
  Files: `client/public/generated/themes/haunted-haveli/thumbnail.jpg`,
  `background.jpg`, `role-1..5.jpg`; `theme_assets` holds 7 rows with provider,
  model, prompt and seed per asset.
- **Resume after a partial run**: a run that lost one portrait to a rate limit left
  `visual_status: 'partial'`; the next call reused the six files on disk and generated
  only the missing portrait, finishing in 52 s with `status: 'generated'`.
- **Real avatar generation**: `POST /api/themes/6/avatar-options`
  `{"role_name":"Lead Stranger","count":3}` returned 3 options, `failures: []`,
  `profile_photo_untouched: true`. Applying one option
  (`PATCH /api/characters/6`) stored the `/generated/avatars/...` URL and set
  `avatar_ai_generated: 1`; the user profile photo was not touched.
- **Room creation**: `POST /api/rooms` created `RM-32BO4` with `room_type: 'live'`,
  `capacity: 6`, the topic, and the generated theme thumbnail/background. Five
  `POST /api/rooms/4/seats/2..6/ai-npc` calls returned `200` and the room now shows
  1 host + 5 AI cast seats whose avatars are the generated portraits.
- **Live UI** (Vite dev server proxied to the demo API): Home, Genres & Themes,
  genre detail (Mystery), theme detail with the "AI-generated world · pollinations"
  badge and "Regenerate AI visuals" (admin), Studio room setup, and the live room with
  the generated background, AI badges and working WebSocket chat.
- Screenshots in `docs/screenshots/`:
  `room-first-genres-desktop-1280.png`, `room-first-genre-detail-desktop-1280.png`,
  `room-first-theme-ai-visuals-desktop-1280.png`,
  `room-first-studio-room-setup-desktop-1280.png`,
  `room-first-room-ai-cast-desktop-1280.png`, `room-first-genres-mobile-390.png`,
  `room-first-genre-detail-mobile-390.png`,
  `room-first-room-ai-cast-mobile-390.png`.

## Known limits of the free generation path

- The keyless Pollinations tier allows one image every 45 seconds per IP and stamps a
  small `pollinations.ai` watermark on the image (the `referrer` parameter did not
  remove it on the anonymous tier). A Pollinations API key or an OpenAI/self-hosted
  `IMAGE_BASE_URL` removes both limits without code changes.
- AI Horde's anonymous queue (the default provider) was unusable for a full theme while
  this was verified: roughly 1,000 queued requests against 17 workers, no asset inside
  the 300 s per-image timeout.
- The Explore Rooms card counts human cast seats, so a room filled with AI NPCs still
  reads `0/5 cast seats` while the room header shows all six seats occupied.
- A dev server on a non-default origin needs that origin in `CLIENT_ORIGIN` (or left as
  `*`) or the room WebSocket upgrade is rejected with 403.

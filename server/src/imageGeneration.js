// AI visual generation for theme worlds.
//
// One theme owns a coherent visual identity: a thumbnail, a full-size
// background and one portrait per cast role. All prompts are derived from the
// theme's title, genre, description and atmosphere, and every asset in a theme
// shares the same genre style block, model and seed family so the world looks
// like one production.
//
// Providers are pluggable and configured entirely on the server:
//   IMAGE_PROVIDER = aihorde | openai | pollinations   (default: aihorde)
//   IMAGE_API_KEY  = provider key (AI Horde accepts the anonymous key)
//   IMAGE_MODEL    = optional provider model override
//   IMAGE_BASE_URL = optional self-hosted / proxy endpoint
//   IMAGE_OUTPUT_DIR = optional asset directory (default client/public/generated)
//
// Nothing is generated on a page visit. The caller asks explicitly, assets are
// written once, URLs are stored on the theme and reused from then on.

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');

export const FALLBACK_VISUAL_URL = '/worlds/fallback.svg';
export const ANONYMOUS_HORDE_KEY = '0000000000';

// Slugs mirror server/src/taxonomy.js. A genre that is not listed here still
// gets a neutral, cinematic style rather than failing generation.
export const GENRE_STYLES = {
  fantasy: 'high fantasy matte painting, emerald and antique-gold palette, magical volumetric light, epic architecture',
  romance: 'warm cinematic romance, golden-hour glow, soft bokeh, amber and rose palette, 35mm film grain',
  mystery: 'noir mystery, rain-slick surfaces, hard key light and smoke, muted sepia and steel-blue palette',
  thriller: 'neo-noir thriller, sodium street light, high contrast teal and amber, anamorphic lens',
  horror: 'gothic horror, deep shadows, desaturated teal and rust palette, volumetric fog, chiaroscuro',
  adventure: 'sweeping adventure, dramatic natural light, earthy ochre and deep sky palette, wide vista',
  'sci-fi': 'futuristic science fiction, neon and brushed chrome, volumetric haze, cyan and magenta palette',
  comedy: 'bright contemporary comedy, saturated warm palette, clean graphic light, playful framing',
  historical: 'period historical drama, candle and daylight, aged brass and burgundy palette, textured patina',
  supernatural: 'eerie supernatural, moonlight and dust motes, cold indigo with sickly green accents',
  anime: 'cinematic anime key visual, clean line art, luminous sky gradients, expressive colour',
  gaming: 'stylised game concept art, bold rim light, saturated accents, readable silhouettes',
  casual: 'relaxed contemporary slice-of-life, natural window light, soft neutral palette',
  friendship: 'warm slice-of-life, honeyed daylight, gentle contrast, inviting lived-in spaces',
  travel: 'realistic travel photography, natural light, rich location detail, editorial 35mm',
  education: 'calm architectural interior, cool daylight, ordered geometry, muted scholarly palette',
  hobbies: 'tactile workshop atmosphere, warm task light, honest materials, shallow depth of field',
  drama: 'intimate cinematic drama, single-source window light, muted earth palette, shallow focus',
  general: 'cinematic environment artwork, moody practical light, rich detail, restrained palette'
};

export class VisualProviderNotConfiguredError extends Error {
  constructor(provider = '') {
    super(
      `Image generation is not configured. Set IMAGE_PROVIDER and IMAGE_API_KEY on the server` +
      (provider ? ` (provider "${provider}" needs a key).` : '.')
    );
    this.code = 'VISUAL_PROVIDER_NOT_CONFIGURED';
    this.statusCode = 503;
  }
}

export class VisualGenerationFailedError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.code = 'VISUAL_GENERATION_FAILED';
    this.statusCode = 502;
    this.details = details;
  }
}

export function imageProviderConfig(env = process.env) {
  const rawProvider = String(env.IMAGE_PROVIDER || env.THEME_IMAGE_PROVIDER || '').trim().toLowerCase();
  const provider = rawProvider || 'aihorde';
  const apiKey = String(env.IMAGE_API_KEY || env.THEME_IMAGE_API_KEY || '').trim();
  const model = String(env.IMAGE_MODEL || env.THEME_IMAGE_MODEL || '').trim();
  const baseUrl = String(env.IMAGE_BASE_URL || '').trim();
  const outputDir = String(env.IMAGE_OUTPUT_DIR || '').trim()
    || path.join(REPO_ROOT, 'client', 'public', 'generated');
  // AI Horde and Pollinations both accept unauthenticated calls; everything
  // else needs a server-side key.
  const keyless = provider === 'aihorde' || provider === 'pollinations';
  const needsKey = !keyless;
  return {
    provider,
    apiKey,
    model,
    baseUrl,
    outputDir,
    configured: needsKey ? Boolean(apiKey) : true,
    anonymous: keyless && !apiKey,
    timeoutMs: Math.max(30_000, Number(env.IMAGE_TIMEOUT_MS || 300_000)),
    concurrency: Math.max(1, Math.min(3, Number(env.IMAGE_CONCURRENCY || 2)))
  };
}

export function genreStyle(genre) {
  const key = String(genre || 'general').trim().toLowerCase();
  return GENRE_STYLES[key] || GENRE_STYLES.general;
}

function themeSummary(theme = {}) {
  const title = String(theme.title || 'Untitled theme').trim();
  const genre = String(theme.genre || theme.category || 'general').trim();
  const description = String(theme.description || '').trim().slice(0, 260);
  const atmosphere = String(theme.ambient_label || '').trim();
  return { title, genre, description, atmosphere };
}

export function analyseTheme(theme = {}) {
  const { title, genre, description, atmosphere } = themeSummary(theme);
  const style = genreStyle(genre);
  return {
    title,
    genre,
    style,
    // Shared prompt prefix: identical for every asset of this theme, which is
    // what keeps thumbnail, background and portraits in the same visual world.
    worldLine: [
      `A single coherent story world for a roleplay chat theme titled "${title}".`,
      `Genre: ${genre}.`,
      description ? `Setting: ${description}.` : '',
      atmosphere ? `Atmosphere: ${atmosphere}.` : '',
      `Art direction: ${style}.`,
      'Consistent colour palette, lighting and production design across every image of this world.',
      'Cinematic, richly detailed, mature adult drama, non-explicit, no minors.'
    ].filter(Boolean).join(' ')
  };
}

export function buildVisualPrompt(theme = {}) {
  const analysis = analyseTheme(theme);
  return [
    analysis.worldLine,
    'Wide 16:10 key art for the theme card: the establishing shot of this world, no text, no logos, no UI, no watermark.',
    'No recognisable real people.'
  ].join(' ');
}

export function buildBackgroundPrompt(theme = {}) {
  const analysis = analyseTheme(theme);
  return [
    analysis.worldLine,
    'Wide 16:9 cinematic environment plate used as a dark chat-room backdrop: deep shadows at the edges, clean centre, no text, no logos, no UI.',
    'No people in the foreground.'
  ].join(' ');
}

export function buildPortraitPrompt(theme = {}, roleName = 'Lead') {
  const analysis = analyseTheme(theme);
  const setting = String(theme.description || '').trim().slice(0, 120);
  // The subject comes first: diffusion models weight the opening tokens most
  // heavily, and a world-first prompt renders the room instead of the person.
  return [
    `Close-up portrait of one adult fictional character, the "${roleName}", in a ${analysis.genre} roleplay story titled "${analysis.title}". Head and shoulders, facing the camera, calm direct gaze, wardrobe and grooming that fit the setting${setting ? ` (${setting})` : ''}.`,
    'The background is an out-of-focus detail of the same location.',
    `Art direction: ${analysis.style}.`,
    'A single person only, square portrait, shallow depth of field, photorealistic or painterly according to the art direction, no text, no logo, no watermark, no collage, not a real celebrity, no minors.'
  ].join(' ');
}

export function assetSeedFor(theme = {}, index = 0) {
  const slug = String(theme.slug || theme.title || 'theme');
  const base = crypto.createHash('sha256').update(slug).digest().readUInt32BE(0) % 2_000_000_000;
  return base + index * 17;
}

export function planThemeAssets(theme = {}) {
  const roles = Array.isArray(theme.roles) ? theme.roles : [];
  const plan = [
    // AI Horde (and most SD backends) require width and height to be multiples
    // of 64; 1024x576 and 512x512 both satisfy that. The cover sits on the whole
    // story page, so it needs the wider file to stay sharp there.
    { kind: 'thumbnail', key: '', width: 1024, height: 576, prompt: buildVisualPrompt(theme) },
    { kind: 'background', key: '', width: 1024, height: 576, prompt: buildBackgroundPrompt(theme) }
  ];
  roles.slice(0, 6).forEach((role, idx) => {
    // A catalogue role carries a character name plus a story part; the name is
    // what the artwork and the stored asset key must follow.
    const roleName = typeof role === 'string'
      ? role
      : (role.name || role.role || `Role ${idx + 1}`);
    const part = typeof role === 'object' && role ? String(role.role || '') : '';
    const detail = typeof role === 'object' && role ? String(role.description || '') : '';
    const promptSubject = part ? `${roleName} (${part})` : roleName;
    const prompt = `${buildPortraitPrompt(theme, promptSubject)}${detail ? ` Character detail: ${detail}` : ''}`;
    plan.push({
      kind: 'portrait',
      key: roleName,
      width: 512,
      height: 512,
      prompt
    });
  });
  return plan;
}

function slugPart(value) {
  return String(value || 'theme').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'theme';
}

function normaliseMime(buffer, contentType = '') {
  if (contentType.includes('jpeg') || contentType.includes('jpg')) return 'jpg';
  if (buffer?.length > 12 && buffer[0] === 0xff && buffer[1] === 0xd8) return 'jpg';
  if (buffer?.length > 12 && buffer.toString('ascii', 1, 4) === 'PNG') return 'png';
  return 'png';
}

// A partial run (a provider hiccup on one asset) should not re-burn quota for
// the assets that already succeeded: seeds are deterministic per theme, so an
// existing file is the same picture the provider would return again.
async function existingAsset(outDir, baseName) {
  for (const ext of ['jpg', 'png']) {
    const candidate = path.join(outDir, baseName.replace(/\.png$/, `.${ext}`));
    try {
      const stat = await fs.stat(candidate);
      if (stat.size > 1024) {
        return {
          absolute: candidate,
          name: path.basename(candidate),
          bytes: stat.size,
          version: Math.round(stat.mtimeMs).toString(36)
        };
      }
    } catch {
      // Not written yet; fall through to generation.
    }
  }
  return null;
}

async function fetchJson(url, options) {
  const res = await fetch(url, options);
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = null; }
  if (!res.ok) {
    const validation = data?.errors ? ` ${JSON.stringify(data.errors).slice(0, 300)}` : '';
    const message = (data?.message || data?.error?.message || data?.error || text.slice(0, 240) || `HTTP ${res.status}`) + validation;
    const err = new Error(`${res.status}: ${message}`);
    err.statusCode = res.status;
    throw err;
  }
  return data;
}

async function generateWithHorde({ prompt, width, height, seed, config }) {
  const base = config.baseUrl || 'https://aihorde.net/api/v2';
  const apiKey = config.apiKey || ANONYMOUS_HORDE_KEY;
  const submit = await fetchJson(`${base}/generate/async`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: apiKey,
      'Client-Agent': 'roleplay-worlds:1.0'
    },
    body: JSON.stringify({
      prompt,
      params: {
        width,
        height,
        steps: 24,
        cfg_scale: 6.5,
        n: 1,
        sampler_name: 'k_euler',
        // AI Horde validates seed as a string.
        seed: String(seed)
      },
      ...(config.model ? { models: [config.model] } : {}),
      nsfw: false,
      censor_nsfw: true,
      r2: false
    })
  });
  if (!submit?.id) throw new Error('AI Horde did not return a job id.');

  const started = Date.now();
  while (Date.now() - started < config.timeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, 4000));
    const check = await fetchJson(`${base}/generate/check/${submit.id}`);
    if (check?.faulted) {
      throw new Error(`AI Horde job faulted${check?.message ? `: ${check.message}` : '.'}`);
    }
    if (check?.done) {
      const status = await fetchJson(`${base}/generate/status/${submit.id}`);
      const generation = status?.generations?.[0];
      if (!generation?.img) throw new Error('AI Horde finished without an image.');
      let buffer;
      let mime = 'png';
      if (String(generation.img).startsWith('http')) {
        const imgRes = await fetch(generation.img);
        if (!imgRes.ok) throw new Error(`Generated image download failed (HTTP ${imgRes.status}).`);
        buffer = Buffer.from(await imgRes.arrayBuffer());
        mime = normaliseMime(buffer, imgRes.headers.get('content-type') || '');
      } else {
        buffer = Buffer.from(String(generation.img), 'base64');
        mime = normaliseMime(buffer);
      }
      return { buffer, ext: mime, model: generation.model || config.model || 'aihorde-default', seed: generation.seed ?? seed };
    }
  }
  throw new Error('AI Horde generation timed out.');
}

async function generateWithOpenAI({ prompt, width, height, seed, config }) {
  const base = config.baseUrl || 'https://api.openai.com/v1';
  const model = config.model || 'gpt-image-1';
  // OpenAI only accepts fixed sizes; pick the closest landscape/square option.
  const size = width === height
    ? '1024x1024'
    : (width / height > 1.5 ? '1536x1024' : '1024x1024');
  const body = { model, prompt, n: 1, size };
  if (model === 'dall-e-3') body.response_format = 'b64_json';
  if (seed) body.seed = seed;
  const data = await fetchJson(`${base}/images/generations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey}` },
    body: JSON.stringify(body)
  });
  const first = data?.data?.[0];
  if (!first) throw new Error('Image provider returned no image.');
  let buffer;
  if (first.b64_json) {
    buffer = Buffer.from(first.b64_json, 'base64');
  } else if (first.url) {
    const imgRes = await fetch(first.url);
    if (!imgRes.ok) throw new Error(`Generated image download failed (HTTP ${imgRes.status}).`);
    buffer = Buffer.from(await imgRes.arrayBuffer());
  } else {
    throw new Error('Image provider returned no image data.');
  }
  return { buffer, ext: normaliseMime(buffer), model, seed };
}

async function generateWithPollinations({ prompt, width, height, seed, config }) {
  const base = config.baseUrl || 'https://image.pollinations.ai/prompt';
  // referrer keeps the free tier watermark-free for a named app.
  const url = `${base}/${encodeURIComponent(prompt)}?width=${width}&height=${height}&seed=${seed}&nologo=true&referrer=roleplay-worlds&model=${encodeURIComponent(config.model || 'flux')}`;
  // The keyless tier allows one image every 45 seconds per IP and answers 402
  // with the remaining wait. Wait it out instead of losing the asset.
  const retryable = new Set([402, 429, 500, 502, 503, 504]);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const res = await fetch(url, { headers: config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {} });
    const contentType = res.headers.get('content-type') || '';
    if (res.ok && !contentType.includes('application/json')) {
      const buffer = Buffer.from(await res.arrayBuffer());
      if (buffer.length < 1024) throw new Error('Pollinations returned an empty image.');
      return { buffer, ext: normaliseMime(buffer, contentType), model: config.model || 'flux', seed };
    }
    const text = await res.text();
    const retryMatch = text.match(/retry after (\d+)s/i);
    if (retryable.has(res.status) && attempt < 3) {
      // Honour the provider's own back-off hint, never wait less than 15s.
      const waitMs = Math.min(120_000, Math.max(15, (retryMatch ? Number(retryMatch[1]) : 30) + 5) * 1000);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      continue;
    }
    throw new Error(`Pollinations failed (HTTP ${res.status}): ${text.slice(0, 160)}`);
  }
  throw new Error('Pollinations rate limit did not clear.');
}

async function generateImage({ prompt, width, height, seed, config }) {
  if (config.provider === 'aihorde') return generateWithHorde({ prompt, width, height, seed, config });
  if (config.provider === 'openai') return generateWithOpenAI({ prompt, width, height, seed, config });
  if (config.provider === 'pollinations') return generateWithPollinations({ prompt, width, height, seed, config });
  throw new VisualProviderNotConfiguredError(config.provider);
}

export async function generateThemeVisualAssets(theme, { db = null, env = process.env, regenerate = false, onProgress = null, coverOnly = false, timeoutMs = null, targets = null } = {}) {
  const config = imageProviderConfig(env);
  if (!config.configured) throw new VisualProviderNotConfiguredError(config.provider);
  // A background run may wait out a long free queue; the caller knows how long
  // it can afford to wait, while an HTTP request keeps the shorter default.
  if (timeoutMs) config.timeoutMs = Math.max(30_000, Number(timeoutMs));

  const roles = Array.isArray(theme.roles) ? theme.roles : [];
  const enriched = { ...theme, roles };
  // The cover is the theme's front page: a new theme only needs that pair, and
  // skipping the portraits keeps one automatic run short.
  // A targeted regeneration changes only the chosen kind of image. Without
  // targets, a regeneration changes every image of the theme.
  const targetKinds = Array.isArray(targets) && targets.length ? new Set(targets) : null;
  const plan = planThemeAssets(enriched)
    .filter((asset) => !coverOnly || asset.kind !== 'portrait')
    .filter((asset) => !targetKinds || targetKinds.has(asset.kind));
  // Deterministic seeds keep a resume cheap, but a regeneration must make a
  // new picture, so it moves the seed to a fresh value for every asset.
  const seedShift = regenerate ? crypto.randomInt(1, 1_000_000) : 0;
  const themeDir = slugPart(theme.slug || theme.title);
  const outDir = path.join(config.outputDir, 'themes', themeDir);
  await fs.mkdir(outDir, { recursive: true });

  const results = [];
  const failures = [];
  let cursor = 0;

  async function worker() {
    while (cursor < plan.length) {
      const index = cursor;
      cursor += 1;
      const asset = plan[index];
      const seed = (assetSeedFor(enriched, index) + seedShift * 7919) % 2_000_000_000;
      const filename = asset.kind === 'portrait'
        ? `role-${index - 1}.${'png'}`
        : `${asset.kind}.png`;
      if (!regenerate) {
        const reused = await existingAsset(outDir, filename);
        if (reused) {
          results.push({
            kind: asset.kind,
            asset_key: asset.key,
            url: `/generated/themes/${themeDir}/${reused.name}?v=${reused.version}`,
            absolute: reused.absolute,
            bytes: reused.bytes,
            provider: config.provider,
            model: 'reused',
            seed,
            prompt: asset.prompt,
            reused: true
          });
          if (onProgress) onProgress({ done: results.length, total: plan.length, asset });
          continue;
        }
      }
      try {
        if (config.provider === 'pollinations') {
          // Keyless Pollinations allows one image every 45 seconds per IP.
          await new Promise((resolve) => setTimeout(resolve, config.apiKey ? 2000 : 46_000));
        } else if (config.provider === 'aihorde') {
          // Space submissions so the anonymous queue does not answer 429.
          await new Promise((resolve) => setTimeout(resolve, 1500));
        }
        const generated = await generateImage({
          prompt: asset.prompt,
          width: asset.width,
          height: asset.height,
          seed,
          config
        });
        // Extension is decided after the bytes arrive, so write then rename to
        // the real extension and keep the URL in sync.
        const ext = generated.ext === 'jpg' ? 'jpg' : 'png';
        const finalName = filename.replace(/\.png$/, `.${ext}`);
        const absolute = path.join(outDir, finalName);
        await fs.writeFile(absolute, generated.buffer);
        const url = `/generated/themes/${themeDir}/${finalName}?v=${Date.now().toString(36)}`;
        results.push({
          kind: asset.kind,
          asset_key: asset.key,
          url,
          absolute,
          bytes: generated.buffer.length,
          provider: config.provider,
          model: generated.model,
          seed: generated.seed,
          prompt: asset.prompt
        });
        if (onProgress) onProgress({ done: results.length, total: plan.length, asset });
      } catch (err) {
        failures.push({ kind: asset.kind, asset_key: asset.key, error: err.message });
      }
    }
  }

  if (config.anonymous && config.concurrency > 1) {
    // The free queues reject bursts; keep anonymous runs sequential.
    config.concurrency = 1;
  }
  await Promise.all(Array.from({ length: config.concurrency }, () => worker()));

  const thumbnail = results.find((asset) => asset.kind === 'thumbnail');
  const background = results.find((asset) => asset.kind === 'background');
  const portraits = results.filter((asset) => asset.kind === 'portrait');

  const needsThumbnail = plan.some((asset) => asset.kind === 'thumbnail');
  const needsBackground = plan.some((asset) => asset.kind === 'background');
  if ((needsThumbnail && !thumbnail) || (needsBackground && !background)) {
    throw new VisualGenerationFailedError('Theme visual generation failed for the thumbnail or background.', {
      failures,
      provider: config.provider,
      generated: results.length
    });
  }
  const plannedPortraits = plan.filter((asset) => asset.kind === 'portrait').length;

  return {
    provider: config.provider,
    model: (thumbnail || background)?.model || '',
    seed: (thumbnail || background)?.seed ?? assetSeedFor(enriched, 0),
    thumbnail_url: thumbnail?.url || theme.thumbnail_url || '',
    background_url: background?.url || theme.background_url || '',
    portraits: portraits.map((portrait) => ({ role: portrait.asset_key, url: portrait.url })),
    assets: results,
    failures,
    partial: !coverOnly && plannedPortraits > 0 && portraits.length < plannedPortraits,
    anonymous: config.anonymous,
    generated_at: new Date().toISOString()
  };
}

export async function generateAvatarOptions({ theme, roleName, count = 3, env = process.env }) {
  const config = imageProviderConfig(env);
  if (!config.configured) throw new VisualProviderNotConfiguredError(config.provider);

  const enriched = {
    ...theme,
    roles: Array.isArray(theme.roles) ? theme.roles : []
  };
  const dir = path.join(config.outputDir, 'avatars');
  await fs.mkdir(dir, { recursive: true });
  const slug = slugPart(theme.slug || theme.title);
  const stamp = Date.now().toString(36);
  const options = [];
  const failures = [];
  const total = Math.max(1, Math.min(4, Number(count) || 3));

  for (let i = 0; i < total; i += 1) {
    const seed = assetSeedFor(enriched, 100 + i * 5);
    try {
      const generated = await generateImage({
        prompt: buildPortraitPrompt(enriched, roleName),
        width: 512,
        height: 512,
        seed,
        config
      });
      const ext = generated.ext === 'jpg' ? 'jpg' : 'png';
      const filename = `${slug}-${slugPart(roleName)}-${stamp}-${i + 1}.${ext}`;
      await fs.writeFile(path.join(dir, filename), generated.buffer);
      options.push({
        url: `/generated/avatars/${filename}?v=${stamp}`,
        provider: config.provider,
        model: generated.model,
        seed: generated.seed,
        ai_generated: true
      });
    } catch (err) {
      failures.push(err.message);
    }
  }

  if (options.length === 0) {
    throw new VisualGenerationFailedError('Avatar generation failed for every option.', { failures });
  }
  return { options, failures, provider: config.provider, partial: options.length < total };
}

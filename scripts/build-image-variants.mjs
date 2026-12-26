// Builds small WebP copies of the artwork and character portraits in
// client/public, next to the originals. The server serves these copies when a
// picture is requested with ?w=<width> (for example /worlds/x.jpg?w=480), so a
// phone downloads a small file for a small screen instead of a 300 KB-1 MB JPEG.
//
// Run from the repo root:  node scripts/build-image-variants.mjs
// Needs ffmpeg on PATH. The pictures stay the same; only .w<width>.webp files
// are added. A missing variant falls back to the original file on the server.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(ROOT, 'client', 'public');

// Directories and the widths each kind of picture is shown at.
function widthsFor(relPath) {
  const name = path.basename(relPath).toLowerCase();
  const dir = path.dirname(relPath).split(path.sep).join('/');
  if (dir.startsWith('generated/themes')) {
    return name.startsWith('thumbnail') ? [480, 960] : [160, 320];
  }
  if (dir.startsWith('generated/')) return [160, 320];
  if (dir === 'worlds/hero' || dir === 'worlds') return [480, 720, 960];
  if (dir === 'topics' || dir === 'steps') return [320, 640];
  return [];
}

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(?:jpe?g|png)$/i.test(entry.name)) out.push(full);
  }
  return out;
}

const files = walk(PUBLIC);
let made = 0;
let skipped = 0;
for (const file of files) {
  const rel = path.relative(PUBLIC, file);
  const widths = widthsFor(rel);
  if (!widths.length) continue;
  const ext = path.extname(file);
  const stem = file.slice(0, -ext.length);
  for (const width of widths) {
    const out = `${stem}.w${width}.webp`;
    if (fs.existsSync(out) && fs.statSync(out).mtimeMs >= fs.statSync(file).mtimeMs) {
      skipped += 1;
      continue;
    }
    const quality = width <= 320 ? '70' : '74';
    execFileSync('ffmpeg', [
      '-y', '-loglevel', 'error', '-i', file,
      '-vf', `scale=${width}:-2:flags=lanczos`,
      '-c:v', 'libwebp', '-quality', quality, '-compression_level', '5',
      out
    ], { stdio: ['ignore', 'ignore', 'inherit'] });
    made += 1;
  }
}
console.log(`variants built: ${made}, already current: ${skipped}`);

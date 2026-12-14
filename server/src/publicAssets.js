// Generated theme art is optional on a self-hosted install: `/generated/...`
// files exist only after an admin runs the image pipeline. Returning '' for a
// missing file lets the client paint its gradient/initials fallback straight
// away instead of requesting a URL that can only 404.
//
// The pipeline can write into IMAGE_OUTPUT_DIR instead of client/public/generated
// (a mounted volume, for example), so both roots are checked before a stored
// `/generated/...` URL is dropped.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CLIENT_PUBLIC_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'client',
  'public'
);

function generatedRoots() {
  const roots = [];
  const configured = String(process.env.IMAGE_OUTPUT_DIR || '').trim();
  if (configured) roots.push(path.resolve(configured));
  roots.push(path.join(CLIENT_PUBLIC_DIR, 'generated'));
  return roots;
}

export function existingGeneratedAsset(url) {
  const value = String(url || '');
  if (!value.startsWith('/generated/')) return value;
  try {
    const cleanPath = decodeURIComponent(value.split('?')[0]).replace(/^\/?(?:generated\/)?/, '');
    const found = generatedRoots().some((root) => fs.existsSync(path.join(root, cleanPath)));
    return found ? value : '';
  } catch {
    return value;
  }
}

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverDir = path.resolve(here, '..');
const repoRoot = path.resolve(serverDir, '..');

function readConfigHost(env) {
  const child = spawnSync(process.execPath, [
    '--input-type=module',
    '-e',
    "const { config } = await import('./src/config.js'); process.stdout.write(config.host);"
  ], {
    cwd: serverDir,
    env: { ...process.env, NODE_ENV: 'test', ...env },
    encoding: 'utf8'
  });
  assert.equal(child.status, 0, child.stderr);
  return child.stdout.trim();
}

test('local runs bind loopback by default', () => {
  assert.equal(readConfigHost({ HOST: '' }), '127.0.0.1');
});

test('a container can explicitly bind all interfaces', () => {
  assert.equal(readConfigHost({ HOST: '0.0.0.0' }), '0.0.0.0');
});

test('the deployment files set the container bind explicitly', () => {
  const dockerfile = fs.readFileSync(path.join(repoRoot, 'Dockerfile'), 'utf8');
  assert.match(dockerfile, /^ENV HOST=0\.0\.0\.0$/m, 'Dockerfile must set HOST=0.0.0.0');

  const render = fs.readFileSync(path.join(repoRoot, 'render.yaml'), 'utf8');
  assert.match(render, /- key: HOST\s+value: "0\.0\.0\.0"/, 'render.yaml must set HOST=0.0.0.0');

  const productionEnv = fs.readFileSync(path.join(repoRoot, 'deploy', '.env.production.example'), 'utf8');
  assert.match(productionEnv, /^HOST=0\.0\.0\.0$/m, 'production env example must set HOST=0.0.0.0');

  const localEnv = fs.readFileSync(path.join(serverDir, '.env.example'), 'utf8');
  assert.match(localEnv, /^HOST=127\.0\.0\.1$/m, 'local env example must keep loopback');
});

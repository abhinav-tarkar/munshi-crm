'use strict';
// The encryption key must never be guessable: no built-in fallback, no short or placeholder values.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'munshi-secret-'));
const run = env => {
  const clean = { ...process.env, ...env };
  for (const k of ['APP_SECRET', 'ALLOW_WEAK_APP_SECRET']) if (!(k in env)) delete clean[k];
  return spawnSync(process.execPath, ['-e', "const s = require('./src/secret'); s.ensureKey(); process.stdout.write(s.decrypt(s.encrypt('ok')))"], { cwd: ROOT, env: clean, encoding: 'utf8' });
};

test('weak or placeholder APP_SECRET values are refused', () => {
  for (const bad of ['short', 'changeme-changeme-changeme-changeme', 'a'.repeat(40)]) {
    const r = run({ APP_SECRET: bad, DATA_DIR: tmp() });
    assert.notStrictEqual(r.status, 0, bad);
    assert.match(r.stderr, /APP_SECRET is empty, a placeholder or shorter/);
  }
});

test('a short key already in use still works when explicitly allowed', () => {
  const r = run({ APP_SECRET: 'short-legacy-key', ALLOW_WEAK_APP_SECRET: '1', DATA_DIR: tmp() });
  assert.strictEqual(r.stdout, 'ok');
  assert.match(r.stderr, /APP_SECRET is weak/);
});

test('without APP_SECRET a random private key file is created once and reused', () => {
  const dir = tmp();
  assert.strictEqual(run({ DATA_DIR: dir }).stdout, 'ok');
  const file = path.join(dir, '.app-secret');
  const first = fs.readFileSync(file, 'utf8');
  assert.ok(first.length >= 43);
  if (process.platform !== 'win32') assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
  run({ DATA_DIR: dir });
  assert.strictEqual(fs.readFileSync(file, 'utf8'), first);
});

test('an empty key file is refused instead of being used as a key', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, '.app-secret'), '');
  const r = run({ DATA_DIR: dir });
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, /Restore this file from your backup/);
});

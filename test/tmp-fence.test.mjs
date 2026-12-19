// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
// The temp-dir fence (test/tmp-fence.mjs, preloaded by `npm test`) leaves TMPDIR as it found it; without it the same test file does not
// (sabotage: the arm that sees the leak), and `npm test` really preloads it.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const FENCE = new URL('./tmp-fence.mjs', import.meta.url).pathname;
const FIXTURE = new URL('./fixtures/tmp-leak-fixture.mjs', import.meta.url).pathname;
const run = (args, env = {}) => {
  const outer = mkdtempSync(join(tmpdir(), 'omx-fence-outer-'));
  const base = { ...process.env }; delete base.NODE_TEST_CONTEXT; // a nested run is a run of its own
  const r = spawnSync(process.execPath, [...args, '--test', FIXTURE], { env: { ...base, ...env, TMPDIR: outer }, encoding: 'utf8' });
  const left = readdirSync(outer).filter((e) => e !== 'node-compile-cache');
  rmSync(outer, { recursive: true, force: true });
  return { left, status: r.status, err: `${r.stdout}${r.stderr}` };
};

test('a test file that leaks a directory leaves TMPDIR empty and the run says what it swept', () => {
  const r = run(['--import', FENCE]);
  assert.equal(r.status, 0);
  assert.deepEqual(r.left, []);
  assert.match(r.err, /tmp-fence: 1 entries left in TMPDIR by the tests \(swept\): omx-lv2-complement-/);
});
test('OMX_TMP_FENCE_STRICT=1 makes the same leak a red run', () => {
  assert.notEqual(run(['--import', FENCE], { OMX_TMP_FENCE_STRICT: '1' }).status, 0);
});
test('SABOTAGE: without the preload the same file leaves its directory (the check can fail)', () => {
  assert.equal(run([]).left.length, 1);
});
test('npm test preloads the fence', () => {
  assert.match(readFileSync(new URL('../package.json', import.meta.url), 'utf8'), /node --import \.\/test\/tmp-fence\.mjs --test /);
});

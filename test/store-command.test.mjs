// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
// The panel db's command as the tools call it (tools/describe-plugin.mjs): storeCommand answers the command's stdout or a
// PluginRefusal carrying its text, and storeVerdicts answers null when there is no store, each held with a stand-in
// omx-panel-db on a PATH of its own.
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { PluginRefusal, storeCommand, storeVerdicts } from '../dist/tools/describe-plugin.mjs';

/** A PATH holding only an `omx-panel-db` that runs `body` (no command at all when `body` is null). */
function pathWith(t, body) {
  const dir = mkdtempSync(join(tmpdir(), 'store-command-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  if (body !== null) {
    writeFileSync(join(dir, 'omx-panel-db'), `#!/bin/sh\n${body}\n`);
    chmodSync(join(dir, 'omx-panel-db'), 0o755);
  }
  return { PATH: dir };
}

test('storeCommand answers the command\'s stdout', (t) => {
  assert.equal(storeCommand(['rules'], { env: pathWith(t, 'echo "7 $1"') }), '7 rules\n');
});

test('storeCommand refuses a command that failed, with its stderr, and one not on PATH, by name', (t) => {
  assert.throws(() => storeCommand(['get'], { env: pathWith(t, 'echo panel-store.absent: no base >&2; exit 3') }),
    (e) => e instanceof PluginRefusal && /panel-store\.absent: no base/.test(e.message));
  assert.throws(() => storeCommand(['get'], { env: pathWith(t, null) }), (e) => e instanceof PluginRefusal && /omx-panel-db is not on PATH/.test(e.message));
  assert.throws(() => storeCommand([], { env: pathWith(t, 'exit 0') }), (e) => e instanceof PluginRefusal && /no subcommand/.test(e.message));
});

test('storeVerdicts is null with no store: none on PATH, or a store with no base', (t) => {
  assert.equal(storeVerdicts({ env: pathWith(t, null) }), null);
  assert.equal(storeVerdicts({ env: pathWith(t, 'echo "panel-store.absent: no base" >&2; exit 1') }), null);
  assert.throws(() => storeVerdicts({ env: pathWith(t, null), onNoEntry: 'no' }), /onNoEntry is not a function/);
});

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/*
 * The store opened again and again by one process, as plugin-hostd does at every plugin it adds: reopen.c counts the
 * contract files read and the comparisons made, changes a file between two openings in each way a file changes, and says
 * which step did not hold. This builds it and makes the files it reads and writes.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { STORE, compile, entry, mkStore, panelVersion, places } from './helpers.mjs';

test('a process that opened the store before reads again what changed on disk, and nothing else', (t) => {
  const p = places(t);
  const panel = panelVersion(p.contract);
  const held = entry();
  mkStore(p.base, { layer: 0, panel, entries: [entry({ uri: 'urn:test:base-only' })] });
  mkStore(p.user, { layer: 2, panel, entries: [held] });
  const { sha, format, uri, ...json } = held;
  writeFileSync(join(p.dir, 'entry.json'), JSON.stringify(json));
  const program = compile(join(p.dir, 'reopen'), [join(STORE, 'test', 'reopen.c'), join(STORE, 'src', 'store.c')],
    ['-Wl,--wrap=sqlite3_prepare_v2,--wrap=stat', ...(process.env.REOPEN_CFLAGS ?? '').split(' ').filter(Boolean)]);
  const r = spawnSync(program, [p.base, p.user, p.contract, join(p.dir, 'entry.json')], { encoding: 'utf8' });
  assert.equal(r.status, 0, `${r.signal ?? ''}\n${r.stdout}${r.stderr}`);
  assert.equal(r.stdout.trim().split('\n').at(-1), 'four threads open while the contract is replaced', 'every step was made');
});

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/**
 * A CLAP plugin whose id holds a '#' (Cardinal's "studio.kx.distrho.cardinal#fx") has no address in plugin-hostd-protocol's
 * grammar: the codec refuses to write it. That one plugin is skipped, named with its reason and counted; the pass goes on,
 * the plugin beside it is stored, and `omx-panel sync` exits 0 (before: the codec's ProtocolError ended the pass, so no
 * description was stored on any machine that had the plugin installed). The store and the scanner are stand-ins on PATH.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { clapAddress } from '@openmixer/plugin-hostd-protocol/identity';
import { clapTarget, pass } from '../dist/tools/panel-sync.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const HASHED = 'studio.kx.distrho.cardinal#fx';
const GOOD = 'org.openmixer.comp';
const SHA = 'a'.repeat(64);

/** A world: a CLAP directory with two plugins in two files, the descriptor of the good one, a store and a scanner on PATH. */
function world(t) {
  const d = mkdtempSync(join(tmpdir(), 'panel-sync-hash-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  const clap = join(d, 'clap');
  const bin = join(d, 'bin');
  const scans = join(d, 'descriptors');
  for (const dir of [clap, bin, scans]) mkdirSync(dir);
  const files = [['cardinal', HASHED], ['comp', GOOD]].map(([name, id]) => {
    const path = join(clap, `${name}.clap`);
    writeFileSync(path, `the ${name} binary\n`);
    return { path, plugins: [{ id }] };
  });
  cpSync(join(ROOT, 'test', 'fixtures', 'descriptors', 'scanned-clap-omx-comp.json'), join(scans, 'comp.json'));
  const script = (name, body) => {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  script('omx-clap-scan', `printf '%s\\n' '${JSON.stringify({ files })}'`);
  // check: a base is there; digest: one digest a file; identify/get: the plugin is held; list: no keys; places: none
  script('omx-panel-db', `case "$1" in digest) shift; for f; do echo ${SHA}; done;; identify) echo '{"sha256":"${SHA}","source":"s","rules":"r","carried":false}';; get) echo '{"held":true}';; list) ;; places) echo '{}';; esac`);
  return { clap, env: { PATH: `${bin}:/usr/bin:/bin`, HOME: d, DESCRIPTOR_DIRS: scans } };
}

test('a plugin id with a # is skipped and named, the plugin beside it is stored', (t) => {
  const w = world(t);
  const lines = [];
  const r = pass({ lv2Path: '', clapPath: w.clap, env: w.env, log: (l) => lines.push(l) });
  assert.deepEqual([r.held, r.unaddressable, r.failed], [1, 1, 0], lines.join('\n'));
  assert.match(lines.join('\n'), /studio\.kx\.distrho\.cardinal#fx.*skipped.*holds no #/);
});

test('omx-panel sync exits 0 over it and counts the skipped plugin in its summary', (t) => {
  const w = world(t);
  const r = spawnSync(process.execPath, [join(ROOT, 'dist', 'bin', 'omx-panel.mjs'), 'sync', '--lv2-path', '', '--clap-path', w.clap], { encoding: 'utf8', env: w.env });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /1 up to date, 0 with no descriptor, 0 pruned, 0 failed, 1 skipped with an id that has no address$/m);
});

test('clapTarget: an id the codec can write is an address, one it cannot is a reason, any other error is thrown', () => {
  assert.equal(clapTarget('/p/a.clap', GOOD).target, clapAddress('/p/a.clap', GOOD));
  assert.match(clapTarget('/p/a.clap', HASHED).reason, /holds no #/);
  assert.match(clapTarget('/p/a.clap', '').reason, /not empty/);
  assert.throws(() => clapTarget(7, 'x'), { name: 'AssertionError' });
});

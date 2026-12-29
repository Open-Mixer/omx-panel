// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/**
 * A plugin's address (clap:<path>#<id>) and key (urn:clap:<id>) are plugin-hostd-protocol's grammar, formatted and read
 * by its codec only (its ./identity export). The protocol's identity ratchet runs over this whole tree, tests included,
 * with no allow-list (pkg-config's identityratchet of plugin-hostd-protocol, or IDENTITY_RATCHET); no ratchet is red by
 * name. Before the codec, describe-plugin's parseTarget kept the path percent-encoded (a .clap named "My Synth.clap" was
 * opened as My%20Synth.clap) and panel-sync wrote the path as it is (contract audit CSD-04).
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { clapAddress } from '@openmixer/plugin-hostd-protocol/identity';
import { parseTarget } from '../dist/tools/describe-plugin.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RATCHET = process.env.IDENTITY_RATCHET || spawnSync('pkg-config', ['--variable=identityratchet', 'plugin-hostd-protocol'], { encoding: 'utf8' }).stdout?.trim() || '';

test('the installed identity ratchet is there, and refuses each planted rule', () => {
  assert.ok(RATCHET !== '' && existsSync(RATCHET), `no identity ratchet ("${RATCHET}"): install plugin-hostd-protocol-devel >= 0.23.0 or set IDENTITY_RATCHET`);
  const r = spawnSync('python3', [RATCHET, '--self-test'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('a hand-built address in a copy of panel-sync is refused (sabotage on a real file)', () => {
  const work = mkdtempSync(join(tmpdir(), 'identity-ratchet-'));
  try {
    const source = readFileSync(join(ROOT, 'tools', 'panel-sync.mjs'), 'utf8');
    const plant = source.replace('{ target: clapAddress(path, id) }', '{ target: `cl' + 'ap:${path}#${id}` }');
    assert.notEqual(plant, source, 'panel-sync still builds its address on the line this test changes');
    writeFileSync(join(work, 'panel-sync.mjs'), plant);
    const r = spawnSync('python3', [RATCHET, work], { encoding: 'utf8' });
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stdout, /panel-sync\.mjs:\d+: template: /);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test('no line of this tree builds or reads a plugin key or address by hand', () => {
  const r = spawnSync('python3', [RATCHET, ROOT], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('a describe target is read by the codec: the path decoded, the id after the last #', () => {
  for (const path of ['/usr/lib/clap/My Synth.clap', '/opt/#1/x.clap', '/x/100%.clap', '/usr/lib/clap/Café ß.clap']) {
    assert.deepEqual(parseTarget(clapAddress(path, 'org.example.synth')), { format: 'clap', path, uri: 'org.example.synth' }, path);
  }
  assert.equal(parseTarget(clapAddress('/x.clap')), null, 'a file with no id is no describe target');
  assert.equal(parseTarget('urn:clap:org.example.synth'), null, 'a key is no describe target');
});

test('parseTarget POST: an LV2 target is its URI; anything else, a non-string included, is null and never thrown', () => {
  assert.deepEqual(parseTarget('lv2:http://example.org/amp'), { format: 'lv2', uri: 'http://example.org/amp' });
  for (const t of ['lv2:', '', 'http://example.org/amp', undefined, null, 42, {}]) assert.equal(parseTarget(t), null, String(t));
});

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/**
 * The two passes over the installed plugins hold ONE bundle at a time, never the installed set (Open-Mixer/omx-panel#325).
 *
 * On the Pi (4 GB, no swap) `omx-panel-sync.service` failed every pass: `omx-panel sync` and then `omx-panel complement`
 * each died `FATAL ERROR: Reached heap limit` at ~520 MB. The unit's `MemoryMax=1G` is that limit: node sizes V8's old
 * space from the cgroup's constrained memory, half of it on 64-bit (524 MB measured inside `systemd-run -p MemoryMax=1G`
 * on the Pi, 2072 MB outside). Both passes read every bundle on the search list with `readInstalledBundle` and kept
 * every one, its TTL bytes and its parsed triples, in a Map for the whole run: ~10 bytes of heap per TTL byte (624 KB of
 * TTL, 22 005 triples, 5.6 MB retained, measured), and the Pi's list holds ~135 MB of plugin TTL in 1 928 bundles.
 * Memory grew with the installed set; the fix is the class: a pass reads a bundle, uses it, and lets it go.
 *
 * The job, measured: a corpus of the Pi's shape (BUNDLES bundles of PORTS control ports each, ~BUNDLES × 0.6 MB of TTL,
 * ~10× that in heap when held) is run through the REAL commands in a child node whose old space is capped at HEAP_MB:
 * holding the set cannot fit (≥ 2.5 × the cap), holding one bundle can (≤ 0.5 × the cap). Each pass has a sabotage arm:
 * a copy of the built module that keeps the bundles again dies under the same cap with the same message, so the cap is
 * known to bite.
 *
 * A child's PATH is a folder this file made, never the host's: with node's folder on it, `sync` described the corpus with
 * the `plugin-hostd-probe` a desk has installed, and failed in CI, which installs none (48 plugins "no descriptor",
 * 2026-12-23). The complement runs on an empty one (no store: the groups inferred from each TTL). `omx-panel sync` needs
 * a store and a descriptor of each plugin, so its folder holds two stand-ins: an `omx-panel-db` that holds no entry and
 * refuses nothing (`identify` answers one key and source for every plugin, `get` answers null, `put` takes the entry,
 * `list` is empty; a command it does not know is a usage error, as with the real one), and a `plugin-hostd-probe` that
 * answers `describe` with the descriptor the real one makes of the bundle's TTL. Each plugin is read, described and
 * written; the pass exits 0. The arm with no probe on the PATH holds the folder to being the only one.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(ROOT, 'dist', 'bin', 'omx-panel.mjs');
const TOOLS = join(ROOT, 'dist', 'tools');
const LV2 = 'http://lv2plug.in/ns/lv2core#';

/** The corpus: enough TTL that the set held is ≥ 2.5 × HEAP_MB, one bundle ≤ 0.5 × HEAP_MB. */
const BUNDLES = 48;
const PORTS = 2000;
const HEAP_MB = 96;

const root = mkdtempSync(join(tmpdir(), 'sync-memory-'));
process.on('exit', () => rmSync(root, { recursive: true, force: true }));

/**
 * One installed-shaped bundle, a manifest naming the plugin, its binary and its data file of PORTS control ports, and
 * beside the bundles the descriptor `plugin-hostd-probe describe` (0.26.2) makes of it, on one line.
 * PRE: `lv2` and `descriptors` are folders, `descriptors` there; `i` the plugin's number, not negative.
 * POST: the size of the data file in bytes, more than one byte per port; `descriptors/<i>.json` names the same plugin
 * with PORTS controls.
 */
function bundle(lv2, descriptors, i) {
  assert.ok(Number.isInteger(i) && i >= 0, 'the plugin is numbered');
  const dir = join(lv2, `corpus-${i}.lv2`);
  mkdirSync(dir, { recursive: true });
  const uri = `urn:omx:sync-memory:${i}`;
  writeFileSync(join(dir, `corpus-${i}.so`), `not a binary ${i}`);
  writeFileSync(join(dir, 'manifest.ttl'), `@prefix lv2: <${LV2}> .\n@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .\n`
    + `<${uri}> a lv2:Plugin ; lv2:binary <corpus-${i}.so> ; rdfs:seeAlso <corpus-${i}.ttl> .\n`);
  const ports = [];
  const controls = [];
  for (let p = 0; p < PORTS; p++) {
    ports.push(`  [ a lv2:InputPort , lv2:ControlPort ; lv2:index ${p} ; lv2:symbol "c${p}" ; lv2:name "Control number ${p} of plugin ${i}" ;`
      + ` lv2:default 0.5 ; lv2:minimum 0.0 ; lv2:maximum 1.0 ; units:unit units:db ;`
      + ` rdfs:comment "A control port that exists only to give the reader triples to hold, the ${p}th of them." ]`);
    controls.push({ id: `c${p}`, name: `Control number ${p} of plugin ${i}`, kind: 'travel', travel: { min: 0, max: 1, unit: 'dB', default: 0.5, scale: 'linear' },
      meaning: 'unknown', source: { from: `corpus-${i}.lv2/corpus-${i}.ttl#c${p}` } });
  }
  writeFileSync(join(dir, `corpus-${i}.ttl`), `@prefix lv2: <${LV2}> .\n@prefix doap: <http://usefulinc.com/ns/doap#> .\n`
    + `@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .\n@prefix units: <http://lv2plug.in/ns/extensions/units#> .\n`
    + `<${uri}> a lv2:Plugin ; doap:name "Corpus ${i}" ; lv2:port\n${ports.join(' ,\n')} .\n`);
  writeFileSync(join(descriptors, `${i}.json`), `${JSON.stringify({ origin: 'scanned', plugin: { id: uri, format: 'lv2', uri, name: `Corpus ${i}`, features: ['audio-effect'] },
    controls, ports: [], latency: { reports: false } })}\n`);
  const size = statSync(join(dir, `corpus-${i}.ttl`)).size;
  assert.ok(size > PORTS && controls.length === PORTS, 'the data file and the descriptor hold every port');
  return size;
}

const lv2 = join(root, 'lv2');
const descriptors = join(root, 'descriptors');
mkdirSync(descriptors);
let ttlBytes = 0;
for (let i = 0; i < BUNDLES; i++) ttlBytes += bundle(lv2, descriptors, i);

/**
 * A folder of its own holding the named programs, each a /bin/sh script, for a child's whole PATH.
 * PRE: `name` is new under the test's root; each script's body calls /bin/cat by its path, no other program.
 * POST: the folder, holding those programs and nothing else.
 */
function pathOf(name, programs) {
  const dir = join(root, name);
  mkdirSync(dir);
  for (const [program, body] of Object.entries(programs)) {
    writeFileSync(join(dir, program), `#!/bin/sh\n${body}\n`);
    chmodSync(join(dir, program), 0o755);
  }
  assert.deepEqual(readdirSync(dir).sort(), Object.keys(programs).sort(), 'the folder holds the named programs only');
  return dir;
}

const IDENTITY = JSON.stringify({ sha256: 'a'.repeat(64), source: 'b'.repeat(64), rules: 1, carried: false });
const STORE = `case "$1" in
  identify) echo '${IDENTITY}' ;;
  get) echo null ;;
  put) /bin/cat >/dev/null ;;
  check|list) : ;;
  *) echo "the stand-in store knows no $1" >&2; exit 2 ;;
esac
exit 0`;
const PROBE = `[ "$1" = describe ] && exec /bin/cat '${descriptors}'/"\${2##*:}.json"\nexit 1`;
const ENV = { ...process.env, PATH: pathOf('bin', { 'omx-panel-db': STORE, 'plugin-hostd-probe': PROBE }), LV2_PATH: lv2, OMX_PANEL_LILV: '' };
/** The complement without a store (none on PATH): the groups inferred from the TTL, as on a host with no store. */
const NO_STORE = { PATH: pathOf('no-store', {}) };
/** The sync with a store and no probe: the control that the PATH is this file's folder alone. */
const NO_PROBE = { PATH: pathOf('no-probe', { 'omx-panel-db': STORE }) };

/** The command in a child node whose old space is HEAP_MB: { status, signal, stdout, stderr }. */
function capped(entry, args, extraEnv = {}) {
  const r = spawnSync(process.execPath, [`--max-old-space-size=${HEAP_MB}`, entry, ...args], { encoding: 'utf8', env: { ...ENV, ...extraEnv }, maxBuffer: 64 << 20 });
  assert.equal(r.error, undefined, `the child started: ${r.error?.message}`);
  return r;
}

const OOM = /Reached heap limit|JavaScript heap out of memory/;
const outOfMemory = (r) => r.status !== 0 && OOM.test(r.stderr);

/** A copy of a built module with one line replaced, beside the original so its imports resolve; removed after. */
function sabotaged(name, from, to, run) {
  const source = readFileSync(join(TOOLS, name), 'utf8');
  assert.ok(source.includes(from), `${name} holds the line the sabotage replaces: ${from}`);
  const copy = join(TOOLS, `.sabotage-sync-memory-${process.pid}-${name}`);
  writeFileSync(copy, source.replace(from, to));
  try {
    return run(copy);
  } finally {
    rmSync(copy, { force: true });
  }
}

test(`the corpus is the Pi's shape: ${BUNDLES} bundles, ${PORTS} ports each, held it is ≥ 2.5 × the ${HEAP_MB} MB cap`, () => {
  const heldMB = (ttlBytes * 9) / 1048576; // the reader's measured 9-10 bytes of heap per TTL byte
  assert.ok(heldMB >= 2.5 * HEAP_MB, `the set held (${heldMB.toFixed(0)} MB) cannot fit a ${HEAP_MB} MB heap`);
  assert.ok(heldMB / BUNDLES <= 0.5 * HEAP_MB, `one bundle held (${(heldMB / BUNDLES).toFixed(1)} MB) fits it`);
});

test(`omx-panel complement over the corpus runs to its summary in a ${HEAP_MB} MB heap`, () => {
  const out = join(root, 'complement-out');
  const r = capped(CLI, ['complement', '--out', out, '--state', join(root, 'complement-state'), '--lv2-path', lv2], NO_STORE);
  assert.equal(r.status, 0, `exit 0, not ${r.status}/${r.signal}: ${r.stderr.slice(-600)}`);
  assert.match(r.stdout, new RegExp(`plugins: ${BUNDLES} read, `), 'every plugin of the corpus was read');
});

test('sabotage: the complement keeping every bundle it read dies under the same cap', () => {
  const out = join(root, 'sabotage-complement-out');
  const r = sabotaged('lv2-complement.mjs', 'read.set(dir, { hash: b.hash });', 'read.set(dir, b);',
    (copy) => capped(copy, ['--out', out, '--state', join(root, 'sabotage-complement-state'), '--lv2-path', lv2], NO_STORE));
  assert.ok(outOfMemory(r), `the bundles kept run out of heap (status ${r.status}/${r.signal}): ${r.stderr.slice(-300)}`);
});

test(`omx-panel sync over the corpus reads every plugin and exits 0 in a ${HEAP_MB} MB heap`, () => {
  const r = capped(CLI, ['sync', '--lv2-path', lv2, '--clap-path', '']);
  assert.equal(r.status, 0, `exit 0, not ${r.status}/${r.signal}: ${r.stderr.slice(-600)}`);
  assert.match(r.stdout, new RegExp(`omx-panel sync: ${BUNDLES} described, 0 up to date, 0 with no descriptor, 0 pruned, 0 failed`), 'every plugin was read and described into the store');
});

test('sabotage: with no probe on the PATH this file made, no plugin of the corpus has a descriptor, whatever the host has installed', () => {
  const r = capped(CLI, ['sync', '--lv2-path', lv2, '--clap-path', ''], NO_PROBE);
  assert.match(r.stdout, new RegExp(`omx-panel sync: 0 described, 0 up to date, ${BUNDLES} with no descriptor, 0 pruned, 0 failed`), `the host's probe was not run: ${r.stderr.slice(-300)}`);
});

test('sabotage: the sync keeping every bundle it read dies under the same cap', () => {
  const r = sabotaged('panel-sync.mjs', '{ sha: describe(uri, b) }', '{ sha: describe(uri, b), bundle: b }',
    (copy) => capped('--input-type=module', ['-e', `import { pass } from ${JSON.stringify(copy)}; const r = pass({ lv2Path: process.env.LV2_PATH, clapPath: '' }); process.exit(r.failed ? 1 : 0);`]));
  assert.ok(outOfMemory(r), `the bundles kept run out of heap (status ${r.status}/${r.signal}): ${r.stderr.slice(-300)}`);
});

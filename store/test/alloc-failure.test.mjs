// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/*
 * The store when memory runs out: alloc-failure.c fails the allocations of every operation of src/store.c, each in turn
 * and each in a process of its own, and says which run did not hold. This builds it, with the calls store.c makes of the
 * allocator and of SQLite wrapped by the linker, and makes the files it reads: large enough that every list the store
 * grows has grown.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { DatabaseSync, STORE, compile, entry, grouped, mkStore, panelVersion, places } from './helpers.mjs';

/** The calls store.c makes that need memory: these fail. ALLOCATES finds one that is missing here. */
const WRAPPED = [
  'asprintf', 'calloc', 'malloc', 'realloc', 'sqlite3_bind_text', 'sqlite3_column_text', 'sqlite3_exec', 'sqlite3_open_v2',
  'sqlite3_prepare_v2', 'sqlite3_step', 'strdup',
];
const ALLOCATES = /\b(?:\w*alloc\w*|\w*dup|v?asprintf|getline|open_memstream|sqlite3_(?:open|prepare|exec|step|bind_(?:text|blob)|column_(?:text|blob)|v?mprintf)\w*)(?=\()/g;
/** Whose memory each operation needs: the store's own, cJSON's, SQLite's. An operation missing here was never tried. */
const TRIED = [
  'places own', 'open own', 'open sqlite', 'get own', 'get sqlite', 'source-lv2 own', 'source-clap own', 'source-clap cjson',
  'writer own', 'writer sqlite', 'put cjson', 'put sqlite', 'remove sqlite', 'keys sqlite', 'carry own', 'carry sqlite', 'build own', 'build cjson', 'build sqlite',
];

const band = (n, ports) => ({ ...grouped().groups[0], symbol: `band${n}`, name: `Band ${n}`, display_priority: n, ports });
const control = (n) => ({ symbol: `gain${n}`, key: `key${n}`, id: `id${n}`, group_key: `band${n}`, governed: n % 2 });
/** What the layer holds: more texts than the reader's first list of them has room for. */
const HELD = entry({ edited: 1, verdict: { ...grouped(), groups: [band(1, ['gain1', 'freq1']), band(2, ['gain2', 'freq2'])] }, controls: [1, 2, 3, 4, 5].map(control) });
/** What a put replaces it with: fewer rows of each kind, so that one the former entry left shows. */
const OTHER = entry({ edited: 1, made_by: 'another', body: { family: 'eq', sections: [{ title: 'Other' }] }, verdict: { ...grouped(), groups: [band(3, ['gain3'])] }, controls: [3].map(control) });

test('every call of store.c that needs memory is one the next test fails', () => {
  const made = new Set(readFileSync(join(STORE, 'src', 'store.c'), 'utf8').match(ALLOCATES));
  assert.deepEqual([...made].sort(), WRAPPED);
});

test('every allocation failed in turn: refused or answered whole, never a crash, and in full once there is memory again', (t) => {
  const p = places(t);
  const file = (name, content) => { const path = join(p.dir, name); writeFileSync(path, content); return path; };
  const doc = ({ sha, format, uri, ...rest }) => JSON.stringify(rest);
  const panel = panelVersion(p.contract);
  mkStore(p.base, { layer: 0, panel, entries: [entry({ uri: 'urn:test:base-only' })] });
  const db = new DatabaseSync(p.base);
  for (let i = 0; i < 12; i++) db.prepare('INSERT INTO word_check VALUES (?, ?, ?, ?)').run('plugin', 'format', 'panel', `NO_ITEM_${i}`);
  db.close();
  mkStore(p.user, { layer: 2, panel, entries: [HELD] });
  mkdirSync(join(p.dir, 'bundle.lv2'));
  file('bundle.lv2/manifest.ttl', '@prefix lv2: <http://lv2plug.in/ns/lv2core#> .\n');
  file('bundle.lv2/dsp.ttl', `# ${'x'.repeat(70000)}\n`);
  file('bundle.lv2/presets.ttl', '');
  const descriptor = file('clap.json', JSON.stringify({ id: 'org.test.eq', features: ['equalizer', 'stereo'], params: [{ id: 1, name: 'Gain' }, { id: 2, name: 'Freq' }] }));

  const program = compile(join(p.dir, 'alloc-failure'), [join(STORE, 'test', 'alloc-failure.c'), join(STORE, 'src', 'store.c')],
    ['-U_FORTIFY_SOURCE', `-Wl,${WRAPPED.map((f) => `--wrap=${f}`).join(',')}`]);
  const r = spawnSync(program, [p.dir, p.base, p.user, p.contract, join(p.dir, 'bundle.lv2'), descriptor, file('held.json', doc(HELD)), file('other.json', doc(OTHER))], { encoding: 'utf8' });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.deepEqual(r.stdout.trim().split('\n').map((l) => l.split(':')[0]), TRIED, 'every operation was tried with every kind of allocation it makes');
});

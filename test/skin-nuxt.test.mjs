// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/*
 * The nuxt library's skin files and the console token set rendered from them (docs/looks-widget-library-and-skin.md
 * section 12: one skin for the console and Zynthian). skins/<skin id>/nuxt.json values every colour role and the font
 * pair of schema/look-roles.json and the chrome schema/nuxt-skin.json declares; `omx-panel skin --library nuxt` prints
 * the token set (the four axes and a flat `tokens` map) the console's tokens/generate.mjs fills its @look slots with,
 * and `@openmixer/omx-panel/skin`'s emitSkin returns the same text. Every expectation below is read off the role file,
 * the declaration and the skin files: no token is listed here. Each refusal names what it refuses and prints nothing.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BIN = join(ROOT, 'dist', 'bin', 'omx-panel.mjs');
const DECL = JSON.parse(readFileSync(join(ROOT, 'schema', 'nuxt-skin.json'), 'utf8'));
const ROLES = JSON.parse(readFileSync(join(ROOT, 'schema', 'look-roles.json'), 'utf8'));
const SKINS = join(ROOT, 'skins');
const BRASS = join(ROOT, 'examples', 'house-skins', 'brass');
const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
const ROLE_NAMES = ROLES.roles.map((r) => r.name);
const FONT = Object.keys(ROLES.font);
const CHROME = DECL.tokens.map((t) => t.name);
const ORDER = [...ROLE_NAMES, ...FONT, ...CHROME];

const run = (...args) => spawnSync(process.execPath, [BIN, 'skin', ...args], { encoding: 'utf8' });
const skinFile = (dir) => JSON.parse(readFileSync(join(dir, 'nuxt.json'), 'utf8'));

/** A copy of the skin in <from>, changed by <edit>, in a scratch directory named <dirName>: its path. */
function variant(from, edit, dirName) {
  const tmp = mkdtempSync(join(tmpdir(), 'skin-nuxt-'));
  const doc = skinFile(from);
  const dir = join(tmp, dirName ?? doc.skin);
  cpSync(from, dir, { recursive: true });
  edit(doc);
  writeFileSync(join(dir, 'nuxt.json'), `${JSON.stringify(doc, null, 2)}\n`);
  return { dir, done: () => rmSync(tmp, { recursive: true, force: true }) };
}

function refused(edit, words, { from = join(SKINS, 'vintage'), dirName } = {}) {
  const v = variant(from, edit, dirName);
  try {
    const r = run('--library', 'nuxt', v.dir);
    assert.equal(r.status, 1, `${words.join(' ')}: exit ${r.status}, ${r.stderr}`);
    assert.equal(r.stdout, '', 'a refused skin prints no token set');
    for (const w of words) assert.ok(r.stderr.includes(w), `the refusal names ${w}: ${r.stderr}`);
  } finally {
    v.done();
  }
}

test('the declaration: the role file by reference, one entry per chrome name, none a role, nothing since a later release', () => {
  assert.equal(DECL.library, 'nuxt');
  assert.equal(DECL.roles, 'look-roles.json');
  assert.deepEqual(DECL.axes, Object.keys(ROLES.look), 'the axes are the role file look\'s');
  assert.equal(DECL.version, VERSION.split('-')[0], 'the declaration carries the package version');
  assert.equal(new Set(CHROME).size, CHROME.length);
  const [, maj, min] = VERSION.split('.').map(Number);
  for (const t of DECL.tokens) {
    assert.match(t.name, /^--[a-z][a-z0-9-]*$/);
    assert.ok(!ROLE_NAMES.includes(t.name) && !FONT.includes(t.name), `${t.name} is a role or the font: the declaration lists none`);
    assert.equal(t.type, 'colour', t.name);
    assert.ok(t.title, t.name);
    const [, a, b] = t.since.split('.').map(Number);
    assert.ok(a < maj || (a === maj && b <= min), `${t.name} since ${t.since} is past ${VERSION}`);
  }
});

test('--list names every skin that carries a nuxt file', () => {
  const r = run('--library', 'nuxt', '--list');
  assert.equal(r.status, 0, r.stderr);
  const want = readdirSync(SKINS).filter((d) => readdirSync(join(SKINS, d)).includes('nuxt.json')).sort();
  assert.deepEqual(r.stdout.trim().split('\n'), want);
  assert.ok(want.includes('vintage'));
});

test('the vintage skin is the role file\'s defaults: every role, the font and the look', () => {
  const doc = skinFile(join(SKINS, 'vintage'));
  for (const r of ROLES.roles) assert.equal(doc.values[r.name], r.default, `${r.name}: the vintage skin and the role default`);
  for (const f of FONT) assert.equal(doc.values[f], ROLES.font[f], f);
  assert.deepEqual(doc.look, ROLES.look);
});

for (const [name, dir] of [['vintage', join(SKINS, 'vintage')], ['brass', BRASS]]) {
  test(`${name}: the token set is the axes and every token in the order roles, font, chrome, the same bytes every time`, () => {
    const r = run('--library', 'nuxt', name === 'vintage' ? 'vintage' : dir);
    assert.equal(r.status, 0, r.stderr);
    const set = JSON.parse(r.stdout);
    const doc = skinFile(dir);
    assert.equal(set.skin, doc.skin);
    for (const a of DECL.axes) assert.equal(set[a], doc.look[a], a);
    assert.deepEqual(Object.keys(set.tokens), ORDER);
    for (const n of ORDER) assert.equal(set.tokens[n], doc.values[n], n);
    assert.match(set.$comment, /GENERATED/);
    assert.ok(set.$comment.includes(`omx-panel skin --library nuxt ${doc.skin}`));
    assert.equal(run('--library', 'nuxt', name === 'vintage' ? 'vintage' : dir).stdout, r.stdout, 'the same bytes every time');
  });
}

test('emitSkin returns the bytes the command prints, and throws every refusal', async () => {
  const { emitSkin, EXAMPLE_SKINS_DIR } = await import(pathToFileURL(join(ROOT, 'dist', 'tools', 'skin.mjs')).href);
  assert.equal(emitSkin('nuxt', join(EXAMPLE_SKINS_DIR, 'brass')), run('--library', 'nuxt', BRASS).stdout, 'the built package carries the demonstration skin');
  assert.equal(emitSkin('nuxt', 'vintage'), run('--library', 'nuxt', 'vintage').stdout);
  assert.equal(emitSkin('nuxt', BRASS), run('--library', 'nuxt', BRASS).stdout);
  assert.equal(emitSkin('tk', 'vintage'), run('--library', 'tk', 'vintage').stdout, 'one function for every library');
  const v = variant(join(SKINS, 'vintage'), (d) => { delete d.values['--knob-face']; });
  try {
    assert.throws(() => emitSkin('nuxt', v.dir), /--knob-face is missing/);
  } finally {
    v.done();
  }
  assert.throws(() => emitSkin('nuxt', 'no-such-skin'), /no nuxt file of skin 'no-such-skin'/);
  assert.throws(() => emitSkin('svg', 'vintage'), /no library 'svg'/);
});

test('brass changes both hosts: its nuxt token set and its tk preset differ from vintage\'s, and carry the same accent and ground', () => {
  const nuxt = JSON.parse(run('--library', 'nuxt', BRASS).stdout).tokens;
  const vintage = JSON.parse(run('--library', 'nuxt', 'vintage').stdout).tokens;
  const moved = ORDER.filter((n) => nuxt[n] !== vintage[n]);
  assert.ok(moved.includes('--accent') && moved.includes('--knob-face') && moved.includes('--bg'), `moved: ${moved.join(', ')}`);
  const tk = JSON.parse(readFileSync(join(BRASS, 'tk.json'), 'utf8')).values;
  assert.equal(nuxt['--accent'], tk.ZYNTHIAN_UI_COLOR_ON, 'one accent');
  assert.equal(nuxt['--bg'], tk.ZYNTHIAN_UI_COLOR_BG, 'one ground');
  assert.equal(nuxt['--knob-face'], tk.ZYNTHIAN_UI_COLOR_KNOB_FACE, 'one knob metal');
  assert.notEqual(run('--library', 'tk', BRASS).stdout, run('--library', 'tk', 'vintage').stdout);
});

test('a missing token, a token no library declares, a value off its type, by name, nothing printed', () => {
  refused((d) => { delete d.values['--knob-face']; }, ['--knob-face is missing']);
  refused((d) => { delete d.values['--accent']; }, ['--accent is missing']);
  refused((d) => { delete d.values['--font-file']; }, ['--font-file is missing']);
  refused((d) => { d.values['--chrome-gold'] = '#ffd700'; }, ['--chrome-gold is no token of the nuxt library']);
  refused((d) => { d.values['--accent'] = 'orange'; }, ['--accent', 'is not one #rrggbb colour']);
  refused((d) => { d.values['--knob-face'] = '#7d848b; color: red'; }, ['--knob-face', 'is not a colour']);
  refused((d) => { d.values['--glass-grid'] = 'rgba(1,2,3,.1)}'; }, ['--glass-grid', 'is not a colour']);
  refused((d) => { d.values['--font-ui'] = 'Inter; }'; }, ['--font-ui', 'is not a font stack']);
  refused((d) => { d.values['--font-file'] = '../../etc/passwd'; }, ['--font-file', 'is not a file under the package']);
});

test('the role floors are measured on the skin\'s own values, the pointer on the skin\'s own knob metal', () => {
  refused((d) => { d.values['--ink'] = d.values['--surface']; }, ['--ink', 'under its 4.5:1 floor']);
  refused((d) => { d.values['--knob-face'] = d.values['--knob-pointer']; }, ['--knob-pointer', 'on --knob-face', 'the skin\'s finish']);
});

test('the skin id, the library, the title, the look and the contract are refused by name', () => {
  refused(() => {}, ["skin 'vintage' is not its directory's name 'other'"], { dirName: 'other' });
  refused((d) => { d.library = 'tk'; }, ["library 'tk' is not 'nuxt'"]);
  refused((d) => { d.title = ''; }, ['no title']);
  refused((d) => { delete d.look.finish; }, ['look names no finish']);
  const [, maj, min] = VERSION.split('.').map(Number);
  refused((d) => { d.contract = `0.${maj + 1}.0`; }, [`contract '0.${maj + 1}.0'`]);
  refused((d) => { d.contract = `0.${maj}.${min + 1}`; }, [`contract '0.${maj}.${min + 1}'`]);
});

test('usage and an unknown skin exit 2, nothing printed', () => {
  assert.equal(run('--library', 'nuxt').status, 2);
  const r = run('--library', 'nuxt', 'no-such-skin');
  assert.equal(r.status, 2);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /no nuxt file of skin 'no-such-skin'.*known: vintage/);
});

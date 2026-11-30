// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/*
 * The look domain (contract.d/look/look.json) and its gate, `omx-panel look check` (docs/looks-widget-library-and-skin.md
 * sections 3, 5 and 6, omx-panel#288):
 *   (a) the domain holds the nine kinds of section 3.1, the styles of section 3.2 per kind and the LOOK_CODES refusals,
 *       each code with its sentence in schema/codes.json and in every catalog;
 *   (b) this repository's two library manifests (native, modgui) claim only styles the domain lists, and a skin every
 *       style of which a library claims passes;
 *   (c) sabotage: a skin with one style its library lacks is refused by name (look.skin.style-unclaimed), a skin missing
 *       a kind is refused by the kind's name, a library claiming an unknown style is refused, a contract out of line is
 *       refused; the CLI exits 1 and prints the code, never a pass.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkLibrary, checkSkin, lookDomain, LOOK_KINDS } from '../tools/look-check.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const json = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
const codes = (refusals) => refusals.map((r) => r.code);

const SECTION_3_1 = ['knob', 'fader', 'on-off', 'momentary', 'selector', 'meter', 'lamp', 'display', 'curve'];
const SECTION_3_2 = {
  meter: ['bar', 'needle-vu'],
  'on-off': ['flat', 'toggle-switch', 'keycap', 'led'],
  momentary: ['key'],
  knob: ['flat', 'metal'],
  fader: ['flat', 'metal'],
  selector: ['segments'],
  lamp: ['dot', 'jewel'],
  display: ['glass'],
  curve: ['glass-trace'],
};
const CODES = [
  'panel.look.skin.style-unclaimed',
  'panel.look.skin.style-unknown',
  'panel.look.skin.kind-missing',
  'panel.look.skin.contract-mismatch',
  'panel.look.library.style-unknown',
  'panel.look.library.contract-mismatch',
];

/** A house skin naming, for every kind, the first style `library` claims for it (or `fill` where it claims none). */
const skinFor = (library, fill = {}) => ({
  scope: 'house',
  id: 'probe',
  contract: '0.1',
  licence: 'GPL-3.0-or-later',
  labelKey: 'skin.probe',
  styles: Object.fromEntries(SECTION_3_1.map((k) => [k, library.styles[k]?.[0] ?? fill[k] ?? SECTION_3_2[k][0]])),
});

// ---- (a) the domain ---------------------------------------------------------------------------------------------

test('(a) the look domain holds the kinds of section 3.1 and the styles of section 3.2', () => {
  const d = lookDomain();
  assert.equal(d.doc.$id, 'https://openmixer.org/contract/look');
  assert.equal(d.doc.info['x-owner'], 'omx-panel');
  assert.equal(d.doc.info.version, '0.1.0');
  assert.deepEqual(LOOK_KINDS, SECTION_3_1);
  assert.deepEqual(Object.fromEntries([...d.styles].map(([k, v]) => [k, [...v]])), SECTION_3_2);
  for (const [name, item] of Object.entries(d.doc.components.schemas)) assert.equal(item['x-since'], '0.1.0', `${name} x-since`);
});

test('(a) every look code has its sentence in schema/codes.json and in every catalog', () => {
  const d = lookDomain();
  assert.deepEqual(d.codes.map((w) => w.const), CODES);
  const sheet = Object.values(json('schema/codes.json').codes);
  for (const c of CODES) {
    const entry = sheet.find((e) => e.code === c);
    assert.ok(entry, `${c} is not in schema/codes.json`);
    for (const lang of ['ca', 'de', 'es', 'fr', 'it', 'pt']) assert.ok(json(`catalogs/${lang}.json`).messages[c]?.text, `${c} has no ${lang} sentence`);
  }
});

// ---- (b) the manifests --------------------------------------------------------------------------------------------

for (const lib of ['native', 'modgui']) {
  test(`(b) the ${lib} manifest claims only styles the domain lists, and a skin of its own claims passes`, () => {
    const library = json(`libraries/${lib}/library.json`);
    assert.equal(library.library, lib);
    assert.deepEqual(checkLibrary(library), []);
    const skin = skinFor(library);
    const unclaimedFills = SECTION_3_1.filter((k) => !library.styles[k]?.length);
    assert.deepEqual(codes(checkSkin(skin, library)), unclaimedFills.map(() => 'panel.look.skin.style-unclaimed'));
  });
}

test('(b) the modgui manifest claims the vintage styles section 3.2 says it draws', () => {
  const m = json('libraries/modgui/library.json');
  for (const [k, s] of [['meter', 'needle-vu'], ['knob', 'metal'], ['fader', 'metal'], ['lamp', 'jewel'], ['on-off', 'keycap']]) {
    assert.ok(m.styles[k].includes(s), `modgui claims no ${k}: ${s}`);
  }
});

// ---- (c) sabotage -------------------------------------------------------------------------------------------------

const lib = { library: 'probe-lib', contract: '0.1', styles: Object.fromEntries(Object.entries(SECTION_3_2).map(([k, v]) => [k, [v[0]]])) };

test('(c) a skin every style of which the library claims passes; one style it lacks is refused by name', () => {
  const skin = skinFor(lib);
  assert.deepEqual(checkSkin(skin, lib), []);
  skin.styles.meter = 'needle-vu';
  const r = checkSkin(skin, lib);
  assert.deepEqual(codes(r), ['panel.look.skin.style-unclaimed']);
  assert.deepEqual(r[0].args, { skin: 'probe', library: 'probe-lib', kind: 'meter', style: 'needle-vu' });
});

test('(c) a skin missing a kind, naming an unknown style or out of contract line is refused; no default fills it', () => {
  const skin = skinFor(lib);
  delete skin.styles.lamp;
  skin.styles.knob = 'chrome';
  skin.contract = '0.2';
  const r = checkSkin(skin, lib);
  assert.deepEqual(codes(r).sort(), ['panel.look.skin.contract-mismatch', 'panel.look.skin.kind-missing', 'panel.look.skin.style-unknown']);
  assert.deepEqual(r.find((x) => x.code === 'panel.look.skin.kind-missing').args, { skin: 'probe', kind: 'lamp' });
});

test('(c) a library claiming a style the domain does not list, or out of contract line, is refused', () => {
  const bad = structuredClone(lib);
  bad.styles.knob.push('chrome');
  bad.contract = '1.0';
  assert.deepEqual(codes(checkLibrary(bad)).sort(), ['panel.look.library.contract-mismatch', 'panel.look.library.style-unknown']);
});

function tree(t, skins, library) {
  const dir = mkdtempSync(join(tmpdir(), 'omx-panel-look-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const s of skins) {
    mkdirSync(join(dir, 'skins', s.id), { recursive: true });
    writeFileSync(join(dir, 'skins', s.id, 'skin.json'), JSON.stringify(s));
  }
  // a plugin skin (no scope) beside them is not the gate's business
  mkdirSync(join(dir, 'skins', 'urn-some-plugin'), { recursive: true });
  writeFileSync(join(dir, 'skins', 'urn-some-plugin', 'skin.json'), JSON.stringify({ look: 'probe' }));
  writeFileSync(join(dir, 'library.json'), JSON.stringify(library));
  return dir;
}
const cli = (...a) => spawnSync('node', [join(ROOT, 'bin/omx-panel.mjs'), 'look', 'check', ...a], { encoding: 'utf8' });

test('(c) omx-panel look check: green on a claimed skin, exit 1 naming the code on one unclaimed style', (t) => {
  const good = skinFor(lib);
  const ok = tree(t, [good], lib);
  const pass = cli('--skins', join(ok, 'skins'), '--library', join(ok, 'library.json'));
  assert.equal(pass.status, 0, pass.stderr);
  const bad = { ...skinFor(lib), id: 'vintage-probe', styles: { ...skinFor(lib).styles, lamp: 'jewel' } };
  const red = tree(t, [good, bad], lib);
  const fail = cli('--skins', join(red, 'skins'), '--library', join(red, 'library.json'));
  assert.equal(fail.status, 1);
  assert.match(fail.stderr, /panel\.look\.skin\.style-unclaimed: .*vintage-probe.*lamp style jewel.*probe-lib/);
  assert.equal(cli().status, 2);
});

test('(c) omx-panel look check on the shipped manifests alone is green, and a sabotaged manifest is red', (t) => {
  for (const l of ['native', 'modgui']) assert.equal(cli('--library', join(ROOT, `libraries/${l}/library.json`)).status, 0);
  const bad = structuredClone(json('libraries/native/library.json'));
  bad.styles.meter.push('needle-hologram');
  const dir = tree(t, [], bad);
  const r = cli('--library', join(dir, 'library.json'));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /panel\.look\.library\.style-unknown/);
});

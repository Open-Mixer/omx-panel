// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/*
 * describe-meters.test.mjs — the meters of the panel description (contract 7.9, omx-dsp#301): `describe` reads the
 * descriptor's `meters` word, one meter control each with { kind, measurement, unit, min, max, channels, symbol, held, clip };
 * a dynamics family's gain reduction is its section's gain_reduction_bar, the transfer curve's operating point reads the input
 * and output meters, a foreign read-only level control stays a meter with no measurement, and a name that is an analogue
 * input state is refused by code. Meter facts stay out of the canonical form and the fingerprint. Each rule is held by
 * value, with an arm that breaks its input and reads the result change.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { describe, DESCRIBE_CODES } from '../dist/tools/describe.mjs';
import { levelMeasurements } from '../dist/tools/panel-description.mjs';
import { contractSchemaFile, meterDomainFile } from '../dist/tools/vocabulary.mjs';

const travel = (name, meaning, t = {}, extra = {}) => ({ name, kind: 'travel', ...(meaning ? { meaning } : {}), travel: { min: 0, max: 1, unit: 'unknown', scale: 'linear', default: 0, ...t }, ...extra });
const dyn = () => ['threshold', 'ratio', 'attack', 'release'].map((n) => travel(n, n, { min: n === 'ratio' ? 1 : -60, max: n === 'ratio' ? 20 : 0, unit: n === 'ratio' ? 'ratio' : n === 'threshold' ? 'dB' : 'ms' }));
const meter = (symbol, kind, extra = {}) => ({ id: symbol, symbol, kind, channels: 1, unit: kind === 'level' ? 'dBFS' : 'dB', min: kind === 'level' ? -60 : -24, max: kind === 'level' ? 0 : 0, scale: 'linear', ...extra });
const descriptor = (controls, meters, extra = {}) => ({
  origin: 'scanned', plugin: { id: 'urn:test:plugin', format: 'lv2', name: 'Test', features: ['audio-effect'] },
  controls: controls.map((c, i) => ({ id: `c${i}`, symbol: `c${i}`, ...c })), ports: [],
  extensions: { lv2: { 'lv2:CompressorPlugin': true } }, ...(meters ? { meters } : {}), ...extra,
});
const METERS = [
  meter('in_level', 'level', { measurement: 'peak', held: true, clip: true, channels: 2 }),
  meter('out_level', 'level', { measurement: 'true-peak', unit: 'dBTP', held: true, clip: true, channels: 2 }),
  meter('gr', 'gain-reduction', { measurement: 'gain-reduction', held: true }),
];

test('the descriptor meters word becomes meter controls, in order, with their facts', () => {
  const { description, refusals } = describe(descriptor(dyn(), METERS));
  assert.deepEqual(refusals, []);
  assert.deepEqual(description.meters.map((m) => [m.symbol, m.kind, m.measurement, m.unit, m.min, m.max, m.channels, m.held, m.clip]), [
    ['in_level', 'level', 'peak', 'dBFS', -60, 0, 2, true, true],
    ['out_level', 'level', 'true-peak', 'dBTP', -60, 0, 2, true, true],
    ['gr', 'gain-reduction', 'gain-reduction', 'dB', -24, 0, 1, true, false],
  ]);
});
test('arm: a descriptor with no meters word serves no meters', () => {
  assert.deepEqual(describe(descriptor(dyn())).description.meters, []);
});
test('held and clip default to false when the descriptor does not say; clip is digital only', () => {
  const m = describe(descriptor(dyn(), [meter('a', 'level', { measurement: 'lufs-m', unit: 'LUFS', min: -70, max: 0, clip: true }), meter('b', 'level', { measurement: 'peak' })])).description.meters;
  assert.deepEqual(m.map((x) => [x.held, x.clip]), [[false, false], [false, false]]);
});
test('the level measurements are the installed meter domain\'s level words, the schema\'s enum agrees, and rms, vu and ppm are among them', () => {
  // omx-contract's meter domain is the one list (operator ruling 2026-12-04); the descriptor schema's enum is its render
  const domain = JSON.parse(readFileSync(meterDomainFile(), 'utf8')).components.schemas.METER_MEASUREMENTS.oneOf;
  const level = domain.filter((w) => w['x-group'] === 'level').map((w) => w.const);
  assert.ok(level.length > 0, 'positive control: the domain has level words');
  assert.deepEqual(levelMeasurements(), level);
  const found = [];
  (function walk(n) {
    if (Array.isArray(n)) return n.forEach(walk);
    if (n && typeof n === 'object') for (const [k, v] of Object.entries(n)) { if (k === 'measurement' && Array.isArray(v?.enum)) found.push(v.enum); else walk(v); }
  })(JSON.parse(readFileSync(contractSchemaFile(), 'utf8')));
  assert.ok(found.length > 0, 'the schema declares no measurement enum');
  assert.deepEqual(found[0], domain.map((w) => w.const), 'the schema enum is the domain\'s render');
  for (const w of ['rms', 'vu', 'ppm']) assert.ok(levelMeasurements().includes(w), `${w} is a level word (ruling 2026-12-04)`);
  assert.ok(!levelMeasurements().includes('gain-reduction'), 'a gain reduction is the other kind\'s');
});
test('a dynamics family\'s gain reduction is its section\'s gain_reduction_bar, read from the meters', () => {
  const { description } = describe(descriptor(dyn(), METERS));
  const bar = description.displays.find((d) => d.kind === 'gain_reduction_bar');
  assert.ok(bar);
  assert.equal(bar.source, 'meters');
  assert.deepEqual(bar.meterIds, [2, null]);
  assert.equal(description.meters[bar.meterIds[0]].kind, 'gain-reduction');
});
test('arm: with no gain-reduction meter there is no bar; a family that is not dynamics draws none', () => {
  assert.equal(describe(descriptor(dyn(), METERS.slice(0, 2))).description.displays.some((d) => d.kind === 'gain_reduction_bar'), false);
  const plain = descriptor([travel('gain', 'gain', { min: -12, max: 12, unit: 'dB' })], METERS, { extensions: undefined });
  assert.equal(describe(plain).description.displays.some((d) => d.kind === 'gain_reduction_bar'), false);
});
test('the transfer curve\'s operating point reads the input and output meters', () => {
  const { description } = describe(descriptor(dyn(), METERS));
  assert.deepEqual(description.displays.find((d) => d.kind === 'transfer_curve').meterIds, [0, 1]);
});
test('arm: without both a named input and output level meter the curve reads none', () => {
  assert.deepEqual(describe(descriptor(dyn(), [METERS[0], METERS[2]])).description.displays.find((d) => d.kind === 'transfer_curve').meterIds, [null, null]);
});
test('a foreign read-only control in a level unit stays a meter: measurement null, held false, clip false', () => {
  const d = descriptor([...dyn(), travel('peak out', undefined, { min: -60, max: 0, unit: 'dB' }, { readonly: true, id: 'peak_out', symbol: 'peak_out' })]);
  const { description } = describe(d);
  assert.deepEqual(description.meters.map((m) => [m.symbol, m.kind, m.measurement, m.unit, m.held, m.clip]), [['peak_out', 'level', null, 'dB', false, false]]);
});
test('arm: a read-only control in a unit that is no level stays a display and is no meter', () => {
  const d = descriptor([...dyn(), travel('rate', undefined, { min: 0, max: 10, unit: 'Hz' }, { readonly: true, id: 'rate', symbol: 'rate' })]);
  assert.deepEqual(describe(d).description.meters, []);
});
test('a meter whose name is phantom, pad or head-amp state is refused by code, and not served', () => {
  for (const sym of ['phantom_on', 'pad_state', 'head_amp_gain']) {
    const { description, refusals } = describe(descriptor(dyn(), [METERS[0], meter(sym, 'level', { measurement: 'peak' })]));
    assert.deepEqual(description.meters.map((m) => m.symbol), ['in_level'], sym);
    assert.deepEqual(refusals.map((r) => [r.code, r.args.symbol]), [[DESCRIBE_CODES.meterRefused, sym]], sym);
  }
});
test('a foreign read-only control whose meaning names such a state is refused, too', () => {
  const d = descriptor([...dyn(), travel('Input', 'padState', { min: -60, max: 0, unit: 'dB' }, { readonly: true, id: 'in_state', symbol: 'in_state' })]);
  const { description, refusals } = describe(d);
  assert.deepEqual(description.meters, []);
  assert.equal(refusals[0].code, DESCRIBE_CODES.meterRefused);
});
test('arm: a name that merely contains the letters is no state (a gain "pad"ded word, "keypad" is none either way)', () => {
  const { description, refusals } = describe(descriptor(dyn(), [meter('spade_level', 'level', { measurement: 'peak' })]));
  assert.deepEqual(description.meters.map((m) => m.symbol), ['spade_level']);
  assert.deepEqual(refusals, []);
});
test('the meters stay out of the canonical form and the fingerprint', () => {
  const a = describe(descriptor(dyn(), METERS)).description;
  const b = describe(descriptor(dyn())).description;
  assert.equal(a.fingerprint, b.fingerprint);
  assert.notDeepEqual(a.displays.map((d) => d.kind), b.displays.map((d) => d.kind));
});
test('arm: the fingerprint does move with a control, so the equality above is not vacuous', () => {
  const c = dyn(); c.push(travel('makeup', 'makeupGain', { min: 0, max: 24, unit: 'dB' }));
  assert.notEqual(describe(descriptor(c, METERS)).description.fingerprint, describe(descriptor(dyn(), METERS)).description.fingerprint);
});
test('no ballistics in a description: a meter carries no release, fall or attack', () => {
  for (const m of describe(descriptor(dyn(), METERS)).description.meters) for (const k of Object.keys(m)) assert.ok(!/release|fall|attack|ballistic|decay/i.test(k), k);
});

// omx-comp's meters word as omx-plugins emits it (FreeMixer/omx-plugins#331): camelCase symbols, a level with clip, a key level with
// clip: false, a gain reduction; none of them is a control
const COMP = [
  meter('compGr', 'gain-reduction', { measurement: 'gain-reduction', held: true, min: -60 }),
  meter('compIn', 'level', { measurement: 'peak', held: true, clip: true, channels: 2, max: 6 }),
  meter('compOut', 'level', { measurement: 'peak', held: true, clip: true, channels: 2, max: 6 }),
  meter('compKey', 'level', { measurement: 'peak', held: true, clip: false }),
];
test('a camelCase input and output level (compIn, compOut) is the transfer curve\'s operating point', () => {
  const { description } = describe(descriptor(dyn(), COMP));
  assert.deepEqual(description.displays.find((d) => d.kind === 'transfer_curve').meterIds, [1, 2]);
});
test('arm: a word that only contains in or out (compKey, compInfo, compGrout) is no operating point', () => {
  const { description } = describe(descriptor(dyn(), [COMP[0], meter('compInfo', 'level', { measurement: 'peak' }), meter('compGrout', 'level', { measurement: 'peak' }), COMP[3]]));
  assert.deepEqual(description.displays.find((d) => d.kind === 'transfer_curve').meterIds, [null, null]);
});
test('every meter row names its section: a descriptor meter the gain-reduction bar\'s, a foreign meter its control\'s', () => {
  const { description } = describe(descriptor([...dyn(), travel('peak out', undefined, { min: -60, max: 0, unit: 'dB' }, { readonly: true, id: 'peak_out', symbol: 'peak_out' })], COMP));
  const bar = description.displays.find((d) => d.kind === 'gain_reduction_bar');
  const keys = description.sections.map((s) => s.key);
  for (const m of description.meters.slice(0, 4)) assert.equal(m.section, bar.section, m.symbol);
  const foreign = description.meters.find((m) => m.symbol === 'peak_out');
  assert.ok(keys.includes(foreign.section));
  assert.equal(foreign.section, description.controls.find((c) => c.symbol === 'peak_out')?.section ?? foreign.section);
});
test('with no gain-reduction bar a descriptor meter sits in the last section', () => {
  const plain = descriptor([travel('gain', 'gain', { min: -12, max: 12, unit: 'dB' })], [COMP[1]], { extensions: undefined });
  const { description } = describe(plain);
  assert.equal(description.meters[0].section, description.sections.at(-1).key);
});

// clap.meters/1 as plugin-hostd 0.20.3 describes it (its describe_clap_meters test, omx-comp): the meter id is the CLAP
// meter id, the symbol the output symbol of the meter's name, the scale unknown, and no measurement (the extension
// states none). A declared level is a measurement whether or not it names which.
const HOSTD_CLAP_COMP = [
  { id: 0, symbol: 'compGr', kind: 'gain-reduction', channels: 1, unit: 'dB', min: -60, max: 0, scale: 'unknown' },
  { id: 1, symbol: 'compIn', kind: 'level', channels: 2, unit: 'dBFS', min: -60, max: 6, scale: 'unknown' },
  { id: 2, symbol: 'compOut', kind: 'level', channels: 2, unit: 'dBFS', min: -60, max: 6, scale: 'unknown' },
  { id: 3, symbol: 'compKey', kind: 'level', channels: 1, unit: 'dBFS', min: -60, max: 0, scale: 'unknown' },
];
test('a CLAP plugin\'s meters as plugin-hostd 0.20.3 describes them: in order, the bar and the operating point bound', () => {
  const { description, refusals } = describe(descriptor(dyn(), HOSTD_CLAP_COMP, { plugin: { id: 'org.openmixer.comp', format: 'clap', name: 'omx comp', features: ['audio-effect', 'compressor'] } }));
  assert.deepEqual(refusals, []);
  assert.deepEqual(description.meters.map((m) => [m.symbol, m.kind, m.measurement, m.channels]), [
    ['compGr', 'gain-reduction', 'gain-reduction', 1], ['compIn', 'level', null, 2], ['compOut', 'level', null, 2], ['compKey', 'level', null, 1],
  ]);
  assert.deepEqual(description.displays.find((d) => d.kind === 'gain_reduction_bar')?.meterIds, [0, null]);
  assert.deepEqual(description.displays.find((d) => d.kind === 'transfer_curve').meterIds, [1, 2]);
});
test('arm: a foreign read-only input and output level is still no operating point', () => {
  const ro = (sym) => travel(sym, undefined, { min: -60, max: 0, unit: 'dB' }, { readonly: true, id: sym, symbol: sym });
  const { description } = describe(descriptor([...dyn(), ro('comp_in'), ro('comp_out')]));
  assert.deepEqual(description.displays.find((d) => d.kind === 'transfer_curve').meterIds, [null, null]);
});

test('the gain-reduction bar\'s families are those whose roles hold a threshold, read from the role table, never a list of their own', async () => {
  const { GAIN_REDUCTION_FAMILIES } = await import('../dist/tools/panel-description.mjs');
  const { ROLES } = await import('../dist/tools/role-table.mjs');
  assert.deepEqual([...GAIN_REDUCTION_FAMILIES], Object.keys(ROLES).filter((f) => 'threshold' in ROLES[f]));
  assert.deepEqual([...GAIN_REDUCTION_FAMILIES].sort(), ['deesser', 'dynamics', 'gate', 'limiter']);
  for (const f of ['eq', 'filter', 'delay', 'reverb', 'utility', 'none']) assert.ok(!GAIN_REDUCTION_FAMILIES.includes(f), `${f} draws no gain-reduction bar`);
  const src = readFileSync(new URL('../tools/panel-description.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\['dynamics', 'gate', 'limiter', 'deesser'\]/, 'panel-description.mjs lists the bar\'s families itself');
});

test('a read-only travel is a level meter when its unit is of a dimension the meters measure in: the meter domain\'s units, not a list of dimensions', async () => {
  const { meterDimensions, meterMeasurements, standardUnits } = await import('../dist/tools/vocabulary.mjs');
  const fromUnits = [...new Set(meterMeasurements().filter((m) => m.unit !== undefined).map((m) => standardUnits().get(m.unit).dimension))];
  assert.deepEqual([...meterDimensions()], fromUnits);
  // the dimensions the hand list held (gain, level, loudness) are all among them, so what was a level meter still is
  for (const d of ['gain', 'level', 'loudness']) assert.ok(meterDimensions().includes(d), d);
  const ro = (sym, unit) => travel(sym, undefined, { min: -60, max: 0, unit }, { readonly: true, id: sym, symbol: sym });
  const { description } = describe(descriptor([...dyn(), ro('lvl', 'dBFS'), ro('loud', 'LUFS'), ro('secs', 's')]));
  assert.deepEqual(description.meters.filter((m) => !m.declared).map((m) => m.symbol), ['lvl', 'loud'], 'a read-only time is no meter');
  const src = readFileSync(new URL('../tools/panel-description.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /LEVEL_DIMENSIONS = \[/, 'panel-description.mjs lists the level dimensions itself');
});

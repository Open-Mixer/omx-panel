// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/*
 * The band shapes omx-panel writes (a band_freq role's `shape`, a band_type role's `shapes`) are omx-contract's
 * PARAM_FILTER_RESPONSES words, spelled as the item spells them: the ONE EQ band-shape list (owner ruling 2026-12-21,
 * audit N3). The words are read from the installed param domain, never typed here; `off` and `-` are the two states a
 * shape list carries beside them. A word spelled another way (`bell`, `lowshelf`) is refused by name.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as infer from '../dist/tools/meaning-infer.mjs';
import { filterResponse, filterResponses, paramDomainFile } from '../dist/tools/vocabulary.mjs';

const ITEM = JSON.parse(readFileSync(paramDomainFile(), 'utf8')).components.schemas.PARAM_FILTER_RESPONSES.oneOf.map((w) => w.const);
const WRITTEN = new Set(['off', '-', ...ITEM]);

test('the filter responses are the installed item, in its order', () => {
  assert.ok(ITEM.length > 0, 'the installed param domain holds PARAM_FILTER_RESPONSES');
  assert.deepEqual(filterResponses(), ITEM);
  assert.deepEqual(infer.shapeWords(), ['off', ...ITEM]);
});

test('a word the item does not hold is refused by name', () => {
  for (const w of ['bell', 'lowshelf', 'highshelf', 'Peaking']) assert.throws(() => filterResponse(w), new RegExp(`'${w}' is no word of PARAM_FILTER_RESPONSES`));
  for (const w of ITEM) assert.equal(filterResponse(w), w);
});

test('every edge of the EQ table is drawn as a filter response', () => {
  for (const e of infer.EQ_WORDS.edges) assert.ok(ITEM.includes(e.shape), `edge ${e.edge}: shape '${e.shape}' is no word of PARAM_FILTER_RESPONSES`);
});

test('a filter-type label reads as the item spells the shape', () => {
  const cases = [['Bell', 'peaking'], ['Peak', 'peaking'], ['Low Shelf', 'lowShelf'], ['Hi-shelf', 'highShelf'], ['High pass', 'highpass'],
    ['Low pass', 'lowpass'], ['Notch', 'notch'], ['Off', 'off'], ['All-pass 1st', 'allpass1'], ['All-pass 2nd', 'allpass2'],
    ['Allpass 2', 'allpass2'], ['all pass first order', 'allpass1']];
  for (const [label, shape] of cases) assert.equal(infer.shapeOfLabel(label), shape, label);
  assert.equal(infer.shapeOfLabel('Weird'), undefined);
  assert.equal(infer.shapeOfLabel('All-pass'), undefined, 'an all-pass that names no order is no shape');
});

test('a band named for no edge is a peaking band, and every inferred shape is a word the item holds', () => {
  assert.equal(infer.shapeOfNames('1', 'Band 1 Frequency Band 1 Gain'), 'peaking');
  assert.equal(infer.shapeOfNames('ls', 'LS Freq LS Gain'), 'lowShelf');
  const controls = [
    { symbol: 'ls_f', name: 'Low Shelf Freq', kind: 'travel', travel: { min: 20, max: 500, unit: 'Hz' } },
    { symbol: 'ls_g', name: 'Low Shelf Gain', kind: 'travel', travel: { min: -18, max: 18, unit: 'dB' } },
    { symbol: 'f1', name: 'Band 1 Freq', kind: 'travel', travel: { min: 20, max: 20000, unit: 'Hz' } },
    { symbol: 'g1', name: 'Band 1 Gain', kind: 'travel', travel: { min: -18, max: 18, unit: 'dB' } },
    { symbol: 't1', name: 'Band 1 Type', kind: 'choice', ids: ['a', 'b', 'c', 'd'], labels: ['Bell', 'Low Shelf', 'High Shelf', 'Weird'], values: [0, 1, 2, 3] },
  ];
  const v = infer.inferBands(controls);
  assert.equal(v.outcome, 'inferred');
  const words = v.roles.flatMap((r) => [r.shape, ...(r.shapes ?? [])]).filter((w) => w !== undefined);
  assert.ok(words.length > 0, 'the inference wrote shapes');
  for (const w of words) assert.ok(WRITTEN.has(w), `'${w}' is no word of PARAM_FILTER_RESPONSES, off or -`);
});

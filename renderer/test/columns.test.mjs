// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/*
 * A panel with room grows its widgets, and a tall panel in a wide box flows its sections into columns (docs/renderer.md;
 * owner ruling 2026-11-28, Open-Mixer/omx-panel#309). On Zynthian's V5 layout omx-multiband drew 260 of the 600 px it was
 * given and omx-delay's Taps 280: the sections stood in one column, the panel was scaled to the height and never above
 * its natural size, the rest of the width dark. Here a description of one-knob sections is laid out in boxes of several
 * shapes and each control's cell (`--rects`, device px) is read: in a wide, short box the sections stand in more than one
 * column, in order, inside the box, none over another, and larger than one column could draw them; a larger box grows
 * every cell by one factor, at most the geometry's fill.maxScale; the natural size, or a narrow box, keeps one column.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { CLI, DATA, pinnedData, scratch } from './harness.mjs';

/** A description of `n` sections, one knob in each, no display. */
function sections(n) {
  const knob = (i) => ({ symbol: `k${i}`, param: i, section: i, sectionKey: `s${i}`, widget: 'knob', standard: { widget: 'knob' }, labelKey: null, label: `Knob ${i}`, visible: null, mask: '0', unit: 'none', meaning: null });
  return { origin: 'authored', family: null, sections: Array.from({ length: n }, (_, i) => ({ key: `s${i}`, labelKey: null, label: `Section ${i}` })),
    controls: Array.from({ length: n }, (_, i) => knob(i)), roles: [], unpublished: [], displays: [], defaults: [], ports: { inputs: [], outputs: [], sidechain: false, notes: false },
    easy: [], meters: [], meterRefusals: [], words: {} };
}

/** The size line and each control's cell [x, y, w, h] in a box of `size` ([w, h]; none: the natural size). */
function cells(desc, size, data = DATA) {
  const file = join(scratch(), 'desc.json');
  writeFileSync(file, JSON.stringify(desc));
  const args = ['--description', file, '--data', data, '--rects'];
  if (size) args.push('--width', String(size[0]), '--height', String(size[1]));
  const [head, ...rects] = execFileSync(CLI, args, { encoding: 'utf8' }).trim().split('\n');
  return { size: head.split(' ').map(Number), rects: rects.map((r) => r.split(' ').map(Number)) };
}

const columnsOf = (rects) => [...new Set(rects.map((r) => r[0]))].sort((a, b) => a - b);
const overlap = (a, b) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];

test('a tall panel in a wide, short box flows into columns, in order, inside the box, drawn larger than one column', () => {
  const desc = sections(8);
  const natural = cells(desc);
  const [nw, nh] = natural.size;
  const box = [nw * 4, Math.round(nh / 2)]; // four times the width one column needs, half its height
  const { rects } = cells(desc, box);
  const xs = columnsOf(rects);
  assert.ok(xs.length > 1, `the sections stand in ${xs.length} column(s) at x ${xs.join(', ')} in a ${box.join('x')} box (natural ${nw}x${nh})`);
  // larger than one column scaled to the height would draw a cell
  const oneColumn = natural.rects[0][2] * (box[1] / nh);
  assert.ok(rects[0][2] > oneColumn + 1, `a cell is ${rects[0][2]} px wide, one column would give ${oneColumn.toFixed(1)}`);
  // in order: top to bottom, then left to right
  for (let i = 1; i < rects.length; i++) {
    const [a, b] = [rects[i - 1], rects[i]];
    assert.ok(b[0] > a[0] || (b[0] === a[0] && b[1] > a[1]), `knob ${i} at ${b} does not follow knob ${i - 1} at ${a}`);
  }
  // nothing clipped, nothing over another
  for (const [i, r] of rects.entries()) {
    assert.ok(r[0] >= 0 && r[1] >= 0 && r[0] + r[2] <= box[0] + 0.5 && r[1] + r[3] <= box[1] + 0.5, `knob ${i} at ${r} leaves the ${box.join('x')} box`);
    for (let j = 0; j < i; j++) assert.ok(!overlap(r, rects[j]), `knob ${i} at ${r} lies over knob ${j} at ${rects[j]}`);
  }
});

test('the split makes the tallest column shortest: eight equal sections in two columns are four and four', () => {
  const desc = sections(8);
  const [nw, nh] = cells(desc).size;
  const { rects } = cells(desc, [Math.round(nw * 2.2), Math.round(nh * 0.55)]);
  const xs = columnsOf(rects);
  assert.equal(xs.length, 2, `two columns at x ${xs.join(', ')}`);
  assert.deepEqual(xs.map((x) => rects.filter((r) => r[0] === x).length), [4, 4]);
});

test('the natural size draws the natural layout, one column', () => {
  const desc = sections(8);
  const natural = cells(desc);
  const { rects } = cells(desc, natural.size);
  assert.deepEqual(rects, natural.rects, 'every cell where the natural layout has it');
  assert.equal(columnsOf(rects).length, 1);
});

test('a larger box grows every cell by one factor, up to fill.maxScale, the fewest columns at a tie', () => {
  const desc = sections(8);
  const natural = cells(desc);
  const [nw, nh] = natural.size;
  const max = JSON.parse(readFileSync(join(DATA, 'look', 'geometry.json'), 'utf8')).fill.maxScale;
  assert.ok(max > 1, `fill.maxScale ${max} grows a panel`);
  const big = cells(desc, [nw * 8, nh * 8]).rects;
  assert.equal(columnsOf(big).length, 1, 'room both ways: one column, grown');
  for (const [i, r] of big.entries()) {
    const n = natural.rects[i];
    assert.ok(r.every((x, k) => Math.abs(x - n[k] * max) < 1e-6), `knob ${i} at ${r}, the natural ${n} times ${max}`);
  }
  const some = cells(desc, [nw * 8, Math.round(nh * 1.25)]).rects;
  assert.ok(some[0][2] / natural.rects[0][2] >= 1.25 - 0.01,
    `a box 1.25 times as tall grows a cell to ${some[0][2]} px (natural ${natural.rects[0][2]})`);
});

test('the factor is the data\'s: a geometry whose fill.maxScale is 1.5 grows a cell 1.5 times', () => {
  const data = pinnedData();
  const file = join(data, 'look', 'geometry.json');
  const geometry = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...geometry, fill: { maxScale: 1.5 } }));
  const desc = sections(2);
  const natural = cells(desc, undefined, data);
  const [nw, nh] = natural.size;
  const { rects } = cells(desc, [nw * 8, nh * 8], data);
  assert.equal(rects[0][2], natural.rects[0][2] * 1.5);
  const { fill, ...without } = geometry;
  writeFileSync(file, JSON.stringify(without));
  assert.deepEqual(cells(desc, [nw * 8, nh * 8], data).rects, natural.rects, 'a data set without fill grows nothing');
});

test('a narrow, tall box keeps one column', () => {
  const desc = sections(8);
  const [nw, nh] = cells(desc).size;
  const { rects } = cells(desc, [nw, Math.round(nh * 0.9)]);
  assert.equal(columnsOf(rects).length, 1);
});

/** omx-multiband's Split as Zynthian draws it: a choice and a bar group of four crossovers, then a meters band of five. */
function split() {
  const desc = sections(1);
  const ctl = (symbol, widget, i) => ({ ...desc.controls[0], symbol, param: i, widget, standard: { widget }, label: symbol });
  desc.controls = [ctl('bands', 'selector', 0), ...[1, 2, 3, 4].map((i) => ctl(`x${i}`, 'knob', i))];
  desc.sections[0] = { ...desc.sections[0], key: 'split', label: 'Split', bars: [{ controls: ['x1', 'x2', 'x3', 'x4'], labels: ['1', '2', '3', '4'] }] };
  desc.meters = [1, 2, 3, 4, 5].map((b) => ({ symbol: `band${b}Gr`, section: null, kind: 'gain-reduction', measurement: 'gain-reduction', unit: 'dB', unitText: 'dB', min: -60, max: 0, channels: 1, held: false, clip: false, label: `band${b}Gr`, labelKey: null }));
  desc.words = { meters: { labelKey: 'panel.label.meters', label: 'Meters' }, unheld: { labelKey: 'panel.label.unheld', label: 'unheld' } };
  return desc;
}

test('a bar group stays one row in every box: omx-multiband\'s Split is never a staircase', () => {
  const desc = split();
  const [nw, nh] = cells(desc).size;
  // Zynthian's V4 (the panel between the four controllers) and V5 (the panel left of them) boxes, and a few more shapes
  for (const box of [[440, 440], [600, 440], [Math.round(nw * 0.6), nh * 3], [nw * 3, Math.round(nh * 0.5)], [480, 320]]) {
    const { rects } = cells(desc, box);
    const bars = rects.slice(1);
    assert.equal(new Set(bars.map((r) => r[1])).size, 1, `in a ${box.join('x')} box the bars stand at y ${bars.map((r) => r[1]).join(', ')}`);
    for (let i = 1; i < bars.length; i++) assert.ok(bars[i][0] > bars[i - 1][0], `in a ${box.join('x')} box bar ${i + 1} is not right of bar ${i}`);
  }
});

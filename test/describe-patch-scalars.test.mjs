// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/*
 * describe-patch-scalars.test.mjs — a patch:writable lv2:Parameter of range atom:Int, Long, Float, Double or Bool is an
 * ordinary control (samplv1's P102_OFFSET_START, P107_LOOP_ZERO, P202_TUNING_REF_PITCH ... were each refused as
 * `param-unserved`). Served as a number with `patch: true`; the ends and default ride where the scan states them.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, DESCRIBE_CODES } from '../dist/tools/describe.mjs';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'descriptors');
const base = JSON.parse(readFileSync(join(FIXTURES, 'scanned-lv2-lsp-impulse-reverb-stereo.json'), 'utf8'));
const URI = 'http://samplv1.sourceforge.net/lv2';
const sampler = (writable) => ({ ...base, extensions: { ...base.extensions, lv2: { ...base.extensions.lv2, 'patch:writable': writable } } });
const W = [
  { uri: `${URI}#P105_LOOP_END`, label: 'Loop end', range: 'Int', minimum: 0, maximum: 1000000, default: 0 },
  { uri: `${URI}#P107_LOOP_ZERO`, label: 'Loop zero', range: 'Bool', default: true },
  { uri: `${URI}#P202_TUNING_REF_PITCH`, label: 'Ref pitch', range: 'Float', minimum: 220, maximum: 880, default: 440 },
  { uri: `${URI}#P203_TUNING_REF_NOTE`, label: 'Ref note', range: 'atom:Long', default: 69 },
  { uri: `${URI}#X`, label: 'Gain', range: 'Double' },
  { uri: `${URI}#V`, label: 'Vec', range: 'Vector' },
  { uri: `${URI}#F`, label: 'File', range: 'Path' },
];
const byName = (d) => Object.fromEntries(d.params.filter((p) => p.patch || p.kind === 'path').map((p) => [p.symbol, p]));

test('scalar patch parameters are served as numbers with the declared ends and default', () => {
  const { description: d, refusals } = describe(sampler(W));
  const p = byName(d);
  assert.deepEqual(p.P105_LOOP_END, { kind: 'number', symbol: 'P105_LOOP_END', name: 'Loop end', unit: 'none', scale: 'stepped', step: 1, min: 0, max: 1000000, default: 0, patch: true });
  assert.deepEqual(p.P107_LOOP_ZERO, { kind: 'number', symbol: 'P107_LOOP_ZERO', name: 'Loop zero', unit: 'none', scale: 'stepped', step: 1, min: 0, max: 1, default: 1, patch: true });
  assert.deepEqual(p.P202_TUNING_REF_PITCH, { kind: 'number', symbol: 'P202_TUNING_REF_PITCH', name: 'Ref pitch', unit: 'none', scale: 'linear', step: 0, min: 220, max: 880, default: 440, patch: true });
  assert.deepEqual(p.P203_TUNING_REF_NOTE, { kind: 'number', symbol: 'P203_TUNING_REF_NOTE', name: 'Ref note', unit: 'none', scale: 'stepped', step: 1, default: 69, patch: true });
  assert.equal(p.X.min, undefined);
  assert.equal(p.F.kind, 'path');
  for (const s of ['P105_LOOP_END', 'P107_LOOP_ZERO', 'P202_TUNING_REF_PITCH', 'P203_TUNING_REF_NOTE', 'X']) {
    assert.ok(d.controls.some((c) => c.symbol === s), `${s} has a control`);
    assert.ok(!d.pages.some((pg) => pg.ids.includes(s)), `${s} is on no page`);
  }
  // only the Vector is still refused, by its own code
  assert.deepEqual(refusals.filter((r) => r.code === DESCRIBE_CODES.paramUnserved).map((r) => r.args?.symbol ?? r.symbol), ['V']);
});

test('the scalars change neither the fingerprint nor the rest of the description', () => {
  const a = describe(sampler(W.filter((w) => w.range === 'Path'))).description;
  const b = describe(sampler(W)).description;
  assert.equal(a.fingerprint, b.fingerprint);
  assert.deepEqual(a.pages, b.pages);
});

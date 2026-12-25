// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
// The widget a control takes when its panel names none is ONE rule, panel-description.mjs's widgetOf (the one-panel spec
// names "omx-panel's widget rule" in the singular): the description a console or a Zynthian surface reads and the MOD GUI
// face give the same control the same widget. The integer-to-selector thresholds are the panel domain's declarations
// (PANEL_SELECTOR_MAX_STEPS, PANEL_SELECTOR_MAX_COUNT_VALUES), read by that rule, never a literal and never a second rule.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { panelLayout, SELECTOR_MAX_COUNT_VALUES, SELECTOR_MAX_STEPS } from '../tools/panel-description.mjs';
import { resolvePanel } from '../tools/modgui-gen.mjs';
import { openDomainAt } from '@openmixer/omx-contract/domain-reader';
import { panelDomainDirs } from '../tools/vocabulary.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(ROOT, 'test/fixtures/omx-delay');
const read = (f) => JSON.parse(readFileSync(join(FIX, f), 'utf8'));

/** The delay fixture with one section of unlabelled travels, each of a shape the rule has a branch for. */
const SHAPES = {
  stepsEight: { min: 0, max: 8, step: 1, unit: 'none', default: 0 }, // the audit's case: an unlabelled integer 0..8
  bandCount: { min: 1, max: 32, step: 1, unit: 'none', default: 4 }, // a count at the count limit
  wideCount: { min: -100, max: 100, step: 1, unit: 'none', default: 0 }, // a count past it
  fewDb: { min: -12, max: 0, step: 1, unit: 'dB', default: -6 }, // a measured integer of few steps
  wideMs: { min: 0, max: 2000, step: 1, unit: 'ms', default: 100 }, // a measured integer of many steps
  smooth: { min: 0, max: 1, step: 0, unit: 'none', default: 0.5 }, // a continuous travel
};
const NAMES = { stepsEight: 'Stages', bandCount: 'Bands', wideCount: 'Offset', fewDb: 'Range', wideMs: 'Hold', smooth: 'Blend' };
function fixture() {
  const d = read('omx-delay.descriptor.json');
  const base = d.controls.find((c) => c.kind === 'travel');
  let id = 100;
  for (const [symbol, travel] of Object.entries(SHAPES)) d.controls.push({ ...base, id: id++, symbol, name: NAMES[symbol], meaning: undefined, travel: { scale: 'stepped', ...travel } });
  const panel = read('omx-delay.panel.json');
  panel.sections.push({ key: 'more', label: 'More', controls: Object.keys(SHAPES) });
  return { d, panel };
}

const describedWidgets = (d, panel) => new Map(panelLayout(d, { panel }).controls.map((c) => [c.symbol, c.standard.widget]));
const modguiWidgets = (d, panel) => new Map(resolvePanel(d, { panel, stem: 'omx-delay' }).sections.flatMap((s) => s.controls).map((c) => [c.symbol, c.widget]));

test('one widget rule: every unlabelled control gets the same widget on the description path and in the MOD GUI', () => {
  const { d, panel } = fixture();
  const described = describedWidgets(d, panel), drawn = modguiWidgets(d, panel);
  for (const symbol of Object.keys(SHAPES)) assert.equal(drawn.get(symbol), described.get(symbol), `${symbol}: the MOD GUI draws a ${drawn.get(symbol)}, the description says ${described.get(symbol)}`);
  // the values, so the agreement is not two wrong answers: the count and the few steps are selectors, the wide travels knobs
  assert.deepEqual(Object.fromEntries(Object.keys(SHAPES).map((s) => [s, described.get(s)])),
    { stepsEight: 'selector', bandCount: 'selector', wideCount: 'knob', fewDb: 'selector', wideMs: 'knob', smooth: 'knob' });
});

test('the thresholds are the panel domain\'s scalar declarations, read by the rule', () => {
  const domain = openDomainAt(panelDomainDirs(), 'panel');
  assert.equal(SELECTOR_MAX_STEPS, domain.scalar('PANEL_SELECTOR_MAX_STEPS').value);
  assert.equal(SELECTOR_MAX_COUNT_VALUES, domain.scalar('PANEL_SELECTOR_MAX_COUNT_VALUES').value);
});

test('no second widget rule: modgui-gen.mjs defines no widgetOf and types no threshold, it imports the one rule', () => {
  const src = readFileSync(join(ROOT, 'tools/modgui-gen.mjs'), 'utf8');
  assert.doesNotMatch(src, /\bfunction\s+widgetOf\b|\bwidgetOf\s*=\s*(\(|function)/, 'modgui-gen.mjs defines a widgetOf of its own');
  assert.doesNotMatch(src, /\bMAX_SELECTOR_STEPS\b|\bMAX_COUNT_VALUES\b/, 'modgui-gen.mjs keeps a threshold of its own');
  assert.match(src, /import\s*\{[^}]*\bwidgetOf\b[^}]*\}\s*from\s*'\.\/panel-description\.mjs'/, 'modgui-gen.mjs does not import panel-description.mjs\'s widgetOf');
  const pd = readFileSync(join(ROOT, 'tools/panel-description.mjs'), 'utf8');
  assert.match(pd, /panelScalar\('PANEL_SELECTOR_MAX_STEPS'\)/);
  assert.match(pd, /panelScalar\('PANEL_SELECTOR_MAX_COUNT_VALUES'\)/);
});

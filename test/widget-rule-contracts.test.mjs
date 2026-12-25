// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
// The contracts of the one widget rule's functions (BUILDING.md, make contract-ratchet): widgetOf, widgetFor, resolvePanel
// and panelScalar refuse what their PRE excludes, by a TypeError naming it, and answer what their POST states.
import assert from 'node:assert/strict';
import test from 'node:test';
import { STANDARD_WIDGETS, widgetOf } from '../tools/panel-description.mjs';
import { resolvePanel, widgetFor } from '../tools/modgui-gen.mjs';
import { panelScalar } from '../tools/vocabulary.mjs';

const travel = { kind: 'travel', symbol: 'gain', travel: { min: -12, max: 12, step: 0, unit: 'dB' } };

test('widgetOf PRE checked: a control that is no object, or a declared widget that is no word, is a TypeError', () => {
  assert.throws(() => widgetOf(undefined), TypeError);
  assert.throws(() => widgetOf(null), TypeError);
  assert.throws(() => widgetOf(travel, 3), TypeError);
});

test('widgetOf POST: the widget is a standard widget', () => {
  for (const c of [travel, { kind: 'toggle' }, { kind: 'trigger' }, { kind: 'choice', ids: ['a', 'b'] }, { ...travel, readonly: true }]) {
    assert.ok(STANDARD_WIDGETS.includes(widgetOf(c).widget), JSON.stringify(c));
  }
});

test('widgetFor PRE checked: no panel, no symbol or no control is a TypeError', () => {
  assert.throws(() => widgetFor(null, 'gain', travel.travel, travel), TypeError);
  assert.throws(() => widgetFor({}, '', travel.travel, travel), TypeError);
  assert.throws(() => widgetFor({}, 'gain', travel.travel, undefined), /no descriptor control/);
});

test('widgetFor POST: an unnamed control takes the one rule, widgetOf, and a named one its name', () => {
  assert.equal(widgetFor({}, 'gain', travel.travel, travel), widgetOf(travel).widget);
  assert.equal(widgetFor({ widgets: { gain: 'fader' } }, 'gain', travel.travel, travel), 'fader');
});

test('resolvePanel PRE checked: no descriptor, or no stem to name the files, is a TypeError', () => {
  assert.throws(() => resolvePanel(null, { stem: 'x' }), TypeError);
  assert.throws(() => resolvePanel({}, {}), /the stem is a non-empty string/);
});

test('panelScalar PRE checked and POST: a name, and a finite number back', () => {
  assert.throws(() => panelScalar(''), TypeError);
  assert.throws(() => panelScalar(undefined), TypeError);
  const v = panelScalar('PANEL_SELECTOR_MAX_STEPS');
  assert.ok(Number.isFinite(v) && v > 0, `PANEL_SELECTOR_MAX_STEPS is ${v}`);
});

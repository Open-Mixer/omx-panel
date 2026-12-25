#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/**
 * gesture-words.mjs — the gesture engine's two rendered headers, so no word of a domain is typed in the C:
 *
 *   renderer/src/gesture_words.h  the gesture word names of schema/gestures.json in their declared order, the table
 *                                 omx_panel_word_name (the C library) and the omx-panel-render command answer from (#23).
 *                                 The enum omx_panel_word_t of renderer/include/omx-panel/render.h names the same words,
 *                                 OMX_PANEL_WORD_<WORD>, in the same order after OMX_PANEL_WORD_NONE: --check holds both to
 *                                 the words the gestures domain declares (GESTURES_WORDS of contract.d/gestures/gestures.json,
 *                                 which schema/gestures.json is rendered from).
 *   renderer/src/gesture_rows.h   the standard widgets of the panel domain (PANEL_STANDARD_WIDGETS of contract.d/panel/panel.json)
 *                                 in their code order: the rows of the gesture table a widget's control takes, indexed by the
 *                                 widget's code of omx-panel/codes.h (gesture.c ROW_NAMES; the bar and handle rows follow them).
 *
 *   node tools/gesture-words.mjs           write both headers
 *   node tools/gesture-words.mjs --check   exit 1 when a header or the enum is not what the domains give
 *   node tools/gesture-words.mjs [--check] --contract-dir <dir>   read <dir>/gestures/gestures.json and <dir>/panel/panel.json instead of the tree's
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDomainAt } from '@openmixer/omx-contract/domain-reader';
import { isMain } from '@openmixer/omx-contract/entry';
import { CONTRACT_DIR, GesturesDomainError, declarationIn } from './gestures-render.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const WORDS_HEADER = join(ROOT, 'renderer', 'src', 'gesture_words.h');
export const ROWS_HEADER = join(ROOT, 'renderer', 'src', 'gesture_rows.h');
const API_HEADER = join(ROOT, 'renderer', 'include', 'omx-panel', 'render.h');

/** The declared words, in their order: GESTURES_WORDS of the gestures domain in `dir`. */
export const declaredWords = (dir = CONTRACT_DIR) => Object.keys(declarationIn(dir).words);

/**
 * The standard widgets, in their code order: PANEL_STANDARD_WIDGETS of the panel domain in `dir`, opened with
 * omx-contract's domain loader (an absent domain or item is its refusal, naming it).
 * PRE: `dir` is a contract directory holding panel/panel.json.
 * POST: returns at least one widget word, each a non-empty string; the domain is not written.
 */
export function declaredWidgets(dir = CONTRACT_DIR) {
  if (typeof dir !== 'string' || dir === '') throw new TypeError('gesture-words: declaredWidgets takes a contract directory');
  const widgets = openDomainAt([dir], 'panel').words('PANEL_STANDARD_WIDGETS').map((w) => w.word);
  if (widgets.length === 0 || !widgets.every((w) => typeof w === 'string' && w !== '')) throw new Error(`gesture-words: ${dir}/panel/panel.json declares no PANEL_STANDARD_WIDGETS words`);
  return widgets;
}

/** gesture_words.h's text. */
export function emitWordsHeader(words) {
  return `/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
 *
 * GENERATED — DO NOT EDIT BY HAND: the gesture word names of schema/gestures.json in their declared order, indexed by
 * omx_panel_word_t (OMX_PANEL_WORD_NONE, 0, names nothing). Regenerate: \`node tools/gesture-words.mjs\`, then commit.
 */
#ifndef OMX_PANEL_GESTURE_WORDS_H
#define OMX_PANEL_GESTURE_WORDS_H

#define OMX_PANEL_WORD_NAMES "", ${words.map((w) => JSON.stringify(w)).join(', ')}
#define OMX_PANEL_WORD_LAST ${words.length}

#endif
`;
}

/**
 * gesture_rows.h's text: the standard widgets' words in their code order, the names of the gesture table's widget rows.
 * PRE: `widgets` is a non-empty list of words (the output of {@link declaredWidgets}). Checked: a TypeError otherwise.
 * POST: the header text, saying it is generated, with OMX_PANEL_ROW_WIDGET_NAMES one quoted word per widget in the order
 * given and OMX_PANEL_ROW_WIDGET_COUNT their number. Checked.
 */
export function emitRowsHeader(widgets) {
  if (!Array.isArray(widgets) || widgets.length === 0 || !widgets.every((w) => typeof w === 'string' && w !== '')) throw new TypeError('gesture-words: emitRowsHeader takes the widget words');
  const names = widgets.map((w) => JSON.stringify(w)).join(', ');
  const text = `/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
 *
 * GENERATED — DO NOT EDIT BY HAND: the standard widgets of the panel domain (PANEL_STANDARD_WIDGETS, contract.d/panel) in
 * their code order, the rows of the gesture table a widget's control takes (gesture.c ROW_NAMES), each at its widget's code
 * of omx-panel/codes.h. Regenerate: \`node tools/gesture-words.mjs\`, then commit.
 */
#ifndef OMX_PANEL_GESTURE_ROWS_H
#define OMX_PANEL_GESTURE_ROWS_H

#define OMX_PANEL_ROW_WIDGET_NAMES ${names}
#define OMX_PANEL_ROW_WIDGET_COUNT ${widgets.length}

#endif
`;
  if (!/GENERATED/.test(text) || !text.includes(`#define OMX_PANEL_ROW_WIDGET_NAMES ${names}\n#define OMX_PANEL_ROW_WIDGET_COUNT ${widgets.length}\n`)) throw new Error('gesture-words emitRowsHeader: the header does not carry the rows and their count');
  return text;
}

/** The OMX_PANEL_WORD_* names of omx_panel_word_t, in order, NONE first. */
export function enumWords(text = readFileSync(API_HEADER, 'utf8')) {
  const body = text.match(/typedef enum\s*\w*\s*\{([^}]*)\}\s*omx_panel_word_t;/);
  return body ? [...body[1].matchAll(/\bOMX_PANEL_WORD_([A-Z0-9_]+)/g)].map((m) => m[1]) : [];
}

/**
 * Every problem of the headers and the enum against the domains: the words header and the enum against the gestures
 * domain's words, the rows header (when `rows` is given) against the panel domain's widgets.
 * PRE: `words` is the gestures domain's non-empty word list and `enumNames` the enum's names (lists of strings),
 * `header` the words header's text ('' when absent); `rows`, when given, holds the panel domain's non-empty `widgets`
 * and the rows header's text `header`. Checked: a TypeError otherwise.
 * POST: one line per problem, none when every file is what the domains give.
 */
export function problems(words, header, enumNames, rows) {
  const list = (l) => Array.isArray(l) && l.length > 0 && l.every((w) => typeof w === 'string');
  if (!list(words) || typeof header !== 'string' || !Array.isArray(enumNames) || !enumNames.every((n) => typeof n === 'string')) throw new TypeError('gesture-words problems: the words, the header text and the enum names');
  if (rows !== undefined && (rows === null || typeof rows !== 'object' || !list(rows.widgets) || typeof rows.header !== 'string')) throw new TypeError('gesture-words problems: rows holds the widgets and the rows header text');
  const out = [];
  if (header !== emitWordsHeader(words)) out.push('renderer/src/gesture_words.h is not what the gestures domain gives: run node tools/gesture-words.mjs');
  const want = ['NONE', ...words.map((w) => w.toUpperCase())];
  if (enumNames.join(' ') !== want.join(' '))
    out.push(`omx_panel_word_t names ${enumNames.join(' ')}; the gestures domain gives ${want.join(' ')}, in that order (GESTURES_WORDS: ${words.join(' ')})`);
  if (rows !== undefined && rows.header !== emitRowsHeader(rows.widgets))
    out.push(`renderer/src/gesture_rows.h is not what the panel domain gives (PANEL_STANDARD_WIDGETS: ${rows.widgets.join(' ')}): run node tools/gesture-words.mjs`);
  return out;
}

if (isMain(import.meta.url)) {
  const at = process.argv.indexOf('--contract-dir');
  const dir = at >= 0 ? process.argv[at + 1] : CONTRACT_DIR;
  let words;
  try { words = declaredWords(dir); } catch (e) {
    if (!(e instanceof GesturesDomainError)) throw e;
    console.error(`gesture-words: ${e.message}`);
    process.exit(1);
  }
  const widgets = declaredWidgets(dir);
  if (process.argv.includes('--check')) {
    let header = '', rowsHeader = '';
    try { header = readFileSync(WORDS_HEADER, 'utf8'); } catch { /* absent: a problem below */ }
    try { rowsHeader = readFileSync(ROWS_HEADER, 'utf8'); } catch { /* absent: a problem below */ }
    const bad = problems(words, header, enumWords(), { widgets, header: rowsHeader });
    // the check sees what it guards: a reordered word list, a missing enum entry and a widget the rows lack are each refused
    const swapped = [words[1], words[0], ...words.slice(2)];
    const enumNames = ['NONE', ...words.map((w) => w.toUpperCase())];
    const rows = { widgets, header: emitRowsHeader(widgets) };
    const sabotage = [problems(swapped, emitWordsHeader(words), enumNames, rows),
                      problems(words, emitWordsHeader(words), ['NONE', ...words.slice(1).map((w) => w.toUpperCase())], rows),
                      problems(words, emitWordsHeader(words), enumNames, { widgets: widgets.slice(1), header: rows.header })];
    if (sabotage.some((p) => p.length === 0)) { console.error('gesture-words --check: a planted fault was not refused'); process.exit(1); }
    for (const p of bad) console.error(`gesture-words: ${p}`);
    if (bad.length) process.exit(1);
    console.log(`gesture-words: ${words.length} words and ${widgets.length} widget rows, the headers and omx_panel_word_t as the domains give them (3 planted faults refused)`);
  } else {
    writeFileSync(WORDS_HEADER, emitWordsHeader(words));
    writeFileSync(ROWS_HEADER, emitRowsHeader(widgets));
    console.log(`gesture-words: wrote renderer/src/gesture_words.h (${words.length} words) and renderer/src/gesture_rows.h (${widgets.length} widget rows)`);
  }
}

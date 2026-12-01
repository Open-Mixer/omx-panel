// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/*
 * look-check.mjs — the look gate (docs/looks-widget-library-and-skin.md section 6, omx-panel#288): a house skin is
 * drawn whole by a widget library or refused by name, never patched style by style.
 *
 * It reads the `look` domain (contract.d/look/look.json): LOOK_KINDS, one LOOK_STYLES_<KIND> item per kind, LOOK_CODES.
 * A library claims styles by its manifest, `library.json` (section 5): `{ library, contract, styles: { kind: [style] } }`.
 * A house skin is a skin package whose skin.json says `scope: "house"` (section 4.1); its `styles` maps EVERY kind to
 * one style. Plugin skins (no scope) carry no styles (decision 5) and are not this gate's.
 *
 *   omx-panel look check [--library <library.json>] [--skins <dir>] [--contract-dir <d>]   (one of the two at least)
 *
 * Exit 0: the library claims only listed styles and every house skin under <dir> is drawn whole by it. Exit 1: each
 * refusal printed as `<code>: <sentence>` on stderr. Exit 2: a usage error.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from '@openmixer/omx-contract/entry';
import { panelDomainDirs } from './vocabulary.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// the look domain where the tools open a domain (tools/vocabulary.mjs panelDomainDirs): $OMX_CONTRACT_PATH, this tree's
// contract.d, then the installed contract directory: an installed omx-panel has no contract.d of its own (make install
// removes it), its look domain is omx-panel-contract's
export const CONTRACT_DIR = panelDomainDirs().find((d) => existsSync(join(d, 'look', 'look.json'))) ?? join(ROOT, 'contract.d');
const itemOf = (kind) => `LOOK_STYLES_${kind.toUpperCase().replace(/-/g, '_')}`;

/** The look domain at `dir`: its document, its kinds, its styles per kind (a Map of Sets) and its codes. */
export function lookDomain(dir = CONTRACT_DIR) {
  const doc = JSON.parse(readFileSync(join(dir, 'look', 'look.json'), 'utf8'));
  const s = doc.components.schemas;
  const kinds = s.LOOK_KINDS.oneOf.map((w) => w.const);
  const styles = new Map(kinds.map((k) => {
    if (!s[itemOf(k)]) throw new Error(`look-check: the look domain at ${dir} has no ${itemOf(k)} for the kind ${k}`);
    return [k, new Set(s[itemOf(k)].oneOf.map((w) => w.const))];
  }));
  const [major, minor] = doc.info.version.split('.').map(Number);
  return { doc, kinds, styles, codes: s.LOOK_CODES.oneOf, major, minor, contract: `${major}.${minor}` };
}

export const LOOK_KINDS = lookDomain().kinds;
/** The code words of the look gate's refusals (LOOK_CODES), each in the panel sheet's code space panel.look.* as the gestures' are panel.gesture.*. */
export const LOOK_CODE_WORDS = lookDomain().codes.map((w) => w.const);

const refusal = (code, args) => ({ code, args });
/** A `contract` the reader takes: the domain's own 0.MAJOR and a MINOR at or below its own (section 4.3). */
const inLine = (contract, d) => {
  const m = /^(\d+)\.(\d+)$/.exec(String(contract ?? ''));
  return !!m && Number(m[1]) === d.major && Number(m[2]) <= d.minor;
};

/** The refusals of a library manifest: a contract out of line, a style (or a kind) the domain does not list. */
export function checkLibrary(library, d = lookDomain()) {
  const out = [];
  if (!inLine(library.contract, d)) out.push(refusal('panel.look.library.contract-mismatch', { library: library.library, contract: String(library.contract), supported: d.contract }));
  for (const [kind, list] of Object.entries(library.styles ?? {})) {
    for (const style of list) {
      if (!d.styles.get(kind)?.has(style)) out.push(refusal('panel.look.library.style-unknown', { library: library.library, kind, style }));
    }
  }
  return out;
}

/** The refusals of a house skin drawn by `library`: every kind named, each by a listed style the library claims. With no
 * library (null), the skin is held to the domain alone: every kind named by a listed style. */
export function checkSkin(skin, library, d = lookDomain()) {
  const out = [];
  const id = skin.id;
  if (!inLine(skin.contract, d)) out.push(refusal('panel.look.skin.contract-mismatch', { skin: id, contract: String(skin.contract), supported: d.contract }));
  const styles = skin.styles ?? {};
  for (const kind of d.kinds) {
    const style = styles[kind];
    if (style === undefined) out.push(refusal('panel.look.skin.kind-missing', { skin: id, kind }));
    else if (!d.styles.get(kind).has(style)) out.push(refusal('panel.look.skin.style-unknown', { skin: id, kind, style }));
    else if (library && !(library.styles?.[kind] ?? []).includes(style)) out.push(refusal('panel.look.skin.style-unclaimed', { skin: id, library: library.library, kind, style }));
  }
  for (const [kind, style] of Object.entries(styles)) {
    if (!d.styles.has(kind)) out.push(refusal('panel.look.skin.style-unknown', { skin: id, kind, style }));
  }
  return out;
}

/** The house skins under `dir`: every `<id>/skin.json` whose scope is `house`, its id the directory's name. */
export function houseSkins(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(dir, e.name, 'skin.json')))
    .map((e) => ({ dir: e.name, skin: JSON.parse(readFileSync(join(dir, e.name, 'skin.json'), 'utf8')) }))
    .filter(({ skin }) => skin.scope === 'house')
    .map(({ dir: name, skin }) => ({ ...skin, id: name }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

/** The kind -> style map of the house skin in <dir> (its skin.json), in LOOK_KINDS order, held to the domain; null when
 * the directory has no skin.json. Throws { refusals: [`<code>: <sentence>`] } when the gate refuses it. */
export function houseStyles(dir, d = lookDomain()) {
  const file = join(dir, 'skin.json');
  if (!existsSync(file)) return null;
  const skin = { ...JSON.parse(readFileSync(file, 'utf8')), id: dir.replace(/\/+$/, '').split('/').pop() };
  const found = checkSkin(skin, null, d);
  if (found.length) throw Object.assign(new Error(`look: the skin ${skin.id} is refused`), { refusals: found.map((r) => said(r, d)) });
  return Object.fromEntries(d.kinds.map((k) => [k, skin.styles[k]]));
}

/** `<code>: <sentence>`, the sentence the domain gives the code, its placeholders filled. */
export function said(r, d = lookDomain()) {
  const w = d.codes.find((c) => c.const === r.code);
  const text = (w?.['x-text'] ?? '').replace(/\{([^{}]*)\}/g, (m, k) => (r.args[k] === undefined ? m : String(r.args[k])));
  return `${r.code}: ${text}`;
}

if (isMain(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv[0] === 'check') argv.shift();
  const opt = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const libPath = opt('--library');
  if ((!libPath && !opt('--skins')) || argv.some((a, i) => a.startsWith('--') && !['--library', '--skins', '--contract-dir'].includes(a) && argv[i - 1] !== '--')) {
    process.stderr.write('usage: omx-panel look check [--library <library.json>] [--skins <dir>] [--contract-dir <d>]\n');
    process.exit(2);
  }
  const d = lookDomain(opt('--contract-dir') ?? CONTRACT_DIR);
  const library = libPath ? JSON.parse(readFileSync(libPath, 'utf8')) : null;
  const skins = opt('--skins') ? houseSkins(opt('--skins')) : [];
  const refusals = [...(library ? checkLibrary(library, d) : []), ...skins.flatMap((s) => checkSkin(s, library, d))];
  for (const r of refusals) process.stderr.write(`${said(r, d)}\n`);
  if (refusals.length) process.exit(1);
  process.stdout.write(library
    ? `look check: the ${library.library} library claims only listed styles and draws ${skins.length} house skin(s) whole\n`
    : `look check: ${skins.length} house skin(s) name every kind by a listed style\n`);
}

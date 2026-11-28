// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/*
 * skin.mjs — a house skin's per-library file rendered into the form its library installs (docs/looks-widget-library-
 * and-skin.md section 11). One library today, `tk`: skins/<skin id>/tk.json values the tokens schema/tk-skin.json
 * declares, and the rendering is the Zynthian look preset zynthian-sys commits as config/ui-looks/<skin id>.sh and
 * sbin/omx-ui-look.sh applies.
 *
 *   omx-panel skin --library tk <skin id | skin directory>   the preset on stdout; exit 0
 *   omx-panel skin --library tk --list                       the ids of the skins that carry a tk file, one per line
 *
 * A skin is refused by name, nothing printed, exit 1: a token missing, a token the declaration does not know, a value
 * off its type, values or range, a tk-drawing token in a skin that draws stock, a skin id that is not its directory's
 * name, another library, no title, a contract of another 0.MAJOR or a later MINOR. Usage, an unknown skin id or an
 * unreadable file: exit 2. The preset is the same bytes every time. No token is listed here: every rule reads the
 * declaration.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from '@openmixer/omx-contract/entry';

const HERE = dirname(fileURLToPath(import.meta.url));
export const SKINS_DIR = join(HERE, '..', 'skins');
export const TK_DECLARATION = join(HERE, '..', 'schema', 'tk-skin.json');
export const LIBRARIES = Object.freeze(['tk']);
const USAGE = 'usage: omx-panel skin --library tk (<skin id | skin directory> | --list)\n';

/** The tk declaration, parsed. */
export const loadTkDeclaration = (file = TK_DECLARATION) => JSON.parse(readFileSync(file, 'utf8'));

/** The ids of the skins under <dir> that carry a <library> file, sorted. */
export function skinIds(library = 'tk', dir = SKINS_DIR) {
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(dir, e.name, `${library}.json`)))
    .map((e) => e.name)
    .sort();
}

const COLOUR = /^(#[0-9a-fA-F]{6}|[a-z]+)$/;
const VERSION = /^0\.(\d+)\.(\d+)$/;

/** Every reason <doc> (the tk file of the skin in directory <dirName>) is refused, each naming what it refuses; none: []. */
export function tkRefusals(doc, dirName, decl = loadTkDeclaration()) {
  const out = [];
  const skin = typeof doc?.skin === 'string' ? doc.skin : '(no skin id)';
  if (doc?.skin !== dirName) out.push(`skin '${skin}' is not its directory's name '${dirName}'`);
  if (doc?.library !== decl.library) out.push(`skin ${skin}: library '${doc?.library}' is not '${decl.library}'`);
  if (typeof doc?.title !== 'string' || !doc.title.trim() || doc.title.includes('\n')) out.push(`skin ${skin}: no title (one line)`);
  const want = VERSION.exec(decl.version);
  const got = VERSION.exec(String(doc?.contract ?? ''));
  if (!got || got[1] !== want[1] || Number(got[2]) > Number(want[2])) {
    out.push(`skin ${skin}: contract '${doc?.contract}' is not one this omx-panel reads (0.${want[1]}.0 to ${decl.version})`);
  }
  const values = doc?.values && typeof doc.values === 'object' ? doc.values : {};
  const known = new Map(decl.tokens.map((t) => [t.name, t]));
  const drawn = values[decl.drawing.token] === decl.drawing.value;
  for (const name of Object.keys(values)) {
    if (!known.has(name)) out.push(`skin ${skin}: ${name} is no token of the ${decl.library} library`);
  }
  for (const t of decl.tokens) {
    const has = Object.hasOwn(values, t.name);
    if (t.readBy === 'tk-drawing' && !drawn) {
      if (has) out.push(`skin ${skin}: ${t.name} is read by the Tk drawing only, and this skin draws ${values[decl.drawing.token]}`);
      continue;
    }
    if (!has) { out.push(`skin ${skin}: ${t.name} is missing`); continue; }
    const v = values[t.name];
    const bad = (why) => out.push(`skin ${skin}: ${t.name}=${JSON.stringify(v)} ${why}`);
    if (t.type === 'colour') { if (typeof v !== 'string' || !COLOUR.test(v)) bad('is not a colour (#rrggbb or a Tk colour name)'); }
    else if (t.type === 'font') { if (typeof v !== 'string' || !v.trim() || /["\n]/.test(v)) bad('is not a font family name'); }
    else if (t.type === 'word') { if (!t.values.includes(v)) bad(`is not one of ${t.values.join(', ')}`); }
    else if (typeof v !== 'number' || !Number.isFinite(v)) bad(`is not a number (${t.unit})`);
    else if (t.type === 'integer' && !Number.isInteger(v)) bad(`is not a whole number (${t.unit})`);
    else if (v < t.minimum || v > t.maximum) bad(`is outside ${t.minimum} to ${t.maximum} (${t.unit})`);
  }
  return out;
}

/** The preset of a valid tk file <doc>: its title, the generated lines, the pin, the exports in the declaration's order. */
export function renderTk(doc, decl = loadTkDeclaration()) {
  const lines = decl.tokens.filter((t) => Object.hasOwn(doc.values, t.name)).map((t) => [t.name, String(doc.values[t.name])]);
  const pin = createHash('sha256').update(lines.map(([k, v]) => `${k}=${v}\n`).join('')).digest('hex');
  return [
    `# ${doc.title}`,
    `# GENERATED by omx-panel from its skin ${doc.skin} (skins/${doc.skin}/tk.json): \`omx-panel skin --library tk ${doc.skin}\`.`,
    '# Do not edit by hand: change the skin and generate again. The tree that commits this file holds it equal to the generator.',
    `# pin sha256:${pin} (sha256 of KEY=value lines below, in order)`,
    ...lines.map(([k, v]) => `export ${k}="${v}"`),
  ].join('\n') + '\n';
}

function main(argv) {
  const k = argv.indexOf('--library');
  const library = k >= 0 ? argv[k + 1] : undefined;
  const rest = argv.filter((a, i) => i !== k && i !== k + 1);
  if (!LIBRARIES.includes(library) || rest.length !== 1) {
    process.stderr.write(USAGE);
    process.exit(2);
  }
  if (rest[0] === '--list') {
    process.stdout.write(skinIds(library).map((id) => `${id}\n`).join(''));
    return;
  }
  const target = rest[0];
  const dir = target.includes('/') || (existsSync(target) && statSync(target).isDirectory()) ? target : join(SKINS_DIR, target);
  const file = join(dir, `${library}.json`);
  let doc;
  try {
    doc = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    process.stderr.write(`omx-panel skin: no ${library} file of skin '${target}' (${file}): ${err.message}; known: ${skinIds(library).join(', ')}\n`);
    process.exit(2);
  }
  const decl = loadTkDeclaration();
  const refusals = tkRefusals(doc, basename(dir.replace(/\/+$/, '')), decl);
  if (refusals.length) {
    for (const r of refusals) process.stderr.write(`omx-panel skin: refused: ${r}\n`);
    process.exit(1);
  }
  process.stdout.write(renderTk(doc, decl));
}

if (isMain(import.meta.url)) main(process.argv.slice(2));

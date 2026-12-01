// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/*
 * skin.mjs — a house skin's per-library file rendered into the form its library installs (docs/looks-widget-library-
 * and-skin.md sections 11 and 12). Two libraries, one skin id:
 *
 *   · `tk`: skins/<skin id>/tk.json values the tokens schema/tk-skin.json declares, and the rendering is the Zynthian
 *     look preset zynthian-sys commits as config/ui-looks/<skin id>.sh and sbin/omx-ui-look.sh applies;
 *   · `nuxt`: skins/<skin id>/nuxt.json values every colour role and the font pair of schema/look-roles.json and the
 *     chrome schema/nuxt-skin.json declares, and the rendering is the console's token set (the four axes and a flat
 *     `tokens` map, emitLook's shape) that the console's tokens/generate.mjs fills its @look slots with.
 *
 *   omx-panel skin --library <tk|nuxt> <skin id | skin directory>   the rendering on stdout; exit 0
 *   omx-panel skin --library <tk|nuxt> --list                       the ids of the skins that carry the file, one per line
 *
 * A skin is refused by name, nothing printed, exit 1: a token missing, a token the declaration does not know, a value
 * off its type, values or range, a tk-drawing token in a skin that draws stock, a nuxt role under its floor, a skin id
 * that is not its directory's name, another library, no title, a nuxt look short of an axis, a contract of another
 * 0.MAJOR or a later MINOR. Usage, an unknown skin id or an unreadable file: exit 2. A rendering is the same bytes every
 * time. No token is listed here: every rule reads the declarations and the role file. `emitSkin(library, target)` is
 * the same as a function: the rendering's text, or a throw naming every refusal.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from '@openmixer/omx-contract/entry';
import { checkRoles, loadRoles, NOT_COLOURS, ROLES_JSON } from './look.mjs';
import { houseStyles } from './look-check.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const SKINS_DIR = join(HERE, '..', 'skins');
/** The demonstration skins, not shipped as skins (`--list` never names one): a proof renders one by its directory. */
export const EXAMPLE_SKINS_DIR = join(HERE, '..', 'examples', 'house-skins');
export const TK_DECLARATION = join(HERE, '..', 'schema', 'tk-skin.json');
export const NUXT_DECLARATION = join(HERE, '..', 'schema', 'nuxt-skin.json');
export const LIBRARIES = Object.freeze(['tk', 'nuxt']);
const USAGE = `usage: omx-panel skin --library (${LIBRARIES.join('|')}) (<skin id | skin directory> | --list)\n`;

/** The tk declaration, parsed. */
export const loadTkDeclaration = (file = TK_DECLARATION) => JSON.parse(readFileSync(file, 'utf8'));
/** The nuxt declaration, parsed. */
export const loadNuxtDeclaration = (file = NUXT_DECLARATION) => JSON.parse(readFileSync(file, 'utf8'));

/** The ids of the skins under <dir> that carry a <library> file, sorted. */
export function skinIds(library = 'tk', dir = SKINS_DIR) {
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(dir, e.name, `${library}.json`)))
    .map((e) => e.name)
    .sort();
}

const COLOUR = /^(#[0-9a-fA-F]{6}|[a-z]+)$/;
const VERSION = /^0\.(\d+)\.(\d+)$/;

/** The refusals every library's file shares: its skin id, library, title and contract. */
function headRefusals(doc, dirName, decl, out) {
  const skin = typeof doc?.skin === 'string' ? doc.skin : '(no skin id)';
  if (doc?.skin !== dirName) out.push(`skin '${skin}' is not its directory's name '${dirName}'`);
  if (doc?.library !== decl.library) out.push(`skin ${skin}: library '${doc?.library}' is not '${decl.library}'`);
  if (typeof doc?.title !== 'string' || !doc.title.trim() || doc.title.includes('\n')) out.push(`skin ${skin}: no title (one line)`);
  const want = VERSION.exec(decl.version);
  const got = VERSION.exec(String(doc?.contract ?? ''));
  if (!got || got[1] !== want[1] || Number(got[2]) > Number(want[2])) {
    out.push(`skin ${skin}: contract '${doc?.contract}' is not one this omx-panel reads (0.${want[1]}.0 to ${decl.version})`);
  }
  return skin;
}

/** Every reason <doc> (the tk file of the skin in directory <dirName>) is refused, each naming what it refuses; none: []. */
export function tkRefusals(doc, dirName, decl = loadTkDeclaration()) {
  const out = [];
  const skin = headRefusals(doc, dirName, decl, out);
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
export function renderTk(doc, decl = loadTkDeclaration(), styles = null) {
  // section 13: the skin's kind -> style map, one ZYNTHIAN_UI_STYLE_<KIND> per kind, after the tokens and inside the pin
  const styleLines = Object.entries(styles ?? {}).map(([k, s]) => [`ZYNTHIAN_UI_STYLE_${k.toUpperCase().replace(/-/g, '_')}`, s]);
  const lines = [...decl.tokens.filter((t) => Object.hasOwn(doc.values, t.name)).map((t) => [t.name, String(doc.values[t.name])]), ...styleLines];
  const pin = createHash('sha256').update(lines.map(([k, v]) => `${k}=${v}\n`).join('')).digest('hex');
  return [
    `# ${doc.title}`,
    `# GENERATED by omx-panel from its skin ${doc.skin} (skins/${doc.skin}/tk.json): \`omx-panel skin --library tk ${doc.skin}\`.`,
    '# Do not edit by hand: change the skin and generate again. The tree that commits this file holds it equal to the generator.',
    `# pin sha256:${pin} (sha256 of KEY=value lines below, in order)`,
    ...lines.map(([k, v]) => `export ${k}="${v}"`),
  ].join('\n') + '\n';
}

/** A CSS colour a sheet can carry: #rgb, #rrggbb, rgb() or rgba() of numbers. */
const CSS_COLOUR = /^(#[0-9a-fA-F]{3}|#[0-9a-fA-F]{6}|rgba?\(\s*[0-9.]+%?(\s*,\s*[0-9.]+%?){2,3}\s*\))$/;
/** A CSS font stack: family names, quoted or bare, comma-separated; nothing a sheet would end a declaration on. */
const FONT_STACK = /^\s*("[^"{};\n]+"|-?[A-Za-z][\w -]*)(\s*,\s*("[^"{};\n]+"|-?[A-Za-z][\w -]*))*\s*$/;
/** A file under the package (the font file is relative to its tools/ directory): no climb, no absolute path. */
const PACKAGE_FILE = /^(?!\/)(?!.*(^|\/)\.\.(\/|$))[\w.-]+(\/[\w.-]+)*$/;

/** The nuxt library's tokens in the rendering's order: every role, then the font pair, then the declared chrome. */
export const nuxtTokenNames = (decl = loadNuxtDeclaration(), roles = loadRoles(join(dirname(ROLES_JSON), decl.roles))) =>
  [...roles.roles.map((r) => r.name), ...NOT_COLOURS, ...decl.tokens.map((t) => t.name)];

/** Every reason <doc> (the nuxt file of the skin in directory <dirName>) is refused, each naming what it refuses; none: []. */
export function nuxtRefusals(doc, dirName, decl = loadNuxtDeclaration(), roles = loadRoles(join(dirname(ROLES_JSON), decl.roles))) {
  const out = [];
  const skin = headRefusals(doc, dirName, decl, out);
  for (const a of decl.axes) if (typeof doc?.look?.[a] !== 'string' || !/^[a-z][a-z0-9-]*$/.test(doc.look[a])) out.push(`skin ${skin}: its look names no ${a}`);
  const values = doc?.values && typeof doc.values === 'object' ? doc.values : {};
  const names = nuxtTokenNames(decl, roles);
  const roleNames = new Set(roles.roles.map((r) => r.name));
  for (const name of Object.keys(values)) {
    if (!names.includes(name)) out.push(`skin ${skin}: ${name} is no token of the ${decl.library} library`);
  }
  let typed = true;
  for (const name of names) {
    if (!Object.hasOwn(values, name)) { out.push(`skin ${skin}: ${name} is missing`); typed = false; continue; }
    const v = values[name];
    const bad = (why) => { out.push(`skin ${skin}: ${name}=${JSON.stringify(v)} ${why}`); typed = false; };
    if (roleNames.has(name)) { if (typeof v !== 'string' || !/^#[0-9a-f]{6}$/.test(v)) bad('is not one #rrggbb colour (a role, schema/look-roles.json)'); }
    else if (name === '--font-ui') { if (typeof v !== 'string' || !FONT_STACK.test(v)) bad('is not a font stack'); }
    else if (name === '--font-file') { if (typeof v !== 'string' || !PACKAGE_FILE.test(v)) bad('is not a file under the package'); }
    else if (typeof v !== 'string' || !CSS_COLOUR.test(v)) bad('is not a colour (#rgb, #rrggbb, rgb() or rgba())');
  }
  // The roles' floors, on the skin's own values: a role drawn on a finish's metal is measured on the skin's metal.
  // (Measured only on a skin whose every value is well typed: a floor on a missing or malformed value says nothing.)
  if (typed) for (const f of checkRoles(roles, values)) out.push(`skin ${skin}: ${f}`);
  return out;
}

/** The token set of a valid nuxt file <doc>: a generated comment, the skin id, the four axes, the tokens in order. */
export function renderNuxt(doc, decl = loadNuxtDeclaration(), styles = null, roles = loadRoles(join(dirname(ROLES_JSON), decl.roles))) {
  const set = {
    $comment: `GENERATED by omx-panel from its skin ${doc.skin} (skins/${doc.skin}/nuxt.json): \`omx-panel skin --library nuxt ${doc.skin}\`. The console's tokens/generate.mjs fills its @look slots with it; do not edit a sheet made from it by hand.`,
    skin: doc.skin,
    ...Object.fromEntries(decl.axes.map((a) => [a, doc.look[a]])),
    tokens: Object.fromEntries(nuxtTokenNames(decl, roles).map((n) => [n, doc.values[n]])),
    ...(styles ? { styles } : {}),
  };
  return `${JSON.stringify(set, null, 2)}\n`;
}

/** The library's refusals and rendering, by name. */
const LIBRARY = {
  tk: { declaration: () => loadTkDeclaration(), refusals: tkRefusals, render: renderTk },
  nuxt: { declaration: () => loadNuxtDeclaration(), refusals: nuxtRefusals, render: renderNuxt },
};

/** The skin directory <target> names: a path as given, else a skin id under skins/. */
const skinDir = (target) => (target.includes('/') || (existsSync(target) && statSync(target).isDirectory()) ? target : join(SKINS_DIR, target));

/** A skin that cannot be read (no such skin, no such library, no file): the command's exit 2. */
export class SkinUnreadable extends Error {}
/** A skin that is read and refused: the command's exit 1, every refusal in `refusals`. */
export class SkinRefused extends Error {
  constructor(refusals) {
    super(refusals.map((r) => `refused: ${r}`).join('\n'));
    this.refusals = refusals;
  }
}

/**
 * The rendering of the <library> file of the skin <target> (a skin id or a skin directory): the text the command prints.
 * Throws SkinUnreadable or SkinRefused, naming what; never returns less than the whole rendering.
 */
export function emitSkin(library, target) {
  if (!Object.hasOwn(LIBRARY, library)) throw new SkinUnreadable(`omx-panel skin: no library '${library}' (${LIBRARIES.join(', ')})`);
  const dir = skinDir(String(target));
  const file = join(dir, `${library}.json`);
  let doc;
  try {
    doc = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new SkinUnreadable(`omx-panel skin: no ${library} file of skin '${target}' (${file}): ${err.message}; known: ${skinIds(library).join(', ')}`);
  }
  const { declaration, refusals, render } = LIBRARY[library];
  const decl = declaration();
  const found = refusals(doc, basename(dir.replace(/\/+$/, '')), decl);
  let styles = null;
  try {
    styles = houseStyles(dir);
  } catch (err) {
    if (!err.refusals) throw err;
    found.push(...err.refusals);
  }
  if (found.length) throw new SkinRefused(found);
  return render(doc, decl, styles);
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
  let text;
  try {
    text = emitSkin(library, rest[0]);
  } catch (err) {
    if (err instanceof SkinRefused) {
      for (const r of err.refusals) process.stderr.write(`omx-panel skin: refused: ${r}\n`);
      process.exit(1);
    }
    process.stderr.write(`${err.message}\n`);
    process.exit(2);
  }
  process.stdout.write(text);
}

if (isMain(import.meta.url)) main(process.argv.slice(2));

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/*
 * vocabulary.mjs — the readers of the plugin vocabulary the layout judges a descriptor by, each over what its
 * owner installs, never a copy of it:
 *
 *   - the meanings: omx-contract's closed list of control meanings, `$defs.meaning` of its installed schema
 *     (`<datadir>/omx-contract.schema.json`, installed by omx-contract-data; `$OMX_CONTRACT_SCHEMA` stands in),
 *     `unknown` aside; and the meaning each panel role plays, `meaningOfRole`: the `roleMeanings` items the installed
 *     packages declare in their contract directories (omx-contract docs/contract-dir.md, "A package's role meanings";
 *     omx-plugins-contract installs omx-plugins'; `$OMX_ROLE_MEANINGS`, a `:` list of files holding such items, stands
 *     in), never a list of this package's own;
 *   - the units: a descriptor unit is a standard id, the const of a word of omx-contract's PARAM_UNITS (`percent`,
 *     `none`, `dBPerOct`), with its `x-dimension`; its `x-symbol` (`%`, `""`, `dB/oct`) is the display spelling only,
 *     what a face shows a person (C2, plugin-hostd#215 D1/D2; the param domain, `<contractdir>/param/param.json`,
 *     installed by omx-contract-data from 3.21.0; sorting pass rows P1, M4). A unit is served when omx-contract's
 *     PARAM_UNITS_CLAP_ENCODED, of the same domain, holds its id (the ids org.openmixer.param-contract/1 encodes;
 *     omx-contract-data from 3.22.0, V23d P2). omx-panel reads no code sheet, no plugin-hostd table and nothing of
 *     omx-clap;
 *   - the descriptors a package installs, `<contractdir>/<package>/plugins/<name>.json` (omx-plugins-contract
 *     installs omx-plugins').
 *
 * The contract directories are `$OMX_CONTRACT_PATH` (a `:` list, the first that holds a package wins), else
 * omx-contract's pkg-config variable `contractdir` where omx-contract.pc is installed (omx-contract-devel), else
 * /usr/share/omx-contract/contract.d, where omx-contract-data installs it. omx-contract's datadir is the pkg-config
 * variable `datadir`, else /usr/share/omx-contract. A runtime install reads its files with no pkg-config.
 *
 * A reader whose source is not installed throws, naming what to install; nothing is guessed.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDomainAt } from '@openmixer/omx-contract/domain-reader';

const PKG_CONFIG = () => process.env.PKG_CONFIG || 'pkg-config';

/** What pkg-config answered, by tool, package and variable: asked once per process (see {@link pkgVariable}). */
const pkgAnswers = new Map();

/**
 * A pkg-config variable of an installed package, or undefined. Asked of pkg-config ONCE per process and held: a console
 * runs `describe` on the thread beside its engine's realtime threads, every `describe` reads these directories many
 * times, and each pkg-config run there forks the console's whole address space (a live console's session save held its
 * event loop ~30 s in those forks, 2026-11-27). A `.pc` that changes under a running process is read by its next start.
 */
function pkgVariable(pkg, name) {
  const key = `${PKG_CONFIG()}\0${pkg}\0${name}`;
  if (pkgAnswers.has(key)) return pkgAnswers.get(key);
  let answer;
  try {
    answer = execFileSync(PKG_CONFIG(), [`--variable=${name}`, pkg], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || undefined;
  } catch {
    answer = undefined;
  }
  pkgAnswers.set(key, answer);
  return answer;
}

/** Where omx-contract-data installs its files and the contract directory, for an install with no omx-contract.pc. */
export const DEFAULT_DATADIR = '/usr/share/omx-contract';
export const DEFAULT_CONTRACTDIR = '/usr/share/omx-contract/contract.d';

/** The contract directories, in the order they are read: `$OMX_CONTRACT_PATH`, else omx-contract's `contractdir`,
 * else the default. */
export function contractDirs() {
  const path = process.env.OMX_CONTRACT_PATH;
  if (path) return path.split(':').filter(Boolean);
  return [pkgVariable('omx-contract', 'contractdir') ?? DEFAULT_CONTRACTDIR];
}

/** The directory `<contractdir>/<package>` of the first contract directory that holds it, or undefined. */
export function packageDir(pkg) {
  return contractDirs().map((d) => join(d, pkg)).find((d) => existsSync(d));
}

/** This tree's contract directory (the source tree's and dist/'s `contract.d`, when there is one). */
const TREE_CONTRACT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'contract.d');

/** The directories the panel domain is opened from: `$OMX_CONTRACT_PATH`, this tree's `contract.d`, then omx-contract's
 * `contractdir` (where omx-panel-contract installs it); the first that holds `panel/panel.json` wins. */
export function panelDomainDirs() {
  const env = (process.env.OMX_CONTRACT_PATH ?? '').split(':').filter(Boolean);
  return [...env, TREE_CONTRACT_DIR, pkgVariable('omx-contract', 'contractdir') ?? DEFAULT_CONTRACTDIR];
}

/** The words of a panel domain item (`PANEL_FAMILIES` ...), in code order, opened with omx-contract's domain loader. */
export const panelWords = (item) => openDomainAt(panelDomainDirs(), 'panel').words(item).map((w) => w.word);

/** The value of a panel domain scalar item (`PANEL_SELECTOR_MAX_STEPS` ...), opened with omx-contract's domain loader: a
 * number a rule reads is a declaration of the domain, never a literal of the rule.
 * PRE: `item` is a non-empty string. Checked: a TypeError otherwise (the loader refuses an item the domain lacks).
 * POST: a finite number. Checked: an Error naming the item otherwise.
 */
export function panelScalar(item) {
  if (typeof item !== 'string' || item === '') throw new TypeError('vocabulary panelScalar: the item is a non-empty name');
  const value = openDomainAt(panelDomainDirs(), 'panel').scalar(item).value;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`vocabulary panelScalar: ${item} is no finite number (${JSON.stringify(value)})`);
  return value;
}

/** omx-contract's own data directory: its pkg-config `datadir`, else the default. */
export function contractDataDir() {
  return pkgVariable('omx-contract', 'datadir') ?? DEFAULT_DATADIR;
}

const once = (read) => {
  let v;
  return () => (v ??= read());
};

/** The installed omx-contract schema, where the descriptor words are declared. */
export function contractSchemaFile() {
  return process.env.OMX_CONTRACT_SCHEMA || join(contractDataDir(), 'omx-contract.schema.json');
}

/** The descriptor's closed list of meanings, `unknown` aside: omx-contract's schema, `$defs.meaning`. */
export const meanings = once(() => {
  const file = contractSchemaFile();
  if (!existsSync(file)) throw new Error(`vocabulary: omx-contract's schema is not installed (${file}): install omx-contract-data, or name the file in $OMX_CONTRACT_SCHEMA`);
  const list = JSON.parse(readFileSync(file, 'utf8')).$defs?.meaning?.enum;
  if (!Array.isArray(list)) throw new Error(`vocabulary: ${file} declares no $defs.meaning`);
  return Object.freeze(list.filter((m) => m !== 'unknown'));
});

/** A `roleMeanings` item's rows into `into` (role -> { meaning, from }); a role a second item declares is refused, as
 * omx-contract refuses it (`contract.role.duplicate`): a role has one owner. */
function addRoleMeanings(into, file) {
  let doc;
  try {
    doc = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return;
  }
  for (const [name, item] of Object.entries(doc ?? {})) {
    if (item?.kind !== 'roleMeanings' || typeof item.roles !== 'object') continue;
    for (const row of Object.values(item.roles)) {
      if (typeof row?.role !== 'string' || typeof row.meaning !== 'string') continue;
      const had = into.get(row.role);
      if (had) throw new Error(`vocabulary: contract.role.duplicate: role '${row.role}' is declared by ${had.from} and by ${name} (${file}); a role has one owner`);
      into.set(row.role, { meaning: row.meaning, from: `${name} (${file})` });
    }
  }
}

/** Whether `path` is a directory, in place or reached through a link: a composed contract directory links the installed
 * packages beside a tree's own (omx-plugins' round trip and gen --check arms), and a Dirent's isDirectory is false for
 * a link, so every walk of a contract directory asks this. */
const isDir = (path) => statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;

/** The JSON files of every package of every contract directory: where an installed package's items are. */
function contractFiles() {
  const files = [];
  for (const dir of contractDirs()) {
    if (!existsSync(dir)) continue;
    for (const pkg of readdirSync(dir)) {
      const at = join(dir, pkg);
      if (!isDir(at)) continue;
      for (const f of readdirSync(at)) if (f.endsWith('.json')) files.push(join(at, f));
    }
  }
  return files;
}

/** Every role the installed packages declare, with the meaning it plays: `$OMX_ROLE_MEANINGS`, else the contract
 * directories. No package declaring one leaves it empty, and every role then plays none. */
export const roleMeanings = once(() => {
  const table = new Map();
  const named = process.env.OMX_ROLE_MEANINGS;
  for (const file of named ? named.split(':').filter(Boolean) : contractFiles()) addRoleMeanings(table, file);
  return table;
});

/** The meaning role `role` plays, or undefined: a role no package declares, one declared `unknown`, or one whose meaning
 * the installed schema does not list plays none, whatever its name (a role is looked up, never read as a meaning). */
export function meaningOfRole(role) {
  const m = roleMeanings().get(role)?.meaning;
  return m !== undefined && meanings().includes(m) ? m : undefined;
}

/** omx-contract's param domain document, `<contractdir>/param/param.json`, from the first contract directory holding it. */
export function paramDomainFile() {
  return contractDirs().map((d) => join(d, 'param', 'param.json')).find((f) => existsSync(f));
}

/**
 * The filter responses, PARAM_FILTER_RESPONSES of omx-contract's param domain, in code order: the ONE EQ band-shape word
 * list (owner ruling 2026-12-21, audit N3), the words a band's `shape` and a band-type role's `shapes` are spelled in.
 * PRE: omx-contract-data is installed in a contract directory (an absent domain or item throws, naming it).
 * POST: returns the words read once per process; the document is not written.
 */
export const filterResponses = once(() => {
  const file = paramDomainFile();
  if (!file) throw new Error(`vocabulary: omx-contract's param domain (param/param.json) is not installed in ${contractDirs().join(':')}: install omx-contract-data`);
  const words = JSON.parse(readFileSync(file, 'utf8'))?.components?.schemas?.PARAM_FILTER_RESPONSES?.oneOf;
  if (!Array.isArray(words)) throw new Error(`vocabulary: ${file} declares no PARAM_FILTER_RESPONSES`);
  return words.map((w) => w.const);
});

/**
 * A band shape as omx-contract spells it.
 * PRE: `word` is a string.
 * POST: returns `word` when PARAM_FILTER_RESPONSES holds it; throws an Error naming it otherwise (`bell`, `lowshelf`):
 * a shape this package writes is the item's word, never a spelling of its own.
 */
export function filterResponse(word) {
  if (typeof word !== 'string') throw new TypeError('filterResponse: word is a string');
  if (!filterResponses().includes(word)) throw new Error(`vocabulary: '${word}' is no word of PARAM_FILTER_RESPONSES (${filterResponses().join(', ')}): a band shape is spelled as omx-contract spells it`);
  return word;
}

/**
 * omx-contract's meter domain document, `<contractdir>/meter/meter.json`, from the first contract directory holding it.
 * PRE: none (the contract directories are `$OMX_CONTRACT_PATH`, else omx-contract's `contractdir`; none need exist).
 * POST: the path of the first `<dir>/meter/meter.json` that exists, in the directories' order, and it is a file (one
 * that is a directory is an Error, never handed on as the domain); undefined when none exists. Nothing is written.
 */
export function meterDomainFile() {
  const file = contractDirs().map((d) => join(d, 'meter', 'meter.json')).find((f) => existsSync(f));
  if (file !== undefined && !statSync(file).isFile()) throw new Error(`vocabulary: ${file} is no file: the meter domain is a document`);
  return file;
}

/**
 * The meter measurements, METER_MEASUREMENTS of omx-contract's meter domain (the ONE meter word list, operator ruling
 * 2026-12-04), in code order, each `{ word, kind, unit }`: the kind its METER_KINDS group, the unit the standard id
 * (PARAM_UNITS) its `x-unit` names, undefined when the word states none. omx-panel spells none of them.
 * PRE: omx-contract-data from 0.28.0 is installed in a contract directory (an absent domain or item throws, naming it).
 * POST: returns the words read once per process; the document is not written.
 */
export const meterMeasurements = once(() => {
  const file = meterDomainFile();
  if (!file) throw new Error(`vocabulary: omx-contract's meter domain (meter/meter.json) is not installed in ${contractDirs().join(':')}: install omx-contract-data 0.28.0 or later`);
  const words = JSON.parse(readFileSync(file, 'utf8'))?.components?.schemas?.METER_MEASUREMENTS?.oneOf;
  if (!Array.isArray(words)) throw new Error(`vocabulary: ${file} declares no METER_MEASUREMENTS`);
  return words.map((w) => ({ word: w.const, kind: w['x-group'], unit: typeof w['x-unit'] === 'string' ? w['x-unit'] : undefined }));
});

/**
 * The dimensions the meters measure in: the `x-dimension` (PARAM_UNITS) of each unit a METER_MEASUREMENTS word states,
 * once each, in the measurements' order. A read-only travel in one of them is drawn as a level meter
 * (tools/panel-description.mjs), so no list of dimensions is kept there.
 * PRE: the meter and param domains are installed ({@link meterMeasurements} and {@link standardUnits} throw, naming
 * them, when they are not); every unit a measurement states is a PARAM_UNITS id with a dimension. Checked: a unit the
 * param domain lacks, or one with no dimension, is an Error naming the measurement, never dropped.
 * POST: returns at least one dimension word, each once; the documents are not written.
 */
export const meterDimensions = once(() => {
  const out = [];
  for (const m of meterMeasurements()) {
    if (m.unit === undefined) continue;
    const dimension = standardUnits().get(m.unit)?.dimension;
    if (typeof dimension !== 'string' || dimension === '') throw new Error(`vocabulary: METER_MEASUREMENTS '${m.word}' is in '${m.unit}', which PARAM_UNITS gives no dimension`);
    if (!out.includes(dimension)) out.push(dimension);
  }
  if (out.length === 0) throw new Error('vocabulary: no METER_MEASUREMENTS word states a unit: the meters measure in no dimension');
  return Object.freeze(out);
});

/** The standard units, PARAM_UNITS of omx-contract's param domain, keyed by id (each word's const): `Map<id, { symbol, dimension }>`. */
export const standardUnits = once(() => {
  const file = paramDomainFile();
  if (!file) throw new Error(`vocabulary: omx-contract's param domain (param/param.json) is not installed in ${contractDirs().join(':')}: install omx-contract-data`);
  const words = JSON.parse(readFileSync(file, 'utf8'))?.components?.schemas?.PARAM_UNITS?.oneOf;
  if (!Array.isArray(words)) throw new Error(`vocabulary: ${file} declares no PARAM_UNITS`);
  return new Map(words.map((w) => [w.const, { symbol: w['x-symbol'], dimension: w['x-dimension'] }]));
});

/** A descriptor unit's standard id: the unit itself when PARAM_UNITS holds it (`percent`, `none`), else undefined (a
 * symbol such as `%` is display, never a descriptor's word). */
export const unitIdOf = (unit) => (standardUnits().has(unit) ? unit : undefined);

/** plugin-db's mapping of the LV2 units to the standard ids, `<contractdir>/lv2/lv2.json`, LV2_UNIT_IDS: each word is a
 * standard id, and the LV2 term it stands for is the `x-term` of its `x-from` (`hz` -> `Hz`, `pc` -> `percent`):
 * `Map<term, id>`. */
export const lv2UnitIds = once(() => {
  const file = contractDirs().map((d) => join(d, 'lv2', 'lv2.json')).find((f) => existsSync(f));
  if (!file) throw new Error(`vocabulary: plugin-db's lv2 domain (lv2/lv2.json) is not installed in ${contractDirs().join(':')}: install plugin-db-contract`);
  const words = JSON.parse(readFileSync(file, 'utf8'))?.components?.schemas?.LV2_UNIT_IDS?.oneOf;
  if (!Array.isArray(words)) throw new Error(`vocabulary: ${file} declares no LV2_UNIT_IDS`);
  return new Map(words.flatMap((w) => (w['x-from'] ?? []).filter((f) => typeof f['x-term'] === 'string').map((f) => [f['x-term'], w.const])));
});

/**
 * plugin-db's address formats, PLUGIN_DB_ADDRESS_FORMATS of its plugin-db domain (`<contractdir>/plugin-db/plugin-db.json`):
 * the format word a plugin address starts with, the one list a `--format`, a set file's keys and a descriptor's `format`
 * are judged by. omx-panel spells none of them.
 * PRE: plugin-db-contract is installed in a contract directory (an absent domain or item throws, naming it).
 * POST: returns the words in code order, at least one, read once per process; the document is not written.
 */
export const addressFormats = once(() => {
  const file = contractDirs().map((d) => join(d, 'plugin-db', 'plugin-db.json')).find((f) => existsSync(f));
  if (!file) throw new Error(`vocabulary: plugin-db's plugin-db domain (plugin-db/plugin-db.json) is not installed in ${contractDirs().join(':')}: install plugin-db-contract`);
  const words = JSON.parse(readFileSync(file, 'utf8'))?.components?.schemas?.PLUGIN_DB_ADDRESS_FORMATS?.oneOf;
  if (!Array.isArray(words) || words.length === 0 || !words.every((w) => typeof w?.const === 'string')) throw new Error(`vocabulary: ${file} declares no PLUGIN_DB_ADDRESS_FORMATS words`);
  return Object.freeze(words.map((w) => w.const));
});

/** The display spelling of a unit, what a face shows a person: its standard id's `x-symbol` (`percent` -> `%`, `none` ->
 * ``), or the unit as written when PARAM_UNITS holds no such id (a scanned plugin's own text). */
export const unitSymbolOf = (unit) => standardUnits().get(unit)?.symbol ?? unit ?? '';

/** The id of "no unit", the standard unit whose display is nothing (its `x-symbol` is ""): what a control that states
 * no unit of its own (a toggle, a choice) is read in. */
export const noUnitId = () => [...standardUnits()].find(([, u]) => u.symbol === '')?.[0];

/**
 * The ids of the standard units of `dimensions`, a list of PARAM_UNIT_DIMENSIONS words (the meters' dimensions,
 * {@link meterDimensions}, give dB, dBFS, LUFS, dBTP, dBu, LU).
 * PRE: `dimensions` is a list of words (strings). Checked: a TypeError otherwise.
 * POST: the ids of PARAM_UNITS whose `x-dimension` is one of them, in the item's order, each once; empty when none is.
 * Checked.
 */
export function unitsOfDimensions(dimensions) {
  if (!Array.isArray(dimensions) || !dimensions.every((d) => typeof d === 'string')) throw new TypeError('vocabulary unitsOfDimensions: dimensions is a list of words');
  const ids = [...standardUnits()].filter(([, u]) => dimensions.includes(u.dimension)).map(([id]) => id);
  if (new Set(ids).size !== ids.length || !ids.every((id) => dimensions.includes(standardUnits().get(id).dimension))) throw new Error('vocabulary unitsOfDimensions: an id outside the dimensions asked, or one twice');
  return ids;
}

/** The units the param-contract extension serves are omx-contract's (V23d, P2): PARAM_UNITS_CLAP_ENCODED of its param
 * domain, a words item whose words are the standard ids org.openmixer.param-contract/1 encodes. */
export const CLAP_ENCODED_ITEM = 'PARAM_UNITS_CLAP_ENCODED';

/** The served ids, in the item's order: `Set<id>`. */
export const clapEncoded = once(() => {
  const file = paramDomainFile();
  const words = file ? JSON.parse(readFileSync(file, 'utf8'))?.components?.schemas?.[CLAP_ENCODED_ITEM]?.oneOf : undefined;
  if (!Array.isArray(words)) throw new Error(`vocabulary: omx-contract's ${CLAP_ENCODED_ITEM} (param/param.json) is not installed in ${contractDirs().join(':')}: install omx-contract-data`);
  return new Set(words.map((w) => w.const));
});

/** A standard id the param-contract extension serves: one PARAM_UNITS_CLAP_ENCODED holds (`none` among them). */
export const servedUnit = (id) => clapEncoded().has(id);

/** The descriptor file a package installed into omx-contract's contract directory, `<package>/<name>`:
 * `<contractdir>/<package>/plugins/<name>.json`. */
export function installedDescriptorFile(ref) {
  const m = /^([a-z0-9][a-z0-9.+-]*)\/([A-Za-z0-9._-]+)$/.exec(ref);
  if (!m) throw new Error(`vocabulary: '${ref}' is not <package>/<name>`);
  const file = contractDirs().map((d) => join(d, m[1], 'plugins', `${m[2]}.json`)).find((f) => existsSync(f));
  if (!file) throw new Error(`vocabulary: no descriptor ${ref} is installed (in ${contractDirs().join(':')})`);
  return file;
}

/** Every descriptor file installed under the contract directories, sorted: `<contractdir>/<package>/plugins/*.json`. A
 * `<package>/<name>` installed under several contract directories is listed once, from the first that holds it. */
export function installedDescriptorFiles() {
  const names = (dir, keep) => {
    try {
      return readdirSync(dir).filter((name) => keep(name, join(dir, name)));
    } catch {
      return [];
    }
  };
  const seen = new Map();
  for (const d of contractDirs()) {
    // a directory named by a number is the schema-major level of before: no reader looks under it (docs/contract-dir.md)
    for (const pkg of names(d, (name, at) => isDir(at) && !/^[0-9]+$/.test(name))) {
      for (const f of names(join(d, pkg, 'plugins'), (name, at) => !isDir(at) && name.endsWith('.json'))) {
        const ref = `${pkg}/${f}`;
        if (!seen.has(ref)) seen.set(ref, join(d, pkg, 'plugins', f));
      }
    }
  }
  return [...seen.values()].sort();
}

/** A panel domain item's words by title (`PANEL_GROUP_REASONS` -> `{ noControls: 'no-controls', ... }`): the codes and
 * words the tools emit, read from the panel domain; a title the item lacks is refused by name, never undefined. */
export function panelCodes(item) {
  const words = Object.fromEntries(openDomainAt(panelDomainDirs(), 'panel').words(item).map((w) => [w.title, w.word]));
  return new Proxy(Object.freeze(words), {
    get(t, k) {
      if (typeof k === 'string' && !(k in t)) throw new Error(`vocabulary: the panel domain's ${item} has no word titled ${k}`);
      return t[k];
    },
  });
}


/**
 * The words a panel surface draws of its own (the panel domain's PANEL_LABELS, omx-panel#13): `{ <title>: { labelKey, label } }`,
 * the key the word (`panel.label.meters`) and the label its English sentence (x-text), from the first domain directory that
 * holds panel/panel.json, as the loader opens it. A description serves them in `words`; no surface spells one.
 */
export function panelLabels() {
  const words = openDomainAt(panelDomainDirs(), 'panel').words('PANEL_LABELS');
  const file = panelDomainDirs().map((d) => join(d, 'panel', 'panel.json')).find((f) => existsSync(f));
  const text = new Map(JSON.parse(readFileSync(file, 'utf8')).components.schemas.PANEL_LABELS.oneOf.map((w) => [w.const, w['x-text']]));
  return Object.freeze(Object.fromEntries(words.map((w) => [w.title, Object.freeze({ labelKey: w.word, label: text.get(w.word) })])));
}

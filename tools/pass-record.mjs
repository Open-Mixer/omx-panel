// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/*
 * pass-record.mjs — what `omx-panel-sync` read in its last pass (docs/descriptions-store.md section 6, "The pass's
 * record"), so that the next pass can say that nothing changed without reading a plugin or starting a program.
 *
 * The record holds, for every file the pass and its generators read, the file's stamp (size, times and file number):
 * the installed LV2 bundles' TTL and the CLAP files, the plugin binaries, the scanned descriptors, the contract
 * directories, the look file, the programs of the pass and this package's own tools; then the settings the pass ran
 * with, the store's layers as the pass left them, and the bundles of ours the generators left. A stamp is taken BEFORE
 * the file is read: a file that changes under the pass has another stamp at the next one. A descriptor is compared by its
 * content: a scan writes each one again, the same bytes in a new file.
 *
 * It parses no TTL and imports no reader of it: comparing is stat calls, and the modules of a pass are loaded by a pass.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { descriptorDirs } from './search-paths.mjs';

/** The record's form; a record of another form is no record. */
export const RECORD_FORMAT = 'omx-panel-sync-record/1';

/** The marker files of the bundles omx-complement-sync and omx-modgui-sync write: what the pass makes, not what it reads. */
const OUR_MARKERS = ['.omx-complement-sync', '.omx-modgui-sync'];

/** The programs a pass runs, looked up on PATH. */
const PROGRAMS = ['omx-panel', 'omx-panel-db', 'omx-clap-scan', 'plugin-hostd-probe', 'omx-complement-sync', 'omx-modgui-sync', 'omx-panel-render'];

/** The variables a pass or a generator reads, beside the two search lists. */
const VARIABLES = ['HOME', 'XDG_DATA_HOME', 'MODGUI_DIR', 'STATE_DIR', 'DESCRIPTOR_DIRS', 'MODGUI_LOOK_FILE', 'OMX_CONTRACT_PATH', 'OMX_CONTRACT_SCHEMA',
  'OMX_ROLE_MEANINGS', 'OMX_PANEL_RENDER', 'OMX_PANEL_STORE_BASE', 'OMX_PANEL_STORE_SYSTEM', 'OMX_PANEL_STORE_USER'];

/** The tables of a settled record, each by a file's path (`settings` by the setting's name). */
const TABLES = ['settings', 'files', 'descriptors', 'noted', 'store', 'made'];

/** A pass that left something undone is tried again by each of the next passes up to this many in all, then once in RETRY_AFTER_MS. */
const TRIES = 3;
const RETRY_AFTER_MS = 12 * 3600 * 1000;

/** What a stamp is: `none` (no such file, or one that cannot be reached), else size, last write, last change and file number. */
const STAMP = /^(none|\d+ -?\d+ -?\d+ \d+)$/;
const NONE = 'none';

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * The stamp of a file: its size, the times of its last write and last change, and its file number.
 * PRE: `path` is a non-empty string. Checked.
 * POST: `none` when there is no such file or it cannot be reached; else four whole numbers, others for a file that was
 * replaced, written or linked anew. Checked.
 */
export function stampOf(path) {
  assert(typeof path === 'string' && path !== '', 'pass-record: stampOf: PRE: the path is a non-empty string');
  let stamp = NONE;
  try {
    const s = statSync(path, { bigint: true, throwIfNoEntry: false });
    if (s) stamp = `${s.size} ${s.mtimeNs} ${s.ctimeNs} ${s.ino}`;
  } catch {
    // behind a folder that cannot be entered: nothing the pass could read either
  }
  assert(STAMP.test(stamp), `pass-record: stampOf: POST: ${stamp} is a stamp`);
  return stamp;
}

/**
 * The names in a folder, sorted.
 * PRE: `dir` is a string. Checked.
 * POST: an array, empty when the folder is not there or cannot be read. Checked.
 */
function namesIn(dir) {
  assert(typeof dir === 'string', 'pass-record: namesIn: PRE: the folder is a string');
  let names = [];
  try {
    names = readdirSync(dir).sort();
  } catch {
    // no folder: no names
  }
  assert(Array.isArray(names), 'pass-record: namesIn: POST: an array');
  return names;
}

/**
 * Whether `dir` is a bundle one of the generators wrote.
 * PRE: `dir` is a non-empty string. Checked.
 * POST: true or false. Checked.
 */
function isOurs(dir) {
  assert(typeof dir === 'string' && dir !== '', 'pass-record: isOurs: PRE: the bundle is a non-empty string');
  const ours = OUR_MARKERS.some((m) => existsSync(join(dir, m)));
  assert(typeof ours === 'boolean', 'pass-record: isOurs: POST: yes or no');
  return ours;
}

/**
 * Every CLAP file under `dir`, folders walked as omx-clap-scan walks them: a `*.clap` file, and each file directly in a
 * `*.clap` folder. `seen` holds the folders walked already: one reached twice, or by a link to itself, is walked once.
 * PRE: `dir` is a string and `seen` a Set. Checked.
 * POST: paths under `dir`, none when it is not there. Checked.
 */
function clapFiles(dir, seen = new Set()) {
  assert(typeof dir === 'string' && seen instanceof Set, 'pass-record: clapFiles: PRE: a folder and the folders seen');
  const out = [];
  let real;
  try {
    real = realpathSync(dir);
  } catch {
    return out;
  }
  if (seen.has(real)) return out;
  seen.add(real);
  for (const name of namesIn(dir)) {
    const path = join(dir, name);
    if (stampOf(path) === NONE) continue;
    if (statSync(path).isDirectory()) out.push(...clapFiles(path, seen));
    else if (name.endsWith('.clap') || dir.endsWith('.clap')) out.push(path);
  }
  assert(out.every((p) => p.startsWith(join(dir))), 'pass-record: clapFiles: POST: every file is under the folder');
  return out;
}

/**
 * The file a program is run from, the first executable one of that name on a search list, with its stamp.
 * PRE: `name` is a non-empty string; `path` is a ':' list or undefined. Checked.
 * POST: `<file> <stamp>`, or `none` when no folder of the list holds it. Checked.
 */
function programStamp(name, path = '') {
  assert(typeof name === 'string' && name !== '' && typeof path === 'string', 'pass-record: programStamp: PRE: a name and a search list');
  let found = NONE;
  for (const dir of path.split(':').filter(Boolean)) {
    const file = join(dir, name);
    const stamp = stampOf(file);
    if (stamp === NONE || !statSync(file).isFile() || !(statSync(file).mode & 0o111)) continue;
    found = `${file} ${stamp}`;
    break;
  }
  assert(found === NONE || STAMP.test(found.slice(found.indexOf(`/${name} `) + name.length + 2)), 'pass-record: programStamp: POST: a file of that name and its stamp');
  return found;
}

/**
 * The plugin a descriptor is of.
 * PRE: `bytes` is the content of the file, a Buffer. Checked.
 * POST: its format and its URI or id, a blank between them; '' for what is no descriptor. Checked.
 */
function pluginOf(bytes) {
  assert(Buffer.isBuffer(bytes), 'pass-record: pluginOf: PRE: the content of a file');
  let of = '';
  try {
    const p = JSON.parse(bytes.toString('utf8')).plugin;
    if (p) of = `${p.format} ${p.uri ?? p.id}`;
  } catch {
    // no JSON, or no object: of no plugin
  }
  assert(of === '' || of.includes(' '), 'pass-record: pluginOf: POST: a format and a name');
  return of;
}

/**
 * What a pass started now would run with and read: `settings`, the text of each; `files`, the stamp of each file by its
 * path (a program by its name, with the place it is run from); `descriptors`, each scanned descriptor with its stamp, the
 * SHA-256 of its content and the plugin it is of.
 * `known` are the descriptors of the last record: one whose stamp is the same is not read again.
 * PRE: `lv2Path` and `clapPath` are strings; `contractDirs` is an array of folders. Checked.
 * POST: `{ settings, contractDirs, files, descriptors }`, a stamp for every file; nothing is written. Checked.
 */
export function inputsNow({ lv2Path, clapPath, contractDirs, env = process.env, known = {} }) {
  assert(typeof lv2Path === 'string' && typeof clapPath === 'string', 'pass-record: inputsNow: PRE: the search lists are strings');
  assert(Array.isArray(contractDirs), 'pass-record: inputsNow: PRE: contractDirs is an array of folders');
  const folders = (list) => list.split(':').filter(Boolean);
  const settings = { uid: String(process.geteuid?.() ?? ''), LV2_PATH: lv2Path, CLAP_PATH: clapPath };
  for (const v of VARIABLES) settings[v] = env[v] ?? '';

  const files = {};
  const add = (path) => { files[path] = stampOf(path); };
  const addThose = (dir, ends) => { for (const name of namesIn(dir)) if (name.endsWith(ends)) add(join(dir, name)); };
  for (const root of folders(lv2Path)) {
    for (const name of namesIn(root)) {
      const dir = join(root, name);
      if (existsSync(join(dir, 'manifest.ttl')) && !isOurs(dir)) addThose(dir, '.ttl');
    }
  }
  for (const root of folders(clapPath)) for (const path of clapFiles(root)) add(path);
  for (const root of contractDirs) for (const pkg of namesIn(root)) addThose(join(root, pkg), '.json');
  for (const path of folders(settings.OMX_ROLE_MEANINGS)) add(path);
  add(settings.MODGUI_LOOK_FILE || '/etc/omx/modgui-look');
  // this package itself: an update replaces its package.json, a build of the tree its tools
  addThose(HERE, '.mjs');
  for (const up of ['..', '../..']) add(join(HERE, up, 'package.json'));
  assert(Object.values(files).every((s) => STAMP.test(s)), 'pass-record: inputsNow: POST: a stamp for every file');
  for (const name of PROGRAMS) files[`the program ${name}`] = programStamp(name, env.PATH);

  const descriptors = {};
  for (const dir of descriptorDirs(env)) {
    for (const name of namesIn(dir)) {
      if (!name.endsWith('.json')) continue;
      const path = join(dir, name);
      const stamp = stampOf(path);
      if (known[path]?.stamp === stamp) {
        descriptors[path] = known[path];
        continue;
      }
      let bytes;
      try {
        bytes = readFileSync(path);
      } catch {
        continue; // gone since the folder was listed, or not readable: the pass cannot read it either
      }
      descriptors[path] = { stamp, sha256: createHash('sha256').update(bytes).digest('hex'), of: pluginOf(bytes) };
    }
  }
  return { settings, contractDirs, files, descriptors };
}

/**
 * For each plugin the scanned descriptors are of, the one that is read: the newest (omx-modgui-sync's rule and
 * describe-plugin's).
 * PRE: `descriptors` is a table of { stamp, of } by path. Checked.
 * POST: a table of paths of `descriptors` by plugin. Checked.
 */
function newestOf(descriptors) {
  assert(descriptors !== null && typeof descriptors === 'object', 'pass-record: newestOf: PRE: a table of descriptors');
  const written = (path) => BigInt(descriptors[path].stamp.split(' ')[1] ?? 0);
  const newest = {};
  for (const [path, { of }] of Object.entries(descriptors)) {
    if (of !== '' && (newest[of] === undefined || written(path) > written(newest[of]))) newest[of] = path;
  }
  assert(Object.values(newest).every((path) => path in descriptors), 'pass-record: newestOf: POST: each is a descriptor of the table');
  return newest;
}

/**
 * The first key on which two tables of texts differ.
 * PRE: `was` and `is` are tables of texts. Checked.
 * POST: null when they hold the same, else a few words that name the key. Checked.
 */
function difference(was, is) {
  assert([was, is].every((t) => t !== null && typeof t === 'object'), 'pass-record: difference: PRE: two tables');
  const other = Object.keys(is).find((k) => was[k] !== is[k]);
  const gone = Object.keys(was).find((k) => !(k in is));
  const words = other !== undefined ? `${other} ${other in was ? 'changed' : 'is new'}` : gone !== undefined ? `${gone} is gone` : null;
  assert(words !== null || Object.keys(was).length === Object.keys(is).length, 'pass-record: difference: POST: null for the same tables only');
  return words;
}

/**
 * The bundles in `dir` that the generators wrote, as they are now.
 * PRE: `dir` is a string, '' for no folder. Checked.
 * POST: the stamp of each marker and each TTL file of theirs by its path, none with no such folder. Checked.
 */
export function madeNow(dir) {
  assert(typeof dir === 'string', 'pass-record: madeNow: PRE: the folder is a string');
  const made = {};
  for (const name of dir === '' ? [] : namesIn(dir)) {
    const bundle = join(dir, name);
    if (!isOurs(bundle)) continue;
    for (const f of namesIn(bundle)) if (f.endsWith('.ttl') || OUR_MARKERS.includes(f)) made[join(bundle, f)] = stampOf(join(bundle, f));
  }
  assert(Object.keys(made).every((p) => p.startsWith(join(dir))), 'pass-record: madeNow: POST: files of bundles in the folder');
  return made;
}

/**
 * The files a pass meets while it reads, for its record: `met(path)` stamps one, `noted` is the table of the stamps. One
 * that changed since the pass started may have been read before it changed, so its stamp here is one no file has: the
 * next pass reads it again.
 * PRE: `startedAt` is a time in ms. Checked.
 * POST: `{ noted, met }`, `noted` empty until `met` is called. Checked.
 */
export function filesMet(startedAt = Date.now()) {
  assert(Number.isFinite(startedAt), 'pass-record: filesMet: PRE: startedAt is a time in ms');
  const start = BigInt(Math.floor(startedAt)) * 1000000n;
  const noted = {};
  const met = (path) => {
    const stamp = stampOf(path);
    noted[path] = BigInt(stamp.split(' ')[2] ?? 0) >= start ? 'changed under the pass' : stamp;
  };
  assert(Object.keys(noted).length === 0, 'pass-record: filesMet: POST: nothing met yet');
  return { noted, met };
}

/**
 * What changed between the pass a record is of and `now`: the settings, the files, the descriptors' content, the files
 * the pass met while it read, the store's layers and the bundles the generators wrote.
 * PRE: `record` is a settled record (readRecord) and `now` an answer of inputsNow. Checked.
 * POST: null when nothing did, else a few words that name the first difference met. Checked.
 */
export function whatChanged(record, now) {
  assert(record?.format === RECORD_FORMAT && record.made, 'pass-record: whatChanged: PRE: the record is a settled one');
  assert(now?.files && now.settings && now.descriptors, 'pass-record: whatChanged: PRE: now is an answer of inputsNow');
  const again = (table) => Object.fromEntries(Object.keys(table).map((path) => [path, stampOf(path)]));
  const content = (table) => Object.fromEntries(Object.entries(table).map(([path, d]) => [path, d.sha256]));
  const met = difference(record.settings, now.settings)
    ?? difference(record.files, now.files)
    ?? difference(content(record.descriptors), content(now.descriptors))
    ?? difference(newestOf(record.descriptors), newestOf(now.descriptors))
    ?? difference(record.noted, again(record.noted))
    ?? difference(record.store, again(record.store))
    ?? difference(record.made, madeNow(now.settings.MODGUI_DIR));
  assert(met === null || met !== '', 'pass-record: whatChanged: POST: a difference is said in words');
  return met;
}

/**
 * The record in `file`: null with no file, or with one that is no settled record of this form (the pass then runs whole).
 * PRE: `file` is a non-empty string. Checked.
 * POST: null or a record with every table whatChanged reads. Checked.
 */
export function readRecord(file) {
  assert(typeof file === 'string' && file !== '', 'pass-record: readRecord: PRE: the file is a non-empty string');
  let r = null;
  try {
    r = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
  const whole = r?.format === RECORD_FORMAT && TABLES.every((k) => r[k] !== null && typeof r[k] === 'object')
    && Array.isArray(r.contractDirs) && Array.isArray(r.failed);
  assert(!whole || r.made, 'pass-record: readRecord: POST: a whole record says what the generators left');
  return whole ? r : null;
}

/**
 * Whether a pass is to run although nothing changed: the last one left something undone (a store that was locked, a disk
 * that was full), and it is one of the first TRIES, or RETRY_AFTER_MS went by. A plugin that is refused every time costs
 * a whole pass three times, then twice a day, and never at each start.
 * PRE: `record` is a settled record; `at` is a time in ms. Checked.
 * POST: true or false; false for a pass that left nothing undone. Checked.
 */
export function triesAgain(record, at = Date.now()) {
  assert(Array.isArray(record?.failed) && Number.isFinite(at), 'pass-record: triesAgain: PRE: a record and a time');
  const due = record.failed.length > 0 && (record.tries < TRIES || at - record.at >= RETRY_AFTER_MS);
  assert(!due || record.failed.length > 0, 'pass-record: triesAgain: POST: only a pass that left something undone');
  return due;
}

/**
 * Writes `value` as JSON in one step: a reader meets the old file or the new one.
 * PRE: `file` is a non-empty string. Checked.
 * POST: `file` is there. Checked.
 */
function writeWhole(file, value) {
  assert(typeof file === 'string' && file !== '', 'pass-record: writeWhole: PRE: the file is a non-empty string');
  writeFileSync(`${file}.new`, JSON.stringify(value));
  renameSync(`${file}.new`, file);
  assert(existsSync(file), `pass-record: writeWhole: POST: ${file} is written`);
}

/**
 * Writes what a pass read, before its generators run: `inputs` (inputsNow, taken before it), the files it met while it
 * read (`noted`), and the store's layers as it left them. It is no record until settlePass says how the pass ended.
 * `last` is the record of the pass before, when nothing changed since and it is tried again.
 * PRE: `file` is a non-empty string; `store` an array of paths. Checked.
 * POST: `file` holds it, and readRecord answers null for it. Checked.
 */
export function writePending(file, { inputs, noted, store, last = null }) {
  assert(typeof file === 'string' && file !== '' && Array.isArray(store), 'pass-record: writePending: PRE: a file and the paths of the store');
  const layers = Object.fromEntries(store.map((path) => [path, stampOf(path)]));
  writeWhole(file, { format: RECORD_FORMAT, ...inputs, noted, store: layers, tries: (last?.tries ?? 0) + 1, at: Date.now() });
  assert(readRecord(file) === null, 'pass-record: writePending: POST: a pending record is no record');
}

/**
 * The pass whose pending record is in `pending` is over: `failed` names the steps that did not end well (none is a pass
 * that did everything). The bundles the generators left are added and it becomes the record in `file`.
 * PRE: `pending` was written by writePending; `failed` is an array of strings. Checked.
 * POST: readRecord(file) answers it, and `pending` is gone. Checked.
 */
export function settlePass({ pending, file, failed }) {
  assert(Array.isArray(failed) && failed.every((f) => typeof f === 'string'), 'pass-record: settlePass: PRE: failed is an array of strings');
  const p = JSON.parse(readFileSync(pending, 'utf8'));
  assert(p?.format === RECORD_FORMAT, `pass-record: settlePass: PRE: ${basename(pending)} is a pending record`);
  writeWhole(file, { ...p, failed, made: madeNow(p.settings.MODGUI_DIR) });
  rmSync(pending, { force: true });
  assert(readRecord(file) !== null, `pass-record: settlePass: POST: ${file} is a record`);
}

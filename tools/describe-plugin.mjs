// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/*
 * describe-plugin.mjs — `omx-panel describe --plugin <target> [--descriptor <file>] [--sha256 <hex>] --store`
 * (docs/descriptions-store.md section 6, lane 3): one plugin, inferred once, the layer by uid.
 *
 * The store first: `omx-panel-db identify` says the key (the digest of the binary, plugin-db's `elf-load/1`; the format;
 * the URI or CLAP id) and the plugin's source as installed, and brings an entry an older version kept for the same file
 * under that key; `omx-panel-db get` is asked for the entry, and one any layer holds is printed and nothing is written. Else the descriptor (the
 * one given, else omx-modgui-sync's order: the installed declaration, the newest in DESCRIPTOR_DIRS,
 * `plugin-hostd-probe describe`), the LV2 groups the complement infers (`verdictOf`), the description derived over them,
 * the entry `put` into the layer of the effective uid, and the key read back and printed. One plugin, never a scan. Node
 * has no SQLite at this package's floor, so the store is reached through its command, one call per step.
 */
import { spawnSync } from 'node:child_process';
import { clapAddressParts } from '@openmixer/plugin-hostd-protocol/identity';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runError } from './child-run.mjs';
import { readPluginPorts } from './group-infer.mjs';
import { describeStored } from './describe.mjs';
import { defaultPathList, descriptorDirs } from './search-paths.mjs';
import { binaryOf, installedBundles, pluginTriples, readInstalledBundle, Refusal, verdictOf } from './lv2-complement.mjs';
import { entryOf, RULE_OF_WORD, withStoredGroups } from './store-entry.mjs';
import { addressFormats, installedDescriptorFiles } from './vocabulary.mjs';

/**
 * The LV2 search list when LV2_PATH is unset: plugin-hostd-protocol's declared one (domain search-paths), the one every
 * reader reads.
 * PRE: none (any environment; an unset HOME leaves the `~` folders out).
 * POST: defaultPathList('lv2', env): a ':' list, or an Error naming the domain file.
 */
export const lv2DefaultPath = (env = process.env) => {
  const list = defaultPathList('lv2', env);
  if (typeof list !== 'string') throw new TypeError('lv2DefaultPath: the default LV2 search list is a string');
  return list;
};
/** How long `plugin-hostd-probe describe` may take, as omx-modgui-sync gives it. */
const PROBE_TIMEOUT_MS = 30000;

/** A failure the command reports and exits 1 on; `reason` is `no-descriptor` when nothing could be derived from. */
export class PluginRefusal extends Error {
  /**
   * PRE: `message` is what the command prints. Checked: a TypeError otherwise.
   * POST: none (`reason` as given, no digest known).
   */
  constructor(message, reason = 'store') {
    if (typeof message !== 'string' || message === '') throw new TypeError('PluginRefusal: message is what the command prints');
    super(message);
    this.reason = reason;
    /** @type {string | undefined} the digest of the plugin's binary, when it was known before the failure */
    this.sha256 = undefined;
  }
}

/** `omx-panel <version>`: the made_by of an entry this package derives (package.json beside tools/, or two up in dist). */
export function madeBy() {
  const here = dirname(fileURLToPath(import.meta.url));
  const file = ['..', '../..'].map((up) => join(here, up, 'package.json')).find(existsSync);
  return `omx-panel ${file ? JSON.parse(readFileSync(file, 'utf8')).version : 'unknown'}`;
}

/**
 * `lv2:<uri>` or `clap:<path>#<id>`, the form `plugin-hostd-probe describe` takes; null for anything else. A CLAP
 * address is read by plugin-hostd-protocol's codec (clapAddressParts): the path decoded, the id after the last '#'.
 *
 * PRE: none (any value: a target that is not a describe target is answered null, never thrown).
 * POST: `{ format: 'lv2', uri }` for `lv2:` and a non-empty URI; `{ format: 'clap', path, uri }` for a CLAP address
 * naming an id, `path` decoded and `uri` the id; null for anything else (a non-string, a bare `lv2:`, a key, an address
 * with no id).
 */
export function parseTarget(target) {
  if (typeof target !== 'string') return null;
  let t = null;
  if (target.startsWith('lv2:') && target.length > 4) t = { format: 'lv2', uri: target.slice(4) };
  else {
    const parts = clapAddressParts(target);
    if (parts?.id !== undefined) t = { format: 'clap', path: parts.path, uri: parts.id };
  }
  if (t !== null && (typeof t.uri !== 'string' || (t.format === 'clap' && typeof t.path !== 'string'))) {
    throw new Error(`parseTarget: ${target} was read as no whole target: ${JSON.stringify(t)}`);
  }
  return t;
}

/**
 * The store command, run once; its stdout, or a refusal carrying its own code and text.
 * PRE: `args` is the command's argument list, its first the subcommand; `omx-panel-db` is on PATH, else a PluginRefusal.
 * POST: the command's stdout when it exited 0; a PluginRefusal carrying its stderr when it ran and failed, also when it
 * failed before it read its whole `input`.
 */
export function storeCommand(args, { input, env } = {}) {
  if (!Array.isArray(args) || args.length === 0) throw new PluginRefusal('omx-panel-db: no subcommand given');
  const r = spawnSync('omx-panel-db', args, { encoding: 'utf8', input, env, maxBuffer: 64 << 20 });
  const error = runError(r);
  if (error?.code === 'ENOENT') throw new PluginRefusal('omx-panel-db is not on PATH: install omx-panel-db');
  if (error) throw new PluginRefusal(`omx-panel-db ${args[0]}: ${error.message}`);
  if (r.status !== 0) throw new PluginRefusal(r.stderr.trim() || `omx-panel-db ${args[0]} exited ${r.status}`);
  return r.stdout;
}

/**
 * The digest each binary is keyed by, in the store as in plugin-qualification-db and plugin-hostd: plugin-db's own
 * calculation (`elf-load/1`), reached through `omx-panel-db digest`, one start for all the files.
 * PRE: `files` is an array of paths. Checked: a TypeError otherwise.
 * POST: one digest a file, in their order: 64 lowercase hex digits, or null for a file that cannot be read or is no whole
 * binary. Checked.
 * @param {string[]} files
 * @param {{ env?: NodeJS.ProcessEnv }} [o]
 * @returns {(string | null)[]}
 */
export function binaryDigests(files, { env = process.env } = {}) {
  if (!Array.isArray(files) || !files.every((f) => typeof f === 'string' && f !== '')) throw new TypeError('binaryDigests: files is an array of paths');
  if (files.length === 0) return [];
  const out = storeCommand(['digest', ...files], { env }).split('\n').slice(0, -1).map((line) => (line === '-' ? null : line));
  if (out.length !== files.length || !out.every((d) => d === null || /^[0-9a-f]{64}$/.test(d))) throw new Error(`binaryDigests: omx-panel-db digest answered no digest for each of ${files.length} files`);
  return out;
}

/** The installed bundle declaring `uri`, the first on the search list. */
export function bundleOf(uri, lv2Path) {
  for (const dir of installedBundles(lv2Path)) {
    let b;
    try {
      b = readInstalledBundle(dir);
    } catch {
      continue; // a bundle the reader refuses is not this plugin's answer
    }
    if (b?.plugins.includes(uri)) return b;
  }
  throw new PluginRefusal(`lv2:${uri} is declared by no bundle on the LV2 search list ${lv2Path}`);
}

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};
/**
 * Whether descriptor `d` is of the plugin `t`: an LV2 URI by any declaration naming it (omx-modgui-sync's rule; with
 * `declaration`, a declaration of any format of plugin-db's PLUGIN_DB_ADDRESS_FORMATS, vocabulary.addressFormats), a
 * CLAP id by a CLAP descriptor.
 * PRE: `t` names the plugin by `format` and `uri`, both strings. Checked: a TypeError otherwise. `d` is anything read
 * from a descriptor file: a value that is no descriptor is of no plugin.
 * POST: true or false, never another value. Checked.
 */
const names = (d, t, { declaration = false } = {}) => {
  if (typeof t?.format !== 'string' || typeof t?.uri !== 'string') throw new TypeError('describe-plugin names: the plugin is named by a format and a uri');
  const p = d?.plugin;
  const match = !p || !Array.isArray(d.controls) ? false
    : t.format === 'clap' ? p.format === 'clap' && p.id === t.uri
    : (declaration ? addressFormats() : ['lv2']).includes(p.format) && (p.uri ?? (p.format === 'lv2' ? p.id : undefined)) === t.uri;
  if (typeof match !== 'boolean') throw new Error('describe-plugin names: the answer is yes or no');
  return match;
};

/**
 * The plugin's descriptor and the file it was read from: the one given, else the installed declaration, else the newest
 * of DESCRIPTOR_DIRS, else one `plugin-hostd-probe describe` makes (kept in a file the caller removes).
 */
function findDescriptor(t, target, given, env) {
  if (given) {
    const d = readJson(given);
    if (!d) throw new PluginRefusal(`the descriptor ${given} cannot be read as JSON`);
    return { descriptor: d, file: given };
  }
  for (const file of installedDescriptorFiles()) {
    const d = readJson(file);
    if (names(d, t, { declaration: true })) return { descriptor: d, file };
  }
  let newest = null;
  for (const dir of descriptorDirs(env)) {
    let files;
    try {
      files = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => join(dir, f));
    } catch {
      continue;
    }
    for (const file of files) {
      const d = readJson(file);
      if (!names(d, t)) continue;
      const mtime = statSync(file).mtimeMs;
      if (!newest || mtime > newest.mtime) newest = { descriptor: d, file, mtime };
    }
  }
  if (newest) return { descriptor: newest.descriptor, file: newest.file };
  const r = spawnSync('plugin-hostd-probe', ['describe', target], { encoding: 'utf8', env, timeout: PROBE_TIMEOUT_MS, maxBuffer: 64 << 20 });
  const d = r.status === 0 ? (() => { try { return JSON.parse(r.stdout); } catch { return null; } })() : null;
  if (d && Array.isArray(d.controls)) {
    const dir = mkdtempSync(join(tmpdir(), 'omx-panel-describe-'));
    const file = join(dir, 'descriptor.json');
    writeFileSync(file, r.stdout);
    return { descriptor: d, file, scratch: dir };
  }
  throw new PluginRefusal(`${target}: no descriptor: none given, none installed, none in ${descriptorDirs(env).join(':')}, and plugin-hostd-probe ${r.error?.code === 'ENOENT' ? 'is not on PATH' : 'made none'}`, 'no-descriptor');
}

/**
 * One plugin's entry, derived (docs/descriptions-store.md 3.4): an LV2 plugin's descriptor takes the complement's
 * verdict over its bundle as its controls' groups, then `describeStored`, then the store's codec. The one derivation of
 * every producer: `describe --plugin --store`, the pass and the base builder.
 */
export function deriveEntry({ descriptor, where, bundle, uri, source, rules, madeBy: made }) {
  const verdict = bundle ? verdictOf(bundle, uri) : null;
  const derived = describeStored(withStoredGroups(descriptor, verdict), { where });
  return entryOf({ derived, verdict, source, rules, madeBy: made });
}

/**
 * One plugin's entry, and whether this call made it: `answer`, the `get` answer's text as the store printed it;
 * `derived`, false for an entry a layer held and true for one this call derived and wrote; `sha256`, the digest it is
 * keyed by; and `carried`, true when this call brought a person's edit from the key an older version gave the same file.
 * Throws a PluginRefusal for what the command reports, with the digest in its `sha256` when it was known.
 * `bundle` is the installed bundle of an LV2 target when the caller has read it (the complement), else it is found;
 * `derive` false only reads (a PluginRefusal `no-entry` when no layer holds the key): a dry run writes no entry, and
 * brings none under another key.
 * PRE: `target` is a plugin target (`lv2:<uri>` or `clap:<path>#<id>`); `sha256`, when given, is 64 lowercase hex digits.
 * Checked: a PluginRefusal naming the argument otherwise.
 * POST: `{ answer, derived, sha256, carried }`; or a PluginRefusal for what the command reports.
 * @param {{ target: string, descriptor?: string, sha256?: string, madeBy?: string, env?: NodeJS.ProcessEnv, bundle?: any, derive?: boolean }} o
 */
export function entryFor({ target, descriptor: given, sha256, madeBy: made = madeBy(), env = process.env, bundle: read, derive = true }) {
  const t = parseTarget(target);
  if (!t) throw new PluginRefusal(`${target} is no plugin target: lv2:<uri> or clap:<path>#<id>`);
  if (sha256 !== undefined && !/^[0-9a-f]{64}$/.test(sha256)) throw new PluginRefusal(`--sha256 ${sha256} is not 64 lowercase hex digits`);
  let bundle, found, digest;
  const scratch = [];
  try {
    if (t.format === 'lv2') {
      bundle = read ?? bundleOf(t.uri, env.LV2_PATH || lv2DefaultPath(env));
      t.binary = fileURLToPath(binaryOf(bundle, t.uri));
      t.input = bundle.dir;
    } else {
      // a CLAP entry's source is the descriptor it is derived from, so it is found before the store is asked
      found = findDescriptor(t, target, given, env);
      if (found.scratch) scratch.push(found.scratch);
      t.binary = t.path;
      t.input = found.file;
    }
    const { sha256: stated, source, rules, carried } = JSON.parse(storeCommand(['identify', '--format', t.format, '--uri', t.uri, '--binary', t.binary, '--path', t.input,
      ...(sha256 === undefined ? [] : ['--sha256', sha256]), ...(derive ? ['--carry'] : [])], { env }));
    digest = stated;
    const key = ['--sha256', digest, '--format', t.format, '--uri', t.uri];
    const get = () => storeCommand(['get', ...key, '--source', source, '--json'], { env });
    const held = get();
    if (held.trim() !== 'null') return { answer: held, derived: false, sha256: digest, carried };
    if (!derive) throw new PluginRefusal(`${target}: no layer holds an entry`, 'no-entry');

    found ??= findDescriptor(t, target, given, env);
    if (found.scratch && !scratch.includes(found.scratch)) scratch.push(found.scratch);
    const entry = deriveEntry({ descriptor: found.descriptor, where: found.file, bundle, uri: t.uri, source, rules, madeBy: made });
    storeCommand(['put', ...key], { input: JSON.stringify(entry), env });
    return { answer: get(), derived: true, sha256: digest, carried };
  } catch (e) {
    if (e instanceof PluginRefusal) e.sha256 = digest;
    throw e;
  } finally {
    for (const d of scratch) rmSync(d, { recursive: true, force: true });
  }
}

/**
 * The call `omx-panel describe --plugin` makes: entryFor's answer alone.
 * PRE: none of its own: entryFor checks the call.
 * POST: the `get` answer's text; or a PluginRefusal for what the command reports. Checked.
 * @param {Parameters<typeof entryFor>[0]} o
 */
export function describePlugin(o) {
  const { answer } = entryFor(o);
  if (typeof answer !== 'string') throw new Error(`describePlugin: ${o.target}: POST: the answer is no text`);
  return answer;
}

/**
 * The complement's verdicts from the store (docs/descriptions-store.md 6, lane 4): a function of an installed bundle and
 * a plugin's URI giving the verdict the store holds for it (derived and written first when no layer holds it), or null
 * when there is no store: no `omx-panel-db` on PATH, or no base (`panel-store.absent`). A plugin with no descriptor has
 * no entry: `onNoEntry(uri, message)` is told and the rules infer it. Any other refusal of the store is a Refusal
 * `store-refused` for the bundle.
 * `derive` false reads only (a dry run or a check), and a key no layer holds is inferred.
 * PRE: `onNoEntry` is a function (else a Refusal `store-refused`); the store, when present, answers `omx-panel-db check`.
 * POST: null with no store; else a function of (bundle, uri) answering the stored verdict, a Refusal for any other refusal.
 * @param {{ env?: NodeJS.ProcessEnv, onNoEntry?: (uri: string, message: string) => void, derive?: boolean }} [o]
 */
export function storeVerdicts({ env = process.env, onNoEntry = () => {}, derive = true } = {}) {
  if (typeof onNoEntry !== 'function') throw new Refusal('store-refused', 'storeVerdicts: onNoEntry is not a function');
  const r = spawnSync('omx-panel-db', ['check'], { encoding: 'utf8', env });
  if (r.error?.code === 'ENOENT' || (r.status !== 0 && r.stderr.startsWith('panel-store.absent'))) return null;
  const made = madeBy();
  return (bundle, uri) => {
    let answer;
    try {
      answer = JSON.parse(describePlugin({ target: `lv2:${uri}`, bundle, env, madeBy: made, derive }));
    } catch (e) {
      if (!(e instanceof PluginRefusal)) throw e;
      if (e.reason !== 'no-descriptor' && e.reason !== 'no-entry') throw new Refusal('store-refused', `${uri}: ${e.message}`);
      onNoEntry(uri, e.message);
      return verdictOf(bundle, uri);
    }
    return verdictOfEntry(answer, bundle, uri);
  };
}

/** The complement's form of a stored verdict: a declared group keeps the plugin's own node, the pg:group its ports state. */
export function verdictOfEntry(answer, bundle, uri) {
  if (!answer.group_outcome) throw new Refusal('store-refused', `${uri}: the stored entry holds no port-group verdict`);
  const ports = new Map(readPluginPorts(pluginTriples(bundle, uri), uri).ports.map((p) => [p.symbol, p]));
  const groups = answer.groups.map((g) => {
    const out = { symbol: g.symbol, name: g.name, displayPriority: g.display_priority, ports: [...g.ports], rule: RULE_OF_WORD.get(g.rule) };
    if (!g.declared) return out;
    const node = ports.get(g.ports[0])?.group;
    if (node === undefined) throw new Refusal('store-refused', `${uri}: the stored group ${g.symbol} is declared, but its port ${g.ports[0]} states no pg:group`);
    return { ...out, node };
  });
  return answer.group_outcome === 'grouped' ? { outcome: answer.group_outcome, groups } : { outcome: answer.group_outcome, reason: answer.group_reason };
}

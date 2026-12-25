// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/*
 * describe-plugin.mjs — `omx-panel describe --plugin <target> [--descriptor <file>] [--sha256 <hex>] --store`
 * (docs/descriptions-store.md section 6, lane 3): one plugin, inferred once, the layer by uid.
 *
 * The store first: the key (the binary's SHA-256, the format, the URI or CLAP id) and the plugin's source as installed
 * are asked of `omx-panel-db get`; an entry any layer holds is printed and nothing is written. Else the descriptor (the
 * one given, else omx-modgui-sync's order: the installed declaration, the newest in DESCRIPTOR_DIRS,
 * `plugin-hostd-probe describe`), the LV2 groups the complement infers (`verdictOf`), the description derived over them,
 * the entry `put` into the layer of the effective uid, and the key read back and printed. One plugin, never a scan. Node
 * has no SQLite at this package's floor, so the store is reached through its command, one call per step.
 */
import { spawnSync } from 'node:child_process';
import { clapAddressParts } from '@openmixer/plugin-hostd-protocol/identity';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runError } from './child-run.mjs';
import { readPluginPorts } from './group-infer.mjs';
import { describeStored } from './describe.mjs';
import { defaultPathList } from './search-paths.mjs';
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
  constructor(message, reason = 'store') {
    super(message);
    this.reason = reason;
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

const sha256Of = (file) => {
  try {
    return createHash('sha256').update(readFileSync(file)).digest('hex');
  } catch (e) {
    throw new PluginRefusal(`the binary ${file} cannot be read to make its key: ${e.code ?? e.message}`);
  }
};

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

/** The scanned descriptor directories: DESCRIPTOR_DIRS, else omx-modgui-sync's place for the effective uid. */
function descriptorDirs(env) {
  if (env.DESCRIPTOR_DIRS) return env.DESCRIPTOR_DIRS.split(':').filter(Boolean);
  if (process.geteuid?.() === 0) return ['/var/lib/omx/descriptors'];
  return [join(env.XDG_DATA_HOME || join(env.HOME ?? '', '.local', 'share'), 'omx', 'descriptors')];
}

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
 * The call. Returns the `get` answer's text, as the store printed it: the entry any layer held, or the one this call
 * derived and wrote. Throws a PluginRefusal for what the command reports.
 * `bundle` is the installed bundle of an LV2 target when the caller has read it (the complement), else it is found;
 * `derive` false only reads (a PluginRefusal `no-entry` when no layer holds the key): a dry run writes no entry.
 * PRE: `target` is a plugin target (`lv2:<uri>` or `clap:<path>#<id>`); `sha256`, when given, is 64 lowercase hex digits.
 * Checked: a PluginRefusal naming the argument otherwise.
 * POST: the `get` answer's text; or a PluginRefusal for what the command reports.
 * @param {{ target: string, descriptor?: string, sha256?: string, madeBy?: string, env?: NodeJS.ProcessEnv, bundle?: any }} o
 */
export function describePlugin({ target, descriptor: given, sha256, madeBy: made = madeBy(), env = process.env, bundle: read, derive = true }) {
  const t = parseTarget(target);
  if (!t) throw new PluginRefusal(`${target} is no plugin target: lv2:<uri> or clap:<path>#<id>`);
  if (sha256 !== undefined && !/^[0-9a-f]{64}$/.test(sha256)) throw new PluginRefusal(`--sha256 ${sha256} is not 64 lowercase hex digits`);
  let bundle, found;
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
    const key = ['--sha256', sha256 ?? sha256Of(t.binary), '--format', t.format, '--uri', t.uri];
    const source = storeCommand(['source', '--format', t.format, '--path', t.input], { env }).trim();
    const get = () => storeCommand(['get', ...key, '--source', source, '--json'], { env });
    const held = get();
    if (held.trim() !== 'null') return held;
    if (!derive) throw new PluginRefusal(`${target}: no layer holds an entry`, 'no-entry');

    found ??= findDescriptor(t, target, given, env);
    if (found.scratch && !scratch.includes(found.scratch)) scratch.push(found.scratch);
    const entry = deriveEntry({ descriptor: found.descriptor, where: found.file, bundle, uri: t.uri, source, rules: Number(storeCommand(['rules'], { env }).trim()), madeBy: made });
    storeCommand(['put', ...key], { input: JSON.stringify(entry), env });
    return get();
  } finally {
    for (const d of scratch) rmSync(d, { recursive: true, force: true });
  }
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

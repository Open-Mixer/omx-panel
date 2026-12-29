#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/*
 * lv2-complement.mjs — the complement bundle writer (docs/lv2-complement.md; plugin-hostd#218, lane G2). For an
 * installed LV2 bundle holding a plugin whose groups tools/group-infer.mjs infers (`grouped`), it writes a bundle
 * that REPLACES the installed one in lilv: the installed TTL restated statement for statement as the Turtle reader
 * (tools/turtle-read.mjs) reads it, never retyped; lv2:binary the link to the installed library; lv2:minorVersion kept and
 * lv2:microVersion one above what is installed, so lilv's duplicate rule loads ours; the inferred group nodes (lv2:symbol,
 * lv2:name, lv2:displayPriority) and pg:group on each port, by port symbol. A marker file, `.omx-complement-sync`, in
 * the bundle names the installed bundle, the content hash and every plugin's versions: a second run over the same
 * installed files writes nothing, and deleting the bundle is the whole removal: the sync deletes a bundle of ours whose
 * installed bundle is gone, changed into one it refuses, or needs no groups now (lane G3).
 *
 * The unit is the installed BUNDLE, not the plugin: lilv drops the whole old bundle when one of its plugins is
 * replaced ("Dropping old bundle"), so a bundle with several plugins (Calf's, LSP's, MDA's) is restated whole, every
 * plugin bumped, and the groups go to the grouped ones only.
 *
 * Nothing is written for a bundle none of whose plugins is `grouped` (`nothing-to-do`, `no-confident-grouping`), and
 * the installed files are never written. A bundle the restatement cannot carry is refused with a reason, never
 * written: TTL the reader cannot parse, a version at lilv's ceiling (an int) or not an integer, more than one
 * version, binary or bundle for a plugin URI, a dynamic manifest, a data file outside the bundle, a generated group
 * node that would merge into a node already stated or into another plugin's (group-iri-collision).
 *
 *   node tools/lv2-complement.mjs --out <dir> [--lv2-path <a:b:...>] [--state <dir>] [--only <bundle.lv2>]...
 *                                 [--remove] [--dry-run | --check] [--verbose] [--log-prefix <name>]
 *
 * --only does the work for that bundle alone: its name (foo.lv2, looked for in each folder of the search list) or its
 * path. No other bundle is planned, written or removed.
 *
 * One line per bundle written, replaced, removed, refused or skipped (and with --verbose one per plugin, its verdict),
 * and a summary; exit 0 when the run finished (whatever it refused), 1 when it could not start, 2 on usage. A bundle of
 * ours (named omx-complement-*, holding the marker) that is no longer wanted is removed, with the reason; nothing
 * unmarked is ever removed. --remove writes no bundle and removes every one of ours (what omx-panel-sync runs, while
 * plugin-hostd's pins and records do not follow a plugin into the bundle that replaces its own). --dry-run writes and
 * removes nothing and says what it would; --check also writes nothing and exits 3 when a bundle of ours is stale (the
 * run would remove it) or out of date (it would write it again).
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inferGroups, readModguiLayout, readPluginPorts, OUTCOME } from './group-infer.mjs';
import { controlsOfLv2, inferGroupModel, instanceGroups } from './group-model.mjs';
import { parseTurtle } from './turtle-read.mjs';
import { isMain } from '@openmixer/omx-contract/entry';

const RDF = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
const RDFS = 'http://www.w3.org/2000/01/rdf-schema#';
const LV2 = 'http://lv2plug.in/ns/lv2core#';
const PG = 'http://lv2plug.in/ns/ext/port-groups#';
const XSD = 'http://www.w3.org/2001/XMLSchema#';
const DMAN = 'http://lv2plug.in/ns/ext/dynmanifest#';

/** The marker in every bundle this writer makes, named after the command that runs it (omx-modgui-sync's model). */
export const MARKER = '.omx-complement-sync';
/** Every bundle this writer makes is omx-complement-<installed bundle's name>.lv2. */
export const PREFIX = 'omx-complement-';
/** lilv reads lv2:minorVersion and lv2:microVersion with atoi into an int: a bump past this overflows. */
export const VERSION_CEILING = 2147483647;

const TOOLS = dirname(fileURLToPath(import.meta.url));

/** A bundle the restatement cannot carry: `reason` is the code, `detail` names the file or the plugin. */
export class Refusal extends Error {
  constructor(reason, detail) {
    super(`${reason}: ${detail}`);
    this.reason = reason;
    this.detail = detail;
  }
}

/** The writer's identity in a marker: a hash of the modules that decide what is written. A changed rule rewrites. */
export function writerId() {
  const h = createHash('sha256');
  for (const f of ['lv2-complement.mjs', 'group-infer.mjs', 'group-model.mjs', 'turtle-read.mjs']) h.update(f).update('\0').update(readFileSync(join(TOOLS, f))).update('\0');
  return h.digest('hex');
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const termKey = (t) => (t.t === 'bnode' ? `_:${t.v}` : t.v);
const isType = (t, cls) => t.p.v === `${RDF}type` && t.o.t === 'iri' && t.o.v === cls;

// ---------------------------------------------------------------------------------------------------------------
// Reading an installed bundle as lilv does: manifest.ttl, the plugins it types lv2:Plugin, and each plugin's
// rdfs:seeAlso files (lilv's load_plugin_model reads exactly these).

/**
 * @typedef {{ name: string, path: string, url: string, bytes: Buffer, triples: { s: any, p: any, o: any }[] }} TtlFile
 * @typedef {{ dir: string, url: string, files: Map<string, TtlFile>, plugins: string[], seeAlso: Map<string, string[]>,
 *   hash: string, dynamic: boolean }} InstalledBundle
 */

/**
 * Read the manifest of the installed bundle at `dir` alone: the plugins it declares, whether it is dynamic, and the
 * reader `read` that `readInstalledBundle` goes on with. The manifest is small; the plugin data files it names
 * (`rdfs:seeAlso`) are the bulk of a bundle, and a pass that needs only what the manifest declares (which plugin is
 * declared where) reads nothing else.
 * PRE: `dir` names a directory (a non-empty string), or a TypeError.
 * POST: null with no manifest.ttl; else the manifest is in `files` and `plugins` is sorted, each once. A manifest the
 * reader cannot parse is a Refusal.
 * @returns {{ dir: string, url: string, files: Map<string, TtlFile>, read: (name: string) => void, manifest: TtlFile,
 *   plugins: string[], dynamic: boolean } | null}
 */
export function readManifest(dir) {
  if (typeof dir !== 'string' || dir === '') throw new TypeError('readManifest: PRE: dir names a directory');
  dir = resolve(dir);
  const url = pathToFileURL(`${dir}/`).href;
  if (!existsSync(join(dir, 'manifest.ttl'))) return null;
  /** @type {Map<string, TtlFile>} */
  const files = new Map();
  const read = (name) => {
    const path = join(dir, name);
    let bytes;
    try {
      bytes = readFileSync(path);
    } catch (e) {
      throw new Refusal('ttl-missing', `${path}: ${e.code ?? e.message}`);
    }
    let triples;
    try {
      triples = parseTurtle(bytes.toString('utf8'), pathToFileURL(path).href);
    } catch (e) {
      throw new Refusal('ttl-unreadable', `${path}: ${e.message}`);
    }
    files.set(name, { name, path, url: pathToFileURL(path).href, bytes, triples });
  };
  read('manifest.ttl');
  const manifest = /** @type {TtlFile} */ (files.get('manifest.ttl'));
  const plugins = [...new Set(manifest.triples.filter((t) => t.s.t === 'iri' && isType(t, `${LV2}Plugin`)).map((t) => t.s.v))].sort();
  const dynamic = manifest.triples.some((t) => isType(t, `${DMAN}DynManifest`));
  if (!manifest) throw new Error('readManifest: POST: the manifest is in files');
  return { dir, url, files, read, manifest, plugins, dynamic };
}

/**
 * Read the installed bundle at `dir`: its manifest and every plugin data file it names, parsed. A bundle is the unit a caller holds: a pass over the installed set reads one, uses it, and lets it go
 * (the set's TTL parsed is ~10 bytes of heap per TTL byte; a Pi's list holds ~135 MB of it, #325).
 * `only`, a plugin URI, narrows the read to what one plugin's description uses: the manifest and the files that plugin
 * names with `rdfs:seeAlso`. The other plugins of the bundle are declared (`plugins`) but their data files are not read:
 * a bundle can hold plugin files of megabytes (presets) that the description of one plugin never looks at.
 * PRE: `dir` names a directory (a non-empty string), or a TypeError. `only`, when given, is a non-empty string, or a
 * TypeError.
 * POST: null for a directory with no manifest.ttl; else every plugin has its `seeAlso` list (without `only`) or the
 * plugin `only` has (with it; `pluginTriples` of another plugin then holds the manifest alone, and `hash` covers the files
 * read, so it is no stamp for the whole bundle: a complement never reads with `only`). TTL the reader cannot parse, a
 * plugin data file outside the bundle, or one named with a malformed percent escape, is a Refusal, and nothing else is thrown
 * for the content of a bundle (an unreadable or directory manifest.ttl is a Refusal of readManifest).
 * @param {string} dir
 * @param {{ only?: string }} [options]
 * @returns {InstalledBundle | null}
 */
export function readInstalledBundle(dir, { only } = {}) {
  if (typeof dir !== 'string' || dir === '') throw new TypeError('readInstalledBundle: PRE: dir names a directory');
  const m = readManifest(dir);
  if (!m) return null;
  const bundle = completeBundle(m, { only });
  if (!bundle.files.has('manifest.ttl')) throw new Error('readInstalledBundle: POST: the manifest is in files');
  return bundle;
}

/**
 * The bundle of a manifest `readManifest` has read, with the plugin data files it names read too (see `readInstalledBundle`:
 * this is its second half, for a caller that has read the manifest to decide whether the bundle is the one it wants).
 * PRE: `m` is what `readManifest` answered (not null). `only`, when given, is a non-empty string. Checked: a TypeError.
 * POST: as `readInstalledBundle`.
 * @param {NonNullable<ReturnType<typeof readManifest>>} m
 * @param {{ only?: string }} [options]
 * @returns {InstalledBundle}
 */
export function completeBundle(m, { only } = {}) {
  if (!m || typeof m.dir !== 'string') throw new TypeError('completeBundle: PRE: m is what readManifest answered');
  if (only !== undefined && (typeof only !== 'string' || only === '')) throw new TypeError('completeBundle: PRE: only is a plugin URI');
  const { url, files, read, manifest, plugins, dynamic, dir } = m;
  const seeAlso = new Map();
  for (const uri of plugins) {
    if (only !== undefined && uri !== only) continue;
    const names = [];
    for (const t of manifest.triples) {
      if (t.s.t !== 'iri' || t.s.v !== uri || t.p.v !== `${RDFS}seeAlso` || t.o.t !== 'iri') continue;
      if (!t.o.v.startsWith(url)) throw new Refusal('data-outside-bundle', `${uri}: rdfs:seeAlso ${t.o.v} is not in ${dir}`);
      let name;
      try {
        name = decodeURIComponent(t.o.v.slice(url.length));
      } catch {
        throw new Refusal('data-outside-bundle', `${uri}: rdfs:seeAlso ${t.o.v} is no whole file name`);
      }
      if (name === '' || name.split('/').includes('..')) throw new Refusal('data-outside-bundle', `${uri}: rdfs:seeAlso ${t.o.v}`);
      if (!files.has(name)) read(name);
      if (!names.includes(name)) names.push(name);
    }
    seeAlso.set(uri, names);
  }
  if (seeAlso.size !== (only === undefined ? plugins.length : Number(plugins.includes(only)))) throw new Error('completeBundle: POST: every plugin read has its seeAlso list');
  const h = createHash('sha256');
  for (const name of [...files.keys()].sort()) h.update(name).update('\0').update(/** @type {TtlFile} */ (files.get(name)).bytes).update('\0');
  return { dir, url, files, plugins, seeAlso, hash: h.digest('hex'), dynamic };
}

/**
 * The installed bundle declaring `uri`, the first on the search list, read for that one plugin: each bundle's manifest.ttl
 * alone is read to find which bundle types `uri` lv2:Plugin, and only that bundle's data files for `uri` after it. The
 * set's data files (presets in megabytes among them) are never read: on a Pi of ~600 bundles the whole read passed 1 GB.
 * A bundle with no manifest, or one the reader refuses (a manifest it cannot parse, or `uri`'s own data file missing,
 * unparsable or outside the bundle), is skipped, and the search goes on.
 * PRE: `uri` a non-empty string and `lv2Path` a ':' list, or a TypeError.
 * POST: the bundle read with `only: uri` (see `readInstalledBundle`), or null when no bundle on the list declares `uri`.
 * @param {string} uri
 * @param {string} lv2Path
 * @returns {InstalledBundle | null}
 */
export function bundleDeclaring(uri, lv2Path) {
  if (typeof uri !== 'string' || uri === '' || typeof lv2Path !== 'string') throw new TypeError('bundleDeclaring: PRE: a plugin URI and a search list');
  for (const dir of installedBundles(lv2Path)) {
    try {
      const m = readManifest(dir);
      if (m?.plugins.includes(uri)) return completeBundle(m, { only: uri });
    } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      // a bundle the reader refuses is not this plugin's answer
    }
  }
  return null;
}

/** The triples lilv holds for `uri`: the manifest and its seeAlso files, each file's blank nodes local to it. */
export function pluginTriples(bundle, uri) {
  const out = [];
  for (const name of ['manifest.ttl', ...(bundle.seeAlso.get(uri) ?? [])]) {
    const f = /** @type {TtlFile} */ (bundle.files.get(name));
    const local = (t) => (t.t === 'bnode' ? { t: 'bnode', v: `${name}#${t.v}` } : t);
    for (const t of f.triples) out.push({ s: local(t.s), p: t.p, o: local(t.o) });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Planning: the verdict per plugin, the versions, and whether the bundle is written or refused.

/** Every value the plugin states for predicate `p` in the files lilv reads for it, each once. */
function statedValues(bundle, uri, p) {
  const vs = new Set();
  for (const name of ['manifest.ttl', ...(bundle.seeAlso.get(uri) ?? [])]) {
    for (const t of /** @type {TtlFile} */ (bundle.files.get(name)).triples) if (t.s.t === 'iri' && t.s.v === uri && t.p.v === p) vs.add(t.o.t === 'lit' ? t.o.v : termKey(t.o));
  }
  return [...vs];
}

/** lilv's reading of a plugin's version: both values present, else 0.0 (lilv/src/world.c get_version). */
function versionOf(bundle, uri) {
  const values = (p) => statedValues(bundle, uri, p);
  const read = (field) => {
    const vs = values(`${LV2}${field}`);
    if (vs.length > 1) throw new Refusal('version-ambiguous', `${uri} states lv2:${field} ${vs.join(' and ')}`);
    if (vs.length === 0) return undefined;
    if (!/^[+-]?\d+$/.test(vs[0])) throw new Refusal('version-unreadable', `${uri}: lv2:${field} ${vs[0]} is not an integer`);
    const n = Number(vs[0]);
    if (Math.abs(n) > VERSION_CEILING) throw new Refusal('version-ceiling', `${uri}: lv2:${field} ${vs[0]} is past lilv's ${VERSION_CEILING}`);
    return n;
  };
  const minor = read('minorVersion');
  const micro = read('microVersion');
  const installed = minor !== undefined && micro !== undefined ? { minor, micro } : { minor: 0, micro: 0 };
  const next = { minor: minor ?? 0, micro: (micro ?? 0) + 1 };
  if (next.micro > VERSION_CEILING) throw new Refusal('version-ceiling', `${uri}: lv2:microVersion ${micro} cannot be raised past lilv's ${VERSION_CEILING}`);
  if (next.minor < installed.minor || (next.minor === installed.minor && next.micro <= installed.micro)) {
    throw new Refusal('version-not-newer', `${uri}: ${next.minor}.${next.micro} would not be newer than ${installed.minor}.${installed.micro}`);
  }
  return { stated: { minor, micro }, installed, next, binary: binaryOf(bundle, uri) };
}

/** The plugin's one lv2:binary, as lilv reads it (an IRI); a Refusal when it states none or several. */
export function binaryOf(bundle, uri) {
  const binaries = statedValues(bundle, uri, `${LV2}binary`);
  if (binaries.length === 0) throw new Refusal('no-binary', `${uri} states no lv2:binary`);
  if (binaries.length > 1) throw new Refusal('binary-ambiguous', `${uri} states lv2:binary ${binaries.join(' and ')}`);
  return binaries[0];
}

/**
 * The verdict with one group per instance of the repeated groups the plugin does not declare (docs/group-model.md, P2): a
 * verdict that grouped keeps its other groups, less the ports the instances took; one that refused (the flat inference could not place every control)
 * becomes the instance groups alone; one that needs nothing stays as it is. The generated groups count down from the
 * number of groups, below any priority the plugin states itself.
 * @param {any} verdict
 * @param {{ symbol: string, name: string, ports: string[] }[]} instances
 */
function withInstances(verdict, instances) {
  if (instances.length === 0 || (verdict.outcome !== OUTCOME.grouped && verdict.outcome !== OUTCOME.noConfidentGrouping)) return verdict;
  const taken = new Set(instances.flatMap((g) => g.ports));
  const base = (verdict.outcome === OUTCOME.grouped ? verdict.groups : []).map((g) => ({ ...g, ports: g.ports.filter((p) => !taken.has(p)) })).filter((g) => g.ports.length > 0);
  const symbols = new Set(base.map((g) => g.symbol));
  const named = instances.map((g) => {
    let symbol = g.symbol;
    for (let k = 2; symbols.has(symbol); k++) symbol = `${g.symbol}_${k}`;
    symbols.add(symbol);
    return { ...g, symbol };
  });
  const stated = base.some((g) => g.rule === 1);
  let next = stated ? Math.min(...base.map((g) => g.displayPriority)) - 1 : base.length + named.length;
  const kept = stated ? base : base.map((g) => ({ ...g, displayPriority: next-- }));
  return { outcome: OUTCOME.grouped, groups: [...kept, ...named.map((g) => ({ ...g, displayPriority: next--, rule: 0 }))], placedBy: verdict.placedBy ?? {} };
}

/**
 * The port-group verdict of one plugin of an installed bundle: the inference's, with the instance groups of its repeated
 * groups. The one inference the complement writes and the descriptions store keeps (docs/descriptions-store.md 6).
 * @param {InstalledBundle} bundle
 * @param {string} uri
 */
export function verdictOf(bundle, uri) {
  const triples = pluginTriples(bundle, uri);
  const plugin = readPluginPorts(triples, uri);
  // a group lists its ports in the bundle's port order, as lilv reads them: the instances' order of a screen is not it
  const at = new Map(plugin.ports.map((p) => [p.symbol, p.index]));
  const instances = instanceGroups(inferGroupModel(controlsOfLv2(triples, uri))).map((g) => ({ ...g, ports: [...g.ports].sort((a, b) => at.get(a) - at.get(b)) }));
  return withInstances(inferGroups(plugin, readModguiLayout(triples, uri)), instances);
}

/**
 * @typedef {{ uri: string, verdict: any, version?: any }} PlannedPlugin
 * @typedef {{ bundle: InstalledBundle, plugins: PlannedPlugin[], write: boolean, refusal?: Refusal }} Plan
 */

/**
 * What to do with an installed bundle. `elsewhere(uri)` lists the other installed bundles declaring `uri` (a plugin
 * in two bundles is one lilv picks between by version; the restatement cannot say which it replaces).
 * @param {InstalledBundle} bundle
 * `verdictOf(bundle, uri)` gives each plugin's verdict: the store's (describe-plugin.mjs `storeVerdicts`), else the rules'.
 * @param {{ elsewhere?: (uri: string) => string[], verdictOf?: (bundle: InstalledBundle, uri: string) => any }} [options]
 * @returns {Plan}
 */
export function planBundle(bundle, options = {}) {
  const verdict = options.verdictOf ?? verdictOf;
  const plugins = bundle.plugins.map((uri) => ({ uri, verdict: verdict(bundle, uri) }));
  const plan = { bundle, plugins, write: false };
  if (!plugins.some((p) => p.verdict.outcome === OUTCOME.grouped)) return plan;
  try {
    if (bundle.dynamic) throw new Refusal('dynamic-manifest', `${bundle.dir} has a dynamic manifest`);
    for (const p of plugins) {
      const others = options.elsewhere?.(p.uri) ?? [];
      if (others.length > 0) throw new Refusal('plugin-in-several-bundles', `${p.uri} is declared in ${bundle.dir} and ${others.join(', ')}`);
      p.version = versionOf(bundle, p.uri);
    }
  } catch (e) {
    if (!(e instanceof Refusal)) throw e;
    return { ...plan, refusal: e };
  }
  return { ...plan, write: true };
}

// ---------------------------------------------------------------------------------------------------------------
// Writing: every restated file as Turtle, the statements in the reader's terms.

const PREFIXES = [
  ['rdf', RDF], ['rdfs', RDFS], ['xsd', XSD], ['owl', 'http://www.w3.org/2002/07/owl#'],
  ['lv2', LV2], ['pg', PG], ['units', 'http://lv2plug.in/ns/extensions/units#'], ['ui', 'http://lv2plug.in/ns/extensions/ui#'],
  ['pprops', 'http://lv2plug.in/ns/ext/port-props#'], ['atom', 'http://lv2plug.in/ns/ext/atom#'], ['urid', 'http://lv2plug.in/ns/ext/urid#'],
  ['opts', 'http://lv2plug.in/ns/ext/options#'], ['state', 'http://lv2plug.in/ns/ext/state#'], ['time', 'http://lv2plug.in/ns/ext/time#'],
  ['midi', 'http://lv2plug.in/ns/ext/midi#'], ['patch', 'http://lv2plug.in/ns/ext/patch#'], ['param', 'http://lv2plug.in/ns/ext/parameters#'],
  ['pset', 'http://lv2plug.in/ns/ext/presets#'], ['work', 'http://lv2plug.in/ns/ext/worker#'], ['bufsz', 'http://lv2plug.in/ns/ext/buf-size#'],
  ['doap', 'http://usefulinc.com/ns/doap#'], ['foaf', 'http://xmlns.com/foaf/0.1/'], ['dct', 'http://purl.org/dc/terms/'],
  ['mod', 'http://moddevices.com/ns/mod#'], ['modgui', 'http://moddevices.com/ns/modgui#'],
];
const LOCAL = /^[A-Za-z_][A-Za-z0-9_-]*$/;
// The reader's own number token (tools/turtle-read.mjs) and the datatype it gives each shape
const NUMBER = /^[+-]?(?:\d+\.\d*[eE][+-]?\d+|\.?\d+[eE][+-]?\d+|\d*\.\d+|\d+)$/;
const numberType = (s) => `${XSD}${/[eE]/.test(s) ? 'double' : s.includes('.') ? 'decimal' : 'integer'}`;

function escapeString(s) {
  return s.replace(/[\\"\n\r\t\b\f]/g, (c) => ({ '\\': '\\\\', '"': '\\"', '\n': '\\n', '\r': '\\r', '\t': '\\t', '\b': '\\b', '\f': '\\f' })[c]);
}

function escapeIri(s) {
  // the characters an IRIREF cannot hold, as \u escapes the reader reads back
  return s.replace(/[\x00-\x20<>"{}|^`\\]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase()}`);
}

/**
 * Turtle text for one file's statements; `rel` IRIs are written relative (resolved against the written file). Blank
 * node labels carry `blank`, the file's own prefix: lilv keeps each file's blank nodes apart, a tool that reads the
 * bundle's files into one graph (sord_validate) does not.
 */
function serialize(triples, header, blank) {
  const used = new Set();
  const iri = (v, rel) => {
    if (rel) return `<${escapeIri(v)}>`;
    for (const [p, ns] of PREFIXES) {
      if (v.startsWith(ns) && LOCAL.test(v.slice(ns.length))) {
        used.add(p);
        return `${p}:${v.slice(ns.length)}`;
      }
    }
    return `<${escapeIri(v)}>`;
  };
  const term = (t) => {
    if (t.t === 'iri') return iri(t.v, t.rel);
    if (t.t === 'bnode') return `_:${blank}${t.v}`;
    if (t.lang) return `"${escapeString(t.v)}"@${t.lang}`;
    if (t.dt === `${XSD}string`) return `"${escapeString(t.v)}"`;
    if (NUMBER.test(t.v) && numberType(t.v) === t.dt) return t.v;
    if (t.dt === `${XSD}boolean` && (t.v === 'true' || t.v === 'false')) return t.v;
    return `"${escapeString(t.v)}"^^${iri(t.dt)}`;
  };
  const bySubject = new Map();
  for (const t of triples) {
    const k = `${t.s.t}:${t.s.v}`;
    if (!bySubject.has(k)) bySubject.set(k, { s: t.s, pos: [] });
    bySubject.get(k).pos.push(t);
  }
  const body = [];
  for (const { s, pos } of bySubject.values()) {
    const lines = pos.map((t) => `\t${t.p.v === `${RDF}type` ? 'a' : iri(t.p.v)} ${term(t.o)}`);
    body.push(`${term(s)}\n${lines.join(' ;\n')} .\n`);
  }
  const prefixes = PREFIXES.filter(([p]) => used.has(p)).map(([p, ns]) => `@prefix ${p}: <${ns}> .\n`).join('');
  return `${header.map((l) => `# ${l}`.trimEnd()).join('\n')}\n\n${prefixes}\n${body.join('\n')}`;
}

/**
 * The bundle's files: every installed TTL file lilv reads for the bundle's plugins, restated, with the versions
 * raised, the seeAlso references pointing at the restated files, and the inferred groups added. `target`, the
 * directory the bundle will be written to, lets the group-node guard also resolve each generated node where lilv will.
 * PRE: `plan.write` is set: there is something to write. Checked: an Error otherwise.
 * POST: one text for each TTL file of the installed bundle, under the same name.
 * @param {Plan} plan
 * @param {string} [target]
 * @returns {Map<string, string>} file name in the new bundle -> its text
 */
export function renderBundle(plan, target) {
  const { bundle } = plan;
  if (!plan.write) throw new Error(`renderBundle: PRE: ${bundle.dir}: nothing to write`);
  const restated = new Map([...bundle.files.values()].map((f) => [f.url, f.name]));
  const pluginSet = new Set(bundle.plugins);
  /** @type {Map<string, any[]>} */
  const out = new Map();
  for (const f of bundle.files.values()) {
    const triples = [];
    for (const t of f.triples) {
      if (t.s.t === 'iri' && pluginSet.has(t.s.v) && (t.p.v === `${LV2}minorVersion` || t.p.v === `${LV2}microVersion`)) continue;
      if (t.p.v === `${RDFS}seeAlso` && t.o.t === 'iri' && restated.has(t.o.v)) {
        triples.push({ s: t.s, p: t.p, o: { t: 'iri', v: encodeURI(/** @type {string} */ (restated.get(t.o.v))), rel: true } });
        continue;
      }
      if (t.p.v === `${LV2}binary` && t.o.t === 'iri') {
        triples.push({ s: t.s, p: t.p, o: ownName(bundle, t.o) });
        continue;
      }
      triples.push(t);
    }
    out.set(f.name, triples);
  }
  const manifest = /** @type {any[]} */ (out.get('manifest.ttl'));
  const int = (n) => ({ t: 'lit', v: String(n), dt: `${XSD}integer` });
  // what each file states, by subject and predicate, kept as the groups add statements
  const stated = { inFile: new Set(), anywhere: new Set(), note: (name, t) => {} };
  stated.note = (name, t) => {
    stated.inFile.add(`${name}\0${termKey(t.s)}\0${t.p.v}`);
    stated.anywhere.add(`${termKey(t.s)}\0${t.p.v}`);
  };
  for (const [name, triples] of out) for (const t of triples) stated.note(name, t);
  // every IRI the installed files state, as the reader resolved it, and the group nodes generated so far, per file
  const nodes = { iris: new Set(), generated: new Map(), target };
  for (const f of bundle.files.values()) for (const t of f.triples) for (const x of [t.s, t.p, t.o]) if (x.t === 'iri') nodes.iris.add(x.v);
  for (const p of plan.plugins) {
    const s = { t: 'iri', v: p.uri };
    manifest.push({ s, p: { t: 'iri', v: `${LV2}minorVersion` }, o: int(p.version.next.minor) });
    manifest.push({ s, p: { t: 'iri', v: `${LV2}microVersion` }, o: int(p.version.next.micro) });
    if (p.verdict.outcome === OUTCOME.grouped) addGroups(bundle, p, out, stated, nodes);
  }
  const texts = new Map();
  let fileIndex = 0;
  for (const [name, triples] of out) {
    const f = /** @type {TtlFile} */ (bundle.files.get(name));
    const blank = `f${fileIndex++}_`;
    texts.set(name, serialize(triples, [
      `Written by omx-complement-sync (omx-panel lv2-complement) from ${f.path}:`,
      'that file\'s statements restated as omx-panel\'s Turtle reader reads them, with lv2:microVersion raised by one',
      'so lilv loads this bundle in place of the installed one, and the port groups omx-panel inferred added.',
      `The installed files are untouched; delete this bundle (it holds ${MARKER}) to load them again.`,
    ], blank));
  }
  if (texts.size !== bundle.files.size) throw new Error('renderBundle: POST: one text for each TTL file of the bundle');
  return texts;
}

/**
 * The name the written bundle gives a library the installed one names: its own, relative, for a file of the installed
 * bundle, which is linked in under the same name. plugin-hostd pins only names inside a bundle (its docs/threat-model.md),
 * so a library named by the installed file's IRI is one it refuses to load.
 * PRE: `o` is an IRI as the reader resolved it. Checked: a TypeError otherwise.
 * POST: a relative IRI that resolves in the written bundle to the link; `o` itself for a file outside the installed one.
 */
export function ownName(bundle, o) {
  if (o?.t !== 'iri' || typeof o.v !== 'string') throw new TypeError('ownName: o is an IRI');
  const base = pathToFileURL(`${bundle.dir}/`).href;
  if (!o.v.startsWith(base) || o.v === base) return o;
  const name = o.v.slice(base.length);
  // a colon in the first step of a relative name reads as a scheme (RFC 3986, 4.2)
  const own = /^[^/]*:/.test(name) ? `./${name}` : name;
  if (/^[^/]*:/.test(own)) throw new Error('ownName: POST: a relative IRI has no scheme');
  return { t: 'iri', v: own, rel: true };
}

/** `ref` resolved against `base` by the Turtle reader itself: the IRI a reader of that file gives it. */
function resolveAs(base, ref) {
  return parseTurtle(`<${ref}> <urn:p> <urn:o> .`, base)[0].s.v;
}

/**
 * The guard on a generated group node `<#fragment>` in file `name`: refused (`group-iri-collision`) when the IRI it
 * resolves to, against the installed file (what the plugin's own `<#fragment>` there means) or against the written
 * file at `nodes.target` (what lilv will read), is one the bundle already states, or when another generated group in
 * that file already took it (two grouped plugins whose URIs end alike). Refused rather than given a suffix: a node
 * whose name nobody can predict from the plugin and the group symbol would surprise whoever looks it up.
 */
function guardNode(bundle, p, g, name, fragment, nodes) {
  const ref = `#${fragment}`;
  const where = [/** @type {TtlFile} */ (bundle.files.get(name)).url];
  if (nodes.target) where.push(pathToFileURL(join(nodes.target, name)).href);
  for (const base of where) {
    const iri = resolveAs(base, ref);
    if (nodes.iris.has(iri)) throw new Refusal('group-iri-collision', `${p.uri}: group ${g.symbol}'s node <${ref}> in ${name} is ${iri}, which the bundle already states`);
  }
  const key = `${name}\0${fragment}`;
  const other = nodes.generated.get(key);
  if (other !== undefined) throw new Refusal('group-iri-collision', `${p.uri}: group ${g.symbol}'s node <${ref}> in ${name} is also ${other}'s`);
  nodes.generated.set(key, p.uri);
}

/** The statements of the inferred groups of plugin `p`, added to the file that states its ports. */
function addGroups(bundle, p, out, stated, nodes) {
  const P = (v) => ({ t: 'iri', v });
  const lit = (v) => ({ t: 'lit', v: String(v), dt: `${XSD}string` });
  const int = (n) => ({ t: 'lit', v: String(n), dt: `${XSD}integer` });
  const has = (name, s, pred) => stated.inFile.has(`${name}\0${termKey(s)}\0${pred}`);
  const add = (name, t) => {
    /** @type {any[]} */ (out.get(name)).push(t);
    stated.note(name, t);
  };
  // each port of the plugin, by symbol: the file that states it and its node there
  const ports = new Map();
  for (const name of ['manifest.ttl', ...(bundle.seeAlso.get(p.uri) ?? [])]) {
    const f = bundle.files.get(name);
    const symbols = new Map();
    for (const t of f.triples) if (t.p.v === `${LV2}symbol` && t.o.t === 'lit') symbols.set(termKey(t.s), t.o.v);
    for (const t of f.triples) {
      if (t.s.t !== 'iri' || t.s.v !== p.uri || t.p.v !== `${LV2}port`) continue;
      const sym = symbols.get(termKey(t.o));
      if (sym === undefined) continue;
      if (ports.has(sym)) throw new Refusal('port-symbol-ambiguous', `${p.uri}: two ports with lv2:symbol ${sym}`);
      ports.set(sym, { name, node: t.o });
    }
  }
  const tail = p.uri.replace(/[/#:]+$/, '').split(/[/#:]/).pop() ?? 'plugin';
  const slug = tail.replace(/[^A-Za-z0-9_-]+/g, '_') || 'plugin';
  for (const g of p.verdict.groups) {
    const members = g.ports.map((s) => {
      const port = ports.get(s);
      if (!port) throw new Refusal('port-not-found', `${p.uri}: no port with lv2:symbol ${s}`);
      return port;
    });
    const file = members[0].name;
    // the plugin's own group node keeps its identity: a blank one is local to its file ("<file>#<label>")
    let node = { t: 'iri', v: `#${slug}-${g.symbol}`, rel: true };
    let target = file;
    if (g.node?.startsWith('_:')) {
      const k = g.node.lastIndexOf('#');
      target = g.node.slice(2, k);
      node = { t: 'bnode', v: g.node.slice(k + 1) };
    } else if (g.node !== undefined) {
      node = P(g.node);
    } else {
      guardNode(bundle, p, g, file, `${slug}-${g.symbol}`, nodes);
    }
    // a blank node is stated in its own file only; an IRI may be stated in any of the bundle's files
    const known = (pred) => (node.t === 'iri' && !node.rel ? stated.anywhere.has(`${termKey(node)}\0${pred}`) : has(target, node, pred));
    if (g.node === undefined) add(target, { s: node, p: P(`${RDF}type`), o: P(`${PG}Group`) });
    if (!known(`${LV2}symbol`)) add(target, { s: node, p: P(`${LV2}symbol`), o: lit(g.symbol) });
    if (!known(`${LV2}name`)) add(target, { s: node, p: P(`${LV2}name`), o: lit(g.name) });
    if (!known(`${LV2}displayPriority`)) add(target, { s: node, p: P(`${LV2}displayPriority`), o: int(g.displayPriority) });
    for (const m of members) {
      if (has(m.name, m.node, `${PG}group`)) continue; // a port the plugin itself groups keeps its own pg:group
      if (node.rel && m.name !== file) throw new Refusal('ports-split-across-files', `${p.uri}: group ${g.symbol} has ports in ${file} and ${m.name}`);
      add(m.name, { s: m.node, p: P(`${PG}group`), o: node });
    }
  }
}

/** The marker's text: the installed bundle, the writer, the content hash, then one line per plugin. */
export function markerText(plan, writer = writerId()) {
  const v = (x) => `${x.minor}.${x.micro}`;
  const lines = [plan.bundle.dir, `writer ${writer}`, `source-sha256 ${plan.bundle.hash}`];
  for (const p of plan.plugins) {
    const what = p.verdict.outcome === OUTCOME.grouped ? `grouped ${p.verdict.groups.length} ${groupsDigest(p.verdict.groups)}` : `restated ${p.verdict.outcome}`;
    lines.push(`plugin ${p.uri} ${v(p.version.installed)} ${v(p.version.next)} ${what}`);
  }
  for (const f of [...plan.bundle.files.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) lines.push(`file ${f.name} ${sha256(f.bytes)}`);
  return `${lines.join('\n')}\n`;
}

/** What a marker names of the groups written: a digest of each group's symbol, name, priority, ports and node. */
function groupsDigest(groups) {
  return sha256(Buffer.from(JSON.stringify(groups.map((g) => [g.symbol, g.name, g.displayPriority, g.ports, g.node ?? null])))).slice(0, 16);
}

/**
 * A written bundle is up to date when its marker names the same installed bundle, writer and content hash, and the same
 * plugins with the same groups: a stored entry whose groups changed over the same TTL writes the bundle again.
 */
export function isFresh(outBundle, plan, writer = writerId()) {
  const marker = join(outBundle, MARKER);
  if (!existsSync(marker)) return false;
  const lines = readFileSync(marker, 'utf8').split('\n');
  const [dir, w, h] = lines;
  const plugins = (text) => text.split('\n').filter((l) => l.startsWith('plugin '));
  return dir === plan.bundle.dir && w === `writer ${writer}` && h === `source-sha256 ${plan.bundle.hash}`
    && JSON.stringify(plugins(lines.join('\n'))) === JSON.stringify(plugins(markerText(plan, writer)));
}

/**
 * The name of the bundle written for an installed one: `omx-complement-<stem>.lv2`. When `repeated` (another installed
 * bundle would take the same name: one basename in two roots, or names that differ only in what the stem replaces),
 * a short hash of the bundle's own path joins the stem, `omx-complement-<stem>-<hash>.lv2`: stable for that path, and
 * different for every path.
 */
export function outName(bundleDir, repeated = false) {
  const stem = basename(bundleDir).replace(/\.lv2$/, '').replace(/[^A-Za-z0-9._-]+/g, '_');
  if (!repeated) return `${PREFIX}${stem}.lv2`;
  const hash = createHash('sha256').update(resolve(bundleDir)).digest('hex').slice(0, 8);
  return `${PREFIX}${stem}-${hash}.lv2`;
}

/**
 * Write `plan`'s bundle at `target`: built in a work directory under `stateDir` and moved in whole, so lilv never
 * reads half a bundle. Every other entry of the installed bundle is linked in, so a plugin that reads its own files
 * from the bundle path lilv hands it (ours now) still finds them.
 */
export function writeBundle(plan, target, stateDir, writer = writerId()) {
  const texts = renderBundle(plan, target);
  mkdirSync(stateDir, { recursive: true });
  const work = mkdtempSync(join(stateDir, 'complement.'));
  try {
    const tmp = join(work, basename(target));
    mkdirSync(tmp);
    for (const [name, text] of texts) {
      mkdirSync(dirname(join(tmp, name)), { recursive: true });
      writeFileSync(join(tmp, name), text);
    }
    mirror(plan.bundle.dir, tmp, new Set([...texts.keys(), MARKER]), '');
    writeFileSync(join(tmp, MARKER), markerText(plan, writer));
    rmSync(target, { recursive: true, force: true });
    mkdirSync(dirname(target), { recursive: true });
    try {
      renameSync(tmp, target);
    } catch (e) {
      if (e.code !== 'EXDEV') throw e;
      cpSync(tmp, target, { recursive: true, verbatimSymlinks: true });
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** Link every entry of `src` into `dst` except the files written; a directory holding a written file is walked. */
function mirror(src, dst, written, rel) {
  for (const name of readdirSync(src)) {
    const r = rel ? `${rel}/${name}` : name;
    if (written.has(r)) continue;
    const inside = [...written].some((w) => w.startsWith(`${r}/`));
    if (inside) {
      mkdirSync(join(dst, name), { recursive: true });
      mirror(join(src, name), join(dst, name), written, r);
    } else {
      symlinkSync(join(src, name), join(dst, name));
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The run over a search list.

/** Every bundle directory on the search list, in its order, one reached twice by its first path; the writer's own bundles (marked) are not installed ones. */
export function installedBundles(lv2Path) {
  const out = [];
  const seen = new Set();
  for (const root of lv2Path.split(':').filter(Boolean)) {
    let names;
    try {
      names = readdirSync(root).sort();
    } catch {
      continue;
    }
    for (const name of names) {
      const dir = resolve(root, name);
      try {
        const real = realpathSync(dir);
        if (seen.has(real)) continue;
        seen.add(real);
        if (!statSync(dir).isDirectory() || existsSync(join(dir, MARKER))) continue;
      } catch {
        continue;
      }
      if (existsSync(join(dir, 'manifest.ttl'))) out.push(dir);
    }
  }
  return out;
}

/**
 * The bundle directories `only` names: a path is itself, a bare name (`foo.lv2`, as plugin-hostd gives it) is that name
 * in each folder of the search list, there or not, so a complement left by a removed bundle is still found by it.
 * PRE: `only` is a list of non-empty strings, or a TypeError.
 * POST: absolute paths, each once.
 */
function namedBundles(only, lv2Path) {
  if (!Array.isArray(only) || only.some((o) => typeof o !== 'string' || o === '')) throw new TypeError('namedBundles: PRE: only is a list of bundle names or paths');
  const roots = lv2Path.split(':').filter(Boolean);
  const named = new Set(only.flatMap((o) => (o.includes('/') ? [resolve(o)] : roots.map((r) => resolve(r, o)))));
  if ([...named].some((d) => !d.startsWith('/'))) throw new Error('namedBundles: POST: absolute paths');
  return named;
}

/**
 * Whether the manifest of the bundle at `dir` can declare one of `uris`: its text holds the last word of one of them
 * (`gain` of `urn:x:gain`), which it does however the URI is written, whole or with a prefix that ends in / # or :.
 * It spares a run over one bundle the parsing of every other manifest.
 * PRE: `uris` is a set, or a TypeError.
 * POST: false when the manifest cannot be read, and for no URI at all.
 */
function mayDeclare(dir, uris) {
  if (!(uris instanceof Set)) throw new TypeError('mayDeclare: PRE: uris is a set');
  let text;
  try {
    text = readFileSync(join(dir, 'manifest.ttl'), 'utf8').replaceAll('\\', '');
  } catch {
    return false;
  }
  const may = [...uris].some((uri) => text.includes(uri.split(/[/#:]/).filter(Boolean).pop() ?? ''));
  if (may && uris.size === 0) throw new Error('mayDeclare: POST: false for no URI at all');
  return may;
}

/**
 * Plan (and, unless `dryRun` or `check`, write) a complement for every installed bundle on `lv2Path` that needs one,
 * into `outDir`, and remove every bundle of ours that is no longer wanted. Ours is a directory `omx-complement-*.lv2`
 * holding the marker; nothing else in `outDir` is ever removed or written. A bundle of ours is kept only when this run
 * finds it up to date or writes it again; any other is stale and removed, the log naming it and why: its installed
 * bundle is gone (or no longer on the search list), changed and is now refused, needs no groups now, or is refused on
 * the current rules. `check` writes and removes nothing and names each bundle of ours that is stale or out of date.
 * With `only` (bundle names or paths) the run is over those bundles alone: no other is planned, written or removed, and
 * what it leaves for them is what a run over all of them leaves.
 * `remove` reads no installed bundle and writes none: every bundle of ours is no longer wanted.
 * PRE: `lv2Path` and `outDir` are strings, or a TypeError.
 * POST: `counts.refused` is the sum of `refusals`, one count per reason; with `remove` nothing was written.
 * @returns {{ counts: Record<string, number>, refusals: Record<string, number> }}
 */
export function sync({ lv2Path, outDir, stateDir, dryRun = false, check = false, verbose = false, only = [], remove = false, log = () => {}, writer = writerId(), verdictOf: verdict }) {
  if (typeof lv2Path !== 'string' || typeof outDir !== 'string') throw new TypeError('sync: PRE: lv2Path and outDir are strings');
  const counts = { written: 0, replaced: 0, outOfDate: 0, fresh: 0, refused: 0, notOurs: 0, removed: 0, grouped: 0, nothingToDo: 0, noConfident: 0, unreadable: 0, plugins: 0, noEntry: 0 };
  const refusals = {};
  const noWrite = dryRun || check;
  // why an installed bundle has no complement this run: the removal names it
  const why = new Map();
  const refuse = (dir, e) => {
    counts.refused++;
    refusals[e.reason] = (refusals[e.reason] ?? 0) + 1;
    why.set(dir, `it is refused now (${e.message})`);
    log(`refused ${dir}: ${e.message}`);
  };
  // Pass one, the manifests alone: which plugin is declared in which bundle, for planBundle's refusal of a plugin
  // declared in several. It is what lilv reads from the manifests, so a bundle whose data files the whole read below
  // refuses still declares its plugins here; a manifest the reader cannot parse declares nothing.
  const dirs = remove ? [] : installedBundles(lv2Path);
  const onlySet = namedBundles(only, lv2Path);
  const isNamed = (dir) => only.length === 0 || onlySet.has(dir);
  const declaredIn = new Map();
  const declare = (dir) => {
    try {
      for (const uri of readManifest(dir)?.plugins ?? []) declaredIn.set(uri, [...(declaredIn.get(uri) ?? []), dir]);
    } catch (e) {
      if (!(e instanceof Refusal)) throw e;
    }
  };
  dirs.filter(isNamed).forEach(declare);
  // with `only`: of the other manifests, those alone that can declare a plugin of the bundles named
  if (only.length > 0) {
    const uris = new Set(declaredIn.keys());
    dirs.filter((dir) => !isNamed(dir) && mayDeclare(dir, uris)).forEach(declare);
    if (!dirs.some(isNamed)) log(`no bundle ${only.join(', ')} on the LV2 search list`);
  }
  // Two installed bundles whose complements would take one name (the same basename in two roots, or names that
  // differ only in what outName replaces) each get a name derived from their path, so both are written and neither
  // finds the other's marker. A collision is our naming problem, never a defect of the plugin.
  const plain = new Map();
  for (const dir of dirs) plain.set(outName(dir), (plain.get(outName(dir)) ?? 0) + 1);
  const nameOf = new Map();
  for (const dir of dirs) nameOf.set(dir, outName(dir, plain.get(outName(dir)) > 1));
  // the bundles of ours this run leaves in effect: up to date, or written (in a dry run, would be written)
  const kept = new Set();
  // Pass two, one bundle at a time: read whole, planned, written, and let go. What the removal loop needs of it, its
  // hash (or its Refusal), is all that is kept: holding the set was ~10 bytes of heap per TTL byte, and a Pi's search
  // list holds ~135 MB of plugin TTL against the 524 MB heap its unit's MemoryMax=1G gives node (#325).
  /** @type {Map<string, { hash: string } | Refusal>} */
  const read = new Map();
  for (const dir of dirs) {
    if (!isNamed(dir)) continue;
    let b;
    try {
      b = readInstalledBundle(dir);
    } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      read.set(dir, e);
      counts.unreadable++;
      refuse(dir, e);
      continue;
    }
    if (!b) continue;
    read.set(dir, { hash: b.hash });
    if (b.plugins.length === 0) {
      why.set(dir, 'it declares no plugin now');
      continue;
    }
    let plan;
    try {
      plan = planBundle(b, { elsewhere: (uri) => (declaredIn.get(uri) ?? []).filter((d) => d !== dir), verdictOf: verdict });
    } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      refuse(dir, e);
      continue;
    }
    for (const p of plan.plugins) {
      counts.plugins++;
      if (verbose) {
        const v = p.verdict;
        log(`plugin ${p.uri}: ${v.outcome}${v.outcome === OUTCOME.grouped ? ` ${v.groups.map((g) => `${g.symbol}(${g.ports.length})`).join(' ')}` : ` ${v.reason}${v.detail ? ` (${v.detail})` : ''}`}`);
      }
      if (p.verdict.outcome === OUTCOME.grouped) counts.grouped++;
      else if (p.verdict.outcome === OUTCOME.nothingToDo) counts.nothingToDo++;
      else counts.noConfident++;
    }
    if (plan.refusal) {
      refuse(dir, plan.refusal);
      continue;
    }
    if (!plan.write) {
      why.set(dir, 'none of its plugins comes out grouped on the current rules');
      continue;
    }
    const target = join(outDir, nameOf.get(dir));
    const grouped = plan.plugins.filter((p) => p.verdict.outcome === OUTCOME.grouped).map((p) => p.uri);
    const ours = isOurs(target);
    if (existsSync(target) && !ours) {
      counts.notOurs++;
      log(`skip ${dir}: ${target} is not ours`);
      continue;
    }
    if (ours && isFresh(target, plan, writer)) {
      counts.fresh++;
      kept.add(target);
      continue;
    }
    // a bundle of ours there and not up to date: say what changed, it is replaced whole
    const change = ours ? staleness(target, plan, writer) : '';
    try {
      renderBundle(plan, target);
      const what = `${grouped.length} of ${plan.plugins.length} plugin(s) grouped (${grouped.join(', ')})`;
      if (check) {
        if (ours) {
          counts.outOfDate++;
          log(`out of date ${target}: ${change}; the sync writes it again`);
        } else log(`missing ${target} for ${dir}: ${what}; the sync writes it`);
      } else if (dryRun) {
        log(`would ${ours ? 'replace' : 'write'} ${target} for ${dir}${ours ? ` (${change})` : ''}: ${what}`);
      } else {
        writeBundle(plan, target, stateDir, writer);
        log(`${ours ? 'replaced' : 'wrote'} ${target} for ${dir}${ours ? ` (${change})` : ''}: ${what}`);
      }
      counts.written++;
      if (ours) counts.replaced++;
      kept.add(target);
    } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      refuse(dir, e);
    }
  }
  // Ours, no longer wanted: removed. With --only, only the bundles written for the bundles named.
  if (existsSync(outDir)) {
    for (const name of readdirSync(outDir).sort()) {
      const b = join(outDir, name);
      if (!name.startsWith(PREFIX) || !name.endsWith('.lv2') || !isOurs(b) || kept.has(b)) continue;
      const marker = readFileSync(join(b, MARKER), 'utf8').split('\n');
      const source = marker[0];
      if (!isNamed(source)) continue;
      const installed = read.get(source);
      let reason;
      if (remove) reason = `no replacing bundle is wanted; ${source} loads again`;
      else if (installed === undefined) reason = `its installed bundle ${source} is gone, or no longer on the search list`;
      else {
        const changed = !(installed instanceof Refusal) && marker[2] !== `source-sha256 ${installed.hash}`;
        reason = `${source}: ${changed ? 'it changed, and ' : ''}${why.get(source) ?? `it is complemented by ${join(outDir, nameOf.get(source) ?? outName(source))} now`}`;
      }
      counts.removed++;
      if (check) log(`stale ${b}: ${reason}; the sync removes it`);
      else if (dryRun) log(`would remove ${b}: ${reason}`);
      else {
        rmSync(b, { recursive: true, force: true });
        log(`removed ${b}: ${reason}`);
      }
    }
  }
  if (counts.refused !== Object.values(refusals).reduce((a, n) => a + n, 0)) throw new Error('sync: POST: each refusal is counted under its reason');
  if (remove && counts.written !== 0) throw new Error('sync: POST: with `remove` nothing is written');
  return { counts, refusals };
}

/** A directory of ours: a real directory (not a link) holding the marker. The marker is the proof of ownership. */
export function isOurs(dir) {
  try {
    return lstatSync(dir).isDirectory() && lstatSync(join(dir, MARKER)).isFile();
  } catch {
    return false;
  }
}

/** Why a bundle of ours is not up to date for `plan`: its installed files changed, or the rules (the writer) did. */
function staleness(target, plan, writer) {
  const [dir, w, h] = readFileSync(join(target, MARKER), 'utf8').split('\n');
  const changes = [];
  if (dir !== plan.bundle.dir) changes.push(`it was written for ${dir}`);
  if (h !== `source-sha256 ${plan.bundle.hash}`) changes.push('the installed files changed');
  if (w !== `writer ${writer}`) changes.push('the rules changed');
  return changes.join(', ') || 'its marker is not this writer\'s';
}

/** The summary line. */
export function summary({ counts, refusals }, dryRun = false) {
  const why = Object.entries(refusals).sort().map(([r, n]) => `${n} ${r}`).join(', ');
  const would = (done, todo) => (dryRun ? todo : done);
  return `${counts.written} ${would('written', 'would be written')}${counts.replaced ? ` (${counts.replaced} ${would('replacing', 'would replace')} an out-of-date one)` : ''}, `
    + `${counts.fresh} up to date, ${counts.refused} refused${why ? ` (${why})` : ''}, `
    + `${counts.notOurs} not ours, ${counts.removed} ${would('removed', 'would be removed')}; plugins: ${counts.plugins} read, ${counts.grouped} grouped, `
    + `${counts.nothingToDo} nothing to do, ${counts.noConfident} without a confident grouping`
    + `${counts.noEntry ? `, ${counts.noEntry} with no stored entry (inferred: no descriptor)` : ''}`;
}

// ---------------------------------------------------------------------------------------------------------------

const USAGE = 'usage: lv2-complement --out <dir> [--lv2-path <list>] [--state <dir>] [--only <bundle.lv2>]... [--remove] [--dry-run | --check] [--verbose] [--log-prefix <name>]\n';

/**
 * The command: the options of USAGE, then one pass of `sync` over the search list, the store's verdicts read first.
 * PRE: `argv` holds the options of USAGE with `--out` and an LV2 search list (`--lv2-path` or LV2_PATH), and not both
 * `--dry-run` and `--check`; else the usage is printed and it exits 2.
 * POST: the pass's summary printed; with `--check` it exits 3 when a bundle of ours is stale, else 0.
 */
async function main(argv) {
  assert(Array.isArray(argv), 'lv2-complement: argv is a list');
  const opts = { only: [], remove: false, dryRun: false, check: false, verbose: false, lv2Path: process.env.LV2_PATH, prefix: 'lv2-complement' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => argv[++i] ?? (process.stderr.write(USAGE), process.exit(2));
    if (a === '--out') opts.out = val();
    else if (a === '--lv2-path') opts.lv2Path = val();
    else if (a === '--state') opts.state = val();
    else if (a === '--only') opts.only.push(val());
    else if (a === '--log-prefix') opts.prefix = val();
    else if (a === '--remove') opts.remove = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--check') opts.check = true;
    else if (a === '--verbose') opts.verbose = true;
    else {
      process.stderr.write(USAGE);
      process.exit(2);
    }
  }
  if (!opts.out || !opts.lv2Path || (opts.dryRun && opts.check)) {
    process.stderr.write(USAGE);
    process.exit(2);
  }
  const say = (line) => process.stdout.write(`${opts.prefix}: ${line}\n`);
  const outDir = resolve(opts.out);
  if (!opts.dryRun && !opts.check && !opts.remove) {
    try {
      mkdirSync(outDir, { recursive: true });
    } catch (e) {
      process.stderr.write(`${opts.prefix}: cannot write ${outDir}: ${e.message}\n`);
      process.exit(1);
    }
  }
  if (!opts.lv2Path.split(':').includes(outDir) && !opts.lv2Path.split(':').map((p) => resolve(p)).includes(outDir)) {
    say(`note: ${outDir} is not on the LV2 search list; lilv loads these bundles once it is`);
  }
  // the store's verdicts (docs/descriptions-store.md 6); a dry run or a check reads them and writes no entry, a removal
  // asks for none
  const counts = { noEntry: 0 };
  const { storeVerdicts } = await import('./describe-plugin.mjs');
  const noWrite = opts.dryRun || opts.check;
  const stored = opts.remove ? undefined : storeVerdicts({ derive: !noWrite, onNoEntry: (uri, why) => { counts.noEntry++; say(`no stored entry for ${uri}, inferred from its TTL: ${why}`); } });
  if (!stored && !opts.remove) say('no descriptions store (no omx-panel-db, or no base): the groups are inferred, as before');
  const result = sync({ lv2Path: opts.lv2Path, outDir, stateDir: resolve(opts.state ?? tmpdir()), dryRun: opts.dryRun, check: opts.check, verbose: opts.verbose, only: opts.only, remove: opts.remove, log: say, verdictOf: stored ?? undefined });
  result.counts.noEntry = counts.noEntry;
  assert(result.counts && Number.isInteger(result.counts.removed), 'lv2-complement: the pass answered its counts');
  say(summary(result, opts.dryRun || opts.check));
  if (opts.check) {
    const stale = result.counts.removed + result.counts.outOfDate;
    say(stale ? `${stale} bundle(s) of ours stale or out of date: ${result.counts.removed} to remove, ${result.counts.outOfDate} to write again` : 'no bundle of ours is stale');
    process.exit(stale ? 3 : 0);
  }
}

// not awaited: main imports describe-plugin.mjs, which imports this module, and a top-level await here would hold both
if (isMain(import.meta.url)) main(process.argv.slice(2));

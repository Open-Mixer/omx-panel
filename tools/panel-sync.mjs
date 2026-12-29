// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/*
 * panel-sync.mjs — the store half of `omx-panel-sync`, the one pass (docs/descriptions-store.md section 6): each
 * LV2 plugin on the LV2 search list and each CLAP plugin `omx-clap-scan` finds on the CLAP search list gets
 * its entry once (`describePlugin`: read, else derived and written to the layer of the effective uid), then that layer
 * loses the derived entries of plugins no longer installed: a key whose URI or CLAP id no installed plugin declares now,
 * or whose binary's digest is another. An entry a person edited is never removed. No other layer is opened for writing. With no `omx-clap-scan` on PATH the CLAP plugins
 * cannot be listed: none is described and no CLAP key is pruned, and the pass says so once. The generators run after
 * it, from bin/omx-panel-sync.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clapAddress } from '@openmixer/plugin-hostd-protocol/identity';
import { binaryDigests, entryFor, madeBy, PluginRefusal } from './describe-plugin.mjs';
import { binaryOf, installedBundles, readInstalledBundle } from './lv2-complement.mjs';
import { defaultPathList } from './search-paths.mjs';

/**
 * The store command once; { status, stdout, stderr }, status null when it is not on PATH.
 * PRE: `args` is the command's argument list, its first the subcommand.
 * POST: an object with `status` (null when the command is not on PATH), `stdout` and `stderr`.
 */
const store = (args, env) => {
  assert(Array.isArray(args) && args.length > 0, 'panel-sync: the store command needs a subcommand');
  const r = spawnSync('omx-panel-db', args, { encoding: 'utf8', env, maxBuffer: 64 << 20 });
  const out = r.error?.code === 'ENOENT' ? { status: null, stdout: '', stderr: '' } : r;
  assert('status' in out && 'stdout' in out && 'stderr' in out, 'panel-sync: the store command answers status, stdout and stderr');
  return out;
};

/**
 * Whether a file can be read: a plugin whose binary cannot is not installed as a plugin a host can load.
 * PRE: `file` is a path. Checked: an AssertionError otherwise.
 * POST: none (true or false).
 */
const readable = (file) => {
  assert(typeof file === 'string' && file !== '', 'panel-sync: readable: PRE: a path');
  try {
    accessSync(file, constants.R_OK);
    return true;
  } catch {
    return false;
  }
};

/**
 * Each installed LV2 plugin, by the first bundle on the list declaring it, described into the store as its bundle is
 * read (`describe`, given the plugin's URI and its bundle, answers the digest it is keyed by); answers Map uri -> { sha }
 * (null: no binary to key it by, not described; undefined: a binary, and no key could be made of it), the prune's view of
 * what is installed. One bundle is held at a time: the pass's
 * memory does not grow with the installed set (holding every bundle read was ~10 bytes of heap per TTL byte, ~1.3 GB
 * for a Pi's list against the 524 MB heap its unit's MemoryMax=1G gives node, #325).
 * `met` is told each file read that is not a `.ttl` directly in a bundle: a binary, and a data file with another ending or
 * in a folder below it.
 * PRE: `lv2Path` is a string, `describe` and `met` functions.
 * POST: every entry says `sha`, a digest, null or undefined.
 */
function installed(lv2Path, describe, met) {
  assert(typeof lv2Path === 'string' && [describe, met].every((f) => typeof f === 'function'), 'panel-sync: installed: PRE: a search list, a describe and a met function');
  const out = new Map();
  for (const dir of installedBundles(lv2Path)) {
    let b;
    try {
      b = readInstalledBundle(dir);
    } catch {
      continue;
    }
    for (const f of b?.files.values() ?? []) if (dirname(f.path) !== b.dir || !f.path.endsWith('.ttl')) met(f.path);
    for (const uri of b?.plugins ?? []) {
      if (out.has(uri)) continue;
      let binary = null;
      try {
        binary = fileURLToPath(binaryOf(b, uri));
      } catch {
        // no binary to key it by: it is not installed as a plugin a host can load
      }
      if (binary) met(binary);
      out.set(uri, { sha: null });
      if (binary && readable(binary)) out.set(uri, { sha: describe(uri, b) });
    }
  }
  assert([...out.values()].every((e) => e.sha === null || e.sha === undefined || typeof e.sha === 'string'), 'panel-sync: installed: POST: every entry says its sha');
  return out;
}

/**
 * The CLAP search list when CLAP_PATH is unset: plugin-hostd-protocol's declared one (domain search-paths), as
 * `omx-clap-scan` reads it.
 * PRE: none (any environment; an unset HOME leaves the `~` folders out).
 * POST: defaultPathList('clap', env): a ':' list, or an Error naming the domain file.
 */
export function clapDefaultPath(env = process.env) {
  const list = defaultPathList('clap', env);
  if (typeof list !== 'string') throw new TypeError('clapDefaultPath: the default CLAP search list is a string');
  return list;
}

/**
 * Each installed CLAP plugin by its id, the first file on the list holding it, with that file's digest (binaryDigests;
 * null: unreadable); null when `omx-clap-scan` is not on PATH or its answer cannot be read, so nothing can be said of what
 * is installed. A file the scanner cannot read holds no plugin; an empty list (no directory exists) is no plugin installed.
 * PRE: `clapPath` is a ':' list. Checked: an AssertionError otherwise. A store command is on PATH, else a PluginRefusal.
 * POST: null, or a Map id -> { path, sha }, sha a digest or null. Checked.
 */
export function installedClap(clapPath, { env = process.env, log = () => {} } = {}) {
  assert(typeof clapPath === 'string', 'panel-sync: installedClap: PRE: a search list');
  const dirs = clapPath.split(':').filter((d) => d && existsSync(d));
  const out = new Map();
  if (dirs.length === 0) return out;
  const r = spawnSync('omx-clap-scan', ['--json', ...dirs], { encoding: 'utf8', env, maxBuffer: 256 << 20 });
  if (r.error?.code === 'ENOENT') {
    log('no omx-clap-scan on PATH (omx-clap-host): the CLAP plugins are neither described nor pruned');
    return null;
  }
  let scan;
  try {
    scan = JSON.parse(r.stdout);
  } catch {
    log(`omx-clap-scan answered no JSON (exit ${r.status}): the CLAP plugins are neither described nor pruned: ${r.stderr.trim()}`);
    return null;
  }
  const files = (scan.files ?? []).filter((file) => Array.isArray(file.plugins));
  const digests = binaryDigests(files.map((file) => file.path), { env });
  for (const [i, file] of files.entries()) {
    for (const p of file.plugins) if (typeof p?.id === 'string' && p.id && !out.has(p.id)) out.set(p.id, { path: file.path, sha: digests[i] });
  }
  assert([...out.values()].every((e) => e.sha === null || typeof e.sha === 'string'), 'panel-sync: installedClap: POST: every plugin says its sha');
  return out;
}

/**
 * One plugin's entry in the store, counted into `result`: `described` when this call derived and wrote it, `held` when a
 * layer held it. Answers the digest the plugin is keyed by, undefined when none could be made.
 * PRE: `target` is a plugin target; `result` holds the pass's counts. Checked: an AssertionError otherwise.
 * POST: one count of `result` is one more; no refusal of the store is thrown.
 */
function describeOne(target, o, result, log) {
  const total = () => result.described + result.held + result.noDescriptor + result.failed;
  const before = total();
  assert(typeof target === 'string' && Number.isInteger(before), 'panel-sync: describeOne: PRE: a target and the counts');
  let sha;
  try {
    const { derived, sha256, carried } = entryFor({ target, ...o });
    sha = sha256;
    if (derived) result.described++;
    else result.held++;
    if (carried) log(`${target}: the entry a person edited is kept, under the key its binary has now`);
  } catch (e) {
    if (!(e instanceof PluginRefusal)) throw e;
    if (e.reason === 'no-descriptor') result.noDescriptor++;
    else result.failed++;
    sha = e.sha256;
    log(`${target}: ${e.message}`);
  }
  assert(total() === before + 1, 'panel-sync: describeOne: POST: the plugin is counted once');
  return sha;
}

/**
 * A CLAP plugin's target, or the reason its identity cannot be written. The codec refuses an id that is empty or holds the
 * address's own separator (a Cardinal plugin is "studio.kx.distrho.cardinal#fx"): that plugin has no address in the
 * protocol's grammar, so it has no entry to key and is skipped, never thrown out of the pass.
 * PRE: `path` and `id` are strings. Checked: an AssertionError otherwise.
 * POST: `{ target }` the address, or `{ reason }` the codec's words; any error but the codec's is thrown.
 */
export function clapTarget(path, id) {
  assert(typeof path === 'string' && typeof id === 'string', 'panel-sync: clapTarget: PRE: a path and an id');
  try {
    return { target: clapAddress(path, id) };
  } catch (e) {
    if (e?.name !== 'ProtocolError') throw e;
    return { reason: e.message };
  }
}

/**
 * The files of the store's layers, as `omx-panel-db` reads them now (its flags, variables and installed places).
 * PRE: `env` is an environment object. Checked: an AssertionError otherwise.
 * POST: an array of paths, empty when there is no command to ask.
 */
export function storeFiles(env = process.env) {
  assert(env !== null && typeof env === 'object', 'panel-sync: storeFiles: PRE: an environment object');
  const r = store(['places'], env);
  if (r.status !== 0) return [];
  const { base, system, user } = JSON.parse(r.stdout);
  return [base, system, user].filter((p) => typeof p === 'string');
}

/**
 * The pass's store half. Returns { described, held, noDescriptor, pruned, failed, unaddressable } and logs each plugin it could not store
 * and each key it pruned; `described` counts the entries this pass derived and wrote, `held` those a layer held already,
 * `failed` the store's refusals (a plugin with no descriptor is no failure: nothing to derive). `met` is told each file of
 * a plugin it reads that is neither a CLAP file nor a `.ttl` directly in a bundle (the pass's record, pass-record.mjs).
 *
 * PRE: `lv2Path` and `clapPath` are strings, colon-separated search lists (an empty string is an empty list); `log` and
 * `met` are functions. Checked before the store is asked anything: a TypeError otherwise.
 * POST: `{ described, held, noDescriptor, pruned, failed, unaddressable, store }`, the six counts (`unaddressable`: a CLAP plugin whose id the identity codec cannot write, skipped and named, no failure) whole numbers; `store` false (all 0,
 * nothing written or pruned) when there is no store to reach; otherwise only the effective uid's layer was written: each
 * installed plugin's entry once, and each derived key of a plugin no longer installed (or installed as another binary)
 * pruned; an entry a person edited stays.
 * @param {{ lv2Path: string, clapPath?: string, env?: NodeJS.ProcessEnv, log?: (line: string) => void, met?: (path: string) => void }} o
 */
export function pass({ lv2Path, env = process.env, clapPath = env.CLAP_PATH || clapDefaultPath(env), log = () => {}, met = () => {} }) {
  if (typeof lv2Path !== 'string') throw new TypeError(`panel-sync pass: lv2Path is a search list string, not ${typeof lv2Path}`);
  if (typeof clapPath !== 'string') throw new TypeError(`panel-sync pass: clapPath is a search list string, not ${typeof clapPath}`);
  if (typeof log !== 'function') throw new TypeError(`panel-sync pass: log is a function, not ${typeof log}`);
  if (typeof met !== 'function') throw new TypeError(`panel-sync pass: met is a function, not ${typeof met}`);
  const result = { described: 0, held: 0, noDescriptor: 0, pruned: 0, failed: 0, unaddressable: 0, store: true };
  const check = store(['check'], env);
  if (check.status === null || (check.status !== 0 && check.stderr.startsWith('panel-store.absent'))) {
    log('no descriptions store (no omx-panel-db, or no base): nothing to store or prune');
    return { ...result, store: false };
  }
  const made = madeBy();
  const plugins = installed(lv2Path, (uri, bundle) => describeOne(`lv2:${uri}`, { bundle, env, madeBy: made }, result, log), met);
  const claps = installedClap(clapPath, { env, log });
  for (const [id, { path, sha }] of claps ?? []) {
    if (sha === null) continue;
    const { target, reason } = clapTarget(path, id);
    if (target === undefined) {
      result.unaddressable++;
      log(`clap ${JSON.stringify(id)} (${path}): skipped, its identity cannot be written: ${reason}`);
      continue;
    }
    describeOne(target, { sha256: sha, env, madeBy: made }, result, log);
  }
  const installedOf = { lv2: plugins, clap: claps };
  const list = store(['list'], env);
  if (list.status !== 0) {
    result.failed++;
    log(`the layer's keys cannot be listed: ${list.stderr.trim()}`);
    return result;
  }
  for (const line of list.stdout.split('\n').filter(Boolean)) {
    const [sha, format, uri, how] = line.split('\t');
    const now = installedOf[format];
    if (!now || now.get(uri)?.sha === sha) continue;
    if (now.has(uri) && now.get(uri).sha === undefined) continue; // installed, and no key can be made of it: not known to be another
    if (how === 'edited') {
      log(`kept ${format}:${uri} (${sha.slice(0, 12)}): a person edited it, and ${now.has(uri) ? 'another binary is installed' : 'its plugin is no longer installed'}`);
      continue;
    }
    const r = store(['remove', '--sha256', sha, '--format', format, '--uri', uri], env);
    if (r.status === 0) {
      result.pruned++;
      log(`pruned ${format}:${uri} (${sha.slice(0, 12)}): ${now.has(uri) ? 'another binary is installed' : 'no longer installed'}`);
    } else {
      result.failed++;
      log(`${format}:${uri}: cannot prune: ${r.stderr.trim()}`);
    }
  }
  assert(['described', 'held', 'noDescriptor', 'pruned', 'failed', 'unaddressable'].every((k) => Number.isInteger(result[k]) && result[k] >= 0), 'panel-sync: the counts are counts');
  return result;
}

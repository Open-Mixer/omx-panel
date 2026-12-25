// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/*
 * panel-sync.mjs — the store half of `omx-panel-sync`, the one pass (docs/descriptions-store.md section 6): each
 * LV2 plugin on the LV2 search list and each CLAP plugin `omx-clap-scan` finds on the CLAP search list gets
 * its entry once (`describePlugin`: read, else derived and written to the layer of the effective uid), then that layer
 * loses the entries of plugins no longer installed: a key whose URI or CLAP id no installed plugin declares now, or whose
 * binary's SHA-256 is another. No other layer is opened for writing. With no `omx-clap-scan` on PATH the CLAP plugins
 * cannot be listed: none is described and no CLAP key is pruned, and the pass says so once. The generators run after
 * it, from bin/omx-panel-sync.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clapAddress } from '@openmixer/plugin-hostd-protocol/identity';
import { describePlugin, madeBy, PluginRefusal } from './describe-plugin.mjs';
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

const sha256Of = (file) => {
  try {
    return createHash('sha256').update(readFileSync(file)).digest('hex');
  } catch {
    return null; // no binary to key it by: it is not installed as a plugin a host can load
  }
};

/**
 * Each installed LV2 plugin, by the first bundle on the list declaring it, described into the store as its bundle is
 * read (`describe`, given the plugin's URI, its bundle and its binary's SHA-256); answers Map uri -> { sha } (null: no
 * binary to key it by, not described), the prune's view of what is installed. One bundle is held at a time: the pass's
 * memory does not grow with the installed set (holding every bundle read was ~10 bytes of heap per TTL byte, ~1.3 GB
 * for a Pi's list against the 524 MB heap its unit's MemoryMax=1G gives node, #325).
 * PRE: `lv2Path` is a string and `describe` a function.
 * POST: every entry says `sha`, a digest or null.
 */
function installed(lv2Path, describe) {
  assert(typeof lv2Path === 'string' && typeof describe === 'function', 'panel-sync: installed: PRE: a search list and a describe function');
  const out = new Map();
  for (const dir of installedBundles(lv2Path)) {
    let b;
    try {
      b = readInstalledBundle(dir);
    } catch {
      continue;
    }
    for (const uri of b?.plugins ?? []) {
      if (out.has(uri)) continue;
      let binary = null;
      try {
        binary = fileURLToPath(binaryOf(b, uri));
      } catch {
        // no binary to key it by: it is not installed as a plugin a host can load
      }
      const sha = binary && sha256Of(binary);
      out.set(uri, { sha });
      if (sha !== null) describe(uri, b, sha);
    }
  }
  assert([...out.values()].every((e) => e.sha === null || typeof e.sha === 'string'), 'panel-sync: installed: POST: every entry says its sha');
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
 * Each installed CLAP plugin by its id, the first file on the list holding it, with that file's SHA-256 (null:
 * unreadable); null when `omx-clap-scan` is not on PATH or its answer cannot be read, so nothing can be said of what is
 * installed. A file the scanner cannot read holds no plugin; an empty list (no directory exists) is no plugin installed.
 */
export function installedClap(clapPath, { env = process.env, log = () => {} } = {}) {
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
  for (const file of scan.files ?? []) {
    if (!Array.isArray(file.plugins)) continue;
    const sha = sha256Of(file.path);
    for (const p of file.plugins) if (typeof p?.id === 'string' && p.id && !out.has(p.id)) out.set(p.id, { path: file.path, sha });
  }
  return out;
}

/** One plugin described into the store, counted into `result`. */
function describeOne(target, o, result, log) {
  try {
    describePlugin({ target, ...o });
    result.described++;
  } catch (e) {
    if (!(e instanceof PluginRefusal)) throw e;
    if (e.reason === 'no-descriptor') result.noDescriptor++;
    else result.failed++;
    log(`${target}: ${e.message}`);
  }
}

/**
 * The pass's store half. Returns { described, noDescriptor, pruned, failed } and logs each plugin it could not store and
 * each key it pruned; `failed` counts the store's refusals (a plugin with no descriptor is no failure: nothing to derive).
 *
 * PRE: `lv2Path` and `clapPath` are strings, colon-separated search lists (an empty string is an empty list); `log` is a
 * function. Checked before the store is asked anything: a TypeError otherwise.
 * POST: `{ described, noDescriptor, pruned, failed, store }`, the four counts whole numbers; `store` false (all counts 0,
 * nothing written or pruned) when there is no store to reach; otherwise only the effective uid's layer was written: each
 * installed plugin's entry once, and each key of a plugin no longer installed (or installed as another binary) pruned.
 * @param {{ lv2Path: string, clapPath?: string, env?: NodeJS.ProcessEnv, log?: (line: string) => void }} o
 */
export function pass({ lv2Path, env = process.env, clapPath = env.CLAP_PATH || clapDefaultPath(env), log = () => {} }) {
  if (typeof lv2Path !== 'string') throw new TypeError(`panel-sync pass: lv2Path is a search list string, not ${typeof lv2Path}`);
  if (typeof clapPath !== 'string') throw new TypeError(`panel-sync pass: clapPath is a search list string, not ${typeof clapPath}`);
  if (typeof log !== 'function') throw new TypeError(`panel-sync pass: log is a function, not ${typeof log}`);
  const result = { described: 0, noDescriptor: 0, pruned: 0, failed: 0, store: true };
  const check = store(['check'], env);
  if (check.status === null || (check.status !== 0 && check.stderr.startsWith('panel-store.absent'))) {
    log('no descriptions store (no omx-panel-db, or no base): nothing to store or prune');
    return { ...result, store: false };
  }
  const made = madeBy();
  const plugins = installed(lv2Path, (uri, bundle, sha) => describeOne(`lv2:${uri}`, { bundle, sha256: sha, env, madeBy: made }, result, log));
  const claps = installedClap(clapPath, { env, log });
  for (const [id, { path, sha }] of claps ?? []) {
    if (sha !== null) describeOne(clapAddress(path, id), { sha256: sha, env, madeBy: made }, result, log);
  }
  const installedOf = { lv2: plugins, clap: claps };
  const list = store(['list'], env);
  if (list.status !== 0) {
    result.failed++;
    log(`the layer's keys cannot be listed: ${list.stderr.trim()}`);
    return result;
  }
  for (const line of list.stdout.split('\n').filter(Boolean)) {
    const [sha, format, uri] = line.split('\t');
    const now = installedOf[format];
    if (!now || now.get(uri)?.sha === sha) continue;
    const r = store(['remove', '--sha256', sha, '--format', format, '--uri', uri], env);
    if (r.status === 0) {
      result.pruned++;
      log(`pruned ${format}:${uri} (${sha.slice(0, 12)}): ${now.has(uri) ? 'another binary is installed' : 'no longer installed'}`);
    } else {
      result.failed++;
      log(`${format}:${uri}: cannot prune: ${r.stderr.trim()}`);
    }
  }
  assert(['described', 'noDescriptor', 'pruned', 'failed'].every((k) => Number.isInteger(result[k]) && result[k] >= 0), 'panel-sync: the counts are counts');
  return result;
}

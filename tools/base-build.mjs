// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/*
 * base-build.mjs — `omx-panel base --in <inputs> --out <file>`: the descriptions store's base, built centrally
 * (docs/descriptions-store.md section 6, lane 5). Each input directory (in byte order of its name) holds `key.json`
 * ({ sha256: [...], format, uri }: the digest of each build of the reference set's binary), `descriptor.json`, and for an LV2 plugin `bundle/` (its manifest
 * and TTL). One entry is written under each digest. Each entry is the one derivation every producer makes (`deriveEntry`), its source the store's hash of the
 * input as installed; the entries go to `omx-panel-db build`, which writes the file. `built_from` is the BUILT_FROM.txt
 * beside the inputs when `git archive` substituted it, else the commit git says the inputs are at, else the build is
 * refused `built-from-unknown`.
 *
 * `--set <file>` (repeated; `base/sets/<set>.json`, written by `omx-panel base-inputs`) holds the built base to its
 * reference sets: every plugin a set lists, in every format it lists, is answered under each digest of its input from the base with a description that
 * has controls, or the build is refused `base-incomplete` naming each one that is not, and no file is left. An empty set
 * is refused: a set that names nothing would hold an empty base to nothing. `checkBase` is the same check over a
 * built file (a package's), from the inputs it was built from.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { deriveEntry, madeBy, PluginRefusal, storeCommand } from './describe-plugin.mjs';
import { readInstalledBundle } from './lv2-complement.mjs';
import { addressFormats } from './vocabulary.mjs';

const COMMIT = /^[0-9a-f]{40}$/;

/** The commit the inputs were built from: BUILT_FROM.txt (substituted by git archive), else git's HEAD, else a refusal. */
export function builtFrom(inDir, env = process.env) {
  const file = join(dirname(inDir), 'BUILT_FROM.txt');
  const stated = existsSync(file) ? readFileSync(file, 'utf8').trim() : '';
  if (COMMIT.test(stated)) return stated;
  const git = spawnSync('git', ['-C', inDir, 'rev-parse', 'HEAD'], { encoding: 'utf8', env });
  const head = git.status === 0 ? git.stdout.trim() : '';
  if (COMMIT.test(head)) return head;
  // git's own word: "not a git repository" and "dubious ownership" (a checkout another user owns) read alike otherwise
  const said = (git.error?.message ?? git.stderr ?? '').trim().split('\n')[0];
  throw new PluginRefusal(`built-from-unknown: ${file} holds no commit (${stated || 'absent'}) and ${inDir} is not in a git checkout${said ? ` (git: ${said})` : ''}`, 'built-from-unknown');
}

const byteOrder = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));

/**
 * The input directories under `inDir`, in byte order of their names, each with its key.
 * PRE: `inDir` is a directory's path. Checked: a TypeError otherwise.
 * POST: `{ name, dir, key }` each, `key.sha256` one digest or more; or a PluginRefusal naming the input that has none. Checked.
 */
function inputDirs(inDir) {
  if (typeof inDir !== 'string' || inDir === '') throw new TypeError('base-build inputDirs: inDir is the path of a directory');
  return readdirSync(inDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort(byteOrder).map((name) => {
    const dir = join(inDir, name);
    let key;
    try {
      key = JSON.parse(readFileSync(join(dir, 'key.json'), 'utf8'));
    } catch (e) {
      throw new PluginRefusal(`input ${name}: key.json cannot be read: ${e.message}`);
    }
    if (!Array.isArray(key?.sha256) || key.sha256.length === 0 || !key.sha256.every((d) => /^[0-9a-f]{64}$/.test(d))) throw new PluginRefusal(`input ${name}: key.json states no digests: sha256 is a list, one for each build of the binary`);
    return { name, dir, key };
  });
}

/**
 * A set file's members as { input, format, uri }, `input` the name of the member's input directory
 * (`<set>-<format>-<name>`): a member names its plugin under a format word of plugin-db's
 * PLUGIN_DB_ADDRESS_FORMATS (vocabulary.addressFormats), one key per format it names.
 * PRE: `file` is the path of a set file. Checked: a TypeError otherwise; a file that cannot be read or parsed is a
 * PluginRefusal naming it.
 * POST: at least one key, each a format word of the list and a string; a set naming no plugin is a PluginRefusal
 * (`base-incomplete`), never an empty list. Checked.
 */
function setKeys(file) {
  if (typeof file !== 'string' || file === '') throw new TypeError('base-build setKeys: file is the path of a set file');
  let set;
  try {
    set = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new PluginRefusal(`the set ${file} cannot be read: ${e.message}`);
  }
  const keys = (Array.isArray(set?.plugins) ? set.plugins : []).flatMap((p) => addressFormats().filter((f) => typeof p?.[f] === 'string').map((f) => ({ input: `${set.set}-${f}-${p.name}`, format: f, uri: p[f] })));
  if (keys.length === 0) throw new PluginRefusal(`the set ${file} names no plugin: an empty set is no reference set`, 'base-incomplete');
  if (!keys.every(({ format, uri }) => addressFormats().includes(format) && typeof uri === 'string')) throw new Error(`base-build setKeys: a member of ${file} is not a format word and a plugin`);
  return keys;
}

/**
 * Holds the base file `base` to the sets `sets`: each member answered from the base alone, under each digest of its
 * input, with a description that has controls.
 * PRE: `base` and `inDir` are paths, `sets` lists the set files. Checked: a TypeError otherwise.
 * POST: `{ held }`, the keys answered, one at least; or a PluginRefusal `base-incomplete` naming every member that is not. Checked.
 */
export function checkBase({ base, inDir, sets, env = process.env }) {
  if (typeof base !== 'string' || typeof inDir !== 'string' || !Array.isArray(sets)) throw new TypeError('checkBase: base and inDir are paths, sets a list of set files');
  const inputs = inputDirs(inDir);
  const scratch = mkdtempSync(join(tmpdir(), 'omx-panel-base-check-'));
  // the base alone: no system or user layer the check could read an answer from
  const only = { ...env, OMX_PANEL_STORE_BASE: base, OMX_PANEL_STORE_SYSTEM: join(scratch, 'system.sqlite'), OMX_PANEL_STORE_USER: join(scratch, 'user.sqlite') };
  const missing = [];
  let held = 0;
  try {
    for (const file of sets) {
      for (const { input: name, format, uri } of setKeys(file)) {
        const input = inputs.find((i) => i.name === name && i.key.format === format && i.key.uri === uri);
        if (!input) {
          missing.push(`${format}:${uri} (no input)`);
          continue;
        }
        const at = format === 'lv2' ? join(input.dir, 'bundle') : join(input.dir, 'descriptor.json');
        const source = storeCommand(['source', '--format', format, '--path', at], { env: only }).trim();
        for (const sha256 of input.key.sha256) {
          const answer = JSON.parse(storeCommand(['get', '--sha256', sha256, '--format', format, '--uri', uri, '--source', source, '--json'], { env: only }));
          const no = answer === null ? 'not in the base' : answer.refused ? `refused ${answer.refused}` : !Array.isArray(answer.controls) || answer.controls.length === 0 ? 'no controls' : null;
          if (no) missing.push(`${format}:${uri} (${no}${input.key.sha256.length > 1 ? `: ${sha256.slice(0, 12)}` : ''})`);
          else held++;
        }
      }
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  if (missing.length) throw new PluginRefusal(`base-incomplete: ${missing.length} of the sets' keys have no description with controls in ${base}: ${missing.join(', ')}`, 'base-incomplete');
  if (held === 0 && sets.length > 0) throw new Error('checkBase: POST: a set held names one key at least');
  return { held };
}

/**
 * One entry a key: a binary two versions of a set share gives the same key twice, and is one entry when its source is the same.
 * PRE: `entries` lists { sha256, format, uri, entry }. Checked: a TypeError otherwise.
 * POST: the entries, each key once, in their order; or a PluginRefusal naming a key with two sources. Checked.
 */
function onceEach(entries) {
  if (!Array.isArray(entries)) throw new TypeError('base-build onceEach: entries is a list');
  const by = new Map();
  for (const e of entries) {
    const key = `${e.sha256} ${e.format} ${e.uri}`;
    const held = by.get(key);
    if (held && held.entry.source !== e.entry.source) throw new PluginRefusal(`two inputs hold ${e.format}:${e.uri} under ${e.sha256} with two sources: the store keeps one entry a key (leave the digest out of the older one's key.json)`);
    if (!held) by.set(key, e);
  }
  if (by.size > entries.length) throw new Error('base-build onceEach: POST: no more entries than given');
  return [...by.values()];
}

/**
 * The base from `inDir` into `out`, held to `sets`.
 * PRE: `inDir` and `out` are paths, `sets` lists set files. Checked: a TypeError otherwise.
 * POST: `{ entries, builtFrom }`, and `held` with sets; the file is written; or a PluginRefusal for what the command
 * reports, and no file held to a set is left. Checked.
 */
export function buildBase({ inDir, out, sets = [], env = process.env }) {
  if (typeof inDir !== 'string' || typeof out !== 'string' || !Array.isArray(sets)) throw new TypeError('buildBase: inDir and out are paths, sets a list of set files');
  const commit = builtFrom(inDir, env);
  const rules = Number(storeCommand(['rules'], { env }).trim());
  const made = madeBy();
  const entries = onceEach(inputDirs(inDir).flatMap(({ name, dir, key }) => {
    const descriptorFile = join(dir, 'descriptor.json');
    let descriptor;
    try {
      descriptor = JSON.parse(readFileSync(descriptorFile, 'utf8'));
    } catch (e) {
      throw new PluginRefusal(`input ${name}: descriptor.json cannot be read: ${e.message}`);
    }
    const bundle = key.format === 'lv2' ? readInstalledBundle(join(dir, 'bundle')) : null;
    if (key.format === 'lv2' && !bundle?.plugins.includes(key.uri)) throw new PluginRefusal(`input ${name}: bundle/ declares no ${key.uri}`);
    const input = bundle ? bundle.dir : descriptorFile;
    const source = storeCommand(['source', '--format', key.format, '--path', input], { env }).trim();
    const entry = deriveEntry({ descriptor, where: descriptorFile, bundle, uri: key.uri, source, rules, madeBy: made });
    return key.sha256.map((sha256) => ({ sha256, format: key.format, uri: key.uri, entry }));
  }));
  storeCommand(['build', '--out', out, '--built-from', commit], { input: JSON.stringify(entries), env });
  if (!existsSync(out)) throw new Error(`buildBase: POST: ${out} is not written`);
  if (sets.length === 0) return { entries: entries.length, builtFrom: commit };
  try {
    const { held } = checkBase({ base: out, inDir, sets, env });
    return { entries: entries.length, builtFrom: commit, held };
  } catch (e) {
    rmSync(out, { force: true });
    throw e;
  }
}

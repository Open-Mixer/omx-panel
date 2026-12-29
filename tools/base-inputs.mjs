// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/*
 * base-inputs.mjs — `omx-panel base-inputs --set <name> --declarations <dir> --base <dir> [--lv2-path <list>]
 * [--clap-path <list>] [--build <dir>]...`: a reference set's inputs to the descriptions store's base, read from the set as installed
 * (docs/descriptions-store.md section 6, "The base is built centrally"). Each declaration under `<dir>` (a plugin
 * package's `<contractdir>/<package>/plugins/*.json`) names a plugin by its CLAP id (`plugin.id`) and its LV2 URI
 * (`plugin.uri`); each format installed gets one input, `<base>/inputs/<set>-<format>-<name>/`: `key.json` (the
 * digests of its binaries, the format, the URI or id), `descriptor.json` (the declaration's own bytes, so the CLAP
 * entry's source is the one a host computes from the same installed file) and, for LV2, `bundle/` (the bundle's TTL
 * files, the groups' and the source's input). A binary's digest is the one plugin-hostd and plugin-qualification-db key it
 * by (`binaryDigests`), and it is another in each build, so `--build <dir>`, repeated, names a directory another build of
 * the SAME version of the set is unpacked under (another architecture's or distribution's package): each plugin's binary
 * there gives its input one digest more. It is held to be that version: an LV2 bundle's TTL files are the installed ones
 * byte for byte, so the one entry is right for every build. `<base>/sets/<set>.json` lists the set: what `omx-panel base --set`
 * holds the built base to. `<base>/contract.d/<package>/` keeps the package's own domain files beside the declarations
 * (the `*.json` of `<contractdir>/<package>/`: its role meanings among them), the vocabulary the set's descriptions are
 * derived against, so a build with none of the set installed derives what a host with it installed derives; two sets of
 * one package share it, and the newer version's stays. The set's
 * earlier inputs are removed first, so a plugin gone from the set leaves the base.
 * A declared plugin installed in neither format is refused: the set would not be the set.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { binaryDigests, bundleOf, lv2DefaultPath, PluginRefusal } from './describe-plugin.mjs';
import { binaryOf } from './lv2-complement.mjs';
import { clapDefaultPath, installedClap } from './panel-sync.mjs';

/**
 * The order of two names by their bytes, the same in every locale.
 * PRE: none: names and digests, which are text.
 * POST: none (below 0, 0 or above 0, as a sort takes it).
 */
const byteOrder = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));
const NAME = /^[a-z0-9][a-z0-9._-]*$/;

/** The set's declarations, in byte order of their file names: { name, file, bytes, lv2, clap, version }. */
function declarations(dir) {
  let files;
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort(byteOrder);
  } catch (e) {
    throw new PluginRefusal(`the declarations directory ${dir} cannot be read: ${e.code ?? e.message}`);
  }
  return files.map((f) => {
    const file = join(dir, f);
    const bytes = readFileSync(file);
    let d;
    try {
      d = JSON.parse(bytes.toString('utf8'));
    } catch (e) {
      throw new PluginRefusal(`${file} is no JSON: ${e.message}`);
    }
    const p = d?.plugin ?? {};
    if (!Array.isArray(d?.controls)) throw new PluginRefusal(`${file} is no descriptor: it states no controls`);
    return { name: basename(f, '.json'), file, bytes, lv2: p.uri ?? (p.format === 'lv2' ? p.id : undefined), clap: p.format === 'clap' ? p.id : undefined, version: p.version };
  });
}

/**
 * What another build of the set holds: its LV2 bundles and its CLAP files, by base name.
 * PRE: `dir` is a directory. Checked: a PluginRefusal otherwise.
 * POST: `{ dir, lv2, clap }`, two Maps name -> path, one of them at least not empty; or a PluginRefusal. Checked.
 */
function otherBuild(dir) {
  let found;
  try {
    found = readdirSync(dir, { withFileTypes: true, recursive: true });
  } catch (e) {
    throw new PluginRefusal(`--build ${dir} cannot be read: ${e.code ?? e.message}`);
  }
  const named = (what, suffix) => new Map(found.filter((e) => e[what]() && e.name.endsWith(suffix)).map((e) => [e.name, join(e.parentPath, e.name)]));
  const build = { dir, lv2: named('isDirectory', '.lv2'), clap: named('isFile', '.clap') };
  if (build.lv2.size + build.clap.size === 0) throw new PluginRefusal(`--build ${dir} holds no LV2 bundle and no CLAP file: it is no build of the set`);
  return build;
}

/**
 * The TTL files directly in a directory, in byte order.
 * PRE: none: for a directory that cannot be read, the error of the read.
 * POST: none (their names).
 */
const ttlOf = (dir) => readdirSync(dir).filter((n) => n.endsWith('.ttl')).sort(byteOrder);

/**
 * The installed bundle's binary as another build made it.
 * PRE: `build` is an otherBuild; `binary` is a file of `bundle`. Checked: a TypeError otherwise.
 * POST: the path of the binary in a bundle whose TTL files are the installed bundle's byte for byte; or a PluginRefusal
 * naming what is not there or is another version's.
 */
function lv2InBuild(build, bundle, binary) {
  if (!build?.lv2 || relative(bundle.dir, binary).startsWith('..')) throw new TypeError('base-inputs lv2InBuild: a build, a bundle and its binary');
  const name = basename(bundle.dir);
  const dir = build.lv2.get(name);
  if (!dir) throw new PluginRefusal(`--build ${build.dir} holds no ${name}: it is not the set as installed`);
  const [here, there] = [ttlOf(bundle.dir), ttlOf(dir)];
  const other = here.length !== there.length || here.some((f, i) => f !== there[i] || !readFileSync(join(bundle.dir, f)).equals(readFileSync(join(dir, f))));
  if (other) throw new PluginRefusal(`--build ${build.dir}: the TTL files of ${name} are not the installed ones: it is another version of the set`);
  return join(dir, relative(bundle.dir, binary));
}

/**
 * The digests one input is keyed by: one for each build of the plugin's binary.
 * PRE: `files` names one binary at least. Checked: a TypeError otherwise.
 * POST: at least one digest, each once, in byte order; or a PluginRefusal naming a file no key can be made of. Checked.
 */
function digestsOf(files, env) {
  if (!Array.isArray(files) || files.length === 0) throw new TypeError('base-inputs digestsOf: files names one binary at least');
  const digests = binaryDigests(files, { env });
  const none = digests.indexOf(null);
  if (none >= 0) throw new PluginRefusal(`${files[none]} cannot be read, or is no whole binary: no key can be made of it`);
  const out = [...new Set(digests)].sort(byteOrder);
  if (out.length === 0) throw new Error('base-inputs digestsOf: POST: one digest at least');
  return out;
}

/**
 * Whether the version `a` is older than `b`: their numbers compared one by one, a missing one 0.
 * PRE: none: a version is text, and what is no number counts 0.
 * POST: none (true or false).
 */
const older = (a, b) => {
  const [x, y] = [a, b].map((v) => String(v).split('.').map((n) => Number.parseInt(n, 10) || 0));
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0);
  return false;
};

/**
 * The version a package's domain files state (their MANIFEST.json), '' when they state none.
 * PRE: none: a directory with no manifest states no version.
 * POST: none (a text).
 */
const domainVersion = (dir) => {
  const manifest = join(dir, 'MANIFEST.json');
  return existsSync(manifest) ? String(JSON.parse(readFileSync(manifest, 'utf8')).version ?? '') : '';
};

/**
 * The set's inputs written under `base`. Returns { set, inputs, plugins } (the set file's path, the inputs written, the
 * set's members). Throws a PluginRefusal for what the command reports.
 * `builds` names the directories other builds of the same version are unpacked under.
 * PRE: `set` is a set name (lowercase letters, digits, '.', '_' and '-'); `declarationsDir` holds a declaration; each of
 * `builds` holds a build. Checked: a PluginRefusal naming the argument otherwise, before anything is written.
 * POST: { set, inputs, plugins }, the set's inputs written under `base`/inputs; or a PluginRefusal.
 */
export function writeInputs({ set, declarationsDir, base, builds = [], env = process.env, lv2Path = lv2DefaultPath(env), clapPath = clapDefaultPath(env) }) {
  if (!NAME.test(set)) throw new PluginRefusal(`--set ${set} is no set name: lowercase letters, digits, '.', '_' and '-'`);
  const decls = declarations(declarationsDir);
  if (decls.length === 0) throw new PluginRefusal(`${declarationsDir} holds no declaration: an empty set is no reference set`);
  const claps = installedClap(clapPath, { env });
  if (claps === null) throw new PluginRefusal('omx-clap-scan is not on PATH, or answered no JSON: the CLAP plugins cannot be listed (install omx-clap-host)');
  const others = builds.map(otherBuild);
  const inputsDir = join(base, 'inputs');
  mkdirSync(inputsDir, { recursive: true });
  for (const d of readdirSync(inputsDir)) if (d.startsWith(`${set}-lv2-`) || d.startsWith(`${set}-clap-`)) rmSync(join(inputsDir, d), { recursive: true, force: true });
  const members = [];
  const written = [];
  const put = (dirName, key, decl) => {
    const dir = join(inputsDir, dirName);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'key.json'), `${JSON.stringify(key, null, 2)}\n`);
    writeFileSync(join(dir, 'descriptor.json'), decl.bytes);
    written.push(dirName);
    return dir;
  };
  for (const decl of decls) {
    const member = { name: decl.name };
    if (decl.lv2) {
      let bundle = null;
      try {
        bundle = bundleOf(decl.lv2, lv2Path);
      } catch (e) {
        if (!(e instanceof PluginRefusal)) throw e;
      }
      if (bundle) {
        const binary = fileURLToPath(binaryOf(bundle, decl.lv2));
        const dir = put(`${set}-lv2-${decl.name}`, { sha256: digestsOf([binary, ...others.map((o) => lv2InBuild(o, bundle, binary))], env), format: 'lv2', uri: decl.lv2 }, decl);
        mkdirSync(join(dir, 'bundle'));
        for (const f of ttlOf(bundle.dir)) copyFileSync(join(bundle.dir, f), join(dir, 'bundle', f));
        member.lv2 = decl.lv2;
      }
    }
    const clap = decl.clap && claps.get(decl.clap);
    if (clap?.sha) {
      const files = [clap.path, ...others.map((o) => o.clap.get(basename(clap.path)) ?? join(o.dir, basename(clap.path)))];
      put(`${set}-clap-${decl.name}`, { sha256: digestsOf(files, env), format: 'clap', uri: decl.clap }, decl);
      member.clap = decl.clap;
    }
    if (!member.lv2 && !member.clap) throw new PluginRefusal(`${decl.file}: ${decl.name} is installed in no format (LV2 search list ${lv2Path}, CLAP search list ${clapPath})`);
    members.push(member);
  }
  // the package's domain files, the vocabulary the derivation reads beside its declarations
  const pkgDir = dirname(resolve(declarationsDir));
  const contractDir = join(base, 'contract.d', basename(pkgDir));
  if (!older(domainVersion(pkgDir), domainVersion(contractDir))) {
    rmSync(contractDir, { recursive: true, force: true });
    mkdirSync(contractDir, { recursive: true });
    for (const f of readdirSync(pkgDir, { withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith('.json')).map((e) => e.name).sort(byteOrder)) copyFileSync(join(pkgDir, f), join(contractDir, f));
  }
  const versions = [...new Set(decls.map((d) => d.version).filter(Boolean))].sort(byteOrder);
  const setFile = join(base, 'sets', `${set}.json`);
  mkdirSync(join(base, 'sets'), { recursive: true });
  writeFileSync(setFile, `${JSON.stringify({ set, versions, plugins: members }, null, 2)}\n`);
  return { set: setFile, inputs: written.length, plugins: members.length };
}

#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/*
 * omx-panel <verb> ...
 *
 *   validate <skin.json | skin package directory>...     a skin against the schema; exit 0 valid, 1 not, 2 usage or read
 *   layout --descriptor <file> [--panel <file>] [--ns <label-key namespace>] [--canonical | --pages [--per-page N] [--easy-first] [--value <symbol>=<n>]...]
 *                                                        the panel laid out from a descriptor, as JSON (or its canonical
 *                                                        serialisation, or its pages of eight, the Easy ones first)
 *   describe --descriptor <file> [--panel <file>] [--skin <skin.json>] [--ns <label-key namespace>] [--remote <file>] [--pages --per-page N | --layout]
 *                                                        the one derivation (tools/describe.mjs): { description, refusals } as JSON, or with
 *                                                        --pages just the pages, the Easy ones first, cut at N by the one cut;
 *                                                        with --layout the derived layout it was made from, what the renderer
 *                                                        draws (no skin: a skin reorders the description, not the layout)
 *   describe --stored <answer.json> --format <lv2|clap> [--skin <skin.json>] [--remote <file>] [--pages [--per-page N]]
 *                                                        the same output cut from a descriptions-store entry: the answer
 *                                                        omx-panel-db get --json printed, read by storedOf and cut by
 *                                                        describeFromStored; no descriptor, no layout (an entry holds none)
 *   describe --plugin <target> [--descriptor <file>] [--sha256 <hex>] --store
 *                                                        tools/describe-plugin.mjs: one plugin's entry in the descriptions
 *                                                        store, printed as the store's get answers it; derived, with the LV2
 *                                                        groups the complement infers, and written to the layer of the
 *                                                        effective uid only when no layer holds it
 *   sync [--lv2-path <list>] [--clap-path <list>] [--record <file> --pending <file>]
 *                                                        tools/panel-sync.mjs: the store half of omx-panel-sync, one pass:
 *                                                        each installed LV2 and CLAP plugin's entry once, then the layer
 *                                                        of the effective uid pruned of plugins no longer installed; with
 *                                                        --record (tools/pass-record.mjs) nothing at all when nothing the
 *                                                        recorded pass read changed: exit 3, or 4 when that pass left
 *                                                        something undone and is not due again
 *   sync --settle <file> --record <file> [--failed <steps>]
 *                                                        the pass whose --pending file is named is over, with the steps that
 *                                                        did not end well, ';' joined: its record is written
 *   base --in <inputs> (--out <file> [--set <set.json>]... | --check <file> --set <set.json>...)
 *                                                        tools/base-build.mjs: the descriptions store's base from the inputs
 *                                                        directory (key.json, descriptor.json, an LV2 bundle/ each),
 *                                                        written by omx-panel-db build and held to its reference sets:
 *                                                        each set plugin with a description with controls; --check holds
 *                                                        a built base to them
 *   base-inputs --set <name> --declarations <dir> --base <dir> [--lv2-path <list>] [--clap-path <list>] [--build <dir>]...
 *                                                        tools/base-inputs.mjs: a reference set's inputs and set file, from
 *                                                        its declarations and its plugins as installed
 *   search-path lv2|clap [--first <dir> | --system]       tools/search-paths.mjs: the default search list of that kind, ':'
 *                                                        joined, ~ the caller's HOME: plugin-hostd-protocol's domain
 *                                                        search-paths read, the list the shell scripts take (N7); a domain
 *                                                        that is not installed exits 1 naming the file
 *   compare switch|copy --to <A..D>, compare undo|redo   tools/compare.mjs over stdin and stdout: { doc, ring, captures, values }
 *   compare describe                                       the document's format, its slots and the ring bound, as JSON (#23)
 *                                                        in, { doc, ring, moves, unknown } out
 *   modgui ...                                           tools/modgui-gen.mjs: a plugin's MOD GUI from its descriptor
 *   picture --descriptor <file> [--panel <file>] --png <out.png> [--stem <name>] [--scale S] [--style <style>]
 *                                                        tools/panel-picture.mjs: a PNG of the panel drawn from the descriptor
 *                                                        and the declared panel alone, every control at its default, by the
 *                                                        renderer (omx-panel-render)
 *   import <bundle.lv2> --out <skins dir> [--plugin <uri>]  tools/modgui-import.mjs: a MOD GUI bundle into a skin package
 *   gui-stage --set <file> --descriptors <dir> --package <name> --out <dir>   tools/gui-stage.mjs: a known set's GUI files, key-gated
 *   complement --out <dir> [--lv2-path <list>] [--state <dir>] [--only <bundle.lv2>]... [--remove] [--dry-run | --check]
 *              [--verbose]
 *                                                        tools/lv2-complement.mjs: a replacing LV2 bundle with the inferred
 *                                                        port groups, for each installed bundle that needs one
 *   look [--check]                                       tools/look.mjs: tools/look.json from the colour roles
 *   skin --library (tk|nuxt) (<skin id | skin directory> | --list)
 *                                                        tools/skin.mjs: a house skin's tk file rendered into the Zynthian
 *                                                        look preset zynthian-sys installs (config/ui-looks/<skin id>.sh),
 *                                                        or the ids of the skins that carry one
 *   copies <tree> | --self-test                          tools/copies-check.mjs: no tracked file copies what omx-panel renders or ships
 *   vocabulary [<package>/<name>]...                     where each installed source is read from, read: the contract
 *                                                        directories, the meanings, the standard units, the units the
 *                                                        param-contract extension serves and each descriptor named; exit 1
 *                                                        when one is missing
 *   descriptors --installed                              each installed plugin descriptor file, one path per line
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateSkin } from '../lib/validate.mjs';

// A reader that stops early (head, grep -q) closes the pipe: stop writing and exit 0, as a filter does (#42).
process.stdout.on('error', (err) => {
  if (err.code === 'EPIPE') process.exit(0);
  throw err;
});

const HERE = dirname(fileURLToPath(import.meta.url));
const TOOLS = join(HERE, '..', 'tools');
const USAGE = 'usage: omx-panel validate <skin.json | skin package directory>...\n'
  + '       omx-panel layout --descriptor <file> [--panel <file>] [--ns <namespace>] [--canonical | --pages [--per-page N] [--easy-first] [--value <symbol>=<n>]...]\n'
  + '       omx-panel describe --descriptor <file> [--panel <file>] [--skin <skin.json>] [--ns <namespace>] [--remote <file>] [--pages [--per-page N] | --layout]\n'
  + '       omx-panel describe --stored <answer.json> --format <lv2|clap> [--skin <skin.json>] [--remote <file>] [--pages [--per-page N]]\n'
  + '       omx-panel describe --plugin <target> [--descriptor <file>] [--sha256 <hex>] --store   (lv2:<uri> or clap:<path>#<id>)\n'
  + '       omx-panel sync [--lv2-path <list>] [--clap-path <list>] [--record <file> --pending <file>]   (the store half of omx-panel-sync)\n'
  + '       omx-panel sync --settle <file> --record <file> [--failed <step;step>]   (the end of that pass)\n'
  + '       omx-panel base --in <inputs> (--out <file> [--set <set.json>]... | --check <file> --set <set.json>...)   (the descriptions store\'s base)\n'
  + '       omx-panel base-inputs --set <name> --declarations <dir> --base <dir> [--lv2-path <list>] [--clap-path <list>] [--build <dir>]...\n'
  + '       omx-panel compare (switch | copy) --to <A..D> | undo | redo   (JSON on stdin and stdout)\n'
  + '       omx-panel compare describe   (the format, the slots and the ring bound, as JSON)\n'
  + '       omx-panel modgui (--descriptor <file> | --installed <package>/<name>) [--panel <file>] --out <bundle.lv2> [--easy-first] [--check] [--no-films | --films-only]\n'
  + '       omx-panel picture --descriptor <file> [--panel <file>] --png <out.png> [--stem <name>] [--scale S] [--style <style>]\n'
  + '       omx-panel import <bundle.lv2> --out <skins dir> [--plugin <uri>]\n'
  + '       omx-panel complement --out <dir> [--lv2-path <list>] [--state <dir>] [--only <bundle.lv2>]... [--remove] [--dry-run | --check] [--verbose]\n'
  + '       omx-panel look [--check]\n'
  + '       omx-panel skin --library (tk|nuxt) (<skin id | skin directory> | --list)\n'
  + '       omx-panel copies <tree> | --self-test\n'
  + '       omx-panel vocabulary [<package>/<name>]...\n'
  + '       omx-panel descriptors --installed\n'
  + '       omx-panel search-path (lv2 | clap) [--first <dir> | --system]   (the declared default list, \':\' joined, ~ under $HOME)\n'
  + '       omx-panel --version\n';

const [command, ...args] = process.argv.slice(2);

/** package.json sits beside bin/ in the tree and the installed package, and two up from dist/bin in the npm one. */
const packageVersion = () => JSON.parse(readFileSync(['..', '../..'].map((up) => join(HERE, up, 'package.json')).find(existsSync), 'utf8')).version;

/** The owner's sentences (schema/codes.json, spec 7.11), beside tools/ in the tree, dist and the installed package. */
const CODES = Object.values(JSON.parse(readFileSync(join(HERE, '..', 'schema', 'codes.json'), 'utf8')).codes);

/** `CODE: <en sentence>` for a code this package owns, its placeholders filled from `args`; `CODE:` otherwise. */
const said = (code, args = {}) => {
  const entry = CODES.find((e) => e.code === code);
  return entry ? `${code}: ${entry.text.en.replace(/\{([^{}]*)\}/g, (m, k) => (args[k] === undefined ? m : String(args[k])))}` : `${code}:`;
};

/** A verb that is a tool of its own: run it with the same node, its exit status this command's. */
const tool = (file) => process.exit(spawnSync(process.execPath, [join(TOOLS, file), ...args], { stdio: 'inherit' }).status ?? 1);

function validate(targets) {
  if (targets.length === 0) {
    process.stderr.write(USAGE);
    process.exit(2);
  }
  let failed = 0;
  for (const target of targets) {
    let file = target;
    try {
      if (statSync(target).isDirectory()) file = join(target, 'skin.json');
      const result = validateSkin(JSON.parse(readFileSync(file, 'utf8')));
      if (result.ok) {
        process.stdout.write(`ok   ${file}\n`);
      } else {
        failed++;
        for (const e of result.errors) process.stdout.write(`FAIL ${file} ${e.code} ${e.path} ${e.message}\n`);
      }
    } catch (err) {
      process.stderr.write(`omx-panel: ${file}: ${err.message}\n`);
      process.exit(2);
    }
  }
  process.exit(failed ? 1 : 0);
}

async function layout(argv) {
  const opt = (flag) => {
    const k = argv.indexOf(flag);
    return k >= 0 ? argv[k + 1] : undefined;
  };
  const file = opt('--descriptor');
  if (!file) {
    process.stderr.write(USAGE);
    process.exit(2);
  }
  const { panelLayout, panelCanonical, pagesOf } = await import(join(TOOLS, 'panel-description.mjs'));
  let x;
  try {
    const descriptor = JSON.parse(readFileSync(file, 'utf8'));
    const panel = opt('--panel') ? JSON.parse(readFileSync(opt('--panel'), 'utf8')) : undefined;
    if (descriptor.easy === undefined && descriptor.origin === 'scanned' && argv.includes('--easy-first')) {
      const { easyFromInstalled } = await import(join(TOOLS, 'easy-installed.mjs'));
      const { installedDescriptorFiles } = await import(join(TOOLS, 'vocabulary.mjs'));
      const easy = easyFromInstalled(descriptor, installedDescriptorFiles().map((f) => JSON.parse(readFileSync(f, 'utf8'))));
      if (easy) descriptor.easy = easy;
    }
    x = panelLayout(descriptor, { panel, ns: opt('--ns'), where: file });
  } catch (err) {
    process.stderr.write(`omx-panel: ${err.code ? `${said(err.code, err.args)} ` : ''}${err.message}\n`);
    process.exit(1);
  }
  if (argv.includes('--canonical')) process.stdout.write(panelCanonical(x));
  else if (argv.includes('--pages')) {
    const raw = opt('--per-page');
    const perPage = raw === undefined ? undefined : /^[0-9]+$/.test(raw) ? Number(raw) : NaN;
    try {
      // --value <symbol>=<integer>, repeated: the governing values the pages are cut at (left out, the come-up ones)
      const values = {};
      argv.forEach((a, k) => {
        if (a !== '--value') return;
        const m = /^([^=]+)=(-?[0-9]+)$/.exec(argv[k + 1] ?? '');
        if (!m) throw new Error(`--value takes <symbol>=<integer>, not ${argv[k + 1]}`);
        values[m[1]] = Number(m[2]);
      });
      process.stdout.write(`${JSON.stringify(pagesOf(x, { perPage, easyFirst: argv.includes('--easy-first'), values }), null, 2)}\n`);
    } catch (err) {
      process.stderr.write(`omx-panel: ${err.message}\n`);
      process.exit(2);
    }
  }
  else process.stdout.write(`${JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? v.toString(16) : v), 2)}\n`);
}

/**
 * The description of a descriptor, for a surface that is not node (spec 7.14): the one derivation, the skin applied, and with
 * `--pages` the pages cut by the one cut at `--per-page N` (eight when left out), `--remote <file>` the host's declared
 * remote-controls pages (`[{ name, ids }]`).
 */
async function describeCommand(argv) {
  const opt = (flag) => {
    const k = argv.indexOf(flag);
    return k >= 0 ? argv[k + 1] : undefined;
  };
  if (argv.includes('--stored')) return describeStoredCommand(argv, opt);
  if (argv.includes('--plugin')) return describePluginCommand(argv, opt);
  const file = opt('--descriptor');
  if (!file) {
    process.stderr.write(USAGE);
    process.exit(2);
  }
  const { describe } = await import(join(TOOLS, 'describe.mjs'));
  const perPage = perPageOf(opt('--per-page'));
  const wantLayout = argv.includes('--layout');
  if (wantLayout && (argv.includes('--pages') || opt('--skin'))) {
    process.stderr.write(USAGE);
    process.exit(2);
  }
  try {
    const json = (f) => JSON.parse(readFileSync(f, 'utf8'));
    const out = describe(json(file), {
      withLayout: wantLayout,
      panel: opt('--panel') ? json(opt('--panel')) : undefined,
      skin: opt('--skin') ? json(opt('--skin')) : undefined,
      remote: opt('--remote') ? json(opt('--remote')) : undefined,
      ns: opt('--ns'), where: file, perPage,
    });
    if (wantLayout) {
      if (!out.description) refused(out.refusals);
      process.stdout.write(`${JSON.stringify(out.layout, (_k, v) => (typeof v === 'bigint' ? v.toString(16) : v), 2)}\n`);
    } else printDescribed(out, argv.includes('--pages'));
  } catch (err) {
    process.stderr.write(`omx-panel: ${err.code ? `${said(err.code, err.args)} ` : ''}${err.message}\n`);
    process.exit(1);
  }
}

/** `--per-page`'s value, a whole number of at least 1 (undefined when left out); anything else is a usage error. */
function perPageOf(raw) {
  const perPage = raw === undefined ? undefined : /^[0-9]+$/.test(raw) ? Number(raw) : NaN;
  if (perPage !== undefined && !(Number.isInteger(perPage) && perPage >= 1)) {
    process.stderr.write(`omx-panel: --per-page must be a whole number of at least 1, not ${raw}\n`);
    process.exit(2);
  }
  return perPage;
}

/** Each refusal as its code and its en sentence, then exit 1: there is no description to print. */
function refused(refusals) {
  for (const r of refusals) process.stderr.write(`omx-panel: ${said(r.code, r.args)}\n`);
  process.exit(1);
}

/** describe's output, one tail for a descriptor and a stored entry: `{ description, refusals }`, or with `pages` the pages alone. */
function printDescribed(out, pages) {
  if (!pages) return process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
  if (!out.description) refused(out.refusals);
  process.stdout.write(`${JSON.stringify(out.description.pages, null, 2)}\n`);
}

/**
 * The description cut from a descriptions-store entry (docs/descriptions-store.md section 11, zynthian-ui; #220), for a
 * client that is not node: `<answer.json>` is what `omx-panel-db get --json` printed for a key of `--format`, read by
 * `storedOf` and cut by `describeFromStored`, so the output is `describe`'s for the same inputs. It reads the answer, the
 * skin and the remote pages and nothing else: a descriptor, a panel, a namespace or a plugin beside it is a usage error,
 * and so is `--layout` (an entry holds no layout, so the drawn view stays derived). A refused entry prints its code and
 * exits 1; the plugin its sentence names is the answer's file, since the answer carries no key.
 * PRE: `argv` names `--stored <answer.json>` and `--format lv2|clap` with only `--skin`, `--remote`, `--per-page` and
 * `--pages` beside them, else the usage is printed and the command exits 2; the answer is an entry or a refused code.
 * POST: the cut description is printed, or the refused code (exit 1); an answer that is neither throws, exit 1.
 */
async function describeStoredCommand(argv, opt) {
  const valued = new Set(['--stored', '--format', '--skin', '--remote', '--per-page']);
  const value = (i) => argv[i] !== undefined && !argv[i].startsWith('--') && valued.has(argv[i - 1]);
  const ok = argv.every((a, i) => a === '--pages' || (valued.has(a) && value(i + 1)) || value(i));
  const format = opt('--format');
  // the formats are plugin-db's PLUGIN_DB_ADDRESS_FORMATS, read from its installed domain (tools/vocabulary.mjs)
  const { addressFormats } = await import(join(TOOLS, 'vocabulary.mjs'));
  if (!ok || !addressFormats().includes(format)) {
    process.stderr.write(USAGE);
    process.exit(2);
  }
  const perPage = perPageOf(opt('--per-page'));
  const file = opt('--stored');
  const { describeFromStored } = await import(join(TOOLS, 'describe.mjs'));
  const { storedOf } = await import(join(TOOLS, 'store-entry.mjs'));
  try {
    const json = (f) => JSON.parse(readFileSync(f, 'utf8'));
    const answer = json(file);
    const stored = storedOf(answer, format, file);
    if (!stored) {
      if (typeof answer?.refused !== 'string') throw new Error(`${file} is not an omx-panel-db get --json answer: no body and no refused code`);
      refused([{ code: answer.refused, args: { plugin: file, message: 'the stored entry is a refusal' } }]);
    }
    const out = describeFromStored(stored, {
      skin: opt('--skin') ? json(opt('--skin')) : undefined,
      remote: opt('--remote') ? json(opt('--remote')) : undefined,
      perPage,
    });
    printDescribed(out, argv.includes('--pages'));
  } catch (err) {
    process.stderr.write(`omx-panel: ${err.code ? `${said(err.code, err.args)} ` : ''}${err.message}\n`);
    process.exit(1);
  }
}

/**
 * One plugin's entry in the descriptions store (docs/descriptions-store.md 6): `--plugin <target> --store`, with
 * `--descriptor` and `--sha256` and nothing else. Without `--store` it is a usage error: never a derivation that writes nothing.
 */
async function describePluginCommand(argv, opt) {
  const allowed = new Set(['--plugin', '--descriptor', '--sha256']);
  const ok = argv.includes('--store') && argv.every((a, i) => a === '--store' || (allowed.has(a) && argv[i + 1] !== undefined) || allowed.has(argv[i - 1]));
  if (!ok || !opt('--plugin')) {
    process.stderr.write(USAGE);
    process.exit(2);
  }
  const { describePlugin, PluginRefusal } = await import(join(TOOLS, 'describe-plugin.mjs'));
  try {
    const answer = describePlugin({ target: opt('--plugin'), descriptor: opt('--descriptor'), sha256: opt('--sha256') });
    process.stdout.write(answer.endsWith('\n') ? answer : `${answer}\n`);
  } catch (err) {
    if (!(err instanceof PluginRefusal)) throw err;
    process.stderr.write(`omx-panel: ${err.message}\n`);
    process.exit(1);
  }
}

/** The exits of `omx-panel sync --record` when there is no pass to run: nothing changed, and nothing changed since a pass that left something undone. */
const UNCHANGED = 3;
const UNCHANGED_UNDONE = 4;

/**
 * The store half of the one pass (docs/descriptions-store.md 6). With `--record` and `--pending` the last pass's record is
 * asked first, before a reader of plugins is loaded: nothing changed is one line and no pass. A pass that runs takes the
 * old record away (one that is stopped halfway leaves none, so the next runs whole) and leaves its own in `--pending`
 * for `--settle`, after the generators.
 * PRE: `argv` is the command's arguments, an array of strings. Checked: a TypeError otherwise.
 * POST: the process exits 0; 1 when the store refused a plugin or a prune; 2 on usage; 3 when nothing changed since the
 * recorded pass; 4 when nothing changed since one that left something undone and it is not due again.
 */
async function syncCommand(argv) {
  if (!Array.isArray(argv)) throw new TypeError('sync: argv is an array of strings');
  const settle = argv.includes('--settle');
  const opt = flagsOf(argv, settle ? ['--settle', '--record', '--failed'] : ['--lv2-path', '--clap-path', '--record', '--pending']);
  if (!opt || (settle ? !opt['--record'] : !opt['--record'] !== !opt['--pending'])) {
    process.stderr.write(USAGE);
    process.exit(2);
  }
  const record = await import(join(TOOLS, 'pass-record.mjs'));
  if (settle) {
    record.settlePass({ pending: opt['--settle'], file: opt['--record'], failed: (opt['--failed'] ?? '').split(';').filter(Boolean) });
    process.exit(0);
  }
  const say = (line) => process.stdout.write(`omx-panel sync: ${line}\n`);
  const { defaultPathList } = await import(join(TOOLS, 'search-paths.mjs'));
  const lists = {
    lv2Path: opt['--lv2-path'] ?? (process.env.LV2_PATH || defaultPathList('lv2')),
    clapPath: opt['--clap-path'] ?? (process.env.CLAP_PATH || defaultPathList('clap')),
  };
  const last = opt['--record'] ? record.readRecord(opt['--record']) : null;
  let known, retried = null;
  if (last) {
    const now = record.inputsNow({ ...lists, contractDirs: last.contractDirs, known: last.descriptors });
    const changed = record.whatChanged(last, now);
    const undone = last.failed.length ? `; that pass left undone: ${last.failed.join(', ')}` : '';
    if (!changed && !record.triesAgain(last)) {
      say(`nothing changed since the last pass: nothing described, nothing written${undone}`);
      process.exit(undone ? UNCHANGED_UNDONE : UNCHANGED);
    }
    say(changed ? `a pass runs: ${changed}` : `the last pass is tried again${undone}`);
    known = now.descriptors;
    retried = changed ? null : last;
  }
  let inputs;
  const { noted, met } = record.filesMet();
  if (opt['--record']) {
    rmSync(opt['--record'], { force: true });
    const { contractDirs } = await import(join(TOOLS, 'vocabulary.mjs'));
    inputs = record.inputsNow({ ...lists, contractDirs: contractDirs(), known });
  }
  const { pass, storeFiles } = await import(join(TOOLS, 'panel-sync.mjs'));
  const r = pass({ ...lists, log: say, met });
  if (!Number.isInteger(r.failed) || r.failed < 0) throw new Error(`sync: the pass counted ${r.failed} failed, not a count: no exit status follows from it`);
  if (r.store) say(`${r.described} described, ${r.held} up to date, ${r.noDescriptor} with no descriptor, ${r.pruned} pruned, ${r.failed} failed${r.unaddressable ? `, ${r.unaddressable} skipped with an id that has no address` : ''}`);
  if (inputs) record.writePending(opt['--pending'], { inputs, noted, store: storeFiles(), last: retried });
  process.exit(r.failed ? 1 : 0);
}

/** Flags of a command, each given once unless it is in `repeated`; null on a usage error. */
function flagsOf(argv, allowed, repeated = []) {
  const opt = {};
  for (let i = 0; i < argv.length; i += 2) {
    const [flag, value] = [argv[i], argv[i + 1]];
    if (!allowed.includes(flag) || value === undefined) return null;
    if (repeated.includes(flag)) (opt[flag] ??= []).push(value);
    else if (flag in opt) return null;
    else opt[flag] = value;
  }
  return opt;
}

/** Runs `fn`, reporting a PluginRefusal as `omx-panel: <message>` and exit 1. */
async function refusing(fn) {
  const { PluginRefusal } = await import(join(TOOLS, 'describe-plugin.mjs'));
  try {
    await fn();
  } catch (err) {
    if (!(err instanceof PluginRefusal)) throw err;
    process.stderr.write(`omx-panel: ${err.message}\n`);
    process.exit(1);
  }
}

/** The descriptions store's base (docs/descriptions-store.md 6): built (held to its sets), or a built one checked. Exit 0, 1 with the refusal, 2 on usage. */
async function baseCommand(argv) {
  const opt = flagsOf(argv, ['--in', '--out', '--set', '--check'], ['--set']);
  const sets = opt?.['--set'] ?? [];
  if (!opt || !opt['--in'] || !!opt['--out'] === !!opt['--check'] || (opt['--check'] && sets.length === 0)) {
    process.stderr.write(USAGE);
    process.exit(2);
  }
  const { buildBase, checkBase } = await import(join(TOOLS, 'base-build.mjs'));
  await refusing(() => {
    if (opt['--check']) {
      const r = checkBase({ base: opt['--check'], inDir: opt['--in'], sets });
      process.stdout.write(`omx-panel base: ${opt['--check']} holds a description with controls for each of the sets' ${r.held} keys\n`);
      return;
    }
    const r = buildBase({ inDir: opt['--in'], out: opt['--out'], sets });
    const held = r.held === undefined ? '' : `, each of the sets' ${r.held} keys with a description with controls`;
    process.stdout.write(`omx-panel base: ${r.entries} entries into ${opt['--out']}, built from ${r.builtFrom}${held}\n`);
  });
}

/**
 * A reference set's inputs to the base, from the set as installed (docs/descriptions-store.md 6).
 * PRE: `argv` is the command's arguments, an array of strings. Checked: a TypeError otherwise.
 * POST: the process exits 0, 1 on a refusal, 2 on usage.
 */
async function baseInputsCommand(argv) {
  if (!Array.isArray(argv)) throw new TypeError('base-inputs: argv is an array of strings');
  const opt = flagsOf(argv, ['--set', '--declarations', '--base', '--lv2-path', '--clap-path', '--build'], ['--build']);
  if (!opt || !opt['--set'] || !opt['--declarations'] || !opt['--base']) {
    process.stderr.write(USAGE);
    process.exit(2);
  }
  const { writeInputs } = await import(join(TOOLS, 'base-inputs.mjs'));
  const { clapDefaultPath } = await import(join(TOOLS, 'panel-sync.mjs'));
  const { lv2DefaultPath } = await import(join(TOOLS, 'describe-plugin.mjs'));
  await refusing(() => {
    const r = writeInputs({
      set: opt['--set'], declarationsDir: opt['--declarations'], base: opt['--base'], builds: opt['--build'] ?? [],
      lv2Path: opt['--lv2-path'] ?? (process.env.LV2_PATH || lv2DefaultPath()),
      clapPath: opt['--clap-path'] ?? (process.env.CLAP_PATH || clapDefaultPath()),
    });
    if (![r.plugins, r.inputs].every((n) => Number.isInteger(n) && n >= 0)) throw new Error(`base-inputs: ${r.plugins} plugins and ${r.inputs} inputs are not counts`);
    process.stdout.write(`omx-panel base-inputs: ${r.plugins} plugins, ${r.inputs} inputs; the set is ${r.set}\n`);
  });
}

/** One step of Compare for a host that is not JavaScript (docs/compare.md): JSON in, JSON out, no state between runs. */
async function compare(argv) {
  const m = await import(join(TOOLS, 'compare.mjs'));
  const op = argv[0];
  if (op === 'describe') {
    // what a host that is not JavaScript needs to hold a compare document: tools/compare.mjs's own values (#23)
    process.stdout.write(`${JSON.stringify({ format: m.COMPARE_FORMAT, slots: m.COMPARE_SLOTS, ringBound: m.RING_BOUND })}\n`);
    return;
  }
  if (!['switch', 'copy', 'undo', 'redo'].includes(op)) {
    process.stderr.write(USAGE);
    process.exit(2);
  }
  const k = argv.indexOf('--to');
  const to = k >= 0 ? argv[k + 1] : undefined;
  try {
    const { doc, ring, captures = [], values = {} } = JSON.parse(readFileSync(0, 'utf8'));
    const queued = captures.reduce(m.capture, ring ?? m.emptyRing());
    const out =
      op === 'switch' ? m.switchTo(doc ?? m.emptyCompare(), values, to)
      : op === 'copy' ? m.copyTo(doc ?? m.emptyCompare(), values, to)
      : m[op](queued, values);
    process.stdout.write(`${JSON.stringify({ ring: queued, ...out })}\n`);
  } catch (err) {
    process.stderr.write(`omx-panel: ${err.code ? `${said(err.code, err.args)} ` : ''}${err.message}\n`);
    process.exit(1);
  }
}

/** Each source the layout and the MOD GUI read, read where it is installed: one line each, `ok` or `FAIL`. */
async function vocabulary(refs) {
  const v = await import(join(TOOLS, 'vocabulary.mjs'));
  let failed = 0;
  const line = (what, read) => {
    try {
      process.stdout.write(`ok   ${what} ${read()}\n`);
    } catch (err) {
      failed++;
      process.stdout.write(`FAIL ${what} ${err.message}\n`);
    }
  };
  line('contractdir', () => v.contractDirs().join(':'));
  line('meanings', () => `${v.meanings().length} from ${v.contractSchemaFile()}`);
  line('role-meanings', () => `${v.roleMeanings().size} roles from ${process.env.OMX_ROLE_MEANINGS || 'the contract directories'}`);
  line('param-units', () => `${v.standardUnits().size} units from ${v.paramDomainFile()}`);
  line('clap-encoded', () => `${v.clapEncoded().size} units from ${v.paramDomainFile()}`);
  for (const ref of refs) {
    line(`descriptor ${ref}`, () => {
      const file = v.installedDescriptorFile(ref);
      const d = JSON.parse(readFileSync(file, 'utf8'));
      if (!Array.isArray(d.controls)) throw new Error(`${file} has no controls`);
      return `${d.controls.length} controls from ${file}`;
    });
  }
  process.exit(failed ? 1 : 0);
}

/** The installed descriptor files, one path per line, from the contract directories. */
async function descriptors(argv) {
  if (argv.length !== 1 || argv[0] !== '--installed') {
    process.stderr.write(USAGE);
    process.exit(2);
  }
  const { installedDescriptorFiles } = await import(join(TOOLS, 'vocabulary.mjs'));
  for (const file of installedDescriptorFiles()) process.stdout.write(`${file}\n`);
}

/**
 * The declared default search list of one kind, one ':' line (tools/search-paths.mjs defaultPathList): what the shell
 * scripts put after MODGUI_DIR when LV2_PATH or CLAP_PATH is unset, so no script writes a folder of its own (N7).
 * `--first <dir>` puts one folder first and leaves it out of the rest (MODGUI_DIR, which lilv must meet before the
 * installed bundles). `--system` gives the system folders alone, no folder of a home: what a system unit watches.
 * PRE: argv is [lv2|clap], [lv2|clap, --system] or [lv2|clap, --first, <dir with no ':'>]; anything else is the usage, exit 2.
 * POST: a non-empty list with no empty folder on stdout, exit 0; the domain absent or without that list, its error on stderr, exit 1.
 */
async function searchPath(argv) {
  if (!Array.isArray(argv)) throw new TypeError('omx-panel search-path: argv is the arguments after the verb');
  const [kind, flag, first, ...rest] = argv;
  const firstOk = flag === undefined || flag === '--system' || (flag === '--first' && first !== undefined && first !== '' && !first.includes(':'));
  if ((kind !== 'lv2' && kind !== 'clap') || !firstOk || rest.length > 0 || (flag === '--system' && first !== undefined)) {
    process.stderr.write(USAGE);
    process.exit(2);
  }
  const { declaredSearchPath, defaultPathList } = await import(join(TOOLS, 'search-paths.mjs'));
  try {
    const declared = flag === '--system' ? declaredSearchPath(kind).filter((d) => d.startsWith('/')) : defaultPathList(kind).split(':');
    const list = first === undefined ? declared : [first, ...declared.filter((d) => d !== first)];
    if (list.length === 0 || list.includes('')) throw new Error(`the ${kind} list is empty or holds an empty folder`);
    process.stdout.write(`${list.join(':')}\n`);
  } catch (err) {
    process.stderr.write(`omx-panel search-path: ${err.message}\n`);
    process.exit(1);
  }
}

if (command === 'validate') validate(args);
else if (command === 'layout') await layout(args);
else if (command === 'describe') await describeCommand(args);
else if (command === 'compare') await compare(args);
else if (command === 'sync') await syncCommand(args);
else if (command === 'base') await baseCommand(args);
else if (command === 'base-inputs') await baseInputsCommand(args);
else if (command === 'modgui') tool('modgui-gen.mjs');
else if (command === 'picture') tool('panel-picture.mjs');
else if (command === 'import') tool('modgui-import.mjs');
else if (command === 'gui-stage') tool('gui-stage.mjs');
else if (command === 'complement') tool('lv2-complement.mjs');
else if (command === 'look' && args[0] === 'check') tool('look-check.mjs');
else if (command === 'look') tool('look.mjs');
else if (command === 'skin') tool('skin.mjs');
else if (command === 'copies') tool('copies-check.mjs');
else if (command === 'vocabulary') await vocabulary(args);
else if (command === 'descriptors') await descriptors(args);
else if (command === 'search-path') await searchPath(args);
else if (command === '--version') process.stdout.write(`omx-panel ${packageVersion()}\n`);
else {
  process.stderr.write(USAGE);
  process.exit(2);
}

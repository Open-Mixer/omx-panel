// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/**
 * The contracts of the meter words' change, each checked condition read red by a test, and each with a sabotage arm: a
 * copy of the built module with that one check removed, beside it in dist/tools, no longer refuses.
 *
 * levelMeasurements (PRE and POST checked): a METER_MEASUREMENTS word with no kind is refused, never dropped; a domain with
 * no `level` word is refused, never an empty list. meterDomainFile (PRE: none): the first `<dir>/meter/meter.json` of the
 * contract directories, undefined when none holds one. emitTemplate (PRE checked): a layout with no sections and a look
 * that is none of LOOKS are refused by name.
 *
 * The meter domain is a planted one: each case runs in a child process whose OMX_CONTRACT_PATH is a scratch contract
 * directory holding the installed packages (linked) and the planted meter/meter.json, as the domain is read once a process.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { contractDirs } from '../dist/tools/vocabulary.mjs';

const TOOLS = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'tools');
const scratch = mkdtempSync(join(tmpdir(), 'meter-words-contracts-'));
process.on('exit', () => rmSync(scratch, { recursive: true, force: true }));

/** A contract directory: every installed package but meter, linked, and a meter domain of `words` ({ const, x-group }). */
function contractDir(name, words) {
  const dir = join(scratch, name);
  mkdirSync(join(dir, 'meter'), { recursive: true });
  for (const from of contractDirs().filter(existsSync)) {
    for (const pkg of readdirSync(from)) if (pkg !== 'meter' && !existsSync(join(dir, pkg))) symlinkSync(join(from, pkg), join(dir, pkg));
  }
  if (words !== undefined) writeFileSync(join(dir, 'meter', 'meter.json'), JSON.stringify({ components: { schemas: { METER_MEASUREMENTS: { oneOf: words } } } }));
  return dir;
}

const GOOD = [{ const: 'peak', 'x-group': 'level' }, { const: 'rms', 'x-group': 'level' }, { const: 'gain-reduction', 'x-group': 'gain-reduction' }];
const NO_KIND = [{ const: 'peak', 'x-group': 'level' }, { const: 'vu' }];
const NO_LEVEL = [{ const: 'gain-reduction', 'x-group': 'gain-reduction' }];

/** levelMeasurements of `module` (a file of dist/tools) in a child over contract directory `dir`: `{ ok, value | message }`. */
function levelIn(module, dir) {
  const script = `import(${JSON.stringify(pathToFileURL(module).href)}).then((m) => { try { console.log(JSON.stringify({ ok: true, value: m.levelMeasurements() })); } catch (e) { console.log(JSON.stringify({ ok: false, message: e.message })); } });`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', env: { ...process.env, OMX_CONTRACT_PATH: dir } });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').at(-1));
}

/** meterDomainFile of `module` (a file of dist/tools) in a child over contract path `path`: `{ ok, file | message }`. */
function fileOf(module, path) {
  const script = `import(${JSON.stringify(pathToFileURL(module).href)}).then((m) => { try { console.log(JSON.stringify({ ok: true, file: m.meterDomainFile() ?? null })); } catch (e) { console.log(JSON.stringify({ ok: false, message: e.message })); } });`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', env: { ...process.env, OMX_CONTRACT_PATH: path } });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').at(-1));
}

/**
 * A copy of dist/tools/`file` beside it with the one line `guard` matches removed; `use(path)` runs on it, then it goes.
 * Each copy has a name of its own: a module is loaded once per URL, so a second copy at the first's name would be the first.
 */
let copies = 0;
async function sabotaged(file, guard, use) {
  const source = readFileSync(join(TOOLS, file), 'utf8');
  assert.match(source, guard, `the built ${file} carries the check`);
  const copy = join(TOOLS, `.sabotage-${process.pid}-${++copies}-${file}`);
  writeFileSync(copy, source.replace(guard, ''));
  try {
    return await use(copy);
  } finally {
    rmSync(copy, { force: true });
  }
}

const DESCRIPTION = join(TOOLS, 'panel-description.mjs');
const PRE_GUARD = /^ {2}if \(bad\) throw .*\n/m;
const POST_GUARD = /^ {2}if \(level\.length === 0\) throw .*\n/m;

test('levelMeasurements POST: the level words of the domain, in its order', () => {
  assert.deepEqual(levelIn(DESCRIPTION, contractDir('good', GOOD)), { ok: true, value: ['peak', 'rms'] });
});

test('levelMeasurements PRE checked: a measurement with no kind is refused, never dropped', () => {
  const r = levelIn(DESCRIPTION, contractDir('no-kind', NO_KIND));
  assert.equal(r.ok, false, `refused, not ${JSON.stringify(r.value)}`);
  assert.match(r.message, /no word or no kind.*"vu"/);
});

test('sabotage: with the PRE check removed, the word with no kind is dropped silently', async () => {
  const dir = contractDir('no-kind-sabotage', NO_KIND);
  const r = await sabotaged('panel-description.mjs', PRE_GUARD, (copy) => levelIn(copy, dir));
  assert.deepEqual(r, { ok: true, value: ['peak'] }, 'the PRE test goes red without its check');
});

test('levelMeasurements POST checked: a domain with no level word is refused, never an empty list', () => {
  const r = levelIn(DESCRIPTION, contractDir('no-level', NO_LEVEL));
  assert.equal(r.ok, false, `refused, not ${JSON.stringify(r.value)}`);
  assert.match(r.message, /no METER_MEASUREMENTS word under the level kind/);
});

test('sabotage: with the POST check removed, a domain with no level word answers an empty list', async () => {
  const dir = contractDir('no-level-sabotage', NO_LEVEL);
  const r = await sabotaged('panel-description.mjs', POST_GUARD, (copy) => levelIn(copy, dir));
  assert.deepEqual(r, { ok: true, value: [] }, 'the POST test goes red without its check');
});

test('meterDomainFile POST: the first directory holding meter/meter.json, undefined when none does', () => {
  const none = contractDir('none', undefined), first = contractDir('first', GOOD), second = contractDir('second', NO_LEVEL);
  const fileIn = (path) => {
    const script = `import(${JSON.stringify(pathToFileURL(join(TOOLS, 'vocabulary.mjs')).href)}).then((m) => console.log(JSON.stringify({ file: m.meterDomainFile() ?? null })));`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', env: { ...process.env, OMX_CONTRACT_PATH: path } });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout.trim()).file;
  };
  assert.equal(fileIn(`${none}:${first}:${second}`), join(first, 'meter', 'meter.json'));
  assert.equal(fileIn(`${second}:${first}`), join(second, 'meter', 'meter.json'));
  assert.equal(fileIn(none), null);
});

test('meterDomainFile POST checked: a meter/meter.json that is a directory is refused, never handed on', () => {
  const dir = contractDir('dir-domain', undefined);
  mkdirSync(join(dir, 'meter', 'meter.json'));
  const r = fileOf(join(TOOLS, 'vocabulary.mjs'), dir);
  assert.equal(r.ok, false, `refused, not ${JSON.stringify(r.file)}`);
  assert.match(r.message, /is no file: the meter domain is a document/);
});

test('sabotage: with the POST check removed, the directory is handed on as the domain', async () => {
  const dir = join(scratch, 'dir-domain');
  const r = await sabotaged('vocabulary.mjs', /^ {2}if \(file !== undefined && !statSync\(file\)\.isFile\(\)\) throw .*\n/m, (copy) => fileOf(copy, dir));
  assert.deepEqual(r, { ok: true, file: join(dir, 'meter', 'meter.json') }, 'the POST test goes red without its check');
});

// -- emitTemplate: the template of a panel of one control, so no domain beyond the tree's is needed
const MODGUI = join(TOOLS, 'modgui-gen.mjs');
const LAYOUT_GUARD = /^ {2}if \(!Array\.isArray\(lay\?\.sections\)\) throw .*\n/m;
const LOOK_GUARD = /^ {2}if \(!LOOKS\.includes\(lookName\)\) throw .*\n/m;
const fixture = (f) => JSON.parse(readFileSync(new URL(`./fixtures/meters/${f}`, import.meta.url), 'utf8'));

/** emitTemplate of `module` given a bad layout (`bad: 'layout'`) or a bad look (`bad: 'look'`): `{ ok, message }`. */
async function emitIn(module, bad) {
  const gen = await import(pathToFileURL(module).href);
  const panel = gen.resolvePanel(fixture('meters.descriptor.json'), { panel: fixture('meters.panel.json'), stem: 'meters' });
  const lay = gen.layout(panel);
  try {
    const html = bad === 'layout' ? gen.emitTemplate(panel, { ...lay, sections: undefined }, 'test') : gen.emitTemplate(panel, lay, 'test', 'velvet');
    return { ok: true, html };
  } catch (e) {
    return { ok: false, message: e.message };
  }
}

test('emitTemplate POST: the root wears the look it is given, and every look is a key of the switch', async () => {
  const gen = await import(pathToFileURL(MODGUI).href);
  const panel = gen.resolvePanel(fixture('meters.descriptor.json'), { panel: fixture('meters.panel.json'), stem: 'meters' });
  for (const look of gen.LOOKS) {
    const html = gen.emitTemplate(panel, gen.layout(panel), 'test', look);
    assert.match(html, new RegExp(`class="omx-pedal\\{\\{\\{cns\\}\\}\\} omx-family-[^ "]+ omx-look-${look}"`));
    for (const n of gen.LOOKS) assert.ok(html.includes(`data-look="${n}"`), `${look}: the switch has ${n}`);
  }
});

test('emitTemplate PRE checked: a layout with no sections is refused by name', async () => {
  const r = await emitIn(MODGUI, 'layout');
  assert.equal(r.ok, false);
  assert.match(r.message, /^emitTemplate: the layout has no sections/);
});

test('sabotage: with the layout check removed, the refusal is no longer the contract\'s', async () => {
  const r = await sabotaged('modgui-gen.mjs', LAYOUT_GUARD, (copy) => emitIn(copy, 'layout'));
  assert.ok(r.ok || !/^emitTemplate: /.test(r.message), 'the PRE test goes red without its check');
});

test('emitTemplate PRE checked: a look that is none of LOOKS is refused, never a class no look styles', async () => {
  const r = await emitIn(MODGUI, 'look');
  assert.equal(r.ok, false, 'refused');
  assert.match(r.message, /^emitTemplate: look 'velvet' is none of /);
});

test('sabotage: with the look check removed, a template wearing an unknown look is written', async () => {
  const r = await sabotaged('modgui-gen.mjs', LOOK_GUARD, (copy) => emitIn(copy, 'look'));
  assert.equal(r.ok, true, `the PRE test goes red without its check: ${r.message}`);
  assert.match(r.html, /omx-look-velvet/);
});

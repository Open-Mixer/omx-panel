// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/*
 * search-paths-single.test.mjs — the default plugin search paths are ONE declaration, plugin-hostd-protocol's domain
 * `search-paths` (CSD-02), and this package keeps none of its own:
 *
 *  (a) JOB PROOF: a plugin installed only in a multiarch LV2 folder (/usr/lib/aarch64-linux-gnu/lv2, which plugin-hostd
 *      searches and this package's old list of three folders did not name) is found by the default scan (`bundleOf` with
 *      the default list). The system root is a scratch directory: the domain is read from a copy whose folders are
 *      re-rooted under it, so the proof reads the declared list, not one of the test's. Red before: the old list named
 *      no multiarch folder (and put lib64 first), so the bundle was refused as declared by no bundle.
 *  (b) the CLAP default is the declared one: /usr/local/lib/clap, which the old list lacked, is on it.
 *  (c) an absent domain is refused by name.
 *  (d) RATCHET: no module of tools/ or bin/ holds two folders of a declared list; the sabotage arm plants one in a copy and
 *      watches it go red, then removes it.
 *
 * The domain is read where plugin-hostd-protocol-contract installs it; PLUGIN_HOSTD_PROTOCOL_CONTRACT_DIR names a checkout's
 * contract.d for a machine that has the package nowhere.
 */
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { bundleOf, lv2DefaultPath } from '../dist/tools/describe-plugin.mjs';
import { clapDefaultPath } from '../dist/tools/panel-sync.mjs';
import { declaredSearchPath, defaultPathList, INSTALLED_CONTRACT_DIR } from '../dist/tools/search-paths.mjs';
import { writeInputs } from '../dist/tools/base-inputs.mjs';
import { PluginRefusal } from '../dist/tools/describe-plugin.mjs';

const REAL = process.env.PLUGIN_HOSTD_PROTOCOL_CONTRACT_DIR ?? INSTALLED_CONTRACT_DIR;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** A contract directory whose search-paths domain is the real one with every /usr folder moved under `root`. */
function reRooted(root) {
  const dir = join(root, 'contract.d');
  mkdirSync(join(dir, 'search-paths'), { recursive: true });
  const text = readFileSync(join(REAL, 'search-paths', 'search-paths.json'), 'utf8').replace(/"(\/usr\/[^"]*)"/g, (_m, f) => JSON.stringify(join(root, f)));
  writeFileSync(join(dir, 'search-paths', 'search-paths.json'), text);
  return dir;
}
const scratch = () => mkdtempSync(join(tmpdir(), 'panel-search-paths-'));

test('a plugin only in a multiarch LV2 folder is found by the default scan', () => {
  const root = scratch();
  try {
    const env = { OMX_CONTRACT_PATH: reRooted(root), HOME: join(root, 'home') };
    const folder = join(root, 'usr/lib/aarch64-linux-gnu/lv2', 'multiarch-only.lv2');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'manifest.ttl'), '@prefix lv2: <http://lv2plug.in/ns/lv2core#> .\n<urn:example:multiarch-only> a lv2:Plugin .\n');
    assert.ok(declaredSearchPath('lv2', env).some((f) => f.includes('aarch64-linux-gnu')), 'the declared list names the multiarch folder');
    assert.ok(bundleOf('urn:example:multiarch-only', lv2DefaultPath(env)).plugins.includes('urn:example:multiarch-only'));
    // control: with nothing installed the same call refuses, so the answer above came from the folder
    rmSync(folder, { recursive: true });
    assert.throws(() => bundleOf('urn:example:multiarch-only', lv2DefaultPath(env)), /declared by no bundle/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the CLAP default is the declared list: /usr/local/lib/clap is on it, ~/.clap under HOME first', () => {
  const root = scratch();
  try {
    const env = { OMX_CONTRACT_PATH: reRooted(root), HOME: join(root, 'home') };
    const list = clapDefaultPath(env).split(':');
    assert.equal(list[0], join(root, 'home', '.clap'));
    assert.ok(list.includes(join(root, 'usr/local/lib/clap')));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('defaultPathList: each ~ folder is put under HOME, and left out when there is no HOME; its PRE refuses another kind', () => {
  const root = scratch();
  try {
    const dir = reRooted(root);
    const declared = declaredSearchPath('lv2', { OMX_CONTRACT_PATH: dir });
    const tilde = declared.filter((f) => f === '~' || f.startsWith('~/'));
    assert.ok(tilde.length > 0, 'the declared LV2 list holds a ~ folder');
    const withHome = defaultPathList('lv2', { OMX_CONTRACT_PATH: dir, HOME: join(root, 'home') }).split(':');
    assert.equal(withHome.length, declared.length);
    for (const f of tilde) assert.ok(withHome.includes(join(root, 'home', f.slice(1))), f);
    const noHome = defaultPathList('lv2', { OMX_CONTRACT_PATH: dir }).split(':');
    assert.equal(noHome.length, declared.length - tilde.length);
    assert.ok(noHome.every((f) => !f.startsWith('~')));
    assert.throws(() => defaultPathList('vst3', { OMX_CONTRACT_PATH: dir }), /kind is lv2 or clap/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('defaultPathList: its POST refuses a declared empty folder, the current directory to the loaders, by the domain', () => {
  const root = scratch();
  try {
    const dir = join(root, 'contract.d');
    mkdirSync(join(dir, 'search-paths'), { recursive: true });
    const list = (folders) => ({ components: { schemas: { SEARCH_PATHS_LV2: { 'x-value': { lv2: folders } } } } });
    writeFileSync(join(dir, 'search-paths', 'search-paths.json'), JSON.stringify(list([join(root, 'lv2'), ''])));
    assert.throws(() => defaultPathList('lv2', { OMX_CONTRACT_PATH: dir }), /the lv2 list holds an empty folder/);
    writeFileSync(join(dir, 'search-paths', 'search-paths.json'), JSON.stringify(list([join(root, 'lv2'), '~/.lv2'])));
    assert.equal(defaultPathList('lv2', { OMX_CONTRACT_PATH: dir }), join(root, 'lv2'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('writeInputs: its PRE refuses a set that is no set name, before anything is written under base', () => {
  const root = scratch();
  try {
    const base = join(root, 'base');
    assert.throws(() => writeInputs({ set: 'Not A Set', declarationsDir: root, base, lv2Path: '', clapPath: '' }),
      (e) => e instanceof PluginRefusal && /no set name/.test(e.message));
    assert.deepEqual(readdirSync(root), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('an absent domain is refused by name, never answered with a list of this package\'s own', () => {
  const nowhere = join(scratch(), 'nowhere');
  assert.throws(() => declaredSearchPath('lv2', { OMX_CONTRACT_PATH: nowhere, HOME: '/h' }), /search-paths/);
});

/** The files under `dir` holding two or more folders of a declared list (those with a `~` are left out: a user folder alone is no list). */
function secondLists(dir, lists) {
  const bad = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(mjs|js|ts|mts)$/.test(e.name)) {
        const text = readFileSync(p, 'utf8');
        if (lists.some((l) => l.filter((f) => text.includes(f)).length >= 2)) bad.push(p);
      }
    }
  };
  walk(dir);
  return bad;
}

test('RATCHET: no module holds a second list of the default search paths; a planted one is red and gone when removed', () => {
  const lists = ['lv2', 'clap'].map((k) => declaredSearchPath(k, { OMX_CONTRACT_PATH: REAL }).filter((f) => !f.startsWith('~')));
  assert.deepEqual(secondLists(join(ROOT, 'tools'), lists), []);
  assert.deepEqual(secondLists(join(ROOT, 'bin'), lists), []);
  const copy = scratch();
  try {
    cpSync(join(ROOT, 'tools'), copy, { recursive: true });
    assert.deepEqual(secondLists(copy, lists), []);
    const planted = join(copy, 'planted.mjs');
    writeFileSync(planted, `export const DIRS = ['${lists[0][0]}', '${lists[0][1]}'];\n`);
    assert.deepEqual(secondLists(copy, lists), [planted]);
    rmSync(planted);
    assert.deepEqual(secondLists(copy, lists), []);
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
});

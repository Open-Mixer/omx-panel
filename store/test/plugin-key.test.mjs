// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/*
 * The key of an entry (docs/descriptions-store.md section 3.1): the digest plugin-db makes of the plugin's binary, the one
 * plugin-hostd and plugin-qualification-db key by, never the plain SHA-256 of the file an older version kept. Over plugins
 * whose binaries are real shared objects, built here, since for any other file the two digests are the same: one built
 * plugin has one key from the owner's function, from `describe --store`, from the pass, from the base's inputs and from
 * gui-stage; and what a store with entries under the old key holds after a pass (section 3.6).
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { binaryDigests, PluginRefusal } from '../../dist/tools/describe-plugin.mjs';
import { CMD, compile, DatabaseSync, entry, hex, mkStore, panelVersion, places, run, snapshot, tmp } from './helpers.mjs';
import { CLAP_ID, DELAY, descriptorOf, keysOf, OMX_PANEL, passEnv, sha256, sourceOf, storeEnv, TRIPLE, withClap, world } from './plugin-world.mjs';

const unprivileged = process.geteuid() !== 0;
if (!unprivileged) process.stderr.write('plugin-key.test.mjs: skipping the user-layer arms: run as root, the writer writes the system layer\n');
const OPTS = { skip: !unprivileged };

/** `path` becomes a shared object of its own, which holds one number. */
function sharedObject(path, n) {
  execFileSync('cc', ['-shared', '-fPIC', '-nostdlib', '-g', '-x', 'c', '-o', path, '-'], { input: `const int plugin_number = ${n};\n` });
}

/** The owner's function over a file, as plugin-hostd calls it: a program built from plugin-db's header, no part of ours. */
function ownersDigest(t) {
  const d = tmp(t, 'omx-panel-owner-');
  const source = join(d, 'owner.c');
  writeFileSync(source, '#include <fcntl.h>\n#include <stdio.h>\n#include <plugin-db/pin.h>\n'
    + 'int main(int c, char **v) { char hex[PHD_SHA256_HEX_LEN + 1]; int fd = open(v[c - 1], O_RDONLY); if (phd_pin_fd_digest(fd, hex)) return 1; puts(hex); return 0; }\n');
  const program = compile(join(d, 'owner'), [source]);
  return (file) => execFileSync(program, [file], { encoding: 'utf8' }).trim();
}

/** A world whose three plugins have real binaries, the owner's digest of each, and a pass over it. */
function builtWorld(t) {
  const w = world(t);
  const clap = withClap(w);
  [w.triple.binary, w.delay.binary, clap.path].forEach(sharedObject);
  const owner = ownersDigest(t);
  const keyOf = { [TRIPLE]: owner(w.triple.binary), [DELAY]: owner(w.delay.binary), [CLAP_ID]: owner(clap.path) };
  const env = passEnv(w);
  const pass = () => {
    const r = spawnSync(join(w.d, 'bin', 'omx-panel-sync'), [], { encoding: 'utf8', env, timeout: 120000 });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    return r.stdout + r.stderr;
  };
  const describe = (target, extra = []) => {
    const r = spawnSync(process.execPath, [OMX_PANEL, 'describe', '--plugin', target, ...extra, '--store'], { encoding: 'utf8', env: storeEnv(w), timeout: 60000 });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  return { w, clap, keyOf, pass, describe };
}

/** A user layer holding `entries`. */
const userStore = (w, entries) => mkStore(w.places.user, { layer: 2, panel: panelVersion(w.places.contract), entries });
/** What a layer holds under each key: the entry's own columns. */
function rowsOf(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  const rows = db.prepare('SELECT sha256, uri, edited, made_by, source, body FROM plugin JOIN description USING (plugin_id) ORDER BY uri, sha256').all().map((r) => ({ ...r }));
  db.close();
  return rows;
}
const BY_HAND = { family: 'eq', sections: [{ title: 'As I like it' }] };
const byHand = (sha, uri, source) => entry({ sha, uri, source, edited: 1, made_by: 'a person', body: BY_HAND });
const asWritten = (sha, uri, source) => ({ sha256: sha, uri, edited: 1, made_by: 'a person', source, body: JSON.stringify(BY_HAND) });

test('one built plugin has one key: the owner\'s, from describe, the pass, the base\'s inputs and gui-stage', OPTS, (t) => {
  const { w, clap, keyOf, pass, describe } = builtWorld(t);
  assert.notEqual(keyOf[TRIPLE], sha256(w.triple.binary), 'the plain SHA-256 of a shared object is another digest');
  assert.notEqual(keyOf[CLAP_ID], sha256(clap.path));

  assert.equal(describe(`lv2:${TRIPLE}`).layer, 'user');
  assert.deepEqual(keysOf(w.places.user), [{ sha256: keyOf[TRIPLE], format: 'lv2', uri: TRIPLE }], 'describe --store');
  pass();
  const all = [[CLAP_ID, 'clap'], [DELAY, 'lv2'], [TRIPLE, 'lv2']].map(([uri, format]) => ({ sha256: keyOf[uri], format, uri }));
  assert.deepEqual(keysOf(w.places.user).sort((a, b) => (a.uri < b.uri ? -1 : 1)), all.sort((a, b) => (a.uri < b.uri ? -1 : 1)), 'the pass');

  // plugin-hostd asks with the digest it made itself: the entry is there, and nothing is written
  const before = snapshot(w.places.user);
  assert.equal(describe(`lv2:${DELAY}`, ['--sha256', keyOf[DELAY]]).layer, 'user');
  assert.deepEqual(snapshot(w.places.user), before);

  const command = (args) => spawnSync(process.execPath, [OMX_PANEL, ...args], { encoding: 'utf8', env: { ...storeEnv(w), PATH: `${join(w.d, 'bin')}:/usr/bin:/bin` }, timeout: 60000 });
  const out = join(w.d, 'staged');
  writeFileSync(join(w.d, 'set.txt'), `${w.triple.dir}\n`);
  const staged = command(['gui-stage', '--set', join(w.d, 'set.txt'), '--descriptors', w.scans, '--package', 'fixture', '--out', out]);
  assert.equal(staged.status, 0, staged.stderr);
  assert.deepEqual(JSON.parse(readFileSync(join(out, 'fixture', 'keys.json'), 'utf8')).plugins.map((p) => p.sha256), [keyOf[TRIPLE]], 'gui-stage');

  const fresh = join(w.d, 'base');
  const declarations = join(w.places.contract, 'fixture', 'plugins');
  for (const d of [join(fresh, 'inputs'), declarations]) mkdirSync(d, { recursive: true });
  writeFileSync(join(fresh, 'BUILT_FROM.txt'), `${'b'.repeat(40)}\n`);
  writeFileSync(join(declarations, 'triple.json'), JSON.stringify(descriptorOf(w.triple)));
  const inputs = command(['base-inputs', '--set', 'fixture', '--declarations', declarations, '--base', fresh, '--lv2-path', w.lv2, '--clap-path', join(w.d, 'clap')]);
  assert.equal(inputs.status, 0, inputs.stderr);
  assert.deepEqual(JSON.parse(readFileSync(join(fresh, 'inputs', 'fixture-lv2-triple', 'key.json'), 'utf8')).sha256, [keyOf[TRIPLE]], 'the base\'s inputs');
});

test('omx-panel-db digest and identify: a file no key can be made of is said to have none, and identify refuses it', (t) => {
  const d = tmp(t);
  const [text, broken, so] = ['a.txt', 'broken.so', 'whole.so'].map((f) => join(d, f));
  writeFileSync(text, 'no ELF file\n');
  writeFileSync(broken, '\x7fELF and no more');
  sharedObject(so, 7);
  const r = run(['digest', text, broken, so, join(d, 'nowhere.so')]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n'), [sha256(text), '-', ownersDigest(t)(so), '-']);
  writeFileSync(join(d, 'descriptor.json'), '{}');
  const identify = (binary, extra = []) => run(['identify', '--format', 'clap', '--uri', 'a', '--binary', binary, '--path', join(d, 'descriptor.json'), ...extra]);
  const said = JSON.parse(identify(so).stdout);
  assert.deepEqual([said.sha256, said.source, said.carried], [ownersDigest(t)(so), sourceOf('clap', join(d, 'descriptor.json')), false]);
  assert.equal(JSON.parse(identify(broken, ['--sha256', hex('d')]).stdout).sha256, hex('d'), 'the key given is the key');
  const no = identify(broken);
  assert.deepEqual([no.status, no.stdout], [1, '']);
  assert.match(no.stderr, /^panel-store\.unreadable .*broken\.so: no key can be made of it/);
  assert.equal(identify(so, ['--sha256', 'D'.repeat(64)]).status, 2, 'a digest is 64 lowercase hex digits');
  assert.equal(run(['digest']).status, 2, 'no file is a usage error');
});

test('binaryDigests: one digest a file in their order, null where no key can be made; no file starts no program', (t) => {
  const d = tmp(t);
  const [text, so] = ['a.txt', 'whole.so'].map((f) => join(d, f));
  writeFileSync(text, 'no ELF file\n');
  sharedObject(so, 11);
  const env = { PATH: dirname(CMD) };
  assert.deepEqual(binaryDigests([so, join(d, 'nowhere.so'), text], { env }), [ownersDigest(t)(so), null, sha256(text)]);
  const none = { env: { PATH: join(d, 'nowhere') } };
  assert.deepEqual(binaryDigests([], none), []);
  assert.throws(() => binaryDigests([so], none), (e) => e instanceof PluginRefusal && /omx-panel-db is not on PATH/.test(e.message));
  assert.throws(() => binaryDigests(so, { env }), TypeError, 'one path in place of a list');
});

for (const [how, act] of [['a pass', (x) => x.pass()], ['describe --store', (x) => x.describe(`lv2:${TRIPLE}`)]]) {
  test(`the entry a person edited, kept under the plain SHA-256 of the installed file, is brought under the new key once by ${how}`, OPTS, (t) => {
    const x = builtWorld(t);
    const source = sourceOf('lv2', x.w.triple.dir);
    userStore(x.w, [byHand(sha256(x.w.triple.binary), TRIPLE, source)]);
    const said = act(x);
    const triple = () => rowsOf(x.w.places.user).filter((r) => r.uri === TRIPLE);
    assert.deepEqual(triple(), [asWritten(x.keyOf[TRIPLE], TRIPLE, source)], 'the person\'s values under the new key, and nothing under the old one');
    if (typeof said === 'string') assert.match(said, new RegExp(`lv2:${TRIPLE}: the entry a person edited is kept, under the key its binary has now`));
    else assert.deepEqual([said.edited, said.body], [1, BY_HAND], 'and it is the answer');
    const after = snapshot(x.w.places.user);
    x.describe(`lv2:${TRIPLE}`);
    assert.deepEqual(snapshot(x.w.places.user), after, 'the next call finds it and writes nothing');
  });
}

test('an entry the machine made, kept under the plain SHA-256, is made again under the new key and the old one goes', OPTS, (t) => {
  const { w, clap, keyOf, pass } = builtWorld(t);
  userStore(w, [
    entry({ sha: sha256(w.triple.binary), uri: TRIPLE, source: sourceOf('lv2', w.triple.dir), made_by: 'an older omx-panel' }),
    entry({ sha: sha256(clap.path), format: 'clap', uri: CLAP_ID, source: hex('1'), made_by: 'an older omx-panel' }),
  ]);
  pass();
  const rows = rowsOf(w.places.user);
  assert.deepEqual(rows.map((r) => [r.uri, r.sha256]).sort(), Object.entries(keyOf).sort(), 'each plugin once, under the new key');
  assert.ok(rows.every((r) => r.edited === 0 && r.made_by !== 'an older omx-panel'), 'and made by this version');
});

test('an edited entry whose file is not there stays as it is: its plugin gone, or another binary installed', OPTS, (t) => {
  const { w, keyOf, pass } = builtWorld(t);
  const source = sourceOf('lv2', w.triple.dir);
  const gone = 'urn:test:gone';
  userStore(w, [byHand(hex('d'), TRIPLE, source), byHand(hex('e'), gone, hex('2')), entry({ sha: hex('e'), uri: 'urn:test:derived-gone' })]);
  const said = pass();
  const rows = rowsOf(w.places.user);
  assert.deepEqual(rows.filter((r) => r.edited), [asWritten(hex('d'), TRIPLE, source), asWritten(hex('e'), gone, hex('2'))].sort((a, b) => (a.uri < b.uri ? -1 : 1)));
  assert.deepEqual(rows.filter((r) => !r.edited).map((r) => [r.uri, r.sha256]).sort(), Object.entries(keyOf).sort(), 'the installed plugins are described, and the derived entry of a plugin gone is not kept');
  assert.match(said, new RegExp(`kept lv2:${TRIPLE} \\(d{12}\\): a person edited it, and another binary is installed`));
  assert.match(said, /kept lv2:urn:test:gone \(e{12}\): a person edited it, and its plugin is no longer installed/);
});

test('identify --carry: a person\'s edit wins over the entry the machine made since, and of two edits the one under the new key stays', OPTS, (t) => {
  const p = places(t);
  const dir = tmp(t);
  const so = join(dir, 'a.so');
  sharedObject(so, 3);
  writeFileSync(join(dir, 'descriptor.json'), '{}');
  const source = sourceOf('clap', join(dir, 'descriptor.json'));
  const [oldKey, newKey] = [sha256(so), ownersDigest(t)(so)];
  const env = { OMX_PANEL_STORE_BASE: p.base, OMX_PANEL_STORE_SYSTEM: p.system, OMX_PANEL_STORE_USER: p.user, OMX_CONTRACT_PATH: p.contract };
  const key = (sha, o) => entry({ sha, format: 'clap', uri: 'a', source, ...o });
  const other = key(hex('9'), { uri: 'another' });
  const carry = (entries) => {
    mkStore(p.user, { layer: 2, panel: panelVersion(p.contract), entries: [...entries, other] });
    const r = run(['identify', '--format', 'clap', '--uri', 'a', '--binary', so, '--path', join(dir, 'descriptor.json'), '--carry'], { env });
    assert.equal(r.status, 0, r.stderr);
    return [JSON.parse(r.stdout).carried, rowsOf(p.user).map((x) => [x.uri, x.sha256, x.made_by])];
  };
  const [edit, later, made] = [{ edited: 1, made_by: 'a person' }, { edited: 1, made_by: 'a person, later' }, { made_by: 'the machine' }];
  const rest = ['another', hex('9'), 'omx-panel test'];
  assert.deepEqual(carry([key(oldKey, edit), key(newKey, made)]), [true, [['a', newKey, 'a person'], rest]]);
  assert.deepEqual(carry([key(oldKey, edit), key(newKey, later)]), [false, [['a', newKey, 'a person, later'], rest]]);
  assert.deepEqual(carry([key(oldKey, made), key(newKey, later)]), [false, [['a', newKey, 'a person, later'], rest]]);
  assert.deepEqual(carry([key(newKey, edit)]), [false, [['a', newKey, 'a person'], rest]]);
});

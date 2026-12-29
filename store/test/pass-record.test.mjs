// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/*
 * `omx-panel-sync` keeps a record of what its last pass read (docs/descriptions-store.md section 6, "The pass's record").
 * Through the real commands over the world of panel-sync.test.mjs, each command a pass starts written in a log: a second
 * pass over the same folders describes nothing, starts nothing but its one question and writes nothing; every kind of
 * change is followed by a whole pass, and that one by silence again; a pass that left something undone is tried again
 * three times in all, then every twelve hours; one stopped halfway leaves no record.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { entryFor, PluginRefusal } from '../../dist/tools/describe-plugin.mjs';
import { storeFiles } from '../../dist/tools/panel-sync.mjs';
import { filesMet, inputsNow, madeNow, readRecord, RECORD_FORMAT, settlePass, stampOf, triesAgain, whatChanged, writePending } from '../../dist/tools/pass-record.mjs';
import { descriptorDirs } from '../../dist/tools/search-paths.mjs';
import { DatabaseSync, run } from './helpers.mjs';
import { bundle, descriptorOf, keysOf, passEnv, sha256, storeEnv, TRIPLE, withClap, world } from './plugin-world.mjs';

const OPTS = { skip: process.geteuid() === 0 }; // as root the writer writes the system layer
const NOTHING = 'omx-panel sync: nothing changed since the last pass: nothing described, nothing written';

/** A world whose passes are run by `w.pass()`: exit status, output, and the commands it started. */
function passes(t) {
  const w = world(t);
  const clap = withClap(w);
  const env = passEnv(w);
  const pass = () => {
    w.calls();
    const r = spawnSync(join(w.d, 'bin', 'omx-panel-sync'), [], { encoding: 'utf8', env, timeout: 120000 });
    const calls = w.calls();
    return { status: r.status, out: r.stdout + r.stderr, calls, puts: calls.filter((c) => c.startsWith('omx-panel-db put ')).length };
  };
  return { ...w, clap, env, pass };
}

/** Every file and folder under `dir`: its size, times and file number (reading leaves these as they are). */
function tree(dir) {
  const out = {};
  for (const e of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    const path = join(e.parentPath, e.name);
    const s = lstatSync(path, { bigint: true });
    out[path] = `${s.size} ${s.mtimeNs} ${s.ctimeNs} ${s.ino}`;
  }
  return out;
}

const describedBy = (r) => Number(/^omx-panel sync: (\d+) described, /m.exec(r.out)?.[1] ?? NaN);

test('the second pass over the same folders describes no plugin, starts no program but its question, and writes nothing', OPTS, (t) => {
  const w = passes(t);
  const first = w.pass();
  assert.equal(first.status, 0, first.out);
  assert.match(first.out, /^omx-panel sync: 3 described, 0 up to date, 0 with no descriptor, 0 pruned, 0 failed$/m);
  assert.equal(first.puts, 3, 'two LV2 plugins and one CLAP plugin written');
  assert.ok(first.calls.includes('omx-modgui-sync'), 'the MOD GUI generator ran');
  assert.ok(!first.calls.some((c) => c.startsWith('omx-complement-sync')), 'no bundle of ours replaces an installed one, so none is to be removed');

  // the log of the commands is this test's own file, not the pass's
  const files = () => Object.fromEntries(Object.entries(tree(w.d)).filter(([path]) => path !== w.log));
  const before = files();
  for (const nth of ['second', 'third']) {
    const r = w.pass();
    assert.equal(r.status, 0, r.out);
    assert.equal(r.out, `${NOTHING}\n`, `the ${nth} pass says one line`);
    assert.equal(r.puts, 0, `the ${nth} pass describes no plugin`);
    assert.deepEqual(r.calls.map((c) => c.split(' ').slice(0, 2).join(' ')), ['omx-panel-sync', 'omx-panel sync'], 'no command of the store, no scan, no generator');
  }
  // a folder's own times may move (the state folder's, were a file made and removed in it): the files are what counts
  assert.deepEqual(files(), before, 'no file or folder was written, made or removed');
});

/**
 * Each change a pass must follow: what is done to the world, before the first pass and after it, how many plugins the pass
 * after the change describes, and what else holds after it.
 */
const CHANGES = {
  'a plugin is added': {
    change: (w) => { const b = bundle(w.lv2, 'added', 'swh-delayorama', 'urn:test:added'); writeFileSync(join(w.scans, 'added.json'), JSON.stringify(descriptorOf(b))); },
    described: 1,
    after: (w) => assert.ok(keysOf(w.places.user).some((k) => k.uri === 'urn:test:added'), 'the new plugin has its entry'),
  },
  'a plugin is removed': {
    change: (w) => rmSync(w.triple.dir, { recursive: true }),
    described: 0,
    after: (w) => assert.equal(keysOf(w.places.user).some((k) => k.uri === TRIPLE), false, 'its entry is pruned'),
  },
  'a plugin has another binary': {
    change: (w) => writeFileSync(w.triple.binary, 'another build\n'),
    described: 1,
    after: (w) => assert.deepEqual(keysOf(w.places.user).filter((k) => k.uri === TRIPLE).map((k) => k.sha256), [sha256(w.triple.binary)], 'one entry, of the new binary'),
  },
  'a plugin has another TTL': { change: (w) => appendFileSync(join(w.triple.dir, 'plugin.ttl'), '# a new version\n'), described: 1 },
  'a data file of a plugin that is no .ttl is another': {
    before: (w) => {
      writeFileSync(join(w.triple.dir, 'units.n3'), '# read with the bundle\n');
      appendFileSync(join(w.triple.dir, 'manifest.ttl'), `<${TRIPLE}> rdfs:seeAlso <units.n3> .\n`);
    },
    change: (w) => appendFileSync(join(w.triple.dir, 'units.n3'), '# a new version\n'),
    described: 0, // an entry's `source` is the bundle's .ttl files
  },
  'a CLAP file is another': { change: (w) => writeFileSync(w.clap.path, 'another build\n'), described: 1 },
  'a scan wrote another descriptor': {
    change: (w) => writeFileSync(join(w.scans, 'triplePara.json'), JSON.stringify({ ...descriptorOf(w.triple), controls: [] })),
    described: 0,
  },
  'the last scan read a newer descriptor of the same plugin': {
    change: (w) => writeFileSync(join(w.scans, 'zz-triplePara.json'), readFileSync(join(w.scans, 'triplePara.json'))), described: 0,
  },
  'a contract file is another': { change: (w) => appendFileSync(join(w.places.contract, 'panel', 'panel.json'), '\n'), described: 0 },
  'a program of the pass is another': { change: (w) => appendFileSync(join(w.d, 'bin', 'omx-modgui-sync'), '# a new version\n'), described: 0 },
  'an entry of the store was edited': {
    change: (w) => { const db = new DatabaseSync(w.places.user); db.exec("UPDATE description SET made_by = 'a person', edited = 1"); db.close(); }, described: 0,
  },
};

for (const [name, { before = () => {}, change, described, after = () => {} }] of Object.entries(CHANGES)) {
  test(`${name}: the next pass runs whole, and the one after it does nothing`, OPTS, (t) => {
    const w = passes(t);
    before(w);
    assert.equal(w.pass().status, 0);
    change(w);
    const r = w.pass();
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /^omx-panel sync: a pass runs: .+ (changed|is new|is gone)$/m, 'it says what changed');
    assert.equal(describedBy(r), described, r.out);
    assert.equal(r.puts, described, 'as many entries written');
    assert.ok(r.calls.includes('omx-modgui-sync'), 'the MOD GUI generator ran');
    after(w);
    assert.equal(w.pass().out, `${NOTHING}\n`, 'then nothing again');
  });
}

test('a replacing bundle written by hand goes with the next pass, though nothing else changed; one that cannot be removed fails that pass and the next', OPTS, (t) => {
  const w = passes(t);
  assert.equal(w.pass().status, 0);
  const command = join(w.d, 'bin', 'omx-complement-sync');
  const replacing = () => readdirSync(join(w.d, 'modgui')).filter((n) => n.startsWith('omx-complement-'));
  const byHand = () => { assert.equal(spawnSync(command, [], { encoding: 'utf8', env: w.env, timeout: 120000 }).status, 0); assert.equal(replacing().length, 1, 'it is there'); };
  byHand();
  const r = w.pass();
  assert.equal(r.status, 0, r.out);
  assert.ok(r.calls.includes('omx-complement-sync --remove'), r.calls.join('\n'));
  assert.deepEqual(replacing(), [], 'the installed bundle loads again (Open-Mixer/omx-panel#75)');
  w.pass(); // the folder the bundle was in may be new to the record
  assert.equal(w.pass().out, `${NOTHING}\n`, 'then nothing again');

  byHand();
  const sound = readFileSync(command);
  rmSync(command);
  writeFileSync(command, `#!/bin/sh\necho "omx-complement-sync $*" >> '${w.log}'\nexit 1\n`, { mode: 0o755 });
  for (const nth of [1, 2, 3, 4, 5]) {
    const failed = w.pass();
    assert.equal(failed.status, 1, `pass ${nth}: ${failed.out}`);
    assert.match(failed.out, /omx-panel-sync: failed: omx-complement-sync/, `pass ${nth} names it`);
    assert.ok(failed.calls.includes('omx-complement-sync --remove'), `pass ${nth} tries again: a plugin of that bundle does not load`);
  }
  rmSync(command);
  writeFileSync(command, sound, { mode: 0o755 });
  assert.equal(w.pass().status, 0);
  assert.deepEqual(replacing(), []);
});

test('a scan that writes every descriptor again with the same content is no change', OPTS, (t) => {
  const w = passes(t);
  assert.equal(w.pass().status, 0);
  for (const f of readdirSync(w.scans)) {
    const bytes = readFileSync(join(w.scans, f));
    writeFileSync(join(w.scans, `${f}.new`), bytes);
    renameSync(join(w.scans, `${f}.new`), join(w.scans, f));
  }
  assert.equal(w.pass().out, `${NOTHING}\n`);
});

test('a pass that left a step undone is tried again by the next two, then twelve hours later, and is named each time', OPTS, (t) => {
  const w = passes(t);
  const generator = join(w.d, 'bin', 'omx-modgui-sync');
  const sound = readFileSync(generator);
  writeFileSync(generator, `#!/bin/sh\necho omx-modgui-sync >> '${w.log}'\nexit 4\n`);
  for (const nth of [1, 2, 3]) {
    const r = w.pass();
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /omx-panel-sync: failed: omx-modgui-sync/);
    assert.ok(r.calls.includes('omx-modgui-sync'), `try ${nth} runs the step`);
  }
  const quiet = w.pass();
  assert.equal(quiet.status, 1, 'still not well');
  assert.equal(quiet.out, `${NOTHING}; that pass left undone: omx-modgui-sync\n`);
  assert.equal(quiet.calls.length, 2, 'and nothing was started');

  const file = join(w.env.STATE_DIR, 'pass.json');
  const record = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...record, at: record.at - 12 * 3600 * 1000 }));
  assert.ok(w.pass().calls.includes('omx-modgui-sync'), 'twelve hours later it is tried once more');
  assert.equal(w.pass().calls.length, 2, 'once');

  writeFileSync(generator, sound);
  assert.equal(w.pass().status, 0, 'the step repaired is a change: the pass runs');
  assert.equal(w.pass().out, `${NOTHING}\n`);
});

test('a pass stopped before its generators ended leaves no record: the next one runs whole', OPTS, (t) => {
  const w = passes(t);
  assert.equal(w.pass().status, 0);
  writeFileSync(w.triple.binary, 'another build\n');
  const generator = join(w.d, 'bin', 'omx-modgui-sync');
  const sound = readFileSync(generator);
  writeFileSync(generator, '#!/bin/sh\nkill -9 "$PPID"\n');
  assert.equal(w.pass().status, null, 'the pass was killed in its last step');
  writeFileSync(generator, sound);
  const r = w.pass();
  assert.equal(r.status, 0, r.out);
  assert.ok(r.calls.includes('omx-modgui-sync'), 'the step that never ended runs');
  assert.deepEqual(readdirSync(w.env.STATE_DIR).filter((f) => f.startsWith('pass.')).length, 2, 'the record, and what the killed pass left');
});

test('the record, from what a pass is about to read to what the next one compares', (t) => {
  const w = world(t);
  const at = { lv2Path: w.lv2, clapPath: '', contractDirs: [w.places.contract], env: storeEnv(w, { MODGUI_DIR: join(w.d, 'made') }) };
  const [pending, file] = [join(w.d, 'pending.json'), join(w.d, 'pass.json')];
  // an older scan of the same plugin, with another content
  const older = join(w.scans, 'an-older-scan.json');
  writeFileSync(older, JSON.stringify({ ...descriptorOf(w.triple), controls: [] }));
  utimesSync(older, 1, 1);
  const inputs = inputsNow(at);
  // a file met while the pass read it, and one that changed under it
  const early = filesMet(Date.now() + 60000);
  early.met(w.triple.binary);
  assert.deepEqual(early.noted, { [w.triple.binary]: stampOf(w.triple.binary) });
  const late = filesMet(0);
  late.met(w.triple.binary);

  writePending(pending, { inputs, noted: early.noted, store: storeFiles(at.env) });
  assert.equal(readRecord(pending), null, 'a pass that is not over is no record');
  mkdirSync(join(w.d, 'made', 'omx-modgui-x.lv2'), { recursive: true });
  writeFileSync(join(w.d, 'made', 'omx-modgui-x.lv2', '.omx-modgui-sync'), 'urn:x\n');
  settlePass({ pending, file, failed: [] });
  const record = readRecord(file);
  assert.equal(record.format, RECORD_FORMAT);
  assert.deepEqual(record.made, madeNow(join(w.d, 'made')), 'the bundles the generators left are in it');
  const { base, system, user } = w.places;
  const layers = process.geteuid() === 0 ? [base, system] : [base, system, user]; // root has no user layer
  assert.deepEqual(Object.keys(record.store).sort(), layers.sort(), 'and every layer this user reads, there or not');
  assert.equal(whatChanged(record, inputsNow({ ...at, known: record.descriptors })), null);
  assert.equal(whatChanged({ ...record, noted: late.noted }, inputsNow(at)), `${w.triple.binary} changed`, 'a file that changed under the pass is read again');
  assert.equal(whatChanged(record, inputsNow({ ...at, lv2Path: `${w.lv2}:/elsewhere` })), 'LV2_PATH changed', 'another search list is another pass');
  utimesSync(older, new Date(), new Date(Date.now() + 60000));
  assert.equal(whatChanged(record, inputsNow({ ...at, known: record.descriptors })), `lv2 ${TRIPLE} changed`, 'the older scan, written again byte for byte, is the one that is read now');
  writeFileSync(file, '{"format":"omx-panel-sync-record/0"}');
  assert.equal(readRecord(file), null, 'a record of another form is none');

  const hour = 3600 * 1000;
  for (const [failed, tries, age, due] of [[[], 1, 99 * hour, false], [['x'], 1, 0, true], [['x'], 3, 11 * hour, false], [['x'], 9, 12 * hour, true]]) {
    assert.equal(triesAgain({ failed, tries, at: 0 }, age), due, `${failed.length} undone, try ${tries}, ${age / hour} h ago`);
  }
});

test('entryFor says whether the call derived the entry or a layer held it', OPTS, (t) => {
  const w = world(t);
  const o = { target: `lv2:${TRIPLE}`, env: storeEnv(w) };
  assert.throws(() => entryFor({ ...o, derive: false }), PluginRefusal, 'asked only to read, with nothing stored');
  const first = entryFor(o);
  assert.equal(first.derived, true);
  assert.deepEqual(entryFor(o), { ...first, derived: false });
});

test('omx-panel-db places answers the files every other command would read, from flags, variables or the installed places', OPTS, (t) => {
  const w = world(t);
  const { base, system, user } = w.places;
  const env = storeEnv(w);
  assert.deepEqual(JSON.parse(run(['places'], { env }).stdout), { base, system, user });
  assert.deepEqual(JSON.parse(run(['places', '--scope', 'system'], { env }).stdout), { base, system, user: null }, 'a system service has no user layer');
  assert.deepEqual(JSON.parse(run(['places', '--base', '/b', '--system', '/s', '--user', '/u']).stdout), { base: '/b', system: '/s', user: '/u' });
  assert.equal(run(['places', '--production', 'neither']).status, 2);
  assert.deepEqual(storeFiles(env), [base, system, user]);
  assert.deepEqual(storeFiles({ PATH: '' }), [], 'no command to ask');
});

test('the scanned descriptors are looked for where DESCRIPTOR_DIRS says, else where the scan of this user writes them', OPTS, () => {
  assert.deepEqual(descriptorDirs({ DESCRIPTOR_DIRS: '/a::/b' }), ['/a', '/b']);
  assert.deepEqual(descriptorDirs({ HOME: '/h' }), ['/h/.local/share/omx/descriptors']);
  assert.deepEqual(descriptorDirs({ HOME: '/h', XDG_DATA_HOME: '/x' }), ['/x/omx/descriptors']);
});

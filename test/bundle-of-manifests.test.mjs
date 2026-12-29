// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/*
 * bundleOf finds the bundle of a plugin from the manifests alone and reads that one bundle for that one plugin.
 *
 * On a Raspberry Pi of ~600 installed bundles, some with 4-5 MB of preset Turtle named by their plugins, `describe` read
 * every bundle of the search list whole until one named the plugin: past 1 GB, killed by its unit, and the plugin had no
 * panel. The behaviour held here:
 *
 *  - the answer is the one the whole read gave, on every fixture bundle: the first bundle of the list typing the URI
 *    lv2:Plugin, its plugins, its binary and its verdict for the plugin (a reference of the old whole read is in this file);
 *  - the search order, a manifest written with prefixes or @base, a folder with no manifest or with one that is not Turtle
 *    (skipped), a plugin whose own data file is missing (skipped, the next bundle answers), a URI nobody has (null, and the
 *    refusal of bundleOf);
 *  - the limit: the data files of the bundles that do not declare the plugin, and of the other plugins of the one that does,
 *    are never read. Proven by a data file that is missing (a read would refuse the bundle) and by the peak memory of a
 *    child over six bundles of 4.8 MB presets.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { bundleOf, PluginRefusal } from '../dist/tools/describe-plugin.mjs';
import { pluginUris } from '../dist/tools/group-infer.mjs';
import { binaryOf, bundleDeclaring, completeBundle, installedBundles, pluginTriples, readInstalledBundle, readManifest, verdictOf } from '../dist/tools/lv2-complement.mjs';
import { parseTurtle } from '../dist/tools/turtle-read.mjs';
import { pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURES = join(ROOT, 'test/fixtures/lv2-groups');
const LV2 = 'http://lv2plug.in/ns/lv2core#';
const HEAD = `@prefix lv2: <${LV2}> .\n@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .\n`;
const scratch = () => mkdtempSync(join(tmpdir(), 'panel-bundle-of-'));

/** What `f` answers, or the refusal it throws, as text: a plugin with two binaries is an answer to be equal too. */
const outcome = (f) => {
  try {
    return String(f());
  } catch (e) {
    return `refused ${e.message}`;
  }
};

/** The old bundleOf, whole read of each bundle until one names the URI: the reference the answer is held to. */
function wholeRead(uri, lv2Path) {
  for (const dir of installedBundles(lv2Path)) {
    let b;
    try {
      b = readInstalledBundle(dir);
    } catch {
      continue;
    }
    if (b?.plugins.includes(uri)) return b;
  }
  return null;
}

/** A bundle `<root>/<name>.lv2` of plugins `{ uri, file, text }`: a manifest naming each, its data file written. */
function bundle(root, name, plugins, { manifestHead = HEAD, spell = (u) => `<${u}>` } = {}) {
  const dir = join(root, `${name}.lv2`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${name}.so`), '');
  let manifest = manifestHead;
  for (const p of plugins) {
    manifest += `${spell(p.uri)} a lv2:Plugin ; lv2:binary <${name}.so> ; rdfs:seeAlso <${p.file}> .\n`;
    if (p.text !== undefined) writeFileSync(join(dir, p.file), p.text);
  }
  writeFileSync(join(dir, 'manifest.ttl'), manifest);
  return dir;
}
const small = (uri) => `${HEAD}<${uri}> a lv2:Plugin ; lv2:port [ a lv2:InputPort , lv2:ControlPort ; lv2:index 0 ; lv2:symbol "gain" ; lv2:name "Gain" ] .\n`;

test('every fixture bundle answers as the whole read did: bundle, plugins, binary and verdict', () => {
  const root = scratch();
  try {
    const fixtures = readdirSync(FIXTURES).filter((n) => !n.endsWith('SOURCES'));
    assert.ok(fixtures.length >= 5, 'the corpus is not empty');
    let uris = 0;
    for (const fx of fixtures) {
      const files = readdirSync(join(FIXTURES, fx)).filter((n) => n.endsWith('.ttl'));
      const lv2 = join(root, fx);
      const dir = join(lv2, `${fx}.lv2`);
      mkdirSync(dir, { recursive: true });
      for (const f of files) cpSync(join(FIXTURES, fx, f), join(dir, f));
      writeFileSync(join(dir, `${fx}.so`), '');
      const found = files.flatMap((f) => pluginUris(parseTurtle(readFileSync(join(dir, f), 'utf8'), pathToFileURL(join(dir, f)).href)));
      writeFileSync(join(dir, 'manifest.ttl'), `${HEAD}${found.map((u) => `<${u}> a lv2:Plugin ; lv2:binary <${fx}.so> ; rdfs:seeAlso ${files.map((f) => `<${f}>`).join(' , ')} .`).join('\n')}\n`);
      for (const uri of found) {
        const want = wholeRead(uri, lv2);
        const got = bundleOf(uri, lv2);
        assert.equal(got.dir, want.dir);
        assert.deepEqual(got.plugins, want.plugins);
        assert.equal(outcome(() => binaryOf(got, uri)), outcome(() => binaryOf(want, uri)), `${uri}: the binary (or why it has none)`);
        assert.deepEqual(verdictOf(got, uri), verdictOf(want, uri), `${uri}: the verdict`);
        assert.deepEqual(pluginTriples(got, uri), pluginTriples(want, uri));
        uris++;
      }
    }
    assert.ok(uris >= 5, `the fixtures held ${uris} plugins`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('two bundles naming one URI: the first of the list, as before', () => {
  const root = scratch();
  try {
    const a = join(root, 'a');
    const b = join(root, 'b');
    bundle(b, 'aaa', [{ uri: 'urn:t:same', file: 'p.ttl', text: small('urn:t:same') }]);
    bundle(a, 'zzz', [{ uri: 'urn:t:same', file: 'p.ttl', text: small('urn:t:same') }]);
    bundle(a, 'mmm', [{ uri: 'urn:t:same', file: 'p.ttl', text: small('urn:t:same') }]);
    for (const list of [`${a}:${b}`, `${b}:${a}`]) {
      assert.equal(bundleOf('urn:t:same', list).dir, wholeRead('urn:t:same', list).dir);
    }
    assert.equal(bundleOf('urn:t:same', `${b}:${a}`).dir, join(b, 'aaa.lv2'));
    assert.equal(bundleOf('urn:t:same', `${a}:${b}`).dir, join(a, 'mmm.lv2'), 'within a folder the sorted name');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a manifest written with prefixes or @base names its plugin as one written in full', () => {
  const root = scratch();
  try {
    bundle(root, 'pfx', [{ uri: 'urn:t:pfx#p', file: 'p.ttl', text: small('urn:t:pfx#p') }], {
      manifestHead: `${HEAD}@prefix ex: <urn:t:pfx#> .\n`,
      spell: () => 'ex:p',
    });
    const based = join(root, 'based.lv2');
    const baseUri = `${pathToFileURL(based).href}/`;
    bundle(root, 'based', [{ uri: `${baseUri}#p`, file: 'p.ttl', text: small(`${baseUri}#p`) }], {
      manifestHead: `@base <${baseUri}> .\n${HEAD}`,
      spell: () => '<#p>',
    });
    for (const uri of ['urn:t:pfx#p', `${baseUri}#p`]) {
      const got = bundleOf(uri, root);
      assert.deepEqual(got.plugins, wholeRead(uri, root).plugins);
      assert.ok(got.plugins.includes(uri), `${uri} is named`);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a folder with no manifest, a manifest that is no Turtle, or a plugin file that is missing is skipped; the next answers', () => {
  const root = scratch();
  try {
    mkdirSync(join(root, '000-empty.lv2'));
    mkdirSync(join(root, '001-broken.lv2'));
    writeFileSync(join(root, '001-broken.lv2', 'manifest.ttl'), '<urn:t:x> a lv2:Plugin ; ;; ((( not turtle');
    // names the URI, and its own data file is not there: the whole read refused it, and so does this
    bundle(root, '002-nofile', [{ uri: 'urn:t:x', file: 'gone.ttl' }]);
    bundle(root, '003-good', [{ uri: 'urn:t:x', file: 'p.ttl', text: small('urn:t:x') }]);
    assert.equal(bundleOf('urn:t:x', root).dir, join(root, '003-good.lv2'));
    assert.equal(wholeRead('urn:t:x', root).dir, join(root, '003-good.lv2'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a malformed percent escape in a seeAlso, a directory named manifest.ttl, and invalid UTF-8 skip the bundle, never throw', () => {
  const root = scratch();
  try {
    const bad = bundle(root, '000-escape', [{ uri: 'urn:t:y', file: 'p%zz.ttl', text: small('urn:t:y') }]);
    mkdirSync(join(root, '001-dir.lv2', 'manifest.ttl'), { recursive: true });
    mkdirSync(join(root, '002-utf8.lv2'));
    writeFileSync(join(root, '002-utf8.lv2', 'manifest.ttl'), Buffer.concat([Buffer.from(HEAD), Buffer.from([0xff, 0xfe, 0xc3, 0x28, 0x0a])]));
    bundle(root, '003-good', [{ uri: 'urn:t:y', file: 'p.ttl', text: small('urn:t:y') }]);
    assert.throws(() => readInstalledBundle(bad), (e) => e.reason === 'data-outside-bundle', 'a Refusal, not a URIError');
    assert.equal(bundleOf('urn:t:y', root).dir, join(root, '003-good.lv2'));
    assert.equal(wholeRead('urn:t:y', root).dir, join(root, '003-good.lv2'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a URI nobody names: null from bundleDeclaring, a PluginRefusal from bundleOf that names the list', () => {
  const root = scratch();
  try {
    bundle(root, 'only', [{ uri: 'urn:t:there', file: 'p.ttl', text: small('urn:t:there') }]);
    assert.equal(bundleDeclaring('urn:t:absent', root), null);
    assert.throws(() => bundleOf('urn:t:absent', root), (e) => e instanceof PluginRefusal && /declared by no bundle/.test(e.message) && e.message.includes(root));
    assert.equal(bundleDeclaring('urn:t:absent', join(root, 'no-such-folder')), null);
    assert.throws(() => bundleDeclaring('', root), TypeError);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the data files of other bundles, and of the other plugins of the answering one, are never read', () => {
  const root = scratch();
  try {
    // 000 declares another plugin whose data file is missing: a whole read would refuse it, a manifest read never looks
    bundle(root, '000-other', [{ uri: 'urn:t:other', file: 'gone.ttl' }]);
    // 001 declares the plugin and a neighbour whose data file is missing
    const dir = bundle(root, '001-wanted', [
      { uri: 'urn:t:want', file: 'p.ttl', text: small('urn:t:want') },
      { uri: 'urn:t:neighbour', file: 'gone.ttl' },
    ]);
    assert.equal(wholeRead('urn:t:want', root), null, 'control: the whole read refuses 001 for the neighbour, so it could not find the plugin');
    const got = bundleOf('urn:t:want', root);
    assert.equal(got.dir, dir);
    assert.deepEqual([...got.files.keys()].sort(), ['manifest.ttl', 'p.ttl']);
    assert.deepEqual([...got.seeAlso.keys()], ['urn:t:want']);
    assert.deepEqual(got.plugins, ['urn:t:neighbour', 'urn:t:want']);
    // control: with no `only`, the same bundle is refused for the missing file
    assert.throws(() => readInstalledBundle(dir), /ttl-missing/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('completeBundle reads on from the manifest: one plugin, or the whole bundle as readInstalledBundle reads it', () => {
  const root = scratch();
  try {
    const dir = bundle(root, '000-two', [
      { uri: 'urn:t:a', file: 'a.ttl', text: small('urn:t:a') },
      { uri: 'urn:t:b', file: 'b.ttl', text: small('urn:t:b') },
    ]);
    const one = completeBundle(readManifest(dir), { only: 'urn:t:b' });
    assert.deepEqual([...one.files.keys()].sort(), ['b.ttl', 'manifest.ttl']);
    assert.deepEqual([...one.seeAlso], [['urn:t:b', ['b.ttl']]]);
    const whole = completeBundle(readManifest(dir));
    assert.deepEqual([...whole.files.keys()].sort(), ['a.ttl', 'b.ttl', 'manifest.ttl']);
    assert.equal(whole.hash, readInstalledBundle(dir).hash);
    assert.notEqual(whole.hash, one.hash);
    assert.throws(() => completeBundle(null), TypeError);
    assert.throws(() => completeBundle(readManifest(dir), { only: '' }), TypeError);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the peak memory is that of the manifests: six bundles with 4.8 MB of presets are found without reading one', () => {
  const root = scratch();
  const plain = scratch(); // the control: the same six bundles, each presets file a few bytes
  try {
    const presets = (i) => {
      const parts = [`@prefix lv2: <${LV2}> .\n@prefix pset: <http://lv2plug.in/ns/ext/presets#> .\n`];
      for (let n = 0, len = 0; len < 4.8e6; n++) {
        const p = `<urn:t:${i}:preset${n}> a pset:Preset ; lv2:appliesTo <urn:t:${i}:big> ; lv2:port [ lv2:symbol "gain" ; pset:value ${n % 7}.5 ] , [ lv2:symbol "freq" ; pset:value ${n}.0 ] .\n`;
        parts.push(p);
        len += p.length;
      }
      return parts.join('');
    };
    for (let i = 0; i < 6; i++) {
      for (const [at, text] of [[root, presets(i)], [plain, small(`urn:t:${i}:big`)]]) {
        bundle(at, `b${i}`, [
          { uri: `urn:t:${i}:small`, file: 'small.ttl', text: small(`urn:t:${i}:small`) },
          { uri: `urn:t:${i}:big`, file: 'presets.ttl', text },
        ]);
      }
    }
    const peakOf = (at) => {
      const probe = `import { bundleOf } from ${JSON.stringify(pathToFileURL(join(ROOT, 'dist/tools/describe-plugin.mjs')).href)};
        const b = bundleOf('urn:t:5:small', ${JSON.stringify(at)});
        console.log(JSON.stringify({ dir: b.dir, mb: process.resourceUsage().maxRSS / 1024 }));`;
      const r = spawnSync(process.execPath, ['--input-type=module', '-e', probe], { encoding: 'utf8', env: { ...process.env, TMPDIR: tmpdir() } });
      assert.equal(r.status, 0, r.stderr);
      const { dir, mb } = JSON.parse(r.stdout);
      assert.equal(dir, join(at, 'b5.lv2'));
      return mb;
    };
    // The difference, never the peak itself: an emulated arm64 build counts the emulator in it (68 MB becomes 220 MB).
    // One presets file parsed is 228 MB more.
    const over = peakOf(root) - peakOf(plain);
    assert.ok(over < 60, `${Math.round(over)} MB more than with small files: a preset file was read`);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(plain, { recursive: true, force: true });
  }
});

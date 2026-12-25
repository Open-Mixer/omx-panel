// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

for (const bin of ['bin/omx-panel.mjs', 'dist/bin/omx-panel.mjs']) {
  test(`${bin} --version prints the package version and nothing on stderr (#74)`, () => {
    const r = spawnSync(process.execPath, [join(ROOT, bin), '--version'], { encoding: 'utf8' });
    assert.equal(r.status, 0);
    assert.equal(r.stdout, `omx-panel ${version}\n`);
    assert.equal(r.stderr, '');
  });
}

test('the DEB reloads systemd after install, for the drop-ins on another package\'s unit (#74)', () => {
  const postinst = readFileSync(join(ROOT, 'debian/omx-panel.postinst'), 'utf8');
  assert.match(postinst, /^#DEBHELPER#$/m);
  assert.match(postinst, /^\s*systemctl daemon-reload\b/m);
  assert.equal(spawnSync('sh', ['-n', join(ROOT, 'debian/omx-panel.postinst')]).status, 0);
});

test('an upgrade does not stop the sync unit: it is never started by the package (#74)', () => {
  assert.match(readFileSync(join(ROOT, 'debian/rules'), 'utf8'), /dh_installsystemd --no-start --no-stop-on-upgrade/);
});

// Up to 0.21.2 the pass wrote LV2 bundles that replace installed ones, and plugin-hostd loads no plugin of those (#75).
test('the upgrade from a version before 0.21.3 removes the replacing bundles, and no other install does', (t) => {
  const spec = readFileSync(join(ROOT, 'packaging/omx-panel.spec'), 'utf8');
  const line = /^\s*(MODGUI_DIR=\$\(sed .+\) omx-complement-sync --remove) \|\| (?:true|:)$/m;
  const postinst = readFileSync(join(ROOT, 'debian/omx-panel.postinst'), 'utf8');
  const rpm = /^%triggerun -- omx-panel < 0\.21\.3\n(.+)\n\n/m.exec(spec)?.[1] ?? '';
  assert.equal(line.exec(rpm)?.[1].replace('%{_sysconfdir}', '/etc'), line.exec(postinst)?.[1], 'one command in both packages');

  // the script itself, over a folder with a stub of each command it starts: what it asks dpkg, and what it runs
  const dir = mkdtempSync(join(tmpdir(), 'omx-postinst-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const script = (name, body) => writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  script('omx-complement-sync', `echo "$MODGUI_DIR|$*" >> '${dir}/ran'; exit 1`); // a removal that fails fails no upgrade
  script('dpkg', `[ "$1 $3 $4" = "--compare-versions lt-nl 0.21.3~" ] || exit 9\ncase "$2" in 0.19.1|0.21.2) exit 0;; *) exit 1;; esac`);
  writeFileSync(join(dir, 'conf'), '# a comment\nMODGUI_DIR="/srv/lv2"\n');
  const run = (...words) => {
    rmSync(join(dir, 'ran'), { force: true });
    const r = spawnSync('sh', ['-s', '--', ...words], { encoding: 'utf8', env: { PATH: `${bin}:${process.env.PATH}` },
      input: postinst.replaceAll('/run/systemd/system', join(dir, 'none')).replaceAll('/etc/omx/modgui-sync.conf', join(dir, 'conf')) });
    assert.equal(r.status, 0, r.stderr);
    return existsSync(join(dir, 'ran')) ? readFileSync(join(dir, 'ran'), 'utf8') : '';
  };
  assert.equal(run('configure', '0.19.1'), '/srv/lv2|--remove\n', 'the folder of the settings file');
  assert.equal(run('configure', '0.21.2'), '/srv/lv2|--remove\n');
  assert.equal(run('configure', '0.21.3'), '', 'a later upgrade removes nothing');
  assert.equal(run('configure', ''), '', 'nor does a first install');
  assert.equal(run('abort-upgrade', '0.19.1'), '');
});

// The gesture parity scripts are published, so they live under fixtures/, the shipped fixtures, never under test/ (a test
// cleanup must not move a public file). `make install` copies dist/ whole to /usr/share/omx-panel, so what dist/ holds is
// what the RPM and the DEB ship (Pi 0.13.8: scripts.json absent), the descriptors the scripts name with it.
test('the package carries the gesture parity scripts and every descriptor they name', () => {
  const rel = 'fixtures/gestures/scripts.json';
  const { scripts } = JSON.parse(readFileSync(join(ROOT, rel), 'utf8'));
  const named = [...new Set(scripts.map((s) => s.descriptor).filter(Boolean))];
  assert.ok(named.length > 0);
  for (const f of [rel, ...named]) assert.ok(existsSync(join(ROOT, 'dist', f)), `dist/${f} is not in the built package`);
});

// The console's gesture lane reads the same parity scripts from the npm package: npm packs them, and the package exports
// them by name, so a reader resolves `<package>/gestures/scripts.json` without a path into dist/.
test('the npm package exports the gesture parity scripts by name', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const rel = 'dist/fixtures/gestures/scripts.json';
  const packed = spawnSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(packed.status, 0, packed.stderr);
  assert.ok(JSON.parse(packed.stdout)[0].files.map((f) => f.path).includes(rel), `the packed file list has no ${rel}`);
  assert.equal(pkg.exports['./gestures/scripts.json'], `./${rel}`, "package.json exports no './gestures/scripts.json'");
  // a public name is never backed by a test path (omx-panel#101)
  assert.ok(!pkg.exports['./gestures/scripts.json'].split('/').includes('test'), 'the export resolves into a test path');
  // resolved through the exports map, as a consumer resolves it
  const at = createRequire(join(ROOT, 'package.json')).resolve(`${pkg.name}/gestures/scripts.json`);
  assert.equal(at, join(ROOT, rel));
  assert.ok(Array.isArray(JSON.parse(readFileSync(at, 'utf8')).scripts), 'the exported file holds no scripts');
});

// The console's server is a Node.js client of the descriptions store (docs/descriptions-store.md section 5, "The doors";
// section 9): it reads an entry with `omx-panel-db get --json` and cuts it with describeFromStored (`./describe`). The
// answer becomes what describeFromStored reads through storedOf, the one codec (tools/store-entry.mjs), so the package
// exports it by name and a client never keeps a copy of the codec.
test('the npm package exports the store codec by name, so a Node.js client reads an entry with the one storedOf', async () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  assert.deepEqual(pkg.exports['./store-entry'], { types: './dist/tools/store-entry.d.mts', default: './dist/tools/store-entry.mjs' }, "package.json exports no './store-entry'");
  for (const f of Object.values(pkg.exports['./store-entry'])) assert.ok(existsSync(join(ROOT, f)), `${f} is not in the built package`);
  const packed = spawnSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(packed.status, 0, packed.stderr);
  const files = JSON.parse(packed.stdout)[0].files.map((f) => f.path);
  for (const f of ['dist/tools/store-entry.mjs', 'dist/tools/store-entry.d.mts']) assert.ok(files.includes(f), `the packed file list has no ${f}`);
  // resolved through the exports map, as a consumer imports it: the codec itself, not a second one
  const at = createRequire(join(ROOT, 'package.json')).resolve(`${pkg.name}/store-entry`);
  assert.equal(at, join(ROOT, 'dist/tools/store-entry.mjs'));
  const { storedOf } = await import(at);
  const answer = { body: { family: 'none' }, groups_json: [], controls: [{ symbol: 'gain', key: 'gain', id: '7', group_key: null, governed: 0 }] };
  assert.deepEqual(storedOf(answer, 'clap', 'p').controls, [{ ordinal: 0, symbol: 'gain', key: 'gain', id: 7, group_key: null, governed: 0 }]);
});

// tools/look.json is the one public source of the vintage tokens (docs/modgui.md "The look"): the package carries it
// where its readers take it from. The build copies it into dist/ (tools/copy-data.mjs), npm packs dist/, the package
// exports it by name, and `make install` copies dist/ whole to /usr/share/omx-panel, where the renderer's data
// directory is tools/.
test('the package carries look.json, the vintage tokens with the knob pointer and the curve stroke, where its readers take it', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  // the build's own list: what it does not name, a clean build does not carry
  assert.match(readFileSync(join(ROOT, 'tools/copy-data.mjs'), 'utf8'), /export const DATA = \[[^\n]*'tools\/look\.json'/, 'tools/copy-data.mjs DATA does not list tools/look.json');
  assert.ok(existsSync(join(ROOT, 'dist/tools/look.json')), 'dist/tools/look.json is not in the built package');
  assert.equal(readFileSync(join(ROOT, 'dist/tools/look.json'), 'utf8'), readFileSync(join(ROOT, 'tools/look.json'), 'utf8'), 'dist/tools/look.json is not tools/look.json');
  // what npm packs
  const packed = spawnSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(packed.status, 0, packed.stderr);
  const files = JSON.parse(packed.stdout)[0].files.map((f) => f.path);
  assert.ok(files.includes('dist/tools/look.json'), 'the packed file list has no dist/tools/look.json');
  // a reader that imports the package reaches it by name
  assert.equal(pkg.exports['./look.json'], './dist/tools/look.json', "package.json exports no './look.json'");
  // the installed tree: dist/ whole under the package directory, the renderer's data directory its tools/
  assert.match(readFileSync(join(ROOT, 'Makefile'), 'utf8'), /^\tcp -R dist\/\. \$\(DESTDIR\)\$\(PKGDIR\)\/$/m);
  assert.match(readFileSync(join(ROOT, 'renderer/Makefile'), 'utf8'), /-DOMX_PANEL_DATA_DIR='"\$\(DATADIR\)\/omx-panel\/tools"'/);
  // and what it carries is the vintage look, every role and the two of one drawing each
  const look = JSON.parse(readFileSync(join(ROOT, 'dist/tools/look.json'), 'utf8'));
  assert.deepEqual([look.theme, look.accent, look.finish, look.style], ['dark', 'orange', 'aluminium', 'vintage']);
  const roles = JSON.parse(readFileSync(join(ROOT, 'dist/schema/look-roles.json'), 'utf8')).roles.map((r) => r.name);
  for (const n of ['--knob-pointer', '--curve-stroke']) assert.ok(roles.includes(n), `${n} is no role of the shipped role file`);
  for (const n of [...roles, '--knob-pointer', '--curve-stroke']) assert.match(look.tokens[n] ?? '', /^#[0-9a-f]{6}$/, `the shipped look.json sets no ${n}`);
});

// The installed tools import @openmixer/omx-contract/entry (isMain): the installed package links
// node_modules/@openmixer/omx-contract to the omx-contract package's /usr/lib/omx-contract, requires that package,
// and %check, debian/rules and debian/tests run an installed tool
// (tools/installed-tools-check.sh). 0.15.0 shipped none of it: `node /usr/share/omx-panel/tools/modgui-gen.mjs` died with
// ERR_MODULE_NOT_FOUND on a host.
test('the installed tools resolve @openmixer/omx-contract: linked, required, run by the package checks', () => {
  const makefile = readFileSync(join(ROOT, 'Makefile'), 'utf8');
  assert.match(makefile, /^OMX_CONTRACT_LIB \?= \$\(PREFIX\)\/lib\/omx-contract$/m);
  assert.match(makefile, /^\tln -sfn \$\(OMX_CONTRACT_LIB\) \$\(DESTDIR\)\$\(PKGDIR\)\/node_modules\/@openmixer\/omx-contract$/m);
  const spec = readFileSync(join(ROOT, 'packaging/omx-panel.spec'), 'utf8');
  const main = spec.slice(0, spec.indexOf('%description'));
  assert.match(main, /^Requires: omx-contract$/m);
  const control = readFileSync(join(ROOT, 'debian/control'), 'utf8');
  const depends = /^Package: omx-panel\n(?:.*\n)*?Depends: (.*)$/m.exec(control)?.[1] ?? '';
  assert.ok(depends.split(/,\s*/).includes('omx-contract'), `omx-panel Depends: ${depends}`);
  // a package build has no omx-panel-contract installed: the check reads the panel domain the same build staged, where
  // %install put it (rpm) or debian/rules moved it for omx-panel-contract (deb); v0.16.0's deb build failed without it (#208)
  assert.match(spec, /^%check\n(?:.*\n)*?tools\/installed-tools-check\.sh %\{buildroot\}%\{_datadir\}\/omx-panel %\{buildroot\}%\{omx_contract_dir\}$/m);
  assert.match(readFileSync(join(ROOT, 'debian/rules'), 'utf8'), /^\ttools\/installed-tools-check\.sh \$\(CURDIR\)\/debian\/omx-panel\/usr\/share\/omx-panel \$\(CURDIR\)\/debian\/tmp\/usr\/share\/omx-contract\/contract\.d$/m);
  assert.match(readFileSync(join(ROOT, 'debian/tests/control'), 'utf8'), /^Test-Command: tools\/installed-tools-check\.sh \/usr\/share\/omx-panel$/m);
  assert.equal(spawnSync('bash', ['-n', join(ROOT, 'tools/installed-tools-check.sh')]).status, 0);
});

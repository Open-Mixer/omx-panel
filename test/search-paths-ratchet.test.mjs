// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/**
 * The default plugin search paths are plugin-hostd-protocol's domain search-paths, and no file of this package writes
 * them again (CSD-02, N7 of the 2026-12-21 contract audit: the three shell scripts, their man pages and the path unit
 * each kept a list of their own, lib64 first, no ~/.lv2 and no multiarch folder). The protocol's search-paths ratchet
 * (pkg-config's searchpathsratchet of plugin-hostd-protocol, or SEARCH_PATHS_RATCHET) runs over this tree: two or more
 * folders of one declared list in a file is a list written again, and red. Skipped by name, each for its reason:
 *   docs/, *.md, debian/changelog, packaging/omx-panel.spec  prose and changelogs: what a release said, never read
 *   examples/                                                a worked example's recorded transcript, measured on a desk
 *   test/                                                    the tests name folders as fixtures, and compare the
 *                                                            scripts' output with the declared list they read
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { declaredSearchPath } from '../dist/tools/search-paths.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RATCHET = process.env.SEARCH_PATHS_RATCHET
  || spawnSync('pkg-config', ['--variable=searchpathsratchet', 'plugin-hostd-protocol'], { encoding: 'utf8' }).stdout?.trim() || '';
const SKIP = ['/docs/', '.md', '/debian/changelog', '/packaging/omx-panel.spec', '/examples/', '/test/'];
const ratchet = (tree) => spawnSync('python3', [RATCHET, ...SKIP.flatMap((s) => ['--skip', s]), tree], { encoding: 'utf8' });

test('the installed search-paths ratchet is there, and its self-test refuses a planted list', () => {
  assert.ok(RATCHET !== '' && existsSync(RATCHET), `no search-paths ratchet ("${RATCHET}"): install a plugin-hostd-protocol-devel that ships it or set SEARCH_PATHS_RATCHET`);
  const r = spawnSync('python3', [RATCHET, '--self-test'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('no file of this tree writes a default search list again', () => {
  const r = ratchet(ROOT);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('sabotage: the old hand list put back into a copy of omx-panel-sync is red', () => {
  const work = mkdtempSync(join(tmpdir(), 'search-paths-ratchet-'));
  try {
    const script = readFileSync(join(ROOT, 'bin', 'omx-panel-sync'), 'utf8');
    writeFileSync(join(work, 'omx-panel-sync'), script);
    assert.equal(ratchet(work).status, 0, 'the copy as it is: green');
    const [a, b, c] = declaredSearchPath('lv2').filter((d) => d.startsWith('/'));
    writeFileSync(join(work, 'omx-panel-sync'), script.replace(/^if \[ -z "\$LV2_PATH" \]; then$/m, `LV2_PATH=\${LV2_PATH:-$MODGUI_DIR:${a}:${b}:${c}}\n$&`));
    const r = ratchet(work);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stdout, /omx-panel-sync writes a lv2 search path again/);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

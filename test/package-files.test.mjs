// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
// tools/package-files.sh, what the checks of the built packages read: a package is unpacked and a library's symbols are read
// whole, under pipefail, whatever the reader leaves unread. Stand-ins on the path write far more than a pipe holds after the
// part that is wanted; the lines the two checks had before are the sabotage arms, and go red on the same stand-ins.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';

const TOOLS = join(dirname(fileURLToPath(import.meta.url)), '..', 'tools');
const dir = mkdtempSync(join(tmpdir(), 'package-files-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const bin = join(dir, 'bin');
mkdirSync(bin);
const program = (name, body) => writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
program('rpm2cpio', '[[ $1 == *broken* ]] && exit 3; echo TRAILER; head -c 1000000 /dev/zero');
program('cpio', 'read -r first; echo "$first" > unpacked');
program('readelf', 'echo "1: 0 8 FUNC GLOBAL DEFAULT 12 wanted@@V1"; echo "2: 0 8 FUNC GLOBAL DEFAULT UND elsewhere"; for i in {1..40000}; do echo "$i: 0 8 FUNC GLOBAL DEFAULT 12 symbol_$i"; done');
for (const f of ['a.rpm', 'broken.rpm', 'a.txt']) writeFileSync(join(dir, f), '');

/** Runs `line` as the checks run theirs, tools/package-files.sh sourced; `files` is the directory it may write in, `tmp` its TMPDIR. */
function sh(line) {
  const files = mkdtempSync(join(dir, 'files-'));
  const tmp = mkdtempSync(join(dir, 'tmp-'));
  const r = spawnSync('bash', ['-c', `set -euo pipefail; . "${TOOLS}/package-files.sh"; ${line}`, 'bash', dir, files], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, TMPDIR: tmp },
  });
  return { ...r, files, left: readdirSync(tmp) };
}

test('a package whose archive goes on after its trailer is unpacked, and nothing is left behind', () => {
  const r = sh('unpack_package "$1/a.rpm" "$2"');
  assert.deepEqual([r.status, r.stdout, r.left], [0, '', []]);
  assert.equal(readFileSync(join(r.files, 'unpacked'), 'utf8'), 'TRAILER\n');
});
test('sabotage: through a pipe the same package ends the check with 141 and not a word', () => {
  const r = sh('(cd "$2" && rpm2cpio "$1/a.rpm" | cpio -idm --quiet); echo unpacked');
  assert.deepEqual([r.status, r.stdout], [141, '']);
});
test('what is no package, does not unpack or has no directory is refused by name', () => {
  for (const [args, said] of [
    ['"$1/a.txt" "$2"', /a\.txt: neither an \.rpm nor a \.deb/],
    ['"$1/broken.rpm" "$2"', /broken\.rpm does not unpack/],
    ['"$1/none.rpm" "$2"', /none\.rpm: no package/],
    ['a.rpm "$2"', /a\.rpm: no package by an absolute path/],
    ['"$1/a.rpm" "$2/none"', /no directory/],
  ]) {
    const r = sh(`unpack_package ${args}`);
    assert.equal(r.status, 1, args);
    assert.match(r.stdout, said);
    assert.deepEqual([r.left, existsSync(join(r.files, 'unpacked'))], [[], false], args);
  }
});
test('a symbol listed first among many is exported; one only used, or absent, is named', () => {
  assert.deepEqual([sh('exports_all x.so wanted symbol_40000').status, sh('exports_all x.so wanted').stdout], [0, '']);
  assert.match(sh('exports_all x.so wanted elsewhere').stdout, /FAIL x\.so does not export elsewhere/);
  assert.match(sh('exports_all x.so absent').stdout, /FAIL x\.so does not export absent/);
  assert.match(sh('exports_all x.so').stdout, /no symbol is named/);
});
test('sabotage: through a pipe the symbol listed first reads as not exported', () => {
  const r = sh(`readelf --dyn-syms -W x.so | awk '$7 != "UND" {print $8}' | sed 's/@.*//' | grep -qx wanted || echo "not exported"`);
  assert.equal(r.stdout, 'not exported\n');
});
test('both checks of the built packages read through it, and no tool pipes a package into cpio', () => {
  const text = (f) => readFileSync(join(TOOLS, f), 'utf8');
  const scripts = readdirSync(TOOLS).filter((n) => n.endsWith('.sh'));
  const checks = scripts.filter((n) => n.endsWith('-package-check.sh'));
  assert.equal(checks.length, 2);
  for (const f of checks) {
    assert.match(text(f), /^\. .*package-files\.sh"$/m, f);
    assert.doesNotMatch(text(f), /rpm2cpio|--dyn-syms/, f);
  }
  assert.deepEqual(scripts.filter((f) => /^[^#\n]*rpm2cpio[^|\n]*\|(?!\|)/m.test(text(f))), []);
});

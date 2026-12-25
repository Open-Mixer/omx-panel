// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/*
 * The spec's Release reads the build number: `Release: %{?omx_build}%{!?omx_build:1}%{?dist}`, the one form the
 * organisation's build-rpm.sh recognises (it compares the line whole). A republish of a served version is built with
 * `--define "omx_build <n>"`, n one above what any channel level holds; a Release that does not read it is refused there
 * as "this build would be -1 again". The sabotage arms are the forms that are not it: the literal `1%{?dist}` this spec
 * carried, the macro with no fallback, and another fallback number.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SPEC = 'packaging/omx-panel.spec';
const FORM = '%{?omx_build}%{!?omx_build:1}%{?dist}';

/** The problem with a spec text's Release, as build-rpm.sh reads it, or null when it reads the build number. */
export function releaseProblem(text) {
  const lines = text.split('\n').filter((l) => /^Release:/.test(l));
  if (lines.length !== 1) return `${lines.length} Release lines, not one`;
  const value = lines[0].replace(/^Release:\s*/, '');
  return value === FORM ? null : `Release: ${value} does not read the build number (Release: ${FORM})`;
}

test('the spec Release reads omx_build', () => {
  assert.equal(releaseProblem(readFileSync(join(ROOT, SPEC), 'utf8')), null);
});

test('a Release that does not read omx_build is refused by name', () => {
  const real = readFileSync(join(ROOT, SPEC), 'utf8');
  for (const bad of ['1%{?dist}', '%{?omx_build}%{?dist}', '%{?omx_build}%{!?omx_build:2}%{?dist}']) {
    const text = real.replace(/^Release:.*$/m, `Release: ${bad}`);
    assert.match(releaseProblem(text) ?? '', new RegExp(`^Release: ${bad.replace(/[{}?!%]/g, '\\$&')} does not read`), bad);
  }
  assert.match(releaseProblem(real.replace(/^Release:.*$/m, '')) ?? '', /0 Release lines/);
});

test('rpmspec expands it: 1 with no build number, the number when one is defined', { skip: !hasRpmspec() && 'no rpmspec' }, () => {
  const q = (...d) => execFileSync('rpmspec', [...d, '--srpm', '-q', '--qf', '%{release}\n', join(ROOT, SPEC)], { encoding: 'utf8' }).trim();
  assert.match(q('-D', 'dist .t'), /^1\.t$/);
  assert.match(q('-D', 'dist .t', '-D', 'omx_build 7'), /^7\.t$/);
});

function hasRpmspec() {
  try { execFileSync('rpmspec', ['--version'], { stdio: 'ignore' }); return true; } catch { process.stderr.write('skipping: no rpmspec\n'); return false; }
}

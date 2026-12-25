// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/*
 * linked-packages.test.mjs — a workflow job that runs `make link-packaged` installs every package it links.
 * The Makefile's rule links the directories of three installed packages and stops at the first that is missing. ci.yml
 * installed all three and release.yml's proof two of them, so v0.21.0 was green here and stopped on GitHub before
 * anything was built. The linked names are read from the Makefile; a new one without its package below is a red.
 * The same job runs the suite, whose ratchet tests ask pkg-config for a file of a -devel package: that one and pkg-config
 * are read from the tests' own calls and are asked for in the same way.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { jobsOf } from './workflow-jobs.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WORKFLOWS = ['.github/workflows/ci.yml', '.github/workflows/release.yml'];
/** The package, rpm and deb alike, whose directory is linked under each npm name. */
const PACKAGE = {
  'omx-dsp': 'omx-dsp-wasm',
  'omx-contract': 'omx-contract',
  'plugin-hostd-protocol': 'nodejs-plugin-hostd-protocol',
};

const read = (path) => readFileSync(join(ROOT, path), 'utf8');

/** The npm names the Makefile's link-packaged rule links, in its order. */
function linkedNames(makefile) {
  const list = /^link-packaged:\n[^\n]*\n\tfor p in ([^;]+);/m.exec(makefile)?.[1] ?? '';
  return list.split(/\s+/).filter(Boolean).map((p) => p.split(':')[0]);
}

/** Per job that links, the linked names whose package no install command above the link names. */
export function linkedPackagesProblems(text, names) {
  const problems = [];
  for (const job of jobsOf(text)) {
    const lines = job.body.split('\n').filter((l) => !/^\s*#/.test(l));
    const at = lines.findIndex((l) => l.includes('make link-packaged'));
    if (at < 0) continue;
    const installed = new Set(lines.slice(0, at)
      .filter((l) => /\b(?:dnf|apt-get) install\b/.test(l)).flatMap((l) => l.trim().split(/\s+/)));
    for (const n of names) if (!installed.has(PACKAGE[n])) problems.push(`${job.name}: links ${n}, installs no ${PACKAGE[n]}`);
  }
  return problems;
}

/** The pkg-config modules the suite asks for a variable: `spawnSync('pkg-config', ['--variable=<v>', '<module>']`. */
function askedModules() {
  const asked = readdirSync(join(ROOT, 'test')).filter((f) => f.endsWith('.test.mjs'))
    .flatMap((f) => [...read(join('test', f)).matchAll(/spawnSync\('pkg-config', \['--variable=\w+', '([\w-]+)'\]/g)].map((m) => m[1]));
  return [...new Set(asked)].sort();
}

/** Per job that links and runs the suite, the packages of the asked modules that no install command of it names. */
export function askedPackagesProblems(text, modules) {
  const problems = [];
  for (const job of jobsOf(text)) {
    const lines = job.body.split('\n').filter((l) => !/^\s*#/.test(l));
    if (!lines.some((l) => l.includes('make link-packaged')) || !lines.some((l) => /\bnpm (?:run )?test\b/.test(l))) continue;
    const installed = new Set(lines.filter((l) => /\bdnf install\b/.test(l)).flatMap((l) => l.trim().split(/\s+/)));
    for (const p of ['pkgconf-pkg-config', ...modules.map((m) => `${m}-devel`)]) {
      if (!installed.has(p)) problems.push(`${job.name}: runs the suite, installs no ${p}`);
    }
  }
  return problems;
}

test('every job that links and runs the suite installs what its pkg-config calls read', () => {
  const modules = askedModules();
  assert.ok(modules.includes('plugin-hostd-protocol'), 'no test asks pkg-config: this check reads nothing');
  const text = read('.github/workflows/release.yml');
  assert.deepEqual(askedPackagesProblems(text, modules), []);
  for (const p of ['pkgconf-pkg-config', 'plugin-hostd-protocol-devel']) {
    const without = text.split('\n').map((l) => l.split(' ').filter((w) => w !== p).join(' ')).join('\n');
    assert.ok(askedPackagesProblems(without, modules).some((x) => x.endsWith(`installs no ${p}`)), p);
  }
});

test('every job that links the installed packages installs each of them', () => {
  const names = linkedNames(read('Makefile'));
  assert.ok(names.length > 0, 'the link-packaged rule lists nothing: this check reads nothing');
  assert.deepEqual(names.filter((n) => !PACKAGE[n]), [], 'a linked name without its package');
  for (const w of WORKFLOWS) {
    assert.ok(read(w).includes('make link-packaged'), `${w} links nothing: this check reads nothing`);
    assert.deepEqual(linkedPackagesProblems(read(w), names), [], w);
  }
});

test('the check is red on a job that lacks one of them', () => {
  const names = linkedNames(read('Makefile'));
  const text = read(WORKFLOWS[1]);
  for (const n of names) {
    const without = text.split('\n').map((l) => l.split(' ').filter((w) => w !== PACKAGE[n]).join(' ')).join('\n');
    assert.ok(linkedPackagesProblems(without, names).some((p) => p.endsWith(`installs no ${PACKAGE[n]}`)), n);
  }
});

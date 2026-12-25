// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/*
 * runtime-modules.test.mjs — the package holds its own modules and nobody else's.
 * `make install` copies what npm lists. npm goes on into a linked package and looks for what that one needs in every
 * directory above it, so the Debian package of 0.21.1 held the host's /usr/share/node_modules. Fedora has no such
 * directory: the same rule was right there. Here a small tree links a package that finds its need beside it.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const MAKEFILE = join(dirname(fileURLToPath(import.meta.url)), '..', 'Makefile');

/** Writes the package.json of a package `name` in `dir`, which it makes. */
function pack(dir, name, more = {}) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version: '1.0.0', ...more }));
}

/** What `make runtime-modules` answers in a tree that needs `needs`, with one linked package beside a foreign module. */
function runtimeModules(needs) {
  const base = mkdtempSync(join(tmpdir(), 'runtime-modules-'));
  try {
    const tree = join(base, 'tree');
    pack(tree, 'tree', { dependencies: { '@openmixer/linked': '1.0.0', ...needs }, devDependencies: { tool: '1.0.0' } });
    if (needs.own) {
      pack(join(tree, 'node_modules/own'), 'own', { dependencies: { below: '1.0.0' } });
      pack(join(tree, 'node_modules/below'), 'below');
    }
    pack(join(tree, 'node_modules/tool'), 'tool');
    pack(join(base, 'share/linked'), '@openmixer/linked', { dependencies: { foreign: '1.0.0' } });
    pack(join(base, 'share/node_modules/foreign'), 'foreign');
    mkdirSync(join(tree, 'node_modules/@openmixer'));
    symlinkSync(join(base, 'share/linked'), join(tree, 'node_modules/@openmixer/linked'));
    const r = spawnSync('make', ['-s', '-C', tree, '-f', MAKEFILE, 'runtime-modules'], { encoding: 'utf8' });
    return { status: r.status, modules: r.stdout.split('\n').filter(Boolean).sort() };
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

test('the modules of the tree are listed, those of a linked package and of the build are not', () => {
  assert.deepEqual(runtimeModules({ own: '1.0.0' }), { status: 0, modules: ['node_modules/below', 'node_modules/own'] });
});

test('no module at all is a fault, so no package is built without its validator', () => {
  assert.notEqual(runtimeModules({}).status, 0);
});

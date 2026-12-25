// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
// The meter words are omx-contract's ONE list (its meter domain; operator ruling 2026-12-04): omx-panel reads them
// (vocabulary.meterMeasurements) and writes none of them again. The ratchet is omx-contract's restated-words gate, run
// over this tree against the installed meter domain: it is green here, and red on the list this tree held until the
// lane that removed it (tools/panel-description.mjs MEASUREMENTS).
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { meterDomainFile } from '../dist/tools/vocabulary.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(ROOT, 'node_modules/@openmixer/omx-contract/bin/omx-contract.mjs');
const gate = (tree, env = process.env) => spawnSync(process.execPath, [CLI, 'restated-words', tree, '--item', 'METER_KINDS', '--item', 'METER_MEASUREMENTS', '--contract-dir', dirname(dirname(meterDomainFile()))], { encoding: 'utf8', env });
const git = (...args) => execFileSync('git', args, { stdio: ['ignore', 'pipe', 'inherit'] });

test('this tree writes no meter word list again (omx-contract restated-words, the installed meter domain)', () => {
  // the gate reads the files git tracks; a package build has the released files and no .git, so there an index of its own,
  // beside the tree, holds every file .gitignore does not name
  const index = existsSync(join(ROOT, '.git')) ? undefined : mkdtempSync(join(tmpdir(), 'panel-meter-index-'));
  try {
    if (index) {
      git('init', '-q', index);
      git(`--git-dir=${index}/.git`, `--work-tree=${ROOT}`, 'add', '-A');
    }
    const r = gate(ROOT, index ? { ...process.env, GIT_DIR: join(index, '.git'), GIT_WORK_TREE: ROOT } : process.env);
    assert.equal(r.status, 0, r.stderr);
    const files = Number(/: (\d+) files write no word of METER_KINDS, METER_MEASUREMENTS again/.exec(r.stdout)?.[1]);
    assert.ok(files > 100, `the gate read ${files} files: ${r.stdout}`);
  } finally {
    if (index) rmSync(index, { recursive: true, force: true });
  }
});

test('sabotage: the lists this tree held are refused by file and line', () => {
  const dir = mkdtempSync(join(tmpdir(), 'panel-meter-words-'));
  try {
    execFileSync('git', ['init', '-q', dir]);
    writeFileSync(join(dir, 'panel-description.mjs'), "export const MEASUREMENTS = ['peak', 'true-peak', 'lufs-m', 'lufs-s', 'lufs-i', 'lra'];\n");
    writeFileSync(join(dir, 'geometry.mjs'), "export const KINDS = ['level', 'gain-reduction'];\n");
    execFileSync('git', ['-C', dir, 'add', '.']);
    const r = gate(dir);
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /^panel-description\.mjs:1: restated-list: 6 words of METER_MEASUREMENTS/m);
    assert.match(r.stderr, /^geometry\.mjs:1: restated-list: 2 words of METER_KINDS/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

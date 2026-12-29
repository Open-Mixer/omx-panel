// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/**
 * panel-sync's pass checks its PRE before the store is asked anything: `lv2Path` and `clapPath` are search list strings,
 * `log` and `met` functions. Each check is read red by a test with no store on PATH (where an unchecked pass answers `store:
 * false` and says nothing of the bad argument), and each has a sabotage arm: a copy of the built module with that one
 * check removed no longer refuses the bad argument.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { pass } from '../dist/tools/panel-sync.mjs';

const BUILT = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'tools', 'panel-sync.mjs');
const empty = mkdtempSync(join(tmpdir(), 'panel-sync-pass-'));
const ENV = { PATH: empty, HOME: empty };
process.on('exit', () => rmSync(empty, { recursive: true, force: true }));

/** Each PRE: the arguments that break it, and the one line of the body that checks it. */
const ARMS = [
  { name: 'lv2Path', args: { lv2Path: undefined, clapPath: '', env: ENV }, guard: /^ {2}if \(typeof lv2Path !== 'string'\).*\n/m },
  { name: 'clapPath', args: { lv2Path: '', clapPath: 7, env: ENV }, guard: /^ {2}if \(typeof clapPath !== 'string'\).*\n/m },
  { name: 'log', args: { lv2Path: '', clapPath: '', env: ENV, log: 'not a function' }, guard: /^ {2}if \(typeof log !== 'function'\).*\n/m },
  { name: 'met', args: { lv2Path: '', clapPath: '', env: ENV, met: 'not a function' }, guard: /^ {2}if \(typeof met !== 'function'\).*\n/m },
];

/** Whether `call` refuses the bad argument by the PRE's own check: a TypeError that names the argument. */
const refusedFor = (name, call) => {
  try {
    call();
  } catch (e) {
    return e instanceof TypeError && e.message.startsWith(`panel-sync pass: ${name} `);
  }
  return false;
};

test('with sound arguments and no store on PATH, the pass reaches no store and writes nothing', () => {
  assert.deepEqual(pass({ lv2Path: '', clapPath: '', env: ENV }), { described: 0, held: 0, noDescriptor: 0, pruned: 0, failed: 0, unaddressable: 0, store: false });
});

for (const { name, args, guard } of ARMS) {
  test(`PRE checked: a pass given a bad ${name} throws a TypeError naming it`, () => {
    assert.ok(refusedFor(name, () => pass(args)), `a bad ${name} is refused before the store is asked`);
  });

  test(`sabotage: with the ${name} check removed, the bad ${name} goes through unrefused`, async () => {
    const source = readFileSync(BUILT, 'utf8');
    assert.match(source, guard, `the built pass checks ${name}`);
    const copy = join(dirname(BUILT), `.sabotage-pass-${name}-${process.pid}.mjs`);
    writeFileSync(copy, source.replace(guard, ''));
    try {
      const sabotaged = (await import(pathToFileURL(copy).href)).pass;
      assert.equal(refusedFor(name, () => sabotaged(args)), false, `without its check a bad ${name} is not refused, so the PRE test goes red`);
    } finally {
      rmSync(copy, { force: true });
    }
  });
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
// Preloaded into every test file's process (`node --import ./test/tmp-fence.mjs --test`): the process's TMPDIR is a fresh directory
// of its own, removed when the process ends. test/lv2-complement.test.mjs and its neighbours make 106 mkdtemp directories and removed
// few: 784 `omx-lv2-complement-*` filled r1's /tmp (2026-12-11). With OMX_TMP_FENCE_STRICT=1 a process that leaves entries exits 1.
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const before = process.env.TMPDIR;
const fence = mkdtempSync(join(tmpdir(), `omx-tmpfence-${process.pid}-`));
process.env.TMPDIR = fence;
process.on('exit', (code) => {
  let left = [];
  try { left = readdirSync(fence); } catch { /* gone */ }
  rmSync(fence, { recursive: true, force: true });
  if (before === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = before;
  if (left.length === 0) return;
  process.stderr.write(`tmp-fence: ${left.length} entries left in TMPDIR by the tests (swept): ${left.slice(0, 8).join(', ')}\n`);
  if (process.env.OMX_TMP_FENCE_STRICT === '1' && code === 0) process.exitCode = 1;
});

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
// workflow-jobs.mjs — the jobs of a workflow file, for the tests that read release.yml (release-same-pass,
// release-devel-deps). A helper, not a suite: a .test.mjs imported for a function runs its tests in every importer.

/** The jobs block of a workflow, split into { name, body } per job. */
export function jobsOf(text) {
  const at = text.indexOf('\njobs:\n');
  if (at < 0) return [];
  return text
    .slice(at + '\njobs:\n'.length)
    .split(/\n(?=  [a-z][\w-]*:\n)/)
    .map((chunk) => ({ name: /^ {2}([a-z][\w-]*):/.exec(chunk)?.[1], body: chunk }))
    .filter((j) => j.name);
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/*
 * release-devel-deps.test.mjs — a devel tag's proof installs from the tag's own dependency set, never production.
 * Our hosts pack a public repository's devel tag's build-dependency closure into the draft release devel/<tag>-deps
 * before they push the tag (Open-Mixer/.github actions/devel-deps); build-rpm.yml builds against that set alone. A job of
 * release.yml that installs from the OpenMixer channel itself (add-openmixer, then dnf install) must do the same: find
 * the set on a v* tag of a public repository, configure it (mode rpm) before any install, and add the channel only when
 * there is no set. Without it, v0.19.0's `check` read production, found no libomx-contract-domain-devel and stopped the
 * release before rpm and deb ran (omx-panel#354).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { jobsOf } from './workflow-jobs.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RELEASE = '.github/workflows/release.yml';
const ACTION = 'uses: Open-Mixer/.github/.github/actions/';
// the condition build-rpm.yml's preflight finds the set under: a pushed v* tag of a public repository
const FIND_IF = "if: startsWith(github.ref, 'refs/tags/v') && github.event_name == 'push' && github.event.repository.private == false";

/** The steps of a job body, each the text from its `- ` line to the next. */
function stepsOf(body) {
  const at = body.indexOf('\n    steps:\n');
  if (at < 0) return [];
  return body.slice(at + '\n    steps:\n'.length).split(/\n(?= {6}- )/);
}

/** Problems with a release workflow's own channel installs; empty when every such job reads the tag's set first. */
export function develDepsProblems(text) {
  const problems = [];
  for (const job of jobsOf(text)) {
    const steps = stepsOf(job.body);
    const add = steps.findIndex((s) => s.includes(`${ACTION}add-openmixer@`));
    if (add < 0) continue;
    const find = steps.findIndex((s) => s.includes(`${ACTION}devel-deps@`) && /mode: find\b/.test(s));
    const rpm = steps.findIndex((s) => s.includes(`${ACTION}devel-deps@`) && /mode: rpm\b/.test(s));
    if (find < 0) { problems.push(`${job.name}: no devel-deps find step`); continue; }
    const id = /^ {6}(?:- | {2})id: ([\w-]+)$/m.exec(steps[find])?.[1];
    if (!steps[find].includes(FIND_IF)) problems.push(`${job.name}: the find step does not run on a public v* tag alone`);
    if (!id) { problems.push(`${job.name}: the find step has no id`); continue; }
    const out = `steps.${id}.outputs.deps-release`;
    if (rpm < 0) problems.push(`${job.name}: no devel-deps rpm step`);
    else {
      if (!steps[rpm].includes(`release: \${{ ${out} }}`)) problems.push(`${job.name}: the rpm step does not read the found set`);
      if (!steps[rpm].includes(`if: ${out} != ''`)) problems.push(`${job.name}: the rpm step does not run only when a set was found`);
    }
    if (!steps[add].includes(`if: ${out} == ''`)) problems.push(`${job.name}: add-openmixer runs although the tag has its set`);
    if (!/^\s+contents: write$/m.test(job.body)) problems.push(`${job.name}: its token cannot read a draft release (contents: write)`);
    steps.forEach((s, i) => {
      if (!/\bdnf install\b|\bapt-get install\b/.test(s)) return;
      if (/copr enable/.test(s)) return; // a third-party repository's packages, not ours
      if (i > add && (i < find || i < rpm)) problems.push(`${job.name}: step ${i + 1} installs before the set is configured`);
    });
  }
  return problems;
}

test('every release.yml job that installs from our channel reads the devel tag\'s dependency set first', () => {
  const text = readFileSync(join(ROOT, RELEASE), 'utf8');
  assert.ok(text.includes(`${ACTION}add-openmixer@`), 'release.yml no longer adds the channel: this check reads nothing');
  assert.deepEqual(develDepsProblems(text), []);
});

test('the check is red on a job that installs from the channel without the tag\'s set', () => {
  const text = readFileSync(join(ROOT, RELEASE), 'utf8');
  const strip = (s) => s.split(/\n(?= {6}- )/).filter((step) => !step.includes(`${ACTION}devel-deps@`)).join('\n');
  assert.ok(develDepsProblems(strip(text)).some((p) => p.endsWith('no devel-deps find step')));
  assert.ok(develDepsProblems(text.replace(/ {8}if: steps\.deps\.outputs\.deps-release == ''\n/, ''))
    .some((p) => p.endsWith('add-openmixer runs although the tag has its set')));
  assert.ok(develDepsProblems(text.replace(/\n {6}contents: write\n(?= {4}container:)/, '\n      contents: read\n'))
    .some((p) => p.endsWith('cannot read a draft release (contents: write)')));
});

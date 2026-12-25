// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/** What spawnSync's result says of the run itself, apart from what the command answered. */

/**
 * The error that kept a command from giving its answer, or null when it gave one. A command that refuses before it has read
 * its whole input ends while the caller still writes: spawnSync then reports EPIPE beside the exit status and the output,
 * and those are the answer.
 * PRE: `r` is a result of spawnSync. Checked: a TypeError otherwise.
 * POST: `r.error`, or null when there is none or when it is the EPIPE of a command that exited with a refusal; an EPIPE
 * beside exit 0 stays an error, since a command cannot succeed on an input it did not read. Checked.
 */
export function runError(r) {
  if (r === null || typeof r !== 'object' || !('status' in r)) throw new TypeError('runError: a result of spawnSync is given');
  const refused = r.error?.code === 'EPIPE' && Number.isInteger(r.status) && r.status !== 0;
  const error = refused ? null : (r.error ?? null);
  if (error === null && r.status === null && r.signal === null) throw new Error('runError: a command that neither ran nor failed to run');
  return error;
}

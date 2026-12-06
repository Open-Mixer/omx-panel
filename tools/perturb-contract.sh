#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
#
# tools/perturb-contract.sh — `make perturb-contract OMX_CONTRACT_INC=<dir>`: the panel's C built against a declaration
# render, and the tests that read a declared value run over it. <dir> holds omxcontract/ (every omx-contract header) and
# omxdsp/omxdsp_definitions.h; renderer/ and store/ search it before the installed headers (their OMX_CONTRACT_INC).
#
# The value is moved by its owner's mechanism, never here: openmixer's nightly (harness/declaration-perturbation-nightly.sh)
# renders the omx-contract and omx-dsp headers from its rule table's moved declaration and runs this target twice, on the
# unmoved headers (the control) and on the moved ones. Green on both: the panel follows the declaration. Red on the moved
# one alone: a value of the declaration is restated somewhere the panel compiles or tests.
#
# The tree is copied to a scratch directory (tracked and untracked files, never ignored ones), so the build never touches
# this checkout: node_modules is linked from it when present (the caller's `npm ci && make link-packaged`), else both run in
# the copy against the installed packages (PREFIX=/usr). The tests run are the
# renderer's that read the compiled header (harness.mjs definedNumber/DEFINITIONS: found by that use, never listed here).
# Exit: the tests' status; 2 when OMX_CONTRACT_INC is unset or holds no omxcontract/omx_contract_limits.h (refused).
set -eu
INC=${OMX_CONTRACT_INC:-}
[ -n "$INC" ] && [ -f "$INC/omxcontract/omx_contract_limits.h" ] || {
  echo "perturb-contract: OMX_CONTRACT_INC (${INC:-unset}) holds no omxcontract/omx_contract_limits.h: refused" >&2; exit 2; }
INC=$(cd "$INC" && pwd)
export OMX_CONTRACT_INC="$INC"
ROOT=$(cd "$(dirname "$0")/.." && pwd)
MAKE=${MAKE:-make}
S=$(mktemp -d "${TMPDIR:-/tmp}/omx-panel-perturb.XXXXXX")
trap 'rm -rf "$S"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
(cd "$ROOT" && git ls-files -z -co --exclude-standard | tar --null -T - -cf -) | tar -xf - -C "$S/"
# the twins (omx-dsp, omx-contract) are the channel's packages, linked as CI links them (make link-packaged)
if [ -d "$ROOT/node_modules" ]; then ln -s "$ROOT/node_modules" "$S/node_modules"
else (cd "$S" && npm ci --silent && $MAKE -s link-packaged PREFIX=/usr DATADIR=/usr/share); fi
echo "perturb-contract: OMX_CONTRACT_INC=$INC, scratch $S"
$MAKE -s -C "$S" build
$MAKE -s -C "$S/renderer" WINDOW=0
$MAKE -s -C "$S/store"
tests=$(cd "$S/renderer" && grep -l -E 'definedNumber|DEFINITIONS' test/*.test.mjs | tr '\n' ' ')
[ -n "$tests" ] || { echo "perturb-contract: no renderer test reads the compiled header" >&2; exit 1; }
echo "perturb-contract: $tests"
mkdir "$S/tmp"
cd "$S/renderer"
TMPDIR="$S/tmp" OMX_ROLE_MEANINGS="${OMX_ROLE_MEANINGS:-$S/test/fixtures/role-meanings/panel-roles.json}" node --test $tests

#!/bin/bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
#
#   tools/render-package-check.sh <omx-panel-render.rpm | libomx-panel-render1.deb>
#   tools/render-package-check.sh --self-test <the same package> <a package that is not it (omx-panel)>
#
# The renderer's library package carries libomx-panel-render.so.1 under the architecture's library directory, as a
# shared object whose SONAME is libomx-panel-render.so.1 and which exports the C API a surface loads
# (omx_panel_view_create_from_files, omx_panel_view_draw): Zynthian's panel view loads exactly that name. Red when the
# file is missing, is not that object, or exports none of it. --self-test also holds the check red on a package without it.
set -euo pipefail
SONAME=libomx-panel-render.so.1
SYMBOLS="omx_panel_view_create_from_files omx_panel_view_draw"
. "$(dirname "${BASH_SOURCE[0]}")/package-files.sh"

check() {
    local pkg=$1 t; t=$(mktemp -d); trap 'rm -rf "$t"' RETURN
    unpack_package "$pkg" "$t" || return 1
    local so; so=$({ find "$t/usr/lib" "$t/usr/lib64" -name "$SONAME" \( -type f -o -type l \) 2>/dev/null || true; } | head -1)
    [ -n "$so" ] || { echo "FAIL $(basename "$pkg") carries no $SONAME"; return 1; }
    so=$(readlink -f "$so")
    local got; got=$(readelf -d "$so" | sed -n 's/.*(SONAME).*\[\(.*\)\]/\1/p')
    [ "$got" = "$SONAME" ] || { echo "FAIL ${so#$t}: SONAME '$got', not $SONAME"; return 1; }
    # shellcheck disable=SC2086 # the list, word by word
    exports_all "$so" $SYMBOLS || return 1
    echo "ok   $(basename "$pkg"): ${so#$t}, SONAME $SONAME, exports $SYMBOLS"
}

if [ "${1:-}" = --self-test ]; then
    check "$(readlink -f "$2")"
    if check "$(readlink -f "$3")" >/dev/null 2>&1; then echo "FAIL the check passed $(basename "$3"), which carries no $SONAME"; exit 1; fi
    echo "ok   the check is red on $(basename "$3"), which carries no $SONAME"
else
    check "$(readlink -f "${1:?usage: render-package-check.sh <package>}")"
fi

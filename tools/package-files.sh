# shellcheck shell=bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
#
# What the checks of the built packages read, sourced by tools/render-package-check.sh and tools/store-package-check.sh.
# No reader here may stop before its writer: both checks run with pipefail, where the writer's SIGPIPE is the check's own end.

# unpack_package <package> <dir>: the package's files under <dir>.
# PRE: <package> is a readable .rpm or .deb, by an absolute path; <dir> is a directory.
# POST: 0 with the files there; 1 and a FAIL line for a package that is neither. The archive goes through a file: cpio ends at
#       its trailer, and the padding rpm2cpio still wrote killed it (exit 141, nothing printed: omx-panel-render 0.20.0, 298 of
#       300 runs on one core).
unpack_package() {
    local pkg=$1 dir=$2 archive
    [[ $pkg == /* && -r $pkg && -d $dir ]] || { echo "FAIL $pkg: no package by an absolute path, or no directory '$dir'"; return 1; }
    case $pkg in
        *.rpm)
            archive=$(mktemp) || return 1
            rpm2cpio "$pkg" > "$archive" && (cd "$dir" && cpio -idm --quiet < "$archive") || { rm -f "$archive"; echo "FAIL $pkg does not unpack"; return 1; }
            rm -f "$archive" ;;
        *.deb) dpkg-deb -x "$pkg" "$dir" || { echo "FAIL $pkg does not unpack"; return 1; } ;;
        *) echo "FAIL $pkg: neither an .rpm nor a .deb"; return 1 ;;
    esac
}

# exports_all <object> <symbol>...: whether the shared object exports each symbol.
# PRE: <object> is a file readelf reads; one symbol or more.
# POST: 0 when it exports them all; 1 and a FAIL line naming the first it does not, or that it cannot be read.
exports_all() {
    local so=$1 names s; shift
    [ $# -gt 0 ] || { echo "FAIL exports_all: no symbol is named"; return 1; }
    names=$(readelf --dyn-syms -W "$so" | awk '$7 != "UND" {sub(/@.*/, "", $8); print $8}') || { echo "FAIL $so: its symbols cannot be read"; return 1; }
    for s in "$@"; do
        grep -qxF -- "$s" <<< "$names" || { echo "FAIL $so does not export $s"; return 1; }
    done
}

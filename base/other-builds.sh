#!/bin/bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
#
# base/other-builds.sh <version> <dir> [<channel>]
#
# The Debian builds of omx-plugins <version> that a channel serves (default the public one), unpacked under <dir>, each
# architecture and revision in a directory of its own, and printed as the words `omx-panel base-inputs` takes for them:
# `--build <directory>`, one line a build (docs/descriptions-store.md section 6, "The base meets the qualification
# base"). Each package is held to the SHA-256 the channel's index states. A channel without a build of the version is
# said on stderr and is no error; a build with only one of its two packages is one.
set -euo pipefail
[ $# -ge 2 ] || { echo "usage: base/other-builds.sh <version> <dir> [<channel>]" >&2; exit 2; }
version=$1 dir=$2 channel=${3:-https://www.openmixer.org/deb/debian/trixie}
mkdir -p "$dir"
curl -fsSL "$channel/Packages" -o "$dir/Packages"
awk -v RS= -v version="$version" '{
  split("", f); n = split($0, line, "\n")
  for (i = 1; i <= n; i++) { at = index(line[i], ": "); f[substr(line[i], 1, at - 1)] = substr(line[i], at + 2) }
  v = f["Version"]; sub(/-[^-]*$/, "", v)
  if (v == version && f["Package"] ~ /^omx-plugins-(lv2|clap)$/) print f["Version"] "_" f["Architecture"], f["Filename"], f["SHA256"]
}' "$dir/Packages" | sort > "$dir/index"
[ -s "$dir/index" ] || echo "other-builds: $channel serves no Debian build of omx-plugins $version" >&2
while read -r build file sha256; do
  mkdir -p "$dir/$build"
  curl -fsSL "$channel/$file" -o "$dir/deb"
  echo "$sha256  $dir/deb" | sha256sum --check --quiet
  dpkg-deb -x "$dir/deb" "$dir/$build"
done < "$dir/index"
cut -d' ' -f1 "$dir/index" | uniq -c | while read -r n build; do
  [ "$n" = 2 ] || { echo "other-builds: $channel serves $n of the two packages of omx-plugins $build" >&2; exit 1; }
  echo "--build $dir/$build"
done

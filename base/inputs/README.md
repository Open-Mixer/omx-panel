<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!-- Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com> -->
# The base's inputs

`make base` derives the descriptions store's base (`/usr/share/omx/panel/panel.sqlite`, the package
`omx-panel-db-base`) from the directories here, in byte order of their names (docs/descriptions-store.md section 6).
Each directory is one plugin of a reference set, in one format:

- `key.json`: `{ "sha256": ["<a key digest>", ...], "format": "lv2" | "clap", "uri": "<the LV2 URI or CLAP id>" }`, the
  keys of the reference set's binary: one digest for each build of its version, as each distribution's and each
  architecture's is another binary. It is plugin-db's digest of a binary, which `omx-panel-db digest` prints, never
  the one of `sha256sum` (docs/descriptions-store.md section 3.1);
- `descriptor.json`: its descriptor, the set's installed declaration byte for byte;
- `bundle/`, for an LV2 plugin: its `manifest.ttl` and TTL files, from which the port groups are inferred and the
  entry's source is hashed.

They are not written by hand. `omx-panel base-inputs` writes a set's inputs (`<set>-<format>-<name>/`), its list
`base/sets/<set>.json` and its package's domain files `base/contract.d/<package>/` from the set as installed, and with
each `--build <directory>` the keys of another build of the same version (`base/other-builds.sh` unpacks them); the base
workflow (`.github/workflows/base.yml`) runs it over the plugins the channel serves and is red when what it writes is
not what is committed. `make base` holds the built base to every set under `base/sets/`: each plugin a set lists, in
each format it lists, has a description with controls in it, or the build fails.

The sets, both formats each:

- `omx-plugins`: the newest version the base workflow has read;
- `omx-plugins-0.22.11`: the version the qualification base for arm64 was measured with (plugin-qualification-db-base
  0.2.1). A host joins the two bases by the plugin key, so the version measured last stays here until a qualification
  base measured with a newer one ships. Then its set takes this one's place, with the extract the test of the join reads
  (`store/test/base.test.mjs`).

A set of an older version is written the same way, with that version installed (or `--lv2-path`, `--clap-path` and
`--declarations` naming it unpacked) and `--set omx-plugins-<version>`. A key is the binary's digest, so a rebuilt plugin
is read from the base only once its inputs are written again; until then each host derives its entry, as for any plugin
the base lacks.

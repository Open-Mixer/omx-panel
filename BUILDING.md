<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!-- Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com> -->
# Building omx-panel

Needs Node.js 18 or newer and npm. The tools that read the plugin vocabulary need it installed: omx-contract's
schema, contract directory, standard units and the units the param-contract extension serves (its param domain:
PARAM_UNITS, and PARAM_UNITS_CLAP_ENCODED from 3.22.0) (`omx-contract-data`), and plugin-db's LV2 terms
and their F1 mapping to the standard words (its `lv2` domain, `plugin-db-contract` from 0.5.0). Nothing of
omx-plugins is needed to build or test: its descriptors (`omx-plugins-contract`) are not a dependency of this package; `modgui --installed` reads them when they are installed. The contract directory is `$OMX_CONTRACT_PATH` (a `:`
list, the first that holds a package wins), else omx-contract's pkg-config variable `contractdir` where
`omx-contract-devel` installs `omx-contract.pc`, else `/usr/share/omx-contract/contract.d`; no pkg-config is needed.
`$OMX_CONTRACT_SCHEMA` (an `omx-contract.schema.json`) stands in for the installed one. `omx-panel vocabulary [<package>/<name>]...` prints where each is read from. `tools/modgui-test.sh` also needs `sord_validate` (sord) and the LV2
specification bundles (lv2).

```
npm ci
make                               # dist/: tsc over src/ and the .mjs tools (allowJs), the data files beside them
make test                          # the node suite, over the built tree
make check                         # the licence lines, no private pointer in a tracked file, the example validates, look.json is fresh
make install PREFIX=/usr DESTDIR=…   # the built tree under share/omx-panel, the omx-panel command, the empty skins directory
make contract-ratchet              # every function your change touches states its PRE and POST and checks them
```

`make contract-ratchet` runs omx-contract's `omx-contract-ratchet` (installed with omx-contract, see its
docs/contract-ratchet.md) over the whole tree: every JS/TS, C and Python function that your change touches, internal ones
too, needs a docstring with `PRE:` and `POST:` lines, both checked (JS/TS: a throw, assert or refusal, plus a test naming
an exported one; C: `OMXC_PRE` and `OMXC_POST` from `<omx-contract/check.h>`; Python: `assert` or `raise`), and a C
struct that keeps state between calls needs its `@invariant`, checked with `OMXC_INVARIANT`. Only what you touch; old
code gets its contract when it is next changed. The lint workflow runs it on every pull request.

The panel renderer (`renderer/`, [docs/renderer.md](docs/renderer.md)) is C and builds on its own: a C11 compiler, cJSON
(`cjson-devel`; `libcjson-dev` on Debian), omx-contract's C headers (`omx-contract-devel`; `libomx-contract-dev`) and omx-dsp's
meter view (`omx-dsp-devel`; `libomxdsp-dev`).
`make renderer` builds the library, its header, its pkg-config file and the `omx-panel-render` command into
`renderer/build/`; `make renderer-check` draws the fixtures against the golden images and the MOD GUI face.
`WINDOW=1` adds the window, which needs pugl and NanoVG (`pugl-devel`, `nanovg-devel`; `libpugl-dev`, `libnanovg-dev`,
from the OpenMixer channel) and OpenGL; `xvfb-run -a make renderer-check WINDOW=1` holds the window to the buffer.

Enable the commit message check once per clone: `git config core.hooksPath .githooks`. A commit message that
carries an attribution line is refused; CI runs the same check over a pull request's commits.

## The command

```
omx-panel validate <skin.json | skin package directory>...
omx-panel layout   --descriptor <file> [--panel <file>] [--ns <label-key namespace>] [--canonical | --pages]
omx-panel modgui   --descriptor <file> | --installed <package>/<name> [--panel <file>] --out <bundle.lv2> [--check]
omx-panel import   <bundle.lv2> --out <skins dir> [--plugin <uri>]
omx-panel complement --out <dir> [--lv2-path <list>] [--state <dir>] [--only <bundle.lv2>]... [--remove] [--dry-run] [--verbose]
omx-panel look     [--check]
omx-panel vocabulary [<package>/<name>]...
```

`validate`: exit 0 every file is valid, 1 a file is not (each fault named by file and path), 2 a usage or read
error. `import`: one `MODGUI-IMPORT-JSON` line, exit 0 written, 3 refused, 2 usage. `vocabulary`: one `ok` or
`FAIL` line for each source read, exit 0 every source is read, 1 one is not installed. `complement`: one line per
bundle written, refused or skipped and a summary, exit 0 when the run finished whatever it refused, 1 when it could
not start, 2 usage.

## Layout

```
src/skin-package.ts               the skin package's facts: name, schema 1, override application, licences, refusals
tools/panel-description.mjs       the layout from a descriptor
tools/vocabulary.mjs              the readers of the installed vocabulary: meanings, unit tokens
tools/modgui-gen.mjs raster.mjs   the MOD GUI and its images
schema/look-roles.json            the colour roles of a panel, each with its family, floor and one default
tools/look.mjs look/ look.json    look.json and renderer/src/look_roles.h from the roles, the face's geometry (look/geometry.json)
tools/modgui-test.sh modgui-terms.ttl  a written MOD GUI held to its descriptor
tools/modgui-import.mjs turtle-read.mjs  a MOD GUI bundle in, a skin package out
tools/group-infer.mjs             the port groups an LV2 plugin lacks, inferred
tools/lv2-complement.mjs          the replacing bundle that carries them to lilv (bin/omx-complement-sync runs it)
schema/                           the skin package schema, the panel's widget list
lib/validate.mjs bin/omx-panel.mjs  the validator and the command
examples/skins/                   a skin package that validates
test/                             the suite and its fixtures
packaging/ debian/                omx-panel (RPM), omx-panel (deb)
renderer/                         the panel renderer, C: the library, its command, its tests and golden images
```

## Building with no network

The RPM and DEB builds run `npm ci` unless `node_modules` is already in the source tree. A distribution build (mock,
pbuilder, koji) has no registry, so each release also carries `omx-panel-<version>-vendored.tar.gz`: the same source
with `node_modules` inside. For the RPM, use it as `Source0`, named `omx-panel-<version>.tar.gz`. `tools/vendored-source.sh`
makes it from a checkout, and `tools/offline-build-check.sh <rpm | deb>`, run as root where the build dependencies are
installed (a container started with `--cap-add=SYS_ADMIN`, as CI's offline jobs are), builds it in a network namespace of
its own (`unshare --net`), after proving the plain archive does not build there.

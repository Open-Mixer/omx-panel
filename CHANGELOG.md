<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!-- Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com> -->
# Changelog

## Unreleased

- 0.22.2: the memory test of 0.22.1 compares its peak with a control run of the same bundles with small files, so it also holds in an
  emulated arm64 build, whose memory counts the emulator. 0.22.1 has no arm64 packages; the program is the same.
- 0.22.1: describing one LV2 plugin no longer reads every installed bundle whole. `bundleOf` read the manifest and every plugin data file
  of each bundle on the search list until one named the plugin; on a Raspberry Pi of ~600 bundles, some with 4-5 MB preset files, it
  passed 1 GB and was killed, and the plugin had no panel. It now reads each bundle's manifest.ttl, takes the first that names the
  plugin and reads only that bundle's data files for that plugin (six bundles with 4.8 MB presets: 2.4 s and 740-860 MB before, 3 ms
  and 68 MB after). The answer is the same for every plugin; a bundle whose only broken file belongs to another plugin is now found.
- 0.22.0: a CLAP plugin whose id holds a `#` (Cardinal's `studio.kx.distrho.cardinal#fx`) no longer ends the pass. The identity
  codec cannot write an address for it, which threw out of `omx-panel-sync` and left every description unstored (exit 1 on each
  pass). That plugin is skipped, named with the codec's reason and counted as "skipped with an id that has no address"; the
  others are stored and the pass exits 0.
- 0.22.0: a drag counts from the point where the hand crossed the 10 px, not from the first place heard past them. A surface
  hears a pointer now and then, a browser once in a frame, so a quick hand lost far more than the 10 px: 64 px heard in one
  move left the value where it was, and a finger that went 52 px down and came back to 16 px moved it 36 px up. The way
  between two heard places is taken as straight. The JavaScript and the C reference both; the painted bars and the pinch
  take the finger's place as it is and are the same. The expected values of the five drags in
  `gestures/scripts.json` are worked again.
- 0.22.0: the JavaScript gesture reference no longer throws when one finger of a pinch is lifted and the other still moves.
  The finger left over changes nothing, as in the C reference.
- 0.22.0: the source of a CLAP plugin's entry leaves out the descriptor's word `scan`, the scanner that wrote the file. A
  newer scanner that reads the plugin alike makes no entry out of date, a person's edit included; one that reads it
  otherwise changes another word, and that does. A descriptor without the word keeps the source it has.
- 0.22.0: the descriptions store reads the contract once in a process (#65). An opening reads a contract file and compares a
  store file's words only when that file changed since the process last read it; before, every opening read both domains
  with their six catalogs for each store file, and plugin-hostd opens the store at every plugin it adds. A layer written, a
  package updated and an unknown word are found at the next opening, as before. The library's calls are the same.
- 0.22.0: a plugin's key is the one plugin-hostd and the qualification store use (#64): plugin-db's digest of a binary, made
  by its own function in the store's command, never the file's plain SHA-256. Before, no host found a description omx-panel
  had stored or shipped. The base is made again with it: omx-plugins 0.24.0, and 0.22.11, which the qualification base for
  arm64 was measured with, in its Fedora and Debian builds. An entry stored under the plain digest is brought under the
  key by the next pass: a description a person edited is moved with its values, one a machine made is made again. The pass
  no longer removes an edited description whose plugin is gone. New: `omx-panel-db digest` and `identify`, a fourth column
  in `omx-panel-db list` (`edited` or `derived`), `omx-panel base-inputs --build <dir>`. The build needs plugin-db's
  development package.
- 0.22.0: `omx-complement-sync` and `omx-modgui-sync` take `--only <bundle>` (#63), the word plugin-hostd starts them with
  for a plugin it has just met; before, both ended with a usage error and the work was left to the next whole pass.
  `omx-modgui-sync` does the work for that bundle alone. `omx-complement-sync` writes no replacing bundle then, as the pass
  writes none (0.21.3 below, #76), and removes ours for that bundle: a write there would take the plugin from the
  plugin-hostd that has just met it. `omx-panel complement --only` writes one, and takes a bundle's name too, not its path
  alone; no other bundle is written or removed, and no other bundle's data files are read.
- 0.22.0: `omx-panel-sync` does nothing when nothing changed (#62). It keeps a record of what its last pass read and compares
  the files' stamps first; before, every pass read every plugin again and started three programs of the store for each. Over
  ten plugins the second pass starts 6 programs in place of 93 and takes 0.24 s of processor time in place of 2.18 s. The
  first pass after this version is a whole one. Its counts now say `described` (derived and written by this pass) and
  `up to date` (held by a layer) apart. `omx-modgui-sync` compares a descriptor's content, not its time, so a scan that
  writes the same descriptors again draws nothing anew. `omx-panel-db places` needs no `--production`: without it, it names
  the files every other command would read.
- 0.21.3: plugin-hostd loads every plugin again that `omx-panel-sync` had taken from it (#75). The pass wrote bundles that
  replace an installed one, to carry the inferred port groups, and plugin-hostd refused every plugin in them with -509: 403
  of 736 on a PC. Two changes:
  - the pass writes no replacing bundle and removes those an earlier release wrote (`omx-complement-sync --remove`), so the
    installed bundles load again. **What you lose**: the inferred port groups in programs that read LV2 through lilv, such
    as Carla and jalv; plugins that declare their own groups keep them, and the console and the generated panels are as
    before. It comes back when plugin-hostd and plugin-qualification follow a plugin into the bundle that replaces its own
    (#76). `omx-complement-sync` run by hand still writes the bundles; the next pass removes them;
  - the upgrade from an earlier version removes the old bundles itself, so nothing is to be done by hand. An ordinary
    user's own, in `~/.lv2`, which no unit writes, go when that user runs `omx-panel-sync`;
  - `omx-complement-sync` names a library by the bundle's own link to it. Before, a bundle it wrote named the installed file
    by its absolute address, which plugin-hostd never pins.
- 0.21.2: the Debian package holds its own modules only. `make install` copied every module npm lists, and npm goes on into a
  linked package: on Debian it took all of `/usr/share/node_modules` with it, and lintian refused the package. The modules
  are named by `make runtime-modules`, which lists those of the tree itself. The rpm's files are those of 0.21.1.
- 0.21.1: a fix of the release alone. release.yml's proof links three packages (`make link-packaged`) and installed two of
  them, so it stopped at `no plugin-hostd-protocol` and nothing was built on GitHub. It installs
  `nodejs-plugin-hostd-protocol` too, and `test/linked-packages.test.mjs` holds every job that links to what it links.
- 0.21.0: omx-contract 0.32.0. `make contract-ratchet` runs its ratchet in the one-command form over the whole tree, internal
  functions included; the descriptions of LOOK_CODES write a placeholder as `<name>`, never in braces; the 9 gesture
  sentences GESTURES_WORDS gained are in the six catalogs (ca, de, es, fr, it, pt; a machine draft, a native check is owed).
- 0.21.0: the gate's `--known` goes from 104 to 79: `restated-words` of omx-contract 0.32.0 counts a list once however
  many items hold words of it. Every list named before is still named.
- 0.21.0: the descriptions store no longer crashes when memory runs out: the call is refused (`panel-store.unreadable`, "out of
  memory"), nothing is half written, and the same reader or writer answers once there is memory again. Before, a reader, a
  writer or a source hash wrote through NULL. `store/test/alloc-failure.test.mjs` fails every allocation of each call in turn.
- 0.20.1: `MODGUI_IMPORT_REFUSALS` is read from `SKIN_REFUSAL_CODES` instead of writing the ten codes a second time; the
  served panel domain (0.20.0) names them, and `restated-words` refused the copy.
- 0.20.1: a fix. When the store refuses before it has read the entry (a layer at another version), `omx-panel describe --store`
  gives the store's own refusal; on a busy machine it could say `spawnSync omx-panel-db EPIPE` instead.
- 0.20.1: fifteen more restatements go (119 to 104 under omx-contract 0.31.1's words; the gate's `--known` is 104): the
  address formats are plugin-db's PLUGIN_DB_ADDRESS_FORMATS (`vocabulary.addressFormats()`, read by `base`, `describe` and
  `describe-stored`); the gesture engine's widget rows are the panel domain's PANEL_STANDARD_WIDGETS at their codes
  (`renderer/src/gesture_rows.h`, rendered by `tools/gesture-words.mjs` beside `gesture_words.h`: a widget's row
  is its code of `omx-panel/codes.h`); a read-only travel is a level meter in a dimension the meter domain's
  measurements state a unit in (`vocabulary.meterDimensions()`); the gain-reduction bar's families are those whose roles
  hold a threshold (`GAIN_REDUCTION_FAMILIES`, from the role table); the EQ edge order is derived from `EQ_WORDS.edges`
  (each edge states `shelf`); the MOD GUI's drawn widgets are PANEL_WIDGETS less `auto`, its curve kinds the display kinds
  the graph words name; `schema/codes.json` says it is generated, as the render it is.
- The EQ band shapes are omx-contract's ONE list, PARAM_FILTER_RESPONSES of its param domain (owner ruling 2026-12-21,
  audit N3): `vocabulary.filterResponses()` reads it from the installed domain and `filterResponse(word)` refuses any other
  spelling by name. A band's `shape` and a band-type role's `shapes` are now spelled as the item spells them (`peaking`,
  `lowShelf`, `highShelf`, where they were `bell`, `lowshelf`, `highshelf`), which is the spelling omx-dsp's curve function
  reads from the same item. `meaning-infer.mjs` drops its hand `SHAPES` for `shapeWords()`, read from the item.
  `test/filter-responses.test.mjs` holds it, with the old spellings red.
- A filter-type label that names an all-pass and its order (`All-pass 1st`, `Allpass 2`) is `allpass1` or `allpass2`; it
  was `-`, so an all-pass band of omx-plugins' EQs was never a shape. One that names no order stays no shape.
- `omx-panel sync` and `omx-panel complement` hold one bundle at a time, never the installed set (#325): the sync
  describes a plugin as its bundle is read and keeps only its SHA-256 for the prune; the complement reads the manifests
  first (which plugin is declared where) and then each bundle whole, once, keeping only its hash for the removal loop.
  Holding every bundle was ~10 bytes of heap per TTL byte; on the Pi (~135 MB of plugin TTL on Zynthian's search list)
  both commands died `Reached heap limit` at the 524 MB heap `omx-panel-sync.service`'s `MemoryMax=1G` gives node, and
  the unit failed every pass. `plugin-in-several-bundles` now counts a declaration whose data files are refused, as
  lilv does. `test/sync-memory.test.mjs` runs both commands over a corpus of that shape in a capped heap.
- The default LV2 and CLAP search lists are plugin-hostd-protocol's, read from its domain `search-paths` (tools/search-paths.mjs)
  and written nowhere here (CSD-02): `LV2_DEFAULT_PATH` is `lv2DefaultPath()`, the lists gain the multiarch, `/usr/local` and
  `~/.lv2` folders the host searches, and omx-panel requires plugin-hostd-protocol-contract.
- A plugin's address (`clap:<path>#<id>`) is read and written by plugin-hostd-protocol's codec (its `./identity`
  export, linked from nodejs-plugin-hostd-protocol by `make link-packaged` and in the installed package): `panel-sync`
  percent-encodes the path it describes and `describe-plugin` opens the decoded file. The protocol's identity ratchet
  holds the tree (`test/identity-ratchet.test.mjs`).
- The meter words are omx-contract's ONE list (its meter domain, omx-contract 0.28.0; operator ruling 2026-12-04):
  `vocabulary.meterMeasurements()` reads METER_MEASUREMENTS from the installed domain and `levelMeasurements()` (in
  place of the hand `MEASUREMENTS`) is its words of the `level` kind, now with `rms`, `vu` and `ppm`. The MOD GUI's VU
  ballistics are one `tauMs` (300 ms) for every kind, not a map keyed by the kinds. `test/meter-words-restated.test.mjs`
  runs omx-contract's `restated-words` gate over the tree: green here, red on the two lists it held.
- One widget rule (contract audit CSD-05). The widget a control takes when its panel names none is `widgetOf` of
  `tools/panel-description.mjs` alone; `tools/modgui-gen.mjs` reads it, and its own `widgetOf`, `MAX_SELECTOR_STEPS` and
  `MAX_COUNT_VALUES` are gone. The integer branch the MOD GUI held is the rule's: a travel of step 1 with at most
  `PANEL_SELECTOR_MAX_STEPS` steps (16), or with no unit and at most `PANEL_SELECTOR_MAX_COUNT_VALUES` values (32), is a
  selector. The two thresholds are scalar items of the panel domain, which moves to 0.2.0. The MOD GUI draws what it drew;
  the description says selector (served `auto`) for such an integer where it said knob. `test/widget-one-rule.test.mjs`.
- 0.20.0: the n37 wave's one version raise: one widget rule (CSD-05), a plugin's address through plugin-hostd-protocol's
  codec (CSD-04), one search-path list (CSD-02) and the meter words from omx-contract's meter domain.
- 0.19.1: a fix. The store's refusal for a missing contract directory names the module `omx-contract-domain`, the one
  `libomx-contract-domain-devel` installs; a devel tag's release proof installs from the tag's own dependency set
  (`devel/<tag>-deps`), never production (#354).
- 0.19.0: the naming standard (omx-contract `docs/naming.md`), an incompatible change. The headers install under
  `include/omx-panel/`: `<omx-panel/codes.h>`, `<omx-panel/render.h>`, `<omx-panel/gesture.h>`, `<omx-panel/ui.h>`,
  `<omx-panel/window.h>` and `<omx-panel/db.h>`, each guarded by its path. The descriptions store is the panel db: the
  library `libomx-panel-db.so.0`, the pc file `omx-panel-db`, the command `omx-panel-db`, the packages `omx-panel-db`,
  `omx-panel-db-devel` and `omx-panel-db-base` (DEB `libomx-panel-db0`, `libomx-panel-db-dev`, `omx-panel-db`,
  `omx-panel-db-base`), which obsolete and provide (DEB: replace and break) the old names. The store builds against
  omx-contract's loader by its pc file `omx-contract-domain`, the renderer against `omx-dsp`; both read omx-contract
  0.29.0's headers under `<omx-contract/>`.

- `omx-panel skin --library nuxt <skin id>` renders a house skin's `nuxt` file into the console's token set (the skin
  id, the four axes and a flat `tokens` map), and `@openmixer/omx-panel/skin` exports it as `emitSkin(library, target)`
  (docs/looks-widget-library-and-skin.md section 12, the owner's ruling of 2026-11-28: one skin for the console and
  Zynthian). `schema/nuxt-skin.json` takes every colour role and the font of `schema/look-roles.json` by reference and
  declares 16 chrome tokens the role file leaves to the host: the ground, the meter track, the display's grid and the
  fader's slot, the cap's painted lines and the ten finish tokens of the knob, fader, button, switch and screw metal.
  `skins/vintage/nuxt.json` is the role file's defaults and the console's dark aluminium chrome, so the console's sheet
  generated from it is the sheet it had; `examples/house-skins/brass/nuxt.json` gives the brass demonstration skin its
  console half. A role under its floor is refused on the skin's own values, the knob's pointer on the skin's own metal
  (`checkRoles` measures a finish key a host values on that value). `test/skin-nuxt.test.mjs`.
- omx-modgui-sync runs with the runtime lilv alone (#293). python3-lilv's lilv.py opens `liblilv-0.so`, the name only
  the development package ships (Debian trixie 0.24.26, Fedora 45 0.28.0-3), so on a host without liblilv-dev or
  lilv-devel `import lilv` failed and the sync stopped at "python3-lilv is not installed". It now imports lilv with the
  runtime library's soname, `liblilv-0.so.0`, and the package depends on python3-lilv and liblilv-0-0 (RPM: lilv-libs),
  never on a -dev package. `test/modgui-sync.test.mjs` hides `liblilv-0.so` in a private mount namespace and runs it.
- `omx-panel skin --library tk <skin id>` renders a house skin's `tk` file into the Zynthian look preset zynthian-sys
  installs (`config/ui-looks/<skin id>.sh`): the title, the generated header, the pin it computes and one export per
  token in the order `schema/tk-skin.json` declares (docs/looks-widget-library-and-skin.md section 11, the owner's ask
  of 2026-11-28: Zynthian's look configurable like a skin). The declaration names 73 tokens: the 24 every skin carries
  and the 49 the Tk controller drawing reads, its seven colours and 42 geometry tokens. `skins/stock` and
  `skins/vintage` ship; `examples/house-skins/brass` is a second colour and geometry set. A skin missing a token,
  carrying an unknown one or a value off its type or range is refused by the token's name (`test/skin-tk.test.mjs`).
- A panel of seven sections or more is drawn as tall as its sections. The layout gave its per-section curve-row counts
  (ints) the one-byte-per-section array and the drawn flags the int one, so from the seventh section each count was read
  past its allocation: omx-reverb (seven sections) drew 8404 px tall, its De-ess section 21000 px below Duck, and a
  description of nine sections could hang the command. `renderer/test/many-sections.test.mjs` holds 1 to 16 one-knob
  sections to the same step.
- `omx-panel picture` draws a plugin's panel from its descriptor and declared panel alone into a PNG
  (`tools/panel-picture.mjs`, docs/renderer.md "A picture of a panel"): the served layout, every control at its declared
  default, drawn by `omx-panel-render`. The renderer tests' host side is the same function (`defaultState`), and
  `renderer/test/picture.test.mjs` holds the picture to the renderer's own drawing, the same bytes for one declaration
  and another picture for a changed one. omx-plugins draws its documentation pictures with it.
- The installed package is the node package its `package.json` describes (#272). `make install` copies `dist/` whole into
  `/usr/share/omx-panel`, but installed the source `package.json`, whose every export and bin named `./dist/...`, a path
  the RPM and the DEB never carried: a consumer that links `node_modules/@openmixer/omx-panel` to the installed tree
  (openmixer's server build) stopped at `Cannot find module @openmixer/omx-panel/store-entry`. The installed
  `package.json` (tools/installed-package-json.mjs) names the installed files, the same export names as the npm package;
  `test/installed-exports.test.mjs` runs `make install DESTDIR=...` and finds every export target and the bin there.
- **ABI break: the renderer's library is `libomx-panel-render.so.1`** (#240). The spectrum takes both taps and the console's
  modes: `omx_panel_view_set_spectrum(view, index, hz, pre_db, post_db, peak_db, n, mode, delta, db_min, db_max, grid_db)`,
  `mode` an `omx_panel_tap_mode_t` (`OMX_PANEL_TAP_PRE`, `OMX_PANEL_TAP_POST`, `OMX_PANEL_TAP_BOTH`), a tap the mode does not
  show NULL, `delta` (omx-dsp's wedges between the taps) only with both; it was `(view, index, hz, db, peak_db, n, db_min,
  db_max, grid_db)`. PRE is drawn as a dim reference line, POST filled; with the delta both are full-strength lines and
  nothing is filled. The soname moves from `.so.0` to `.so.1` and the symbol version from `OMX_PANEL_RENDER_0` to
  `OMX_PANEL_RENDER_1`; the DEB library package is `libomx-panel-render1` (was `libomx-panel-render0`), the RPM
  `omx-panel-render` carries the `.so.1`. No `.so.0` is kept: a surface that loads the `.so.0` or calls the old
  `set_spectrum` moves with this release.
- The knob pointer is read on the knob face it is carved into (#244). A floor's ground may be a key a finish sets
  (`--knob-face`) as well as a ground role, measured on that key in every finish of the console's pin;
  `--knob-pointer`'s floor is 3:1 on `--knob-face`, no longer on `--surface-3`, the page around the knob. The cream
  default clears it on the aluminium, graphite and black faces, and a host whose light page keeps the cream pointer is
  no longer refused.

- The documents omx-panel owns have types, rendered from one schema each (docs/shapes.md; omx-panel#52, the typed-contracts
  spec's lane S2): `shapes/gestures`, `gesture_io`, `look_role` and `code` as TypeScript interfaces
  (`@openmixer/omx-panel/shapes/<name>`) and Python `TypedDict`s with a `Literal` for the gesture words, inputs and widgets
  (`omx_panel.shapes.<name>`, the new package python3-omx-panel on RPM and DEB). omx-contract's own generators render them;
  the renders are committed and `make shapes-check` holds them. `test/host_reads.py` imports the words instead of reading
  the JSON. `test/shapes.test.mjs`.

- `describe` refuses an override family that is no word of `PANEL_FAMILIES` (#199, ruling Z1 of omx-contract#161):
  `panel.describe.family-unknown`, naming the plugin and the family, and the panel is `none`, as for a family the
  controls do not back. omx-contract's override schema takes any identifier as a family; the words are the panel
  domain's, read from it. The panel domain is 1.4.0.

- `@openmixer/omx-panel/store-entry` exports the store codec (`storedOf`, `entryOf`, `withStoredGroups`): a Node.js
  client of the descriptions store (section 5, "The doors": the console's server) reads an `omx-panel-store get --json`
  answer through the one `storedOf` and cuts it with `describeFromStored` (`./describe`), and keeps no copy of the codec.

- `omx-panel describe --stored <answer.json> --format <lv2|clap> [--skin <file>] [--remote <file>] [--pages [--per-page
  N]]` (#220): describe's output cut from a descriptions-store entry, for a client that is not Node.js (Zynthian's
  engine). The answer `omx-panel-store get --json` prints is read by `storedOf` and cut by `describeFromStored`: a
  derived entry prints byte for byte what `describe --descriptor` prints, an edited one prints the edit. It reads no
  descriptor, and `--layout` beside it is a usage error: an entry holds no layout, so the drawn view stays derived. A
  refused entry prints its code and exits 1.

- The descriptions store's base is built and packaged (#168, descriptions store lane 5): `omx-panel base --in
  base/inputs --out <file>` derives each input and `omx-panel-store build` writes the file reproducibly (key order,
  page size 4096, VACUUM, user_version last, renamed when whole; byte-identical across builds with the same SQLite).
  `built_from` is `base/BUILT_FROM`, substituted by `git archive`, else git's HEAD, else refused. The new noarch package
  `omx-panel-descriptions` holds `/usr/share/omx/panel/panel.sqlite`; `omx-panel-store` recommends it. The inputs are
  empty for now: an empty base is a base.

- The generators read the descriptions store and `omx-panel-sync` is the one pass (#167, descriptions store lane 4).
  `omx-complement-sync` writes the groups the store holds (each plugin's entry from `describe --plugin --store`),
  never an inference of a stored key; with no store, or no base, it infers as before and says so. `omx-panel-sync`
  stores each installed LV2 plugin's entry once, prunes the entries of plugins no longer installed from the layer it
  writes (`omx-panel-store list`), then runs `omx-complement-sync` and `omx-modgui-sync`; it never runs `systemctl`.
  `omx-panel-sync.service` replaces `omx-modgui-sync.service` and `omx-complement-sync.service` (and one drop-in their
  two) and is ENABLED by default where systemd exists; nothing depends on it. A complement bundle's marker names its
  groups, so a stored edit over the same TTL writes it again.

- `omx-panel describe --plugin <target> [--descriptor <file>] [--sha256 <hex>] --store` (#166, descriptions store
  lane 3): one plugin's entry in the descriptions store. The store is asked first and an entry any layer holds is
  printed, nothing written; else the description is derived over the port groups the LV2 complement infers for that one
  plugin (`verdictOf`, the function the complement runs per plugin), written to the layer of the effective uid and read
  back. `tools/store-entry.mjs` is the one codec between `describeStored` and the store (a CLAP id stored as its decimal
  text). `omx-panel-store rules` prints `OMX_PANEL_RULES_VERSION`.

- The renderer wears the look's style whole (#123): under the vintage style a panel is the MOD GUI's vintage face, pixel
  for pixel: the cream enclosure with its radius, the head plate, the screws, no section plates, the dark keys and
  screens, the lamp and each text in the look's own ink, beside the vintage knob. Every value is `looks[style]` of
  `look.json`, read by the face's rule (a token's first colour, a role in braces, `none` for a thing not drawn). A host
  that passes its own look with a `style` must set every token the face wears, or the renderer refuses it by the
  token's name; a look that names no style is drawn from the roles, as before. The console style's picture does not
  move. docs/renderer.md "What it draws"; `renderer/test/vintage-face.test.mjs`.

- The rules the JavaScript tools and the C renderer both apply are listed in docs/renderer.md ("The rules both languages
  apply", #76), each held by a vector both suites read: the visible columns, now with the drawn heads at a set count
  (`visible-columns.json` gains `count` entries), and the visibility rule (`test/fixtures/rules/visible-when.json`, new).

- The EQ band matrix (#97): a CLAP name that carries a second number beside its band's ("Band 3 Gain 2", "Band 3 2nd
  Order") joins its band, the band's number being the one position that varies across the controls of that shape; a grid
  where both vary is still `two-indices` (docs/group-model.md S3). A control only one band has ("Band 3 Drive") is paged
  after the matrix, never on a screen before the high-pass (P1). Edges named in another language are ruled to come from a
  descriptor word (S9), tracked by #205 and omx-contract#208.

- A choice's unit is the descriptor's (#68): `panelLayout` reads omx-contract's descriptor `choiceUnits` (a choice control's
  name to its unit), so the served description, the MOD GUI's curve and every host read the one unit the plugin declares.
  The panel block's `choiceUnits` is retired: `schema/panel.schema.json` drops its `$defs.choiceUnits`, and `panelLayout`
  refuses a `choiceUnits` option by name. A plugin that declared its slope's unit in its panel block declares it in its
  descriptor.

- The map table of `docs/modgui.md` ("The map: the console's vintage, element by element") is printed from
  `tools/look/console-map.json` by `tools/console-map-render.mjs` (#69), between two marker comments; `--check`,
  `make console-map` and `test/console-map-render.test.mjs` are red on a table that is not what the map gives. The first
  print found the `screw` row edited in the document and not in the map; the map now carries the document's cell.

- `omx_gesture_run` costs time in proportion to the script's length (#105): the events were read by indexing cJSON's
  list from its head once per event, so a script of 40000 wheel events cost 22.4 s where 5000 cost 0.11 s. They are now
  walked once: 0.26 s against 0.03 s, held by `renderer/test/gesture-c-cost.test.mjs` (eight times the events, at most
  sixteen times the time).

- The gesture refusal codes are in the one codes sheet (ruled omx-panel#106): each `GESTURE_*` name has its code word
  `panel.gesture.<kebab>`, declared once in the gestures domain (`const` the word, `x-name` the name), rendered into
  `schema/codes.json` and, from `contract.d/gestures/catalogs/<lang>.json`, into every `catalogs/<lang>.json`.
  `GESTURE_CODE_WORDS` (tools/gestures.mjs) maps a name to its word and a `GestureError` carries it as `word`; the
  reference and the C unit still answer the `GESTURE_*` name.

- The served matrix opens with its head row (docs/group-model.md L3, ruled omx-panel#121): a band's name and on/off head
  its column on the MOD GUI face and in the renderer, which refuses a head row that is not the first. A consumer that read
  the head row as the last (the console's processing view, Zynthian's builder) reads `rows[0]`. A parameter row whose cell
  holds another parameter carries `labels`, one per head (ruled omx-panel#122): an EQ edge's slope in the gain row is
  captioned Slope on every surface, never Gain.

- A face without a head (#94): `omx_panel_view_set_head(view, false)` (a new function of libomx-panel-render.so.0, a
  minor addition; the command's state file says `"head": false`) draws no head, the sections start at `pad` and the face
  is `sectionTop - pad` (36 px) shorter, so a host drawing one control per view gets the control, its label and its value.
  Held to a golden image of a one-control description at 1x and 2x.

- The kind of a scanned control is one rule, omx-panel's (`docs/control-kind.md`, #153): an enumeration is a choice,
  else lv2:toggled is a toggle, else a stepped control of exactly the two positions 0 and 1 is a toggle, else a travel
  with its scale. `tools/control-kind.mjs` (`@openmixer/omx-panel/control-kind`) is the rule and
  `schema/control-kind-vectors.json` with its schema the 28 vectors every reader is held to (both exported by name).
  The group inference's LV2 port reader and the group model over a descriptor apply it: an `lv2:integer` 0..1 port and
  a stepped 0..1 travel with no step were travels there and are toggles.

- The gesture parity scripts live in `fixtures/gestures/scripts.json`, the shipped fixtures, no longer under `test/`:
  the export `@openmixer/omx-panel/gestures/scripts.json` keeps its name and resolves to
  `dist/fixtures/gestures/scripts.json`, and a test refuses an export backed by a test path (#101). An installed reader
  finds them at `<datadir>/omx-panel/fixtures/gestures/scripts.json`.

- The renderer wears the look's style whole (#123): under the vintage style a panel is the MOD GUI's vintage face, pixel
  for pixel: the cream enclosure with its radius, the head plate, the screws, no section plates, the dark keys and
  screens, the lamp and each text in the look's own ink, beside the vintage knob. Every value is `looks[style]` of
  `look.json`, read by the face's rule (a token's first colour, a role in braces, `none` for a thing not drawn). A host
  that passes its own look with a `style` must set every token the face wears, or the renderer refuses it by the
  token's name; a look that names no style is drawn from the roles, as before. The console style's picture does not
  move. docs/renderer.md "What it draws"; `renderer/test/vintage-face.test.mjs`.

- A meter's clip lamp and its unheld caption (#13). A meter of the band whose description says `clip: true` wears a lamp at its
  frame's top right, lit by omx-dsp's clip word (`omx_meter_view_clip`, kept lit until `omx_meter_view_clip_clear`) and held to
  omx-dsp's clip vector; a meter without one never lights. New C API beside `omx_panel_view_set_meter`:
  `omx_panel_view_set_clip`, `omx_panel_view_clear_clip`, `omx_panel_view_meter_clip`; the command's meter readings take
  `clip` and `clear`. An unheld meter's caption says so. The MOD GUI's frames and face draw the same lamp and caption, and
  `meter-surfaces` measures the lamp on the renderer, the MOD GUI in Chromium and Tk. The four meters goldens carry the lamp.
- The vintage look's needle dials wear the clip lamp (#218). Vintage, the MOD GUI's default, hides the meter frames and shows
  the dials, so the frame's lamp was never seen there: a dial whose meter has a clip word now wears a period peak lamp in its
  top right corner, a round jewel in a dark ring, dark as the look's unlit lamp (`--led-off`) and lit the meter red by the same
  `omx-clip-lit` class while the clip word is; a dial whose meter has none wears no lamp. `meter-surfaces --look vintage` (a
  second step of CI's job) holds each dial's lamp to the renderer's, lit or dark at every tick, its edges within 1 px of its
  place. No golden moves: the renderer and the face draw frames in every look.
- The words a surface draws of its own have keys: the panel domain's `PANEL_LABELS` (domain 1.3.0) holds `Meters`, `More`,
  `unheld` and `Gain reduction` with their keys (`panel.label.*`), rendered into `schema/codes.json` and the six catalogs, and a
  layout and a description serve them in `words`. The renderer, the MOD GUI, the skin package and the layout spell none of them.

- 0.18.0: the wave's one version raise (Wave devel-wave-2026-12-07-n36, one train: Open-Mixer/omx-panel #339).

- 0.16.2: the units a control can serve are read from `PARAM_UNITS_CLAP_ENCODED` of omx-contract's param domain;
  omx-contract 3.22.0 no longer installs `param-contract.json` (#256). The role table names 3.22.0's ids: `coef`,
  `dBPerOct` and `dBPerS` (it named `x`, `dB-oct` and `dB-s`). A descriptor's unit is read by its symbol, as before; `x`
  is no symbol of 3.22.0, so a control that states it takes no role. The dependency on
  `omx-contract-data` states no version (no hand-kept floor).
- The page cut has no screen of zero visible items: a page whose every slot is blank (on the Easy pages, hidden by the
  values, empty cells, a declared page naming none) is not cut (#175). A repeated-group instance longer than the page
  keeps its first `perPage` places as its screen, and each place past them is a row of the aligned matrix, after the
  instances (`Bands: Type`, `Bands: Type 2`), never a continuation of one instance. At 4 slots omx-eq8 is 14 screens (was
  20 since 4f588e4, #96) and the Calf multiband compressor 6 (was 9, one empty). `OMX_PANEL_RULES_VERSION` is 3 (2 is #149's display axis).

- The `utility` panel family's content (omx-contract's `PANEL_FAMILIES`, 3.19), the family of a trim, a width control, a
  balancer or a clipper: the role table gives it `gain`, `width`, `pseudo`, `pseudo_time`, `bass_mono`, `bass_mono_freq`,
  `amount`, `range`, `drive`, `ceiling` and `softness` (one per control omx-trim, omx-width, omx-balancer and omx-clipper
  declare whose unit a token serves; the balancer's dB/s speed and dB/oct slope have none), `gain`, `width`, `amount` or
  `drive` as the one required role, and an Easy row. A utility is declared, never inferred. The packaging floors move to
  omx-contract 3.19.1, the release that carries the word, with no ceiling.

- Tiers and edge bands: a control's `tier` (`panel.tiers`, easy or advanced, default advanced; the `modgui-tier` setting, `--tier`, `$OMX_MODGUI_TIER`, default advanced; Easy draws only the easy controls) and a section's `edges` (an EQ's first band is the plugin's HPF, its last the LPF; the curve carries their roll-off). Declared in `schema/panel.schema.json`.

- The MOD GUI stylesheet is held to the installed look: `test/modgui-stylesheet-is-the-look.test.mjs` generates the default (vintage) stylesheet and requires every colour in it to be one `tools/look.json` holds, and the vintage values (accent, border, curve stroke, enclosure, keys) to be in it. The `console` and `3d` looks' curve line is the `--curve-stroke` role, as the renderer draws it. The matrix layout of the MOD GUI is the served group-model matrix, with a come-up-hidden column taking no room.

- The MOD GUI has three looks, the `modgui-look` setting (values `vintage`, `console`, `3d`; default `vintage`;
  `omx-panel modgui --look <name>`, else `$OMX_MODGUI_LOOK`; an unknown look is refused by name, exit 2). Declared once in
  `schema/modgui-looks.json` and emitted into `tools/look.json`. `vintage` is the owner's reference (cream enclosure, dark label
  plate, black knobs with a white pointer, red bypass LED, chrome footswitch, recessed screens in the console's own lit glass:
  its four tokens are the console's tokens.css at one pinned commit, `tools/look/console-vintage.json`, checked by
  `tools/look-pin.mjs --check`); `console` is the flat look; `3d` adds depth (gradient and bevel body, recessed sections, keycap
  switches with a pressed state). Every control but a selector gets a scribble strip bound to its port. The vintage and 3d knob
  film strips are one SVG each (`tools/look/knob-*.svg`), painted by `tools/svg-knob.mjs`. `tools/look-contrast.mjs` lists
  the contrast of every text pair. The console look is no longer byte for byte what it was (the scribble strip).

- The gesture reference is C. `renderer/src/gesture.c`, built into `libomx-panel-render`, is the one implementation of the
  gesture vocabulary of `docs/panel-gestures.md`; `renderer/include/omx_panel_gesture.h` (installed with the -devel
  package) exports `omx_gesture_open`, `omx_gesture_run` and `omx_gesture_close`: a control and a script of events in as JSON,
  the answer `tools/gestures.mjs` gives out as JSON, so one call shape serves every runtime. `input.c` now holds only the
  renderer's mapping of controls onto targets and calls the unit for the arithmetic. The 20 shipped scripts, 117 rules and
  4500 seeded random scripts give the same answers from C and from `tools/gestures.mjs`; the ABI is
  `renderer/abi/omx_panel_gesture.abi`. `tools/gestures.mjs` keeps its arithmetic and stays the
  JavaScript reference until its wasm loader lands; it gains `validateInput` only. `schema/gestures.json` now declares every
  refusal code with its sentence (`codes`), including `GESTURE_BAD_INPUT`, which both references answer, in the same words, to
  input neither can read. An integer travel now rounds as `Math.round` does, exactly, where the renderer rounded a negative half
  away from zero, and a wheel's notch count is a number, not an int32.
- The gesture parity scripts are exported by name: `@openmixer/omx-panel/gestures/scripts.json` resolves to
  `dist/test/fixtures/gestures/scripts.json`, the file the installed tree already carries, so the console reads the
  same scripts as the Zynthian UI without a path into `dist/`.
- The look is the vintage look, and `tools/look.json` is the one public source of its tokens. The role defaults of
  `schema/look-roles.json` move from the dark, cyan, modern look to the console's default: dark, orange accent
  (`--accent` `#e8732c`), aluminium, vintage (`--glass` `#05070a`). The package carries the file as
  `dist/tools/look.json`, now exported as `@openmixer/omx-panel/look.json`, and installs it as
  `/usr/share/omx-panel/tools/look.json`; its readers are the MOD GUI generator, the renderer, the Zynthian UI and its
  pixel test, and the console's check of its own `tokens.css`.
  Two new roles, each one drawing, neither drawn in `--accent` any more: `--knob-pointer` (a knob's pointer, the
  console's cream `#f4efe2`) and `--curve-stroke` (the line of an `eq_response`, a `transfer_curve` or a
  `time_response` display; the accent's value at this look). The renderer and the MOD GUI generator draw both from
  the roles. A look that lacks either is refused by the role's name, as for every role; nothing stands in for a
  missing role. A host that passes its own look (`look.json` in the renderer's data directory, a console theme, a
  Zynthian palette) must now value both, or the renderer refuses it.
  Every MOD GUI image, stylesheet and golden image moves with the look. The knob is still drawn flat: its metal face,
  rim and relief are not in this change. docs/modgui.md "The look"; `test/look-roles.test.mjs`,
  `renderer/test/look-roles.test.mjs`, `test/packaging.test.mjs`.

- An EQ's band matrix on every screen (the owner's rule: the high-pass the first band, the low-pass the last, the bands
  between in their number order, aligned; the audio order untouched). The group model reads a descriptor of any origin:
  one a scan wrote states no `symbol`, the model read none of its controls, and a host, which draws from a scan, got
  omx-eq8 as the sections HPF, LPF, Band 1 .. Band 8 with no matrix. Its controls are now keyed as the layout keys them;
  a CLAP scan's instance number is read from the parameter's name and its 0..1 whole-number travel is a toggle. The page
  cut keeps every instance's places: a place an instance has no control at (an empty cell, or a control the Easy pages
  took) is a blank slot, so slot k is the same parameter on every band's screen. A surface that pages an EQ sees one more
  screen for a band whose gain is an Easy control where the band no longer fits its width (omx-eq8 at 4 slots).
  docs/group-model.md, L7 and P1; `test/eq-band-matrix.test.mjs`.

- 0.16.1: the v0.16.0 release run built no package. rpmbuild's %check runs `make test` in the release tarball, which has no .git, and the guard against plugin-hostd's LV2 table ran `git grep`; it now reads the files itself (#207). The deb build's installed tools check ran the staged lv2-complement, modgui-gen and modgui-import, which refused to load: a build host has no omx-panel-contract installed. `tools/installed-tools-check.sh` now takes the build's staged contract directory as a second argument, and debian/rules and %check pass it (#208). Floors unchanged.

- 0.17.5: `omx-panel skin --library nuxt` renders a house skin's `nuxt` file into the console's token set, exported as `emitSkin` of `@openmixer/omx-panel/skin`: one skin for the console and Zynthian (#310). `schema/nuxt-skin.json` takes the roles and font of `look-roles.json` by reference and declares 16 chrome tokens; `skins/vintage` and the brass example carry a `nuxt.json`, and the example skins ship in `dist/`. `checkRoles` measures a finish key a host values on that value. Floors unchanged.

- 0.17.6: a panel with room grows its widgets up to `fill.maxScale`, and a tall panel flows its sections into columns (#309); the look domain, `omx-panel look check`, the house skins default, vintage and 3d, and the styles the tk preset and the nuxt set carry (#288), the installed `look check` reading the look domain from the contract directory. Floors unchanged.

- 0.17.7: docs only: Open-Mixer and OpenMixer throughout, and the latest changes documented (#292); `docs/panel-layout.md` cross-references the order display a chain plugin's position parameters need (#318). Floors unchanged.

- 0.17.4: a page is named by the plugin's declared section and group labels (Gate, Gate 2/3, EQ: EQ 1; a page of several
  groups by its first and last group), declared pages run on as one numbered run, and the plugin's own declared Easy page
  is the one Easy page (#296, #298). The names move describe's output for the same input, so the derivation's rules are
  version 6 and a derived entry stored at rules 5 is derived again. The deb recommends python3-lilv again, as the RPM does; Debian is trixie only.

- 0.17.3: a served panel's display kind is the number omx-clap-scan prints (omx-clap-core keeps no panel words), read as its `PANEL_DISPLAY_KINDS` word and a display source as its `PANEL_DISPLAY_SOURCES` word (#286); a number the item lacks is refused by name. describe refused every family display of the omx-plugins 0.21.1 CLAPs (`a family display of kind 1 has no section graph here`), so the Pi drew no curve. omx-panel-descriptions carries a prebuilt base for the 34 omx-plugins in both formats, LV2 and CLAP; omx-panel sync lists CLAP plugins, and its pass runs on `omx-panel-sync.path` and `omx-panel-sync.timer` of its own (#284). Floors unchanged.

- 0.17.2: the installed `package.json` names the installed tree (#272): every export target and the bin exist after `make install`, so a consumer linking `node_modules/@openmixer/omx-panel` to `/usr/share/omx-panel` resolves `@openmixer/omx-panel/store-entry`. Floors unchanged.

- 0.17.1: the RPMs are built for Fedora aarch64 as well as x86_64 (the release matrix is Open-Mixer/.github's shared releases and architectures, with no list of this repository's own), published by the devel release of the full matrix with every change merged to devel since 0.17.0. Floors are generated at build from the versions the build root installed.

- 0.17.0: chain 3's release, delivered with omx-contract 3.22.0 and omx-dsp 0.34.1 and floored at them (floors only, no ceiling): omx-contract, omx-contract-data, omx-contract-devel and libomx-domain-devel >= 3.22.0, omx-dsp-wasm >= 0.34.1. V23d P2: a unit is served when omx-contract's PARAM_UNITS_CLAP_ENCODED holds its id; the #170 consumers, `coef` the plain multiplier in the role table. The MOD GUI generator sends omx-dsp's curve the standard unit ids themselves (`Hz`, `dB`, `percent`; a filter slope's `dBPerOct` as `dB`), the words omx-dsp 0.34.1's curve takes (omx-dsp#122), where it sent a lower-case copy 0.34.1 refuses. The npm range on `@openmixer/omx-contract` and `@openmixer/omx-dsp` stays at the published 3.20.2 and 0.33.0 until this delivery is on npm.

- 0.17.0: C2 and chain 3's content, delivered with omx-contract 3.22.0 and omx-dsp 0.34.1 and floored at them (floors only, no ceiling): omx-contract, omx-contract-data, omx-contract-devel and libomx-domain-devel >= 3.22.0, omx-dsp-wasm >= 0.34.1. A descriptor's unit is a `PARAM_UNITS` id (`percent`, `none`, `dBPerOct`, `dBPerS`), never its display spelling: `tools/vocabulary.mjs` keys the standard units by id, `unitIdOf` accepts only an id, `unitSymbolOf` gives the `x-symbol` a person sees, and `noUnitId` (the id whose symbol is empty, read from the contract) is the unit of a toggle or a choice. The role table's slope and speed units are `dBPerOct` and `dBPerS`. A face shows the symbol: the MOD GUI scribble's `data-unit` and value text, the meter caption the renderer draws and describe's `unitText` (`percent` shows `%`); `none` counts as no stated unit, as `""` did. The MOD GUI generator sends omx-dsp's curve the standard unit ids themselves (`Hz`, `dB`, `percent`; a filter slope's `dBPerOct` as `dB`), the words omx-dsp 0.34.1's curve takes (omx-dsp#122), where it sent a lower-case copy 0.34.1 refuses. From chain 3: V23d P2, a unit is served when omx-contract's `PARAM_UNITS_CLAP_ENCODED` holds its id; the #170 consumers, `coef` is the plain multiplier in the role table. The npm range on `@openmixer/omx-contract` and `@openmixer/omx-dsp` stays at the published 3.20.2 and 0.33.0 until this delivery is on npm (Open-Mixer/plugin-hostd#215).

- 0.16.0: the sorting pass (V1, V2, V3, V4, V22 and V23d), delivered with omx-contract 3.21.0, omx-dsp 0.34.0, plugin-db 0.5.0 and plugin-hostd 0.21.0, and floored at them (floors only, no ceiling): omx-contract, omx-contract-data, omx-contract-devel and libomx-domain-devel >= 3.21.0, omx-dsp-wasm and omx-dsp-devel >= 0.34.0, plugin-db-contract >= 0.5.0, plugin-hostd >= 0.21.0 (recommended). Units: dB/oct and dB/s are served, the vendor-block codes omx-contract 3.21.0's sheet gives dbPerOct and dbPerS (clap#163), beside dBTP and LU; the utility family gains the roles `speed` and `slope`, so omx-balancer's four controls all take a role. The npm range on `@openmixer/omx-contract` and `@openmixer/omx-dsp` stays at the published 3.20.2 and 0.33.0 until this delivery is on npm.

- 0.15.1: the installed tools resolve `@openmixer/omx-contract`: 0.15.0's tools import `@openmixer/omx-contract/entry` (isMain, #143) but the package linked only omx-dsp, so `node /usr/share/omx-panel/tools/modgui-gen.mjs` died with `ERR_MODULE_NOT_FOUND`. `node_modules/@openmixer/omx-contract` now links the omx-contract package's `/usr/lib/omx-contract`, omx-panel requires `omx-contract >= 3.20.2` (rpm Requires, deb Depends, a floor only), and `tools/installed-tools-check.sh` loads every installed tool and runs the installed modgui-gen in %check, debian/rules, debian/tests and the CI runtime install.

- 0.15.0: the first release with Debian trixie arm64 packages (0.14.0 was rpm-only) and Fedora 45 only (Fedora 44 is dropped, #148); built against omx-contract >= 3.20.2, floors unchanged otherwise. This release carries: the vintage knob drawn by the renderer from the look's `knob-vintage` scene, the scene reader and the C raster painting the bytes of the JS painter (#124, #125), with a static-layer cache (#132, 5 ms to 0.33 ms for a 64 px knob on a Pi 5); the panel domain at 1.1.0, whose x-since is the version of the domain that added each item (#134, omx-contract#123); the descriptions store core (#138: `libomx-panel-store` and its command, the three-layer panel.sqlite reader), packaged: `omx-panel-store` (libomx-panel-store.so.0, the command omx-panel-store and its page) and `omx-panel-store-devel` (the .so link, `<omx-panel/omx_panel_store.h>`, `omx-panel-store.pc`, the DDL as /usr/share/omx-panel-store/panel.sql) in the RPM; `libomx-panel-store0`, `libomx-panel-store-dev` and `omx-panel-store` (the command) in the DEB; built against SQLite >= 3.38.0; the base panel.sqlite (omx-panel-descriptions) and the Python door are not in this release; the generated GUIs shipped key-gated for a known plugin set (#141, spec); the tools decide run-not-imported with omx-contract's isMain, so a bin run through a symlink runs (#143); the README install for Fedora 45 and trixie arm64 (#142); and the docs (#133 #136 #137 #139).

- 0.14.0: built against omx-contract >= 3.20.0, omx-dsp >= 0.32.3, omx-dsp-wasm >= 0.33.0 and plugin-hostd-contract >= 0.20.7,
  floors only with no ceiling on our packages (#113). This release carries: the panel domain shipped alone in
  `omx-panel-contract` (#102, #119); the MOD GUI generator reading curves through omx-dsp-wasm's async `loadCurve`, linked,
  not copied (#128, #109); three MOD GUI looks (#58) and the vintage look roles (#98); the utility panel family (#107); the
  group model on every surface and its renderer matrix (#63, #64, #92, #96); the gesture C reference in
  libomx-panel-render and the exported gesture scripts (#104, #100, #88); schema addresses under openmixer.org (#110); a
  contract directory's links followed (#95); the packaging dependency checks and the release proof (#115, #117, #129).

- 0.13.8: built against omx-contract >= 3.18.0 and plugin-hostd >= 0.20.7, every floor its newest version, served or released before it in the same pass, with its ceiling (D30).
  This release also carries: the spectrum layer, drawn by the renderer on the console analyser's axes (built against
  omx-dsp >= 0.32.3 and below 0.33); the `time_response` display kind and describe reading a plugin's served panel as the
  declared form (both below); and fixes: the commit-msg hook takes the current stub from the checker's release line,
  artifact retention is explicit (30 days on a tag, 2 otherwise), the Makefile names the shared checks' checkout through
  OPENMIXER_DOTGITHUB, the renderer tests remove their scratch directories and read readelf in the C locale, debian/control
  floors libomx-contract-dev as the spec floors omx-contract-devel, and the omx-eq8 fixture matches the installed file
  apart from its version lines.
- The `time_response` display kind (ruling 6, the lost FX graphics; the processing-view spec, amendment 2026-09-16h): a delay
  section's `delay-taps` and a reverb section's `decay-envelope` are one display kind, x time in ms from 0 to the content's
  end, y level in dB with the floor at -60, drawn by the renderer from what the host sets: the envelope as the display's curve
  (`omx_panel_view_set_curve`) and the stems as `omx_panel_view_set_stems` (one per tap: time, level, shade, leg letter), each
  array when present. The closed forms of the delay and reverb families name it, the served panel reads it back to the family's
  graph word, the skin schema lists it. `describe` refuses a graph word that names no display kind by name: it used to drop the
  display in silence, which is how the reverb's picture went missing. omx-plugins' omx-reverb joins the fixtures.

- 0.13.8: describe given a plugin's own panel takes each parameter's role from the panel's declaration in place of a
  scan's `unknown` meaning (#43: on the Pi, omx-comp 0.19.3's panel over plugin-hostd's scan descriptor answered family
  `none`, `panel.describe.family-not-backed`, and the console drew knobs alone). A declared panel's roles back its
  family; a control the panel binds to a role serves the role's meaning where the descriptor states none; a meaning the
  descriptor does state still has to agree with the role, or the role is named and not bound
  (`panel.describe.role-dropped`). `--panel` also reads the panel a plugin serves, `org.openmixer.panel-description/1` as
  omx-clap-scan --json prints it and plugin-hostd-probe panel copies it (`tools/panel-served.mjs`): its tables name
  parameters by id, and are read as the declared form over the descriptor's keys; plugin-hostd stays a host that copies
  bytes.
- 0.13.7: the DEBs build again. 0.13.6's failed lintian --fail-on warning (script-not-executable): tools/gesture-words.mjs ships as a command now, executable, its declaration without the shebang, and the build refuses a shipped module with a shebang that is not a listed command.
- 0.13.6: a host that is not JavaScript reads the gesture word names through the library (`omx_panel_word_name`,
  generated from schema/gestures.json) and the compare format, slots and ring bound through `omx-panel compare describe`
  (#23); one language pack per listed language (ca, es, fr, de, it, pt), each owning its catalog.
- 0.13.4 was tagged without a version bump and never released: its tag is empty, and nothing was published under
  it.
- 0.13.5: describe serves a plugin's path and text parameters (#17): an LV2 patch:writable lv2:Parameter of range atom:Path or
  atom:String is a `params` entry of kind `path` or `text` and a control of the last section, never on a page; a plugin
  whose only parameters are paths or texts has a panel; a patch parameter of another range is refused by
  `panel.describe.param-unserved`. LSP Impulse Reverb's four impulse files, LSP Matcher's files and link name and
  zeroconvolv's impulse response are the proofs.
- 0.13.3: describe leaves a control meaning `bypass` to the header: a derived panel does not draw it as a control and its
  fingerprint does not count it; the param is still served. EQ10Q's `eq*qm` toggle `bypass`, which plugin-qualify's
  scan gives that meaning (plugin-qualify#27), was drawn a second time.
- 0.13.3: the meaning each panel role plays comes from the `roleMeanings` items the installed packages declare
  (omx-contract 3.13.0's kind; omx-plugins-contract 0.19.3 installs omx-plugins'), no list of omx-panel's own; a role no
  package declares plays none, one declared twice is refused. A level meter of the descriptor's `meters[]` is the
  transfer curve's operating point without a `measurement`, as plugin-hostd 0.20.3 describes `clap.meters/1` meters.
- 0.13.3: `tools/modgui-test.sh` and `tools/modgui-gen.mjs` fail with the reason when the panel layout cannot be read (plugin-hostd's
  LV2 table not installed): both read that as "no meters", so the generator wrote a MOD GUI without its meter frames and
  the test passed it (#11).
- 0.13.2: `tools/modgui-test.sh` holds each meter frame the generator draws to the description's symbol, range and unit,
  with no port role, and counts it; a MOD GUI with meters failed 0.13.1's test with more rows drawn than declared.
- 0.13.1: the package metadata names Open-Mixer/omx-panel (repository, homepage, bugs), so npm accepts the package
  its provenance names; 0.13.0 was refused for naming the old organisation.
- The renderer is also a shared library, `libomx-panel-render.so.0`, exporting only the header's functions, for a surface
  that loads it at run time (Zynthian's Tk panel).
- `omx-panel describe --layout` prints the layout the description was derived from, the family's displays included: what the
  renderer draws, so a host draws exactly what it describes.
- The family rule reads a CLAP feature a scan spells by its macro (`CLAP_PLUGIN_FEATURE_EQUALIZER`) as the feature it stands
  for (`equalizer`): a scanned CLAP EQ or compressor had no candidate family.
- An EQ band whose frequency and gain the descriptor's words name gets the Q, the type (with its shapes) and the switch the
  words leave unnamed from the band inference, at the words' index: an LV2 port states no Q, so a scanned LV2 EQ had a curve
  plugin-hostd could not draw.
- The band inference keys a CLAP parameter by its name: its id is a number and says nothing of its band, so a scanned CLAP
  EQ (`Band 1 Frequency`, `Band 1 Gain`) had no band.
- describe reads the descriptor's `meters` word: each meter is a meter control with its kind, measurement, unit, range,
  channels, symbol, held and clip. A dynamics family's gain reduction is its section's `gain_reduction_bar`; the transfer
  curve's operating point reads the input and output level meters. A foreign read-only level control stays a meter with no
  measurement. A meter whose name is phantom, pad or head-amp state is refused by code (`panel.describe.meter-refused`). The meters
  stay out of the canonical form and the fingerprint.
- `rms`, `vu` and `ppm` are no longer measurements.
- The renderer draws the meters: a bar and a peak marker over the description's range (`omx_panel_view_set_meter`); the marker
  is omx-dsp's view law (`omx_meter_view_step`), falling by elapsed time at 18 dB/s.
- The MOD GUI face draws each meter as a static frame with its range; there is no live meter. The meter frame's style is
  written whenever a meter stands, with or without a curve.
- The MOD GUI's pedal rim is an inset shadow: its border had set every box of the template 1 px right and down of the raster.
- The renderer build needs omx-dsp-devel >= 0.32.0 and < 0.33 (`pkg-config omxdsp`).
- `renderer/test/meter-surfaces.mjs` measures one recorded stream on the renderer, in Chromium and in Tk.

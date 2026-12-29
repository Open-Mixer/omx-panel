<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!-- Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com> -->
# The LV2 complement: a replacing bundle with the inferred port groups

`tools/group-infer.mjs` ([group-inference.md](group-inference.md)) infers the port groups an LV2 plugin lacks.
`tools/lv2-complement.mjs` (`omx-panel complement`, run at install time by `omx-complement-sync`) carries them to
the programs that read plugins through lilv, the Zynthian touchscreen's jalv first. It runs by hand only: the one pass,
`omx-panel-sync`, writes none of these bundles and removes ours ([The one pass writes none](#the-one-pass-writes-none)).

```
omx-panel complement --out <dir> [--lv2-path <a:b:...>] [--state <dir>] [--only <bundle.lv2>]... [--remove] [--dry-run | --check] [--verbose]
omx-complement-sync [--dry-run] [--verbose] | [--dry-run] --only <bundle.lv2>... | --remove [--dry-run] | --check
```

`omx-panel complement --only` is one bundle's run. A name is looked for in every folder of the search list, a path is taken
as it is. Of the other bundles it lists the folders, and searches each `manifest.ttl` for the last word of the named
bundle's plugin URIs, as text: only one that has it can declare the same plugin, which is refused as in a run over all of
them, and only that one is parsed. What it leaves for the bundle named is what a run over all of them leaves.

`omx-complement-sync --only` writes none. `plugin-hostd` starts `omx-complement-sync --only foo.lv2` (then
`omx-modgui-sync` with the same words) for a plugin it has just met and is about to load, and would refuse it in a
replacing bundle written at that moment. So it removes ours for that bundle, if there is one, and ends well.

## Why a replacing bundle

A second bundle that only adds `pg:group` to a plugin cannot work: a plugin's ports are blank nodes, local to the file
that states them, so another file has nothing to attach a group to. What lilv does offer is its duplicate rule: a
bundle that declares a plugin already loaded **replaces** it when its `lv2:minorVersion`/`lv2:microVersion` is newer,
and is dropped when it is equal or older (lilv `world.c`, `lilv_world_load_bundle`; the order of the search list does
not change which bundle wins, it is a comparison; it changes what the load costs, [below](#the-search-order-the-same-result-not-the-same-cost)). lilv reads a version only when both values are stated, with `atoi`; otherwise it is
0.0.

lilv drops the **whole** old bundle when one of its plugins is replaced ("Dropping old bundle"): replacing MDA's
RezFilter alone left one of MDA's 36 plugins listed. So the unit the writer works on is the installed bundle, not the
plugin. For a bundle with one plugin to group it writes a bundle that restates every plugin of it, each one bumped;
the groups go to the grouped plugins only, the others are restated unchanged.

## What is written

### The name

`omx-complement-<name>.lv2`, `<name>` the bundle's basename without `.lv2`, characters outside `A-Za-z0-9._-`
replaced by `_`. When another installed bundle would take the same name (one basename in two folders of the search
list, or basenames that differ only in the characters replaced), every bundle sharing it is named
`omx-complement-<name>-<hash>.lv2` instead, `<hash>` the first eight hex digits of the SHA-256 of the installed
bundle's absolute path. The hash depends on the path alone, so the name is stable between runs, and both bundles are
written: a name of ours that collides is our naming problem, never a reason to refuse a plugin. The marker names the
installed bundle, so the stale-bundle removal below is exact on the derived name. A bundle whose basename is alone
keeps the plain name; when a second bundle of that basename appears (or the other goes), the plain and the derived
names are swapped by the ordinary removal of the bundle of ours that is no longer wanted.

For an installed bundle `<dir>/<name>.lv2` holding at least one plugin whose verdict is `grouped`, the bundle
`<out>/omx-complement-<name>.lv2` holds:

- **every TTL file lilv reads for it**, restated: `manifest.ttl` and each file a plugin's `rdfs:seeAlso` names there
  (what lilv's `load_plugin_model` reads). Each file is parsed by `tools/turtle-read.mjs` and written back statement
  for statement: every IRI as the reader resolved it (absolute, but for the two below), every literal with its own lexical form and datatype
  or language (`+30`, `0.0`, `1e-05` stay as written; a number is written as a number only when the reader would read
  it back as the same lexical form and type), every blank node under a label prefixed by its file (`_:f1_b12`): lilv
  keeps each file's blank nodes apart, a tool that reads all the files into one graph (sord_validate) does not.
  Nothing is retyped and nothing is left out; comments are not statements and are not carried.
- **`rdfs:seeAlso` pointing at the restated files** (written relative, `<plugin.ttl>`), so lilv reads ours; any other
  `rdfs:seeAlso` (a preset, a UI) still names the installed file.
- **`lv2:binary` by its name in the bundle**: a library of the installed bundle is named relative (`<plugin.so>`), so
  the written bundle names its own link to that library. A host that pins its plugins takes no other name:
  plugin-hostd refuses a library named outside the bundle it loads (its `docs/threat-model.md`), and the installed
  library's absolute `file:` IRI is such a name. A library the plugin itself keeps outside its bundle keeps the IRI
  the reader resolved. Every other entry of the installed bundle (the library, presets, a MOD GUI, resources) is
  linked in by a symbolic link, because lilv hands a plugin its bundle path (ours now) and some plugins read their
  own files from there.
- **the version**: each plugin's `lv2:minorVersion` and `lv2:microVersion` statements are dropped and `manifest.ttl`
  states `lv2:minorVersion` = the installed value (0 when none) and `lv2:microVersion` = the installed value + 1 (1
  when none). A plugin stating only a minor version (lilv reads 0.0) keeps its minor.
- **the groups**: for each group of the verdict, a node `<#<plugin>-<symbol>>` in the file that states the plugin's
  ports, typed `pg:Group`, with `lv2:symbol`, `lv2:name` and `lv2:displayPriority`, and `pg:group` on each of its
  ports, found by `lv2:symbol` in that file. A group the plugin states itself (rule 1) keeps its own node: only what
  that node lacks of `lv2:symbol`, `lv2:name` and `lv2:displayPriority` is added, and a port that already carries a
  `pg:group` keeps it. A generated node never merges into one already there: `<#<plugin>-<symbol>>` is resolved as the
  Turtle reader resolves it, against the installed file (what the plugin's own `<#…>` of that fragment means) and
  against the written file at its target (what lilv will read), and when either IRI is one the bundle already states,
  or another grouped plugin of the same file would take the same node (two plugin URIs ending in the same word), the
  bundle is refused (`group-iri-collision`). Refused rather than given a suffix: a node whose name cannot be predicted
  from the plugin and the group symbol would surprise whoever looks it up, and over the 979 plugins on that workstation the
  guard refuses none (37 bundles, 84 grouped plugins, as before), so the conservative choice costs nothing measured.
- **the marker** `.omx-complement-sync`, in the bundle, as omx-modgui-sync marks its own with `.omx-modgui-sync`:

  ```
  /usr/lib64/lv2/triple_para-swh.lv2
  writer <sha256 of lv2-complement.mjs, group-infer.mjs and turtle-read.mjs>
  source-sha256 <sha256 of the installed TTL files read, name and bytes>
  plugin http://plugin.org.uk/swh-plugins/triplePara 0.0 0.1 grouped 5 <16 hex digits: the groups written>
  file manifest.ttl <sha256>
  file plugin.ttl <sha256>
  ```

  The first three lines and the plugin lines decide: a bundle whose marker names the same installed bundle, writer,
  content hash and plugins with the same groups (the store's, docs/descriptions-store.md 6) is up to date and is not written again (a second run writes nothing, byte for byte the same tree). A changed installed
  file (an upgrade) or a changed rule rewrites it (`replaced …`, the line saying which changed). A directory of our
  name **without** the marker is never written. Deleting the bundle is the whole removal; lilv loads the installed
  bundle again.

`lv2:displayPriority` is what zynthian-ui reads on a group node (`zyngine/zynthian_lv2.py`). It is not in the LV2
vocabulary (the port-props extension defines `pprops:displayPriority`, for a port), so `sord_validate` reports it as an
undefined property: over the 37 bundles written there, those are the only messages it gives on ours that it does
not give on the installed files.

## The one pass writes none

`omx-panel-sync` runs `omx-complement-sync --remove`: no replacing bundle is written, and each one of ours is removed, those
an earlier release wrote too. The reason is plugin-hostd. It holds a plugin to the files of the bundle it was pinned and
qualified in, and answers -509 to an `add` of the plugin from another one, although the library is the same: a learned pin
does not follow a plugin into the bundle that replaces its own (Open-Mixer/plugin-hostd#174), and neither does the file list
of its record (Open-Mixer/plugin-qualification#136). On a PC with 736 LV2 plugins, 30 replacing bundles held 403 of them, and
plugin-hostd refused all 403. **A plugin that is live before the pass is live after it** is the rule the pass is held to.

What a user loses is the inferred port groups in the programs that read LV2 through lilv (jalv, Carla). The console and the
generated panels read the groups from the descriptions store and lose nothing. The pass writes the bundles again when both
issues are done (Open-Mixer/omx-panel#76).

The upgrade of the package from a version before 0.21.3 runs `omx-complement-sync --remove` too (`debian/omx-panel.postinst`,
the spec's `%triggerun`), so the bundles of root's passes are gone when the upgrade ends, on a machine where no pass is due
for hours as well. An ordinary user's own bundles, in `~/.lv2`, which no unit writes, go with that user's next
`omx-panel-sync`.

`omx-complement-sync` run by hand, without `--remove`, still writes them, for a machine where no plugin-hostd loads the
plugins. **The next pass removes them again**, and the units start a pass at boot, daily and after each change in a plugin
folder: who wants to keep them disables the three units and runs `omx-panel sync` and `omx-modgui-sync` by hand.

## What is not written

- A bundle none of whose plugins is `grouped`: a plugin that carries its own groups (our omx-plugins, synthv1, x42
  matrixmixer), fits one screen, or has no confident grouping is left exactly as it is, no bundle and no marker.
- The installed files: never opened for writing.
- A bundle the restatement cannot carry is **refused**, named on its own line with the reason, counted in the summary,
  and never written (what a proxy would do with these is not decided here):
  - `ttl-unreadable`: a file the reader cannot parse (`ttl-missing`: a `rdfs:seeAlso` file that does not exist);
  - `version-ceiling`: a version past lilv's `int` (2147483647), or a micro version a bump would take past it;
    `version-unreadable`: a version that is not an integer; `version-not-newer`: a bump that would still not be newer;
  - more than one subject for the URI: `version-ambiguous` (two values of `lv2:minorVersion` or `lv2:microVersion`),
    `binary-ambiguous` (two `lv2:binary`; `no-binary` for none), `plugin-in-several-bundles` (the plugin URI declared by
    two installed bundles, as their manifests declare it, so a bundle whose data files are refused still counts: lilv
    picks between them by version, and the restatement cannot say which it replaces),
    `port-symbol-ambiguous` (two ports of one symbol);
  - `dynamic-manifest`, `data-outside-bundle` (a plugin's `rdfs:seeAlso` outside its bundle), `ports-split-across-files`;
  - `group-iri-collision`: a generated group node whose IRI the bundle already states, or that two grouped plugins of
    one file would share (above).

A name taken by two installed bundles is never a refusal (below).

## What is removed

A bundle of ours left in place past its time does harm: its bumped version keeps winning, so it would hide an upgraded
plugin behind the old restatement, or keep a removed one listed with a library that is gone. So each run, after
writing, removes every bundle of ours it did not find up to date or write again, as omx-modgui-sync removes its GUIs,
one line each naming the bundle and why (`removed <bundle>: <installed bundle>: <reason>`):

- its installed bundle is gone, or no longer on the search list (the package was removed);
- its installed bundle changed (the content hash in the marker no longer matches) into one the writer refuses (the
  reason is the refusal's), or that declares no plugin;
- none of the installed bundle's plugins comes out `grouped` on the current rules (the rules changed, or the upgrade
  brought the plugin's own groups);
- the run is `--remove`: every bundle of ours goes, whatever its installed bundle, and none is written.

An installed bundle that changed and still has a plugin to group is written again, which replaces ours whole. Ours is
a directory named `omx-complement-*.lv2` that holds the marker, and only that is ever removed: a directory without the
marker, one of another name, or a symbolic link to a marked directory is left alone. With `--only`, only the bundles
written for the bundles named are considered. Once ours is deleted lilv loads the installed bundle again (the test
proves it through python3-lilv, and `lv2info` shows it, below).

`--dry-run` prints `would remove …` for each and removes nothing. `--check` writes and removes nothing and names each
bundle of ours that is `stale` (the sync removes it) or `out of date` (the sync writes it again; a bundle not written
yet is named `missing` and is not stale); it exits 3 when there is one, 0 when there is none, 1 when it cannot run, 2
on usage.

## Where it runs, and whether lilv sees it

`omx-complement-sync` (`bin/`) is omx-modgui-sync's twin and runs beside it: the same shell shape calling omx-panel,
the same `/etc/omx/modgui-sync.conf`, the same directories, the same `--dry-run` and `--check`. It runs by hand, or as
a step of `omx-panel-sync`, the one pass (docs/descriptions-store.md section 6): this sync with
`--remove` first ([above](#the-one-pass-writes-none)), so the entries are described from the installed bundles, then the
descriptions store's entries and omx-modgui-sync. The groups it writes are the store's: each plugin's entry is read by
`omx-panel describe --plugin --store`, which derives and writes it when no layer holds it, and a key the store holds is
never inferred here. With no store installed, or no base, it infers as before and says so once.

A direct call does the whole work. `omx-panel-sync.service`, enabled by default where systemd exists, is a batch
convenience over the pass, and nothing depends on it. What triggers a run of it: plugin-qualify's package triggers (rpm `%transfiletriggerin` and
`%transfiletriggerpostun`, dpkg `interest-noawait`) on `/usr/lib/lv2`, `/usr/lib64/lv2` and `/usr/local/lib/lv2` fire
once per package transaction that installs, upgrades or removes a file there, and start `plugin-qualify-sync.service`;
its path unit does the same for a change in those folders (and the ones `qualify.conf` adds) outside a package
manager; its timer runs it after boot. When that scan finishes, the drop-in
(`plugin-qualify-sync.service.d/omx-panel-sync.conf`) queues `omx-panel-sync.service` from `ExecStartPost`,
so a removal or an upgrade is followed by the pass, which removes our bundles, within the scan's minute of quiet plus its
run. Two limits: `ExecStartPost` runs only when the scan exits 0 (plugin-qualify-sync exits 0 whatever its
verdicts and 2 when it cannot run, and then this waits for the next scan); and in a transaction without systemd (an
image build, a chroot) the trigger runs the scan directly, with no unit and no drop-in, so the complement follows at the
next boot (the unit is `WantedBy=multi-user.target`). Our own writes and removals in `/usr/local/lib/lv2` are changes
the path unit sees too: they queue one more scan, after which there is nothing of ours left to remove. By hand it writes its bundles where omx-modgui-sync writes its GUIs: `MODGUI_DIR`, by default
`/usr/local/lib/lv2` for root (`~/.lv2` for a user); its work files go under `STATE_DIR` (`/var/lib/omx/modgui-sync`),
outside the LV2 path, and each bundle is moved in whole.

lilv loads the bundles only from its own `LV2_PATH`. On Zynthian, `/usr/local/lib/lv2` is on it: `zynthian_envars*.sh`
(zynthian-sys) export `LV2_PATH=/usr/lib/lv2:/usr/lib/<arch>/lv2:/usr/local/lib/lv2:...`, which zynthian-ui and the
jalv it spawns per plugin inherit, and the mod-host and mod-ui units carry the same list. zynthian-sys gives
omx-modgui-sync a drop-in that sets that `LV2_PATH`; `omx-panel-sync.service` needs the same drop-in there, so the pass
reads the plugins Zynthian loads. `omx-complement-sync --check` says whether `MODGUI_DIR` is on the search list. A
complemented plugin's MOD GUI from omx-modgui-sync still applies: that bundle declares no plugin, only GUI statements
about the plugin URI, which lilv merges whatever bundle the plugin itself comes from.

## The search order: the same result, not the same cost

Whether `MODGUI_DIR` comes before or after the installed folders on `LV2_PATH`, lilv ends with the same plugins, ours
in place of the installed ones (the version comparison decides, not the order). What the order changes is the work:
ours first, lilv meets the installed bundle second, finds it older and ignores it; ours last, it loads the installed
bundle, then meets ours, replaces every plugin of it, drops the old bundle and prints a line for each replacement.

Measured on a Fedora 44 workstation with 979 plugins installed and the 37 bundles written, not
on a Zynthian: `lv2ls` takes 0.01 s over the installed folders alone, 0.03 s with ours first, and 0.37 s with ours
last, when lilv also prints 1398 replace lines. Zynthian's `zynthian_envars*.sh` puts `/usr/local/lib/lv2` after the
system folders, so on the touchscreen ours comes last: the costly order. Every program that builds a lilv world pays it
at start (zynthian-ui, each jalv it spawns, mod-host, mod-ui). On a Pi, not measured yet, the figure that
matters is what it adds to jalv's start and to zynthian-ui's plugin scan (reported on a Pi 5 as about 5.4 s per world
load, not re-measured here). The order of the hosts' list is Zynthian's (and each distribution's) to set, and the result is the same
either way; `omx-complement-sync --check` now says whether `MODGUI_DIR` is first (cheap) or after the installed folders
(the costly order), and its own default list, used when `LV2_PATH` is unset, puts `MODGUI_DIR` first.

## Measured

**Memory is one bundle's, not the set's** (Open-Mixer/omx-panel#325). The sync reads the installed set in two passes:
the manifests alone first (which plugin is declared where, for `plugin-in-several-bundles` and the output names), then
each bundle whole, planned, written and let go, keeping only its hash for the removal loop. Holding every bundle read
was ~10 bytes of heap per TTL byte (624 KB of TTL, 22 005 triples, 5.6 MB retained, measured); a Pi 5's search list
(Zynthian's twelve folders) holds 1 928 bundles and ~135 MB of plugin TTL, ~1.3 GB held, and `omx-panel-sync.service`'s
`MemoryMax=1G` gives node a 524 MB heap (V8 sizes its old space from the cgroup's limit, half of it on 64-bit; 2072 MB
outside the unit): every pass on that Pi died `Reached heap limit` 30 to 40 s in, 17 times in 10 hours. The same holds
for `omx-panel sync` (tools/panel-sync.mjs): a plugin is described as its bundle is read, and the prune keeps only its
SHA-256. `test/sync-memory.test.mjs` runs both commands over a corpus of that shape in a child node whose old space is
capped where the set held cannot fit and one bundle can, and a sabotage copy of each that keeps the bundles dies there.

Over the 979 plugins installed on a Fedora 44 workstation, in 4.8 s: 84 grouped, 471 nothing to do, 424 without
a confident grouping (G1's figures); 37 bundles written, holding 466 plugins (84 of them grouped), none refused, 25 MB
(LSP's restated bundle is 22 MB, its installed TTL 16.9 MB). With the bundles on `LV2_PATH`, `lv2ls` lists the same 979
plugins whatever the order of the search list; `lv2info` and python3-lilv load each complemented plugin from ours, at
the bumped version, with its groups, and instantiate it from the installed library; deleting a bundle loads the
installed one again. The removal, with `lv2info` over a scratch `LV2_PATH` (ours first, a copy of the installed
`triple_para-swh.lv2` second): a copy upgraded into one the writer refuses (`lv2:microVersion "beta"`) still loads ours
at 0.1 until the sync, which names it `stale` under `--check` (exit 3) and then removes it ("it changed, and it is
refused now (version-unreadable …)"), after which `lv2info` loads the installed copy with no groups; with the copy
deleted (the package removed) `lv2ls` still lists the plugin from ours, its binary gone, until the sync removes ours
("its installed bundle … is gone") and the plugin is no longer listed. The tests (`test/lv2-complement.test.mjs`) build installed-shaped bundles from G1's fixtures
(`test/fixtures/lv2-groups`) and prove each of these points, the lilv ones through python3-lilv when it is installed.

## Open for review

- The group names are G1's: "Group N" when the names share no word, "More" / "More 2" for index runs (x42 stepseq's
  notes fall to "More").
- `lv2:displayPriority` versus the vocabulary's `pprops:displayPriority`, above: we write the term the touchscreen
  reads.
- A whole multi-plugin bundle is restated to group a few of its plugins (LSP: 30 of 194). The alternative, refusing
  such bundles, would leave most of the grouped plugins without groups.

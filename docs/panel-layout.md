<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!-- Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com> -->
# Panel layout from a descriptor

`tools/panel-description.mjs` lays out a plugin's panel from its **descriptor**: the words omx-contract
uses to describe one plugin, ours or anyone's (omx-contract `docs/descriptors.md`). A plugin from any
origin (`authored`, `built`, `scanned`) gets a layout; a plugin that declares its panel (omx-plugins'
do, in `<stem>.decl.json`) adds it on top, and what its faces serve as `org.openmixer.panel-description/1`
is this layout.

## The two inputs

| Input | Who has it | What it gives |
|---|---|---|
| The descriptor | every plugin | each control's `kind`, `travel` (range, `unit`, `scale`, default), choice ids and labels, `label`, `group`, `meaning`, `hidden`, `readonly`; the `ports`; the `origin` |
| The declared panel | a plugin that declares one (omx-plugins: `<stem>.decl.json`, `panel`) | the family, the section keys and labels, the order of the controls in each section, the roles, the widgets the panel names, the graphs, the per-placement come-up values |

This package reads descriptors, never a declaration. omx-plugins renders its declarations as their
`authored` descriptors (its `tools/descriptor.mjs`): one control per parameter, its id the parameter's
index, its name the symbol, its label the parameter's name; a toggle is a `toggle`, an integer travel
with labelled values a `choice`, every other parameter a `travel` with the declared unit and scale; its
`group` the label of the panel section that lists it; its `meaning` the one the declared role names
(below). The declared panel then goes to the layout unchanged.

## Units

A control's unit is the descriptor's `travel.unit`, read as its standard id (omx-contract's PARAM_UNITS, its param
domain: `%` is `percent`, `dB/oct` is `dBPerOct`; sorting pass P1, M4). A role checks the id against the units the
param-contract extension serves (`tools/vocabulary.mjs`, `servedUnit`): omx-contract's `PARAM_UNITS_CLAP_ENCODED`, of
the same param domain, the ids `org.openmixer.param-contract/1` encodes (omx-contract-data from 3.22.0; sorting pass
V23d, P2). So a unit that set holds (`LUFS`, `dBu`, `dBPerOct` among them) is checked like any other. A unit it does not
hold, `unknown` included, takes no role and is drawn as a plain number. Nothing here types a unit, and nothing reads a
code sheet or omx-clap: the reader reads the installed param domain, and refuses by name when the set is missing.

The level roles (`threshold`, `ceiling`) take `dB`, `dBFS`, `dBu` and `LUFS`.

## Meanings and roles

A skin binds by meaning, never by symbol. The meaning each family role plays is what the installed packages declare in
their `roleMeanings` items (omx-contract docs/contract-dir.md, "A package's role meanings"; omx-plugins-contract installs
omx-plugins'), read by `tools/vocabulary.mjs` (`meaningOfRole`) from the contract directories; omx-panel keeps no list
of its own. A role is looked up, never read as a meaning: one no package declares, one declared `unknown` (`band_type`,
`model`, `algorithm`, `knee_start`, ...) and one whose meaning the installed schema does not list play none and are
bound only by a declared panel. A role two packages declare is refused (`contract.role.duplicate`). `omx-panel
vocabulary` says how many roles it read. The suite reads a stand-in for the panel families' roles,
`test/fixtures/role-meanings/panel-roles.json`, through `$OMX_ROLE_MEANINGS` (a `:` list of files holding
`roleMeanings` items), so omx-panel builds and tests with nothing of omx-plugins.

With no declared panel the roles come from the meanings: in the family the layout takes, each
meaning that names exactly one of the family's roles plays it; an indexed role (`band_*`) takes every
control of its meaning, in order; any other role is played by its first control, and a second is
left unpublished, named.

With a declared panel the roles are the panel's, and they back the family too (#43): a control the panel binds to a
role, whose own meaning the descriptor leaves unstated (a scan writes `unknown`), carries the role's meaning, for the
family check and for what the description serves as the control's meaning. A meaning the descriptor does state stays the
descriptor's and has to agree with the role: a declared role over a control that states another meaning is left
unpublished, named (`panel.describe.role-dropped`, "the descriptor says it means ratio, not threshold, the threshold
role's"). So omx-comp's own panel over plugin-hostd's scan of it, every meaning `unknown`, is the dynamics family with
its curve and its gain-reduction bar, as on the console.

`--panel` takes the declared form (omx-plugins' `<stem>.decl.json`, `panel`) or the panel the plugin serves:
`org.openmixer.panel-description/1` as `omx-clap-scan --json` prints it and `plugin-hostd-probe panel` copies it
(`{ plugin, panel: { family, fingerprint, sections, controls, roles, displays, placementDefaults } }`, or that `panel`
object alone). The served tables name parameters by id; `tools/panel-served.mjs` reads them as the declared form over
the descriptor's keys (a symbol, else `p<id>`): the control rows of a section in row order, the roles, a row's widget
other than `auto`, a visibility row as a `visibleWhen` rule over the mask's set bits, a display of source `family` as
the section's graph. A display of source `meters` is derived from the descriptor's meters as any describe does, the
placement defaults are the descriptor's own travel defaults, and the plugin's fingerprint is not read: describe computes
its own. A table the scan refused, a `panel` of null and a parameter id the descriptor does not have are refused by
name (`panel.describe.layout-invalid`). plugin-hostd stays a host that copies bytes; the panel format is this package's.

A `modulation` depth is a plain amount (`none`, `pc`, `coef`) or a sweep in octaves (`oct`), as a phaser's is.

## The family

The family follows from the meanings, never from a guess about the plugin:

| Family | A declared family needs one of | Inferred, with no declared panel, from all of |
|---|---|---|
| `limiter` | `ceiling` | `ceiling` |
| `deesser` | `frequency`, `threshold` | `frequency`, `threshold`, `listen` |
| `gate` | `threshold` | `threshold`, `range` |
| `dynamics` | `threshold`, `ratio` | `threshold`, `ratio` |
| `eq` | `gain`, `frequency` | `frequency`, `gain`, `q` |
| `filter` | `cutoffFrequency` | `cutoffFrequency` |
| `drive` | `drive` | `drive` |
| `delay` | `delay` | `delay`, `feedback` |
| `reverb` | `size`, `decay` | `size`, or `decay` |
| `pitch` | `shift` | `shift` |
| `utility` | (any: a trim, a width control, a balancer or a clipper has no class of its own) | none: a utility is always declared |
| `modulation` | (any: a rotor's speeds and an LFO's shape have no meaning word yet) | `rate`, `depth` |

A declaration whose family none of its meanings backs is refused, naming the family and the
meanings it would need: a transient designer (attack and sustain amounts, no threshold, no ratio) is
not a compressor, so its family is `none`. Inference tries the families in the order of the table and
takes the first whose meanings are all there; none fits, `none`.

## One derivation: `describe`

`tools/describe.mjs` is the one function every surface calls: `describe(descriptor, { overrides, applyOverride, skin, panel })`
answers `{ description, refusals }` and never throws. The override layers go over the descriptor through omx-contract's
`applyOverride` (the caller passes it), the layout runs over the effective descriptor, and the skin applies last. The description is
the family, the `params` (each control's contract facts read from its `travel`: kind, unit and its token, scale, step, ends, default,
a choice's labels; `log` over a floor at or below zero is served linear), the sections, the controls, the roles, the displays and the
pages.

The facts are the ones the console's own derivation served for the same descriptor, so a session's params fingerprint holds across
the switch:

- every symbol the description serves (`params`, `controls`, `roles`, `easy`, a `visibleWhen`'s param) is the name a host sets the
  parameter by, `servedSymbolOf`: an LV2 control's symbol, a CLAP parameter's id in decimal (`0`, `2147418112`). The layout's own
  key of a CLAP control, `p<id>`, which a declared panel names, stays inside the layout; the pages slot the id itself;
- a default rides only inside the ends; one outside them (a TTL that writes 440 on a 0..0.5 travel) is the floor;
- a choice is a stepped number over its values' span. It carries one label per integer of the span only when every value is an
  integer (a sparse one, FFT sizes 128..16384, labels each integer between, up to a 16-bit span); a choice whose values lie
  between integers (0, 0.5, 1) is served unlabelled, its default rounded to an integer inside the ends;
- a gain the band inference reads as a linear factor (a range that stays above zero), its unit unstated, is served `coef`. A refusal is `{ code, args }`: `panel.describe.no-controls`, `panel.describe.family-not-backed`, `panel.describe.family-unknown`, `panel.describe.layout-invalid`, a bar group's
`PANEL_BARS_*`, `PANEL_OVERRIDE_*`, `panel.describe.role-dropped`, `panel.describe.skin-dropped`. The description is `null` only where no panel can be
made (no control, an invalid layout); a family the controls do not back is `none` with its refusal, and so is a family
an override names that is no word of `PANEL_FAMILIES` (`panel.describe.family-unknown`, naming the plugin and the word).

### The family of a plugin that declares no panel

One rule, the same on every surface, reading no list of plugins:

1. The candidate comes from what the plugin declares about itself, carried in the descriptor's extension bag (`extensions.lv2`:
   the class as a field or among `rdf:type`'s values; `extensions.clap["clap_plugin_descriptor.features"]`):

   | LV2 class / CLAP feature | Candidate |
   |---|---|
   | `lv2:EQPlugin`, `lv2:ParaEQPlugin` / `equalizer` | `eq` |
   | `lv2:CompressorPlugin` / `compressor` | `dynamics` |
   | `lv2:GatePlugin`, `lv2:ExpanderPlugin` / `gate` | `gate` |
   | `lv2:DistortionPlugin` / `distortion` | `drive` |

   A plugin that declares nothing in the table has no candidate; one that declares two families has a family only when exactly
   one of them passes step 2.
2. The candidate is kept only when every required role of the family (`REQUIRED_ROLES`) is mapped to a control, by a descriptor word
   or by the meaning inference below. Otherwise the family is `none` and the panel is the plain sections.
3. A declared panel, or a user's override naming a `family`, wins and is applied as the layout applies it.

The controls' meanings alone name no family for such a plugin: a plugin declares its class, or it has none.

### The band inference

A control with no `meaning` (or `unknown`, the word a scan writes when neither format states one) is read by `tools/meaning-infer.mjs` (only for a candidate `eq`): its symbol, name and unit give a band
role (frequency, gain, Q or width, type, on) and the band it belongs to, as the console's heuristic did. A Q whose travel reaches
zero and comes up at zero is no band's Q, so the width beside it is: LSP's equalizers carry a `q_N` at 0 beside the `w_N` width in
octaves the band runs on. Every role it yields carries
`inferred: true`, with the contract token it reads the control in (`hz`, `db` or `coef` for a gain whose range stays above zero,
`oct` or `none`). A band whose shape no parameter selects carries `shape` on its `band_freq` role; a `band_type` role carries
`shapes`, one word per choice value from 0 (`off`, `bell`, `lowshelf`, `highshelf`, `highpass`, `lowpass`, `notch`, or `-`), read
from the choice's labels, so a curve function receives shapes and parses no label. The inference is a derivation, never stored; an
override file corrects it.

### Displays and their basis

A derived panel whose family has a closed form (`eq`, `dynamics`, `gate`, `drive`) gets its display (`eq_response` or
`transfer_curve`) on the section holding its first required role, once the required roles are mapped. Every display carries a
`basis`: `exact` only when an authored descriptor's declared section says `basis: exact` (the plugin's own audio runs the same closed
form), else `modelled`, which every surface prints in the display's caption place. `basis` is a view and stays out of the canonical
form. A declared panel's `origins` (band_freq symbol to the planter that owns the band, an authored descriptor's only) gives the role an `origin`, and a surface draws a mark there; nothing is inferred.

### Displays and their axis

Every display also carries its `axis`, a word of the panel domain's `PANEL_DISPLAY_AXES` (`contract.d/panel/panel.json`, since
1.2.0): `log-frequency` (an `eq_response`: frequency in Hz on a log axis, the dB symmetric about 0), `linear` (a `transfer_curve`:
input and output dB on one linear span; a `gain_reduction_bar` or a `meter`: its fill a linear fraction of its range) or `time` (a
`time_response`: ms from 0, the level window from the floor). The layout gives it where it makes the display and `describe` serves
it, so a surface reads the axis as data and never picks one by the kind's name (owner ruling: layout data comes via the
description). A display whose axis is absent or no word of the item is refused by name: by `describe` and `describeFromStored`
(`panel.describe.layout-invalid`), by a skin (`panel.describe.skin-dropped`, reason `axis`) and by the renderer; nothing is inferred.
Like `basis`, `axis` is a view and stays out of the canonical form.

### Order displays

Draft, not built (owner, 2026-11-29; omx-panel#317). A chain plugin's run order is to be one stepped position parameter per
reorderable element, the run order the elements sorted by (position, declared index), designed in omx-plugins
`docs/chain-order-positions.md` (omx-plugins#262), which carries the whole design; this is its cross-reference. omx-panel's
part is a display kind `order`, appended to `PANEL_DISPLAY_KINDS` (code 5): it binds the position parameters by their meaning
`position` (never by symbol), draws one block per element in run order, the block named by the element's section label and
dimmed when its switch is off, and a drag and drop of a block writes the positions that changed, renumbered `0 .. m-1`, as one
gesture (one undo step); a tap selects the element; with a block selected each encoder detent moves it one place. The
`gestures` domain gains the reorder word, held by the parity fixtures, and the renderer and Zynthian's Tk drawing draw it from
the same description. Its `axis`, RULED 2026-11-29 (owner, omx-panel#319): one rule for every display, no exception; the
order display's axis is a new word of `PANEL_DISPLAY_AXES`, `slots`, the elements' places first to last, which later chain
views reuse. A host without the display shows the positions as stepped sliders,
and every value is still a valid order. Owner ruling 2026-11-29 (that spec's section 10): omx-strip's packed `order` parameter is
replaced by the positions in one coordinated change, id 50 declared but unused, with no automatic conversion of saved values (the owner's shows hold `order = 0`, the positions' default). A parameter declared
but unused, as `order` now is, is `hidden` and drawn nowhere; the layout's readers already skip a `hidden` control.

The description also serves `easy` (the Easy controls) and its `pages`, cut after the skin applies; a control the values hide keeps its slot in a page, blank.

## Bars

A section gains an optional `bars`: a list of runs `{ controls, labels, tied }`, one label and one `tied` list (the controls an
encoder changes beside the selected bar) per bar. Every bar is still a control of the section; the field stays out of the canonical
form and the fingerprint, and out of the CLAP extension.

The rule (`tools/bars.mjs`): inside one section, at least 4 controls one after another that are each a visible, writable `travel`
with the same ends, the same step (or all continuous), the same unit and the same scale, whose labels form one series: the same words
with one varying number (`Band 1 Gain`, `Step 1`: the label is the number), a known footage (`16'`, `5 1/3'`, `8'`, `4'`,
`2 2/3'`, `2'`, `1 3/5'`, `1 1/3'`, `1'`, also `DB <footage>`), or frequencies in strictly rising order (`100 Hz`, `1k`, `1.2 kHz`).
A run of more than 16 is cut into runs of 16 (`MAX_BARS`). Runs over the same bands (the same length, different labels: an EQ's
gains, frequencies and Qs) are one group: the run whose controls have a level meaning (`gain`) takes the bars and the others are its
`tied`; with no meaning the first run in section order. Two runs over different bands are two groups. A declared section says
`"bars": true` (its controls, in order, are one run; the rule's checks still apply and a failing one refuses the layout by
`panel.describe.bars-too-few`, `_NOT_TRAVEL`, `_FACTS_DIFFER` or `_LABELS_NOT_SERIES`) or `"bars": false` (no inference there). A plugin that
declares no panel gets its skin package's `skin.json` section word, the same `bars`; a skin that rebuilds the sections gets its bars
recomputed over them, a failing `true` dropped by name.

## The widget

The widget is a step of its own, `widgetOf(control, declared)`, before any skin. It picks one of the
standard widgets, and a representation (a skin) draws it; the skins are not chosen here. It is omx-panel's ONE widget rule:
the MOD GUI generator (`tools/modgui-gen.mjs`) takes a control's widget from it too, and keeps no rule of its own
(`test/widget-one-rule.test.mjs`).

| Standard widget | Taken by |
|---|---|
| `knob` | any other travel |
| `fader` | a travel the declared panel draws as a fader |
| `switch` | a toggle; a trigger (momentary) |
| `selector` | a choice; an integer travel (step 1) of at most `PANEL_SELECTOR_MAX_STEPS` steps (16), or with no unit and at most `PANEL_SELECTOR_MAX_COUNT_VALUES` values (32), a count such as an EQ's band count: the panel domain's two scalars |
| `meter` | a read-only travel in a level unit (`dB`, `dBFS`, `dBTP`, `dBu`, `LUFS`, `LU`) |
| `display` | any other read-only control |
| `curve` | a section's graph a host computes (`eq-curve`, `dynamics-curve`, `transfer-curve`; `delay-taps` and `decay-envelope`, the two words of the `time_response` display) |
| `xy` | no descriptor word names a pair of controls yet; nothing takes it |

### Meters

`describe` reads the descriptor's `meters` word (omx-contract, the first descriptor word for what a plugin publishes while it
runs): each meter is a meter control in the description's `meters` list, in the descriptor's order, with
`{ kind, measurement, unit, unitText, min, max, channels, symbol, held, clip }`.

- `unit` is the PARAM_UNITS id. `unitText` is that id's `x-symbol`, the unit as a person reads it: a renderer's caption
  shows it (`percent` is shown as `%`), never the id.

- `kind` is `level` or `gain-reduction`; a level's `measurement` is one of the level words of omx-contract's meter
  measurements, read from the installed contract (`peak`, `true-peak`, `lufs-m`, `lufs-s`, `lufs-i`, `lra`, and from
  omx-contract 0.29.0 `rms`, `vu` and `ppm`, operator ruling 2026-12-04; units dBFS, dBTP, LUFS, LU), a gain reduction's is
  `gain-reduction` (dB).
- `held` says the plugin keeps the block value until the host reads it; a descriptor that does not say it is `false`, and
  the meter is unheld. `clip` is a digital clip word and only a level meter in dBFS or dBTP carries it; anything else is `false`.
- A foreign read-only control in a level unit stays a meter: `measurement` is `null` (never guessed from the unit), `held` and
  `clip` are `false`.
- A meter is a measurement. A meter, or a read-only control, whose meaning, symbol or name is phantom, pad or head-amp
  state is not a meter: it is left out and reported as `panel.describe.meter-refused`.
- A path or a text is a parameter, not a control port: an LV2 plugin's patch:writable lv2:Parameter of range atom:Path
  or atom:String (a scan writes it under `extensions.lv2["patch:writable"]` as `{ uri, label, range }`) is served in
  `params` as `{ kind: 'path' | 'text', symbol, name, default: '' }`, its symbol the URI's fragment, and drawn as a
  control of the panel's last section. It is never on a surface page (a page drives a number) and stays out of the
  fingerprint. A plugin whose only parameters are paths or texts has a panel of one section, `controls`.
- A patch:writable parameter of range atom:Int, atom:Long, atom:Float, atom:Double or atom:Bool is an ordinary control
  (a scan adds `minimum`, `maximum` and `default` where the plugin states them). It is served in `params` as a
  `number`: Int and Long `stepped` (step 1), Float and Double `linear`, Bool `stepped` over 0..1 (a toggle); `min` and
  `max` the declared ends (a Bool's 0 and 1; both or neither for the rest), `default` the declared default inside the
  ends, else the floor (0 without ends). It carries `patch: true`: a host writes it with a `patch:Set` atom of the
  range's type (the number's value as that type, a Bool as 0 or 1) and reads it back by `patch:Get` / `patch:Set`
  notifications, never as a control port. It is a control of the last section like a path, off every surface page and out
  of the fingerprint. A patch parameter of any other range is not served and is reported as
  `panel.describe.param-unserved`.
- A dynamics, gate, limiter or de-esser family's gain-reduction meter is its section's `gain_reduction_bar` display (source
  `meters`, `meterIds` its index in `meters`). The transfer curve's operating point reads the level meters whose symbols
  name the input (`in`, `input`) and the output (`out`, `output`), as `meterIds`.
- The meters are a view: they stay out of the canonical form and the fingerprint. A description carries no ballistics: the
  fall of a marker is the surface's, from omx-dsp's `data/primitives/meter.json`.

A meter that is no control of a section is drawn by a surface in a band below the sections: the renderer as a bar and a
peak marker over the description's range (`omx_panel_view_set_meter`), the MOD GUI as a static frame with the range and the
unit in its caption and no live meter yet. A meter with `clip: true` wears a clip lamp at its frame's top right on every
surface, lit by omx-dsp's clip word (`omx_meter_view_clip`, kept lit until cleared); one without never lights one. An unheld
meter's caption ends with the panel's word `words.unheld` (docs/renderer.md, "Meters").

### Words

A layout and a description serve `words`, the words a surface draws of its own rather than the plugin's: the panel domain's
`PANEL_LABELS` (`contract.d/panel/panel.json`, since 1.3.0), each as `{ labelKey, label }`, the key and its English sentence,
by the word's title: `meters` (the meters band's title), `more` (the title of the last section a skin adds for the parameters
its sections name nowhere), `unheld` (said in an unheld meter's caption) and `gainReduction` (a gain-reduction bar's label
where the descriptor gives none). The keys and sentences are rendered into `schema/codes.json` and every
`catalogs/<lang>.json` beside the codes (`tools/codes-render.mjs`), so a surface translates a word by its key as it does a
code. No surface spells one (`test/panel-labels.test.mjs` reads their code); `describe` adds them when it serves, never from a
stored body, and they stay out of the canonical form and the fingerprint.

What a face serves keeps the extension's widget enum: `knob`, `fader` and `switch` as they are, a
`selector` as `auto` (a CLAP selector needs `CLAP_PARAM_IS_ENUM`, which the faces do not set).

## Sections with no declared panel

Each distinct `group` path is a section, in the order its first control comes; its label is the path
joined with ` / `, its key the path's segments in the key grammar, joined with dots. The sections that are one
repeated group (an EQ's bands and its filters) are then served as ONE section carrying the group's `matrix`
([group-model.md](group-model.md), L7), whatever the descriptor's origin: the high-pass is its first band and the
low-pass its last, though the plugin declares both before its bands. Controls with no
group go to a section `controls`. A hidden control is left out, and so is a control meaning `bypass`:
the header draws the one bypass of a panel, and the param stays served for it to set. The layout also carries the ports: the
audio inputs and outputs with their channels, whether one is a side-chain, and the note inputs.

## Pages

Every surface pages a plugin's controls from the one description, cut at its own width by one function: omx-panel's
`pagesOf(description, { perPage, remote })`. No surface builds, stores or reorders pages, and the CLAP remote-controls
emitter cuts with it too. The width is the surface's (Zynthian 4, the X-Touch and the Mackie 8, CLAP remote-controls 8;
`perPage` left out is eight) and a surface declares nothing else. The sequence:

1. **The Easy controls first**, on pages of their own named `Easy`, `Easy 2/2` (the description's `easy`; a skin's `easy` wins,
   see [skin-package.md](skin-package.md)). A symbol of no control is no slot. **One Easy, the plugin's own when it declares
   one**: a declared remote-controls page named `Easy` (step 2) is the Easy page, cut in this place, and the description's
   `easy` is not cut beside it. A scan keeps no meanings, so the rule's `easy` of a scanned descriptor is not the list the
   plugin declared (omx-strip's Easy page holds Trim, HPF Freq, HPF Slope and LPF Freq; its scan's rule took the first four
   controls in order), and a surface showed two Easy pages. A skin's `easy` still wins: the plugin's Easy page is not cut then.
2. **Then the plugin's declared remote-controls pages, as given**, when the host that has the instance reports them (`remote`:
   `[{ name, ids }]`, a slot a control's id or `null`). They replace the derived pages and are not edited, so an Easy control may
   also sit on its remote page; a slot of no control is blank. A declared page that holds exactly the Easy controls is the
   Easy page the cut already made (a plugin whose remote-controls pages are this cut at eight declares one): it is not cut
   twice. A declared page wider than the surface runs on under its own name, `Gate`, `Gate 2/2`;
   declared pages that are this cut at eight carry its numbers (`Gate`, `Gate 2/2`), which a narrower surface takes off
   and numbers again over the whole run (`Gate`, `Gate 2/3`, `Gate 3/3` at four). The served description
   carries none.
3. **Else the sections in their effective order** (a skin's `sections` win), each cut at the width with **a group kept whole at
   every width**: a page ends early rather than split a group, and a group longer than a page is the only one split, on pages of
   its own, never mixed with its neighbour. **A repeated group is cut by instance**: where a section carries a group-model
   `matrix` (docs/group-model.md, P1), each instance is one group, its on/off first, on one page of its own; the
   instances come in the matrix's order (an EQ's high-pass first, its bands in their number order, its low-pass last:
   the drawing's order, the audio order untouched) and keep the same places, a place an instance has no control at left
   blank. An instance longer than the page keeps its first `perPage` places, and each place past them is a row of the
   aligned matrix, after the instances: that parameter of `perPage` instances a screen (`Bands: Type`, `Bands: Type 2`).
   A control with no group is its own. A derived page holds a control once, so the Easy
   controls are not repeated: in an instance, the slot of a control the Easy pages took stays, blank. **A page is named by the labels the description declares, never by the controls it holds**: a page
   of one group is `<section>: <group>` (`EQ: EQ 2`, an instance `Bands: Band 3`, a matrix row `Bands: Type`), a page of
   several groups `<section>: <first group> – <last group>` (`Bands: Band 1 – Band 2`), a page of the section's own
   controls alone `<section>` (`Gate`); the section's own controls beside a group leave the group's name. A name a section repeats is numbered from
   its second page as the page's place among them, `Gate 2/2`, `Bands: Type 2/2`, counted over the pages the governing
   values could show, so a name does not move with the values (a page they leave empty is not cut, its number kept). A
   group names a page only where its section holds several: a section all of one group (a `Gate` group in the `Gate`
   section) is named by the section alone.

Every page carries `perPage` slots, a short page's last ones `null`. **No screen has zero visible items**: a page whose
every slot is blank (its controls on the Easy pages, hidden by the values, or a declared page naming none) is not cut. Below two encoders a bar group (the Bars section)
is plain controls, one a page. `omx-panel layout --pages [--per-page N]` cuts the layout; `omx-panel describe --pages
[--per-page N] [--skin file] [--remote file]` serves the same cut over the whole derivation, the skin applied first, as JSON
to a surface that is not node. The page sequence of the parity fixtures is held at 4 and 8 (`test/pages-fixtures.test.mjs`).

## Visibility

A declared panel can show a control only while another control holds certain values: `visibleWhen`, control
symbol to a rule (`visibleWhen` in `schema/panel.schema.json`). `{ "param": "mode", "values": [1, 2] }` shows it while
`mode` is 1 or 2; `{ "param": "eqBands", "atLeast": 5 }` shows it while `eqBands` is 5 or more, so a band's controls
follow a band count and the rule does not go stale when the count's maximum moves. `param` is an integer or toggle
parameter of the plugin (a choice, a toggle, or a travel with step 1), every value is 0 to 63, and a rule states one of
`values` or `atLeast`; anything else is refused by name. The layout carries the rule as the extension's `visible` (the
governing parameter's id) and `mask` (bit v set: shown while the value is v; `atLeast: n` sets bits n to 63), both in the
fingerprint, and as `visibleWhen: { symbol, default }`, the governing control and its come-up value, for a renderer.

The pages follow: a control the governing values hide keeps its slot, blank, so the slots after it do not move; a page whose controls are all hidden is not cut (no screen has zero visible items), so a section the values empty has no page.
`omx-panel layout --pages --value eqBands=9` cuts at those values; a governing control left out reads its come-up value.
A host cuts again when a governing value changes (a CLAP face announces its remote-controls changed). With a strip's
band controls in band order, five a band, a band count of 4 gives the same page boundaries as before, with no hidden band
on any page. The MOD GUI shows and hides each governed control as its governing port changes, and its screenshot draws
the controls the come-up values show.

## The Easy face

`tools/easy.mjs` picks the handful of controls a plugin opens on; every control is one click away, on the same processor.
`easyOf` returns their symbols, and the layout carries them as `easy`. The first that answers wins:

1. **Declared**: the declared panel's `easy`, else the descriptor's. At most 8. A list that names no control of the panel, a
   control no face can set, or one control twice is refused by name, never trimmed.
2. **Roles**: the family's row below, each role that is mapped, at most 6. An indexed role with more members than places takes
   them evenly spaced, both ends included, so a 31-band graphic shows its whole span.
3. **Order**: when the roles gave fewer than 4, the first controls in layout order fill up to 4.

| Family | Roles, in order |
|---|---|
| `gate` | `threshold`, `range`, `attack`, `release` |
| `dynamics` | `threshold`, `ratio`, `makeup`, `mix`, `attack`, `release` |
| `limiter` | `ceiling`, `threshold`, `release`, `output` |
| `deesser` | `frequency`, `threshold`, `range`, `mix` |
| `eq` | `band_gain`, `output` |
| `filter` | `cutoff`, `resonance`, `filter_type`, `mix` |
| `drive` | `drive`, `tone`, `model`, `mix` |
| `modulation` | `rate`, `depth`, `feedback`, `mix` |
| `delay` | `time`, `feedback`, `tone`, `mix` |
| `reverb` | `size`, `decay`, `damping`, `mix` |
| `pitch` | `shift`, `fine`, `mix` |
| `utility` | `gain`, `width`, `amount`, `drive`, `ceiling`, `range` |

A face can set any control that is not a reading, a trigger or a bypass. The list is a view of the panel, so it stays out of
the canonical serialisation and the fingerprint.

The pages put the Easy controls first (see Pages), on pages named `Easy`, `Easy 2/2`, with no control on two derived pages. With
`omx-panel layout --pages --easy-first` a scanned descriptor takes the `easy` of the descriptor the plugin's package installed
under the same plugin id, as a scan has nothing to read one from. `omx-panel modgui --easy-first` draws the Easy controls as a
MOD GUI's first section and lists them as `modgui:port`.

## Verbatim

For omx-plugins' plugins the descriptor carries what the declaration did, so every generated header,
every built face's description, every MOD GUI and its rasters stay byte-identical when omx-plugins lays
them out through this package; its own `--check` runs hold that.

`test/panel-layout.test.mjs` (`make test`) holds each rule above by value, with an arm per rule that
breaks its input and reads the result change; it lays out omx-contract's example descriptors
(`test/fixtures/descriptors/`, scanned CLAP and LV2, a built instrument). The rule over omx-plugins' own
plugins, which loads their declarations, stays in omx-plugins.

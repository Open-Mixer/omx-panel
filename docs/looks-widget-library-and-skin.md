<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!-- Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com> -->
# Looks: control styles, widget libraries and the skin

Status: Accepted (owner, 2026-11-24). Design spec, not built. It designs within the owner's rulings of 2026-11-19
and 2026-11-24 (section 1) and re-opens neither. A fact checked against a file names the file (this repository at
`origin/devel`; zynthian-ui PR #114 and zynthian-sys PR #40 at their heads); a fact about the console is stated, not
pointed at. Anything else is marked as an assumption. The ten decisions the first rulings left open are ruled in
section 10. Amended 2026-11-28 (the owner, section 11): the `tk` library's skin file is GENERATED from a skin file this
repository keeps, `skins/<skin id>/tk.json`, its words declared in `schema/tk-skin.json`; zynthian-sys commits the
rendering and holds it equal. Section 11 is built; the rest is still design. Amended again 2026-11-28 (the owner, section
12: one skin for the console and Zynthian): the `nuxt` library's skin file, `skins/<skin id>/nuxt.json`, lives here
beside the `tk` one, and the console's token sheet is generated from it. Built 2026-11-30 (omx-panel#288, step 1 of section 8): the `look` domain
(`contract.d/look/look.json`: kinds, styles per kind, the `LOOK_CODES` refusals), `omx-panel look check` (section 6) and
the `library.json` manifests of this repository's two libraries, `native` and `modgui` (`libraries/<library>/`).

A look today is four unrelated things: the console's `style` axis (`vintage | modern`, the console's
`SURFACE_STYLES`), the MOD GUI's `modgui-look` setting (`vintage | console | 3d`,
`schema/modgui-looks.json`), Zynthian's `ZYNTHIAN_UI_LOOK` (`stock | vintage`, zynthian-ui PR #114) and the
`look` field of a plugin's skin package (`docs/skin-package.md`). Each client decides in code what "vintage" means.
This spec makes a look DATA: one shared vocabulary of control kinds and their styles, one skin notion (the skin package
this repository already has, widened), and one gate that refuses a skin a library cannot draw.

## 1. The rulings

**2026-11-24, the owner:**

> "Vintage look is just a skin."
>
> "Vintage look means we can have controls that are drawn using vintage widgets, i.e. a VU meter instead of a
> digital meter, or a different on/off switch or an LED."
>
> "We can choose which widget library we use, apart from skins."

**2026-11-19, the owner** (recorded in the thin-clients decisions; the line on tokens is the record's, not a verbatim
quote): drawing belongs to each toolkit; the toolkits "share NO drawing and NO look tokens". Below the drawing
everything is shared: the panel description, mappings, scale laws, units, gestures, value text, meters. And, in one
line: "every client READS omx-panel's panel descriptions (layout data) and draws them with its own toolkit's
libraries."

**2026-11-28, the owner:** Zynthian's look configurable like a skin, delivered as pull requests: one skin definition,
and everything generated from it (section 11).

**Versioning** (omx-clap-core#123 and the house rule): a contract file is versioned WITH the package that ships it,
and packages follow `0.MAJOR.MINOR-X`. No word in a contract file names a `since` past its package's version.

Read together, and this is what the rest of the spec builds on:

- A **skin** chooses, per control kind, which **style** draws it, and carries the colours, fonts, images and
  metrics a library paints that style with. Vintage is one skin. Nothing else about vintage exists.
- A **widget library** is the drawing code of one toolkit. The client fixes the library; the user picks the skin.
- Because toolkits share no drawing and no look tokens (11-19), the ONLY things shared across libraries are the
  **style vocabulary** (kinds × style names) and **each skin's kind → style choice**. Colours, fonts, images and
  metrics live in **per-library skin files**, one per (skin, library), in the library's own form. The owner ruled this
  split on 2026-11-24 (section 10, decision 1).

## 2. What is and is not a widget library

| Library | Toolkit | Draws | Owner of the drawing |
|---|---|---|---|
| `nuxt` | Nuxt UI / Vue | the console web UI | the console's web UI |
| `tk` | Tk + PIL | Zynthian's UI (its own Tk widgets since 2026-11-19) | zynthian-ui |
| `native` | pugl + NanoVG | the omx-panel native window: every plugin's LV2 X11 UI and `clap.gui` | this repository, `renderer/` |
| `modgui` | HTML + CSS, generated | MOD GUI bundles (`omx-panel modgui`, `omx-modgui-sync`) | this repository, `tools/modgui-gen.mjs` |
| later `gtk`, `qt` | | | their adapters |

**The omx-panel C core and its wasm build are not a widget library.** The behaviour core (`docs/behaviour-core.md`)
holds gestures, scale laws, value text and mappings, and draws nothing. Every library calls it: `native` and the
control surfaces natively, `tk` through ctypes, `nuxt` and the MOD GUI pages through wasm. A style never restates
what the core answers (a position, a step, a value's text); it draws it.

## 3. Control kinds × styles: the `look` domain

The `look` domain is the follow-up `docs/contract-domains.md` already reserves. It is a contract domain of its own,
`contract.d/look/look.json`, owned and shipped by omx-panel (`omx-panel-contract`), versioned with omx-panel. It holds
the shared words, nothing a library paints with.

### 3.1 Kinds

A kind is what a control IS to the person, read from the served description. It is never chosen by a skin.

| Kind | Taken by (from `docs/panel-layout.md`, "The widget") | Its state, the same in every style |
|---|---|---|
| `knob` | a travel | the position the core gives (0..1), the value text, the default's position |
| `fader` | a travel the declared panel draws as a fader | the same as `knob` |
| `on-off` | a toggle (today `switch`) | on or off |
| `momentary` | a trigger (today `switch`) | pressed or released |
| `selector` | a choice | the index, the labels |
| `meter` | a read-only travel in a level unit | the reading and peak marker in the meter mode its style asks for (`peak`, or `vu`: VU ballistics, 300 ms), computed by the shared C core over omx-dsp's view law; its range and unit, its `held` |
| `lamp` | a meter's clip word (`clip: true`); a processor's engaged state | lit or dark |
| `display` | any other read-only control | the value text |
| `curve` | a section's graph | the points the host computes, the axis |

`xy` stays reserved, as in the panel domain. The kinds are the panel domain's words: `on-off` and `momentary` (the
split of `switch`) and `lamp` join `PANEL_STANDARD_WIDGETS`, a change to the served description (decision 3). How a
kind looks (`dot`, `jewel`, `led`, ...) is a style, a word of the `look` domain; the `look` domain names the kinds it
styles by reference to the panel domain and restates none.

**One state per kind.** A style draws the kind's state and nothing else. It never integrates, smooths or holds a value
the state does not carry (a meter's VU ballistics are the core's meter mode, not the style's), and it reads no control, parameter or meter the kind does not name. Two styles of one kind
fed the same state stream show the same thing.

### 3.2 Styles

A style is a name for a way of drawing one kind. The domain lists them per kind; each is an `oneOf` word
`{ const, title, description, since }` with `since` an omx-panel `0.MAJOR.MINOR`. The first list is what some library
draws today, so no word is invented. `needle-vu` asks the core for the `vu` meter mode and `bar` for `peak`, so
every library drawing a style draws the same reading:

| Kind | Styles | Drawn today by |
|---|---|---|
| `meter` | `bar`, `needle-vu` | `bar`: native, modgui, nuxt; `needle-vu`: modgui's vintage dials (`.omx-vu`) |
| `on-off` | `flat`, `toggle-switch`, `keycap`, `led` | `flat`: native, nuxt; `toggle-switch`: tk PR #114's pill and thumb (decision 6); `keycap`: modgui 3d's raised keycap with its pressed state (decision 6); `led`: modgui's bypass LED |
| `momentary` | `key` | modgui's look keys |
| `knob` | `flat`, `metal` | `flat`: native, modgui console; `metal`: modgui vintage film strip, tk PR #114 |
| `fader` | `flat`, `metal` | `metal`: modgui's `fader-vintage.svg` |
| `selector` | `segments` | tk PR #114, native |
| `lamp` | `dot`, `jewel` | `dot`: omx-panel PR #217's frame lamp; `jewel`: PR #219's period peak lamp |
| `display` | `glass` | every library |
| `curve` | `glass-trace` | every library |

A style is a word, never a drawing: the domain says what the style SHOWS (a needle on an arc over the meter's range; a
lever with two rest positions), and each library draws it its own way.

## 4. The skin

There is one skin notion: the skin package of `docs/skin-package.md`. Today it is scoped to one plugin (the
directory is the plugin id). This spec adds a second scope to the same format, the **house skin**, and moves the
look out of code into it.

### 4.1 The house skin package

```
<skin id>/                 a house skin: default, vintage, 3d, stock
  skin.json                scope "house", the shared part
  i18n/<lang>.json         the skin's name
```

The package holds the shared part only. A skin's colours, fonts, images and metrics are in per-library skin files,
each in its library's own repository (section 4.1, below the table).

`skin.json` (house scope) holds:

| Field | Meaning |
|---|---|
| `scope` | `house`; absent means a plugin skin, as today |
| `id` | the skin id, the directory's name |
| `contract` | the omx-panel `0.MAJOR.MINOR` whose `look` domain the file was written against |
| `licence` | the SPDX expression of everything in the package |
| `labelKey` | the skin's name, translated in `i18n/` |
| `styles` | kind → style, **every kind**: a skin missing a kind is refused by the kind's name; no default fills it |
| `defaults` | the skin's default `theme`, `accent` and `finish`; the user's choice beats them (decision 7) |

The per-library files hold the colours, fonts, images and metrics. Each lives in its library's own repository, keyed
by skin id (decision 4): the console's web UI for `nuxt`, zynthian-sys for `tk` (`config/ui-looks/<skin id>.sh`), this
repository for `native` and `modgui`. Their form is the library's: `nuxt` a token block
`tokens.css` reads, `tk` the `ZYNTHIAN_UI_*` file zynthian-sys installs, `native` the role values `read_look` takes
(`schema/look-roles.json` is that library's schema, no longer a cross-toolkit one), `modgui` a look of
`schema/modgui-looks.json`. Each file names the skin id and the `contract` it was written for, and the library's own
check validates it (every role it reads present, for every theme, accent and finish the user may pick; contrast
floors; files under its own tree). omx-panel validates the shared part only.

**Amended 2026-11-28 for `tk` (section 11):** the `tk` file's source is `skins/<skin id>/tk.json` in this repository,
and `omx-panel skin --library tk <skin id>` renders the `ZYNTHIAN_UI_*` file zynthian-sys installs. zynthian-sys
commits that rendering, never a hand edit of it. Only `tk` reads the file: no other library's tokens are in it and it
is read by no other library, so the 11-19 split stands.

### 4.2 The plugin skin

A plugin skin keeps every field it has. Its `look` field names a house skin id, and that is all a plugin skin says
about looks: it carries no kind → style map of its own (decision 5).

### 4.3 Versioning

**Amended 2026-11-30 (the owner's ruling of 2026-11-25, "a domain's info.version is its vocabulary's own version"):**
the `look` domain's `info.version` is its own line, `0.1.0` at its first version and raised only when its own words
change, never a release of omx-panel, as the `panel` and `gestures` domains already are; every word's `x-since` is the
domain version that first carried it. A skin's and a library manifest's `contract` is that domain's `0.MAJOR.MINOR`
(`"0.1"` today). A reader accepts a `contract` with the domain's own `0.MAJOR` and a MINOR at or below its own; any
other is `look.skin.contract-mismatch` for a skin and `look.library.contract-mismatch` for a library. A new style is a MINOR; a removed or renamed one a MAJOR. The house skins
are versioned with the package that ships them, a per-library skin file with its library's package.

Decision 10 is read through the same 2026-11-25 ruling: the panel domain is on its own `0.1.0` line
(`test/panel-domain-x-since.test.mjs`), not on omx-panel's release.

## 5. The widget-library contract

A library claims styles by a manifest, `library.json`, in its own repository, shipped with it:

```json
{ "library": "tk", "contract": "0.17", "styles": { "meter": ["bar"], "knob": ["metal"], "...": [] } }
```

To claim a style a library:

1. **draws every state of the kind** (section 3.1), including the lamp's lit and dark and a meter's unheld caption;
2. **reads only the kind's state and its own skin file**: no other library's tokens, no pinned copy of another
   toolkit's values;
3. **asks the behaviour core** for every position, step and value text, and draws it;
4. **passes the style's fixtures**: a state stream per kind (the shape of today's `meter-surfaces` streams) whose every
   tick it draws, measured by its own harness: what is lit, where the needle or fill stands, in the tolerance the
   style's fixture names. The fixtures are omx-panel's, in the `look` domain's test data; the pictures are each
   library's;
5. **refuses a skin naming a style it does not claim**, by name (`look.skin.style-unclaimed`, args `skin`, `library`,
   `kind`, `style`), and draws the `default` skin whole. It never substitutes one style for another, control by
   control.

## 6. The conformance gate

Two rules, checked by one tool, `omx-panel look check --skins <dir> --library <library.json>`:

- **A shipped skin naming a style a shipping library lacks is refused by name.** For every house skin a package ships
  and every library that package ships it to, every style in its `styles` must be in the library's claim.
- **Every library implements every style its shipped skins name**, and claims no style the domain does not list
  (`look.library.style-unknown`).

Where it runs: in each library's CI against the skins that library ships with (zynthian-ui against zynthian-sys's
skins, the console's web UI against the console's, omx-panel against its own for `native` and `modgui`), and in the CI of
any package that ships a skin. The refusal codes are the `look` domain's (`LOOK_SKIN_CODES`), each with its sentence in
`schema/codes.json` and the catalogs, never reworded. Like every guard, the gate lands with a sabotage arm: a skin with
one style its library lacks must turn it red.

The default skin is held to a stricter rule: every library claims every style it names, since it is what a refused
skin falls back to.

**Amended 2026-11-30 (omx-panel#288, the code space):** the look gate's codes live in the one panel sheet
(`schema/codes.json`), whose code words are all `panel.*` (`PanelCode`), as the gestures' refusals are
`panel.gesture.*`. So every `look.*` code this spec names is spelled `panel.look.*` on the wire:
`panel.look.skin.style-unclaimed`, `panel.look.skin.style-unknown`, `panel.look.skin.kind-missing`,
`panel.look.skin.contract-mismatch`, `panel.look.library.style-unknown`, `panel.look.library.contract-mismatch`.

## 7. Selection

- **The library is fixed by the client.** The console draws with `nuxt`, Zynthian with `tk`, a plugin window with
  `native`, mod-ui with `modgui`. No client offers a choice of library at run time; "choose which widget library we
  use" is a build and packaging choice per client.
- **The skin is chosen by the user or the config**, by id, through the client's existing setting, which now carries a
  skin id: the console's `/surface/preferences` `style` row (`vintage | modern` becomes the skin id), Zynthian's
  `ZYNTHIAN_UI_LOOK`, the MOD GUI's `modgui-look` (`--look`, `OMX_MODGUI_LOOK`), a plugin window's instance config. A
  plugin skin's `look` is a default the client's own choice beats, as today.
- **The skins shipped:** `default` (the flat styles: today's console `modern` and MOD GUI `console` look), `vintage`
  (`meter: needle-vu`, `on-off: toggle-switch`, `knob: metal`, `fader: metal`, `lamp: jewel`, ...), `3d` (the MOD
  GUI's `3d` look, `on-off: keycap`; nothing developed is dropped) and `stock` (Zynthian's upstream drawing, a skin
  like any other, decision 2; the words for its styles are added to section 3.2 from the `tk` library's inventory,
  each naming the upstream file that draws it, and only `tk` ships it).
- **A fresh install selects `vintage` on every client**, as today (decision 2). `default` is what a refused skin falls
  back to (section 5).
- Theme, accent and finish (the console's look axes: theme `dark | light | hc`, eight accents, three finishes) are
  the user's axes in every skin; a skin only sets their defaults (`defaults`, decision 7).

## 8. Migration of what exists

| Piece | Becomes |
|---|---|
| omx-panel #13 / PR #217, the clip lamp | the `lamp` kind's `dot` style in `native` and `modgui`; its state is the meter's clip word, unchanged. Lands as it is. |
| omx-panel PR #219, the vintage VU peak lamp | `meter: needle-vu` and `lamp: jewel` in `modgui`, worn because the vintage skin names them, not because the look is `vintage`. Its ruling "the renderer and Tk draw the description's frames in every look" is replaced by the gate: once `native` and `tk` ship the vintage skin they must claim `needle-vu` and `jewel`. |
| `schema/modgui-looks.json` (`vintage`, `console`, `3d`) | three house skins (`console` becomes `default`); each look's tokens become the `modgui` library's file for that skin id, in this repository, its knob and fader drawings that library's `metal` styles, the 3d keys its `keycap` |
| `schema/look-roles.json`, `tools/look.json` | the `native` library's skin-file schema and its `default`/`vintage` files. The claim that the Zynthian UI and the console are held to them ends (11-19: no shared look tokens) |
| `tools/look/console-vintage.json`, `tools/look-pin.mjs`, `tools/look/console-map.json` (`docs/modgui.md` "The map") | retired (decision 8): the MOD GUI's pin of the console's vintage tokens is shared look tokens under 11-19. The MOD GUI gets its own vintage file, holding the values the pin carries today as its own, and the console's `tokens.css` is no longer read by this repository |
| zynthian-ui PR #114, the Tk vintage controller | re-scoped to `tk` style implementations: `knob: metal`, `on-off: toggle-switch` (its pill and thumb), `selector: segments`, `display: glass`, plus a `library.json`. The `ui_look == "vintage"` rebinding of the controller class goes: the controller picks each drawing from the skin's `styles`. The seven-token refusal stays, as the `tk` skin file's check. |
| zynthian-sys PR #40, `config/ui-looks/openmixer-vintage.sh` | the vintage skin's `tk` file, `config/ui-looks/vintage.sh` (keyed by skin id), GENERATED from `skins/vintage/tk.json` (amended 2026-11-28, section 11): its "hand-kept" header and pin go, the generator writes both. `stock.sh` is the `tk` file of the `stock` skin (decision 2), generated from `skins/stock/tk.json`. |
| the console's `SURFACE_STYLES`, the `data-style` stamp | the skin id; each `nuxt` atom draws the style its kind is mapped to |
| `PANEL_LABELS` (PR #217) | unchanged: a style's words (`unheld`, a VU's scale legend) are keys there; a skin repaints, it never speaks |

The order of work: (1) the `look` domain with kinds, styles and codes, and `omx-panel look check`; (2) the house-scope
skin schema, the `on-off`, `momentary` and `lamp` kinds in the panel domain, the `vu` meter mode in the core, the panel
domain on omx-panel's version, and the `default`/`vintage`/`3d`/`stock` packages with this repository's `native` and
`modgui` files; (3) each library's
`library.json` and its gate, red where it lacks a style its skins name; (4) the libraries close their reds; (5) the
clients' settings carry skin ids.

## 9. Ruled out

- **A look-specific screen, page, layout or control set.** A skin changes how a control is drawn, never which controls
  exist, their order, their pages or their words.
- **A code branch on a skin or look id** (`isVintage`, `ui_look == "vintage"`, `if (look == VINTAGE)`). Drawing code
  branches on the style its kind is mapped to, never on the skin's name; each library's test refuses a skin id
  literal in its drawing code, as `test/modgui-no-retyped-look.test.mjs` refuses a colour today.
- **A style with state of its own**: ballistics, hold or smoothing a style adds. VU ballistics (300 ms) are a meter
  mode, `vu`, computed in the shared C core so every library draws the same reading; `needle-vu` asks for that mode
  and only draws it (decision 9).
- **A stand-in**: a library drawing another style, or a skin missing a kind filled by a default.
- **Shared drawing or shared look tokens between libraries** (11-19). Only the vocabulary and the kind → style map are
  shared.
- **Code in a house skin.** A plugin skin may carry a `view`; a house skin carries data only.

## 10. Decisions, ruled

The owner accepted this spec on 2026-11-24 with the answer beside each question. The body above is written to them.

1. **Confirm the split:** libraries share only the style vocabulary and each skin's kind → style map; colours, fonts,
   images and metrics live in per-library skin files (11-19 "no shared look tokens" read with 11-24 "vintage is just a
   skin").
   **RULED (owner, 2026-11-24):** yes, the split as written.
2. **The default selection:** two skins `default` (flat) and `vintage` ship; which one a fresh install selects, per
   client (today vintage everywhere), and whether Zynthian's `stock` is a skin of its own.
   **RULED (owner, 2026-11-24):** a fresh install selects `vintage` on every client, as today; Zynthian's `stock` IS a skin.
3. **Where the new kinds live:** `on-off` / `momentary` (splitting `switch`) and `lamp` as panel-domain widgets
   (`PANEL_STANDARD_WIDGETS`, a served-description change) or as look-domain words over the panel's.
   **RULED (owner, 2026-11-24):** `on-off`, `momentary` and `lamp` are kinds and go into the panel domain's `PANEL_STANDARD_WIDGETS`; their looks (`dot`, `jewel`, `led`) are look-domain styles.
4. **Where per-library skin files live:** inside the house skin package (one directory per library), or in each
   library's repository keyed by skin id (closer to the 11-19 ownership, wider to gate).
   **RULED (owner, 2026-11-24):** each library's per-library skin files live in that library's repository, keyed by skin id.
5. **Per-plugin styles:** may a plugin skin carry its own `styles` (a plugin whose panel is a VU meter under any skin),
   or only name a house skin.
   **RULED (owner, 2026-11-24):** no: a plugin skin names a house skin and carries no kind -> style map of its own.
6. **Style names beyond the owner's examples:** Zynthian's pill-and-thumb switch is `flat` or `toggle-switch`; the
   MOD GUI 3d keycap is `toggle-switch` or a style of its own.
   **RULED (owner, 2026-11-24):** the pill-and-thumb is `toggle-switch`; the MOD GUI 3d keycap is a style of its own, `keycap`.
7. **Theme, accent, finish:** remain user axes inside every skin (each per-library file carries every axis value), or
   a skin may fix them (vintage = dark, aluminium).
   **RULED (owner, 2026-11-24):** theme, accent and finish are user axes in every skin; a skin only sets their defaults.
8. **The MOD GUI's pin of the console's vintage tokens** (`tools/look/console-vintage.json`, `docs/modgui.md` "The map"):
   kept as a deliberate likeness, or retired as shared look tokens under 11-19.
   **RULED (owner, 2026-11-24):** retire the pin; the MOD GUI gets its own vintage file.
9. **`needle-vu` and ballistics:** the needle draws the same reading as the bar (the 11-24 "same control state"), or a
   VU's 300 ms integration (`tools/look/geometry.json` `vu.tauMs`, today in the MOD GUI's dials) is allowed as part of
   the style.
   **RULED (owner, 2026-11-24):** `needle-vu` applies VU ballistics (300 ms), computed in the shared C core as a meter mode, so every library gets the same reading; the style only draws it.
10. **The panel domain's own version line** (`contract.d/panel/panel.json` `info.version` 1.3.0): moves to omx-panel's
    `0.MAJOR.MINOR` with the `look` domain, under the versioned-with-its-package rule, or keeps its line.
   **RULED (owner, 2026-11-24):** yes: the panel domain moves to omx-panel's `0.MAJOR.MINOR` (omx-clap-core#123).

## 11. The `tk` skin file, generated (owner, 2026-11-28)

The owner asked for Zynthian's look to be configurable like a skin: one skin definition, and the Zynthian preset
generated from it. Until 2026-11-28 the preset was a hand-kept file of zynthian-sys (`config/ui-looks/*.sh`, its header
"hand-kept from the console tokens until their generator lands", a hand-kept sha-256 pin), and the Tk controller's
geometry was constants in zynthian-ui's `zyngui/zynthian_gui_controller_tk.py` (the tick ring, the knurl, the cap, the
marker's 12 degrees, the switch's pill). This section amends decision 4 for `tk` and only for `tk`.

**Where it lives.** `skins/<skin id>/tk.json`, one per house skin `tk` ships (`stock`, `vintage`). The file holds:

| Field | Meaning |
|---|---|
| `skin` | the skin id, the directory's name |
| `library` | `tk` |
| `contract` | the omx-panel `0.MAJOR.MINOR` of `schema/tk-skin.json` it was written against (section 4.3's rule) |
| `title` | the preset's first line, the name the web configurator lists it by |
| `values` | token name to value, every token the declaration requires of the skin and no other |

**The words.** `schema/tk-skin.json` declares every token the `tk` library reads, once: its name (the `ZYNTHIAN_UI_*`
variable zynthian-ui reads), its type (`colour`, `font`, `word` with its values, `number`, `integer`), its unit and range
for a number, what it paints, the omx-panel release it arrived in (`since`), and who reads it: `ui` (every skin: the
sixteen colours, the font, the six grid colours, `ZYNTHIAN_UI_LOOK`) or `tk-drawing` (the Tk controller drawing that
`ZYNTHIAN_UI_LOOK=vintage` selects: its seven colours and its geometry). A skin that selects that drawing carries every
`tk-drawing` token; a skin that draws `stock` carries none (stock reads none). The order of the declaration is the order
of the preset's lines. Neither the generator nor its tests list a token: both read the declaration.

The geometry tokens, each the constant it replaces (the vintage skin carries those values, so its drawing is unchanged):

| Token | Vintage | Unit |
|---|---|---|
| `ZYNTHIAN_UI_KNOB_TRAVEL` | 270 | degrees, the pointer's travel centred on 12 o'clock |
| `ZYNTHIAN_UI_KNOB_TICKS` | 11 | ticks on the ring, evenly over the travel |
| `ZYNTHIAN_UI_KNOB_TICK_OUT`, `_TICK_IN` | 0.97, 0.86 | of the knob's radius |
| `ZYNTHIAN_UI_KNOB_TICK_WIDTH` | 0.018 | of the knob's diameter |
| `ZYNTHIAN_UI_KNOB_RIM` | 0.81 | of the radius |
| `ZYNTHIAN_UI_KNOB_SHADE_DROP` | 1/48 (0.020833333333333332) | of the diameter, the drop shadow's offset |
| `ZYNTHIAN_UI_KNOB_SHADE_ALPHA` | 128 | of 255 |
| `ZYNTHIAN_UI_KNOB_KNURL`, `_KNURL_LINES` | 0.73, 24 | of the radius; lines round the knurl |
| `ZYNTHIAN_UI_KNOB_CAP`, `_CAP_STEPS`, `_CAP_SHRINK` | 0.70, 24, 0.95 | of the radius; the gradient's discs; how far the last disc shrinks |
| `ZYNTHIAN_UI_KNOB_CAP_FOCUS_X`, `_CAP_FOCUS_Y` | 0.35, 0.3 | of the cap's box, where its highlight sits |
| `ZYNTHIAN_UI_KNOB_POINTER_FROM`, `_POINTER_TO` | 0.21, 0.63 | of the radius |
| `ZYNTHIAN_UI_KNOB_POINTER_WIDTH`, `_POINTER_WALL` | 0.05, 0.025 | of the radius |
| `ZYNTHIAN_UI_KNOB_POINTER_SHADE`, `_POINTER_LIGHT` | 0.5, 0.25 | the walls' mix toward black and white |
| `ZYNTHIAN_UI_KNOB_MARKER_GAP`, `_MARKER_ARC`, `_MARKER_LINE` | 2, 12, 0.03 | px outside the tick ring; degrees; of the radius |
| `ZYNTHIAN_UI_SWITCH_HEIGHT`, `_LENGTH`, `_RAISE`, `_THUMB_PAD`, `_TEXT_DROP` | 0.5, 2, 0.25, 2, 0.5 | of the radius; of the height; of the radius; px; of the radius |
| `ZYNTHIAN_UI_SELECTOR_HEIGHT`, `_WIDTH`, `_RAISE`, `_CORNER`, `_INSET`, `_TEXT_DROP` | 0.5, 1.6, 0.25, 0.5, 2, 0.5 | of the radius; of the radius; of the radius; of the height; px; of the radius |
| `ZYNTHIAN_UI_DISPLAY_WIDTH`, `_HEIGHT`, `_GRID`, `_GRID_INK`, `_INSET_OUTER`, `_INSET_INNER` | 1.8, 0.9, 12, 0.1, 0.5, 0.25 | of the radius; of the radius; px; the grid's mix toward the legend; the insets' mix toward black |
| `ZYNTHIAN_UI_FRAME_WIDTH` | 2 | px, the selection frame |

What stays code: the supersampling factor (how the face is anti-aliased, not how it looks) and the legibility floors (a
pill or a strip is never under 8 px, a line never under 1 or 2 px).

**The generator.** `omx-panel skin --library tk <skin id | skin directory>` prints the preset; `--list` prints the ids of
the skins that carry a `tk` file. The preset is the format `sbin/omx-ui-look.sh` applies, byte for byte the same every
time: the title line, two lines saying it is generated and from what, the pin (`# pin sha256:<hex> (sha256 of KEY=value
lines below, in order)`, the generator's own sum), then `export KEY="value"` in the declaration's order. A skin is
refused by name, nothing printed, exit 1: a token missing, a token the declaration does not know, a value off its type,
values or range, a `tk-drawing` token in a skin that draws stock, a `skin` that is not its directory's name, a
`contract` of another `0.MAJOR` or a later MINOR.

**The consumers.** zynthian-sys commits each rendering as `config/ui-looks/<skin id>.sh` and holds it equal to the
generator's output (red on a hand edit, red on a skin with no preset or a preset with no skin). zynthian-ui reads every
`tk-drawing` token by its name and refuses, by name, a `vintage` preset short of one, as it refuses a short colour set:
no default is filled in.

**The console was not changed by this section.** Section 12 rules the question it left open: the `nuxt` file of a
skin lives in `skins/<skin id>/` too.

## 12. The `nuxt` skin file: one skin for the console and Zynthian (owner, 2026-11-28)

The owner ruled one skin for both hosts: the console's colours, its font and its controllers' finish (the knob's
metal, the switch, the display) come from the same skin that renders Zynthian's look preset. Until then the console's
`tokens.css` took the roles' defaults of `schema/look-roles.json` (through `emitLook`) and kept the finish metal as
literals of its own source sheet, so a new skin changed Zynthian and left the console as it was. This section amends
decision 4 for `nuxt`, as section 11 did for `tk`: the `nuxt` library's per-library file lives in this repository,
keyed by the same skin id. Decision 1 stands: the two files of one skin share no token. Each states its values in its
library's own words (a CSS custom property here, a `ZYNTHIAN_UI_*` variable there); the skin is one directory,
`skins/<skin id>/`, and one id, not one file.

**Where it lives.** `skins/<skin id>/nuxt.json`, beside `tk.json`, for every house skin the console draws (`vintage`
today; `stock` is Zynthian's own and has no `nuxt` file). `examples/house-skins/brass/nuxt.json` is the demonstration
skin's, so one example changes both hosts. The file holds:

| Field | Meaning |
|---|---|
| `skin` | the skin id, the directory's name |
| `library` | `nuxt` |
| `contract` | the omx-panel `0.MAJOR.MINOR` of `schema/nuxt-skin.json` it was written against (section 4.3's rule) |
| `title` | one line, what the skin is |
| `look` | the four axes the skin's values paint, `theme`, `accent`, `finish`, `style`, each a word the console has (decision 7: the axes stay the user's, a skin sets their defaults) |
| `values` | token name to value, every token the declaration requires and no other |

**The words.** `schema/nuxt-skin.json` declares the library's tokens once, in two parts. The first is by reference:
every colour role of `schema/look-roles.json` and its font pair (`--font-ui`, `--font-file`); the declaration names the
file and lists none of them, so a role added there is a token of every `nuxt` skin the same day. The second is the
console's chrome, which the role file says is not a role ("finish and selection colours ... are a host's chrome"):
the ground (`--bg`), the meter's unlit track (`--meter-track`), the display's grid and the fader's slot (`--glass-grid`,
`--fader-slot`), the controllers' painted lines (`--fader-cap-line`, `--cap-legend`) and the ten finish tokens of the
metal (`--knob-face`, `--knob-edge`, `--knob-cap-hi`, `--knob-knurl`, `--fader-cap`, `--fader-cap-ridge`,
`--fader-cap-groove`, `--btn-face`, `--toggle-face`, `--screw`). Each carries its type (`colour`: `#rgb`, `#rrggbb`,
`rgb()` or `rgba()`; `font`; `file`), what it paints and the release it arrived in.

**The generator.** `omx-panel skin --library nuxt <skin id | skin directory>` prints the console's token set as JSON,
the same bytes every time: a generated `$comment`, `skin`, the four axes, and `tokens`, the roles in the role file's
order, then the font pair, then the chrome in the declaration's order. It is the shape `emitLook` printed (the four axes
and a flat `tokens` map), so the console's generator reads one in place of the other. The package exports the same
as a function, `@openmixer/omx-panel/skin`'s `emitSkin('nuxt', <skin id | directory>)`, returning that text or throwing
with every refusal. `--list` prints the ids of the skins that carry a `nuxt` file. A skin is refused by name, nothing
printed, exit 1: a token missing, a token the declaration does not know, a value off its type (a brace or a semicolon is
off every type: the value is written into a sheet), an axis missing, a `skin` that is not its directory's name, a
`contract` of another `0.MAJOR` or a later MINOR.

**The vintage skin is the roles' defaults.** `skins/vintage/nuxt.json` values every role and the font at the default
`schema/look-roles.json` gives it and names the role file's `look`; `test/skin-nuxt.test.mjs` holds them equal, so the
two cannot drift while the role file keeps its defaults (the renderer and the MOD GUI read them). The chrome is the
console's aluminium finish and dark theme as its sheet declared them on 2026-11-28, so the console's sheet generated
from the vintage skin is the sheet it had.

**The consumer.** The console's token generator reads the skin through the installed package
(`emitSkin('nuxt', 'vintage')`, the skin a fresh install selects, decision 2) and fills the `@look` slots of its own
source sheet with it. The slot law is unchanged: every name the skin publishes is a slot where the skin's axes win, so a
console literal for one is refused by name, and a hand edit of the generated sheet is red against the generator's
output.


## 13. The house skin's shared part, and the styles every client reads (omx-panel#288, 2026-11-30)

Step 2 of section 8, the part every client needs to draw one skin: the shared `skin.json` of section 4.1 lives beside the
per-library files, `skins/<skin id>/skin.json`, for `default`, `vintage` and `3d`; its shape is
`schema/house-skin.schema.json` and its `styles` are held to the `look` domain by `omx-panel look check --skins skins`
(every kind named, every style listed; `make look-gate`). `stock` gets its `skin.json` when its words are added from
the `tk` library's inventory (section 7); until then it has none, and its renderings carry no styles.

Each per-library rendering carries the skin's kind -> style map, the one thing libraries share (decision 1), so a client
reads its skin's styles from the file it already reads and never from a second source:

- the `tk` preset adds, after the token lines and inside the pin, one `export ZYNTHIAN_UI_STYLE_<KIND>="<style>"` per kind
  in `LOOK_KINDS` order (`<KIND>` the kind upper-cased, `-` as `_`: `ZYNTHIAN_UI_STYLE_ON_OFF`); zynthian-ui's controller
  picks each drawing from them (section 8, PR #114's row) and claims its styles in its own `library.json`;
- the `nuxt` token set adds `styles`, the same map, after `tokens`; the console's atoms draw the style their kind is
  mapped to (section 8, the `SURFACE_STYLES` row).

A skin whose `skin.json` fails the gate renders nothing (exit 1, the gate's codes). A skin with no `skin.json` renders as
before.

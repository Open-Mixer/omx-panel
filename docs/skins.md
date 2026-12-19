<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!-- Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com> -->
# Skins: one look for the console and Zynthian

A skin is how the controls look: the colours, the font, the metal of the knobs and faders, and on Zynthian the shape
of the Tk controllers. One skin is drawn by both hosts. The OpenMixer console reads it through its web UI, Zynthian
through the look preset it applies, so a skin changed once changes both.

The rules behind this page are the design of the looks, [looks-widget-library-and-skin.md](looks-widget-library-and-skin.md),
sections 11 and 12. A plugin's own skin, which lays out one plugin's panel, is a different thing:
[skin-package.md](skin-package.md).

## The skins that ship

| skin | console | Zynthian |
| --- | --- | --- |
| `vintage` | the console's default look: dark, orange accent, aluminium knobs | the OpenMixer vintage look, with its own drawing of the Tk knobs, switches and displays |
| `stock` | none (Zynthian's own look) | Zynthian's stock colours and controllers |

`examples/house-skins/brass` is a demonstration skin, not installed: warm wood and brass knobs on both hosts. It is
the one to copy when you make your own.

A skin is one directory, `skins/<skin id>/`, holding one file per host:

```
skins/<skin id>/
  tk.json      Zynthian's look: the ZYNTHIAN_UI_* values, colours and controller geometry
  nuxt.json    the console's look: the CSS tokens of its web UI
```

A skin may carry one file or both. The two share no token: each says its values in its own host's words, under the same
skin id.

## Rendering a skin for each host

`omx-panel skin` renders a skin for one host, named by `--library`:

```sh
omx-panel skin --library tk --list        # the skins with a Zynthian file: stock, vintage
omx-panel skin --library nuxt --list      # the skins with a console file: vintage
omx-panel skin --library tk vintage       # Zynthian's look preset, as zynthian-sys installs it
omx-panel skin --library nuxt vintage     # the console's token set, as JSON
```

A skin is named by its id, or by a directory that holds it (`omx-panel skin --library tk examples/house-skins/brass`).

`--library tk` prints the preset Zynthian applies: a title, two lines saying it is generated and from what, a pin
(the SHA-256 of the lines below it), then one `export ZYNTHIAN_UI_...="value"` per token. zynthian-sys keeps one such
file per skin under `config/ui-looks/`, always the generator's output and never a hand edit, and
`omx-ui-look.sh <look>` writes the chosen one into `zynthian_envars.sh`; the UI reads it when it starts.

`--library nuxt` prints the console's token set: the skin id, the four look axes its values paint (`theme`, `accent`,
`finish`, `style`) and a `tokens` map, every colour role, the font pair, then the console's chrome (the ground, the
meter track, the knob, fader, button, switch and screw metal). The console's web UI builds its style sheet from it.
Programs can get the same text from the package: `emitSkin('nuxt', 'vintage')` from `@openmixer/omx-panel/skin`.

The output is the same bytes every time, so a host can commit it and hold it equal to the generator.

## Adding a skin

1. Copy the demonstration skin and give it its id. The id is the directory's name and the `skin` field of each file:

   ```sh
   cp -r examples/house-skins/brass skins/mine
   ```

   then set `"skin": "mine"` and a `title` in `skins/mine/tk.json` and `skins/mine/nuxt.json`.

2. Change the values. `schema/tk-skin.json` and `schema/nuxt-skin.json` list every token each host reads, with its
   type, its unit and range where it has one, and what it paints. A skin carries every token its host requires, and no
   other. In `nuxt.json`, `look` names the axes your values paint.

3. Render it for each host. A skin that is wrong is refused by name, nothing is printed and the exit status is 1:

   ```
   $ omx-panel skin --library nuxt skins/mine
   omx-panel skin: refused: skin mine: --bg is missing
   ```

   The colours are measured too. A text colour too close to the surface it is drawn on is refused with the contrast it
   measures and the floor it needs:

   ```
   omx-panel skin: refused: skin mine: --ink #2b1d12 measures 1.00:1 on --surface #2b1d12, under its 4.5:1 floor
   ```

   The other refusals: a token the declaration does not know, a value of the wrong type or outside its range, a `skin`
   that is not the directory's name, a missing look axis, and a `contract` newer than this omx-panel.

4. Use it. On Zynthian, write the preset into zynthian-sys's looks (`omx-panel skin --library tk skins/mine >
   config/ui-looks/mine.sh`) and apply it with `omx-ui-look.sh mine`. On the console, the web UI makes a style sheet
   from a skin directory (`node tokens/generate.mjs --skin <dir> --out <dir>` in its `packages/web-ui`), without
   touching the sheet it ships.

5. To ship it with omx-panel, keep it under `skins/` and open a pull request; every installed skin is then listed by
   `--list`.

`contract` in each file is the omx-panel version the skin was written against. A skin written for an older 0.MAJOR, or
for a newer release than the installed one, is refused, so a skin never silently loses a token it relied on.

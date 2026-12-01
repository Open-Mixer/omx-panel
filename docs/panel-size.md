<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!-- Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com> -->
# How a panel uses the room it is given

A plugin's panel is drawn into whatever space the host gives it: a strip of the console, the panel area of a
Zynthian screen, a window. From omx-panel 0.17.6 a panel uses that space instead of sitting small in a corner of it.

## Larger widgets when there is room

When the space is larger than the panel needs, the whole panel grows: every knob, switch, selector, fader, display,
curve and meter, and the text, by one factor. The skin's proportions stay as they are, so a grown panel looks like the
same panel, larger, never like small controls in a large empty frame.

The growth stops at twice the panel's natural size (a 48 px knob is drawn at most 96 px, about the size of Zynthian
V5's own controllers). When the space is smaller than the panel needs, the panel shrinks to fit, as before.

## Columns for a tall panel on a wide screen

A tall panel, many sections one above the other, used to keep its single column on a wide screen and leave most of the
width empty. Now, when the height is what limits it, its sections flow into columns:

- the sections keep their order, top to bottom and then left to right; the meters come after the last section;
- the split taken is the one whose tallest column is shortest, so the columns come out as even as the sections allow;
- the title spans every column;
- nothing is cut off or hidden: a column only changes where a section stands, never what it holds.

Columns are used only when they draw the panel larger. A panel shown at its natural size, or already at its largest,
keeps its single column, and a plugin's MOD GUI face is not changed.

## What it looks like

Zynthian V5, 800x480, the panel beside Zynthian's own controllers.

omx-multiband went from 258x438 px in one column to 596x340 in two, the bands then the output and the meters:

| before | after |
| --- | --- |
| ![omx-multiband before](shots/zynthian-v5-multiband-easy-before.png) | ![omx-multiband after](shots/zynthian-v5-multiband-easy-after.png) |

omx-delay's Taps page went from 282x438 to 554x438, Delay then Taps:

| before | after |
| --- | --- |
| ![omx-delay Taps before](shots/zynthian-v5-delay-taps-before.png) | ![omx-delay Taps after](shots/zynthian-v5-delay-taps-after.png) |

omx-comp, the Easy page, from 510x438 to 572x438:

| before | after |
| --- | --- |
| ![omx-comp before](shots/zynthian-v5-comp-before.png) | ![omx-comp after](shots/zynthian-v5-comp-after.png) |

A panel whose width was already the limit (omx-eq8 on V5) is drawn as before. On Zynthian V4's smaller screen every one
of these draws at the same size or larger.

## Changing the limit

The limit is `fill.maxScale` in `tools/look/geometry.json` (installed as
`/usr/share/omx-panel/tools/look/geometry.json`): `2` by default, `1` to keep panels at their natural size and never
grow them. The installed file is the package's, so an upgrade puts its value back. The rule in full is in [renderer.md](renderer.md).

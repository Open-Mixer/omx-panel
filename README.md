<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!-- Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com> -->
# omx-panel

Panels for audio plugins, generated from what the plugin declares. Give any LV2 or CLAP plugin a panel
without drawing one: a MOD GUI for MOD and Zynthian, pages for a controller, a layout for a host, all from
the plugin's own declaration, in the omx look, vintage or modern.

`omx-modgui-sync` gives a generated MOD GUI to every installed LV2 plugin that ships none.
`omx-complement-sync`, run by hand, carries the port groups an LV2 plugin lacks to the programs that read
LV2 through lilv; the automatic pass leaves that out for now, because plugin-hostd refuses a plugin in a
bundle that replaces its own. Neither touches an installed bundle.

## Install

Fedora 45 (x86_64, aarch64):

```
sudo dnf install https://www.openmixer.org/rpm/openmixer-release.noarch.rpm
sudo dnf install omx-panel
```

Debian trixie (amd64, arm64), also Raspberry Pi OS and Zynthian:

```
cd /tmp && curl -fsSLO https://www.openmixer.org/deb/openmixer-release.deb && sudo apt install ./openmixer-release.deb
sudo apt update && sudo apt install omx-panel
```

Also on npm: `npm install @openmixer/omx-panel`.

## Start

```
omx-panel-sync                                    # each LV2 plugin's description stored, then its MOD GUI
omx-panel describe --plugin lv2:<uri> --store     # one plugin's entry in the descriptions store, derived once
omx-panel modgui --descriptor <file> --out <bundle.lv2>
```

## Documentation

<https://www.openmixer.org/projects/omx-panel>, the manual pages (`omx-panel(1)`, `omx-modgui-sync(1)`,
`omx-complement-sync(1)`), and in this repository: what each tool does and the skin package for plugin authors
([docs/overview.md](docs/overview.md)); building from source ([BUILDING.md](BUILDING.md)).

## Licence

GPL-3.0-or-later. See [LICENSE](LICENSE).

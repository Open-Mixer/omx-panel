# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
# the build runs with --nodeps, without systemd-rpm-macros and python3-devel: the unit directory and the Python module
# directory are then the ones it defines
%{!?_unitdir:%global _unitdir %{_prefix}/lib/systemd/system}
%{!?_presetdir:%global _presetdir %{_prefix}/lib/systemd/system-preset}
# likewise python3-devel's macro: where this python3 keeps pure modules
%{!?python3_sitelib:%global python3_sitelib %(python3 -c 'import sysconfig; print(sysconfig.get_path("purelib"))')}

Name: omx-panel
Version: 0.22.2
Release: %{?omx_build}%{!?omx_build:1}%{?dist}
License: GPL-3.0-or-later
Summary: Panels for LV2 and CLAP plugins, generated from what each plugin declares
URL: https://github.com/Open-Mixer/omx-panel
# omx-panel itself is architecture independent; the renderer library (omx-panel-render) is not, so the build is per
# architecture

Source0: %{url}/archive/v%{version}/%{name}-%{version}.tar.gz

BuildRequires: make
BuildRequires: python3-devel
BuildRequires: sed
BuildRequires: nodejs >= 18
# npm ci fetches typescript (the build) and ajv (the validator, bundled below) from the registry, unless Source0 is
# the vendored tarball (tools/vendored-source.sh), which holds them; the build still runs npm itself
BuildRequires: npm
# %%check reads the installed vocabulary: omx-contract's schema, the standard units of its param domain (from 3.21.0) and
# the units the param-contract extension serves (PARAM_UNITS_CLAP_ENCODED, from 3.22.0);
# nothing of omx-plugins, which builds with this package, and nothing of plugin-hostd or omx-clap (sorting pass P1, P2)
BuildRequires: omx-contract-data
# %%check groups ports by what plugin-db's F1 mapping says an LV2 designation means (its lv2 domain, sorting pass P3)
BuildRequires: plugin-db-contract
# %%check reads the default LV2 and CLAP search lists from plugin-hostd-protocol's domain search-paths (CSD-02)
BuildRequires: plugin-hostd-protocol-contract
# %%check formats and validates the panel domain with omx-contract's CLI (omx-contract, /usr/lib/omx-contract/bin/omx-contract.mjs),
# and reads omx-dsp's curve function from its packaged module (omx-dsp-wasm, noarch, /usr/share/omx-dsp/wasm/omx-dsp.wasm)
BuildRequires: omx-contract
BuildRequires: omx-dsp-wasm
# the tools (panel-sync, describe-plugin) read and write a plugin's address through its codec, linked into the package
Requires: nodejs-plugin-hostd-protocol
# a plugin's address (clap:<path>#<id>) is read and written by plugin-hostd-protocol's codec (make link-packaged), and the
# tests run its identity ratchet
BuildRequires: nodejs-plugin-hostd-protocol
BuildRequires: plugin-hostd-protocol-devel
# the tools' isMain: @openmixer/omx-contract/entry, reached through node_modules/@openmixer/omx-contract, a link to
# /usr/lib/omx-contract
Requires: omx-contract
# omx-modgui-sync lists the LV2 plugins with lilv and scans one with no descriptor with plugin-hostd-probe. Fedora's
# python3-lilv loads liblilv-0.so, the name only lilv-devel installs; omx-modgui-sync loads the runtime library,
# lilv-libs, by its soname instead (omx-panel#293), so the package needs python3-lilv and lilv-libs and never lilv-devel
# (tools/runtime-install-check.sh: no development package at runtime).
Requires: python3-lilv
Requires: lilv-libs
Recommends: plugin-hostd
# %%check runs omx-modgui-sync over a bundle; the tests' own `import lilv` probe and the #293 proof (liblilv-0.so hidden
# in a namespace) need lilv-devel's liblilv-0.so to be there
BuildRequires: python3-lilv
BuildRequires: lilv-devel
BuildRequires: systemd-rpm-macros
# the renderer library (renderer/Makefile): cJSON, omx-contract's C headers and omx-dsp's meter view
BuildRequires: gcc
BuildRequires: pkgconfig(libcjson)
# the panel domain is installed by omx-contract's domain installer (install-contract-dir.sh --domain) into
# %%{omx_contract_dir}; %%check validates and formats it with omx-contract and opens it with omx-domain
BuildRequires: omx-contract-devel
BuildRequires: libomx-contract-domain-devel
BuildRequires: pkgconfig(omx-dsp)
# the descriptions store (store/Makefile): SQLite at its floor (STRICT, json_valid), cJSON and libomx-contract-domain above
BuildRequires: sqlite-devel >= 3.38.0
# the store's command makes a plugin's key digest with plugin-db's <plugin-db/pin.h> (functions of the header, over libcrypto)
BuildRequires: plugin-db-devel

Requires: nodejs >= 18
# the layout reads omx-contract's meanings and standard units (its param domain) from the contract directory it installs
Requires: omx-contract-data
# the tools read their panel words (families, widgets, display kinds and sources, placements) from the panel domain
Requires: omx-panel-contract = %{version}-%{release}
# the port-group inference reads plugin-db's F1 mapping of the LV2 designations (its lv2 domain)
Requires: plugin-db-contract
Requires: plugin-hostd-protocol-contract
# the MOD GUI's curves: omx-dsp's loadCurve, reached through node_modules/@openmixer/omx-dsp, a link to the files it installs
Requires: omx-dsp-wasm
# the tools (panel-sync, describe-plugin) read and write a plugin's address through its codec, linked into the package
Requires: nodejs-plugin-hostd-protocol
Provides: bundled(nodejs-ajv)

%description
omx-panel makes panels for LV2 and CLAP plugins from what each plugin
declares. It lays a panel out from a plugin's descriptor (sections, controls,
roles, the pages of eight a controller shows), writes a MOD GUI for MOD and
Zynthian in the omx look, imports a plugin's own MOD GUI into a skin package,
and carries the skin package schema, its validator and the directory skin
packages are installed into. The omx-panel command runs each; the tools are
under /usr/share/omx-panel for a build that calls them.
Its documentation is on openmixer.org.

%package contract
Summary: The panel domain: the words a panel description speaks
BuildArch: noarch

%description contract
The panel domain (contract.d/panel): the families, widgets, display kinds,
display sources and placements a panel description speaks, with their
translations, and the gestures domain (contract.d/gestures): the gesture
words, timings, thresholds, table and codes every surface moves a panel's
controls with, installed into the contract directory where omx-contract's
loader reads them, and the panel domain's codes header omx-panel/codes.h.
A program that reads these words requires this package.

%package -n omx-panel-render
Summary: The omx-panel renderer, a library that draws a panel description into a pixel buffer
# the renderer reads the look, the geometry and the fonts omx-panel installs under /usr/share/omx-panel/tools
Requires: omx-panel%{?_isa} = %{version}-%{release}

%description -n omx-panel-render
libomx-panel-render.so.1 draws a panel description in the omx look into a CPU
pixel buffer and answers input with the one gesture vocabulary. A surface loads
it at run time (Zynthian's panel view); its look, geometry and fonts are
omx-panel's.

%package -n omx-panel-render-devel
Summary: Header, link and pkg-config file of the omx-panel renderer
Requires: omx-panel-render%{?_isa} = %{version}-%{release}
Requires: pkgconfig(libcjson)

%description -n omx-panel-render-devel
The headers omx-panel/render.h and omx-panel/gesture.h, the
libomx-panel-render.so link and the omx-panel-render pkg-config file, to
build against the omx-panel renderer and its gesture reference.

%package -n omx-panel-db
Summary: The descriptions store of panel descriptions: its library and its command
# the upgrade path from omx-panel-store (omx-contract docs/naming.md, rule 6): it goes in the next release
Obsoletes: omx-panel-store < %{version}-%{release}
Provides: omx-panel-store = %{version}-%{release}
# the store checks its words against the panel domain at open and at put
Requires: omx-panel-contract = %{version}-%{release}
# without a base the store answers absent and its readers infer: the base package makes it a store
Recommends: omx-panel-db-base

%description -n omx-panel-db
libomx-panel-db.so.0 reads and writes the descriptions store: the base, the
system layer and the user layer of panel.sqlite, merged in that order of
precedence. The command omx-panel-db gets, puts and removes an entry and
checks the layers; omx-panel's tools and the console's server call it.

%package -n omx-panel-db-base
Summary: The base of the descriptions store: panel descriptions of the reference plugin sets
# the upgrade path from omx-panel-descriptions (omx-contract docs/naming.md, rule 6): it goes in the next release
Obsoletes: omx-panel-descriptions < %{version}-%{release}
Provides: omx-panel-descriptions = %{version}-%{release}
BuildArch: noarch

%description -n omx-panel-db-base
The base of the descriptions store, /usr/share/omx/panel/panel.sqlite: each
reference plugin's panel description and port groups, derived once, keyed by
its binary's digest as the qualification store keys it, read below the system
and user layers. One file serves every architecture.

%package -n omx-panel-db-devel
Summary: Header, link, pkg-config file and schema of the descriptions store
# the upgrade path from omx-panel-store-devel (omx-contract docs/naming.md, rule 6): it goes in the next release
Obsoletes: omx-panel-store-devel < %{version}-%{release}
Provides: omx-panel-store-devel = %{version}-%{release}
Requires: omx-panel-db%{?_isa} = %{version}-%{release}
Requires: sqlite-devel >= 3.38.0
Requires: pkgconfig(libcjson)
Requires: libomx-contract-domain-devel

%description -n omx-panel-db-devel
The header omx-panel/db.h, the libomx-panel-db.so link, the
omx-panel-db pkg-config file and the store's DDL (panel.sql), to build
against the descriptions store.

%package -n python3-omx-panel
Summary: omx-panel's document shapes for Python: import omx_panel.shapes.gestures and the others
BuildArch: noarch
Requires: python3

%description -n python3-omx-panel
The Python package omx_panel: omx_panel.shapes.<name> holds the typed dictionaries
of the documents omx-panel owns (the gesture declaration with its words, inputs and
widgets, the gesture run's control, event and answer, a look role, a refusal code),
generated from the schemas the omx-panel package ships, so a Python consumer imports
the words instead of restating them.

%prep
%autosetup

%build
test -d node_modules || npm ci --no-audit --no-fund
make link-packaged PREFIX=%{_prefix} DATADIR=%{_datadir}
%make_build
%make_build -C renderer WINDOW=0 PREFIX=%{_prefix} LIBDIR=%{_libdir} INCLUDEDIR=%{_includedir} DATADIR=%{_datadir}
%make_build -C store PREFIX=%{_prefix} LIBDIR=%{_libdir} INCLUDEDIR=%{_includedir}
make base

%install
%make_install PREFIX=%{_prefix} BINDIR=%{_bindir} DATADIR=%{_datadir} UNITDIR=%{_unitdir} SYSCONFDIR=%{_sysconfdir}
make install-renderer DESTDIR=%{buildroot} PREFIX=%{_prefix} LIBDIR=%{_libdir} INCLUDEDIR=%{_includedir} BINDIR=%{_bindir} DATADIR=%{_datadir}
make install-store DESTDIR=%{buildroot} PREFIX=%{_prefix} LIBDIR=%{_libdir} INCLUDEDIR=%{_includedir} BINDIR=%{_bindir} DATADIR=%{_datadir} MANDIR=%{_mandir}
make install-base DESTDIR=%{buildroot} DATADIR=%{_datadir}
# the one pass's unit is enabled by default where systemd exists (docs/descriptions-store.md 14, 5): the preset says so
install -D -m 0644 systemd/80-omx-panel.preset %{buildroot}%{_presetdir}/80-omx-panel.preset

make install-python DESTDIR=%{buildroot} PYTHONDIR=%{python3_sitelib}

%check
OMX_PANEL_SHAPES=packaged OMX_CONTRACT_CLI=/usr/lib/omx-contract/bin/omx-contract.mjs make test
# the tools as installed load and run: their @openmixer/omx-contract resolves through the package's own node_modules,
# and the panel domain they open at load is the one this build staged for omx-panel-contract (none is installed here)
tools/installed-tools-check.sh %{buildroot}%{_datadir}/omx-panel %{buildroot}%{omx_contract_dir}

# the units follow their preset on a first install (enabled), are disabled on erase, and an upgrade starts nothing
%post
%{?systemd_post:%systemd_post omx-panel-sync.service omx-panel-sync.path omx-panel-sync.timer}

# up to 0.21.2 the one pass wrote LV2 bundles that replace installed ones, and plugin-hostd loads no plugin of those
# (Open-Mixer/omx-panel#75): the upgrade removes them, so nobody has to. What it could not remove is left to the next pass
%triggerun -- omx-panel < 0.21.3
MODGUI_DIR=$(sed -n 's/^MODGUI_DIR=//p' %{_sysconfdir}/omx/modgui-sync.conf 2>/dev/null | tail -n 1 | tr -d "\"'") omx-complement-sync --remove || :

%preun
%{?systemd_preun:%systemd_preun omx-panel-sync.service omx-panel-sync.path omx-panel-sync.timer}

%postun
%{?systemd_postun:%systemd_postun omx-panel-sync.service omx-panel-sync.path omx-panel-sync.timer}

%files
%license LICENSE
%doc README.md
%{_bindir}/omx-panel
%{_bindir}/omx-modgui-sync
%{_bindir}/omx-complement-sync
%{_bindir}/omx-panel-sync
%{_mandir}/man1/omx-panel.1*
%{_mandir}/man1/omx-modgui-sync.1*
%{_mandir}/man1/omx-complement-sync.1*
%{_mandir}/man1/omx-panel-sync.1*
# the one pass's unit, its path watch and its timer, enabled by default by the preset; nothing depends on them
# (`systemctl disable omx-panel-sync.service omx-panel-sync.path omx-panel-sync.timer` is the choice)
%{_unitdir}/omx-panel-sync.service
%{_unitdir}/omx-panel-sync.path
%{_unitdir}/omx-panel-sync.timer
%{_presetdir}/80-omx-panel.preset
%dir %{_unitdir}/plugin-qualify-sync.service.d/
%{_unitdir}/plugin-qualify-sync.service.d/omx-panel-sync.conf
%dir %{_sysconfdir}/omx/
%config(noreplace) %{_sysconfdir}/omx/modgui-sync.conf
%{_datadir}/omx-panel/
# the catalogs are the language packs' (one per listed language, each /usr/share/omx-panel/catalogs/<lang>.json)
%exclude %{_datadir}/omx-panel/catalogs/*.json
%dir %{_datadir}/omx/
%dir %{_datadir}/omx/skins/

%files contract
%license LICENSE
%{omx_contract_dir}/gestures/
%{omx_contract_dir}/look/
%{omx_contract_dir}/panel/
%dir %{_includedir}/omx-panel
%{_includedir}/omx-panel/codes.h

%files -n python3-omx-panel
%license LICENSE
%{python3_sitelib}/omx_panel/

%files -n omx-panel-render
%license LICENSE
%{_libdir}/libomx-panel-render.so.1

%files -n omx-panel-render-devel
%{_libdir}/libomx-panel-render.so
%{_includedir}/omx-panel/render.h
%{_includedir}/omx-panel/gesture.h
%{_libdir}/pkgconfig/omx-panel-render.pc

%files -n omx-panel-db
%license LICENSE
%{_libdir}/libomx-panel-db.so.0
%{_bindir}/omx-panel-db
%{_mandir}/man1/omx-panel-db.1*

%files -n omx-panel-db-base
%license LICENSE
%dir %{_datadir}/omx/panel/
%{_datadir}/omx/panel/panel.sqlite

%files -n omx-panel-db-devel
%{_libdir}/libomx-panel-db.so
%dir %{_includedir}/omx-panel/
%{_includedir}/omx-panel/db.h
%{_libdir}/pkgconfig/omx-panel-db.pc
%dir %{_datadir}/omx-panel-db/
%{_datadir}/omx-panel-db/panel.sql

# BEGIN langpacks: generated by langpacks.py, do not edit
%package langpack-ca
Summary: The ca catalog of omx-panel's codes
BuildArch: noarch
Requires: omx-panel = %{version}-%{release}
Supplements: (omx-panel and langpacks-ca)

%description langpack-ca
The sentences of omx-panel's codes in the language ca, read by every surface
that shows them on a host in that locale; without it a surface shows the
English source sentence.

%files langpack-ca
%{_datadir}/omx-panel/catalogs/ca.json

%package langpack-es
Summary: The es catalog of omx-panel's codes
BuildArch: noarch
Requires: omx-panel = %{version}-%{release}
Supplements: (omx-panel and langpacks-es)

%description langpack-es
The sentences of omx-panel's codes in the language es, read by every surface
that shows them on a host in that locale; without it a surface shows the
English source sentence.

%files langpack-es
%{_datadir}/omx-panel/catalogs/es.json

%package langpack-fr
Summary: The fr catalog of omx-panel's codes
BuildArch: noarch
Requires: omx-panel = %{version}-%{release}
Supplements: (omx-panel and langpacks-fr)

%description langpack-fr
The sentences of omx-panel's codes in the language fr, read by every surface
that shows them on a host in that locale; without it a surface shows the
English source sentence.

%files langpack-fr
%{_datadir}/omx-panel/catalogs/fr.json

%package langpack-de
Summary: The de catalog of omx-panel's codes
BuildArch: noarch
Requires: omx-panel = %{version}-%{release}
Supplements: (omx-panel and langpacks-de)

%description langpack-de
The sentences of omx-panel's codes in the language de, read by every surface
that shows them on a host in that locale; without it a surface shows the
English source sentence.

%files langpack-de
%{_datadir}/omx-panel/catalogs/de.json

%package langpack-it
Summary: The it catalog of omx-panel's codes
BuildArch: noarch
Requires: omx-panel = %{version}-%{release}
Supplements: (omx-panel and langpacks-it)

%description langpack-it
The sentences of omx-panel's codes in the language it, read by every surface
that shows them on a host in that locale; without it a surface shows the
English source sentence.

%files langpack-it
%{_datadir}/omx-panel/catalogs/it.json

%package langpack-pt
Summary: The pt catalog of omx-panel's codes
BuildArch: noarch
Requires: omx-panel = %{version}-%{release}
Supplements: (omx-panel and langpacks-pt)

%description langpack-pt
The sentences of omx-panel's codes in the language pt, read by every surface
that shows them on a host in that locale; without it a surface shows the
English source sentence.

%files langpack-pt
%{_datadir}/omx-panel/catalogs/pt.json
# END langpacks

%changelog
* Tue Dec 29 2026 Pau Aliagas <linuxnow@gmail.com> - 0.22.2-1
- The memory test compares with a control run, so the arm64 packages build;
  the program is that of 0.22.1

* Tue Dec 29 2026 Pau Aliagas <linuxnow@gmail.com> - 0.22.1-1
- describing one LV2 plugin no longer reads every installed bundle whole:
  the plugin's bundle is found from the manifests and only its data files
  for that plugin are read; on a Raspberry Pi of about 600 bundles the read
  passed 1 GB and was killed, and the plugin had no panel
- a malformed percent escape in a bundle's seeAlso skips that bundle, where
  it stopped every describe with an error

* Mon Dec 28 2026 Pau Aliagas <linuxnow@gmail.com> - 0.22.0-1
- omx-panel-sync skips a CLAP plugin whose id holds a # (Cardinal), names
  it, and stores the others; before, no description was stored
- a stored description has the key plugin-hostd and the qualification store
  use (#64); the next pass moves the old ones and keeps a person's edits
- omx-panel-sync does nothing when nothing changed (#62)
- omx-complement-sync and omx-modgui-sync take --only <bundle> (#63)
- a newer scanner that reads a plugin alike makes no stored description out
  of date; the store reads its contract once in a process (#65)
- a drag counts from the point where the hand crossed the 10 px; the
  JavaScript gesture reference keeps on when one finger of a pinch is lifted

* Fri Dec 25 2026 Pau Aliagas <linuxnow@gmail.com> - 0.21.3-1
- omx-panel-sync writes no bundle that replaces an installed one, and removes
  those an earlier version wrote: plugin-hostd refused every plugin in them
  (-509). The inferred port groups are missing in programs that read LV2
  through lilv (Carla, jalv) until plugin-hostd and plugin-qualification
  follow a plugin into such a bundle; then they come back. The upgrade
  removes the old bundles itself.
- omx-complement-sync --remove is new. Run by hand without it, the command
  still writes the bundles, and names a plugin's library by the bundle's own
  link; the next pass removes them.

* Fri Dec 25 2026 Pau Aliagas <linuxnow@gmail.com> - 0.21.2-1
- The Debian package holds its own modules only, no copy of the host's. The
  files of this package are those of 0.21.1.

* Fri Dec 25 2026 Pau Aliagas <linuxnow@gmail.com> - 0.21.1-1
- The release's proof installs nodejs-plugin-hostd-protocol, one of the three
  packages it links. The installed files are those of 0.21.0.

* Wed Dec 23 2026 Pau Aliagas <linuxnow@gmail.com> - 0.21.0-1
- omx-contract 0.32.0: the contract ratchet runs in its one-command form
  over the whole tree, internal functions included.
- The LOOK_CODES descriptions write a placeholder as <name>, never in
  braces.
- The nine sentences of GESTURES_WORDS are in the six catalogs.
- The descriptions store no longer crashes when memory runs out: the call is
  refused and nothing is half written.

* Wed Dec 23 2026 Pau Aliagas <linuxnow@gmail.com> - 0.20.1-1
- the importer's refusal codes are read from the one list of refusal codes,
  no longer written twice; the served panel domain named the copy

* Sat Dec 19 2026 Pau Aliagas <linuxnow@gmail.com> - 0.20.0-1
- the n37 wave's one version raise (omx-panel !5 one widget rule CSD-05, !3
  identity grammar CSD-04, !6 one search-path list CSD-02, !2 meter words
  from omx-contract)
- The EQ band shapes are omx-contract's PARAM_FILTER_RESPONSES, read from the
  installed domain param, and the MOD GUI test reads omx-resource-hints.ttl
  from plugin-hostd-protocol, its home now.

* Sat Dec 19 2026 Pau Aliagas <linuxnow@gmail.com> - 0.19.1-1
- The store's missing contract directory refusal names the module omx-
  contract-domain, the one libomx-contract-domain-devel installs.
- A devel tag's release proof installs from the tag's own dependency set
  (devel/<tag>-deps), never production (omx-panel#354).

* Mon Dec 14 2026 Pau Aliagas <linuxnow@gmail.com> - 0.19.0-1
- the naming standard (omx-contract docs/naming.md), an incompatible change:
  the headers install under include/omx-panel/ (codes.h, render.h,
  gesture.h, ui.h, window.h, db.h); the store is the panel db, its library
  libomx-panel-db, pc omx-panel-db and command omx-panel-db, the packages
  omx-panel-db, omx-panel-db-devel and omx-panel-db-base obsoleting and
  providing the old names

* Tue Dec 08 2026 Pau Aliagas <linuxnow@gmail.com> - 0.18.0-1
- Wave devel-wave-2026-12-07-n36, one train: Open-Mixer/omx-panel #339

* Tue Dec 01 2026 Pau Aliagas <linuxnow@gmail.com> - 0.17.7-1
- docs: Open-Mixer and OpenMixer throughout, and tonight's changes
  documented (#292)
- docs: panel-layout cross-references the order display for chain position
  parameters (#318)

* Sun Nov 29 2026 Pau Aliagas <linuxnow@gmail.com> - 0.17.6-1
- renderer: a panel with room grows its widgets up to fill.maxScale, and a
  tall panel flows its sections into columns (#309)
- the look domain, omx-panel look check, the house skins default, vintage
  and 3d, and the styles the tk preset and the nuxt set carry (#288)

* Sat Nov 28 2026 Pau Aliagas <linuxnow@gmail.com> - 0.17.5-1
- omx-panel skin --library nuxt: the console's token set rendered from a
  skin's nuxt file (#310)

* Sat Nov 28 2026 Pau Aliagas <linuxnow@gmail.com> - 0.17.4-1
- panel-layout, pagesOf: a page is named by the declared section and group
  labels (Gate, Gate 2/3, EQ: EQ 1), declared pages run on as one numbered
  run
- panel-layout, pagesOf: one Easy page, the plugin's own declared Easy page
  when it declares one; a skin's easy still wins
- ci: the add-openmixer steps read the wave's devel channel and its base
- debian: python3-lilv is a recommendation again, as in the RPM; Debian is
  trixie only

* Fri Nov 27 2026 Pau Aliagas <linuxnow@gmail.com> - 0.17.3-1
- A served display's kind is the number omx-clap-scan prints, read as its
  PANEL_DISPLAY_KINDS word, so the family displays of the omx-plugins 0.21.1
  CLAPs are drawn (#286).
- omx-panel-descriptions carries a prebuilt base for the 34 omx-plugins, LV2
  and CLAP; omx-panel sync lists CLAP plugins, and its pass runs on its own
  path watch and timer (#284).

* Fri Nov 27 2026 Pau Aliagas <linuxnow@gmail.com> - 0.17.2-1
- The installed package.json names the installed tree: every export target
  and the bin exist after make install (#272).

* Thu Nov 26 2026 Pau Aliagas <linuxnow@gmail.com> - 0.17.1-1
- The RPMs are built for Fedora aarch64 as well as x86_64: the release
  matrix is Open-Mixer/.github's shared releases and architectures, with no
  list of this repository's own.
- Published by the devel release of the full matrix, with every change
  merged to devel since 0.17.0.

* Wed Nov 25 2026 Pau Aliagas <linuxnow@gmail.com> - 0.17.0-1
- Chain 3: V23d P2, a unit is served when omx-contract's PARAM_UNITS_CLAP_ENCODED
  holds its id (omx-contract-data 3.22.0); the #170 consumers, coef is the plain
  multiplier in the role table.

* Wed Nov 25 2026 Pau Aliagas <linuxnow@gmail.com> - 0.16.2-1
- Fix: the units a control can serve are read from PARAM_UNITS_CLAP_ENCODED of
  omx-contract's param domain. omx-contract 3.22.0 no longer installs
  param-contract.json, so 0.16.1's `vocabulary` and `describe` refused
  to run with it (#256). The role table names 3.22.0's ids: coef, dBPerOct
  and dBPerS (it named x, dB-oct and dB-s).
- The dependency on omx-contract-data states no version.

* Tue Nov 24 2026 Pau Aliagas <linuxnow@gmail.com> - 0.16.1-1
- Fix: %check runs from the release tarball, which has no .git: the guard
  against plugin-hostd's LV2 table reads the files itself (#207). The installed
  tools check reads the panel domain this build staged for omx-panel-contract
  (#208). 0.16.0 built no package.

* Sun Nov 22 2026 Pau Aliagas <linuxnow@gmail.com> - 0.16.0-1
- Sorting pass: V1, V2, V3, V4, V22 and V23d.

* Fri Nov 20 2026 Pau Aliagas <linuxnow@gmail.com> - 0.15.1-1
- Fix: the installed tools (modgui-gen, look, lv2-complement, modgui-import and
  the rest that decide run-not-imported with omx-contract's isMain) resolve
  @openmixer/omx-contract: node_modules/@openmixer/omx-contract links the
  omx-contract package's /usr/lib/omx-contract, and omx-panel requires
  omx-contract >= 3.20.2. In 0.15.0 `node /usr/share/omx-panel/tools/modgui-gen.mjs`
  died with ERR_MODULE_NOT_FOUND. %check runs the installed tools.

* Thu Nov 19 2026 Pau Aliagas <linuxnow@gmail.com> - 0.15.0-1
- Fedora 45 only (Fedora 44 is dropped); the same release is the first with
  Debian trixie arm64 packages.
- New: the vintage knob drawn by the renderer from the look's scene (the C raster
  paints the bytes the JS painter does), kept in a static-layer cache; the panel
  domain at 1.1.0, whose x-since is the version of the domain that added each
  item; the tools decide run-not-imported with omx-contract's isMain, so a bin
  run through a symlink runs.
- New: the descriptions store core, packaged: omx-panel-store carries
  libomx-panel-store.so.0 and the command omx-panel-store; omx-panel-store-devel
  its .so link, header, pkg-config file and the DDL (panel.sql). Built against
  SQLite >= 3.38.0.

* Thu Nov 19 2026 Pau Aliagas <linuxnow@gmail.com> - 0.14.0-1
- Built against omx-contract >= 3.20.0, omx-dsp >= 0.32.3, omx-dsp-wasm >= 0.33.0
  and plugin-hostd-contract >= 0.20.7: floors only, no ceiling on our packages.
- New: the panel domain ships alone in omx-panel-contract (contract.d/panel,
  its catalogs); the MOD GUI generator reads curves from omx-dsp-wasm through a
  link, with no copy; three MOD GUI looks; the utility panel family; the group
  model on every surface; the gesture C reference in libomx-panel-render.

* Fri Nov 13 2026 Pau Aliagas <linuxnow@gmail.com> - 0.13.8-1
- Built against omx-contract >= 3.18.0 and below 4 (was 3.16.0), and plugin-
  hostd and plugin-hostd-contract >= 0.20.7 and below 0.21 (were 0.20.3):
  every floor its newest version, served or released before it in the same pass, with its ceiling (D30). The
  jobs' dnf lines, three of them still at 3.13.0, state the same.
- New: the spectrum layer, drawn by the renderer on the console analyser's axes
  (built against omx-dsp >= 0.32.3 and below 0.33); the time_response display
  kind, a delay's taps and a reverb's decay; describe reads a plugin's served
  panel as the declared form and takes parameter roles from it.
- Fixes: the commit-msg hook takes the current stub from the checker's release
  line; artifact retention is explicit (30 days on a tag, 2 otherwise); the
  Makefile names the shared checks' checkout through OPENMIXER_DOTGITHUB; the
  renderer tests remove their scratch directories and read readelf in the C
  locale; debian/control floors libomx-contract-dev as the spec floors
  omx-contract-devel; the omx-eq8 fixture matches the installed file.
- Contract files keep the $schema the floor's reader reads.
- The organisation's name: FreeMixer becomes Open-Mixer and OpenMixer; an
  ordinary CI run builds against the channel, not the staging channel.
- systemd: a sync drop-in's post step exits 0 when its opt-in unit is disabled
  (plugin-qualify#56).

* Thu Nov 12 2026 Pau Aliagas <linuxnow@gmail.com> - 0.13.7-1
- tools/gesture-words.mjs ships as a command: executable, its declaration
  without the shebang. 0.13.6's DEBs failed lintian --fail-on warning
  (script-not-executable on gesture-words.mjs and gesture-words.d.mts), so
  0.13.6 published no DEB; the build now refuses a shipped module with a
  shebang that is not a listed command.

* Thu Nov 12 2026 Pau Aliagas <linuxnow@gmail.com> - 0.13.6-1
- omx_panel_word_name (the shared library) names each gesture word as
  schema/gestures.json spells it, from a header generated off gestures.json, and
  `omx-panel compare describe` answers the compare document's format, slots and
  ring bound: a host that is not JavaScript reads both instead of keeping its
  own (#23).
- Language packs: omx-panel-langpack-<lang> (rpm) and omx-panel-l10n-<lang>
  (deb), one per language omx-contract lists, each owning
  /usr/share/omx-panel/catalogs/<lang>.json; the Catalan entries are a person's,
  the others are made by omx-contract translate. Built against omx-contract >=
  3.16.0.

* Thu Nov 12 2026 Pau Aliagas <linuxnow@gmail.com> - 0.13.5-1
- describe serves a plugin's path and text parameters: an LV2 patch:writable
  parameter of range atom:Path or atom:String is a parameter of kind path or
  text and a control of the panel's last section, never on a page; a plugin
  whose only parameters are paths or texts has a panel; a patch parameter of
  another range is refused by panel.describe.param-unserved

* Wed Nov 11 2026 Pau Aliagas <linuxnow@gmail.com> - 0.13.3-1
- the meaning each panel role plays is read from the roleMeanings items the
  installed packages declare in their contract directories (omx-plugins-contract
  0.19.3 installs omx-plugins'); omx-panel keeps no list of its own, a role no
  package declares plays none, and one declared twice is refused
- a level meter of the descriptor's meters[] is the transfer curve's operating
  point whether or not it names its measurement: clap.meters/1 meters as
  plugin-hostd 0.20.3 describes them state none
- runs beside plugin-hostd 0.20.3: plugin-hostd-contract and the recommended
  plugin-hostd >= 0.20.3 and < 0.21, omx-contract-data >= 3.13.0 and < 4, the
  recommended omx-plugins-contract >= 0.19.3 and < 0.20
- tools/modgui-test.sh and tools/modgui-gen.mjs fail with the reason when the
  panel layout cannot be read (plugin-hostd's LV2 table not installed); both
  read that as no meters, so a MOD GUI was written without its meter frames and
  the test passed it (#11)

* Wed Nov 11 2026 Pau Aliagas <linuxnow@gmail.com> - 0.13.2-1
- tools/modgui-test.sh holds each meter frame the generator draws to the
  description's symbol, range and unit and counts it; a MOD GUI with meters
  failed 0.13.1's test with more rows drawn than declared

* Tue Nov 10 2026 Pau Aliagas <linuxnow@gmail.com> - 0.13.1-1
- the package metadata names Open-Mixer/omx-panel: repository, homepage and
  bugs in package.json, the Debian and RPM homepage and source; npm refused
  0.13.0, whose repository named the old organisation

* Mon Nov 09 2026 Pau Aliagas <linuxnow@gmail.com> - 0.13.0-1
- the renderer ships as a shared library: omx-panel-render carries
  libomx-panel-render.so.0, omx-panel-render-devel its header, link and
  pkg-config file; the build is per architecture for it
- describe --layout, CLAP feature macros, and an EQ band's Q, type and switch
  inferred from what its words name
- every code omx-panel emits has en and ca text in schema/codes.json; the
  meter refusal is panel.describe.meter-refused
- meters: describe reads the descriptor's meters word, and the renderer and
  the MOD GUI draw them
- colour roles: one declared set; look.json and the renderer derive from it
- runs beside plugin-hostd 0.20.2: plugin-hostd-contract and the recommended
  plugin-hostd >= 0.20.2 and < 0.21, omx-contract-data >= 3.12.0 and < 4, the
  recommended omx-plugins-contract >= 0.19.2 and < 0.20

* Mon Nov 09 2026 Pau Aliagas <linuxnow@gmail.com> - 0.12.0-1
- runs beside plugin-hostd 0.20: plugin-hostd-contract and the recommended
  plugin-hostd >= 0.20.0 and < 0.21, omx-contract-data >= 3.11.0 and < 4, the
  recommended omx-plugins-contract >= 0.19.1 and < 0.20

* Sat Nov 07 2026 Pau Aliagas <linuxnow@gmail.com> - 0.11.1-1
- describe serves what the console's derivation served: a CLAP parameter under its id, a scanned EQ's inferred bands, a factor gain as coef, a default inside the ends, a choice's labels only over integer values
- The renderer answers input with the one gesture vocabulary (omx_panel_view_input), read from schema/gestures.json; omx-panel-render --input runs a script
- describe --pages --per-page N: the one cut into pages (Easy first, remote pages as given, a group kept whole); the user's Easy list wins
- schema/gestures.json declares the gestures of every surface once and is installed
- The MOD GUI's static curve and band-origin marks through omx-dsp's twin when installed, the frame alone otherwise
* Fri Nov 06 2026 Pau Aliagas <linuxnow@gmail.com> - 0.11.0-1
- describe, the one derivation of a panel description: the family rule, the meaning inference, displays with their basis, refusals by code
- Bars: a section's bar group in the layout, the skin and the MOD GUI; the renderer draws bars, curve frames and host points
* Fri Nov 06 2026 Pau Aliagas <linuxnow@gmail.com> - 0.10.2-1
- plugin-hostd-contract >= 0.19.0 and < 0.20, the contract of plugin-hostd 0.19
* Thu Nov 05 2026 Pau Aliagas <linuxnow@gmail.com> - 0.10.1-1
- Publish the Debian packages; 0.10.0 published only the RPMs

* Wed Nov 04 2026 Pau Aliagas <linuxnow@gmail.com> - 0.10.0-1
- visibleWhen: a declared panel shows a control only while another control's value
  meets a rule; the pages and the MOD GUI follow it (#123)
- omx-panel modgui --films-only writes the film strips into a built bundle
- A C renderer for a panel description into a CPU buffer, and its window; a hidden
  control is not drawn (#120, #124); built in CI, not packaged yet
- @openmixer/omx-panel/role-table and copies-check are exported
- The tests read omx-contract's example descriptors; the lilv proofs run in CI
- The package installs its licence and a short README and no other markdown
- Every dependency on a sibling states a floor and a ceiling: omx-contract-data >= 3.8.0 and < 4,
  plugin-hostd-contract >= 0.18.0 and < 0.19, omx-plugins-contract (recommended) >= 0.15.0 and < 0.20
- SPDX lines are checked by the shared check, by format; copies-check reads a tree or fails
* Tue Nov 03 2026 Pau Aliagas <linuxnow@gmail.com> - 0.9.1-1
- 0.9.0 was tagged but not published: the release proof ran make check without
  the shared private-refs check at hand. Everything 0.9.0 carries is in this
  release; the release workflow now fetches that check before make check.
* Tue Nov 03 2026 Pau Aliagas <linuxnow@gmail.com> - 0.9.0-1
- The MOD GUI test bundle ships with the package, exported as
  @openmixer/omx-panel/fixtures, so a package that tests against it reads it
  from here instead of keeping a copy (#116).
- The commit message and private reference checks run from the shared
  FreeMixer/.github workflow; the local copies are gone (#115).
* Sun Nov 01 2026 Pau Aliagas <linuxnow@gmail.com> - 0.8.1-1
- The param-contract unit codes are read from omx-contract's
  OMX_PARAM_CONTRACT_UNITS sheet (omx-contract-data 3.6.0), no longer from
  omx-plugins-contract's param-units.json, which omx-plugins 0.17.0 drops. The
  omx-contract-data requirement is now >= 3.6.0.
* Sun Nov 01 2026 Pau Aliagas <linuxnow@gmail.com> - 0.8.0-1
- The Easy face: every plugin's handful of controls, from a declared list, else
  its family's roles, else its first controls. omx-panel layout --pages
  --easy-first and omx-panel modgui --easy-first put them first; without the
  option every page and file is as before. omx-modgui-sync turns it on.
- Compare A/B/C/D and an undo ring per processor, as pure functions a host runs:
  @openmixer/omx-panel/compare, and omx-panel compare for other hosts.
* Fri Oct 30 2026 Pau Aliagas <linuxnow@gmail.com> - 0.7.2-1
- omx-panel layout --pages --per-page N cuts each section into pages of at most
  N controls, in the section's order, keeping a declared group that fits a page
  whole and naming each page of a section by the controls it holds; without
  --per-page the pages are the plain cut of eight, as before (#93).

* Thu Oct 29 2026 Pau Aliagas <linuxnow@gmail.com> - 0.7.1-1
- The DEB builds again: v0.7.0 shipped without packages because the release
  lint refused the bundled font as a duplicate of a distribution font, which
  the package carries on purpose so the screenshot bytes are the same on every
  host. CI now builds and lints the DEB on every pull request (#85).
- The screenshot and thumbnail text is set in Inter, the look's own font
  (Inter 4.1, SIL OFL 1.1, its licence beside it), in place of Liberation
  Sans; the fixture images are regenerated (#83).

* Thu Oct 29 2026 Pau Aliagas <linuxnow@gmail.com> - 0.7.0-1
- The MOD GUI screenshot and thumbnail carry text: the plugin title, the
  section labels (one band per section, so per group of a grouped descriptor)
  and each control's name and default with its unit. The text is drawn from a
  font file the look names, Liberation Sans (SIL OFL 1.1, its licence beside
  it), with no host font, so the bytes are the same on every host. --check
  still refuses a stale image (#78).
- A modulation depth in octaves keeps its depth role and is published with its
  unit, so omx-phaser's depth gets a control (omx-plugins#232).
- Two LV2 bundles that would share one complement name are both written, under
  names derived from their paths, instead of both being refused (#72).

* Wed Oct 28 2026 Pau Aliagas <linuxnow@gmail.com> - 0.6.0-1
- The LV2 complement is new: the port groups an LV2 plugin does not declare
  are inferred from what it does declare (designations, shared name or
  symbol prefixes and trailing numbers, units, runs of port index, its own
  MOD GUI) and written into a replacing bundle, so the Zynthian touchscreen
  shows a plugin in sections instead of screens of four. A plugin whose
  grouping is not confident, or whose own groups are complete, is left as
  it is (plugin-hostd#218, G1, G2).
- omx-panel complement writes that bundle, named omx-complement-<bundle>.lv2
  and marked, beside the installed one; the installed files are never
  written. The inference is exported as
  @openmixer/omx-panel/group-infer (plugin-hostd#218, G1, G2).
- omx-complement-sync is a new binary, with omx-complement-sync.service and
  a man page. The unit is installed but not enabled; enabled, a drop-in on
  plugin-qualify-sync.service queues it after each scan, as for
  omx-modgui-sync (plugin-hostd#218, G2).
- A bundle of ours that is no longer wanted is removed, not reported, and
  omx-panel complement --check exits 3 for a stale or out-of-date bundle
  (plugin-hostd#218, G3).
- A generated group node never merges into one already in the bundle: a
  bundle that would collide is refused as group-iri-collision, and two
  bundles that would share one complement name are both refused
  (plugin-hostd#218, G3).
- The Turtle reader keeps an absolute IRI as written, and resolves only a
  relative one (plugin-hostd#218, G2).

* Wed Oct 28 2026 Pau Aliagas <linuxnow@gmail.com> - 0.5.0-1
- A CLAP control whose id is a number is keyed p<id>, so two parameters of
  one name no longer stop the layout; the published keys of scanned CLAP
  plugins change (#27).
- omx-panel modgui adds rdfs:seeAlso <modgui.ttl> to the bundle's
  manifest.ttl when the manifest exists and lacks it, and --check refuses a
  manifest without it (#28).
- A choice control without values is refused by code
  (MODGUI_CHOICE_NO_VALUES) naming the control (#30).
- A descriptor with no control to lay out is refused by code and the refusal
  says why (#31, the omx-panel half).
- A trigger control is left off the MOD GUI face and named on stderr; the
  rest is drawn (#47).
- omx-modgui-sync.service no longer carries WantedBy=plugin-qualify-
  sync.service: a drop-in on plugin-qualify-sync.service starts it after
  each scan when it is enabled, so a scan that begins while a GUI run is
  queued still gets its GUI run (#61).

* Wed Oct 28 2026 Pau Aliagas <linuxnow@gmail.com> - 0.4.3-1
- A control name holding a line break, a return or a tab no longer writes invalid
  Turtle: lilv refused the whole bundle (#51). The DEB of 0.4.2 was not
  published (lintian refused the unit's WantedBy); this is the first DEB with
  omx-modgui-sync's new search rule and the unit that follows plugin-qualify-sync.

* Wed Oct 28 2026 Pau Aliagas <linuxnow@gmail.com> - 0.4.2-1
- omx-modgui-sync reads the LV2 search list as plugin-hostd and plugin-qualify
  do ($LV2_PATH, else plugin-hostd's default), writes its bundles to
  /usr/local/lib/lv2 (~/.lv2 for a user; the folder may hold plugins too, and the
  bundles are named omx-modgui-<name>.lv2), and has --check: it says whether
  mod-host and mod-ui read the folder, and lists the CLAP search list (#44).
- The unit runs after plugin-qualify-sync once enabled, under CPU, memory and
  task limits. The Debian-only apt hook is gone.

* Tue Oct 27 2026 Pau Aliagas <linuxnow@gmail.com> - 0.4.1-1
- The DEB builds on Debian bookworm again: python3-lilv is no build dependency
  (bookworm has none); the omx-modgui-sync tests skip without it. The RPM is
  unchanged (#44).

* Tue Oct 27 2026 Pau Aliagas <linuxnow@gmail.com> - 0.4.0-1
- omx-modgui-sync, moved here from the Zynthian image: gives a generated MOD GUI to
  every LV2 plugin that ships none, into /var/lib/omx/modgui (standard directories,
  set in /etc/omx/modgui-sync.conf). The unit is installed, not enabled. A plugin
  that cannot get a GUI never fails the run (#44).

* Tue Oct 27 2026 Pau Aliagas <linuxnow@gmail.com> - 0.3.4-1
- The unit table is read from the contract data (param-units.json, installed by
  omx-plugins-contract) and not from the C header omx_param_contract.h, which
  only omx-plugins-devel ships: a runtime install lays out a control with a
  unit. omx-plugins-contract >= 0.15.0 is now required. $OMX_PARAM_CONTRACT_H
  is gone (#44).

* Tue Oct 27 2026 Pau Aliagas <linuxnow@gmail.com> - 0.3.3-1
- The MOD GUI's brand is the vendor, else the plugin name, else the file stem; a
  plugin that states no vendor is no longer refused (#44).
- `omx-panel modgui` exits 3, with one line and no stack trace, for a descriptor
  with no visible control (#44).

* Tue Oct 27 2026 Pau Aliagas <linuxnow@gmail.com> - 0.3.2-1
- A reader that stops early (head, grep -q) ends the output quietly: exit 0, no
  stack trace (#42).

* Tue Oct 27 2026 Pau Aliagas <linuxnow@gmail.com> - 0.3.1-1
- `omx-panel descriptors --installed` lists the installed descriptor files, one
  path per line (#37).

* Sun Oct 25 2026 Pau Aliagas <linuxnow@gmail.com> - 0.3.0-1
- The MOD GUI importer reads mod-ui's whole modgui:gui property list, refuses
  MODGUI_PORT_UNKNOWN and MODGUI_IMAGE_NOT_FOUND (ten refusal codes), and reads
  a template reference as mod-ui reads it (#33).

* Sun Oct 25 2026 Pau Aliagas <linuxnow@gmail.com> - 0.2.6-1
- A readout is drawn as a display, never looked up as a control input; 0.2.5
  stopped on a readout. The worked example, with its documents and examples.

* Sun Oct 25 2026 Pau Aliagas <linuxnow@gmail.com> - 0.2.5-1
- A man page for omx-panel; shipped declarations carry no shebang. 0.2.4
  shipped no DEB.

* Sun Oct 25 2026 Pau Aliagas <linuxnow@gmail.com> - 0.2.4-1
- The Debian package no longer carries the vendored modules' dotfiles; 0.2.3
  shipped no DEB.

* Sun Oct 25 2026 Pau Aliagas <linuxnow@gmail.com> - 0.2.3-1
- The Debian package depends on pkgconf, which the vocabulary reader runs;
  0.2.2 shipped no DEB either.

* Sun Oct 25 2026 Pau Aliagas <linuxnow@gmail.com> - 0.2.2-1
- The Debian build depends on node, npm and the dev packages its suite reads;
  0.2.1 shipped no DEB.

* Sun Oct 25 2026 Pau Aliagas <linuxnow@gmail.com> - 0.2.1-1
- The npm package is @openmixer/omx-panel; 0.2.0 named a scope that does not
  exist on the registry and never reached npm.

* Sun Oct 25 2026 Pau Aliagas <linuxnow@gmail.com> - 0.2.0-1
- The panel toolkit: the layout from a descriptor, the MOD GUI generator and
  its images, the omx look, the skin package at schema 1 with its facts, and
  the MOD GUI importer.
* Sat Oct 17 2026 Pau Aliagas <linuxnow@gmail.com> - 0.1.0-1
- First package: the skin package schema and the skins directory.
- The package was named omx-skins until 2026-10-25.

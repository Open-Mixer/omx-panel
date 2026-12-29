/* SPDX-License-Identifier: GPL-3.0-or-later */
/* Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com> */
/* What the command shares with the library and the shared library does not export (src/exports.map). */
#ifndef OMX_PANEL_STORE_INTERNAL_H
#define OMX_PANEL_STORE_INTERNAL_H

#include <omx-panel/db.h>

#define OMX_PANEL_STORE_BASE_PATH "/usr/share/omx/panel/panel.sqlite"
#define OMX_PANEL_STORE_SYSTEM_PATH "/var/lib/omx/panel/panel.sqlite"
#define OMX_PANEL_STORE_USER_SUFFIX "/.local/share/omx/panel/panel.sqlite"

/** The places the production open reads: malloc'd strings the caller frees; *user is NULL for the SYSTEM scope. The home
 *  is the password database's for the effective uid; no environment variable is read.
 *  PRE: a place for each.
 *  POST: 0 and the places; or a status, its reason in err, and all three are NULL. */
int omx_panel_store__places(omx_panel_store_scope scope, char **base, char **system, char **user, omx_panel_store_error *err);
/* The same rule for the writer: the system layer's path as root, the user layer's otherwise. */
int omx_panel_store__writer_place(char **path, int *layer, omx_panel_store_error *err);

/** Each key of the writer's layer, in (sha256, format, uri) order: `each` is called with the three and with `edited`, 1
 *  for an entry a person edited.
 *  PRE: a handle and a function to call.
 *  POST: 0 and it was called for every key; or a status, its reason in w and err. */
int omx_panel_store__keys(omx_panel_store *w, void (*each)(const char *sha256, const char *format, const char *uri, int edited, void *ctx), void *ctx,
                          omx_panel_store_error *err);

/** The entry an older version of this package stored for `k`'s file, under the plain SHA-256 of that same file, brought
 *  under `k`: an entry a person edited takes the key `k` whole, in the place of one a machine derived under `k` (one
 *  edited under `k` stays, and the older edit goes); one a machine derived is removed, to be derived again. `file_digest`
 *  is asked for that plain digest only when the layer at `path` holds another key of `k`'s format and uri; it answers 0
 *  and the 64 digits, or not 0 for a file it cannot read, and then nothing is changed. A layer not made yet holds nothing,
 *  and is not made.
 *  PRE: the layer's file and its number, a whole key and a function to ask.
 *  POST: 0, and no entry of `k`'s format and uri is under the plain digest (when it is not `k`'s own); *carried is 1 when
 *  an edited entry took the key, else 0; or a status, its reason in err, and the layer is as it was. */
int omx_panel_store__carry(const char *path, int layer, const char *contract_dir, const omx_panel_store_key *k,
                           int (*file_digest)(void *ctx, char hex_out[65]), void *ctx, int *carried, omx_panel_store_error *err);

/** The base (docs/descriptions-store.md 6): `entries_json`, a JSON array of { sha256, format, uri, entry }, written in key
 *  order into a new file of layer 0 with `built_from`, page size 4096, VACUUMed, user_version last, renamed onto `out`
 *  when whole. Every entry is checked as a put checks it.
 *  PRE: a path to build at.
 *  POST: 0 and `out` holds every entry; or a status, its reason in err, and `out` is as it was. */
int omx_panel_store__build(const char *out, const char *built_from, const char *contract_dir, const char *entries_json, omx_panel_store_error *err);

#endif

/* SPDX-License-Identifier: GPL-3.0-or-later */
/* Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com> */
/* omx-panel-db: the command over the reader and the writer (docs/descriptions-store.md, section 5). Only this command
 * and the tests read OMX_PANEL_STORE_BASE, _SYSTEM, _USER and OMX_CONTRACT_PATH; the library reads none. */
#define _GNU_SOURCE
#include "internal.h"

#include <cjson/cJSON.h>
#include <omx-contract/check.h>
#include <plugin-db/pin.h>

#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#define USAGE \
    "usage: omx-panel-db get --sha256 H --format F --uri U --source H [--rules N] --json\n" \
    "       omx-panel-db put --sha256 H --format F --uri U       (the entry as JSON on stdin)\n" \
    "       omx-panel-db remove --sha256 H --format F --uri U\n" \
    "       omx-panel-db list                                    (the keys of the layer of the effective uid, and which are edited)\n" \
    "       omx-panel-db build --out F --built-from C [--contract-dir D]   (the base, from [{sha256, format, uri, entry}] on stdin)\n" \
    "       omx-panel-db check\n" \
    "       omx-panel-db digest FILE...                          (each file's key digest, plugin-db's elf-load/1; - for one that cannot be read)\n" \
    "       omx-panel-db identify --format F --uri U --binary B --path P [--sha256 H] [--carry]\n" \
    "                                                            (the key, the source and the rules a plugin is stored with now)\n" \
    "       omx-panel-db source --format lv2|clap --path P\n" \
    "       omx-panel-db places [--production user|system]       (the layers' files as read now, or the installed ones)\n" \
    "       omx-panel-db rules                                   (OMX_PANEL_RULES_VERSION: the rules an entry is put with)\n" \
    "  places: [--scope user|system] [--base F] [--system F] [--user F] [--contract-dir D]\n" \
    "          (else OMX_PANEL_STORE_BASE, _SYSTEM, _USER, OMX_CONTRACT_PATH, then the installed places)\n" \
    "  exit: 0, 1 with the code on stderr, 2 on usage\n"

static int usage(void) { fputs(USAGE, stderr); return 2; }

typedef struct {
    const char *sha256, *format, *uri, *source, *path, *scope, *base, *system, *user, *contract, *production, *out, *built_from, *binary;
    int rules, json, carry;
} opts_t;

/** The words after the subcommand, into *o.
 *  PRE: a command line with a subcommand, and a place for the answer.
 *  POST: 0 and every word is in *o; or -1: a word the command does not know, or one without its value. */
static int parse(int argc, char **argv, opts_t *o) {
    OMXC_PRE(argc >= 2 && argv && o);
    memset(o, 0, sizeof *o);
    int i = 2;
    for (; i < argc; i++) {
        const char *a = argv[i];
        if (!strcmp(a, "--json")) { o->json = 1; continue; }
        if (!strcmp(a, "--carry")) { o->carry = 1; continue; }
        if (i + 1 >= argc) return -1;
        const char *v = argv[++i];
        if (!strcmp(a, "--sha256")) o->sha256 = v;
        else if (!strcmp(a, "--format")) o->format = v;
        else if (!strcmp(a, "--uri")) o->uri = v;
        else if (!strcmp(a, "--source")) o->source = v;
        else if (!strcmp(a, "--path")) o->path = v;
        else if (!strcmp(a, "--binary")) o->binary = v;
        else if (!strcmp(a, "--scope")) o->scope = v;
        else if (!strcmp(a, "--base")) o->base = v;
        else if (!strcmp(a, "--system")) o->system = v;
        else if (!strcmp(a, "--user")) o->user = v;
        else if (!strcmp(a, "--contract-dir")) o->contract = v;
        else if (!strcmp(a, "--production")) o->production = v;
        else if (!strcmp(a, "--out")) o->out = v;
        else if (!strcmp(a, "--built-from")) o->built_from = v;
        else if (!strcmp(a, "--rules")) o->rules = atoi(v);
        else return -1;
    }
    OMXC_POST(i == argc);
    return 0;
}

static const char *or_env(const char *flag, const char *var) { if (flag) return flag; const char *e = getenv(var); return e && *e ? e : NULL; }

static int fail(int st, const omx_panel_store_error *err) {
    fprintf(stderr, "%s %s\n", err->code ? err->code : "panel-store.error", err->message);
    return st ? 1 : 0;
}

/* the places: the flags, else the variables, else the installed ones; the system scope never has a home */
static int resolve(const opts_t *o, int writer, char **base, char **system, char **user, const char **contract, omx_panel_store_scope *scope) {
    if (o->scope && strcmp(o->scope, "system") && strcmp(o->scope, "user")) return -1;
    /* a writer writes the layer of the effective uid, whatever a scope flag says */
    int sys_scope = writer ? geteuid() == 0 : (o->scope ? !strcmp(o->scope, "system") : geteuid() == 0);
    *scope = sys_scope ? OMX_PANEL_STORE_SCOPE_SYSTEM : OMX_PANEL_STORE_SCOPE_USER;
    omx_panel_store_error err;
    char *b, *s, *u;
    if (omx_panel_store__places(*scope, &b, &s, &u, &err)) { fprintf(stderr, "%s %s\n", err.code, err.message); return 1; }
    const char *fb = or_env(o->base, "OMX_PANEL_STORE_BASE"), *fs = or_env(o->system, "OMX_PANEL_STORE_SYSTEM"), *fu = or_env(o->user, "OMX_PANEL_STORE_USER");
    if (fb) { free(b); b = strdup(fb); }
    if (fs) { free(s); s = strdup(fs); }
    if (fu && !sys_scope) { free(u); u = strdup(fu); }
    *base = b; *system = s; *user = u;
    *contract = or_env(o->contract, "OMX_CONTRACT_PATH");
    return 0;
}

static cJSON *json_text(const char *t) { return t ? cJSON_Parse(t) : cJSON_CreateNull(); }
static cJSON *str_or_null(const char *t) { return t ? cJSON_CreateString(t) : cJSON_CreateNull(); }

static void print_entry(const omx_panel_store_entry *e) {
    cJSON *o = cJSON_CreateObject();
    cJSON_AddItemToObject(o, "layer", str_or_null(e->layer));
    cJSON_AddItemToObject(o, "stale_edit_layer", str_or_null(e->stale_edit_layer));
    cJSON_AddNumberToObject(o, "edited", e->edited);
    cJSON_AddItemToObject(o, "made_by", str_or_null(e->made_by));
    cJSON_AddItemToObject(o, "family", str_or_null(e->family));
    cJSON_AddItemToObject(o, "fingerprint", str_or_null(e->fingerprint));
    cJSON_AddItemToObject(o, "body", json_text(e->body));
    cJSON_AddItemToObject(o, "groups_json", json_text(e->repeated_groups));
    cJSON_AddItemToObject(o, "refused", str_or_null(e->refused));
    cJSON_AddItemToObject(o, "group_outcome", str_or_null(e->group_outcome));
    cJSON_AddItemToObject(o, "group_reason", str_or_null(e->group_reason));
    cJSON *gs = cJSON_AddArrayToObject(o, "groups");
    for (size_t i = 0; i < e->ngroups; i++) {
        const omx_panel_store_group *g = &e->groups[i];
        cJSON *go = cJSON_CreateObject();
        cJSON_AddItemToObject(go, "symbol", str_or_null(g->symbol));
        cJSON_AddItemToObject(go, "name", str_or_null(g->name));
        cJSON_AddNumberToObject(go, "display_priority", (double)g->display_priority);
        cJSON_AddItemToObject(go, "rule", str_or_null(g->rule));
        cJSON_AddNumberToObject(go, "declared", g->declared);
        cJSON *ps = cJSON_AddArrayToObject(go, "ports");
        for (size_t p = 0; p < g->nports; p++) cJSON_AddItemToArray(ps, cJSON_CreateString(g->ports[p]));
        cJSON_AddItemToArray(gs, go);
    }
    cJSON *cs = cJSON_AddArrayToObject(o, "controls");
    for (size_t i = 0; i < e->ncontrols; i++) {
        const omx_panel_store_control *c = &e->controls[i];
        cJSON *co = cJSON_CreateObject();
        cJSON_AddItemToObject(co, "symbol", str_or_null(c->symbol));
        cJSON_AddItemToObject(co, "key", str_or_null(c->key));
        cJSON_AddItemToObject(co, "id", str_or_null(c->id));
        cJSON_AddItemToObject(co, "group_key", str_or_null(c->group_key));
        cJSON_AddNumberToObject(co, "governed", c->governed);
        cJSON_AddItemToArray(cs, co);
    }
    char *t = cJSON_PrintUnformatted(o);
    puts(t);
    free(t);
    cJSON_Delete(o);
}

/** One line of `list`: the key, and whether a person edited its entry, a tab between two.
 *  PRE: the three texts of the key.
 *  POST: none: the line is on stdout. */
static void print_key(const char *sha256, const char *format, const char *uri, int edited, void *ctx) {
    OMXC_PRE(sha256 && format && uri);
    (void)ctx;
    printf("%s\t%s\t%s\t%s\n", sha256, format, uri, edited ? "edited" : "derived");
}
static char *slurp_stdin(void) {
    size_t cap = 1 << 16, n = 0, r;
    char *b = malloc(cap + 1);
    while ((r = fread(b + n, 1, cap - n, stdin)) > 0) { n += r; if (n == cap) { cap *= 2; b = realloc(b, cap + 1); } }
    b[n] = 0;
    return b;
}

/** The files of the layers, as JSON on stdout: with --production the installed ones of that scope, else the ones every
 *  other command would read now (the flags, the variables, the installed places). A caller that watches the store for a
 *  change asks here, so the rule stays in one place.
 *  PRE: the options read.
 *  POST: 0 with the object on stdout, 1 with a code on stderr, 2 on usage. */
static int print_places(const opts_t *o) {
    OMXC_PRE(o);
    char *base = NULL, *system = NULL, *user = NULL;
    const char *contract;
    omx_panel_store_scope scope;
    omx_panel_store_error err = { 0 };
    int rc;
    if (o->production) {
        if (strcmp(o->production, "user") && strcmp(o->production, "system")) return usage();
        scope = strcmp(o->production, "user") ? OMX_PANEL_STORE_SCOPE_SYSTEM : OMX_PANEL_STORE_SCOPE_USER;
        rc = omx_panel_store__places(scope, &base, &system, &user, &err);
        if (rc) return fail(rc, &err);
    } else {
        rc = resolve(o, 0, &base, &system, &user, &contract, &scope);
        if (rc) return rc < 0 ? usage() : 1;
    }
    OMXC_POST(base && system);
    cJSON *j = cJSON_CreateObject();
    cJSON_AddStringToObject(j, "base", base);
    cJSON_AddStringToObject(j, "system", system);
    cJSON_AddItemToObject(j, "user", str_or_null(user));
    char *t = cJSON_PrintUnformatted(j);
    puts(t);
    free(t); cJSON_Delete(j); free(base); free(system); free(user);
    return 0;
}

/** A file's digest by one of plugin-db's functions of an open file (<plugin-db/pin.h>, the one owner of the calculation).
 *  PRE: a path, and phd_pin_fd_digest or phd_pin_fd_digest_file.
 *  POST: 0 and 64 digits; or -1 and an empty text: the file cannot be read, or says ELF and is not whole. */
static int digest_of(const char *path, int (*digest)(int fd, char hex[PHD_SHA256_HEX_LEN + 1]), char hex[65]) {
    OMXC_PRE(path && digest);
    hex[0] = 0;
    const int fd = open(path, O_RDONLY | O_CLOEXEC);
    const int rc = fd < 0 ? -1 : digest(fd, hex);
    if (fd >= 0) close(fd);
    if (rc) hex[0] = 0;
    OMXC_POST(strlen(hex) == (rc ? 0 : 64));
    return rc;
}

/** The digest an entry was keyed by before the key became plugin-db's: the plain SHA-256 of the whole file.
 *  PRE: `ctx` is the file's path.
 *  POST: as digest_of. */
static int plain_digest(void *ctx, char hex[65]) {
    OMXC_PRE(ctx);
    const int rc = digest_of(ctx, phd_pin_fd_digest_file, hex);
    OMXC_POST(rc || hex[0]);
    return rc;
}

/** The key digest of each file on stdout, one line a file in the order given, `-` for one that has none.
 *  PRE: `files` holds `n` paths.
 *  POST: 0 with `n` lines, 2 on usage: no file. */
static int print_digests(int n, char **files) {
    OMXC_PRE(n >= 0 && files);
    if (n == 0) return usage();
    for (int i = 0; i < n; i++) {
        char hex[65];
        puts(digest_of(files[i], phd_pin_fd_digest, hex) ? "-" : hex);
    }
    OMXC_POST(n > 0);
    return 0;
}

/** What a plugin is stored under now, as JSON on stdout: `sha256`, the key digest of its binary (the one given, else
 *  made), `source`, the hash of what its entry is derived from, and `rules`. With --carry, an entry an older version
 *  stored for the same file in the layer of the effective uid is brought under that key first (omx_panel_store__carry),
 *  and `carried` says whether a person's edit was.
 *  PRE: the options read.
 *  POST: 0 with the object on stdout, 1 with a code on stderr, 2 on usage. */
static int identify(const opts_t *o) {
    OMXC_PRE(o);
    omx_panel_store_error err = { 0 };
    char key[65], source[65];
    int carried = 0, rc = 0;
    if (!o->format || !o->uri || !o->binary || !o->path) return usage();
    if (o->sha256) {
        if (strlen(o->sha256) != 64 || strspn(o->sha256, "0123456789abcdef") != 64) return usage();
        memcpy(key, o->sha256, 65);
    } else if (digest_of(o->binary, phd_pin_fd_digest, key)) {
        fprintf(stderr, "panel-store.unreadable %s: no key can be made of it: it cannot be read, or it is no whole binary\n", o->binary);
        return 1;
    }
    if (omx_panel_store_source(o->format, o->path, source)) { fprintf(stderr, "panel-store.unreadable %s: no source can be made of it as %s\n", o->path, o->format); return 1; }
    if (o->carry) {
        char *base, *system, *user;
        const char *contract;
        omx_panel_store_scope scope;
        rc = resolve(o, 1, &base, &system, &user, &contract, &scope);
        if (rc) return rc < 0 ? usage() : 1;
        const int root = geteuid() == 0;
        const omx_panel_store_key k = { key, o->format, o->uri };
        rc = omx_panel_store__carry(root ? system : user, root ? 1 : 2, contract, &k, plain_digest, (void *)o->binary, &carried, &err);
        free(base); free(system); free(user);
        if (rc) return fail(rc, &err);
    }
    OMXC_POST(strlen(key) == 64 && strlen(source) == 64);
    printf("{\"sha256\":\"%s\",\"source\":\"%s\",\"rules\":%d,\"carried\":%s}\n", key, source, OMX_PANEL_RULES_VERSION, carried ? "true" : "false");
    return 0;
}

/** One command: `argv[1]` with its flags.
 *  PRE: none: a command that is not one, or a flag missing, is a usage error.
 *  POST: none: the exit status, which main holds to its three values. */
static int command(int argc, char **argv) {
    if (argc < 2) return usage();
    const char *cmd = argv[1];
    if (!strcmp(cmd, "digest")) return print_digests(argc - 2, argv + 2);
    opts_t o;
    if (parse(argc, argv, &o)) return usage();
    omx_panel_store_error err = { 0 };
    err.message[0] = 0;

    if (!strcmp(cmd, "source")) {
        char hex[65];
        if (!o.format || !o.path) return usage();
        if (omx_panel_store_source(o.format, o.path, hex)) { fprintf(stderr, "panel-store.unreadable %s: no source can be made of it as %s\n", o.path, o.format); return 1; }
        puts(hex);
        return 0;
    }
    if (!strcmp(cmd, "rules")) {
        /* the one place a derivation outside C reads the reader's rules version from (docs/descriptions-store.md 5) */
        if (argc != 2) return usage();
        printf("%d\n", OMX_PANEL_RULES_VERSION);
        return 0;
    }
    if (!strcmp(cmd, "build")) {
        /* the base from the derived entries on stdin (docs/descriptions-store.md 6); the base builder reads no variable
         * but the contract directory's, as every door of the command does */
        if (!o.out || !o.built_from) return usage();
        char *in = slurp_stdin();
        int rc = omx_panel_store__build(o.out, o.built_from, or_env(o.contract, "OMX_CONTRACT_PATH"), in, &err);
        free(in);
        return rc ? fail(rc, &err) : 0;
    }
    if (!strcmp(cmd, "places")) return print_places(&o);
    if (!strcmp(cmd, "identify")) return identify(&o);
    int writer = !strcmp(cmd, "put") || !strcmp(cmd, "remove") || !strcmp(cmd, "list");
    if (strcmp(cmd, "get") && strcmp(cmd, "check") && !writer) return usage();
    char *base, *system, *user;
    const char *contract;
    omx_panel_store_scope scope;
    int rc = resolve(&o, writer, &base, &system, &user, &contract, &scope);
    if (rc < 0) return usage();
    if (rc) return 1;

    if (!strcmp(cmd, "check")) {
        omx_panel_store *s;
        rc = omx_panel_store_open_at(base, system, user, contract, &s, &err);
        if (rc) return fail(rc, &err);
        omx_panel_store_close(s);
        puts("ok");
        return 0;
    }
    if (!strcmp(cmd, "list")) {
        /* the keys of the layer of the effective uid; a layer not made yet holds none, and is not made by a list */
        int root = geteuid() == 0;
        const char *path = root ? system : user;
        if (!path || access(path, F_OK)) return 0;
        omx_panel_store *w;
        rc = omx_panel_store_writer_open_at(path, root ? 1 : 2, contract, &w, &err);
        if (rc) return fail(rc, &err);
        rc = omx_panel_store__keys(w, print_key, NULL, &err);
        omx_panel_store_close(w);
        return rc ? fail(rc, &err) : 0;
    }
    if (!o.sha256 || !o.format || !o.uri) return usage();
    omx_panel_store_key key = { o.sha256, o.format, o.uri };
    if (!strcmp(cmd, "get")) {
        if (!o.source) return usage();
        omx_panel_store *s;
        rc = omx_panel_store_open_at(base, system, user, contract, &s, &err);
        if (rc) return fail(rc, &err);
        if (o.rules) omx_panel_store_set_rules(s, o.rules);
        omx_panel_store_entry e;
        rc = omx_panel_store_get(s, &key, o.source, &e);
        if (rc == OMX_PANEL_STORE_NO_ENTRY) puts("null");
        else if (rc == 0) print_entry(&e);
        else { err.code = omx_panel_store_code(rc); snprintf(err.message, sizeof err.message, "%s", omx_panel_store_message(s)); }
        omx_panel_store_close(s);
        return rc == 0 || rc == OMX_PANEL_STORE_NO_ENTRY ? 0 : fail(rc, &err);
    }
    /* put and remove write the layer of the effective uid */
    omx_panel_store *w;
    int root = geteuid() == 0;
    rc = omx_panel_store_writer_open_at(root ? system : user, root ? 1 : 2, contract, &w, &err);
    if (rc) return fail(rc, &err);
    if (!strcmp(cmd, "remove")) rc = omx_panel_store_remove(w, &key, &err);
    else { char *in = slurp_stdin(); rc = omx_panel_store_put(w, &key, in, &err); free(in); }
    omx_panel_store_close(w);
    return rc ? fail(rc, &err) : 0;
}

/** PRE: `argv` holds `argc` arguments.
 *  POST: 0, 1 with a code on stderr, or 2 on usage. */
int main(int argc, char **argv) {
    OMXC_PRE(argc >= 0 && argv);
    const int st = command(argc, argv);
    OMXC_POST(st >= 0 && st <= 2);
    return st;
}

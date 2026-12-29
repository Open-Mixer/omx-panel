/* SPDX-License-Identifier: GPL-3.0-or-later */
/* Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com> */
/*
 * What an opening of the store reads again in a process that opened it before (docs/descriptions-store.md, section 5):
 * nothing of the contract and no word of the store while the files stand, and what changed, however it changed, at the
 * next opening. The kernel counts the contract files opened (inotify); the linker's --wrap counts the comparisons, and
 * holds the clock of the files still, so that one part of what tells a change is tried at a time.
 *
 *   reopen <base> <user> <contract dir> <the entry>
 *
 * The user layer holds <the entry>, the JSON a put takes, under the key and the source below; it and the contract directory
 * are written to. One line per step on stdout. Exit 0: every step held; 1: one did not; 2: the fixtures are not what this says.
 */
#define _GNU_SOURCE
#include "internal.h"

#include <sqlite3.h>

#include <errno.h>
#include <ftw.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/inotify.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>

static const omx_panel_store_key KEY = { "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "lv2", "urn:test:plugin" };
#define SOURCE "1111111111111111111111111111111111111111111111111111111111111111"

static const char *base, *user, *contract;
static char formats[4096];                     /* the contract file that is changed: it holds the word "lv2" */
static int failed;

/* ------------------------------------------------------------------------------------------------- what is counted */

static int compared;
int __real_sqlite3_prepare_v2(sqlite3 *db, const char *sql, int n, sqlite3_stmt **st, const char **tail);
int __wrap_sqlite3_prepare_v2(sqlite3 *db, const char *sql, int n, sqlite3_stmt **st, const char **tail) {
    __atomic_add_fetch(&compared, !strncmp(sql, "SELECT DISTINCT", 15), __ATOMIC_RELAXED);
    return __real_sqlite3_prepare_v2(db, sql, n, st, tail);
}

static int still;           /* the files' clock does not move */
static const char *next;    /* a file that takes the user layer's place once it is opened: at the second look at it, the first is for whether it is there */
static int looks;
int __real_stat(const char *path, struct stat *st);
int __wrap_stat(const char *path, struct stat *st) {
    if (next && !strcmp(path, user) && ++looks == 2) { if (rename(next, user)) exit(2); next = NULL; }
    int rc = __real_stat(path, st);
    if (rc == 0 && still) st->st_ctim = (struct timespec){ 0 };
    return rc;
}

static int watch = -1;
static int watch_dir(const char *path, const struct stat *st, int type, struct FTW *f) {
    (void)st; (void)f;
    return type == FTW_D && inotify_add_watch(watch, path, IN_OPEN) < 0;
}
/* the contract files opened since the last call */
static int opened(void) {
    char b[1 << 14] __attribute__((aligned(__alignof__(struct inotify_event))));
    int n = 0;
    ssize_t got;
    while ((got = read(watch, b, sizeof b)) > 0)
        for (char *p = b; p < b + got; p += sizeof(struct inotify_event) + ((struct inotify_event *)p)->len)
            if (!(((struct inotify_event *)p)->mask & IN_ISDIR)) n++;
    return n;
}

/* ------------------------------------------------------------------------------------------------- what is changed */

static sqlite3 *connect_to(const char *path) {
    sqlite3 *db;
    if (sqlite3_open_v2(path, &db, SQLITE_OPEN_READWRITE, NULL)) { fprintf(stderr, "%s: %s\n", path, sqlite3_errmsg(db)); exit(2); }
    return db;
}
static void exec(sqlite3 *db, const char *statement) {
    if (sqlite3_exec(db, statement, NULL, NULL, NULL)) { fprintf(stderr, "%s: %s\n", statement, sqlite3_errmsg(db)); exit(2); }
}
static void sql(const char *path, const char *statement) {
    sqlite3 *db = connect_to(path);
    exec(db, statement);
    sqlite3_close(db);
}

/* SQLite's count of the writes, four bytes at 24 of the header, taken from `from` into `path` */
static void as_often_as(const char *from, const char *path) {
    char n[4];
    FILE *f = fopen(from, "rb"), *t = fopen(path, "r+b");
    if (!f || !t || fseek(f, 24, SEEK_SET) || fread(n, 1, 4, f) != 4 || fseek(t, 24, SEEK_SET) || fwrite(n, 1, 4, t) != 4 || fclose(f) || fclose(t)) exit(2);
}

/* every `from` of a file made `to`: written over it, or beside it and moved into its place */
enum how { IN_PLACE, REPLACED };
static void edit(const char *path, const char *from, const char *to, enum how how) {
    char text[1 << 14], new[4200], *p = text;
    FILE *f = fopen(path, "rb");
    size_t n = f ? fread(text, 1, sizeof text - 1, f) : 0;
    if (n == 0 || n == sizeof text - 1 || fclose(f)) exit(2);
    text[n] = 0;
    if (*from && !strstr(text, from)) { fprintf(stderr, "%s holds no %s\n", path, from); exit(2); }
    snprintf(new, sizeof new, "%s.new", path);
    if (!still) nanosleep(&(struct timespec){ .tv_nsec = 20000000 }, NULL);     /* more than one tick */
    if (!(f = fopen(how == REPLACED ? new : path, "wb"))) exit(2);
    for (char *at; *from && (at = strstr(p, from)); p = at + strlen(from)) if (fprintf(f, "%.*s%s", (int)(at - p), p, to) < 0) exit(2);
    if (fputs(p, f) < 0 || fclose(f) || (how == REPLACED && rename(new, path))) exit(2);
}

/* --------------------------------------------------------------------------------------------------- one opening */

typedef struct { int status, opened, compared; char message[256]; } opening_t;
static opening_t opening(void) {
    omx_panel_store *s;
    omx_panel_store_error err = { 0 };
    opening_t o = { 0 };
    opened();
    compared = 0;
    o.status = omx_panel_store_open_at(base, NULL, user, contract, &s, &err);
    o.compared = compared;
    snprintf(o.message, sizeof o.message, "%s", err.message);
    if (!o.status) {
        omx_panel_store_entry e;
        if (omx_panel_store_get(s, &KEY, SOURCE, &e)) { o.status = -1; snprintf(o.message, sizeof o.message, "the entry is not read: %s", omx_panel_store_message(s)); }
    }
    omx_panel_store_close(s);
    o.opened = opened();
    return o;
}
static void step(const char *name, int holds, const opening_t *o) {
    printf("%s\n", name);
    if (holds) return;
    failed = 1;
    fprintf(stderr, "%s: does not hold: status %d (%s), %d contract files opened, %d columns compared\n", name, o->status, o->message, o->opened, o->compared);
}
static void answers(const char *name) { opening_t o = opening(); step(name, o.status == 0, &o); }
static void refuses(const char *name, const char *column, const char *word) {
    opening_t o = opening();
    char want[256];
    snprintf(want, sizeof want, "%s: %s holds \"%s\", a word of none of its items", user, column, word);
    step(name, o.status == OMX_PANEL_STORE_WORD_UNKNOWN && !strcmp(o.message, want), &o);
}

static void *many(void *arg) {
    for (int i = 0; i < 25; i++) {
        omx_panel_store *s;
        omx_panel_store_entry e;
        if (omx_panel_store_open_at(base, NULL, user, contract, &s, NULL) || omx_panel_store_get(s, &KEY, SOURCE, &e)) *(int *)arg = 1;
        omx_panel_store_close(s);
    }
    return NULL;
}

int main(int argc, char **argv) {
    if (argc != 5) { fputs("usage: reopen <base> <user> <contract dir> <the entry>\n", stderr); return 2; }
    base = argv[1]; user = argv[2]; contract = argv[3];
    snprintf(formats, sizeof formats, "%s/plugin-db/plugin-db.json", contract);
    char json[1 << 14] = "";
    FILE *f = fopen(argv[4], "rb");
    if (!f || fread(json, 1, sizeof json - 1, f) == 0 || fclose(f)) return 2;
    if ((watch = inotify_init1(IN_NONBLOCK)) < 0 || nftw(contract, watch_dir, 8, FTW_PHYS)) { perror("inotify"); return 2; }

    opening_t o = opening();
    step("the first opening reads the contract and compares the words", o.status == 0 && o.opened > 0 && o.compared > 0, &o);
    o = opening();
    step("the second reads and compares nothing", o.status == 0 && o.opened == 0 && o.compared == 0, &o);

    omx_panel_store *w;
    omx_panel_store_error err = { 0 };
    if (omx_panel_store_writer_open_at(user, 2, contract, &w, &err)) { fprintf(stderr, "%s\n", err.message); return 2; }
    o.opened = opened();
    step("a writer reads nothing of the contract", o.opened == 0, &o);

    still = 1;          /* two writes within one tick of the clock: the count of writes tells */
    answers("the layer is found good while the clock stands");
    sql(user, "UPDATE description SET family = 'no-such'");
    refuses("an unknown word written in place is refused", "description.family", "no-such");
    refuses("and refused again", "description.family", "no-such");
    sql(user, "UPDATE description SET family = 'eq'");
    o = opening();
    step("and no more once it is gone, the contract not read again", o.status == 0 && o.opened == 0 && o.compared > 0, &o);

    edit(formats, "\"lv2\"", "\"lv3\"", REPLACED);      /* the file is another one, as large */
    refuses("a contract file put in the place of another is read", "plugin.format", "lv2");
    refuses("and its refusal is not kept", "plugin.format", "lv2");
    /* the writer looks its words up in the contract it opened with, which nobody else holds now */
    o.status = omx_panel_store_put(w, &KEY, json, &err);
    snprintf(o.message, sizeof o.message, "%s", err.message);
    step("a writer opened before it keeps its own", o.status == 0, &o);
    omx_panel_store_close(w);
    edit(formats, "\"lv3\"", "\"lv2\"", REPLACED);
    answers("the former words are read again");
    edit(formats, "\"lv2\"", "\"no-lv2\"", IN_PLACE);   /* the same file, larger */
    refuses("a contract file that grew is read", "plugin.format", "lv2");
    edit(formats, "\"no-lv2\"", "\"lv2\"", IN_PLACE);
    answers("and one that shrank");

    /* a write-ahead log: the write is not in the file yet, which stands as it stood */
    sqlite3 *log = connect_to(user);
    exec(log, "PRAGMA journal_mode = WAL; UPDATE description SET family = 'eq'; PRAGMA wal_checkpoint(TRUNCATE)");
    answers("a layer with a write-ahead log is found good");
    exec(log, "UPDATE description SET family = 'no-such'");
    refuses("an unknown word in its log is refused", "description.family", "no-such");
    exec(log, "UPDATE description SET family = 'eq'; PRAGMA journal_mode = DELETE");
    sqlite3_close(log);

    /* a layer replaced after it was opened and before it is looked at: written as often, as large, the clock stands */
    char other[4200], copy[8600];
    snprintf(other, sizeof other, "%s.other", user);
    snprintf(copy, sizeof copy, "VACUUM INTO '%s'", other);
    sql(user, copy);
    sql(user, "VACUUM");
    sql(other, "UPDATE description SET family = 'no-such'");
    as_often_as(user, other);
    next = other;
    answers("the layer replaced while it is opened answers what was opened");
    refuses("and the one in its place is read by the next opening", "description.family", "no-such");
    sql(user, "UPDATE description SET family = 'eq'");

    still = 0;
    answers("the store is found good while the clock moves");
    edit(formats, "\"lv2\"", "\"lv3\"", IN_PLACE);      /* the same file, as large: only the clock tells */
    refuses("a contract file rewritten is read", "plugin.format", "lv2");
    edit(formats, "\"lv3\"", "\"lv2\"", IN_PLACE);
    answers("and the former words again");

    pthread_t t[4];
    int wrong[4] = { 0 };
    for (int i = 0; i < 4; i++) if (pthread_create(&t[i], NULL, many, &wrong[i])) return 2;
    for (int i = 0; i < 25; i++) edit(formats, "", "", REPLACED);       /* another file, the same words */
    for (int i = 0; i < 4; i++) if (pthread_join(t[i], NULL)) return 2;
    o = opening();
    step("four threads open while the contract is replaced", o.status == 0 && !(wrong[0] | wrong[1] | wrong[2] | wrong[3]), &o);
    return failed;
}

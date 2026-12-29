/* SPDX-License-Identifier: GPL-3.0-or-later */
/* Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com> */
/*
 * The store when memory runs out (docs/descriptions-store.md, section 5). Every operation of src/store.c runs again and
 * again, each time failing at another place: there alone, then there and everywhere after it. Each run is a process of its
 * own, so a crash is counted and the next run goes on. A run holds when the call is refused or answers whole, and when what
 * it leaves behind is sound: the handle answers in full as soon as there is memory again, a refused put has written
 * nothing, a refused build has left no file.
 *
 * A place is an allocation of the store's own (the linker's --wrap reaches the calls src/store.c makes, and no library's);
 * an allocation of cJSON's; or a call the store makes of SQLite, which then finds no memory at all. A refusal says that
 * memory ran out, whichever it was. A failure of the store's own is always refused; SQLite may do without a cache page and
 * still answer whole. The contract loader's allocations are its own repository's to test.
 *
 *   alloc-failure <dir> <base> <user> <contract dir> <LV2 bundle> <CLAP descriptor> <the entry> <another entry>
 *
 * <dir> is scratch; the user layer holds <the entry>, a file of the JSON a put takes, under the key and the source below, and
 * <another entry> is what a put replaces it with. One line per operation and kind on stdout. Exit 0: every run held;
 * 1: one did not; 2: the fixtures are not what this says.
 */
#define _GNU_SOURCE
#include "internal.h"

#include <cjson/cJSON.h>
#include <sqlite3.h>

#include <errno.h>
#include <ftw.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>

#define SHA "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
#define NEW_SHA "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
#define SOURCE "1111111111111111111111111111111111111111111111111111111111111111"
static const omx_panel_store_key KEY = { SHA, "lv2", "urn:test:plugin" };

/* ------------------------------------------------------------------------------------------- the failed allocation */

enum kind { OWN, CJSON, SQLITE, NKINDS };
static const char *const KIND[NKINDS] = { "own", "cjson", "sqlite" };

/* while `armed`: the `nth` place of `kind` fails, and with `on` every later one too */
static struct { int armed; enum kind kind; long nth; int on; long seen, failed; } fault;

/* one more place of `kind`: is it one that fails? */
static int due(enum kind kind) {
    if (!fault.armed || kind != fault.kind) return 0;
    fault.seen++;
    return fault.seen == fault.nth || (fault.on && fault.seen > fault.nth);
}
static int fails(enum kind kind) {
    if (!due(kind)) return 0;
    fault.failed++;
    errno = ENOMEM;
    return 1;
}

void *__real_malloc(size_t n);
void *__real_calloc(size_t n, size_t size);
void *__real_realloc(void *p, size_t n);
char *__real_strdup(const char *s);
void *__wrap_malloc(size_t n) { return fails(OWN) ? NULL : __real_malloc(n); }
void *__wrap_calloc(size_t n, size_t size) { return fails(OWN) ? NULL : __real_calloc(n, size); }
void *__wrap_realloc(void *p, size_t n) { return fails(OWN) ? NULL : __real_realloc(p, n); }
char *__wrap_strdup(const char *s) { return fails(OWN) ? NULL : __real_strdup(s); }
int __wrap_asprintf(char **out, const char *fmt, ...) {
    if (fails(OWN)) { *out = NULL; return -1; }
    va_list ap;
    va_start(ap, fmt);
    int n = vasprintf(out, fmt, ap);
    va_end(ap);
    return n;
}

static void *cjson_malloc(size_t n) { return fails(CJSON) ? NULL : __real_malloc(n); }

static sqlite3_mem_methods sqlite_memory;
static int starved;         /* inside a call that finds no memory */
static void *sqlite_malloc(int n) { return starved ? fault.failed++, NULL : sqlite_memory.xMalloc(n); }
static void *sqlite_realloc(void *p, int n) { return starved ? fault.failed++, NULL : sqlite_memory.xRealloc(p, n); }

int __real_sqlite3_open_v2(const char *name, sqlite3 **db, int flags, const char *vfs);
int __real_sqlite3_prepare_v2(sqlite3 *db, const char *sql, int n, sqlite3_stmt **st, const char **tail);
int __real_sqlite3_exec(sqlite3 *db, const char *sql, int (*row)(void *, int, char **, char **), void *ctx, char **message);
int __real_sqlite3_bind_text(sqlite3_stmt *st, int i, const char *t, int n, void (*done)(void *));
int __real_sqlite3_step(sqlite3_stmt *st);
const unsigned char *__real_sqlite3_column_text(sqlite3_stmt *st, int col);
static int fed(int rc) { starved = 0; return rc; }
#define STARVED(call) (starved = due(SQLITE), fed(call))
int __wrap_sqlite3_open_v2(const char *name, sqlite3 **db, int flags, const char *vfs) { return STARVED(__real_sqlite3_open_v2(name, db, flags, vfs)); }
int __wrap_sqlite3_prepare_v2(sqlite3 *db, const char *sql, int n, sqlite3_stmt **st, const char **tail) { return STARVED(__real_sqlite3_prepare_v2(db, sql, n, st, tail)); }
int __wrap_sqlite3_exec(sqlite3 *db, const char *sql, int (*row)(void *, int, char **, char **), void *ctx, char **message) { return STARVED(__real_sqlite3_exec(db, sql, row, ctx, message)); }
int __wrap_sqlite3_bind_text(sqlite3_stmt *st, int i, const char *t, int n, void (*done)(void *)) { return STARVED(__real_sqlite3_bind_text(st, i, t, n, done)); }
int __wrap_sqlite3_step(sqlite3_stmt *st) { return STARVED(__real_sqlite3_step(st)); }
/* a text SQLite has no memory for is NULL, by its documentation: whether it needs any is for each release to choose */
const unsigned char *__wrap_sqlite3_column_text(sqlite3_stmt *st, int col) { return fails(SQLITE) ? NULL : __real_sqlite3_column_text(st, col); }

static void hook_libraries(void) {
    cJSON_InitHooks(&(cJSON_Hooks){ .malloc_fn = cjson_malloc, .free_fn = free });
    sqlite3_mem_methods m;
    if (sqlite3_config(SQLITE_CONFIG_GETMALLOC, &sqlite_memory) != SQLITE_OK) exit(2);
    m = sqlite_memory;
    m.xMalloc = sqlite_malloc;
    m.xRealloc = sqlite_realloc;
    if (sqlite3_config(SQLITE_CONFIG_MALLOC, &m) != SQLITE_OK) exit(2);
    /* no memory set apart for a connection's small allocations: a call without memory would find them there */
    if (sqlite3_config(SQLITE_CONFIG_LOOKASIDE, 0, 0) != SQLITE_OK) exit(2);
}

/* the call under test, the one thing done while allocations fail */
#define FAULTED(call) (fault.armed = 1, (call), fault.armed = 0)

/* ------------------------------------------------------------------------------------------------ what a run answers */

enum { REFUSED = 10, WHOLE = 11, UNTOUCHED = 12, WRONG = 13 };
static const char *running;      /* the operation, for a message */

/* the run does not hold: say why and end it */
__attribute__((format(printf, 1, 2), noreturn)) static void wrong(const char *fmt, ...) {
    va_list ap;
    fprintf(stderr, "%s: %s %ld%s: ", running, KIND[fault.kind], fault.nth, fault.on ? " and all after it" : "");
    va_start(ap, fmt);
    vfprintf(stderr, fmt, ap);
    va_end(ap);
    fputc('\n', stderr);
    exit(WRONG);
}
#define MUST(cond, ...) do { if (!(cond)) wrong(__VA_ARGS__); } while (0)

/* the call was refused with `status` and `message`: whichever allocation failed, that is what it says */
static int refused(int status, const char *message) {
    MUST(fault.failed, "refused with %d (%s), and no allocation failed", status, message);
    MUST(status == OMX_PANEL_STORE_UNREADABLE, "refused with %d (%s), not as unreadable", status, message);
    MUST(strstr(message, "out of memory") || strstr(message, strerror(ENOMEM)), "refused with \"%s\", which does not say memory", message);
    return REFUSED;
}
/* the call answered, and the caller checked that the answer is whole */
static int whole(void) {
    MUST(!(fault.kind == OWN && fault.failed), "an allocation of the store's own failed and the call says it did not");
    return WHOLE;
}

/* ------------------------------------------------------------------------------------------------------- the fixtures */

static const char *dir, *base, *user, *contract, *bundle, *descriptor;
static char *entry, *other;                    /* what the user layer holds, and what a put replaces it with */
static char entry_answer[1 << 14], other_answer[1 << 14];
static char run_dir[4096], layer[4200];        /* made anew for every run, and a layer in it */

static char *slurp(const char *path) {
    FILE *fp = fopen(path, "rb");
    char *b = calloc(1, 1 << 16);
    if (!fp || !b || fread(b, 1, (1 << 16) - 1, fp) == 0) { fprintf(stderr, "%s: cannot read it\n", path); exit(2); }
    fclose(fp);
    return b;
}

static int remove_one(const char *path, const struct stat *st, int type, struct FTW *f) { (void)st; (void)type; (void)f; return remove(path); }
static void fresh_run_dir(void) {
    if (nftw(run_dir, remove_one, 8, FTW_DEPTH | FTW_PHYS) != 0 && errno != ENOENT) exit(2);
    if (mkdir(run_dir, 0755) != 0) exit(2);
}
static void copy(const char *from, const char *to) {
    FILE *in = fopen(from, "rb"), *out = fopen(to, "wb");
    char b[1 << 14];
    size_t n;
    if (!in || !out) { fprintf(stderr, "%s: cannot copy it to %s\n", from, to); exit(2); }
    while ((n = fread(b, 1, sizeof b, in)) > 0) if (fwrite(b, 1, n, out) != n) exit(2);
    fclose(in);
    if (fclose(out)) exit(2);
}
/* the first file of the run's directory that is not `but`, or "": where a temporary left behind shows */
static const char *but;
static char left[4200];
static int note_file(const char *path, const struct stat *st, int type, struct FTW *f) {
    (void)st; (void)f;
    if (type != FTW_F || !strcmp(path, but)) return 0;
    snprintf(left, sizeof left, "%s", path);
    return 1;
}
static const char *left_behind(const char *expected) {
    but = expected;
    left[0] = 0;
    nftw(run_dir, note_file, 8, FTW_PHYS);
    return left;
}

/* an entry as text, every field of it: the compare of two answers */
static const char *or_null(const char *t) { return t ? t : "NULL"; }
static void as_text(const omx_panel_store_entry *e, char *out, size_t cap) {
    FILE *f = fmemopen(out, cap, "w");
    if (!f) exit(2);
    fprintf(f, "%d %s %s %s\nbody %s\nrepeated %s\nrefused %s\nverdict %s %s\n", e->edited, or_null(e->made_by), or_null(e->family), or_null(e->fingerprint),
            or_null(e->body), or_null(e->repeated_groups), or_null(e->refused), or_null(e->group_outcome), or_null(e->group_reason));
    for (size_t i = 0; i < e->ngroups; i++) {
        const omx_panel_store_group *g = &e->groups[i];
        fprintf(f, "group %s %s %s %ld %d:", or_null(g->symbol), or_null(g->name), or_null(g->rule), g->display_priority, g->declared);
        for (size_t p = 0; p < g->nports; p++) fprintf(f, " %s", or_null(g->ports[p]));
        fputc('\n', f);
    }
    for (size_t i = 0; i < e->ncontrols; i++) {
        const omx_panel_store_control *c = &e->controls[i];
        fprintf(f, "control %s %s %s %s %d\n", or_null(c->symbol), or_null(c->key), or_null(c->id), or_null(c->group_key), c->governed);
    }
    if (fclose(f)) exit(2);
}

/* the handle answers KEY with `want`, or with no entry when `want` is NULL */
static void answers(omx_panel_store *s, const char *want, const char *who) {
    omx_panel_store_entry e;
    char got[sizeof entry_answer];
    int st = omx_panel_store_get(s, &KEY, SOURCE, &e);
    if (!want) { MUST(st == OMX_PANEL_STORE_NO_ENTRY, "%s: %d (%s), where the key has no entry", who, st, omx_panel_store_message(s)); return; }
    MUST(st == 0, "%s: refused with %d (%s)", who, st, omx_panel_store_message(s));
    as_text(&e, got, sizeof got);
    MUST(!strcmp(got, want), "%s answers\n%swhere the entry is\n%s", who, got, want);
}
/* a reader opened with memory to spare, of the base and the layer at `path` */
static void file_answers(const char *path, const char *want, const char *who) {
    omx_panel_store *s;
    omx_panel_store_error err = { 0 };
    int st = omx_panel_store_open_at(base, NULL, path, contract, &s, &err);
    MUST(st == 0, "%s: the store does not open again: %d (%s)", who, st, err.message);
    answers(s, want, who);
    omx_panel_store_close(s);
}

/* ------------------------------------------------------------------------------------------------------ the operations */

static int places(void) {
    omx_panel_store_error err = { 0 };
    char *b, *s, *u;
    int st, home = omx_panel_store__places(OMX_PANEL_STORE_SCOPE_USER, &b, &s, &u, &err) == 0;       /* a uid no password database knows has none */
    if (home) { free(b); free(s); free(u); }
    b = s = u = "";
    FAULTED(st = omx_panel_store__places(home ? OMX_PANEL_STORE_SCOPE_USER : OMX_PANEL_STORE_SCOPE_SYSTEM, &b, &s, &u, &err));
    if (st) { MUST(!b && !s && !u, "refused, and a place is handed out"); return refused(st, err.message); }
    MUST(b && s && !u == !home, "a place is missing");
    MUST(!strcmp(b, OMX_PANEL_STORE_BASE_PATH) && !strcmp(s, OMX_PANEL_STORE_SYSTEM_PATH) && (!u || strstr(u, OMX_PANEL_STORE_USER_SUFFIX)), "the places are %s, %s, %s", b, s, u ? u : "none");
    free(b); free(s); free(u);
    return whole();
}

static int reader_open(void) {
    omx_panel_store *s = NULL;
    omx_panel_store_error err = { 0 };
    int st;
    FAULTED(st = omx_panel_store_open_at(base, NULL, user, contract, &s, &err));
    if (st) {
        MUST(!s, "refused, and a handle is handed out");
        int verdict = refused(st, err.message);
        file_answers(user, entry_answer, "the store opened again");
        return verdict;
    }
    answers(s, entry_answer, "the reader opened");
    omx_panel_store_close(s);
    return whole();
}

static int get(void) {
    omx_panel_store *s;
    omx_panel_store_error err = { 0 };
    omx_panel_store_entry e;
    char got[sizeof entry_answer];
    int st = omx_panel_store_open_at(base, NULL, user, contract, &s, &err), verdict;
    MUST(st == 0, "the reader does not open: %s", err.message);
    FAULTED(st = omx_panel_store_get(s, &KEY, SOURCE, &e));
    as_text(&e, got, sizeof got);
    if (st == 0) { MUST(!strcmp(got, entry_answer), "the answer is\n%swhere the entry is\n%s", got, entry_answer); verdict = whole(); }
    else {
        char none[sizeof entry_answer];
        as_text(&(omx_panel_store_entry){ 0 }, none, sizeof none);
        MUST(st != OMX_PANEL_STORE_NO_ENTRY, "answered that no layer holds the key");
        MUST(!strcmp(got, none), "refused, and the answer holds\n%s", got);
        verdict = refused(st, omx_panel_store_message(s));
    }
    answers(s, entry_answer, "the same reader, asked again");
    omx_panel_store_close(s);
    return verdict;
}

static int source_of(const char *format, const char *path) {
    char want[65], got[65] = "";
    int st;
    MUST(omx_panel_store_source(format, path, want) == 0, "%s has no source", path);
    FAULTED(st = omx_panel_store_source(format, path, got));
    if (st) return refused(st == -1 ? OMX_PANEL_STORE_UNREADABLE : st, "out of memory");      /* its one refusal is -1, with no text */
    MUST(!strcmp(got, want), "the source is %s where it is %s", got, want);
    return whole();
}
static int source_lv2(void) { return source_of("lv2", bundle); }
static int source_clap(void) { return source_of("clap", descriptor); }

static int writer_open(void) {
    omx_panel_store *w = NULL;
    omx_panel_store_error err = { 0 };
    int st, verdict;
    snprintf(layer, sizeof layer, "%s/made/here/panel.sqlite", run_dir);
    FAULTED(st = omx_panel_store_writer_open_at(layer, 2, contract, &w, &err));
    if (st) {
        MUST(!w, "refused, and a handle is handed out");
        verdict = refused(st, err.message);
        MUST(!*left_behind(layer), "refused, and %s is left behind", left);
        st = omx_panel_store_writer_open_at(layer, 2, contract, &w, &err);
        MUST(st == 0, "the writer does not open after that: %d (%s)", st, err.message);
    } else verdict = whole();
    /* it writes and it replaces: an entry whole over another, none of whose rows stay */
    MUST(!omx_panel_store_put(w, &KEY, entry, &err), "the writer opened cannot put: %s", err.message);
    MUST(!omx_panel_store_put(w, &KEY, other, &err), "the writer opened cannot replace: %s", err.message);
    omx_panel_store_close(w);
    file_answers(layer, other_answer, "the layer made");
    return verdict;
}

/* a writer of a copy of the user layer */
static omx_panel_store *writer(void) {
    omx_panel_store *w;
    omx_panel_store_error err = { 0 };
    snprintf(layer, sizeof layer, "%s/panel.sqlite", run_dir);
    copy(user, layer);
    MUST(!omx_panel_store_writer_open_at(layer, 2, contract, &w, &err), "the writer does not open: %s", err.message);
    return w;
}

static int put(void) {
    omx_panel_store_error err = { 0 };
    omx_panel_store *w = writer();
    int st, verdict;
    FAULTED(st = omx_panel_store_put(w, &KEY, other, &err));
    if (st) {
        verdict = refused(st, err.message);
        file_answers(layer, entry_answer, "the layer after a refused put");
        st = omx_panel_store_put(w, &KEY, other, &err);
        MUST(st == 0, "the same writer cannot put after that: %d (%s)", st, err.message);
    } else verdict = whole();
    omx_panel_store_close(w);
    file_answers(layer, other_answer, "the layer after the put");
    return verdict;
}

static int remove_entry(void) {
    omx_panel_store_error err = { 0 };
    omx_panel_store *w = writer();
    int st, verdict;
    FAULTED(st = omx_panel_store_remove(w, &KEY, &err));
    if (st) {
        verdict = refused(st, err.message);
        file_answers(layer, entry_answer, "the layer after a refused remove");
        st = omx_panel_store_remove(w, &KEY, &err);
        MUST(st == 0, "the same writer cannot remove after that: %d (%s)", st, err.message);
    } else verdict = whole();
    omx_panel_store_close(w);
    file_answers(layer, NULL, "the layer after the remove");
    return verdict;
}

static void one_key(const char *sha256, const char *format, const char *uri, int edited, void *ctx) {
    MUST(sha256 && format && uri, "a key is listed with a part missing");
    MUST(edited == 1, "the entry a person edited is listed as derived");
    MUST(!strcmp(sha256, KEY.sha256) && !strcmp(format, KEY.format) && !strcmp(uri, KEY.uri), "the key %s %s %s is listed", sha256, format, uri);
    ++*(int *)ctx;
}
static int keys(void) {
    omx_panel_store_error err = { 0 };
    omx_panel_store *w = writer();
    int st, n = 0;
    FAULTED(st = omx_panel_store__keys(w, one_key, &n, &err));
    omx_panel_store_close(w);
    if (st) return refused(st, err.message);
    MUST(n == 1, "%d keys are listed where there is one", n);
    return whole();
}

/* the digest the layer's entry was kept under: the plain one of the file at hand */
static int old_digest(void *ctx, char hex[65]) {
    ++*(int *)ctx;
    snprintf(hex, 65, "%s", KEY.sha256);
    return 0;
}
static int carry(void) {
    omx_panel_store_error err = { 0 };
    const omx_panel_store_key new_key = { NEW_SHA, KEY.format, KEY.uri };
    int st, verdict, asked = 0, carried = 0;
    snprintf(layer, sizeof layer, "%s/panel.sqlite", run_dir);
    copy(user, layer);
    FAULTED(st = omx_panel_store__carry(layer, 2, contract, &new_key, old_digest, &asked, &carried, &err));
    if (st) {
        verdict = refused(st, err.message);
        MUST(!carried, "refused, and said to be carried");
        file_answers(layer, entry_answer, "the layer after a refused carry");
        st = omx_panel_store__carry(layer, 2, contract, &new_key, old_digest, &asked, &carried, &err);
        MUST(st == 0, "the entry is not carried after that: %d (%s)", st, err.message);
    } else verdict = whole();
    MUST(carried == 1, "the entry a person edited is not said to be carried");
    file_answers(layer, NULL, "the old key after the carry");
    omx_panel_store *s;
    omx_panel_store_entry e;
    char got[sizeof entry_answer];
    MUST(!omx_panel_store_open_at(base, NULL, layer, contract, &s, &err), "the layer does not open after the carry: %s", err.message);
    MUST(omx_panel_store_get(s, &new_key, SOURCE, &e) == 0, "the new key is not held after the carry: %s", omx_panel_store_message(s));
    as_text(&e, got, sizeof got);
    MUST(!strcmp(got, entry_answer), "the new key answers\n%swhere the entry is\n%s", got, entry_answer);
    omx_panel_store_close(s);
    return verdict;
}

static int build(void) {
    omx_panel_store_error err = { 0 };
    const char *commit = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    char out[4200], *entries;
    int st, verdict;
    /* two entries, the later key first: the build sorts them */
    if (asprintf(&entries, "[{\"sha256\":\"" SHA "\",\"format\":\"lv2\",\"uri\":\"%s\",\"entry\":%s},{\"sha256\":\"" SHA "\",\"format\":\"lv2\",\"uri\":\"urn:test:a\",\"entry\":%s}]",
                 KEY.uri, entry, other) < 0) exit(2);
    snprintf(out, sizeof out, "%s/made/here/panel.sqlite", run_dir);
    FAULTED(st = omx_panel_store__build(out, commit, contract, entries, &err));
    if (st) {
        verdict = refused(st, err.message);
        MUST(!*left_behind(""), "refused, and %s is left behind", left);
        st = omx_panel_store__build(out, commit, contract, entries, &err);
        MUST(st == 0, "the base is not built after that: %d (%s)", st, err.message);
    } else verdict = whole();
    free(entries);
    MUST(!*left_behind(out), "built, and %s is left behind", left);
    omx_panel_store *s;
    MUST(!omx_panel_store_open_at(out, NULL, NULL, contract, &s, &err), "the base built does not open: %s", err.message);
    answers(s, entry_answer, "the base built");
    omx_panel_store_close(s);
    return verdict;
}

static const struct { const char *name; int (*run)(void); } OPERATIONS[] = {
    { "places", places }, { "open", reader_open }, { "get", get }, { "source-lv2", source_lv2 }, { "source-clap", source_clap },
    { "writer", writer_open }, { "put", put }, { "remove", remove_entry }, { "keys", keys }, { "carry", carry }, { "build", build },
};

/* ---------------------------------------------------------------------------------------------------------- the runs */

/* one run in a process of its own: REFUSED, WHOLE, UNTOUCHED when the operation has fewer places, else WRONG */
static int one_run(size_t op, enum kind kind, long nth, int on) {
    fresh_run_dir();
    fflush(NULL);
    pid_t pid = fork();
    if (pid < 0) { perror("fork"); exit(2); }
    if (pid == 0) {
        alarm(30);          /* a call that never ends is a run that does not hold */
        running = OPERATIONS[op].name;
        fault.kind = kind; fault.nth = nth; fault.on = on;
        int verdict = OPERATIONS[op].run();
        exit(fault.seen >= nth ? verdict : UNTOUCHED);
    }
    int st;
    if (waitpid(pid, &st, 0) != pid) { perror("waitpid"); exit(2); }
    if (WIFEXITED(st) && WEXITSTATUS(st) >= REFUSED && WEXITSTATUS(st) <= WRONG) return WEXITSTATUS(st);
    if (WIFSIGNALED(st)) fprintf(stderr, "%s: %s %ld%s: killed by signal %d (%s)\n", OPERATIONS[op].name, KIND[kind], nth, on ? " and all after it" : "", WTERMSIG(st), strsignal(WTERMSIG(st)));
    else fprintf(stderr, "%s: %s %ld%s: exit %d\n", OPERATIONS[op].name, KIND[kind], nth, on ? " and all after it" : "", WEXITSTATUS(st));
    return WRONG;
}

static void ask_reference(const char *json, char *out, size_t cap) {
    omx_panel_store *w;
    omx_panel_store_error err = { 0 };
    omx_panel_store_entry e;
    fresh_run_dir();
    snprintf(layer, sizeof layer, "%s/panel.sqlite", run_dir);
    if (omx_panel_store_writer_open_at(layer, 2, contract, &w, &err) || omx_panel_store_put(w, &KEY, json, &err)) { fprintf(stderr, "the entry cannot be put: %s\n", err.message); exit(2); }
    omx_panel_store_close(w);
    if (omx_panel_store_open_at(base, NULL, layer, contract, &w, &err) || omx_panel_store_get(w, &KEY, SOURCE, &e)) { fprintf(stderr, "the entry put is not read\n"); exit(2); }
    /* every list and every text the reader copies is there to be lost */
    if (json == entry && !(e.body && e.repeated_groups && e.group_outcome && e.ngroups > 1 && e.groups[0].nports > 1 && e.ncontrols > 1 && e.controls[0].group_key)) { fprintf(stderr, "the entry is too small a fixture\n"); exit(2); }
    as_text(&e, out, cap);
    omx_panel_store_close(w);
}

/* what a store that lacks nothing answers KEY with, once `json` is put into a layer of its own: asked in another process, so
 * that a run is its process's first opening and reads all of it */
static void reference(const char *json, char *out, size_t cap) {
    int p[2], st;
    if (pipe(p)) exit(2);
    pid_t pid = fork();
    if (pid == 0) {
        ask_reference(json, out, cap);
        exit(write(p[1], out, cap) == (ssize_t)cap ? 0 : 2);
    }
    close(p[1]);
    size_t n = 0;
    for (ssize_t got; n < cap && (got = read(p[0], out + n, cap - n)) > 0; ) n += (size_t)got;
    close(p[0]);
    if (pid < 0 || waitpid(pid, &st, 0) != pid || st || n != cap) { fprintf(stderr, "no answer to compare the runs with\n"); exit(2); }
}

int main(int argc, char **argv) {
    if (argc != 9) { fputs("usage: alloc-failure <dir> <base> <user> <contract dir> <LV2 bundle> <CLAP descriptor> <the entry> <another entry>\n", stderr); return 2; }
    dir = argv[1]; base = argv[2]; user = argv[3]; contract = argv[4]; bundle = argv[5]; descriptor = argv[6];
    snprintf(run_dir, sizeof run_dir, "%s/run", dir);
    hook_libraries();
    entry = slurp(argv[7]);
    other = slurp(argv[8]);
    reference(entry, entry_answer, sizeof entry_answer);
    reference(other, other_answer, sizeof other_answer);
    if (!strcmp(entry_answer, other_answer)) { fputs("the two entries are the same, so a put that did nothing would pass\n", stderr); return 2; }
    int bad = 0;
    for (size_t op = 0; op < sizeof OPERATIONS / sizeof OPERATIONS[0]; op++) {
        if (one_run(op, OWN, 0, 0) != WHOLE) { fprintf(stderr, "%s: does not answer with memory to spare\n", OPERATIONS[op].name); return 2; }
        for (int kind = 0; kind < NKINDS; kind++) {
            long runs[WRONG + 1] = { 0 };
            for (int on = 0; on < 2; on++) {
                int verdict = REFUSED;
                /* a kind that does not hold is given up after three, so that a broken store says so in a few lines */
                for (long nth = 1; verdict != UNTOUCHED && runs[WRONG] < 3; nth++) runs[verdict = one_run(op, (enum kind)kind, nth, on)]++;
            }
            if (runs[REFUSED] + runs[WHOLE] + runs[WRONG]) printf("%s %s: %ld refused, %ld whole, %ld wrong\n", OPERATIONS[op].name, KIND[kind], runs[REFUSED], runs[WHOLE], runs[WRONG]);
            bad |= runs[WRONG] != 0;
        }
    }
    free(entry); free(other);
    return bad;
}

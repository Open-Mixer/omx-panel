/* SPDX-License-Identifier: GPL-3.0-or-later */
/* Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com> */
/* The descriptions store's reader and writer (docs/descriptions-store.md, section 5). One file, no environment. */
#define _GNU_SOURCE
#include "internal.h"
#include "schema_gen.h"

#include <cjson/cJSON.h>
#include <omx-contract/check.h>
#include <omx-contract/domain.h>
#include <sqlite3.h>

#include <dirent.h>
#include <errno.h>
#include <pthread.h>
#include <pwd.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

#define READER_BUSY_MS 250
#define WRITER_BUSY_MS 5000

enum { LAYER_BASE = 0, LAYER_SYSTEM = 1, LAYER_USER = 2 };
static const char *const LAYER_NAME[3] = { "base", "system", "user" };

typedef struct { char *path; sqlite3 *db; int layer; int version; } file_t;

typedef struct domain domain_t;

/** A handle: the layers it reads, the writer's own file, and what its last answer holds.
 *  @invariant `answer-in-room`: `nkeep` never passes `capkeep`, the room `keep` has. */
struct omx_panel_store {
    file_t f[3];             /* in order of precedence: those opened, user first */
    int nf;
    int rules;
    char msg[256];
    const char *contract_dir;
    char *contract_dir_own;
    /* the writer */
    sqlite3 *w; int wlayer; char *wpath;
    sqlite3_stmt *rollback;  /* made while there is memory: a put that ran out of it must still end its transaction */
    domain_t *dom_panel, *dom_plugindb;
    /* what the last get returned */
    void **keep; size_t nkeep, capkeep;
    int no_memory;           /* a text or a list of the answer being made is lost: there was no memory for it */
};

/* the words a column is checked against: the one table the layers' word_check rows and a put's checks are made from */
static const struct { const char *tbl, *col, *domain, *item; } WORD_CHECKS[] = {
    { "plugin", "format", "plugin-db", "PLUGIN_DB_ADDRESS_FORMATS" },
    { "description", "family", "panel", "PANEL_FAMILIES" },
    { "description", "refused", "panel", "PANEL_DESCRIBE_CODES" },
    { "port_group_verdict", "outcome", "panel", "PANEL_GROUP_OUTCOMES" },
    { "port_group_verdict", "reason", "panel", "PANEL_GROUP_REASONS" },
    { "port_group", "rule", "panel", "PANEL_GROUP_RULES" },
};
#define NWORD_CHECKS (sizeof WORD_CHECKS / sizeof WORD_CHECKS[0])

/* ------------------------------------------------------------------------------------------------ status and errors */

static const char *const CODES[] = {
    [OMX_PANEL_STORE_ABSENT] = "panel-store.absent", [OMX_PANEL_STORE_UNREADABLE] = "panel-store.unreadable",
    [OMX_PANEL_STORE_NOT_A_STORE] = "panel-store.not-a-store", [OMX_PANEL_STORE_SCHEMA_MISMATCH] = "panel-store.schema-mismatch",
    [OMX_PANEL_STORE_SCHEMA_OTHER] = "panel-store.schema-other",
    [OMX_PANEL_STORE_WORD_UNKNOWN] = "panel-store.word-unknown", [OMX_PANEL_STORE_HOT_JOURNAL] = "panel-store.hot-journal",
    [OMX_PANEL_STORE_BUSY] = "panel-store.busy", [OMX_PANEL_STORE_ENTRY_INVALID] = "panel-store.entry-invalid",
};

const char *omx_panel_store_code(int status) {
    if (status >= OMX_PANEL_STORE_LOADER_BASE) return omx_domain_code(status - OMX_PANEL_STORE_LOADER_BASE);
    if (status >= OMX_PANEL_STORE_ABSENT && status <= OMX_PANEL_STORE_ENTRY_INVALID) return CODES[status];
    return NULL;
}

int omx_panel_store_schema_version(void) { return OMX_PANEL_STORE_SCHEMA_VERSION; }

static int refuse(omx_panel_store *s, omx_panel_store_error *err, int status, const char *fmt, ...) {
    char msg[256];
    va_list ap;
    va_start(ap, fmt);
    vsnprintf(msg, sizeof msg, fmt, ap);
    va_end(ap);
    if (s) snprintf(s->msg, sizeof s->msg, "%s", msg);
    if (err) { err->code = omx_panel_store_code(status); snprintf(err->message, sizeof err->message, "%s", msg); }
    return status;
}

/* a failed allocation, in any call: a refusal like any other, and the process that called lives on */
#define NO_MEMORY(s, err) refuse((s), (err), OMX_PANEL_STORE_UNREADABLE, "out of memory")

static int from_sqlite(int rc) {
    switch (rc & 0xff) {
    case SQLITE_BUSY: case SQLITE_LOCKED: return OMX_PANEL_STORE_BUSY;
    case SQLITE_READONLY: return OMX_PANEL_STORE_HOT_JOURNAL;
    default: return OMX_PANEL_STORE_UNREADABLE;
    }
}

static int from_loader(int rc) {
    return OMX_PANEL_STORE_LOADER_BASE + rc;
}

const char *omx_panel_store_message(const omx_panel_store *s) { return s ? s->msg : ""; }
void omx_panel_store_set_rules(omx_panel_store *s, int rules) { if (s) s->rules = rules; }

/* ------------------------------------------------------------------------------------------------------- places */

int omx_panel_store__places(omx_panel_store_scope scope, char **base, char **system, char **user, omx_panel_store_error *err) {
    OMXC_PRE(base && system && user);
    int st = 0;
    *base = strdup(OMX_PANEL_STORE_BASE_PATH);
    *system = strdup(OMX_PANEL_STORE_SYSTEM_PATH);
    *user = NULL;
    if (scope == OMX_PANEL_STORE_SCOPE_USER) {
        struct passwd pw, *res = NULL;
        char buf[4096];
        if (getpwuid_r(geteuid(), &pw, buf, sizeof buf, &res) != 0 || !res || !res->pw_dir || !*res->pw_dir)
            st = refuse(NULL, err, OMX_PANEL_STORE_UNREADABLE, "no home directory in the password database for uid %u", (unsigned)geteuid());
        else if (asprintf(user, "%s%s", res->pw_dir, OMX_PANEL_STORE_USER_SUFFIX) < 0) *user = NULL;
    }
    if (!st && !(*base && *system && (*user || scope != OMX_PANEL_STORE_SCOPE_USER))) st = NO_MEMORY(NULL, err);
    if (st) { free(*base); free(*system); free(*user); *base = *system = *user = NULL; }
    OMXC_POST(!*base == (st != 0));
    return st;
}

int omx_panel_store__writer_place(char **path, int *layer, omx_panel_store_error *err) {
    char *b, *s, *u;
    int root = geteuid() == 0;
    int rc = omx_panel_store__places(root ? OMX_PANEL_STORE_SCOPE_SYSTEM : OMX_PANEL_STORE_SCOPE_USER, &b, &s, &u, err);
    if (rc) return rc;
    *path = root ? s : u;
    *layer = root ? LAYER_SYSTEM : LAYER_USER;
    free(b); free(root ? u : s);
    return 0;
}

/* ------------------------------------------------------------------------------------------------------ sqlite */

/** The `file:` URI of a path, with SQLite's open mode as its query.
 *  PRE: a path and a query.
 *  POST: the URI, which the caller frees; or NULL when there is no memory for it. */
static char *uri_of(const char *path, const char *query) {
    OMXC_PRE(path && query);
    size_t n = strlen(path) * 3 + strlen(query) + 16;
    char *u = malloc(n), *o = u;
    if (!u) return NULL;
    o += sprintf(o, "file:");
    for (const unsigned char *p = (const unsigned char *)path; *p; p++) {
        if (*p == '%' || *p == '?' || *p == '#') o += sprintf(o, "%%%02X", *p);
        else *o++ = (char)*p;
    }
    sprintf(o, "?%s", query);
    OMXC_POST(strlen(u) < n);
    return u;
}

/** The database at `path`, opened in the mode `query` says, waiting up to busy_ms for a lock.
 *  PRE: a path, a query and a place for the connection.
 *  POST: SQLITE_OK and *db open; or SQLite's code and *db NULL. */
static int open_db(const char *path, int flags, const char *query, int busy_ms, sqlite3 **db) {
    OMXC_PRE(path && query && db);
    char *uri = uri_of(path, query);
    *db = NULL;
    /* never without a name: SQLite then opens an empty database of its own and says OK */
    int rc = uri ? sqlite3_open_v2(uri, db, flags | SQLITE_OPEN_URI, NULL) : SQLITE_NOMEM;
    free(uri);
    if (rc != SQLITE_OK) { sqlite3_close(*db); *db = NULL; }
    else sqlite3_busy_timeout(*db, busy_ms);
    OMXC_POST((rc == SQLITE_OK) == (*db != NULL));
    return rc;
}

/* one integer or text column of the first row of sql: 0, or a sqlite code; *have is 0 when no row */
static int query_int(sqlite3 *db, const char *sql, long *out, int *have) {
    sqlite3_stmt *st;
    int rc = sqlite3_prepare_v2(db, sql, -1, &st, NULL);
    if (rc != SQLITE_OK) return rc;
    rc = sqlite3_step(st);
    *have = rc == SQLITE_ROW;
    if (*have) *out = sqlite3_column_int64(st, 0);
    sqlite3_finalize(st);
    return rc == SQLITE_ROW || rc == SQLITE_DONE ? SQLITE_OK : rc;
}

/* a safe identifier of a word_check row: the names the file holds are used in SQL, so they are lower-case words */
static int identifier(const char *s) {
    if (!s || !*s) return 0;
    for (; *s; s++) if (!((*s >= 'a' && *s <= 'z') || (*s >= '0' && *s <= '9') || *s == '_')) return 0;
    return 1;
}

/* ----------------------------------------------------------------------------------------------- domains and words */

#define MAXDOM 8

/* A process opens the store again and again (plugin-hostd at every add), over files that seldom change. So it keeps, until
 * it ends, each contract file as the loader read it, and of each store file whose words were found good, how that file
 * stood. Every opening looks at the files again, and reads and compares only what changed. A refusal is not kept. */

/** How a file stands: it was neither written nor replaced while this stays the same. */
typedef struct { dev_t dev; ino_t ino; off_t size; struct timespec changed; uint32_t writes; } stamp_t;

/** A contract file as the loader read it. The words never change after that, so every thread may look one up.
 *  @invariant `users-counted`: `users` counts the list the domain is in and each of its holders, one at least until it is freed. */
struct domain { domain_t *next; int users; stamp_t stamp; omx_domain *d; char path[]; };

/** A store file each of whose words is one of its domains': how the file stood, and the domains, held. */
typedef struct words { struct words *next; stamp_t stamp; int nd; domain_t *doms[MAXDOM]; const char *dir; char path[]; } words_t;

typedef struct { char name[64]; domain_t *held; } dom_t;

static pthread_mutex_t kept = PTHREAD_MUTEX_INITIALIZER;    /* the two lists, and the users of every domain */
static domain_t *domains;                                   /* one for a path: the last reading of it */
static words_t *words;                                      /* one for a path and a contract directory */

/** How the file at `path` stands.
 *  PRE: a path and a place for the answer.
 *  POST: 1 and *out says it; or 0: there is none to look at. */
static int stamp_file(const char *path, stamp_t *out) {
    OMXC_PRE(path && out);
    struct stat st;
    if (stat(path, &st) != 0) return 0;
    *out = (stamp_t){ .dev = st.st_dev, .ino = st.st_ino, .size = st.st_size, .changed = st.st_ctim };
    OMXC_POST(out->ino == st.st_ino);
    return 1;
}

/** How an open store file stands. A layer is written in place, and two writes can fall within one tick of the clock: SQLite's
 *  own count of the writes, in the file's header, tells them apart.
 *  PRE: the file is open, and a place for the answer.
 *  POST: 1 and *out says it; or 0, and nothing is to be kept of the file: the one at the path is another by now, or its
 *  header cannot be read, or it has a write-ahead log, whose writes are not counted there. */
static int stamp_store(const file_t *f, stamp_t *out) {
    OMXC_PRE(f->db && out);
    enum { WRITE_VERSION = 18, READ_VERSION = 19, CHANGES = 24, LEGACY = 1 };      /* the header, sqlite.org/fileformat2.html */
    unsigned char h[CHANGES + 4];
    sqlite3_file *file = NULL;
    int moved = 1;
    if (!stamp_file(f->path, out)) return 0;
    if (sqlite3_file_control(f->db, "main", SQLITE_FCNTL_HAS_MOVED, &moved) != SQLITE_OK || moved) return 0;
    /* through SQLite's own descriptor: to close another one of the file would drop the locks the process has on it */
    if (sqlite3_file_control(f->db, "main", SQLITE_FCNTL_FILE_POINTER, &file) != SQLITE_OK || !file || !file->pMethods) return 0;
    if (file->pMethods->xRead(file, h, sizeof h, 0) != SQLITE_OK || h[WRITE_VERSION] != LEGACY || h[READ_VERSION] != LEGACY) return 0;
    out->writes = (uint32_t)h[CHANGES] << 24 | (uint32_t)h[CHANGES + 1] << 16 | (uint32_t)h[CHANGES + 2] << 8 | h[CHANGES + 3];
    OMXC_POST(!moved);
    return 1;
}

/** Whether two stamps are of one file, as it stood both times.
 *  PRE: two stamps.
 *  POST: none, the answer is 1 or 0. */
static int same(const stamp_t *a, const stamp_t *b) {
    OMXC_PRE(a && b);
    return a->dev == b->dev && a->ino == b->ino && a->size == b->size && a->writes == b->writes
        && a->changed.tv_sec == b->changed.tv_sec && a->changed.tv_nsec == b->changed.tv_nsec;
}

/** One user of a domain less. The lock is held.
 *  PRE: a domain somebody uses, or NULL.
 *  POST: none, the domain is closed and freed when that was the last user. */
static void drop_domain(domain_t *k) {
    if (!k) return;
    OMXC_INVARIANT(k->users > 0);
    if (--k->users) return;
    omx_domain_close(k->d);
    free(k);
}

/** A store file's domains dropped, and what was kept of it. The lock is held.
 *  PRE: none, NULL is nothing kept.
 *  POST: none, the domains have one user less each, and w is freed. */
static void drop_words(words_t *w) {
    for (int i = 0; w && i < w->nd; i++) drop_domain(w->doms[i]);
    free(w);
}

/** A holder's domain given back.
 *  PRE: none, NULL is a domain never taken.
 *  POST: none, the domain has one user less. */
static void release_domain(domain_t *k) {
    pthread_mutex_lock(&kept);
    drop_domain(k);
    pthread_mutex_unlock(&kept);
}

/** The domain `name` of the directory `dir` (NULL: the installed one) as the loader reads it.
 *  PRE: a name and a place for the domain.
 *  POST: 0 and *d is open; or the refusal, its reason in err. */
static int open_domain(const char *dir, const char *name, omx_domain **d, omx_panel_store_error *err) {
    OMXC_PRE(name && d);
    omx_domain_error de;
    int rc = dir ? omx_domain_open_at(dir, name, NULL, d, &de) : omx_domain_open(name, NULL, d, &de);
    if (rc) {
        int st = from_loader(rc);
        refuse(NULL, err, st, "domain %s: %s", name, de.message);
        if (err && st >= OMX_PANEL_STORE_LOADER_BASE) err->code = de.code;
        return st;
    }
    OMXC_POST(*d);
    return 0;
}

/** The domain `name` of `dir` (NULL: the installed one), held for the caller: the kept one while its file stands as it stood
 *  when it was read, else read now and kept in its place.
 *  PRE: a name and a place for the domain.
 *  POST: 0 and *out is the domain, which the caller releases; or the refusal, its reason in err, and *out is NULL. */
static int take_domain(const char *dir, const char *name, domain_t **out, omx_panel_store_error *err) {
    OMXC_PRE(name && out);
    const char *slash = strrchr(name, '/'), *at = dir ? dir : OMX_PANEL_STORE_CONTRACTDIR;
    size_t n = strlen(at) + 2 * strlen(name) + sizeof "//.json";
    int st = 0;
    *out = NULL;
    domain_t *k = calloc(1, sizeof *k + n);
    if (!k) return NO_MEMORY(NULL, err);
    snprintf(k->path, n, "%s/%s/%s.json", at, name, slash ? slash + 1 : name);
    /* looked at before it is read: a file replaced in between is read once more by the next opening, never kept as the new one */
    int there = stamp_file(k->path, &k->stamp);
    pthread_mutex_lock(&kept);
    domain_t **last = &domains;
    while (*last && strcmp((*last)->path, k->path)) last = &(*last)->next;
    if (*last && there && same(&(*last)->stamp, &k->stamp)) { free(k); k = *last; }
    else if ((st = open_domain(dir, name, &k->d, err)) != 0) { free(k); k = NULL; }
    else if (there) {
        domain_t *old = *last;
        if (old) *last = old->next;
        drop_domain(old);
        k->users = 1;
        k->next = domains;
        domains = k;
    }
    if (k) k->users++;
    pthread_mutex_unlock(&kept);
    *out = k;
    OMXC_POST(!st == !!*out);
    return st;
}

/** Whether the words of the store file at `path` were found good against `dir` and neither it nor a contract file changed.
 *  PRE: a path, and how the file stands now.
 *  POST: none, the answer is 1 or 0. */
static int words_known(const char *path, const char *dir, const stamp_t *now) {
    OMXC_PRE(path && now);
    pthread_mutex_lock(&kept);
    const words_t *w = words;
    while (w && (strcmp(w->path, path) || strcmp(w->dir, dir ? dir : ""))) w = w->next;
    int known = w && same(&w->stamp, now);
    for (int i = 0; known && i < w->nd; i++) {
        stamp_t d;
        known = stamp_file(w->doms[i]->path, &d) && same(&w->doms[i]->stamp, &d);
    }
    pthread_mutex_unlock(&kept);
    return known;
}

/** The words of the store file at `path`, which stood as `now`, found good against the domains of `dir`: kept, in place of
 *  what was kept of it before.
 *  PRE: a path, how the file stood before its words were read, and at most MAXDOM domains, held.
 *  POST: 0 and the holds are the list's; or -1 when there is no memory for it, and the holds stay the caller's. */
static int keep_words(const char *path, const char *dir, const stamp_t *now, const dom_t *doms, int nd) {
    OMXC_PRE(path && now && nd <= MAXDOM);
    size_t n = strlen(path) + 1, m = dir ? strlen(dir) : 0;
    words_t *w = calloc(1, sizeof *w + n + m + 1);
    if (!w) return -1;
    memcpy(w->path, path, n);
    w->dir = dir ? memcpy(w->path + n, dir, m) : w->path + n;
    w->stamp = *now;
    for (int i = 0; i < nd; i++) w->doms[w->nd++] = doms[i].held;
    pthread_mutex_lock(&kept);
    words_t **last = &words;
    while (*last && (strcmp((*last)->path, path) || strcmp((*last)->dir, w->dir))) last = &(*last)->next;
    words_t *old = *last;
    if (old) *last = old->next;
    drop_words(old);
    w->next = words;
    words = w;
    OMXC_POST(w->nd == nd);
    pthread_mutex_unlock(&kept);
    return 0;
}

/** A file's domains given back, all of them.
 *  PRE: none.
 *  POST: none, each has one user less. */
static void close_domains(dom_t *doms, int n) { for (int i = 0; i < n; i++) release_domain(doms[i].held); }

static dom_t *find_domain(dom_t *doms, int n, const char *name) {
    for (int i = 0; i < n; i++) if (!strcmp(doms[i].name, name)) return &doms[i];
    return NULL;
}

/** The domains a file was checked against, each opened as installed (the version recorded is what wrote the file, never a
 *  floor); then, with check_words, every word of the checked columns. Words this process found good are not compared again
 *  while neither the file nor a contract file changed.
 *  PRE: an open file, and the handle a refusal is told to.
 *  POST: 0 and each domain opens and each word is one of its column's items; or the refusal, its reason in s and err. */
static int check_file_words(const file_t *f, const char *dir, int check_words, omx_panel_store *s, omx_panel_store_error *err) {
    OMXC_PRE(f->db && s);
    dom_t doms[MAXDOM];
    int nd = 0, st = 0, rc;
    sqlite3_stmt *q = NULL;
    stamp_t now;                                            /* taken before a word is read, as a contract file's is */
    int told = check_words && stamp_store(f, &now);
    if (told && words_known(f->path, dir, &now)) return 0;
    rc = sqlite3_prepare_v2(f->db, "SELECT domain FROM store_domain ORDER BY domain", -1, &q, NULL);
    if (rc != SQLITE_OK) return refuse(s, err, from_sqlite(rc), "%s: store_domain: %s", f->path, sqlite3_errmsg(f->db));
    while ((rc = sqlite3_step(q)) == SQLITE_ROW && nd < MAXDOM) {
        const char *name = (const char *)sqlite3_column_text(q, 0);
        if (!name) { st = NO_MEMORY(s, err); break; }           /* a text of a NOT NULL column, here and below */
        omx_panel_store_error e2;
        st = take_domain(dir, name, &doms[nd].held, &e2);
        if (st) { refuse(s, err, st, "%s: %s", f->path, e2.message); if (err) err->code = e2.code; break; }
        snprintf(doms[nd].name, sizeof doms[nd].name, "%s", name);
        nd++;
    }
    if (!st && rc != SQLITE_DONE && rc != SQLITE_ROW) st = refuse(s, err, from_sqlite(rc), "%s: store_domain: %s", f->path, sqlite3_errmsg(f->db));
    sqlite3_finalize(q);
    if (st || !check_words) { close_domains(doms, nd); return st; }

    /* every word of a column is in one of the column's items */
    rc = sqlite3_prepare_v2(f->db, "SELECT tbl, col, domain, item FROM word_check ORDER BY tbl, col, domain, item", -1, &q, NULL);
    if (rc != SQLITE_OK) { close_domains(doms, nd); return refuse(s, err, from_sqlite(rc), "%s: word_check: %s", f->path, sqlite3_errmsg(f->db)); }
    char (*rows)[4][96] = NULL;
    size_t nr = 0, cap = 0;
    while (!st && (rc = sqlite3_step(q)) == SQLITE_ROW) {
        if (nr == cap) {
            char (*more)[4][96] = realloc(rows, (cap ? cap * 2 : 16) * sizeof *more);
            if (!more) { st = NO_MEMORY(s, err); break; }
            rows = more;
            cap = cap ? cap * 2 : 16;
        }
        for (int i = 0; i < 4 && !st; i++) {
            const char *t = (const char *)sqlite3_column_text(q, i);
            if (t) snprintf(rows[nr][i], sizeof rows[nr][i], "%s", t);
            else st = NO_MEMORY(s, err);
        }
        nr++;
    }
    if (!st && rc != SQLITE_DONE) st = refuse(s, err, from_sqlite(rc), "%s: word_check: %s", f->path, sqlite3_errmsg(f->db));
    sqlite3_finalize(q);
    for (size_t i = 0; i < nr && !st; i++) {
        if (i > 0 && !strcmp(rows[i][0], rows[i - 1][0]) && !strcmp(rows[i][1], rows[i - 1][1])) continue;   /* a column once */
        char sql[256];
        snprintf(sql, sizeof sql, "SELECT DISTINCT \"%s\" FROM \"%s\" WHERE \"%s\" IS NOT NULL", rows[i][1], rows[i][0], rows[i][1]);
        rc = identifier(rows[i][0]) && identifier(rows[i][1]) ? sqlite3_prepare_v2(f->db, sql, -1, &q, NULL) : SQLITE_ERROR;
        if ((rc & 0xff) == SQLITE_ERROR) { st = refuse(s, err, OMX_PANEL_STORE_NOT_A_STORE, "%s: word_check names %s.%s, which is no column", f->path, rows[i][0], rows[i][1]); break; }
        if (rc != SQLITE_OK) { st = refuse(s, err, from_sqlite(rc), "%s: %s", f->path, sqlite3_errmsg(f->db)); break; }
        while ((rc = sqlite3_step(q)) == SQLITE_ROW && !st) {
            const char *w = (const char *)sqlite3_column_text(q, 0);
            if (!w) { st = NO_MEMORY(s, err); break; }
            int found = 0;
            for (size_t j = i; j < nr && !strcmp(rows[j][0], rows[i][0]) && !strcmp(rows[j][1], rows[i][1]); j++) {
                dom_t *dm = find_domain(doms, nd, rows[j][2]);
                omx_domain_word_info wi;
                if (dm && omx_domain_word(dm->held->d, rows[j][3], w, &wi) == 0) { found = 1; break; }
            }
            if (!found) st = refuse(s, err, OMX_PANEL_STORE_WORD_UNKNOWN, "%s: %s.%s holds \"%s\", a word of none of its items", f->path, rows[i][0], rows[i][1], w);
        }
        sqlite3_finalize(q);
        if (!st && rc != SQLITE_DONE && rc != SQLITE_ROW) st = refuse(s, err, from_sqlite(rc), "%s: %s", f->path, sqlite3_errmsg(f->db));
    }
    free(rows);
    if (!st && told && keep_words(f->path, dir, &now, doms, nd) != 0) st = NO_MEMORY(s, err);
    else if (!st && told) nd = 0;                           /* the list holds them now */
    close_domains(doms, nd);
    OMXC_POST(!st || s->msg[0]);
    return st;
}

/* ---------------------------------------------------------------------------------------------------------- open */

static void free_files(omx_panel_store *s) {
    for (int i = 0; i < s->nf; i++) { sqlite3_close(s->f[i].db); free(s->f[i].path); }
    s->nf = 0;
}

/** The file at `path` opened as the handle's next layer. An absent system or user layer is an empty layer.
 *  PRE: a path, and room among the handle's three files.
 *  POST: 0, and the file is open or there is none; or the refusal, its reason in s and err, and no file is added. */
static int open_file(omx_panel_store *s, const char *path, int layer, omx_panel_store_error *err) {
    OMXC_PRE(path && s->nf < 3);
    struct stat st;
    if (stat(path, &st) != 0) {
        if (errno == ENOENT || errno == ENOTDIR) return layer == LAYER_BASE ? refuse(s, err, OMX_PANEL_STORE_ABSENT, "%s: the base store does not exist", path) : 0;
        return refuse(s, err, OMX_PANEL_STORE_UNREADABLE, "%s: %s", path, strerror(errno));
    }
    if (!S_ISREG(st.st_mode)) return refuse(s, err, OMX_PANEL_STORE_UNREADABLE, "%s: not a regular file", path);
    file_t *f = &s->f[s->nf];
    f->path = strdup(path);
    if (!f->path) return NO_MEMORY(s, err);
    f->layer = layer;
    int rc = open_db(path, SQLITE_OPEN_READONLY, layer == LAYER_BASE ? "mode=ro&immutable=1" : "mode=ro", READER_BUSY_MS, &f->db);
    if (rc != SQLITE_OK) { free(f->path); return refuse(s, err, OMX_PANEL_STORE_UNREADABLE, "%s: cannot open: %s", path, sqlite3_errstr(rc)); }
    long v = 0; int have = 0;
    rc = query_int(f->db, "PRAGMA user_version", &v, &have);
    if (rc != SQLITE_OK) {
        int stc = from_sqlite(rc);
        refuse(s, err, stc, "%s: %s", path, sqlite3_errmsg(f->db));
        sqlite3_close(f->db); free(f->path);
        return stc;
    }
    f->version = (int)v;
    s->nf++;
    OMXC_POST(f->db);
    return 0;
}

static int check_files(omx_panel_store *s, omx_panel_store_error *err) {
    /* one version across the files, checked first */
    int differ = 0;
    for (int i = 1; i < s->nf; i++) if (s->f[i].version != s->f[0].version) differ = 1;
    if (differ) {
        char msg[256] = "the store files are at different versions:";
        for (int i = 0; i < s->nf; i++) {
            size_t n = strlen(msg);
            snprintf(msg + n, sizeof msg - n, " %s is at %d,", s->f[i].path, s->f[i].version);
        }
        msg[strlen(msg) - 1] = '.';
        return refuse(s, err, OMX_PANEL_STORE_SCHEMA_MISMATCH, "%s", msg);
    }
    for (int i = 0; i < s->nf; i++) {
        file_t *f = &s->f[i];
        if (f->version == 0) return refuse(s, err, OMX_PANEL_STORE_NOT_A_STORE, "%s: user_version 0, no store", f->path);
        if (f->version != OMX_PANEL_STORE_SCHEMA_VERSION)
            return refuse(s, err, OMX_PANEL_STORE_SCHEMA_OTHER, "%s: schema version %d, this reader reads %d", f->path, f->version, OMX_PANEL_STORE_SCHEMA_VERSION);
        long layer = -1; int have = 0;
        int rc = query_int(f->db, "SELECT layer FROM store_info WHERE one = 1", &layer, &have);
        if (rc != SQLITE_OK) {
            if ((rc & 0xff) == SQLITE_ERROR) return refuse(s, err, OMX_PANEL_STORE_NOT_A_STORE, "%s: no store_info table", f->path);
            return refuse(s, err, from_sqlite(rc), "%s: %s", f->path, sqlite3_errmsg(f->db));
        }
        if (!have) return refuse(s, err, OMX_PANEL_STORE_NOT_A_STORE, "%s: no store_info row", f->path);
        if (layer != f->layer) return refuse(s, err, OMX_PANEL_STORE_NOT_A_STORE, "%s: a file of layer %ld opened as %s", f->path, layer, LAYER_NAME[f->layer]);
    }
    for (int i = 0; i < s->nf; i++) {
        int st = check_file_words(&s->f[i], s->contract_dir, 1, s, err);
        if (st) return st;
    }
    return 0;
}

/** A handle with nothing open, which reads its domains in contract_dir (NULL: the installed ones).
 *  PRE: none.
 *  POST: the handle, which the caller closes; or NULL when there is no memory for it, and err says so. */
static omx_panel_store *new_store(const char *contract_dir, omx_panel_store_error *err) {
    omx_panel_store *s = calloc(1, sizeof *s);
    if (s && contract_dir) s->contract_dir = s->contract_dir_own = strdup(contract_dir);
    if (!s || (contract_dir && !s->contract_dir)) { free(s); NO_MEMORY(NULL, err); return NULL; }
    s->rules = OMX_PANEL_RULES_VERSION;
    OMXC_POST(!s->contract_dir == !contract_dir);
    return s;
}

int omx_panel_store_open_at(const char *base, const char *system, const char *user, const char *contract_dir,
                            omx_panel_store **out, omx_panel_store_error *err) {
    OMXC_PRE(out);
    *out = NULL;
    omx_panel_store *s = new_store(contract_dir, err);
    if (!s) return OMX_PANEL_STORE_UNREADABLE;
    int st = 0;
    if (!base) st = refuse(s, err, OMX_PANEL_STORE_ABSENT, "no base store given");
    if (!st && user) st = open_file(s, user, LAYER_USER, err);
    if (!st && system) st = open_file(s, system, LAYER_SYSTEM, err);
    if (!st) st = open_file(s, base, LAYER_BASE, err);
    if (!st) st = check_files(s, err);
    if (st) { omx_panel_store_close(s); return st; }
    *out = s;
    OMXC_POST(s->nf > 0);
    return 0;
}

int omx_panel_store_open(omx_panel_store_scope scope, omx_panel_store **out, omx_panel_store_error *err) {
    char *b, *sy, *u;
    *out = NULL;
    int rc = omx_panel_store__places(scope, &b, &sy, &u, err);
    if (rc) return rc;
    rc = omx_panel_store_open_at(b, sy, u, NULL, out, err);
    free(b); free(sy); free(u);
    return rc;
}

static void reset_answer(omx_panel_store *s) {
    for (size_t i = 0; i < s->nkeep; i++) free(s->keep[i]);
    s->nkeep = 0;
}

/** The writer's file closed.
 *  PRE: the handle.
 *  POST: it has no file to write, and SQLite let go of it: no statement was left open. */
static void close_writer(omx_panel_store *s) {
    OMXC_PRE(s);
    sqlite3_finalize(s->rollback);
    int rc = sqlite3_close(s->w);
    s->rollback = NULL;
    s->w = NULL;
    OMXC_POST(rc == SQLITE_OK);
}

void omx_panel_store_close(omx_panel_store *s) {
    if (!s) return;
    reset_answer(s);
    free(s->keep);
    free_files(s);
    close_writer(s);
    release_domain(s->dom_panel);
    release_domain(s->dom_plugindb);
    free(s->wpath);
    free(s->contract_dir_own);
    free(s);
}

/* ----------------------------------------------------------------------------------------------------------- get */

/** p, which the answer points to, held until the next call on the handle.
 *  PRE: the handle.
 *  POST: p, held (NULL for NULL); or NULL when there is no memory to hold it in: p is freed and no_memory set. */
static void *keep(omx_panel_store *s, void *p) {
    OMXC_PRE(s);
    OMXC_INVARIANT(s->nkeep <= s->capkeep);
    if (!p) return NULL;
    if (s->nkeep == s->capkeep) {
        size_t cap = s->capkeep ? s->capkeep * 2 : 32;
        void **more = realloc(s->keep, cap * sizeof *more);
        if (!more) { free(p); s->no_memory = 1; return NULL; }
        s->keep = more;
        s->capkeep = cap;
    }
    s->keep[s->nkeep++] = p;
    OMXC_POST(s->nkeep <= s->capkeep);
    return p;
}
/** A column's text, held with the answer.
 *  PRE: the handle, and a statement at a row.
 *  POST: the text; or NULL: for a NULL column, and for a text there is no memory for, with no_memory set. */
static const char *text(omx_panel_store *s, sqlite3_stmt *st, int col) {
    OMXC_PRE(s && st);
    int null = sqlite3_column_type(st, col) == SQLITE_NULL;     /* asked first: it is undefined once the text is made */
    const char *t = (const char *)sqlite3_column_text(st, col);
    char *own = t ? strdup(t) : NULL;
    if (!own && !null) s->no_memory = 1;
    const char *held = keep(s, own);
    OMXC_POST(held || null || s->no_memory);
    return held;
}
/** A list of the answer with room for one element more.
 *  PRE: the handle, and a list (NULL: none yet) of n elements of `size` bytes.
 *  POST: the list, moved; or NULL when there is no memory for it: the list is as it was and no_memory set. */
static void *one_more(omx_panel_store *s, void *list, size_t n, size_t size) {
    OMXC_PRE(s && size);
    void *more = realloc(list, (n + 1) * size);
    if (!more) s->no_memory = 1;
    OMXC_POST(more || s->no_memory);
    return more;
}

static int bad(omx_panel_store *s, const file_t *f, int rc) {
    return refuse(s, NULL, from_sqlite(rc), "%s: %s", f->path, sqlite3_errmsg(f->db));
}

/** The groups, the verdict and the controls of one plugin_id of one layer into e.
 *  PRE: the handle, a file of it, and the entry with its own texts in it.
 *  POST: 0 and the entry is whole, every text and list of it; or the refusal, its reason in s, and e is of no use. */
static int fill_children(omx_panel_store *s, const file_t *f, sqlite3_int64 id, omx_panel_store_entry *e) {
    OMXC_PRE(s && f->db && e->layer);
    sqlite3_stmt *st;
    int rc = sqlite3_prepare_v2(f->db, "SELECT outcome, reason FROM port_group_verdict WHERE plugin_id = ?", -1, &st, NULL);
    if (rc != SQLITE_OK) return bad(s, f, rc);
    sqlite3_bind_int64(st, 1, id);
    rc = sqlite3_step(st);
    if (rc == SQLITE_ROW) { e->group_outcome = text(s, st, 0); e->group_reason = text(s, st, 1); }
    sqlite3_finalize(st);
    if (rc != SQLITE_ROW && rc != SQLITE_DONE) return bad(s, f, rc);

    rc = sqlite3_prepare_v2(f->db, "SELECT symbol, name, display_priority, rule, declared FROM port_group WHERE plugin_id = ? ORDER BY display_priority, symbol", -1, &st, NULL);
    if (rc != SQLITE_OK) return bad(s, f, rc);
    sqlite3_bind_int64(st, 1, id);
    omx_panel_store_group *gs = NULL;
    size_t ng = 0;
    while (!s->no_memory && (rc = sqlite3_step(st)) == SQLITE_ROW) {
        omx_panel_store_group *more = one_more(s, gs, ng, sizeof *gs);
        if (!more) break;
        gs = more;
        omx_panel_store_group *g = &gs[ng++];
        memset(g, 0, sizeof *g);
        g->symbol = text(s, st, 0); g->name = text(s, st, 1); g->display_priority = (long)sqlite3_column_int64(st, 2);
        g->rule = text(s, st, 3); g->declared = sqlite3_column_int(st, 4);
    }
    sqlite3_finalize(st);
    keep(s, gs);
    if (s->no_memory) return NO_MEMORY(s, NULL);
    if (rc != SQLITE_DONE) return bad(s, f, rc);
    for (size_t i = 0; i < ng; i++) {
        rc = sqlite3_prepare_v2(f->db, "SELECT port_symbol FROM port_group_member WHERE plugin_id = ? AND group_symbol = ? ORDER BY rowid", -1, &st, NULL);
        if (rc != SQLITE_OK) return bad(s, f, rc);
        sqlite3_bind_int64(st, 1, id);
        sqlite3_bind_text(st, 2, gs[i].symbol, -1, SQLITE_STATIC);
        const char **ports = NULL;
        size_t np = 0;
        while (!s->no_memory && (rc = sqlite3_step(st)) == SQLITE_ROW) {
            const char **more = one_more(s, ports, np, sizeof *ports);
            if (!more) break;
            ports = more;
            ports[np++] = text(s, st, 0);
        }
        sqlite3_finalize(st);
        keep(s, ports);
        if (s->no_memory) return NO_MEMORY(s, NULL);
        if (rc != SQLITE_DONE) return bad(s, f, rc);
        gs[i].ports = ports; gs[i].nports = np;
    }
    e->groups = gs; e->ngroups = ng;

    rc = sqlite3_prepare_v2(f->db, "SELECT symbol, key, id, group_key, governed FROM description_control WHERE plugin_id = ? ORDER BY ordinal", -1, &st, NULL);
    if (rc != SQLITE_OK) return bad(s, f, rc);
    sqlite3_bind_int64(st, 1, id);
    omx_panel_store_control *cs = NULL;
    size_t nc = 0;
    while (!s->no_memory && (rc = sqlite3_step(st)) == SQLITE_ROW) {
        omx_panel_store_control *more = one_more(s, cs, nc, sizeof *cs);
        if (!more) break;
        cs = more;
        omx_panel_store_control *c = &cs[nc++];
        c->symbol = text(s, st, 0); c->key = text(s, st, 1); c->id = text(s, st, 2); c->group_key = text(s, st, 3); c->governed = sqlite3_column_int(st, 4);
    }
    sqlite3_finalize(st);
    keep(s, cs);
    if (s->no_memory) return NO_MEMORY(s, NULL);
    if (rc != SQLITE_DONE) return bad(s, f, rc);
    e->controls = cs; e->ncontrols = nc;
    OMXC_POST(!s->no_memory);
    return 0;
}

int omx_panel_store_get(omx_panel_store *s, const omx_panel_store_key *k, const char *source, omx_panel_store_entry *e) {
    OMXC_PRE(s && e);
    reset_answer(s);
    s->no_memory = 0;
    memset(e, 0, sizeof *e);
    s->msg[0] = 0;
    if (!source || !k || !k->sha256 || !k->format || !k->uri) return refuse(s, NULL, OMX_PANEL_STORE_ENTRY_INVALID, "a get takes a key and the source of the plugin as installed");
    for (int i = 0; i < s->nf; i++) {
        const file_t *f = &s->f[i];
        sqlite3_stmt *st;
        int rc = sqlite3_prepare_v2(f->db,
            "SELECT p.plugin_id, d.edited, d.made_by, d.rules, d.source, d.family, d.fingerprint, d.body, d.groups, d.refused "
            "FROM plugin p JOIN description d ON d.plugin_id = p.plugin_id WHERE p.sha256 = ?1 AND p.format = ?2 AND p.uri = ?3", -1, &st, NULL);
        if (rc != SQLITE_OK) return bad(s, f, rc);
        sqlite3_bind_text(st, 1, k->sha256, -1, SQLITE_STATIC);
        sqlite3_bind_text(st, 2, k->format, -1, SQLITE_STATIC);
        sqlite3_bind_text(st, 3, k->uri, -1, SQLITE_STATIC);
        rc = sqlite3_step(st);
        if (rc == SQLITE_DONE) { sqlite3_finalize(st); continue; }
        if (rc != SQLITE_ROW) { int r = bad(s, f, rc); sqlite3_finalize(st); return r; }
        sqlite3_int64 id = sqlite3_column_int64(st, 0);
        int edited = sqlite3_column_int(st, 1), rules = sqlite3_column_int(st, 3);
        const char *made_from = (const char *)sqlite3_column_text(st, 4);
        if (!made_from) { sqlite3_finalize(st); return NO_MEMORY(s, NULL); }
        int stale = strcmp(made_from, source) != 0;
        if (!stale && !edited && rules < s->rules) stale = 1;
        if (stale) {
            if (edited && !e->stale_edit_layer) e->stale_edit_layer = LAYER_NAME[f->layer];
            sqlite3_finalize(st);
            continue;
        }
        e->layer = LAYER_NAME[f->layer];
        e->edited = edited;
        e->made_by = text(s, st, 2);
        e->family = text(s, st, 5);
        e->fingerprint = text(s, st, 6);
        e->body = text(s, st, 7);
        e->repeated_groups = text(s, st, 8);
        e->refused = text(s, st, 9);
        sqlite3_finalize(st);
        int r = fill_children(s, f, id, e);
        if (r) { const char *stale_layer = e->stale_edit_layer; memset(e, 0, sizeof *e); e->stale_edit_layer = stale_layer; return r; }
        OMXC_POST(e->layer && !s->no_memory);
        return 0;
    }
    return OMX_PANEL_STORE_NO_ENTRY;
}

/* -------------------------------------------------------------------------------------------------------- source */

typedef struct { uint32_t h[8]; uint64_t len; unsigned char buf[64]; size_t n; } sha_t;
static const uint32_t K256[64] = {
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2 };
#define ROR(x, n) (((x) >> (n)) | ((x) << (32 - (n))))
static void sha_block(sha_t *c, const unsigned char *p) {
    uint32_t w[64], a, b, cc, d, e, f, g, h;
    for (int i = 0; i < 16; i++) w[i] = (uint32_t)p[4 * i] << 24 | (uint32_t)p[4 * i + 1] << 16 | (uint32_t)p[4 * i + 2] << 8 | p[4 * i + 3];
    for (int i = 16; i < 64; i++) {
        uint32_t s0 = ROR(w[i - 15], 7) ^ ROR(w[i - 15], 18) ^ (w[i - 15] >> 3), s1 = ROR(w[i - 2], 17) ^ ROR(w[i - 2], 19) ^ (w[i - 2] >> 10);
        w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }
    a = c->h[0]; b = c->h[1]; cc = c->h[2]; d = c->h[3]; e = c->h[4]; f = c->h[5]; g = c->h[6]; h = c->h[7];
    for (int i = 0; i < 64; i++) {
        uint32_t t1 = h + (ROR(e, 6) ^ ROR(e, 11) ^ ROR(e, 25)) + ((e & f) ^ (~e & g)) + K256[i] + w[i];
        uint32_t t2 = (ROR(a, 2) ^ ROR(a, 13) ^ ROR(a, 22)) + ((a & b) ^ (a & cc) ^ (b & cc));
        h = g; g = f; f = e; e = d + t1; d = cc; cc = b; b = a; a = t1 + t2;
    }
    c->h[0] += a; c->h[1] += b; c->h[2] += cc; c->h[3] += d; c->h[4] += e; c->h[5] += f; c->h[6] += g; c->h[7] += h;
}
static void sha_init(sha_t *c) {
    static const uint32_t i0[8] = { 0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19 };
    memcpy(c->h, i0, sizeof i0); c->len = 0; c->n = 0;
}
static void sha_add(sha_t *c, const void *data, size_t len) {
    const unsigned char *p = data;
    c->len += len;
    while (len) {
        size_t take = 64 - c->n < len ? 64 - c->n : len;
        memcpy(c->buf + c->n, p, take);
        c->n += take; p += take; len -= take;
        if (c->n == 64) { sha_block(c, c->buf); c->n = 0; }
    }
}
static void sha_hex(sha_t *c, char out[65]) {
    uint64_t bits = c->len * 8;
    unsigned char pad = 0x80, z = 0, lenb[8];
    sha_add(c, &pad, 1);
    while (c->n != 56) sha_add(c, &z, 1);
    for (int i = 0; i < 8; i++) lenb[i] = (unsigned char)(bits >> (56 - 8 * i));
    sha_add(c, lenb, 8);
    for (int i = 0; i < 8; i++) sprintf(out + 8 * i, "%08x", c->h[i]);
}

/** A file's bytes.
 *  PRE: a path, and places for the bytes and their number.
 *  POST: 0 and the bytes, which the caller frees; or -1 when the file cannot be read or there is no memory for it. */
static int read_file(const char *path, char **buf, size_t *len) {
    OMXC_PRE(path && buf && len);
    FILE *fp = fopen(path, "rb");
    if (!fp) return -1;
    size_t cap = 1 << 16, n = 0, r;
    char *b = malloc(cap);
    while (b && (r = fread(b + n, 1, cap - n, fp)) > 0) {
        n += r;
        if (n < cap) continue;
        char *more = realloc(b, cap *= 2);
        if (!more) free(b);
        b = more;
    }
    if (ferror(fp)) { free(b); b = NULL; }
    fclose(fp);
    if (!b) return -1;
    *buf = b; *len = n;
    OMXC_POST(*buf && n < cap);
    return 0;
}

static int by_name(const void *a, const void *b) { return strcmp(*(char *const *)a, *(char *const *)b); }

/** The source of an LV2 bundle: its `.ttl` files in byte order of their names, each as its name, a NUL and its bytes.
 *  PRE: the bundle's directory, and a place for the digest.
 *  POST: 0 and the digest; or -1 when a file cannot be read or there is no memory, and no digest. */
static int source_lv2(const char *dir, char hex[65]) {
    OMXC_PRE(dir && hex);
    DIR *d = opendir(dir);
    if (!d) return -1;
    char **names = NULL;
    size_t nn = 0;
    int rc = 0;
    struct dirent *de;
    while (!rc && (de = readdir(d))) {
        size_t l = strlen(de->d_name);
        if (l <= 4 || strcmp(de->d_name + l - 4, ".ttl")) continue;
        char **more = realloc(names, (nn + 1) * sizeof *names);
        if (more) names = more;
        if (more && (names[nn] = strdup(de->d_name))) nn++;
        else rc = -1;
    }
    closedir(d);
    if (nn) qsort(names, nn, sizeof *names, by_name);
    sha_t c;
    sha_init(&c);
    for (size_t i = 0; i < nn && !rc; i++) {
        char *path = NULL, *buf = NULL;
        size_t len = 0;
        if (asprintf(&path, "%s/%s", dir, names[i]) < 0) { rc = -1; break; }
        if (read_file(path, &buf, &len)) rc = -1;
        else { sha_add(&c, names[i], strlen(names[i])); sha_add(&c, "", 1); sha_add(&c, buf, len); }
        free(path); free(buf);
    }
    for (size_t i = 0; i < nn; i++) free(names[i]);
    free(names);
    if (!rc) sha_hex(&c, hex);
    OMXC_POST(rc || strlen(hex) == 64);
    return rc;
}

static int by_key(const void *a, const void *b) { return strcmp((*(cJSON *const *)a)->string, (*(cJSON *const *)b)->string); }

/** A string or a number into the digest, as cJSON prints it.
 *  PRE: the digest.
 *  POST: 0 and the value is added; or -1 when there is no memory to print it (or it was not made), and nothing is added. */
static int add_printed(const cJSON *j, sha_t *c) {
    OMXC_PRE(c);
    char *p = cJSON_PrintUnformatted(j);
    if (!p) return -1;
    uint64_t before = c->len;
    sha_add(c, p, strlen(p));
    free(p);
    OMXC_POST(c->len > before);
    return 0;
}

/** Canonical JSON into the digest: object keys in byte order, no white space; strings and numbers as cJSON prints them.
 *  PRE: a value, and the digest.
 *  POST: 0 and the value is added; or -1 when there is no memory, and the digest is of no use. */
static int canon(const cJSON *j, sha_t *c) {
    OMXC_PRE(j && c);
    uint64_t before = c->len;
    int rc = 0;
    if (cJSON_IsObject(j)) {
        size_t n = (size_t)cJSON_GetArraySize(j), i = 0;
        const cJSON **kids = malloc((n + 1) * sizeof *kids);
        if (!kids) return -1;
        for (const cJSON *k = j->child; k; k = k->next) kids[i++] = k;
        qsort(kids, n, sizeof *kids, by_key);
        sha_add(c, "{", 1);
        for (i = 0; i < n && !rc; i++) {
            cJSON *name = cJSON_CreateString(kids[i]->string);
            if (i) sha_add(c, ",", 1);
            rc = add_printed(name, c);
            sha_add(c, ":", 1);
            cJSON_Delete(name);
            if (!rc) rc = canon(kids[i], c);
        }
        sha_add(c, "}", 1);
        free(kids);
    } else if (cJSON_IsArray(j)) {
        sha_add(c, "[", 1);
        for (const cJSON *k = j->child; k && !rc; k = k->next) { rc = canon(k, c); if (k->next) sha_add(c, ",", 1); }
        sha_add(c, "]", 1);
    } else rc = add_printed(j, c);
    OMXC_POST(rc || c->len > before);
    return rc;
}

/** The source of a CLAP plugin: its descriptor file's JSON, canonical, without its `scan` (the scanner that wrote the
 *  file): a newer scanner that reads the same plugin alike stales no entry, a person's edit least of all.
 *  PRE: the file, and a place for the digest.
 *  POST: 0 and the digest; or -1 when the file cannot be read, is no JSON or there is no memory, and no digest. */
static int source_clap(const char *file, char hex[65]) {
    OMXC_PRE(file && hex);
    char *buf = NULL;
    size_t len = 0;
    if (read_file(file, &buf, &len)) return -1;
    cJSON *j = cJSON_ParseWithLength(buf, len);
    free(buf);
    if (!j) return -1;
    cJSON_DeleteItemFromObjectCaseSensitive(j, "scan");
    sha_t c;
    sha_init(&c);
    int rc = canon(j, &c);
    cJSON_Delete(j);
    if (!rc) sha_hex(&c, hex);
    OMXC_POST(rc || strlen(hex) == 64);
    return rc;
}

int omx_panel_store_source(const char *format, const char *path, char hex_out[65]) {
    if (!format || !path || !hex_out) return -1;
    int rc = -1;
    if (!strcmp(format, "lv2")) rc = source_lv2(path, hex_out);
    else if (!strcmp(format, "clap")) rc = source_clap(path, hex_out);
    OMXC_POST(rc || strlen(hex_out) == 64);
    return rc;
}

/* ---------------------------------------------------------------------------------------------------------- writer */

static int exec(sqlite3 *db, const char *sql) { return sqlite3_exec(db, sql, NULL, NULL, NULL); }

/** The directories above `path`, made where they are missing.
 *  PRE: a path.
 *  POST: 0 and they are there; or -1, and errno says why. */
static int mkdir_p(const char *path) {
    OMXC_PRE(path);
    char *p = strdup(path);
    int rc = p ? 0 : -1;
    for (char *q = p; !rc && *q; q++) {
        if (*q != '/' || q == p) continue;
        *q = 0;
        if (mkdir(p, 0755) != 0 && errno != EEXIST) rc = -1;
        *q = '/';
    }
    free(p);
    OMXC_POST(!rc || errno);
    return rc;
}

/* the layer's file, written whole beside its place and linked into it: a reader never sees half a layer */
/* A new store's schema and its fixed rows in `db`: store_info of `layer` (`built_from` for the base, else NULL), the
 * domains, the word checks. The user_version is set after, by the caller: last, once the file is whole. */
static int init_db(sqlite3 *db, int layer, const char *built_from) {
    char sql[512];
    if (exec(db, "PRAGMA page_size = 4096") != SQLITE_OK || exec(db, "PRAGMA journal_mode = DELETE") != SQLITE_OK || exec(db, "BEGIN") != SQLITE_OK
        || exec(db, OMX_PANEL_STORE_DDL) != SQLITE_OK) return -1;
    if (built_from) snprintf(sql, sizeof sql, "INSERT INTO store_info VALUES (1, %d, 'omx-panel.panel-description/1', '%s')", layer, built_from);
    else snprintf(sql, sizeof sql, "INSERT INTO store_info VALUES (1, %d, 'omx-panel.panel-description/1', NULL)", layer);
    if (exec(db, sql) != SQLITE_OK) return -1;
    snprintf(sql, sizeof sql, "INSERT INTO store_domain VALUES ('panel', '%s'), ('plugin-db', '%s')", OMX_PANEL_STORE_PANEL_VERSION, OMX_PANEL_STORE_PLUGIN_DB_VERSION);
    if (exec(db, sql) != SQLITE_OK) return -1;
    for (size_t i = 0; i < NWORD_CHECKS; i++) {
        snprintf(sql, sizeof sql, "INSERT INTO word_check VALUES ('%s', '%s', '%s', '%s')", WORD_CHECKS[i].tbl, WORD_CHECKS[i].col, WORD_CHECKS[i].domain, WORD_CHECKS[i].item);
        if (exec(db, sql) != SQLITE_OK) return -1;
    }
    return exec(db, "COMMIT") == SQLITE_OK ? 0 : -1;
}

static int create_layer(omx_panel_store *s, const char *path, int layer, omx_panel_store_error *err) {
    char *tmp = NULL;
    if (mkdir_p(path) != 0) return refuse(s, err, OMX_PANEL_STORE_UNREADABLE, "%s: cannot create its directory: %s", path, strerror(errno));
    if (asprintf(&tmp, "%s.new.%ld", path, (long)getpid()) < 0) return refuse(s, err, OMX_PANEL_STORE_UNREADABLE, "out of memory");
    unlink(tmp);
    sqlite3 *db = NULL;
    int rc = sqlite3_open_v2(tmp, &db, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE, NULL);
    int st = 0;
    if (rc != SQLITE_OK) { st = refuse(s, err, OMX_PANEL_STORE_UNREADABLE, "%s: cannot create: %s", tmp, sqlite3_errstr(rc)); goto done; }
    char sql[64];
    if (init_db(db, layer, NULL) != 0) goto failed;
    snprintf(sql, sizeof sql, "PRAGMA user_version = %d", OMX_PANEL_STORE_SCHEMA_VERSION);
    if (exec(db, sql) != SQLITE_OK) goto failed;
    sqlite3_close(db);
    db = NULL;
    if (link(tmp, path) != 0 && errno != EEXIST) { st = refuse(s, err, OMX_PANEL_STORE_UNREADABLE, "%s: cannot put the new layer in place: %s", path, strerror(errno)); goto done; }
    goto done;
failed:
    st = refuse(s, err, OMX_PANEL_STORE_UNREADABLE, "%s: cannot create the layer: %s", path, sqlite3_errmsg(db));
done:
    if (db) sqlite3_close(db);
    unlink(tmp);
    free(tmp);
    return st;
}

/** What a put needs beside the open file: the domains its words are checked against, as installed; SQLite's foreign keys,
 *  off in every new connection, by which a replaced or removed entry takes its rows with it; and the statement that ends a
 *  put that failed.
 *  PRE: the file is open.
 *  POST: 0 and all of them are there; or the refusal, its reason in s and err. */
static int ready_to_put(omx_panel_store *s, omx_panel_store_error *err) {
    OMXC_PRE(s->w && s->wpath);
    omx_panel_store_error e2;
    int st = take_domain(s->contract_dir, "panel", &s->dom_panel, &e2);
    if (!st) st = take_domain(s->contract_dir, "plugin-db", &s->dom_plugindb, &e2);
    if (st) { refuse(s, err, st, "%s", e2.message); if (err) err->code = e2.code; }
    /* the pragma first: it expires every statement made before it */
    else if (exec(s->w, "PRAGMA foreign_keys = ON") != SQLITE_OK || sqlite3_prepare_v2(s->w, "ROLLBACK", -1, &s->rollback, NULL) != SQLITE_OK)
        st = refuse(s, err, OMX_PANEL_STORE_UNREADABLE, "%s: %s", s->wpath, sqlite3_errmsg(s->w));
    OMXC_POST(st || (s->dom_panel && s->dom_plugindb && s->rollback));
    return st;
}

int omx_panel_store_writer_open_at(const char *path, int layer, const char *contract_dir, omx_panel_store **out, omx_panel_store_error *err) {
    OMXC_PRE(path && out);
    *out = NULL;
    if (layer != LAYER_SYSTEM && layer != LAYER_USER) return refuse(NULL, err, OMX_PANEL_STORE_NOT_A_STORE, "a writer writes the system layer or a user layer, never the base");
    omx_panel_store *s = new_store(contract_dir, err);
    if (!s) return OMX_PANEL_STORE_UNREADABLE;
    s->wlayer = layer;
    s->wpath = strdup(path);
    int st = s->wpath ? 0 : NO_MEMORY(s, err);
    if (!st && access(path, F_OK) != 0 && errno == ENOENT) st = create_layer(s, path, layer, err);
    if (!st) {
        int rc = open_db(path, SQLITE_OPEN_READWRITE, "mode=rw", WRITER_BUSY_MS, &s->w);
        if (rc != SQLITE_OK) { st = refuse(s, err, from_sqlite(rc) == OMX_PANEL_STORE_BUSY ? OMX_PANEL_STORE_BUSY : OMX_PANEL_STORE_UNREADABLE, "%s: cannot open for writing: %s", path, sqlite3_errstr(rc)); }
    }
    if (!st) {
        file_t f = { .path = s->wpath, .db = s->w, .layer = layer };
        long v = 0, l = -1; int have = 0;
        int rc = query_int(s->w, "PRAGMA user_version", &v, &have);
        if (rc != SQLITE_OK) st = refuse(s, err, from_sqlite(rc), "%s: %s", path, sqlite3_errmsg(s->w));
        else if (v == 0) st = refuse(s, err, OMX_PANEL_STORE_NOT_A_STORE, "%s: user_version 0, no store", path);
        else if (v != OMX_PANEL_STORE_SCHEMA_VERSION) st = refuse(s, err, OMX_PANEL_STORE_SCHEMA_OTHER, "%s: schema version %ld, this writer writes %d", path, v, OMX_PANEL_STORE_SCHEMA_VERSION);
        else if ((rc = query_int(s->w, "SELECT layer FROM store_info WHERE one = 1", &l, &have)) != SQLITE_OK && (rc & 0xff) != SQLITE_ERROR)
            st = refuse(s, err, from_sqlite(rc), "%s: %s", path, sqlite3_errmsg(s->w));
        else if (rc != SQLITE_OK || !have || l != layer)
            st = refuse(s, err, OMX_PANEL_STORE_NOT_A_STORE, "%s: not a store of layer %d", path, layer);
        else st = check_file_words(&f, s->contract_dir, 0, s, err);
    }
    if (!st) st = ready_to_put(s, err);
    if (st) { omx_panel_store_close(s); return st; }
    *out = s;
    OMXC_POST(s->w && s->rollback);
    return 0;
}

int omx_panel_store_writer_open(omx_panel_store **out, omx_panel_store_error *err) {
    char *path;
    int layer;
    *out = NULL;
    int rc = omx_panel_store__writer_place(&path, &layer, err);
    if (rc) return rc;
    rc = omx_panel_store_writer_open_at(path, layer, NULL, out, err);
    free(path);
    return rc;
}

/* ---- a put: the entry as JSON, checked as an entry of the description schema, then written whole */

#define INVALID(...) (st = refuse(w, err, OMX_PANEL_STORE_ENTRY_INVALID, __VA_ARGS__))

static int is_hex(const char *s, size_t n) {
    if (!s || strlen(s) != n) return 0;
    for (; *s; s++) if (!((*s >= '0' && *s <= '9') || (*s >= 'a' && *s <= 'f'))) return 0;
    return 1;
}
/** Whether `word` is one of the item `domain_item`, an item of the plugin-db domain when its name says so, else of panel's.
 *  PRE: a writer that opened both domains, and an item.
 *  POST: none, the answer is 1 or 0. */
static int word_in(omx_panel_store *w, const char *domain_item, const char *word) {
    OMXC_PRE(w->dom_panel && w->dom_plugindb && domain_item);
    omx_domain_word_info wi;
    const char *item = domain_item;
    const omx_domain *d = (!strncmp(item, "PLUGIN_DB_", 10) ? w->dom_plugindb : w->dom_panel)->d;
    return word && omx_domain_word(d, item, word, &wi) == 0;
}
static const char *str_of(const cJSON *o, const char *name) { const cJSON *v = cJSON_GetObjectItemCaseSensitive(o, name); return cJSON_IsString(v) ? v->valuestring : NULL; }
static int int_of(const cJSON *o, const char *name, int dflt, int *ok) {
    const cJSON *v = cJSON_GetObjectItemCaseSensitive(o, name);
    if (!v) return dflt;
    if (!cJSON_IsNumber(v) || v->valuedouble != (double)(long long)v->valuedouble) { *ok = 0; return dflt; }
    return (int)v->valuedouble;
}
static int bit_of(const cJSON *o, const char *name, int dflt, int *ok) { int v = int_of(o, name, dflt, ok); if (v != 0 && v != 1) *ok = 0; return v; }

/** A text, or NULL, as a statement's parameter. The text is not copied, so there is no copy to run out of memory for: it
 *  lives until the statement is finalized.
 *  PRE: a statement, and the number of one of its parameters.
 *  POST: SQLITE_OK, and it is bound; or SQLite's code, for a text beyond its size limit. */
static int bind_text_or_null(sqlite3_stmt *st, int i, const char *t) {
    OMXC_PRE(st && i >= 1 && i <= sqlite3_bind_parameter_count(st));
    int rc = t ? sqlite3_bind_text(st, i, t, -1, SQLITE_STATIC) : sqlite3_bind_null(st, i);
    OMXC_POST(rc == SQLITE_OK || t);
    return rc;
}

static int step_done(sqlite3_stmt *st) { int rc = sqlite3_step(st); sqlite3_finalize(st); return rc == SQLITE_DONE ? SQLITE_OK : rc; }

/** A JSON text's value.
 *  PRE: a place for the reason there is none.
 *  POST: the value, which the caller deletes; or NULL: the text is no JSON, or, with *no_memory set, there was no memory for
 *  it. cJSON says NULL to both, and only malloc's errno tells them apart. */
static cJSON *parse(const char *json, int *no_memory) {
    OMXC_PRE(no_memory);
    errno = 0;
    cJSON *j = cJSON_Parse(json);
    *no_memory = !j && errno == ENOMEM;
    OMXC_POST(!j || !*no_memory);
    return j;
}

int omx_panel_store_put(omx_panel_store *w, const omx_panel_store_key *k, const char *entry_json, omx_panel_store_error *err) {
    OMXC_PRE(w && k);
    int st = 0, no_memory = 0;
    w->msg[0] = 0;
    if (!w->w) return refuse(w, err, OMX_PANEL_STORE_NOT_A_STORE, "not a writer");
    cJSON *j = parse(entry_json, &no_memory);
    if (no_memory) return NO_MEMORY(w, err);
    if (!k->sha256 || !is_hex(k->sha256, 64)) { cJSON_Delete(j); return INVALID("the key's sha256 is not 64 lowercase hex digits"); }
    if (!k->format || !word_in(w, "PLUGIN_DB_ADDRESS_FORMATS", k->format)) { cJSON_Delete(j); return INVALID("the key's format %s is no address format of plugin-db", k->format ? k->format : "(none)"); }
    if (!k->uri || !*k->uri) { cJSON_Delete(j); return INVALID("the key has no uri"); }
    if (!cJSON_IsObject(j)) { cJSON_Delete(j); return INVALID("the entry is not a JSON object"); }
    int ok = 1;
    int edited = bit_of(j, "edited", -1, &ok), rules = int_of(j, "rules", 0, &ok);
    if (edited < 0) ok = 0;
    const char *made_by = str_of(j, "made_by"), *source = str_of(j, "source"), *family = str_of(j, "family"), *fp = str_of(j, "fingerprint"), *refused = str_of(j, "refused");
    const cJSON *body = cJSON_GetObjectItemCaseSensitive(j, "body"), *groups = cJSON_GetObjectItemCaseSensitive(j, "groups");
    const cJSON *rf = cJSON_GetObjectItemCaseSensitive(j, "refused"), *controls = cJSON_GetObjectItemCaseSensitive(j, "controls"), *verdict = cJSON_GetObjectItemCaseSensitive(j, "verdict");
    int has_body = body && !cJSON_IsNull(body), has_groups = groups && !cJSON_IsNull(groups), has_refused = rf && !cJSON_IsNull(rf);
    if (!ok) INVALID("edited is 0 or 1 and rules an integer");
    else if (!made_by || !*made_by) INVALID("made_by is a name");
    else if (rules < 1) INVALID("rules is an integer of 1 or more");
    else if (!is_hex(source, 64)) INVALID("source is 64 lowercase hex digits");
    else if (!is_hex(fp, 64)) INVALID("fingerprint is 64 lowercase hex digits");
    else if (!family || !word_in(w, "PANEL_FAMILIES", family)) INVALID("family %s is no word of PANEL_FAMILIES", family ? family : "(none)");
    else if (has_body && !cJSON_IsObject(body)) INVALID("body is a JSON object or null");
    else if (has_body == has_refused) INVALID("exactly one of body and refused");
    else if (has_body != has_groups) INVALID("groups is null exactly when body is");
    else if (has_refused && !(refused && word_in(w, "PANEL_DESCRIBE_CODES", refused))) INVALID("refused %s is no word of PANEL_DESCRIBE_CODES", refused ? refused : "(not a string)");
    else if (controls && !cJSON_IsNull(controls) && !cJSON_IsArray(controls)) INVALID("controls is an array");
    else if (verdict && !cJSON_IsNull(verdict) && !cJSON_IsObject(verdict)) INVALID("verdict is an object or null");
    const cJSON *vgroups = NULL;
    const char *outcome = NULL, *reason = NULL;
    if (!st && verdict && cJSON_IsObject(verdict)) {
        outcome = str_of(verdict, "outcome");
        reason = str_of(verdict, "reason");
        vgroups = cJSON_GetObjectItemCaseSensitive(verdict, "groups");
        if (!outcome || !word_in(w, "PANEL_GROUP_OUTCOMES", outcome)) INVALID("verdict.outcome %s is no word of PANEL_GROUP_OUTCOMES", outcome ? outcome : "(none)");
        else if (cJSON_GetObjectItemCaseSensitive(verdict, "reason") && !cJSON_IsNull(cJSON_GetObjectItemCaseSensitive(verdict, "reason")) && !(reason && word_in(w, "PANEL_GROUP_REASONS", reason))) INVALID("verdict.reason is no word of PANEL_GROUP_REASONS");
        else if (vgroups && !cJSON_IsArray(vgroups)) INVALID("verdict.groups is an array");
        else if (!strcmp(outcome, "grouped") ? cJSON_GetArraySize(vgroups) < 1 : cJSON_GetArraySize(vgroups) > 0) INVALID("a grouped verdict holds groups, any other none");
    }
    if (st) { cJSON_Delete(j); return st; }

    sqlite3 *db = w->w;
    sqlite3_stmt *q = NULL;
    sqlite3_int64 id = 0;
    char *body_text = has_body ? cJSON_PrintUnformatted(body) : NULL, *groups_text = has_groups ? cJSON_PrintUnformatted(groups) : NULL;
    if ((has_body && !body_text) || (has_groups && !groups_text)) st = NO_MEMORY(w, err);
    else if (exec(db, "BEGIN IMMEDIATE") != SQLITE_OK) st = refuse(w, err, from_sqlite(sqlite3_errcode(db)), "%s: %s", w->wpath, sqlite3_errmsg(db));
    if (st) { free(body_text); free(groups_text); cJSON_Delete(j); return st; }
    int rc = SQLITE_OK;

    /* the key's row, then the old entry gone whole */
    rc = sqlite3_prepare_v2(db, "INSERT OR IGNORE INTO plugin (sha256, format, uri) VALUES (?1, ?2, ?3)", -1, &q, NULL);
    if (rc == SQLITE_OK) { sqlite3_bind_text(q, 1, k->sha256, -1, SQLITE_STATIC); sqlite3_bind_text(q, 2, k->format, -1, SQLITE_STATIC); sqlite3_bind_text(q, 3, k->uri, -1, SQLITE_STATIC); rc = step_done(q); }
    if (rc == SQLITE_OK) {
        rc = sqlite3_prepare_v2(db, "SELECT plugin_id FROM plugin WHERE sha256 = ?1 AND format = ?2 AND uri = ?3", -1, &q, NULL);
        if (rc == SQLITE_OK) {
            sqlite3_bind_text(q, 1, k->sha256, -1, SQLITE_STATIC); sqlite3_bind_text(q, 2, k->format, -1, SQLITE_STATIC); sqlite3_bind_text(q, 3, k->uri, -1, SQLITE_STATIC);
            rc = sqlite3_step(q);
            if (rc == SQLITE_ROW) { id = sqlite3_column_int64(q, 0); rc = SQLITE_OK; }
            sqlite3_finalize(q);
        }
    }
    if (rc == SQLITE_OK) {
        rc = sqlite3_prepare_v2(db, "DELETE FROM description WHERE plugin_id = ?1", -1, &q, NULL);
        if (rc == SQLITE_OK) { sqlite3_bind_int64(q, 1, id); rc = step_done(q); }
    }
    if (rc == SQLITE_OK) {
        rc = sqlite3_prepare_v2(db, "INSERT INTO description VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)", -1, &q, NULL);
        if (rc == SQLITE_OK) {
            sqlite3_bind_int64(q, 1, id); sqlite3_bind_int(q, 2, edited); sqlite3_bind_text(q, 3, made_by, -1, SQLITE_STATIC); sqlite3_bind_int(q, 4, rules);
            sqlite3_bind_text(q, 5, source, -1, SQLITE_STATIC); sqlite3_bind_text(q, 6, family, -1, SQLITE_STATIC); sqlite3_bind_text(q, 7, fp, -1, SQLITE_STATIC);
            bind_text_or_null(q, 8, body_text); bind_text_or_null(q, 9, groups_text); bind_text_or_null(q, 10, has_refused ? refused : NULL);
            rc = step_done(q);
        }
    }
    int ordinal = 0;
    const cJSON *c;
    if (controls && cJSON_IsArray(controls)) cJSON_ArrayForEach(c, controls) {
        if (rc != SQLITE_OK) break;
        const char *sym = str_of(c, "symbol"), *key = str_of(c, "key"), *cid = str_of(c, "id"), *gk = str_of(c, "group_key");
        int cok = 1, gov = cJSON_IsObject(c) ? bit_of(c, "governed", 0, &cok) : 0;
        const cJSON *gkj = cJSON_IsObject(c) ? cJSON_GetObjectItemCaseSensitive(c, "group_key") : NULL;
        if (!cJSON_IsObject(c) || !sym || !key || !cid || !cok || (gkj && !cJSON_IsNull(gkj) && !gk)) { INVALID("a control is {symbol, key, id, group_key?, governed?}"); break; }
        rc = sqlite3_prepare_v2(db, "INSERT INTO description_control VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)", -1, &q, NULL);
        if (rc == SQLITE_OK) {
            sqlite3_bind_int64(q, 1, id); sqlite3_bind_int(q, 2, ordinal++); sqlite3_bind_text(q, 3, sym, -1, SQLITE_STATIC); sqlite3_bind_text(q, 4, key, -1, SQLITE_STATIC);
            sqlite3_bind_text(q, 5, cid, -1, SQLITE_STATIC); bind_text_or_null(q, 6, gk); sqlite3_bind_int(q, 7, gov);
            rc = step_done(q);
        }
    }
    if (!st && rc == SQLITE_OK && outcome) {
        rc = sqlite3_prepare_v2(db, "INSERT INTO port_group_verdict VALUES (?1, ?2, ?3)", -1, &q, NULL);
        if (rc == SQLITE_OK) { sqlite3_bind_int64(q, 1, id); sqlite3_bind_text(q, 2, outcome, -1, SQLITE_STATIC); bind_text_or_null(q, 3, reason); rc = step_done(q); }
        const cJSON *g;
        if (vgroups) cJSON_ArrayForEach(g, vgroups) {
            if (rc != SQLITE_OK) break;
            const char *sym = str_of(g, "symbol"), *name = str_of(g, "name"), *rule = str_of(g, "rule");
            int gok = 1, prio = int_of(g, "display_priority", 0, &gok), decl = bit_of(g, "declared", 0, &gok);
            const cJSON *ports = cJSON_GetObjectItemCaseSensitive(g, "ports");
            if (!cJSON_IsObject(g) || !sym || !name || !gok || !cJSON_IsArray(ports)) { INVALID("a group is {symbol, name, display_priority, rule, declared, ports[]}"); break; }
            if (!rule || !word_in(w, "PANEL_GROUP_RULES", rule)) { INVALID("group %s: rule %s is no word of PANEL_GROUP_RULES", sym, rule ? rule : "(none)"); break; }
            rc = sqlite3_prepare_v2(db, "INSERT INTO port_group VALUES (?1, ?2, ?3, ?4, ?5, ?6)", -1, &q, NULL);
            if (rc == SQLITE_OK) {
                sqlite3_bind_int64(q, 1, id); sqlite3_bind_text(q, 2, sym, -1, SQLITE_STATIC); sqlite3_bind_text(q, 3, name, -1, SQLITE_STATIC);
                sqlite3_bind_int(q, 4, prio); sqlite3_bind_text(q, 5, rule, -1, SQLITE_STATIC); sqlite3_bind_int(q, 6, decl);
                rc = step_done(q);
            }
            const cJSON *p;
            cJSON_ArrayForEach(p, ports) {
                if (rc != SQLITE_OK) break;
                if (!cJSON_IsString(p)) { INVALID("a port is its symbol, a string"); break; }
                rc = sqlite3_prepare_v2(db, "INSERT INTO port_group_member VALUES (?1, ?2, ?3)", -1, &q, NULL);
                if (rc == SQLITE_OK) { sqlite3_bind_int64(q, 1, id); sqlite3_bind_text(q, 2, sym, -1, SQLITE_STATIC); sqlite3_bind_text(q, 3, p->valuestring, -1, SQLITE_STATIC); rc = step_done(q); }
            }
            if (st) break;
        }
    }
    if (!st && rc != SQLITE_OK) {
        /* a constraint is the entry's fault; anything else is the file's */
        if ((rc & 0xff) == SQLITE_CONSTRAINT) INVALID("the entry breaks the store's constraints: %s", sqlite3_errmsg(db));
        else st = refuse(w, err, from_sqlite(rc), "%s: %s", w->wpath, sqlite3_errmsg(db));
    }
    if (!st && exec(db, "COMMIT") != SQLITE_OK) st = refuse(w, err, from_sqlite(sqlite3_errcode(db)), "%s: %s", w->wpath, sqlite3_errmsg(db));
    if (st) { sqlite3_step(w->rollback); sqlite3_reset(w->rollback); }     /* it refuses when SQLite has rolled back by itself */
    free(body_text); free(groups_text);
    cJSON_Delete(j);
    OMXC_POST(sqlite3_get_autocommit(db));         /* committed or rolled back: no transaction is left open */
    return st;
}

int omx_panel_store__keys(omx_panel_store *w, void (*each)(const char *, const char *, const char *, int, void *), void *ctx, omx_panel_store_error *err) {
    OMXC_PRE(w && each);
    sqlite3_stmt *q;
    w->msg[0] = 0;
    if (!w->w) return refuse(w, err, OMX_PANEL_STORE_NOT_A_STORE, "not a writer");
    int st = 0, rc = sqlite3_prepare_v2(w->w, "SELECT sha256, format, uri, ifnull(edited, 0) FROM plugin LEFT JOIN description USING (plugin_id) ORDER BY sha256, format, uri", -1, &q, NULL);
    while (rc == SQLITE_OK && (rc = sqlite3_step(q)) == SQLITE_ROW) {
        const char *sha256 = (const char *)sqlite3_column_text(q, 0), *format = (const char *)sqlite3_column_text(q, 1), *uri = (const char *)sqlite3_column_text(q, 2);
        if (!sha256 || !format || !uri) { st = NO_MEMORY(w, err); break; }         /* texts of NOT NULL columns */
        each(sha256, format, uri, sqlite3_column_int(q, 3), ctx);
        rc = SQLITE_OK;
    }
    if (!st && rc != SQLITE_DONE) st = refuse(w, err, from_sqlite(rc), "%s: %s", w->wpath, sqlite3_errmsg(w->w));
    sqlite3_finalize(q);
    OMXC_POST(!st || w->msg[0]);
    return st;
}

/** A statement over a key: ?1 its sha256, ?2 its format, ?3 its uri, ?4 another sha256 of the same format and uri.
 *  PRE: `db` is open.
 *  POST: SQLITE_OK with the statement ready to step, or the code. */
static int over_key(sqlite3 *db, const char *sql, const omx_panel_store_key *k, const char *other, sqlite3_stmt **q) {
    OMXC_PRE(db && k);
    int rc = sqlite3_prepare_v2(db, sql, -1, q, NULL);
    if (rc == SQLITE_OK) rc = sqlite3_bind_text(*q, 1, k->sha256, -1, SQLITE_STATIC);
    if (rc == SQLITE_OK) rc = sqlite3_bind_text(*q, 2, k->format, -1, SQLITE_STATIC);
    if (rc == SQLITE_OK) rc = sqlite3_bind_text(*q, 3, k->uri, -1, SQLITE_STATIC);
    if (rc == SQLITE_OK && other) rc = sqlite3_bind_text(*q, 4, other, -1, SQLITE_STATIC);
    if (rc != SQLITE_OK) { sqlite3_finalize(*q); *q = NULL; }
    OMXC_POST((rc == SQLITE_OK) == (*q != NULL));
    return rc;
}

/* the entry under ?4 brought under ?1, one statement after the other in one transaction */
#define IS(sha) "sha256 = " sha " AND format = ?2 AND uri = ?3"
#define EDITED(sha) "EXISTS (SELECT 1 FROM plugin p JOIN description d USING (plugin_id) WHERE p.sha256 = " sha " AND p.format = ?2 AND p.uri = ?3 AND d.edited = 1)"
static const char *const CARRY[] = {
    "DELETE FROM plugin WHERE " IS("?1") " AND " EDITED("?4") " AND NOT " EDITED("?1"),
    "UPDATE plugin SET sha256 = ?1 WHERE " IS("?4") " AND " EDITED("?4") " AND NOT EXISTS (SELECT 1 FROM plugin WHERE " IS("?1") ")",
    "DELETE FROM plugin WHERE " IS("?4") " AND ?1 <> ?4",
};
enum { CARRY_TAKES_THE_KEY = 1, NCARRY = sizeof CARRY / sizeof CARRY[0] };

int omx_panel_store__carry(const char *path, int layer, const char *contract_dir, const omx_panel_store_key *k,
                           int (*file_digest)(void *ctx, char hex_out[65]), void *ctx, int *carried, omx_panel_store_error *err) {
    OMXC_PRE(path && k && k->sha256 && k->format && k->uri && file_digest && carried);
    *carried = 0;
    if (access(path, F_OK) != 0) return 0;
    /* most openings find nothing to do: one question, and no writer, no contract file and no second digest */
    sqlite3 *db = NULL;
    sqlite3_stmt *q = NULL;
    char plain[65] = "";
    int others = 0, rc = open_db(path, SQLITE_OPEN_READONLY, "mode=ro", WRITER_BUSY_MS, &db);
    if (rc == SQLITE_OK) rc = over_key(db, "SELECT 1 FROM plugin WHERE sha256 <> ?1 AND format = ?2 AND uri = ?3", k, NULL, &q);
    if (rc == SQLITE_OK && (rc = sqlite3_step(q)) == SQLITE_ROW) { others = 1; rc = SQLITE_DONE; }
    /* no such table: the file is no store, which the command that reads it next says in its own words */
    int st = rc == SQLITE_DONE || rc == SQLITE_ERROR ? 0 : refuse(NULL, err, from_sqlite(rc), "%s: %s", path, db ? sqlite3_errmsg(db) : sqlite3_errstr(rc));
    sqlite3_finalize(q);
    sqlite3_close(db);
    if (st || !others || file_digest(ctx, plain) || !strcmp(plain, k->sha256)) return st;

    omx_panel_store *w;
    if ((st = omx_panel_store_writer_open_at(path, layer, contract_dir, &w, err))) return st;
    rc = exec(w->w, "BEGIN IMMEDIATE");
    for (int i = 0; i < NCARRY && rc == SQLITE_OK; i++) {
        rc = over_key(w->w, CARRY[i], k, plain, &q);
        if (rc == SQLITE_OK) rc = step_done(q);
        if (rc == SQLITE_OK && i == CARRY_TAKES_THE_KEY) *carried = sqlite3_changes(w->w);
    }
    if (rc == SQLITE_OK) rc = exec(w->w, "COMMIT");
    if (rc != SQLITE_OK) {
        st = refuse(NULL, err, from_sqlite(rc), "%s: %s", path, sqlite3_errmsg(w->w));
        *carried = 0;
        sqlite3_step(w->rollback); sqlite3_reset(w->rollback);     /* it refuses when SQLite has rolled back by itself */
    }
    OMXC_POST(sqlite3_get_autocommit(w->w) && (*carried == 0 || *carried == 1));
    omx_panel_store_close(w);
    return st;
}

/* ---- the base (section 6): the derived entries written into a new file, in key order, renamed into place when whole */

static int key_cmp(const void *a, const void *b) {
    const cJSON *x = *(const cJSON *const *)a, *y = *(const cJSON *const *)b;
    for (const char *const *f = (const char *const[]){ "sha256", "format", "uri", NULL }; *f; f++) {
        int c = strcmp(str_of(x, *f) ? str_of(x, *f) : "", str_of(y, *f) ? str_of(y, *f) : "");
        if (c) return c;
    }
    return 0;
}

int omx_panel_store__build(const char *out, const char *built_from, const char *contract_dir, const char *entries_json, omx_panel_store_error *err) {
    OMXC_PRE(out);
    if (!is_hex(built_from, 40)) return refuse(NULL, err, OMX_PANEL_STORE_ENTRY_INVALID, "built_from %s is not a commit (40 lowercase hex digits)", built_from ? built_from : "(none)");
    int no_memory = 0;
    cJSON *all = parse(entries_json, &no_memory);
    if (no_memory) return NO_MEMORY(NULL, err);
    if (!cJSON_IsArray(all)) { cJSON_Delete(all); return refuse(NULL, err, OMX_PANEL_STORE_ENTRY_INVALID, "the entries are a JSON array of { sha256, format, uri, entry }"); }
    int n = cJSON_GetArraySize(all);
    const cJSON **items = calloc(n ? n : 1, sizeof *items);
    omx_panel_store *s = items ? new_store(contract_dir, err) : NULL;
    if (!s) { free(items); cJSON_Delete(all); return NO_MEMORY(NULL, err); }
    int i = 0;
    const cJSON *it;
    cJSON_ArrayForEach(it, all) items[i++] = it;
    qsort(items, n, sizeof *items, key_cmp);

    s->wlayer = LAYER_BASE;
    int st = 0;
    char *tmp = NULL;
    if (mkdir_p(out) != 0) st = refuse(s, err, OMX_PANEL_STORE_UNREADABLE, "%s: cannot create its directory: %s", out, strerror(errno));
    else if (asprintf(&tmp, "%s.build.%ld", out, (long)getpid()) < 0) st = refuse(s, err, OMX_PANEL_STORE_UNREADABLE, "out of memory");
    if (!st && !(s->wpath = strdup(tmp))) st = NO_MEMORY(s, err);
    if (!st) {
        unlink(tmp);
        int rc = sqlite3_open_v2(tmp, &s->w, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE, NULL);
        if (rc != SQLITE_OK || init_db(s->w, LAYER_BASE, built_from) != 0) st = refuse(s, err, OMX_PANEL_STORE_UNREADABLE, "%s: cannot create: %s", tmp, s->w ? sqlite3_errmsg(s->w) : sqlite3_errstr(rc));
    }
    if (!st) st = ready_to_put(s, err);
    for (i = 0; !st && i < n; i++) {
        const cJSON *e = cJSON_GetObjectItemCaseSensitive(items[i], "entry");
        omx_panel_store_key k = { str_of(items[i], "sha256"), str_of(items[i], "format"), str_of(items[i], "uri") };
        if (!k.sha256 || !k.format || !k.uri || !cJSON_IsObject(e)) { st = refuse(s, err, OMX_PANEL_STORE_ENTRY_INVALID, "entry %d is not { sha256, format, uri, entry }", i); break; }
        char *text = cJSON_PrintUnformatted(e);
        st = text ? omx_panel_store_put(s, &k, text, err) : NO_MEMORY(s, err);
        free(text);
    }
    if (!st) {
        char sql[64];
        snprintf(sql, sizeof sql, "PRAGMA user_version = %d", OMX_PANEL_STORE_SCHEMA_VERSION);
        if (exec(s->w, "VACUUM") != SQLITE_OK || exec(s->w, sql) != SQLITE_OK) st = refuse(s, err, OMX_PANEL_STORE_UNREADABLE, "%s: %s", tmp, sqlite3_errmsg(s->w));
    }
    close_writer(s);
    if (!st && rename(tmp, out) != 0) st = refuse(s, err, OMX_PANEL_STORE_UNREADABLE, "%s: cannot put the base in place: %s", out, strerror(errno));
    if (tmp) { if (st) unlink(tmp); free(tmp); }
    free(items);
    cJSON_Delete(all);
    omx_panel_store_close(s);
    OMXC_POST(st || i == n);         /* every entry was put */
    return st;
}

int omx_panel_store_remove(omx_panel_store *w, const omx_panel_store_key *k, omx_panel_store_error *err) {
    sqlite3_stmt *q;
    w->msg[0] = 0;
    if (!w->w) return refuse(w, err, OMX_PANEL_STORE_NOT_A_STORE, "not a writer");
    int rc = sqlite3_prepare_v2(w->w, "DELETE FROM plugin WHERE sha256 = ?1 AND format = ?2 AND uri = ?3", -1, &q, NULL);
    if (rc == SQLITE_OK) { sqlite3_bind_text(q, 1, k->sha256, -1, SQLITE_STATIC); sqlite3_bind_text(q, 2, k->format, -1, SQLITE_STATIC); sqlite3_bind_text(q, 3, k->uri, -1, SQLITE_STATIC); rc = step_done(q); }
    return rc == SQLITE_OK ? 0 : refuse(w, err, from_sqlite(rc), "%s: %s", w->wpath, sqlite3_errmsg(w->w));
}

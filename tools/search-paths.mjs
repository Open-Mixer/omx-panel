// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
/**
 * The default plugin search paths, read and never written here (CSD-02): plugin-hostd-protocol's domain `search-paths`
 * (contract.d/search-paths/search-paths.json, shipped by plugin-hostd-protocol-contract; the items SEARCH_PATHS_LV2 and
 * SEARCH_PATHS_CLAP, each a sheet whose value holds the folders in the order they are searched). A leading `~` in a folder
 * is the home of whoever reads the list. The directories are OMX_CONTRACT_PATH's (a ':' list, the first that holds the
 * domain wins) when it is set, else the installed one, as tools/vocabulary.mjs contractDirs() reads them: a set
 * OMX_CONTRACT_PATH is the whole list. A domain that is in none of them is refused by name, never answered with a list
 * of this package's own. The folders of the scanned descriptors are named here too. This module loads nothing but Node's
 * own, so a caller that only asks where to look does not load the readers.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const INSTALLED_CONTRACT_DIR = '/usr/share/omx-contract/contract.d';

/**
 * The file of the domain: the first of the contract directories that holds it (OMX_CONTRACT_PATH's when it is set, else
 * the installed place), else the first directory's, which the reader refuses by name.
 * PRE: `env` is an environment object. Checked: a TypeError otherwise.
 * POST: a path ending in search-paths/search-paths.json, under one of the directories (it may not exist: the reader
 * refuses that by name).
 */
function domainFile(env) {
  if (env === null || typeof env !== 'object') throw new TypeError('search-paths: env is an environment object');
  const set = (env.OMX_CONTRACT_PATH ?? '').split(':').filter(Boolean);
  const dirs = set.length ? set : [INSTALLED_CONTRACT_DIR];
  const holder = dirs.find((d) => existsSync(join(d, 'search-paths', 'search-paths.json')));
  const file = join(holder ?? dirs[0], 'search-paths', 'search-paths.json');
  if (!file.endsWith(join('search-paths', 'search-paths.json'))) throw new Error(`search-paths: ${file} is no search-paths domain file`);
  return file;
}

/**
 * The folders of one default search path in the order they are searched, as declared (a leading `~` kept).
 *
 * PRE: `kind` is `lv2` or `clap`.
 * POST: a non-empty array of strings, or an Error naming the file.
 */
export function declaredSearchPath(kind, env = process.env) {
  if (kind !== 'lv2' && kind !== 'clap') throw new Error(`search-paths: kind is lv2 or clap, not ${kind}`);
  const file = domainFile(env);
  let doc;
  try {
    doc = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`domain "search-paths" at ${file}: not readable (${e.message}): install plugin-hostd-protocol-contract`);
  }
  const found = doc.components?.schemas?.[`SEARCH_PATHS_${kind.toUpperCase()}`]?.['x-value']?.[kind];
  if (!Array.isArray(found) || found.length === 0 || !found.every((f) => typeof f === 'string')) {
    throw new Error(`domain "search-paths" at ${file}: has no list of folders for ${kind}`);
  }
  return found;
}

/**
 * The default search path of `kind` as a ':' list, each `~` folder under `env.HOME` (a folder with no home to be under is
 * left out).
 * PRE: `kind` is `lv2` or `clap`. Checked: an Error otherwise.
 * POST: a ':' list of the declared folders in their order, none of them empty (an empty folder in a search list is the
 * current directory to the loaders: an Error naming the domain), or the Error of declaredSearchPath naming the file.
 */
export function defaultPathList(kind, env = process.env) {
  if (kind !== 'lv2' && kind !== 'clap') throw new Error(`search-paths: kind is lv2 or clap, not ${kind}`);
  const home = env.HOME;
  const folders = declaredSearchPath(kind, env).map((f) => (f === '~' || f.startsWith('~/') ? (home ? join(home, f.slice(1)) : null) : f));
  if (folders.includes('')) throw new Error(`domain "search-paths" at ${domainFile(env)}: the ${kind} list holds an empty folder`);
  return folders.filter((f) => f !== null).join(':');
}

/**
 * The folders of the scanned descriptors (`plugin-hostd` and `plugin-qualify` write them): DESCRIPTOR_DIRS, else
 * omx-modgui-sync's place for the effective uid.
 * PRE: `env` is an environment object. Checked: a TypeError otherwise.
 * POST: an array of folders, none of them the empty name (they may not exist). Checked.
 */
export function descriptorDirs(env = process.env) {
  if (env === null || typeof env !== 'object') throw new TypeError('search-paths: env is an environment object');
  const dirs = env.DESCRIPTOR_DIRS ? env.DESCRIPTOR_DIRS.split(':').filter(Boolean)
    : process.geteuid?.() === 0 ? ['/var/lib/omx/descriptors']
    : [join(env.XDG_DATA_HOME || join(env.HOME ?? '', '.local', 'share'), 'omx', 'descriptors')];
  if (dirs.includes('')) throw new Error('search-paths: the descriptor folders hold an empty one');
  return dirs;
}

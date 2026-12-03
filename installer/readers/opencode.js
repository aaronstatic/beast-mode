// installer/readers/opencode.js
//
// The token reader of OpenCode ("opencode"). It reads the session store of
// OpenCode, and it returns the eleven fields of the session shape of
// installer/readers/index.js.
//
// OpenCode keeps one SQLite store (measured on OpenCode 2.4.3, task 7.1):
// $OPENCODE_DB when it is not empty (an absolute path, or a path relative to
// the data folder; ":memory:" names no file), else "opencode.db" in the data
// folder. The data folder is "opencode" under $XDG_DATA_HOME when it is not
// empty, else under ~/.local/share. A build of some release channels names
// its store "opencode-<channel>.db" instead. The channel is a property of the
// build that no file and no variable shows, so the reader never guesses it:
// the fix of an absent store tells the user to set OPENCODE_DB. The store
// holds the tables of OpenCode 1 and of OpenCode 2 in one file, and
// OpenCode 2 writes the V2 tables only, so the reader reads the V2 tables
// only:
//
//   session_v2        One row for each session. "parent_id" names the parent
//                     of a subagent session, and it is null on a top-level
//                     session. "directory" holds the absolute workspace, and
//                     a child carries the directory of its parent.
//   session_message   The messages of each session, by "session_id", in
//                     "seq" order. "type" holds "user", "assistant",
//                     "synthetic", "idle", and more. "data" holds JSON.
//   session_part      The parts of each message, by "message_id", in
//                     "ordinal" order. "type" holds "text", "reasoning", or
//                     "tool". "data" holds JSON.
//
// Every time is epoch milliseconds. The store holds no step parts, so one
// assistant message is one step. The "tokens" object of an assistant message
// holds "input" (the uncached input), "output", "reasoning", and
// "cache.read" and "cache.write". The prompt of one step is the uncached
// input plus the cache write plus the cache read, the rule of
// installer/readers/claude.js, and the output is the output plus the
// reasoning, because Claude Code counts its thinking in its output. The
// "tokens_*" columns of session_v2 hold larger totals, because they also
// count hidden calls such as the title of a session, so the reader never
// reads them.
//
// The project match: a session belongs to the project when its directory
// equals the resolved project root or its real path. The match compares two
// whole paths, never a substring. A subagent belongs to the run of its
// parent, as in the other readers.
//
// Node.js 22.13 and later hold the module node:sqlite, and the reader opens
// the store through it in read-only mode. Node.js 20 holds no such module,
// and the store is the one place where OpenCode keeps its sessions, so the
// availability check then reports "ok: false" with the fix. BEAST_MODE_SQLITE
// "none" skips node:sqlite: the test seam of such a host. No glossary row and
// no command skill names it.
//
// The module also exports the store path (resolveOpenCodeStore), the
// node:sqlite load (loadSqlite), its seam (sqliteOff), MEMORY_STORE, and
// STORE_CHANNEL_HINT. The child-activity fact of installer/lib/orca/opencode.js
// imports them, so the rule of the store lives in this one module, and the
// reader still imports Node.js builtins only.
//
// The transcript mode adds the step parser of one session, the session pick,
// and the exported transcript(). With no id, the pick follows
// OPENCODE_SESSION_ID: the shell tool of OpenCode exports the session of the
// agent that runs the command, so in the shell of a subagent it names the
// subagent, and the reader walks up to the top-level session of the run.
// When the variable is absent, or it names no session of this project, the
// reader picks the top-level session of the project with the newest write.
//
// The data root comes from the "env" argument only, never from process.env,
// so a test env object reaches no real store. The module writes no file, it
// prints nothing, and it adds no flag, because installer/lib/tokens.js owns
// "flags", "cacheShare", and the totals, and installer/lib/transcript.js owns
// the merge, the step numbers, and the cut.

import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

/** One day, in milliseconds. The "days" window counts in this unit. */
const DAY_MS = 86400000;

/** The data folder of OpenCode under the data root. */
const DATA_DIR = 'opencode';

/** The name of the store in the data folder when OPENCODE_DB names none. */
const STORE_NAME = 'opencode.db';

/** The OPENCODE_DB value of a store in memory, which no other process can read. */
export const MEMORY_STORE = ':memory:';

/**
 * The hint of an absent store whose path OPENCODE_DB does not name. The name
 * of the store depends on the release channel of the OpenCode build, which no
 * file and no variable shows, so the hint names no channel.
 */
export const STORE_CHANNEL_HINT =
  'A build of some OpenCode release channels names its store "opencode-<channel>.db". For such a build, set OPENCODE_DB to that file.';

/** The latest time that a Date can hold, so a broken time never throws in toISOString(). */
const MAX_DATE_MS = 8.64e15;

/** The three tables of OpenCode 2 that the reader reads. */
const V2_TABLES = ['session_v2', 'session_message', 'session_part'];

/** The fix of a data root with no store. An absent store that OPENCODE_DB does not name adds STORE_CHANNEL_HINT. */
const FIX_STORE = 'Run OpenCode (opencode) one time, or set XDG_DATA_HOME or OPENCODE_DB to the data of OpenCode.';

/** The fix of a store in memory. */
const FIX_MEMORY = 'Point OPENCODE_DB at the store file of OpenCode, or unset it.';

/** The fix of a host with no node:sqlite. */
const FIX_SQLITE = 'Run Node.js 22.13 or later, which holds node:sqlite, to read the OpenCode store.';

/** The query of the session index: every session of the store. */
const SESSIONS_SQL = 'SELECT id, parent_id, directory, time_created FROM session_v2';

/** The query of the token steps of one session: its assistant messages, in message order. */
const STEPS_SQL =
  "SELECT data FROM session_message WHERE session_id = ? AND type = 'assistant' ORDER BY seq";

/**
 * The query of the transcript steps of one session: each user message, and
 * each assistant message with its tool parts, in message order and then in
 * part order. A user message carries its text in "data", and an assistant
 * message carries its calls in the tool parts, so the query reads the "data"
 * of a user message only.
 */
const TRANSCRIPT_SQL =
  'SELECT m.id AS message_id, m.type AS message_type, m.time_created AS message_time, ' +
  "CASE WHEN m.type = 'user' THEN m.data END AS message_data, " +
  'p.time_created AS part_time, p.data AS part_data ' +
  'FROM session_message m ' +
  "LEFT JOIN session_part p ON p.message_id = m.id AND p.type = 'tool' " +
  "WHERE m.session_id = ? AND m.type IN ('user', 'assistant') " +
  'ORDER BY m.seq, p.ordinal';

/**
 * The query of the last write of one session: the newest "time_updated" of
 * the session row, of its messages, and of its parts. The three arguments
 * are the session id.
 */
const LAST_WRITE_SQL =
  'SELECT MAX(' +
  'COALESCE((SELECT time_updated FROM session_v2 WHERE id = ?), 0), ' +
  'COALESCE((SELECT MAX(time_updated) FROM session_message WHERE session_id = ?), 0), ' +
  'COALESCE((SELECT MAX(time_updated) FROM session_part WHERE session_id = ?), 0)' +
  ') AS last_write';

/**
 * @typedef {import('./index.js').Session} Session
 */

/**
 * One session row of the index: its id, the id of its parent, or null, its
 * resolved directory, or null, and its creation time in milliseconds, or
 * null.
 *
 * @typedef {{ id: string, parent: string | null, directory: string | null, createdMs: number | null }} Entry
 */

/**
 * One assistant request. "usage" is false for a message that holds no
 * "tokens" object, for example a failed request and an interrupted one.
 *
 * @typedef {{ usage: boolean, input: number, cacheWrite: number, cacheRead: number, output: number }} Step
 */

/**
 * The store of one environment, and the reason that the reader cannot read
 * it, or null.
 *
 * @typedef {{ file: string | null, problem: { reason: string, fix: string } | null }} StoreState
 */

/**
 * Where the path of the store came from.
 *
 * @typedef {'OPENCODE_DB' | 'XDG_DATA_HOME' | 'default'} OpenCodeStoreSource
 */

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// The store. The child-activity fact of Orca imports the exported steps.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * The home directory of the caller: HOME when it is not blank, else the home
 * directory of this process.
 *
 * @param {Record<string, string | undefined>} env The environment of the caller.
 * @returns {string}
 */
function homeOf(env) {
  const home = env.HOME;
  return typeof home === 'string' && home.trim() !== '' ? home : os.homedir();
}

/**
 * The data folder of OpenCode (section 5.9 rule 1): "opencode" under
 * XDG_DATA_HOME when it is not empty, else under ~/.local/share. An empty
 * value counts as unset, as OpenCode reads it. The value arrives through the
 * "env" argument of the contract, and never through process.env.
 *
 * @param {Record<string, string | undefined>} env The environment of the caller.
 * @returns {{ dir: string, source: 'XDG_DATA_HOME' | 'default' }}
 */
function dataFolder(env) {
  const value = env.XDG_DATA_HOME;
  if (typeof value === 'string' && value !== '') return { dir: path.join(value, DATA_DIR), source: 'XDG_DATA_HOME' };
  return { dir: path.join(homeOf(env), '.local', 'share', DATA_DIR), source: 'default' };
}

/**
 * The store of OpenCode, and where its path came from: OPENCODE_DB when it is
 * not empty, an absolute path or a path relative to the data folder, else
 * "opencode.db" in the data folder. ":memory:" names no file, so the file is
 * null. The reader and the child-activity fact of
 * installer/lib/orca/opencode.js both take the store from here.
 *
 * @param {Record<string, string | undefined>} env The environment of the caller.
 * @returns {{ file: string | null, source: OpenCodeStoreSource }}
 */
export function resolveOpenCodeStore(env) {
  const data = dataFolder(env);
  const named = env.OPENCODE_DB;
  if (typeof named === 'string' && named !== '') {
    if (named === MEMORY_STORE) return { file: null, source: 'OPENCODE_DB' };
    return { file: path.isAbsolute(named) ? named : path.join(data.dir, named), source: 'OPENCODE_DB' };
  }
  return { file: path.join(data.dir, STORE_NAME), source: data.source };
}

/**
 * The node:sqlite module of this host, or null. Undefined until the first
 * load.
 *
 * @type {any}
 */
let sqliteModule;

/**
 * The node:sqlite module, or null for a host that holds none. The reader and
 * the child-activity fact of installer/lib/orca/opencode.js share this load.
 *
 * The reader interface is synchronous, and so is the step
 * `beast-mode orca next`, so the load uses require() through
 * createRequire(), inside a guard. Node.js 22 prints an ExperimentalWarning
 * on the first load of the module, and that line would reach the standard
 * error of every report and every step. The load therefore drops that one
 * warning, and it restores process.emitWarning in a finally block, so every
 * other warning still prints.
 *
 * @returns {any}
 */
export function loadSqlite() {
  if (sqliteModule !== undefined) return sqliteModule;
  const emit = process.emitWarning;
  process.emitWarning = /** @type {typeof process.emitWarning} */ (
    function (/** @type {any} */ warning, /** @type {any[]} */ ...rest) {
      const text = typeof warning === 'string' ? warning : warning && warning.message;
      if (typeof text === 'string' && text.includes('SQLite')) return;
      return emit.call(process, warning, ...rest);
    }
  );
  try {
    const loaded = createRequire(import.meta.url)('node:sqlite');
    sqliteModule = loaded && typeof loaded.DatabaseSync === 'function' ? loaded : null;
  } catch {
    sqliteModule = null;
  } finally {
    process.emitWarning = emit;
  }
  return sqliteModule;
}

/**
 * Whether the run skips node:sqlite. BEAST_MODE_SQLITE "none" skips it, and
 * every other value reads the store when this host can.
 *
 * @param {Record<string, string | undefined>} env The environment of the caller.
 * @returns {boolean}
 */
export function sqliteOff(env) {
  const value = typeof env.BEAST_MODE_SQLITE === 'string' ? env.BEAST_MODE_SQLITE.trim() : '';
  return value.toLowerCase() === 'none';
}

/**
 * Whether one path is a file. A path that does not exist, and a path the
 * user cannot read, both give false.
 *
 * @param {string} target
 * @returns {boolean}
 */
function isFile(target) {
  try {
    return fs.statSync(target).isFile();
  } catch {
    return false;
  }
}

/**
 * The store of one environment, and the reason that the reader cannot read
 * it. The check reads one path, and it opens nothing: a store with no file,
 * a store file that is absent, and a host where node:sqlite cannot load each
 * give a problem. The fix of an absent store that OPENCODE_DB does not name
 * adds STORE_CHANNEL_HINT, because a build of some release channels gives its
 * store another name.
 *
 * @param {Record<string, string | undefined>} env The environment of the caller.
 * @returns {StoreState}
 */
function storeState(env) {
  const { file, source } = resolveOpenCodeStore(env);
  if (file === null) {
    return {
      file,
      problem: {
        reason: 'OPENCODE_DB holds ":memory:", so OpenCode keeps no store file that the reader can open.',
        fix: FIX_MEMORY,
      },
    };
  }
  if (!isFile(file)) {
    const fix = source === 'OPENCODE_DB' ? FIX_STORE : `${FIX_STORE} ${STORE_CHANNEL_HINT}`;
    return { file, problem: { reason: `OpenCode wrote no session store at "${file}".`, fix } };
  }
  if (sqliteOff(env)) {
    return {
      file,
      problem: {
        reason: 'BEAST_MODE_SQLITE holds "none", so the reader opens no SQLite store, and OpenCode keeps its sessions in one.',
        fix: FIX_SQLITE,
      },
    };
  }
  if (loadSqlite() === null) {
    return {
      file,
      problem: {
        reason: 'This Node.js holds no node:sqlite module, and OpenCode keeps its sessions in a SQLite store.',
        fix: FIX_SQLITE,
      },
    };
  }
  return { file, problem: null };
}

/**
 * Open one store read-only, or null for a store that SQLite refuses. The
 * caller checked the file and the module with storeState() first. OpenCode
 * keeps the store in WAL mode, and a reader of such a store sees every
 * committed row, also while OpenCode writes. "readOnly: true" makes SQLite
 * refuse every write.
 *
 * @param {string} file
 * @returns {any}
 */
function openStore(file) {
  try {
    return new (loadSqlite().DatabaseSync)(file, { readOnly: true });
  } catch {
    return null;
  }
}

/**
 * Close one store. A store that is closed already raises nothing.
 *
 * @param {any} db
 * @returns {void}
 */
function closeStore(db) {
  try {
    db.close();
  } catch {
    // The store is closed already, and the read holds its rows.
  }
}

/**
 * The V2 tables that one store lacks, in the order of V2_TABLES. A store of
 * OpenCode 1 lacks all three.
 *
 * @param {any} db
 * @returns {string[]}
 */
function missingTables(db) {
  const rows = db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${V2_TABLES.map(() => '?').join(', ')})`)
    .all(...V2_TABLES);
  const found = new Set(rows.map((/** @type {Record<string, unknown>} */ row) => row.name));
  return V2_TABLES.filter((name) => !found.has(name));
}

/**
 * The note of a store that lacks one or more V2 tables.
 *
 * @param {string} file
 * @param {string[]} missing
 * @returns {string}
 */
function tablesNote(file, missing) {
  return (
    `The OpenCode store at "${file}" holds no table named ${missing.join(', ')}, so the reader read no session. ` +
    'The reader reads the tables of OpenCode 2 and later.'
  );
}

/**
 * The note of a store that SQLite refuses, or whose read fails.
 *
 * @param {string} file
 * @returns {string}
 */
function unreadNote(file) {
  return `The reader could not read the OpenCode store at "${file}".`;
}

/**
 * The note of the rows that hold no JSON object where the reader needs one.
 *
 * @param {number} skipped
 * @returns {string}
 */
function skippedNote(skipped) {
  return `The reader skipped ${skipped} rows of the OpenCode store that do not parse.`;
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// The private steps: the session index and the project match
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * One text value of a row, or null for a missing value and an empty one.
 *
 * @param {unknown} value
 * @returns {string | null}
 */
function textOf(value) {
  return typeof value === 'string' && value !== '' ? value : null;
}

/**
 * Whether one value is a plain object.
 *
 * @param {unknown} value
 * @returns {value is Record<string, any>}
 */
function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * The JSON object of one "data" column, or null for a value that is not
 * JSON, or that holds no object.
 *
 * @param {unknown} value
 * @returns {Record<string, any> | null}
 */
function parseObject(value) {
  if (typeof value !== 'string') return null;
  try {
    const parsed = JSON.parse(value);
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * One time of the store in milliseconds, or null for a value that is not a
 * number a Date can hold.
 *
 * @param {unknown} value
 * @returns {number | null}
 */
function timeOf(value) {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= MAX_DATE_MS ? value : null;
}

/**
 * One time of the store as ISO 8601, or null.
 *
 * @param {unknown} value
 * @returns {string | null}
 */
function isoOf(value) {
  const at = timeOf(value);
  return at === null ? null : new Date(at).toISOString();
}

/**
 * The resolved path of one session directory, or null for a value that is
 * not an absolute path. path.resolve() removes a trailing slash.
 *
 * @param {unknown} value
 * @returns {string | null}
 */
function directoryOf(value) {
  return typeof value === 'string' && path.isAbsolute(value) ? path.resolve(value) : null;
}

/**
 * The session index of one store, and the count of the rows that name no id.
 *
 * @param {any} db
 * @returns {{ sessions: Map<string, Entry>, skipped: number }}
 */
function sessionIndex(db) {
  /** @type {Map<string, Entry>} */
  const sessions = new Map();
  let skipped = 0;
  for (const row of db.prepare(SESSIONS_SQL).all()) {
    const id = textOf(row.id);
    if (id === null) {
      skipped += 1;
      continue;
    }
    sessions.set(id, {
      id,
      parent: textOf(row.parent_id),
      directory: directoryOf(row.directory),
      createdMs: timeOf(row.time_created),
    });
  }
  return { sessions, skipped };
}

/**
 * The match roots of one project: the resolved path, and the real path.
 *
 * path.resolve() removes a trailing slash, and it also resolves a relative
 * path and a ".." segment. fs.realpathSync() resolves a symlink, and it
 * raises for a path that does not exist. The resolved root then stays alone.
 *
 * @param {string} projectRoot
 * @returns {string[]} One root, or two. The resolved path comes first.
 */
function projectRoots(projectRoot) {
  const roots = [path.resolve(projectRoot)];
  try {
    const real = fs.realpathSync(roots[0]);
    if (!roots.includes(real)) roots.push(real);
  } catch {
    // The project root does not exist here. The resolved root stays alone.
  }
  return roots;
}

/**
 * The order of two sessions: the older first, then the id. A session with no
 * creation time comes last.
 *
 * @param {Entry} a
 * @param {Entry} b
 * @returns {number}
 */
function byCreated(a, b) {
  const left = a.createdMs ?? Infinity;
  const right = b.createdMs ?? Infinity;
  if (left !== right) return left < right ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Add one value to the list of one key.
 *
 * @template T
 * @param {Map<string, T[]>} map
 * @param {string} key
 * @param {T} value
 * @returns {void}
 */
function pushTo(map, key, value) {
  const list = map.get(key);
  if (list === undefined) map.set(key, [value]);
  else list.push(value);
}

/**
 * The sessions of the project, oldest first.
 *
 * A session matches when its directory equals a match root. Each subagent of
 * a matched session matches too, at every depth, also when it names another
 * directory, because a subagent belongs to the run of its parent. One pass
 * over the index finds the matched sessions and the children of each parent
 * id. The walk then takes each child of a kept id from that map, so it reads
 * each kept session one time. The sort makes the order of the answer
 * independent of the order of the walk.
 *
 * @param {Map<string, Entry>} index
 * @param {string[]} roots
 * @returns {Entry[]}
 */
function projectSessions(index, roots) {
  /** @type {Set<string>} */
  const ids = new Set();
  /** @type {Map<string, string[]>} The ids of the children of each parent id. */
  const children = new Map();
  for (const entry of index.values()) {
    if (entry.directory !== null && roots.includes(entry.directory)) ids.add(entry.id);
    if (entry.parent !== null) pushTo(children, entry.parent, entry.id);
  }

  const queue = [...ids];
  for (let next = 0; next < queue.length; next += 1) {
    for (const child of children.get(queue[next]) ?? []) {
      if (ids.has(child)) continue;
      ids.add(child);
      queue.push(child);
    }
  }

  return [...ids].map((id) => /** @type {Entry} */ (index.get(id))).sort(byCreated);
}

/**
 * The positions of the children of each parent id in one list, in list
 * order, in one pass over the list.
 *
 * @param {{ parent: string | null }[]} list
 * @returns {Map<string, number[]>}
 */
function childPositions(list) {
  /** @type {Map<string, number[]>} */
  const children = new Map();
  list.forEach((item, at) => {
    if (item.parent !== null) pushTo(children, item.parent, at);
  });
  return children;
}

/**
 * The descendants of one session at every depth, from a list in creation
 * order, in the order of a walk that scans the list in passes.
 *
 * Such a walk adds, in list order, each item whose parent it holds, and it
 * stops at the first pass that adds nothing. So a child that comes after its
 * parent in the list joins the pass of its parent, and a child that comes
 * before its parent joins the next pass. The children of the root join the
 * first pass. The answer sorts by pass, then by list position: in a store
 * where each child is newer than its parent, that is creation order. The
 * children map finds each child at once, so the walk reads each descendant
 * one time, and never the rest of the list.
 *
 * "held" holds the positions that the answer holds already. The walk adds
 * each position that it takes, so no position joins two times, also on a
 * loop of parent names.
 *
 * @template {{ id: string, parent: string | null }} T
 * @param {T[]} list The sessions, in creation order.
 * @param {Map<string, number[]>} children The positions in "list" of the children of each parent id.
 * @param {string} root The id of the session whose descendants the walk takes.
 * @param {Set<number>} held
 * @returns {T[]}
 */
function descendants(list, children, root, held) {
  /** @type {{ at: number, pass: number }[]} Each descendant, in the order the walk finds it. */
  const found = [];
  /**
   * @param {string} id
   * @param {number} at The position of the session, -1 for the root.
   * @param {number} pass
   */
  const take = (id, at, pass) => {
    for (const child of children.get(id) ?? []) {
      if (held.has(child)) continue;
      held.add(child);
      found.push({ at: child, pass: child > at ? pass : pass + 1 });
    }
  };

  take(root, -1, 1);
  for (let next = 0; next < found.length; next += 1) {
    const { at, pass } = found[next];
    take(list[at].id, at, pass);
  }
  found.sort((a, b) => a.pass - b.pass || a.at - b.at);
  return found.map(({ at }) => list[at]);
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// The private steps: the token steps of one session
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * One token count. A missing value, a value of another type, and a negative
 * value all give zero, because the session shape refuses every number under
 * zero.
 *
 * @param {unknown} value
 * @returns {number}
 */
function count(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * The model of most steps. The earliest step wins a tie, and a session where
 * no step names a model gives "?".
 *
 * @param {Map<string, number>} models
 * @returns {string}
 */
function mainModel(models) {
  let model = '?';
  let best = 0;
  for (const [name, seen] of models) {
    if (seen > best) {
      best = seen;
      model = name;
    }
  }
  return model;
}

/**
 * The token steps of one session, its models, its cost, and the count of the
 * messages that do not parse.
 *
 * Each assistant message is one step. A message with no "tokens" object, for
 * example a failed request and an interrupted one, is a step with no tokens.
 * "data.model.id" names the model of the step. The cost is the sum of the
 * "cost" of each message that holds a number, and it stays null when no
 * message holds one.
 *
 * @param {any} statement The prepared STEPS_SQL query.
 * @param {string} id The session id.
 * @returns {{ steps: Step[], models: Map<string, number>, costUsd: number | null, skipped: number }}
 */
function tokenSteps(statement, id) {
  /** @type {Step[]} */
  const steps = [];
  /** @type {Map<string, number>} The step count of each model, in first-step order. */
  const models = new Map();
  /** @type {number | null} */
  let costUsd = null;
  let skipped = 0;

  for (const row of statement.all(id)) {
    const data = parseObject(row.data);
    if (data === null) {
      skipped += 1;
      continue;
    }
    const tokens = isObject(data.tokens) ? data.tokens : null;
    const cache = tokens !== null && isObject(tokens.cache) ? tokens.cache : {};
    steps.push({
      usage: tokens !== null,
      input: count(tokens?.input),
      cacheWrite: count(cache.write),
      cacheRead: count(cache.read),
      output: count(tokens?.output) + count(tokens?.reasoning),
    });
    const model = isObject(data.model) ? textOf(data.model.id) : null;
    if (model !== null) models.set(model, (models.get(model) ?? 0) + 1);
    if (typeof data.cost === 'number' && Number.isFinite(data.cost) && data.cost >= 0) {
      costUsd = (costUsd ?? 0) + data.cost;
    }
  }

  return { steps, models, costUsd, skipped };
}

/**
 * The session of one index entry, or null for a session with no step.
 *
 * "finalPromptTokens" is the prompt of the last step that holds a "tokens"
 * object, because a failed or an interrupted last request holds no prompt
 * size, and a zero would hide the size of the context. "created" is the
 * creation time of the session.
 *
 * @param {Entry} entry
 * @param {ReturnType<typeof tokenSteps>} parsed
 * @returns {Session | null}
 */
function sessionOf(entry, parsed) {
  const { steps } = parsed;
  if (steps.length === 0) return null;

  let promptTokens = 0;
  let cacheReadTokens = 0;
  let outputTokens = 0;
  let finalPromptTokens = 0;
  for (const step of steps) {
    const prompt = step.input + step.cacheWrite + step.cacheRead;
    promptTokens += prompt;
    cacheReadTokens += step.cacheRead;
    outputTokens += step.output;
    if (step.usage) finalPromptTokens = prompt;
  }

  return {
    id: entry.id,
    kind: entry.parent === null ? 'parent' : 'subagent',
    parent: entry.parent,
    model: mainModel(parsed.models),
    steps: steps.length,
    finalPromptTokens,
    promptTokens,
    cacheReadTokens,
    outputTokens,
    created: isoOf(entry.createdMs),
    costUsd: parsed.costUsd,
  };
}

/**
 * Whether one parent session sits inside the window. A session with no
 * "created" value, and a value that does not parse, stay in every window.
 *
 * @param {string | null | undefined} created
 * @param {number | null} cutoff The oldest millisecond of the window, or null.
 * @returns {boolean}
 */
function inWindow(created, cutoff) {
  if (cutoff === null) return true;
  if (typeof created !== 'string' || created === '') return true;
  const at = Date.parse(created);
  if (Number.isNaN(at)) return true;
  return at >= cutoff;
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// The two exported functions of the token mode
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * Whether this reader can run here. It reads one path, and it opens nothing.
 * A store with no file, an absent store, and a host with no node:sqlite each
 * give "ok: false" with the reason and the fix. A store that lacks the V2
 * tables still gives "ok: true", and read() names the gap in a note.
 *
 * @param {{ env?: Record<string, string | undefined> }} [ctx]
 * @returns {{ ok: true } | { ok: false, reason: string, fix: string }}
 */
export function available({ env = {} } = {}) {
  const state = storeState(env);
  if (state.problem !== null) return { ok: false, reason: state.problem.reason, fix: state.problem.fix };
  return { ok: true };
}

/**
 * The sessions of the project at projectRoot, and the notes of the run.
 *
 * The reader builds the session index, it keeps the sessions of the project,
 * it reads the assistant messages of each one time, it applies the window to
 * each parent, then it keeps every subagent of each kept parent, at every
 * depth. A subagent of a kept session stays, whatever its own creation time
 * holds. A subagent whose parent matches no kept session falls out, so every
 * parent name of the answer names a session of the answer.
 *
 * A message whose "data" holds no JSON object adds to one note. A store that
 * SQLite refuses, and a read that fails, give no session and one note. The
 * reader never throws. A call with a bad project root, and a call with no
 * argument, each give no session and one note.
 *
 * @param {{
 *   projectRoot?: string,
 *   days?: number | null,
 *   env?: Record<string, string | undefined>,
 * }} [ctx]
 * @returns {{ sessions: Session[], notes: string[] }}
 */
export function read({ projectRoot, days = null, env = {} } = {}) {
  if (typeof projectRoot !== 'string' || projectRoot.trim() === '') {
    return {
      sessions: [],
      notes: ['The caller named no project root, so the reader read no session of OpenCode.'],
    };
  }

  const state = storeState(env);
  if (state.problem !== null) {
    return { sessions: [], notes: [`${state.problem.reason} ${state.problem.fix}`] };
  }
  const file = /** @type {string} */ (state.file);
  const db = openStore(file);
  if (db === null) return { sessions: [], notes: [unreadNote(file)] };

  /** @type {Session[]} */
  const sessions = [];
  /** @type {string[]} */
  const notes = [];
  let skipped = 0;

  try {
    const missing = missingTables(db);
    if (missing.length > 0) return { sessions, notes: [tablesNote(file, missing)] };

    const index = sessionIndex(db);
    skipped += index.skipped;
    const roots = projectRoots(projectRoot);
    const matched = projectSessions(index.sessions, roots);

    if (matched.length === 0) {
      notes.push(
        'No session of OpenCode matches this project. ' +
          `The reader looked for the directory "${roots[0]}" in "${file}".`
      );
    }

    /** @type {Session[]} */
    const parents = [];
    /** @type {Session[]} */
    const subagents = [];
    /** @type {Map<string, number[]>} The positions in "subagents" of the subagents of each parent id. */
    const children = new Map();
    const statement = db.prepare(STEPS_SQL);
    for (const entry of matched) {
      const parsed = tokenSteps(statement, entry.id);
      skipped += parsed.skipped;
      const session = sessionOf(entry, parsed);
      if (session === null) continue;
      // A session with no parent is a parent: sessionOf() sets "kind" from the same field.
      if (session.parent === null) parents.push(session);
      else pushTo(children, session.parent, subagents.push(session) - 1);
    }

    const cutoff =
      typeof days === 'number' && Number.isFinite(days) && days > 0
        ? Date.now() - days * DAY_MS
        : null;

    // Each kept parent brings its subagents at every depth, through subagents
    // that hold a step, so a parent comes before its own subagents. The map
    // finds them, so the walks read each subagent one time in all.
    /** @type {Set<number>} The positions of the subagents that the answer already holds. */
    const held = new Set();
    for (const parent of parents) {
      if (!inWindow(parent.created, cutoff)) continue;
      sessions.push(parent);
      for (const subagent of descendants(subagents, children, parent.id, held)) sessions.push(subagent);
    }
  } catch {
    return { sessions: [], notes: [...notes, unreadNote(file)] };
  } finally {
    closeStore(db);
  }

  if (skipped > 0) notes.push(skippedNote(skipped));
  return { sessions, notes };
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// The transcript mode: the shapes and the small helpers
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * @typedef {import('./index.js').RawStep} RawStep
 * @typedef {import('./index.js').RawTranscript} RawTranscript
 */

/**
 * The step kind of each OpenCode tool (section 5.9 rule 6). "webfetch" and
 * "websearch" give "search", because the kinds table holds no fetch kind.
 * "bash" and "task" are the names of OpenCode 1, which a migrated session can
 * hold. Every other tool gives "other", for example "todowrite", "skill",
 * and "execute".
 */
const TOOL_KINDS = new Map([
  ['question', 'ask'],
  ['read', 'read'],
  ['write', 'write'],
  ['edit', 'edit'],
  ['patch', 'edit'],
  ['shell', 'shell'],
  ['bash', 'shell'],
  ['grep', 'search'],
  ['glob', 'search'],
  ['webfetch', 'search'],
  ['websearch', 'search'],
  ['subagent', 'delegate'],
  ['task', 'delegate'],
]);

/** The longest text of an "other" step, in characters. */
const OTHER_LIMIT = 120;

/** The mark at the end of a cut text. */
const CUT_MARK = '...';

/** The error of a failed tool result that holds no text. */
const EMPTY_ERROR = '(no text)';

/** The most ids that the note of an ambiguous id lists. */
const MAX_LISTED = 5;

/** One file line of a patch text: "*** Add File: <path>", "*** Update File: <path>", or "*** Delete File: <path>". */
const PATCH_FILE = /^\*\*\* (?:Add|Update|Delete) File: (.+?)\s*$/gm;

/**
 * Cut one text to a limit. A cut ends with "...", and it keeps a surrogate
 * pair whole.
 *
 * @param {string} text
 * @param {number} limit
 * @returns {string}
 */
function clip(text, limit) {
  if (text.length <= limit) return text;
  let end = limit - CUT_MARK.length;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return `${text.slice(0, end)}${CUT_MARK}`;
}

/**
 * One whole number of a tool input, or null. A number in a text counts too.
 *
 * @param {unknown} value
 * @returns {number | null}
 */
function wholeNumber(value) {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number) ? Math.trunc(number) : null;
}

/**
 * The line range of a "read" input: "lines 10-14", or "from line 40" with no
 * "limit". "offset" names the first line. An input with no "offset" and no
 * "limit" gives an empty text.
 *
 * @param {Record<string, unknown>} input
 * @returns {string}
 */
function lineRange(input) {
  const offset = wholeNumber(input.offset);
  const limit = wholeNumber(input.limit);
  if (offset === null && limit === null) return '';
  const start = offset !== null && offset > 0 ? offset : 1;
  if (limit === null || limit <= 0) return `from line ${start}`;
  return `lines ${start}-${start + limit - 1}`;
}

/**
 * The file of a "read", a "write", or an "edit" input. OpenCode 2 names it
 * "path", and OpenCode 1 named it "filePath".
 *
 * @param {Record<string, unknown>} input
 * @returns {string | null}
 */
function fileOf(input) {
  return textOf(input.path) ?? textOf(input.filePath) ?? textOf(input.file_path);
}

/**
 * The files of a patch text, in patch order, each one time.
 *
 * @param {string} text
 * @returns {string[]}
 */
function patchFiles(text) {
  /** @type {string[]} */
  const files = [];
  for (const match of text.matchAll(PATCH_FILE)) {
    if (!files.includes(match[1])) files.push(match[1]);
  }
  return files;
}

/**
 * The text of a tool result: a string, or the "text" items of a list, joined
 * with a line break. Every other item gives no text.
 *
 * @param {unknown} content The "state.content" value of a tool part.
 * @returns {string}
 */
function contentText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((item) => isObject(item) && item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('\n');
}

/**
 * The input of one tool part as an object. A part that still streams holds
 * the input as raw JSON text, and a text that holds no JSON object gives an
 * empty object.
 *
 * @param {unknown} value The "state.input" value of a tool part.
 * @returns {Record<string, any>}
 */
function inputOf(value) {
  if (isObject(value)) return value;
  return parseObject(value) ?? {};
}

/**
 * The error of one tool part, or null.
 *
 * A part with the status "error" failed, and "state.error.message" holds the
 * reason. OpenCode 1 recorded the exit code of a shell call in
 * "state.metadata.exit" with the status "completed", so a shell part with an
 * exit code other than 0 failed too, and its error is the output text.
 *
 * @param {Record<string, any>} state The "state" value of a tool part.
 * @param {RawStep['kind']} kind
 * @returns {string | null}
 */
function errorOf(state, kind) {
  if (state.status === 'error') {
    const error = state.error;
    const message = typeof error === 'string' ? error : isObject(error) ? error.message : null;
    return typeof message === 'string' && message.trim() !== '' ? message : EMPTY_ERROR;
  }
  if (kind === 'shell' && isObject(state.metadata)) {
    const exit = state.metadata.exit;
    if (typeof exit === 'number' && exit !== 0) {
      const output = contentText(state.content);
      return output.trim() === '' ? EMPTY_ERROR : output;
    }
  }
  return null;
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// The transcript mode: the step parser of one session
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * One step of one tool part, per the kinds table.
 *
 * The text of an "ask" step holds the answer of the user once the part
 * completed, and the first question before. A "patch" step names the first
 * file of the patch, and its text names every other file. A "search" step
 * holds the pattern, the query, or the URL, and " in <path>" when the input
 * holds a path. A "delegate" step holds "<agent>: <description> -> <child
 * id>", and the child id is "state.metadata.sessionID", the session of the
 * subagent. An "other" step holds the tool input as JSON, cut to 120
 * characters.
 *
 * @param {Record<string, any>} data The "data" of a tool part.
 * @param {string | null} at
 * @returns {RawStep}
 */
function toolStep(data, at) {
  const tool = textOf(data.name);
  const kind = /** @type {RawStep['kind']} */ ((tool !== null && TOOL_KINDS.get(tool)) || 'other');
  /** @type {Record<string, any>} */
  const state = isObject(data.state) ? data.state : {};
  const input = inputOf(state.input);
  /** @type {string | null} */
  let file = null;
  let text = '';

  switch (kind) {
    case 'ask': {
      const first = Array.isArray(input.questions) ? input.questions[0] : null;
      text = isObject(first) && typeof first.question === 'string' ? first.question : '';
      const answer = state.status === 'completed' ? contentText(state.content) : '';
      if (answer.trim() !== '') text = answer;
      break;
    }
    case 'read':
      file = fileOf(input);
      text = lineRange(input);
      break;
    case 'write':
      file = fileOf(input);
      break;
    case 'edit': {
      const patch = textOf(input.patchText) ?? textOf(input.patch);
      const files = patch === null ? [] : patchFiles(patch);
      file = files[0] ?? fileOf(input);
      if (files.length > 1) text = `also ${files.slice(1).join(', ')}`;
      break;
    }
    case 'shell':
      text = typeof input.command === 'string' ? input.command : '';
      break;
    case 'search': {
      const subject = textOf(input.pattern) ?? textOf(input.query) ?? textOf(input.url) ?? '';
      const where = textOf(input.path);
      text = where === null ? subject : `${subject} in ${where}`;
      break;
    }
    case 'delegate': {
      text = [textOf(input.agent) ?? textOf(input.subagent_type), textOf(input.description)]
        .filter((part) => part !== null)
        .join(': ');
      const metadata = isObject(state.metadata) ? state.metadata : {};
      const child = textOf(metadata.sessionID) ?? textOf(metadata.sessionId) ?? textOf(input.sessionID);
      if (child !== null) text = text === '' ? `-> ${child}` : `${text} -> ${child}`;
      break;
    }
    default: {
      const shown = typeof state.input === 'string' ? parseObject(state.input) ?? state.input : state.input;
      if (shown !== undefined && shown !== '') {
        text = clip(typeof shown === 'string' ? shown : JSON.stringify(shown), OTHER_LIMIT);
      }
    }
  }

  return { at, kind, tool, file, text, error: errorOf(state, kind) };
}

/**
 * The raw steps of one session in message order, and the count of the rows
 * that do not parse.
 *
 * A "user" message gives one "user" step with its "text". The first message
 * of a subagent session is the task of its parent, so the task of a subagent
 * reads like the first user message of a session. Each tool part of an
 * "assistant" message gives one step, and a "text" part and a "reasoning"
 * part give no step. A "synthetic" message, the report of a subagent to its
 * parent, gives no step, because the kinds table holds no kind for it, and
 * neither does any other message type. "at" is the creation time of the
 * part, or of the message.
 *
 * @param {any} statement The prepared TRANSCRIPT_SQL query.
 * @param {string} id The session id.
 * @returns {{ steps: RawStep[], skipped: number }}
 */
function parseSteps(statement, id) {
  /** @type {RawStep[]} */
  const steps = [];
  /** @type {Set<unknown>} The user messages that gave their step. */
  const seen = new Set();
  let skipped = 0;

  for (const row of statement.all(id)) {
    if (row.message_type === 'user') {
      if (seen.has(row.message_id)) continue;
      seen.add(row.message_id);
      const data = parseObject(row.message_data);
      if (data === null) {
        skipped += 1;
        continue;
      }
      const text = typeof data.text === 'string' ? data.text : '';
      if (text.trim() !== '') {
        steps.push({ at: isoOf(row.message_time), kind: 'user', tool: null, file: null, text, error: null });
      }
    } else if (row.part_data !== null && row.part_data !== undefined) {
      const data = parseObject(row.part_data);
      if (data === null) {
        skipped += 1;
        continue;
      }
      steps.push(toolStep(data, isoOf(row.part_time) ?? isoOf(row.message_time)));
    }
  }

  return { steps, skipped };
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// The transcript mode: the session pick
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * The last write of each session, in milliseconds, or null for a session
 * with no write time. The answer of each id is kept, so a session costs one
 * query.
 *
 * @param {any} db
 * @returns {(id: string) => number | null}
 */
function lastWrites(db) {
  const statement = db.prepare(LAST_WRITE_SQL);
  /** @type {Map<string, number | null>} */
  const known = new Map();
  return (id) => {
    if (!known.has(id)) {
      const row = statement.get(id, id, id);
      const at = timeOf(row ? row.last_write : null);
      known.set(id, at !== null && at > 0 ? at : null);
    }
    return /** @type {number | null} */ (known.get(id));
  };
}

/**
 * The session with the newest write. A session with no write time sorts
 * before every time, and the first session wins a tie.
 *
 * @param {Entry[]} entries
 * @param {(id: string) => number | null} lastWrite
 * @returns {Entry | null}
 */
function newest(entries, lastWrite) {
  /** @type {Entry | null} */
  let best = null;
  let bestAt = -Infinity;
  for (const entry of entries) {
    const at = lastWrite(entry.id) ?? -Infinity;
    if (best === null || at > bestAt) {
      best = entry;
      bestAt = at;
    }
  }
  return best;
}

/**
 * The id of the OpenCode session that runs this command, or null. The value
 * arrives through the "env" argument of the contract, as XDG_DATA_HOME does,
 * and never through process.env.
 *
 * @param {Record<string, string | undefined>} env The environment of the caller.
 * @returns {string | null}
 */
function runningId(env) {
  const value = env.OPENCODE_SESSION_ID;
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/**
 * The top-level session of the run that runs this command, or null.
 *
 * The walk starts at the session whose id equals OPENCODE_SESSION_ID. The
 * match is exact, never a prefix. The walk then follows the parent of each
 * session to the one that names no parent, so the shell of a subagent names
 * the run of its parent. An absent variable, a variable that names no
 * session of this project, a parent that names no session of this project,
 * and a loop of parent names each give null.
 *
 * @param {Map<string, Entry>} byId The sessions of the project, by id.
 * @param {Record<string, string | undefined>} env
 * @returns {Entry | null}
 */
function runningSession(byId, env) {
  const value = runningId(env);
  if (value === null) return null;

  /** @type {Set<Entry>} */
  const seen = new Set();
  let entry = byId.get(value) ?? null;

  while (entry !== null && entry.parent !== null) {
    if (seen.has(entry)) return null;
    seen.add(entry);
    entry = byId.get(entry.parent) ?? null;
  }
  return entry;
}

/**
 * The session that one id names. An exact id wins. A text that equals no id
 * matches as a prefix when exactly one id starts with it. Two or more ids
 * give no session, and the note lists up to five of them, newest write
 * first. OpenCode ids of one hour share a long prefix, so the match always
 * compares the whole id.
 *
 * @param {Entry[]} matched
 * @param {Map<string, Entry>} byId The sessions of "matched", by id.
 * @param {string} wanted
 * @param {(id: string) => number | null} lastWrite
 * @returns {{ entry: Entry | null, note: string | null }}
 */
function findSession(matched, byId, wanted, lastWrite) {
  const exact = byId.get(wanted);
  if (exact !== undefined) return { entry: exact, note: null };

  const matches = matched.filter((entry) => entry.id.startsWith(wanted));
  if (matches.length === 0) return { entry: null, note: null };
  if (matches.length === 1) return { entry: matches[0], note: null };

  const listed = [...matches]
    .sort((a, b) => {
      const left = lastWrite(a.id) ?? -Infinity;
      const right = lastWrite(b.id) ?? -Infinity;
      if (left !== right) return right > left ? 1 : -1;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    })
    .slice(0, MAX_LISTED)
    .map((entry) => entry.id);
  return {
    entry: null,
    note: `The id "${wanted}" matches more than one session: ${listed.join(', ')}.`,
  };
}

/**
 * The subagents of one session, at every depth, in the order of the walk of
 * read(): by pass, then in creation order. The chosen session starts in
 * "held", so a loop of parent names never adds it again.
 *
 * @param {Entry} chosen
 * @param {Entry[]} matched
 * @returns {Entry[]}
 */
function subagentsOf(chosen, matched) {
  return descendants(matched, childPositions(matched), chosen.id, new Set([matched.indexOf(chosen)]));
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// The transcript mode: the exported function
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * The raw steps of one session of the project at projectRoot, with the steps
 * of its subagents, and the notes of the run.
 *
 * With no id, the reader picks the run that runs the command: the session of
 * the OPENCODE_SESSION_ID of "env", or the one that its parent names, up to
 * the session that names no parent. When "env" holds no such variable, or
 * the variable names no session of this project, the reader picks the
 * top-level session of the project with the newest write. With an id, the
 * variable changes nothing, and the reader picks the session whose id equals
 * the text, or the one session whose id starts with it. A session brings
 * each subagent at every depth.
 *
 * Only the pick through OPENCODE_SESSION_ID sets "current: true" on the
 * answer. A newest-write pick and an id pick hold no "current" field.
 * "created" is the creation time of the session, and "writtenAt" is its last
 * write: the newest "time_updated" of the session, its messages, and its
 * parts.
 *
 * The function reads the store and writes nothing. It never throws. A store
 * that available() reports, for example an absent store, gives no transcript
 * and no note, because the core prints the line of the reader that cannot
 * run. A store that SQLite refuses, and a read that fails, give one note. A
 * row that does not parse adds to one note. A run with no match adds no
 * note, because the core prints the line of that state.
 *
 * @param {{
 *   projectRoot?: string,
 *   sessionId?: string | null,
 *   env?: Record<string, string | undefined>,
 * }} [ctx]
 * @returns {{ transcript: RawTranscript | null, notes: string[] }}
 */
export function transcript({ projectRoot, sessionId: wanted = null, env = {} } = {}) {
  if (typeof projectRoot !== 'string' || projectRoot.trim() === '') {
    return {
      transcript: null,
      notes: ['The caller named no project root, so the reader read no session of OpenCode.'],
    };
  }

  const id = typeof wanted === 'string' && wanted.trim() !== '' ? wanted.trim() : null;
  const state = storeState(env);
  if (state.problem !== null) return { transcript: null, notes: [] };
  const file = /** @type {string} */ (state.file);
  const db = openStore(file);
  if (db === null) return { transcript: null, notes: [unreadNote(file)] };

  /** @type {string[]} */
  const notes = [];
  /** @type {RawTranscript | null} */
  let result = null;
  let skipped = 0;

  try {
    const missing = missingTables(db);
    if (missing.length > 0) return { transcript: null, notes: [tablesNote(file, missing)] };

    const index = sessionIndex(db);
    skipped += index.skipped;
    const matched = projectSessions(index.sessions, projectRoots(projectRoot));
    // Only a session of this project can be picked, so the lookups use this map and never the whole index.
    /** @type {Map<string, Entry>} */
    const byId = new Map(matched.map((entry) => [entry.id, entry]));
    const lastWrite = lastWrites(db);

    /** @type {Entry | null} */
    let chosen = null;
    // True only when the pick with no id used OPENCODE_SESSION_ID.
    let current = false;
    if (id === null) {
      const running = runningSession(byId, env);
      current = running !== null;
      chosen = running ?? newest(matched.filter((entry) => entry.parent === null), lastWrite);
    } else {
      const found = findSession(matched, byId, id, lastWrite);
      if (found.note !== null) notes.push(found.note);
      chosen = found.entry;
    }

    if (chosen !== null) {
      const statement = db.prepare(TRANSCRIPT_SQL);
      const named = parseSteps(statement, chosen.id);
      skipped += named.skipped;
      const agents = [{ id: chosen.id, steps: named.steps }];
      for (const sub of subagentsOf(chosen, matched)) {
        const parsed = parseSteps(statement, sub.id);
        skipped += parsed.skipped;
        agents.push({ id: sub.id, steps: parsed.steps });
      }

      result = {
        id: chosen.id,
        kind: chosen.parent === null ? 'parent' : 'subagent',
        parent: chosen.parent,
        created: isoOf(chosen.createdMs),
        writtenAt: isoOf(lastWrite(chosen.id)),
        agents,
      };
      if (current) result.current = true;
    }
  } catch {
    return { transcript: null, notes: [...notes, unreadNote(file)] };
  } finally {
    closeStore(db);
  }

  if (skipped > 0) notes.push(skippedNote(skipped));
  return { transcript: result, notes };
}

/** @type {import('./index.js').Reader} */
export const opencode = {
  id: 'opencode',
  available,
  read,
  transcript,
};

export default opencode;

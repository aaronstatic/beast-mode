// installer/lib/orca/opencode.js
//
// The child-activity fact of an idle OpenCode stage tab (fix 2, the OpenCode
// half). OpenCode starts a subagent with its `subagent` tool, which returns
// at once with the session id of the child (live check L4). The worker then
// ends its turn and waits until the subagent reports, and Orca reports that
// turn end to the coordinator as an escalation, the same as a dsh tab.
// Before rule A4 sends the resume text to an idle OpenCode tab, `next` reads
// this fact: a subagent session of the tab that is busy now with a write in
// the last hour, or that wrote in the last ten minutes, means that the tab
// waits on its own subagent.
//
// The fact opens the OpenCode store read-only through node:sqlite. File
// times cannot tell which session wrote (task 5.1): the write-ahead log
// moves on catalog refreshes and on the writes of other projects, and the
// main file moves on checkpoints only. The fact starts no child process and
// writes no row. The facts of OpenCode 2.4.3 (measured):
//
// - The store is `$OPENCODE_DB` when it is not empty (an absolute path, or a
//   path relative to the data folder; ":memory:" names no file), else
//   `opencode.db` in the data folder. The data folder is `opencode` under
//   `$XDG_DATA_HOME` when it is not empty, else under `~/.local/share`
//   (section 5.9 rule 1). A build of some release channels names its store
//   `opencode-<channel>.db`, and no file shows the channel, so the "no store"
//   line tells the user to set OPENCODE_DB. The token reader
//   installer/readers/opencode.js holds this rule, the node:sqlite load, and
//   its seam, and this module imports them, so the rule lives in one module.
//   Only the env argument names the store, so a test env reaches no real
//   store.
// - `session_v2` holds one row per session. `parent_id` is null on a
//   top-level session. `directory` is the absolute workspace, and a child
//   carries the directory of its parent. Every time is epoch milliseconds.
//   A session is busy now when `time_busy` is later than `time_idle`. A
//   process that dies in a turn never clears that flag, so a busy flag
//   counts only while the last write of the session is at most 60 minutes
//   old (OPENCODE_CHILD_BUSY_MAX_MS). An older one is stale: a flag that
//   never clears would hold the run with no send for ever.
// - `session_message` and `session_part` hold the messages and the parts of
//   each session, by `session_id`. The last write of a session is the
//   newest `time_updated` of the session, its messages, and its parts.
// - Orca opens each stage tab in a worktree, so the newest top-level session
//   of that worktree is the session of the tab once it started after the
//   tab did.
// - A shell call of OpenCode carries `OPENCODE_SESSION_ID`, the session of
//   the agent that calls. A coordinator on OpenCode therefore skips its own
//   session.
//
// BEAST_MODE_SQLITE "none" skips node:sqlite: the test seam of a host that
// holds no such module (Node.js before 22.13). Every fault of the read, and
// such a host, gives "not active" with one detail line, so the run keeps the
// resume send of rule A4.

import fs from 'node:fs';

import { MEMORY_STORE, STORE_CHANNEL_HINT, loadSqlite, resolveOpenCodeStore, sqliteOff } from '../../readers/opencode.js';

/** A subagent that wrote in this window counts as active: 10 minutes, the dsh window. */
export const OPENCODE_CHILD_ACTIVE_MS = 10 * 60 * 1000;

/** A busy subagent counts as active only while its last write is at most this old: 60 minutes. An older busy flag is stale. */
export const OPENCODE_CHILD_BUSY_MAX_MS = 60 * 60 * 1000;

/** The most subagents that one read follows, so a huge tree cannot stall `next`. */
const MAX_CHILDREN = 500;

/** The deepest subagent level that one read follows: a child of a child of a child. */
const MAX_DEPTH = 3;

/** The slack between the start time of the record and the start of the session of the tab. */
const START_SLACK_MS = 2000;

/** The latest time that a Date can hold, so a broken time never throws in toISOString(). */
const MAX_DATE_MS = 8.64e15;

/** The fix of a host with no node:sqlite. */
const FIX_SQLITE = 'Run Node.js 22.13 or later, which holds node:sqlite, to read it.';

/**
 * @typedef {import('../../readers/opencode.js').OpenCodeStoreSource} OpenCodeStoreSource Where the path of the store came from.
 */

/**
 * @typedef {Object} OpenCodeChildFact The child-activity fact of one idle OpenCode tab.
 * @property {boolean} active A subagent session of the tab is busy now with a write in the last
 *   OPENCODE_CHILD_BUSY_MAX_MS, or wrote in the last OPENCODE_CHILD_ACTIVE_MS.
 * @property {string | null} store The store, null when none could be named.
 * @property {OpenCodeStoreSource | null} source Where the path of the store came from.
 * @property {string | null} session The session of the tab, null when none was found.
 * @property {number} children The subagent sessions of the tab, at every level the read follows.
 * @property {number} recent The subagent sessions that count as active.
 * @property {number} busy The subagent sessions that are busy now, with a write in the last OPENCODE_CHILD_BUSY_MAX_MS.
 * @property {number} stale The subagent sessions that read busy with no write in the last OPENCODE_CHILD_BUSY_MAX_MS:
 *   a stale busy flag, which does not count.
 * @property {string | null} newestAt The newest write of a subagent session, as an ISO time.
 * @property {string[]} detail
 */

/**
 * @param {unknown} value
 * @returns {value is Record<string, any>}
 */
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * @param {unknown} value
 * @returns {value is number}
 */
function isTime(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * @param {number} count
 * @param {string} noun
 * @returns {string}
 */
function countText(count, noun) {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/**
 * @param {unknown} err
 * @returns {string}
 */
function messageOf(err) {
  return err instanceof Error ? err.message : String(err);
}

/**
 * The fact query of task 5.1 for `count` workspace paths. The parameters
 * are the paths, the earliest start of the session of the tab, and the
 * session to skip. The first row (depth 0) is the session of the tab: the
 * newest top-level session of the workspace that started at or after the
 * earliest start, other than the skipped one. The other rows are its
 * subagent sessions to MAX_DEPTH levels, in the order of the recursion
 * (breadth first), which stops after MAX_CHILDREN of them. Each subagent row
 * carries `busy` (1 when `time_busy` is later than `time_idle`) and
 * `last_write`, the newest `time_updated` of the session, its messages, and
 * its parts. The row of the tab reads neither.
 *
 * @param {number} count
 * @returns {string}
 */
function factQuery(count) {
  return [
    'WITH RECURSIVE',
    '  top(id) AS (SELECT id FROM session_v2',
    `    WHERE directory IN (${new Array(count).fill('?').join(', ')}) AND parent_id IS NULL AND time_created >= ? AND id <> ?`,
    '    ORDER BY time_created DESC, id DESC LIMIT 1),',
    '  tree(id, depth) AS (SELECT id, 0 FROM top',
    '    UNION ALL SELECT s.id, tree.depth + 1 FROM session_v2 s JOIN tree ON s.parent_id = tree.id',
    `    WHERE tree.depth < ${MAX_DEPTH} LIMIT ${MAX_CHILDREN + 1})`,
    'SELECT s.id, s.directory, tree.depth,',
    '  CASE WHEN tree.depth = 0 THEN 0 ELSE COALESCE(s.time_busy > COALESCE(s.time_idle, 0), 0) END AS busy,',
    '  CASE WHEN tree.depth = 0 THEN NULL ELSE MAX(COALESCE(s.time_updated, 0),',
    '    COALESCE((SELECT MAX(m.time_updated) FROM session_message m WHERE m.session_id = s.id), 0),',
    '    COALESCE((SELECT MAX(p.time_updated) FROM session_part p WHERE p.session_id = s.id), 0)) END AS last_write',
    'FROM tree JOIN session_v2 s ON s.id = tree.id',
    'ORDER BY tree.depth, s.time_created, s.id',
  ].join('\n');
}

/**
 * Read the child-activity fact of one tab from the OpenCode store, opened
 * read-only. The session of the tab is the newest top-level session of one
 * of `workspaces` that started at or after `startedAt` (less 2 s of slack).
 * Each subagent session of it, to MAX_DEPTH levels, is a child. A child that
 * wrote in the last OPENCODE_CHILD_ACTIVE_MS makes the fact active, and so
 * does a child that is busy now with a write in the last
 * OPENCODE_CHILD_BUSY_MAX_MS. A busy child with no write in that time has a
 * stale busy flag: it does not count, and it adds one detail line. The
 * session of `exclude` (the coordinator on OpenCode) never counts as the tab. No start time, no node:sqlite, no store, and a store
 * that cannot be read each give "not active" with one detail line.
 *
 * @param {{ file: string, source?: OpenCodeStoreSource | null, workspaces: string[], startedAt: unknown, now: Date,
 *   exclude?: unknown }} opts
 * @returns {OpenCodeChildFact}
 */
export function readOpenCodeChild({ file, source = null, workspaces, startedAt, now, exclude = null }) {
  const nowMs = now.getTime();
  const start = typeof startedAt === 'string' ? Date.parse(startedAt) : Number.NaN;
  const base = { active: false, store: file, source, session: null, children: 0, recent: 0, busy: 0, stale: 0, newestAt: null };
  if (!Number.isFinite(start)) {
    return { ...base, detail: ['opencode: the run record holds no start time of the tab, so no subagent can be told apart.'] };
  }
  const sqlite = loadSqlite();
  if (sqlite === null) {
    return { ...base, detail: [`opencode: this Node.js holds no node:sqlite module, so the fact read no store. ${FIX_SQLITE}`] };
  }
  if (!fs.existsSync(file)) {
    // A store that OPENCODE_DB names takes no channel name, so only another source adds the hint.
    const hint = source === 'OPENCODE_DB' ? '' : ` ${STORE_CHANNEL_HINT}`;
    return { ...base, detail: [`opencode: no store at ${file}.${hint}`] };
  }

  const paths = [...new Set(workspaces.filter((dir) => typeof dir === 'string' && dir.length > 0))];
  /** @type {unknown} */
  let rows = [];
  /** @type {any} */
  let db = null;
  try {
    db = new sqlite.DatabaseSync(file, { readOnly: true });
    rows = db.prepare(factQuery(paths.length)).all(...paths, start - START_SLACK_MS, typeof exclude === 'string' ? exclude : '');
  } catch (err) {
    return { ...base, detail: [`opencode: the store read failed: ${messageOf(err)} (${file}).`] };
  } finally {
    if (db !== null) {
      try {
        db.close();
      } catch {
        // The store is closed already, and the read holds its rows.
      }
    }
  }

  const list = Array.isArray(rows) ? rows.filter(isPlainObject) : [];
  const storeLine = `opencode: the store is ${file}${source ? ` (${source})` : ''}.`;
  const tab = list.find((row) => row.depth === 0 && typeof row.id === 'string');
  if (!tab) {
    return { ...base, detail: [`opencode: no session of the tab started after the tab in ${paths.join(', ')}.`, storeLine] };
  }

  const seen = new Set([tab.id]);
  const children = list
    .filter((row) => {
      if (row.depth === 0 || typeof row.id !== 'string' || seen.has(row.id)) return false;
      seen.add(row.id);
      return true;
    })
    .slice(0, MAX_CHILDREN);
  const wroteWithin = (/** @type {Record<string, any>} */ row, /** @type {number} */ window) =>
    isTime(row.last_write) && nowMs - row.last_write <= window;
  // A busy flag counts only with a write in the last OPENCODE_CHILD_BUSY_MAX_MS (risk R1: a flag that never clears).
  const counts = (/** @type {Record<string, any>} */ row) => row.busy === 1 && wroteWithin(row, OPENCODE_CHILD_BUSY_MAX_MS);
  const busy = children.filter(counts);
  const stale = children.filter((row) => row.busy === 1 && !counts(row));
  const recent = children.filter((row) => counts(row) || wroteWithin(row, OPENCODE_CHILD_ACTIVE_MS));
  // The children that count through a write in the last OPENCODE_CHILD_ACTIVE_MS only. With "busy", they make up "recent".
  const wrote = recent.filter((row) => !counts(row));
  const newestOf = (/** @type {Record<string, any>[]} */ rows) =>
    rows.map((row) => row.last_write).filter(isTime).reduce((max, at) => Math.max(max, at), Number.NEGATIVE_INFINITY);
  const newest = newestOf(children);
  const known = Number.isFinite(newest) && Math.abs(newest) <= MAX_DATE_MS;

  /** @type {string[]} */
  const detail = [];
  if (recent.length > 0) {
    // The line names each reason apart. A busy child counts with a write up to 60 minutes old, so it never
    // reads as a write in the last 10 minutes.
    /** @type {string[]} */
    const reasons = [];
    if (busy.length > 0) {
      reasons.push(`${countText(busy.length, 'subagent')} of the tab ${busy.length === 1 ? 'is' : 'are'} busy now (with a write in the last 60 minutes)`);
    }
    if (wrote.length > 0) {
      reasons.push(`${busy.length > 0 ? countText(wrote.length, 'other') : `${countText(wrote.length, 'subagent')} of the tab`} wrote in the last 10 minutes`);
    }
    const newestNote = known ? `, the newest write ${Math.max(0, Math.round((nowMs - newest) / 1000))} s ago` : '';
    detail.push(`opencode: ${reasons.join(' and ')}${newestNote}.`);
  } else {
    detail.push(`opencode: no subagent of the tab is busy or wrote in the last 10 minutes (${countText(children.length, 'subagent')} in all).`);
  }
  if (stale.length > 0) {
    const newestStale = newestOf(stale);
    const age = Number.isFinite(newestStale) ? ` (the newest ${Math.floor((nowMs - newestStale) / 60000)} min ago)` : '';
    const one = stale.length === 1;
    detail.push(
      `opencode: ${countText(stale.length, 'subagent')} of the tab ${one ? 'reads' : 'read'} busy with no write in the last 60 minutes${age}, so ${one ? 'its busy flag is' : 'their busy flags are'} stale.`
    );
  }
  detail.push(`opencode: the session of the tab is ${tab.id} (${typeof tab.directory === 'string' ? tab.directory : paths.join(', ')}).`, storeLine);
  return {
    ...base,
    active: recent.length > 0,
    session: tab.id,
    children: children.length,
    recent: recent.length,
    busy: busy.length,
    stale: stale.length,
    newestAt: known ? new Date(newest).toISOString() : null,
    detail,
  };
}

/**
 * @param {string} dir
 * @returns {string | null} The real path of a folder, null when it cannot be resolved.
 */
function realOf(dir) {
  try {
    return fs.realpathSync(dir);
  } catch {
    return null;
  }
}

/**
 * The child-activity fact of one idle OpenCode tab: the store of the
 * environment, then the session of the workspace of the tab (the path as
 * Orca names it, and its real path). Never throws: a fault gives "not
 * active" with one detail line, so the run keeps the resume send of rule A4.
 *
 * @param {{ env: Record<string, string | undefined>, now: Date, active: Record<string, any>, workspace: string }} opts
 * @returns {OpenCodeChildFact}
 */
export function opencodeChildFact({ env, now, active, workspace }) {
  try {
    const found = resolveOpenCodeStore(env);
    const base = { active: false, store: found.file, source: found.source, session: null, children: 0, recent: 0, busy: 0, stale: 0, newestAt: null };
    if (found.file === null) {
      return { ...base, detail: [`opencode: OPENCODE_DB names a store in memory ("${MEMORY_STORE}"), which no other process can read.`] };
    }
    if (sqliteOff(env)) {
      return { ...base, detail: [`opencode: BEAST_MODE_SQLITE holds "none", so the fact read no store at ${found.file}.`] };
    }
    const real = realOf(workspace);
    return readOpenCodeChild({
      file: found.file,
      source: found.source,
      workspaces: real && real !== workspace ? [workspace, real] : [workspace],
      startedAt: active.startedAt,
      now,
      exclude: env.OPENCODE_SESSION_ID ?? null,
    });
  } catch (err) {
    return {
      active: false,
      store: null,
      source: null,
      session: null,
      children: 0,
      recent: 0,
      busy: 0,
      stale: 0,
      newestAt: null,
      detail: [`opencode: the session read failed: ${messageOf(err)}`],
    };
  }
}

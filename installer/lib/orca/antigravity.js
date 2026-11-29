// installer/lib/orca/antigravity.js
//
// The child-activity fact of an idle Antigravity stage tab (fix 2, the
// Antigravity half). The Antigravity CLI (`agy`) starts a subagent with
// `invoke_subagent`, which returns at once. The worker then ends its turn
// and waits until the subagent sends its result as a message, and Orca
// reports that turn end to the coordinator as an escalation, the same as a
// dsh tab. Before rule A4 sends the resume text to an idle Antigravity tab,
// `next` reads this fact: a subagent of the tab that wrote in the last ten
// minutes means that the tab waits on its own subagent.
//
// The fact reads the Antigravity data folder with `fs` only. It starts no
// child process and opens no database. The facts of agy 1.5.18 (measured):
//
// - The data folder is `$ANTIGRAVITY_APP_DATA_DIR` when it is not blank,
//   else `~/.gemini/antigravity-cli`. agy exports the variable into every
//   shell command that it runs.
// - Each conversation has one folder, `brain/<conversationId>/`. Its log
//   is `.system_generated/logs/transcript_full.jsonl`, one JSON record per
//   step, and the first record carries `created_at`.
// - A parent names each subagent that it started in
//   `.system_generated/subagents/<childConversationId>.json`. The `state`
//   of that file stays `SUBAGENT_STATE_ALIVE` after the child answers, so
//   the fact reads the time of the child log instead.
// - `cache/last_conversations.json` maps each workspace path to the newest
//   top-level conversation of that workspace. A subagent never takes that
//   slot. Orca opens each stage tab in its own worktree, so the entry of
//   the worktree is the conversation of the tab once it started after the
//   tab did.
// - A shell call of agy carries `ANTIGRAVITY_CONVERSATION_ID`, the
//   conversation of the agent that calls. A coordinator on Antigravity
//   therefore skips its own conversation.
//
// Every fault of the read gives "not active", so the run keeps the resume
// send of rule A4.

import fs from 'node:fs';
import path from 'node:path';

import { userHome } from './dsh.js';

/** A subagent that wrote in this window counts as active: 10 minutes, the dsh window. */
export const ANTIGRAVITY_CHILD_ACTIVE_MS = 10 * 60 * 1000;

/** The data folder of agy, under the home folder of the user. */
export const ANTIGRAVITY_HOME_DIR = path.join('.gemini', 'antigravity-cli');

/** The most subagents that one read follows, so a huge tree cannot stall `next`. */
const MAX_CHILDREN = 500;

/** The deepest subagent level that one read follows: a child of a child of a child. */
const MAX_DEPTH = 3;

/** The slack between the start time of the record and the start of the conversation of the tab. */
const START_SLACK_MS = 2000;

/** The largest workspace map that the read parses: 1 MiB. */
const MAP_MAX_BYTES = 1024 * 1024;

/** The longest first log line that the read parses: 256 KiB. */
const FIRST_LINE_MAX_BYTES = 256 * 1024;

/** A conversation id as agy writes it, so no id can climb out of the data folder. */
const CONVERSATION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/**
 * @typedef {Object} AntigravityChildFact The child-activity fact of one idle Antigravity tab.
 * @property {boolean} active A subagent of the tab wrote in the last ANTIGRAVITY_CHILD_ACTIVE_MS.
 * @property {string | null} home The data folder, null when the read failed before it.
 * @property {'environment' | 'default' | null} source Where the data folder came from.
 * @property {string | null} conversation The conversation of the tab, null when none was found.
 * @property {number} children The subagents of the tab, at every level the read follows.
 * @property {number} recent The subagents that wrote in the window.
 * @property {string | null} newestAt The newest write of a subagent, as an ISO time.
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
 * @param {number} count
 * @param {string} noun
 * @returns {string}
 */
function countText(count, noun) {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/**
 * The data folder of agy.
 *
 * @param {Record<string, string | undefined>} env
 * @returns {{ home: string, source: 'environment' | 'default' }}
 */
export function resolveAntigravityHome(env) {
  const value = env.ANTIGRAVITY_APP_DATA_DIR;
  if (typeof value === 'string' && value.trim().length > 0) return { home: value.trim(), source: 'environment' };
  return { home: path.join(userHome(env), ANTIGRAVITY_HOME_DIR), source: 'default' };
}

/**
 * @param {unknown} id
 * @returns {id is string}
 */
function isConversationId(id) {
  return typeof id === 'string' && CONVERSATION_ID.test(id);
}

/**
 * @param {string} home
 * @param {string} id
 * @returns {string} The `.system_generated` folder of one conversation.
 */
function generatedDir(home, id) {
  return path.join(home, 'brain', id, '.system_generated');
}

/**
 * @param {string} home
 * @param {string} id
 * @returns {string} The log of one conversation.
 */
function logOf(home, id) {
  return path.join(generatedDir(home, id), 'logs', 'transcript_full.jsonl');
}

/**
 * The newest top-level conversation of each workspace, from
 * `cache/last_conversations.json`. Empty when the file is absent, too big,
 * or broken.
 *
 * @param {string} home
 * @returns {Record<string, string>}
 */
export function readWorkspaceMap(home) {
  const file = path.join(home, 'cache', 'last_conversations.json');
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > MAP_MAX_BYTES) return {};
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!isPlainObject(parsed)) return {};
    /** @type {Record<string, string>} */
    const map = {};
    for (const [workspace, id] of Object.entries(parsed)) {
      if (isConversationId(id)) map[workspace] = id;
    }
    return map;
  } catch {
    return {};
  }
}

/**
 * The start time of one conversation: the `created_at` of the first record
 * of its log, else the time of its brain folder. Null when neither reads.
 *
 * @param {string} home
 * @param {string} id
 * @returns {number | null} Milliseconds.
 */
export function conversationStart(home, id) {
  const file = logOf(home, id);
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const buf = Buffer.alloc(FIRST_LINE_MAX_BYTES);
      const read = fs.readSync(fd, buf, 0, buf.length, 0);
      const text = buf.subarray(0, read).toString('utf8');
      const end = text.indexOf('\n');
      if (end > 0) {
        const record = JSON.parse(text.slice(0, end));
        const at = isPlainObject(record) && typeof record.created_at === 'string' ? Date.parse(record.created_at) : Number.NaN;
        if (Number.isFinite(at)) return at;
      }
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    // Fall through to the folder time.
  }
  try {
    return fs.lstatSync(path.join(home, 'brain', id)).mtimeMs;
  } catch {
    return null;
  }
}

/**
 * The subagents that one conversation started, from its `subagents/`
 * folder. A link is never followed.
 *
 * @param {string} home
 * @param {string} id
 * @returns {string[]}
 */
export function childrenOf(home, id) {
  const dir = path.join(generatedDir(home, id), 'subagents');
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
      .map((entry) => entry.name.slice(0, -'.json'.length))
      .filter(isConversationId);
  } catch {
    return [];
  }
}

/**
 * The newest write of one conversation: the time of its log, else of its
 * brain folder. Null when neither reads.
 *
 * @param {string} home
 * @param {string} id
 * @returns {number | null} Milliseconds.
 */
function touchedAt(home, id) {
  for (const file of [logOf(home, id), path.join(home, 'brain', id)]) {
    try {
      return fs.lstatSync(file).mtimeMs;
    } catch {
      // Try the next path.
    }
  }
  return null;
}

/**
 * Read the child-activity fact of one tab from the data folder. The
 * conversation of the tab is the workspace entry of `last_conversations.json`
 * when it started at or after `startedAt` (less 2 s of slack). Each
 * subagent of it, to MAX_DEPTH levels, is a child, and a child that wrote
 * in the last ANTIGRAVITY_CHILD_ACTIVE_MS makes the fact active. The
 * conversation of `exclude` (the coordinator on Antigravity) never counts
 * as the tab. No start time gives "not active".
 *
 * @param {{ home: string, workspaces: string[], startedAt: unknown, now: Date, exclude?: unknown }} opts
 * @returns {AntigravityChildFact}
 */
export function readAntigravityChild({ home, workspaces, startedAt, now, exclude = null }) {
  const nowMs = now.getTime();
  const start = typeof startedAt === 'string' ? Date.parse(startedAt) : Number.NaN;
  const base = { active: false, home, source: null, conversation: null, children: 0, recent: 0, newestAt: null };
  if (!Number.isFinite(start)) {
    return { ...base, detail: ['antigravity: the run record holds no start time of the tab, so no subagent can be told apart.'] };
  }

  const map = readWorkspaceMap(home);
  const candidates = [...new Set(workspaces.map((workspace) => map[workspace]).filter(isConversationId))];
  const tab = candidates.find((id) => {
    if (id === exclude) return false;
    const opened = conversationStart(home, id);
    return opened !== null && opened >= start - START_SLACK_MS;
  });
  if (!tab) {
    return {
      ...base,
      detail: [`antigravity: no conversation of the tab started after the tab in ${workspaces.join(', ')}.`],
    };
  }

  /** @type {string[]} */
  const children = [];
  const seen = new Set([tab]);
  let level = [tab];
  for (let depth = 0; depth < MAX_DEPTH && level.length > 0 && children.length < MAX_CHILDREN; depth++) {
    /** @type {string[]} */
    const next = [];
    for (const parent of level) {
      for (const child of childrenOf(home, parent)) {
        if (seen.has(child) || children.length >= MAX_CHILDREN) continue;
        seen.add(child);
        children.push(child);
        next.push(child);
      }
    }
    level = next;
  }

  const times = children.map((id) => touchedAt(home, id)).filter((at) => at !== null);
  const recent = times.filter((at) => nowMs - at <= ANTIGRAVITY_CHILD_ACTIVE_MS);
  const newest = times.reduce((max, at) => Math.max(max, at), Number.NEGATIVE_INFINITY);
  /** @type {string[]} */
  const detail = [];
  if (recent.length > 0) {
    const seconds = Math.max(0, Math.round((nowMs - newest) / 1000));
    detail.push(`antigravity: ${countText(recent.length, 'subagent')} of the tab wrote in the last 10 minutes, the newest ${seconds} s ago.`);
  } else {
    detail.push(`antigravity: no subagent of the tab wrote in the last 10 minutes (${countText(children.length, 'subagent')} in all).`);
  }
  detail.push(`antigravity conversation: ${path.join(home, 'brain', tab)}.`);
  return {
    ...base,
    active: recent.length > 0,
    conversation: tab,
    children: children.length,
    recent: recent.length,
    newestAt: Number.isFinite(newest) ? new Date(newest).toISOString() : null,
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
 * The child-activity fact of one idle Antigravity tab: the data folder,
 * then the conversation of the workspace of the tab (the path as Orca names
 * it, and its real path). Never throws: a fault gives "not active", so the
 * run keeps the resume send of rule A4.
 *
 * @param {{ env: Record<string, string | undefined>, now: Date, active: Record<string, any>, workspace: string }} opts
 * @returns {AntigravityChildFact}
 */
export function antigravityChildFact({ env, now, active, workspace }) {
  try {
    const found = resolveAntigravityHome(env);
    const real = realOf(workspace);
    const fact = readAntigravityChild({
      home: found.home,
      workspaces: real && real !== workspace ? [workspace, real] : [workspace],
      startedAt: active.startedAt,
      now,
      exclude: env.ANTIGRAVITY_CONVERSATION_ID ?? null,
    });
    return { ...fact, source: found.source, detail: [...fact.detail, `antigravity home: ${found.home} (${found.source}).`] };
  } catch (err) {
    return {
      active: false,
      home: null,
      source: null,
      conversation: null,
      children: 0,
      recent: 0,
      newestAt: null,
      detail: [`antigravity: the conversation read failed: ${err instanceof Error ? err.message : String(err)}`],
    };
  }
}

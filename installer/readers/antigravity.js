// installer/readers/antigravity.js
//
// The token reader of the Google Antigravity CLI ("agy"). It reads the
// conversation logs of Antigravity, and it returns the eleven fields of the
// session shape of installer/readers/index.js.
//
// Antigravity keeps its data home at $ANTIGRAVITY_APP_DATA_DIR, else at
// ~/.gemini/antigravity-cli. It writes one directory for each conversation
// at <home>/brain/<conversationId>/.system_generated/, and the reader reads
// three parts of it:
//
//   logs/transcript_full.jsonl   One record for each step, with whole fields.
//                                logs/transcript.jsonl holds the same steps
//                                with cut fields, and the reader reads it only
//                                when the full log is absent.
//   subagents/<childId>.json     One link for each subagent that the
//                                conversation started, with the workspace of
//                                the child.
//
// A conversation directory names no workspace. The workspace of each
// conversation sits in the SQLite database <home>/conversation_summaries.db,
// table "conversation_summaries": the column "workspace_uris" holds a JSON
// array of file:// URIs, and "parent_conversation_id" names the parent of a
// subagent, or holds "". Node.js 22.13 and later hold the module node:sqlite,
// and the reader opens the database through it in read-only mode. Node.js 20
// holds no such module. The reader then falls back to
// <home>/cache/last_conversations.json, which maps each workspace path to the
// newest top-level conversation of that workspace, one id for each path, and
// to the subagent links. The fallback misses every older conversation of the
// project, so the reader adds one note that names the gap and the fix.
//
// The project match: a conversation belongs to the project when one of its
// workspace URIs, decoded to a path, equals the resolved project root or its
// real path. The match compares two whole paths, never a substring. A
// subagent belongs to the run of its parent, as in the two other readers.
//
// The token mode holds the private steps of the conversation index and of
// the log parse, and two exported functions. The transcript mode adds three
// steps: the session pick, the step parser of one log, and the exported
// transcript(), which returns the raw steps of one conversation and of its
// subagents. The module writes no file, it prints nothing, and it adds no
// flag, because installer/lib/tokens.js owns "flags", "cacheShare", and the
// totals, and installer/lib/transcript.js owns the merge, the step numbers,
// and the cut.
//
// The session pick with no id: Antigravity exports ANTIGRAVITY_CONVERSATION_ID
// to each shell command that an agent runs. The value names the conversation
// of that agent, so in the shell of a subagent it names the subagent, and not
// its parent. When the "env" argument holds that variable, and it names a
// conversation of this project, the reader follows the parent of each
// conversation up to the one that names no parent, and it picks that
// conversation: the run that runs the command. When the variable is absent,
// or it names no conversation of this project, the reader picks the newest
// log of a top-level conversation of the project. With an id, the id or its
// unique prefix wins, and the variable changes nothing. Only the pick through
// the variable sets "current: true" on the answer, so the core prefers that
// run to a newer log of another harness.
//
// BEAST_MODE_SQLITE selects the workspace source. The value "none" skips
// node:sqlite and reads the fallback files. An unset value, and every other
// value, read the database when this host can. The variable is the test seam
// of the fallback path, and it is the escape hatch of a host where the
// database read fails. No glossary row and no command skill names it.

import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';

/** One day, in milliseconds. The "days" window counts in this unit. */
const DAY_MS = 86400000;

/** The line separator of a JSONL log. */
const NEWLINE = 0x0a;

/** The name of the workspace database in the data home. */
const DATABASE = 'conversation_summaries.db';

/** The fallback workspace map, relative to the data home. */
const LAST_CONVERSATIONS = path.join('cache', 'last_conversations.json');

/** The folder of one conversation that holds the logs and the links. */
const SYSTEM_DIR = '.system_generated';

/** The two log names of one conversation, best first. */
const LOG_NAMES = ['transcript_full.jsonl', 'transcript.jsonl'];

/** The fix line of a data home with no brain directory. */
const FIX_HOME =
  'Run the Antigravity CLI (agy) one time, or set ANTIGRAVITY_APP_DATA_DIR to the data directory of Antigravity.';

/** The fix of the fallback note. */
const FIX_SQLITE = 'Run Node.js 22.13 or later, which holds node:sqlite, to read every conversation.';

/**
 * One assistant request of one conversation. Antigravity writes one
 * "PLANNER_RESPONSE" record for each request, and it carries the whole usage
 * record, so the parser needs no merge step.
 *
 * @typedef {{ input: number, cacheRead: number, output: number }} Step
 */

/**
 * @typedef {import('./index.js').Session} Session
 */

/**
 * One conversation of the index: its id, the id of its parent, or null, and
 * the decoded paths of its workspaces.
 *
 * @typedef {{ id: string, parent: string | null, workspaces: string[] }} Conversation
 */

/**
 * One subagent link of subagents/<childId>.json.
 *
 * @typedef {{ child: string, parent: string, workspaces: string[] }} Link
 */

/**
 * The conversation index of one data home. "source" names the workspace
 * source of the run, and "gap" holds the reason of a fallback run, or null
 * for a run that read the database.
 *
 * @typedef {{
 *   conversations: Map<string, Conversation>,
 *   links: Link[],
 *   source: 'database' | 'cache',
 *   gap: string | null,
 * }} Index
 */

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// The private steps: the data home and the conversation index
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * The data home of Antigravity.
 *
 * ANTIGRAVITY_APP_DATA_DIR wins, because Antigravity reads it, and it
 * exports it to each shell command that an agent runs. The variable is the
 * test seam too: a test points it at a fixture tree, so no test reads the
 * real home directory. The value arrives through the "env" argument of the
 * contract, and never through process.env.
 *
 * @param {Record<string, string | undefined>} [env] The environment of the caller.
 * @returns {string} The data home. It may be a relative path.
 */
function dataHome(env = {}) {
  const configured = env.ANTIGRAVITY_APP_DATA_DIR;
  if (typeof configured === 'string' && configured.trim() !== '') return configured;
  const home = typeof env.HOME === 'string' && env.HOME !== '' ? env.HOME : os.homedir();
  return path.join(home, '.gemini', 'antigravity-cli');
}

/**
 * The node:sqlite module of this host, or null. Undefined until the first
 * load.
 *
 * @type {any}
 */
let sqliteModule;

/**
 * The node:sqlite module, or null for a host that holds none.
 *
 * The reader interface is synchronous, so the load uses require() through
 * createRequire(), inside a guard. Node.js 22 prints an ExperimentalWarning
 * on the first load of the module, and that line would reach the standard
 * error of every report. The load therefore drops that one warning, and it
 * restores process.emitWarning in a finally block, so every other warning
 * still prints.
 *
 * @returns {any}
 */
function loadSqlite() {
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
 * every other value reads the database when this host can.
 *
 * @param {Record<string, string | undefined>} [env] The environment of the caller.
 * @returns {boolean}
 */
function sqliteOff(env = {}) {
  const value = typeof env.BEAST_MODE_SQLITE === 'string' ? env.BEAST_MODE_SQLITE.trim() : '';
  return value.toLowerCase() === 'none';
}

/**
 * The decoded paths of one list of workspace URIs. A value that is not a
 * file:// URI gives no path, and a plain absolute path counts as itself.
 *
 * @param {unknown} list A JSON array, or the JSON text of one.
 * @returns {string[]}
 */
function workspacePaths(list) {
  /** @type {unknown} */
  let values = list;
  if (typeof list === 'string') {
    try {
      values = JSON.parse(list);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(values)) return [];

  /** @type {string[]} */
  const paths = [];
  for (const value of values) {
    if (typeof value !== 'string' || value === '') continue;
    if (value.startsWith('file:')) {
      try {
        paths.push(path.resolve(url.fileURLToPath(value)));
      } catch {
        // A URI with a host, or a broken URI, names no local path.
      }
    } else if (path.isAbsolute(value)) {
      paths.push(path.resolve(value));
    }
  }
  return paths;
}

/**
 * One text value of a record, or null for a missing value and an empty one.
 *
 * @param {unknown} value
 * @returns {string | null}
 */
function textOf(value) {
  return typeof value === 'string' && value !== '' ? value : null;
}

/**
 * The parsed JSON of one small file, or null for a file that is absent, that
 * refuses a read, or that holds no JSON.
 *
 * @param {string} file
 * @returns {unknown}
 */
function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * The names of the entries of one directory, sorted, or an empty list for a
 * directory that is absent or that refuses a read.
 *
 * @param {string} directory
 * @param {'directory' | 'file'} type
 * @returns {string[]}
 */
function listNames(directory, type) {
  try {
    return fs
      .readdirSync(directory, { withFileTypes: true })
      .filter((entry) => (type === 'directory' ? entry.isDirectory() : entry.isFile()))
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

/**
 * The subagent links of one conversation directory, in name order.
 *
 * Antigravity writes subagents/<childId>.json in the directory of the parent
 * when an agent starts a subagent. The file carries "conversationId" (the
 * child), "spawnStepIndex", and "workspaceUris". The name of the directory
 * names the parent. A file that holds no JSON, or no child id, gives no link.
 *
 * @param {string} brain The brain directory of the data home.
 * @param {string} parent The id of the parent conversation.
 * @returns {(Link & { spawnStepIndex: number | null })[]}
 */
function linksOf(brain, parent) {
  const directory = path.join(brain, parent, SYSTEM_DIR, 'subagents');
  /** @type {(Link & { spawnStepIndex: number | null })[]} */
  const links = [];
  for (const name of listNames(directory, 'file')) {
    if (!name.endsWith('.json')) continue;
    const data = readJson(path.join(directory, name));
    if (!data || typeof data !== 'object') continue;
    const record = /** @type {Record<string, unknown>} */ (data);
    const child = textOf(record.conversationId) ?? name.slice(0, -'.json'.length);
    if (child === '' || child === parent) continue;
    links.push({
      child,
      parent,
      workspaces: workspacePaths(record.workspaceUris),
      spawnStepIndex: typeof record.spawnStepIndex === 'number' ? record.spawnStepIndex : null,
    });
  }
  return links;
}

/**
 * The rows of the workspace database, or a reason for a database that the
 * reader cannot read.
 *
 * The database opens with "readOnly: true", so SQLite refuses every write,
 * and the reader closes it in a finally block. Antigravity keeps the
 * database in WAL mode, and a reader of such a database sees every committed
 * row, also while Antigravity writes.
 *
 * @param {string} file The absolute path of the database.
 * @param {Record<string, string | undefined>} env The environment of the caller.
 * @returns {{ rows: Record<string, unknown>[] } | { rows: null, gap: string }}
 */
function databaseRows(file, env) {
  if (sqliteOff(env)) {
    return { rows: null, gap: 'BEAST_MODE_SQLITE holds "none", so the reader read no conversation database of Antigravity.' };
  }
  const sqlite = loadSqlite();
  if (sqlite === null) {
    return { rows: null, gap: 'This Node.js holds no node:sqlite module, so the reader read no conversation database of Antigravity.' };
  }
  if (!fs.existsSync(file)) {
    return { rows: null, gap: `Antigravity wrote no conversation database at "${file}".` };
  }

  /** @type {any} */
  let db = null;
  try {
    db = new sqlite.DatabaseSync(file, { readOnly: true });
    const rows = db
      .prepare(
        'SELECT conversation_id, parent_conversation_id, workspace_uris FROM conversation_summaries'
      )
      .all();
    return { rows: Array.isArray(rows) ? rows : [] };
  } catch {
    return { rows: null, gap: `The reader could not read the conversation database at "${file}".` };
  } finally {
    if (db !== null) {
      try {
        db.close();
      } catch {
        // The database is closed already, and the read holds its rows.
      }
    }
  }
}

/**
 * The conversation index of one data home.
 *
 * The index reads every subagent link of the brain directory first, because
 * both sources use them. A database run then adds one conversation for each
 * row, with its workspaces and its parent. A row that names no parent takes
 * the parent of a link, and a link whose child holds no row adds one
 * conversation with the workspaces of the link, because the database can lag
 * a fresh subagent.
 *
 * A fallback run reads no workspace of a top-level conversation but the one
 * that cache/last_conversations.json names. It adds one conversation for
 * each child of a link, with the workspaces of the link, and one for each
 * parent of a link. The workspaces of such a parent stay empty, and
 * projectConversations() matches it through its links.
 *
 * @param {string} home The data home.
 * @param {Record<string, string | undefined>} env The environment of the caller.
 * @returns {Index}
 */
function conversationIndex(home, env) {
  const brain = path.join(home, 'brain');
  /** @type {Link[]} */
  const links = [];
  for (const name of listNames(brain, 'directory')) links.push(...linksOf(brain, name));

  /** @type {Map<string, string>} The parent of each linked child. */
  const linkParent = new Map();
  for (const link of links) {
    if (!linkParent.has(link.child)) linkParent.set(link.child, link.parent);
  }

  /** @type {Map<string, Conversation>} */
  const conversations = new Map();
  const database = databaseRows(path.join(home, DATABASE), env);

  if (database.rows !== null) {
    for (const row of database.rows) {
      const id = textOf(row.conversation_id);
      if (id === null) continue;
      conversations.set(id, {
        id,
        parent: textOf(row.parent_conversation_id) ?? linkParent.get(id) ?? null,
        workspaces: workspacePaths(row.workspace_uris),
      });
    }
    for (const link of links) {
      if (conversations.has(link.child)) continue;
      conversations.set(link.child, { id: link.child, parent: link.parent, workspaces: link.workspaces });
    }
    return { conversations, links, source: 'database', gap: null };
  }

  /** @type {Record<string, string>} */
  const lastConversations = {};
  const map = readJson(path.join(home, LAST_CONVERSATIONS));
  if (map && typeof map === 'object' && !Array.isArray(map)) {
    for (const [key, value] of Object.entries(map)) {
      if (typeof value === 'string' && value !== '') lastConversations[key] = value;
    }
  }

  for (const [key, id] of Object.entries(lastConversations)) {
    const known = conversations.get(id);
    const workspace = path.isAbsolute(key) ? [path.resolve(key)] : [];
    if (known) known.workspaces.push(...workspace);
    else conversations.set(id, { id, parent: linkParent.get(id) ?? null, workspaces: workspace });
  }
  for (const link of links) {
    const child = conversations.get(link.child);
    if (child) child.workspaces.push(...link.workspaces);
    else conversations.set(link.child, { id: link.child, parent: link.parent, workspaces: [...link.workspaces] });
    if (!conversations.has(link.parent)) {
      conversations.set(link.parent, { id: link.parent, parent: linkParent.get(link.parent) ?? null, workspaces: [] });
    }
  }

  return { conversations, links, source: 'cache', gap: database.gap };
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
 * The conversations of the project, in id order.
 *
 * A conversation matches when one of its workspaces equals a match root. In
 * a fallback run, a parent of a link whose child matches matches too,
 * because a subagent of the "inherit" workspace mode works in the workspace
 * of its parent, and the fallback holds no other workspace of that parent.
 * Each subagent of a matched conversation matches too, at every depth.
 *
 * @param {Index} index
 * @param {string[]} roots
 * @returns {Conversation[]}
 */
function projectConversations(index, roots) {
  /** @param {string[]} workspaces */
  const matches = (workspaces) => workspaces.some((workspace) => roots.includes(workspace));

  /** @type {Set<string>} */
  const ids = new Set();
  for (const conversation of index.conversations.values()) {
    if (matches(conversation.workspaces)) ids.add(conversation.id);
  }
  if (index.source === 'cache') {
    for (const link of index.links) {
      if (matches(link.workspaces)) ids.add(link.parent);
    }
  }

  // A subagent belongs to the run of its parent, also when it works in a
  // workspace of its own ("Workspace": "branch" or "share" of invoke_subagent).
  // Each pass adds every child of a kept id, and the walk stops at the first
  // pass that adds no id.
  let added = true;
  while (added) {
    added = false;
    for (const conversation of index.conversations.values()) {
      if (conversation.parent === null || ids.has(conversation.id) || !ids.has(conversation.parent)) continue;
      ids.add(conversation.id);
      added = true;
    }
  }

  return [...ids]
    .sort()
    .map((id) => /** @type {Conversation} */ (index.conversations.get(id)));
}

/**
 * The log of one conversation, or null when the directory holds no log.
 * The full log wins over the cut log.
 *
 * @param {string} home The data home.
 * @param {string} id The conversation id.
 * @returns {string | null}
 */
function logFile(home, id) {
  const logs = path.join(home, 'brain', id, SYSTEM_DIR, 'logs');
  for (const name of LOG_NAMES) {
    const file = path.join(logs, name);
    try {
      if (fs.statSync(file).isFile()) return file;
    } catch {
      // This log name is absent. The next name follows.
    }
  }
  return null;
}

/**
 * The note of a fallback run. It names the reason, the coverage, and the fix.
 *
 * @param {string} gap The reason of the fallback.
 * @returns {string}
 */
function fallbackNote(gap) {
  return (
    `${gap} The reader matched the project through cache/last_conversations.json and the subagent links instead, ` +
    `and that map names only the newest top-level conversation of each workspace, so older conversations are missing. ${FIX_SQLITE}`
  );
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// The private steps: the log parse
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * Each line of one plain buffer, in file order.
 *
 * @param {Buffer} buf The bytes of one log.
 * @yields {string} One line, with no line separator.
 */
function* eachLine(buf) {
  let start = 0;
  let stop = buf.indexOf(NEWLINE, start);

  while (stop !== -1) {
    yield buf.toString('utf8', start, stop);
    start = stop + 1;
    stop = buf.indexOf(NEWLINE, start);
  }

  if (start < buf.length) yield buf.toString('utf8', start);
}

/**
 * The records of one log in step order, with the count of the lines that are
 * not JSON, or null for a log that the reader cannot read.
 *
 * Antigravity numbers each record with "step_index". When two records carry
 * one index, the later record wins, at the place of the first one, because a
 * later record of a step holds the newer state of that step. A record with
 * no index keeps its own place.
 *
 * @param {string} file The absolute path of the log.
 * @returns {{ records: Record<string, any>[], skipped: number } | null}
 */
function readRecords(file) {
  /** @type {Buffer} */
  let buf;
  try {
    buf = fs.readFileSync(file);
  } catch {
    return null;
  }

  /** @type {Map<string, Record<string, any>>} */
  const byStep = new Map();
  let skipped = 0;
  let loose = 0;

  for (const line of eachLine(buf)) {
    const text = line.trim();
    if (text === '') continue;
    let record;
    try {
      record = JSON.parse(text);
    } catch {
      skipped += 1;
      continue;
    }
    if (!record || typeof record !== 'object' || Array.isArray(record)) continue;
    const key = Number.isInteger(record.step_index) ? `step:${record.step_index}` : `loose:${loose++}`;
    byStep.set(key, record);
  }

  return { records: [...byStep.values()], skipped };
}

/**
 * One token count of one record. A missing value, a value of another type,
 * and a negative value all give zero, because the session shape refuses
 * every number under zero.
 *
 * @param {unknown} value
 * @returns {number}
 */
function count(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * The time of one record as ISO 8601, or null for a missing value and a
 * value that does not parse.
 *
 * @param {unknown} value
 * @returns {string | null}
 */
function stamp(value) {
  if (typeof value !== 'string' || value === '') return null;
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : new Date(at).toISOString();
}

/**
 * The model of most steps. The earliest step wins a tie, and a log where no
 * step names a model gives "?".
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
 * The session of one log, or null for a log with no step.
 *
 * One "PLANNER_RESPONSE" record is one assistant request. "input_tokens"
 * names the part of the prompt that the provider does not serve from the
 * cache, and "cache_read_tokens" names the cached part, so the prompt of one
 * step is the sum of the two. "created" is the time of the first record.
 *
 * @param {Record<string, any>[]} records
 * @param {Conversation} conversation
 * @returns {Session | null}
 */
function sessionOf(records, conversation) {
  /** @type {Step[]} */
  const steps = [];
  /** @type {Map<string, number>} */
  const models = new Map();
  /** @type {string | null} */
  let created = null;

  for (const record of records) {
    if (created === null) created = stamp(record.created_at);
    if (record.type !== 'PLANNER_RESPONSE') continue;
    steps.push({
      input: count(record.input_tokens),
      cacheRead: count(record.cache_read_tokens),
      output: count(record.output_tokens),
    });
    const model = textOf(record.model);
    if (model !== null) models.set(model, (models.get(model) ?? 0) + 1);
  }
  if (steps.length === 0) return null;

  let promptTokens = 0;
  let cacheReadTokens = 0;
  let outputTokens = 0;
  for (const step of steps) {
    promptTokens += step.input + step.cacheRead;
    cacheReadTokens += step.cacheRead;
    outputTokens += step.output;
  }
  const last = steps[steps.length - 1];

  return {
    id: conversation.id,
    kind: conversation.parent === null ? 'parent' : 'subagent',
    parent: conversation.parent,
    model: mainModel(models),
    steps: steps.length,
    finalPromptTokens: last.input + last.cacheRead,
    promptTokens,
    cacheReadTokens,
    outputTokens,
    created,
    // An Antigravity log carries no cost, so the report prints a dash for this row.
    costUsd: null,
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

/**
 * Whether one path is a directory. A path that does not exist, and a path the
 * user cannot read, both give false.
 *
 * @param {string} target
 * @returns {boolean}
 */
function isDirectory(target) {
  try {
    return fs.statSync(target).isDirectory();
  } catch {
    return false;
  }
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// The two exported functions
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * Whether this reader can run here. It reads one path, and it writes
 * nothing. A host with no node:sqlite still runs the reader, through the
 * fallback, so the check names the brain directory only.
 *
 * @param {{ env?: Record<string, string | undefined> }} [ctx]
 * @returns {{ ok: true } | { ok: false, reason: string, fix: string }}
 */
export function available({ env = {} } = {}) {
  const brain = path.join(dataHome(env), 'brain');
  if (!isDirectory(brain)) {
    return {
      ok: false,
      reason: `Antigravity wrote no conversation directory at "${brain}".`,
      fix: FIX_HOME,
    };
  }
  return { ok: true };
}

/**
 * The sessions of the project at projectRoot, and the notes of the run.
 *
 * The reader builds the conversation index, it keeps the conversations of
 * the project, it parses each log one time, it applies the window to each
 * parent, then it keeps every subagent of each kept parent. A subagent of
 * Antigravity can start a subagent of its own, so the step repeats until a
 * pass adds no session. A subagent of a kept session stays, whatever its own
 * timestamp holds. A subagent whose parent matches no kept session falls
 * out, so every parent name of the answer names a session of the answer.
 *
 * A conversation with no log directory gives no session and no note,
 * because Antigravity keeps a database row after a log is gone. A log that
 * refuses a read counts in the "could not read" note.
 *
 * The reader never throws. A call with a bad project root, and a call with no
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
      notes: ['The caller named no project root, so the reader read no conversation log of Antigravity.'],
    };
  }

  const home = dataHome(env);
  const index = conversationIndex(home, env);
  const roots = projectRoots(projectRoot);
  const matched = projectConversations(index, roots);
  /** @type {Session[]} */
  const sessions = [];
  /** @type {string[]} */
  const notes = [];
  let skipped = 0;
  let unreadable = 0;

  if (index.gap !== null) notes.push(fallbackNote(index.gap));

  if (matched.length === 0) {
    notes.push(
      'No conversation of Antigravity matches this project. ' +
        `The reader looked for the workspace "${roots[0]}" under "${home}".`
    );
    return { sessions, notes };
  }

  /** @type {Session[]} */
  const parents = [];
  /** @type {Session[]} */
  const subagents = [];

  for (const conversation of matched) {
    const file = logFile(home, conversation.id);
    if (file === null) continue;
    const parsed = readRecords(file);
    if (parsed === null) {
      unreadable += 1;
      continue;
    }
    skipped += parsed.skipped;
    const session = sessionOf(parsed.records, conversation);
    if (session === null) continue;
    if (session.kind === 'parent') parents.push(session);
    else subagents.push(session);
  }

  const cutoff =
    typeof days === 'number' && Number.isFinite(days) && days > 0
      ? Date.now() - days * DAY_MS
      : null;

  /** @type {Set<Session>} The subagents that the answer already holds. */
  const held = new Set();
  for (const parent of parents) {
    if (!inWindow(parent.created, cutoff)) continue;
    sessions.push(parent);

    // Each pass adds every subagent of a kept id, and the walk stops at the
    // first pass that adds no session. The pass keeps the id order, so a
    // parent comes before its own subagents.
    /** @type {Set<string>} */
    const ids = new Set([parent.id]);
    let added = true;
    while (added) {
      added = false;
      for (const subagent of subagents) {
        const name = subagent.parent;
        if (name === null || held.has(subagent) || !ids.has(name)) continue;
        held.add(subagent);
        ids.add(subagent.id);
        sessions.push(subagent);
        added = true;
      }
    }
  }

  if (skipped > 0) {
    notes.push(`The reader skipped ${skipped} lines of the log that are not JSON.`);
  }
  if (unreadable > 0) {
    notes.push(`The reader could not read ${unreadable} log files.`);
  }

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
 * One conversation log of the session pick.
 *
 * @typedef {Object} LogEntry
 * @property {string} id The conversation id.
 * @property {string | null} parent The parent conversation id of a subagent, or null.
 * @property {string} file The absolute path of the log.
 * @property {number} mtimeMs The modification time of the log, in milliseconds.
 */

/**
 * The step kind of each Antigravity tool. Every other tool gives "other",
 * for example send_message, manage_subagents, define_subagent, manage_task,
 * schedule, update_steps, run_workflow, and swarm.
 */
const TOOL_KINDS = new Map([
  ['ask_question', 'ask'],
  ['read_file', 'read'],
  ['write_file', 'write'],
  ['edit_file', 'edit'],
  ['run_command', 'shell'],
  ['search_web', 'search'],
  ['invoke_subagent', 'delegate'],
]);

/** The longest text of an "other" step, in characters. */
const OTHER_LIMIT = 120;

/** The mark at the end of a cut text. */
const CUT_MARK = '...';

/** The error of a failed tool result that holds no text. */
const EMPTY_ERROR = '(no text)';

/** The most ids that the note of an ambiguous id lists. */
const MAX_LISTED = 5;

/** The request of the user inside the content of a "USER_INPUT" record. */
const USER_REQUEST = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/;

/** The time lines at the head of the content of a "GENERIC" result. */
const TIME_LINE = /^(?:Created At|Completed At): .*$/;

/** The exit line of a "run_command" result. A code other than 0 marks a failure. */
const EXIT_LINE = /^Command exited with code (-?\d+)\./m;

/** The child id in the result of an "invoke_subagent" call. */
const CHILD_ID = /"conversationId"\s*:\s*"([^"]+)"/;

/** The head of one agent message inside a "SYSTEM_MESSAGE" record. */
const MESSAGE_HEAD = '[Message] ';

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
 * The line range of a "read_file" input. The tool takes "StartLine" and
 * "EndLine", both inclusive: "lines 2-3", "from line 40" with no end, and
 * "lines 1-20" with no start. An input with neither gives an empty text.
 *
 * @param {Record<string, unknown>} input
 * @returns {string}
 */
function lineRange(input) {
  const start = wholeNumber(input.StartLine);
  const end = wholeNumber(input.EndLine);
  if (start === null && end === null) return '';
  const first = start !== null && start > 0 ? start : 1;
  if (end === null || end <= 0) return `from line ${first}`;
  return `lines ${first}-${end}`;
}

/**
 * The text of a "GENERIC" result with no time lines at its head.
 *
 * Antigravity starts the content of each tool result with "Created At:" and
 * "Completed At:" lines, one pair or two. The text keeps every line after
 * them.
 *
 * @param {unknown} content
 * @returns {string}
 */
function resultText(content) {
  if (typeof content !== 'string') return '';
  const lines = content.split('\n');
  let at = 0;
  while (at < lines.length && TIME_LINE.test(lines[at])) at += 1;
  return lines.slice(at).join('\n').trim();
}

/**
 * The request of the user in the content of one "USER_INPUT" record.
 *
 * Antigravity wraps the request in <USER_REQUEST>, and it appends blocks of
 * its own, for example <ADDITIONAL_METADATA> and <USER_SETTINGS_CHANGE>. The
 * text keeps the request alone. A content with no such tag counts whole.
 *
 * @param {unknown} content
 * @returns {string}
 */
function userText(content) {
  if (typeof content !== 'string') return '';
  const request = USER_REQUEST.exec(content);
  return request === null ? content.trim() : request[1];
}

/**
 * The agent messages of one "SYSTEM_MESSAGE" record from one sender.
 *
 * Antigravity delivers the mail of an agent as a system message, one line
 * "[Message] timestamp=<t> sender=<id> priority=<p> content=<text>" for each
 * message, inside <SYSTEM_MESSAGE>. The text of a message runs to the next
 * message head, or to the closing tag.
 *
 * @param {unknown} content
 * @param {string} sender The conversation id of the sender to keep.
 * @returns {string[]}
 */
function messagesFrom(content, sender) {
  if (typeof content !== 'string') return [];
  /** @type {string[]} */
  const texts = [];
  let at = content.indexOf(MESSAGE_HEAD);
  while (at !== -1) {
    const next = content.indexOf(MESSAGE_HEAD, at + MESSAGE_HEAD.length);
    let block = content.slice(at + MESSAGE_HEAD.length, next === -1 ? undefined : next);
    const close = block.indexOf('</SYSTEM_MESSAGE>');
    if (close !== -1) block = block.slice(0, close);
    const from = /(?:^|\s)sender=(\S+)/.exec(block);
    const body = block.indexOf('content=');
    if (from !== null && from[1] === sender && body !== -1) {
      texts.push(block.slice(body + 'content='.length).trim());
    }
    at = next;
  }
  return texts;
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// The transcript mode: the step parser of one log
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * One step of one tool call, per the kinds table. The text of an "ask" step
 * holds the first question until the result arrives. A "delegate" step holds
 * "<TypeName>: <Role>".
 *
 * @param {Record<string, any>} call One item of "tool_calls".
 * @param {string | null} at
 * @returns {RawStep}
 */
function toolStep(call, at) {
  const tool = textOf(call.name);
  const kind = /** @type {RawStep['kind']} */ ((tool !== null && TOOL_KINDS.get(tool)) || 'other');
  /** @type {Record<string, any>} */
  const input = call.args && typeof call.args === 'object' && !Array.isArray(call.args) ? call.args : {};
  /** @type {string | null} */
  let file = null;
  let text = '';

  switch (kind) {
    case 'ask': {
      const first = Array.isArray(input.questions) ? input.questions[0] : null;
      text = first && typeof first.question === 'string' ? first.question : '';
      break;
    }
    case 'read':
      file = textOf(input.Path);
      text = lineRange(input);
      break;
    case 'write':
    case 'edit':
      file = textOf(input.Path);
      break;
    case 'shell':
      text = typeof input.CommandLine === 'string' ? input.CommandLine : '';
      break;
    case 'search': {
      const query = typeof input.query === 'string' ? input.query : '';
      const domain = textOf(input.domain);
      text = domain === null ? query : `${query} in ${domain}`;
      break;
    }
    case 'delegate': {
      const type = textOf(input.TypeName);
      const role = textOf(input.Role);
      text = type !== null && role !== null ? `${type}: ${role}` : type ?? role ?? '';
      break;
    }
    default:
      text = call.args === undefined ? '' : clip(JSON.stringify(call.args), OTHER_LIMIT);
  }

  return { at, kind, tool, file, text, error: null };
}

/**
 * Add one "GENERIC" result record to the step of its call.
 *
 * A record with "status" "ERROR" is a failed call, and its "error" field
 * holds the reason. A "run_command" result with an exit code other than 0 is
 * a failed command too, and the error holds the output text, because
 * Antigravity marks such a result "DONE". The result of an "ask" step holds
 * the answer of the user, so it becomes the text. A "delegate" result names
 * the child conversation, and it adds " -> <childId>". When the result text
 * names no child, a unique subagent link whose "spawnStepIndex" equals the
 * index of the result names it instead. The link alone is not enough,
 * because two calls of one response write the same "spawnStepIndex".
 *
 * @param {RawStep} step
 * @param {Record<string, any>} record
 * @param {Map<number, string[]>} spawned The child ids of each spawnStepIndex.
 * @returns {void}
 */
function addResult(step, record, spawned) {
  const text = resultText(record.content);
  if (record.status === 'ERROR') {
    step.error = textOf(record.error) ?? (text === '' ? EMPTY_ERROR : text);
  } else if (step.kind === 'shell') {
    const exit = EXIT_LINE.exec(text);
    if (exit !== null && Number(exit[1]) !== 0) step.error = text;
  } else if (step.kind === 'ask' && text !== '') {
    step.text = text;
  }

  if (step.kind === 'delegate' && step.error === null) {
    const named = CHILD_ID.exec(typeof record.content === 'string' ? record.content : '');
    let child = named === null ? null : named[1];
    if (child === null && Number.isInteger(record.step_index)) {
      const linked = spawned.get(record.step_index) ?? [];
      if (linked.length === 1) child = linked[0];
    }
    if (child !== null) step.text = step.text === '' ? `-> ${child}` : `${step.text} -> ${child}`;
  }
}

/**
 * The raw steps of one log, the time of its first record, and the count of
 * the lines that are not JSON, or null for a log that the reader cannot read.
 *
 * A "USER_INPUT" record gives one "user" step with the request of the user.
 * A "PLANNER_RESPONSE" record gives one step for each item of "tool_calls",
 * and its text and its "thinking" give no step. The "GENERIC" records that
 * follow a response hold the results of its calls, one for each call, in
 * call order, so each result adds to the next open call of the latest
 * response. A result with no open call adds nothing.
 *
 * A subagent receives its task as agent mail, not as a "USER_INPUT" record.
 * In the log of a subagent, each message from the parent gives one "user"
 * step, so the task of a subagent reads like the first user message of a
 * session. Every other "SYSTEM_MESSAGE" gives no step, for example a
 * reminder of the harness, and the reply of a subagent to its parent.
 *
 * @param {string} file The absolute path of the log.
 * @param {string | null} parent The parent conversation id, or null.
 * @param {Map<number, string[]>} spawned The child ids of each spawnStepIndex.
 * @returns {{ steps: RawStep[], first: string | null, skipped: number } | null}
 */
function parseSteps(file, parent, spawned) {
  const parsed = readRecords(file);
  if (parsed === null) return null;

  /** @type {RawStep[]} */
  const steps = [];
  /** @type {RawStep[]} The calls of the latest response that hold no result yet. */
  let open = [];
  /** @type {string | null} */
  let first = null;

  for (const record of parsed.records) {
    const at = stamp(record.created_at);
    if (first === null && at !== null) first = at;

    if (record.type === 'USER_INPUT') {
      const text = userText(record.content);
      if (text !== '') steps.push({ at, kind: 'user', tool: null, file: null, text, error: null });
    } else if (record.type === 'PLANNER_RESPONSE') {
      open = [];
      if (!Array.isArray(record.tool_calls)) continue;
      for (const call of record.tool_calls) {
        if (!call || typeof call !== 'object') continue;
        const step = toolStep(call, at);
        steps.push(step);
        open.push(step);
      }
    } else if (record.type === 'GENERIC') {
      const step = open.shift();
      if (step !== undefined) addResult(step, record, spawned);
    } else if (record.type === 'SYSTEM_MESSAGE' && parent !== null) {
      for (const text of messagesFrom(record.content, parent)) {
        if (text !== '') steps.push({ at, kind: 'user', tool: null, file: null, text, error: null });
      }
    }
  }

  return { steps, first, skipped: parsed.skipped };
}

/**
 * The child ids of each "spawnStepIndex" of one conversation.
 *
 * @param {string} home The data home.
 * @param {string} id The conversation id.
 * @returns {Map<number, string[]>}
 */
function spawnIndex(home, id) {
  /** @type {Map<number, string[]>} */
  const spawned = new Map();
  for (const link of linksOf(path.join(home, 'brain'), id)) {
    if (link.spawnStepIndex === null) continue;
    spawned.set(link.spawnStepIndex, [...(spawned.get(link.spawnStepIndex) ?? []), link.child]);
  }
  return spawned;
}

/**
 * The raw steps of one log of the pick, or null for a log that the reader
 * cannot read. The guard turns a raise into an unread log.
 *
 * @param {string} home
 * @param {LogEntry} log
 * @returns {{ steps: RawStep[], first: string | null, skipped: number } | null}
 */
function stepsOf(home, log) {
  try {
    return parseSteps(log.file, log.parent, spawnIndex(home, log.id));
  } catch {
    return null;
  }
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// The transcript mode: the session pick
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * The modification time of one log in milliseconds, or null when the log
 * cannot be read.
 *
 * @param {string} file
 * @returns {number | null}
 */
function modified(file) {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return null;
  }
}

/**
 * Every conversation log of the project, in id order. A conversation with
 * no log gives no entry, and a log whose time cannot be read counts as one
 * unread log.
 *
 * @param {string} home
 * @param {Conversation[]} matched
 * @returns {{ logs: LogEntry[], unreadable: number }}
 */
function conversationLogs(home, matched) {
  /** @type {LogEntry[]} */
  const logs = [];
  let unreadable = 0;
  for (const conversation of matched) {
    const file = logFile(home, conversation.id);
    if (file === null) continue;
    const mtimeMs = modified(file);
    if (mtimeMs === null) {
      unreadable += 1;
      continue;
    }
    logs.push({ id: conversation.id, parent: conversation.parent, file, mtimeMs });
  }
  return { logs, unreadable };
}

/**
 * The log with the latest modification time. The first log wins a tie.
 *
 * @param {LogEntry[]} logs
 * @returns {LogEntry | null}
 */
function newest(logs) {
  /** @type {LogEntry | null} */
  let best = null;
  for (const log of logs) {
    if (best === null || log.mtimeMs > best.mtimeMs) best = log;
  }
  return best;
}

/**
 * The id of the Antigravity conversation that runs this command, or null.
 * The value arrives through the "env" argument of the contract, as
 * ANTIGRAVITY_APP_DATA_DIR does, and never through process.env.
 *
 * @param {Record<string, string | undefined>} [env] The environment of the caller.
 * @returns {string | null}
 */
function runningConversation(env = {}) {
  const value = env.ANTIGRAVITY_CONVERSATION_ID;
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/**
 * The log of the run that runs this command, or null.
 *
 * The walk starts at the log whose id equals ANTIGRAVITY_CONVERSATION_ID.
 * The match is exact, never a prefix. The walk then follows the parent of
 * each conversation to the one that names no parent, so the shell of a
 * subagent names the run of its parent. An absent variable, a variable that
 * names no log of this project, a parent that names no log of this project,
 * and a loop of parent names each give null.
 *
 * @param {LogEntry[]} logs
 * @param {Record<string, string | undefined>} env
 * @returns {LogEntry | null}
 */
function runningLog(logs, env) {
  const value = runningConversation(env);
  if (value === null) return null;

  /** @param {string} id */
  const logOf = (id) => logs.find((log) => log.id === id) ?? null;
  /** @type {Set<LogEntry>} */
  const seen = new Set();
  let log = logOf(value);

  while (log !== null && log.parent !== null) {
    if (seen.has(log)) return null;
    seen.add(log);
    log = logOf(log.parent);
  }
  return log;
}

/**
 * The log that one id names. An exact id wins. A text that equals no id
 * matches as a prefix when exactly one id starts with it. Two or more ids
 * give no log, and the note lists up to five of them, newest first.
 *
 * @param {LogEntry[]} logs
 * @param {string} wanted
 * @returns {{ log: LogEntry | null, note: string | null }}
 */
function findLog(logs, wanted) {
  const exact = logs.find((log) => log.id === wanted);
  if (exact !== undefined) return { log: exact, note: null };

  const matches = logs.filter((log) => log.id.startsWith(wanted));
  if (matches.length === 0) return { log: null, note: null };
  if (matches.length === 1) return { log: matches[0], note: null };

  const listed = [...matches]
    .sort((a, b) => b.mtimeMs - a.mtimeMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .slice(0, MAX_LISTED)
    .map((log) => log.id);
  return {
    log: null,
    note: `The id "${wanted}" matches more than one session: ${listed.join(', ')}.`,
  };
}

/**
 * The subagents of one conversation, at every depth, per the walk of read().
 * The chosen log starts in "held", so a loop of parent names never adds it
 * again.
 *
 * @param {LogEntry} chosen
 * @param {LogEntry[]} logs
 * @returns {LogEntry[]}
 */
function subagentsOf(chosen, logs) {
  /** @type {Set<string>} */
  const ids = new Set([chosen.id]);
  /** @type {Set<LogEntry>} */
  const held = new Set([chosen]);
  /** @type {LogEntry[]} */
  const found = [];

  let added = true;
  while (added) {
    added = false;
    for (const log of logs) {
      if (log.parent === null || held.has(log) || !ids.has(log.parent)) continue;
      held.add(log);
      ids.add(log.id);
      found.push(log);
      added = true;
    }
  }

  return found;
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// The transcript mode: the exported function
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * The raw steps of one conversation of the project at projectRoot, with the
 * steps of its subagents, and the notes of the run.
 *
 * With no id, the reader picks the run that runs the command: the
 * conversation of the ANTIGRAVITY_CONVERSATION_ID of "env", or the one that
 * its parent names, up to the conversation that names no parent. When "env"
 * holds no such variable, or the variable names no conversation of this
 * project, the reader picks the newest log of a top-level conversation of
 * the project. With an id, the variable changes nothing, and the reader
 * picks the conversation whose id equals the text, or the one conversation
 * whose id starts with it. A conversation brings each subagent at every
 * depth.
 *
 * Only the pick through ANTIGRAVITY_CONVERSATION_ID sets "current: true" on
 * the answer. A newest-log pick and an id pick hold no "current" field.
 *
 * The function reads logs and writes nothing. It never throws for a missing
 * or a broken log: an unreadable log adds to one note, and a line that is
 * not JSON adds to another. A run with no match adds no note, because the
 * core prints the line of that state. A fallback run with an id that names
 * no conversation adds the fallback note, because the fallback map can miss
 * that conversation. Every other run of the fallback adds no such note,
 * because the newest conversation of the project is the one that the map
 * holds.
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
      notes: ['The caller named no project root, so the reader read no conversation log of Antigravity.'],
    };
  }

  const id = typeof wanted === 'string' && wanted.trim() !== '' ? wanted.trim() : null;
  const home = dataHome(env);
  const index = conversationIndex(home, env);
  const matched = projectConversations(index, projectRoots(projectRoot));
  /** @type {string[]} */
  const notes = [];
  const listed = conversationLogs(home, matched);
  let unreadable = listed.unreadable;
  let skipped = 0;

  /** @type {LogEntry | null} */
  let chosen = null;
  // True only when the pick with no id used ANTIGRAVITY_CONVERSATION_ID.
  let current = false;
  if (id === null) {
    const running = runningLog(listed.logs, env);
    current = running !== null;
    chosen = running ?? newest(listed.logs.filter((log) => log.parent === null));
  } else {
    const found = findLog(listed.logs, id);
    if (found.note !== null) notes.push(found.note);
    chosen = found.log;
    if (chosen === null && found.note === null && index.gap !== null) {
      notes.push(fallbackNote(index.gap));
    }
  }

  /** @type {RawTranscript | null} */
  let result = null;
  if (chosen !== null) {
    const named = stepsOf(home, chosen);
    if (named === null) {
      unreadable += 1;
    } else {
      skipped += named.skipped;
      const agents = [{ id: chosen.id, steps: named.steps }];

      for (const sub of subagentsOf(chosen, listed.logs)) {
        const parsed = stepsOf(home, sub);
        if (parsed === null) {
          unreadable += 1;
          continue;
        }
        skipped += parsed.skipped;
        agents.push({ id: sub.id, steps: parsed.steps });
      }

      result = {
        id: chosen.id,
        kind: chosen.parent === null ? 'parent' : 'subagent',
        parent: chosen.parent,
        created: named.first,
        writtenAt: new Date(chosen.mtimeMs).toISOString(),
        agents,
      };
      if (current) result.current = true;
    }
  }

  if (skipped > 0) {
    notes.push(`The reader skipped ${skipped} lines of the log that are not JSON.`);
  }
  if (unreadable > 0) {
    notes.push(`The reader could not read ${unreadable} log files.`);
  }

  return { transcript: result, notes };
}

/** @type {import('./index.js').Reader} */
export const antigravity = {
  id: 'antigravity',
  available,
  read,
  transcript,
};

export default antigravity;

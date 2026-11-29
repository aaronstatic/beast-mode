// installer/test/fixtures/antigravity-home.js
//
// The fixture builder of the two test files of the Antigravity reader:
// installer/test/reader-antigravity.test.js and
// installer/test/transcript-antigravity.test.js. It writes one data home of
// the Antigravity CLI under os.tmpdir(), in the on-disk shape of Antigravity
// CLI 1.5.18:
//
//   <home>/brain/<id>/.system_generated/logs/transcript_full.jsonl
//   <home>/brain/<id>/.system_generated/subagents/<childId>.json
//   <home>/conversation_summaries.db       (table conversation_summaries)
//   <home>/cache/last_conversations.json
//
// The record builders copy the field names of a real log: "step_index",
// "source", "type", "status", "created_at", "content", and on a
// "PLANNER_RESPONSE" record "model", "input_tokens", "cache_read_tokens",
// "output_tokens", and "tool_calls". The content texts are anonymized
// excerpts of real logs.
//
// The database builder needs node:sqlite. A host with no such module skips
// every test that needs the database, through SQLITE_SKIP. No builder
// writes outside the temp tree, and the caller removes the tree with
// removeFixture() of installer/test/helpers.js.

import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';

/**
 * The node:sqlite module of this host, or null. The load drops the one
 * ExperimentalWarning of Node.js 22, as the reader does, so the test output
 * stays clean.
 *
 * @type {any}
 */
const sqlite = (() => {
  const emit = process.emitWarning;
  process.emitWarning = /** @type {any} */ (
    function (/** @type {any} */ warning, /** @type {any[]} */ ...rest) {
      const text = typeof warning === 'string' ? warning : warning && warning.message;
      if (typeof text === 'string' && text.includes('SQLite')) return;
      return emit.call(process, warning, ...rest);
    }
  );
  try {
    return createRequire(import.meta.url)('node:sqlite');
  } catch {
    return null;
  } finally {
    process.emitWarning = emit;
  }
})();

/** Whether this host holds node:sqlite. Node.js 22.13 and later hold it. */
export const HAS_SQLITE = sqlite !== null && typeof sqlite.DatabaseSync === 'function';

/** The skip message of a test that writes the database, or false. */
export const SQLITE_SKIP = HAS_SQLITE
  ? false
  : 'This host holds no node:sqlite module. Node.js 22.13 and later hold it.';

/** The modification time of a log that a test does not set on purpose. */
export const BASE_TIME = new Date('2026-03-01T12:00:00.000Z');

/**
 * The real path of one target, or the resolved path for a target that does
 * not exist.
 *
 * @param {string} target
 * @returns {string}
 */
export function realPath(target) {
  try {
    return fs.realpathSync(target);
  } catch {
    return path.resolve(target);
  }
}

/**
 * Build one empty data home, a project root, and a second project root.
 *
 * The env object of the tree sets ANTIGRAVITY_APP_DATA_DIR, HOME,
 * CLAUDE_CONFIG_DIR, and DSH_HOME to the temp tree, so no read reaches the
 * real home directory.
 *
 * @returns {{ root: string, home: string, projectRoot: string, cwd: string, otherRoot: string, env: Record<string, string> }}
 */
export function createHome() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-antigravity-'));
  const home = path.join(root, 'agy');
  const projectRoot = path.join(root, 'project');
  const otherRoot = path.join(root, 'other');
  fs.mkdirSync(path.join(home, 'brain'), { recursive: true });
  fs.mkdirSync(projectRoot);
  fs.mkdirSync(otherRoot);
  return {
    root,
    home,
    projectRoot,
    cwd: realPath(projectRoot),
    otherRoot,
    env: {
      ANTIGRAVITY_APP_DATA_DIR: home,
      HOME: root,
      CLAUDE_CONFIG_DIR: path.join(root, 'claude'),
      DSH_HOME: path.join(root, 'dsh'),
    },
  };
}

/**
 * The file:// URI of one path, as Antigravity writes it.
 *
 * @param {string} target
 * @returns {string}
 */
export function uri(target) {
  return url.pathToFileURL(target).href;
}

/**
 * The ISO 8601 time of one minute of 10:00 UTC on 2026-03-01, in the
 * second-precision form of Antigravity.
 *
 * @param {number} minute
 * @returns {string}
 */
export function at(minute) {
  return new Date(Date.UTC(2026, 2, 1, 10, minute)).toISOString().replace('.000Z', 'Z');
}

/**
 * The normalized form of at(), as the reader returns it.
 *
 * @param {number} minute
 * @returns {string}
 */
export function iso(minute) {
  return new Date(Date.UTC(2026, 2, 1, 10, minute)).toISOString();
}

/**
 * One "USER_INPUT" record, with the wrapper of Antigravity.
 *
 * @param {number} step
 * @param {number} minute
 * @param {string} text
 * @returns {Record<string, any>}
 */
export function user(step, minute, text) {
  return {
    step_index: step,
    source: 'USER_EXPLICIT',
    type: 'USER_INPUT',
    status: 'DONE',
    created_at: at(minute),
    content:
      `<USER_REQUEST>\n${text}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\n` +
      'The current local time is: 2026-03-01T21:00:00+11:00.\n</ADDITIONAL_METADATA>',
  };
}

/**
 * One "PLANNER_RESPONSE" record: one assistant request.
 *
 * @param {number} step
 * @param {number} minute
 * @param {{ model?: string, input?: number, cacheRead?: number, output?: number, calls?: { name: string, args?: unknown }[], content?: string }} [opts]
 * @returns {Record<string, any>}
 */
export function response(step, minute, opts = {}) {
  /** @type {Record<string, any>} */
  const record = {
    step_index: step,
    source: 'MODEL',
    type: 'PLANNER_RESPONSE',
    status: 'DONE',
    created_at: at(minute),
    input_tokens: opts.input ?? 0,
    cache_read_tokens: opts.cacheRead ?? 0,
    output_tokens: opts.output ?? 0,
  };
  if (opts.model !== undefined) record.model = opts.model;
  if (opts.content !== undefined) record.content = opts.content;
  if (opts.calls !== undefined) record.tool_calls = opts.calls;
  return record;
}

/**
 * One "GENERIC" record: the result of one tool call. A failed call carries
 * "status" "ERROR" and an "error" field, as Antigravity writes it.
 *
 * @param {number} step
 * @param {number} minute
 * @param {string} text The result text after the time lines.
 * @param {{ error?: string | null, status?: string }} [opts]
 * @returns {Record<string, any>}
 */
export function result(step, minute, text, opts = {}) {
  const stamp = '2026-03-01T21:00:00+11:00';
  /** @type {Record<string, any>} */
  const record = {
    step_index: step,
    source: 'MODEL',
    type: 'GENERIC',
    status: opts.status ?? (opts.error === undefined ? 'DONE' : 'ERROR'),
    created_at: at(minute),
  };
  if (opts.error !== undefined && opts.error !== null) record.error = opts.error;
  record.content = `Created At: ${stamp}\nCompleted At: ${stamp}\n${text}`;
  return record;
}

/**
 * One "SYSTEM_MESSAGE" record that carries one agent message.
 *
 * @param {number} step
 * @param {number} minute
 * @param {string} sender The conversation id of the sender.
 * @param {string} text
 * @returns {Record<string, any>}
 */
export function mail(step, minute, sender, text) {
  return {
    step_index: step,
    source: 'SYSTEM',
    type: 'SYSTEM_MESSAGE',
    status: 'DONE',
    created_at: at(minute),
    content:
      'The following is a <SYSTEM_MESSAGE> not actually sent by the user. It is provided by the system as important information to pay attention to.\n\n' +
      `<SYSTEM_MESSAGE>\n[Message] timestamp=${at(minute)} sender=${sender} priority=MESSAGE_PRIORITY_HIGH content=${text}\n</SYSTEM_MESSAGE>`,
  };
}

/**
 * One "SYSTEM_MESSAGE" record of the harness itself.
 *
 * @param {number} step
 * @param {number} minute
 * @returns {Record<string, any>}
 */
export function reminder(step, minute) {
  return {
    step_index: step,
    source: 'SYSTEM',
    type: 'SYSTEM_MESSAGE',
    status: 'DONE',
    created_at: at(minute),
    content: '<SYSTEM_MESSAGE>\nReminder: work efficiently.\n</SYSTEM_MESSAGE>',
  };
}

/**
 * The result text of one "invoke_subagent" call that names its child.
 *
 * @param {string} child The child conversation id.
 * @param {string} workspace The workspace path of the child.
 * @returns {string}
 */
export function spawned(child, workspace) {
  return (
    'Created the following subagent:\n' +
    JSON.stringify({ conversationId: child, workspaceUris: [uri(workspace)] }, null, 2) +
    '\nThe subagent will send you a message when it has completed its task or requires guidance.'
  );
}

/**
 * Write the log of one conversation, and set its modification time.
 *
 * @param {{ home: string }} tree
 * @param {string} id The conversation id.
 * @param {(Record<string, any> | string)[]} records A string is written as one raw line.
 * @param {{ mtime?: Date, name?: string }} [opts]
 * @returns {string} The absolute path of the log.
 */
export function writeLog(tree, id, records, opts = {}) {
  const logs = path.join(tree.home, 'brain', id, '.system_generated', 'logs');
  fs.mkdirSync(logs, { recursive: true });
  const file = path.join(logs, opts.name ?? 'transcript_full.jsonl');
  const lines = records.map((record) => (typeof record === 'string' ? record : JSON.stringify(record)));
  fs.writeFileSync(file, `${lines.join('\n')}\n`);
  const mtime = opts.mtime ?? BASE_TIME;
  fs.utimesSync(file, mtime, mtime);
  return file;
}

/**
 * Write one subagent link in the directory of the parent.
 *
 * @param {{ home: string }} tree
 * @param {string} parent
 * @param {string} child
 * @param {{ workspaces?: string[], spawnStepIndex?: number }} [opts]
 * @returns {void}
 */
export function writeLink(tree, parent, child, opts = {}) {
  const directory = path.join(tree.home, 'brain', parent, '.system_generated', 'subagents');
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(
    path.join(directory, `${child}.json`),
    JSON.stringify({
      conversationId: child,
      subagentDescriptor: { typeName: 'self', role: 'Fixture Role' },
      state: 'SUBAGENT_STATE_ALIVE',
      spawnStepIndex: opts.spawnStepIndex ?? 0,
      workspaceUris: (opts.workspaces ?? []).map(uri),
    })
  );
}

/**
 * Write the workspace database, with one row for each conversation. The
 * table carries the columns that the reader reads, and two more of the real
 * schema.
 *
 * @param {{ home: string }} tree
 * @param {{ id: string, parent?: string, workspaces: string[] }[]} rows
 * @returns {void}
 */
export function writeDatabase(tree, rows) {
  const db = new sqlite.DatabaseSync(path.join(tree.home, 'conversation_summaries.db'));
  try {
    db.exec(
      'CREATE TABLE conversation_summaries (' +
        'conversation_id text, title text NOT NULL DEFAULT "", ' +
        'last_modified_time datetime NOT NULL DEFAULT "", workspace_uris text NOT NULL, ' +
        'parent_conversation_id text NOT NULL DEFAULT "", PRIMARY KEY (conversation_id))'
    );
    const insert = db.prepare(
      'INSERT INTO conversation_summaries (conversation_id, workspace_uris, parent_conversation_id) VALUES (?, ?, ?)'
    );
    for (const row of rows) {
      insert.run(row.id, JSON.stringify(row.workspaces.map(uri)), row.parent ?? '');
    }
  } finally {
    db.close();
  }
}

/**
 * Write cache/last_conversations.json: one workspace path to one id.
 *
 * @param {{ home: string }} tree
 * @param {Record<string, string>} map
 * @returns {void}
 */
export function writeLastConversations(tree, map) {
  const directory = path.join(tree.home, 'cache');
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'last_conversations.json'), JSON.stringify(map, null, 2));
}

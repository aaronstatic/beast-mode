// installer/test/fixtures/opencode-home.js
//
// The fixture builder of the two test files of the OpenCode reader:
// installer/test/reader-opencode.test.js and
// installer/test/transcript-opencode.test.js. It writes one data root of
// OpenCode under os.tmpdir(), in the store shape of OpenCode 2.4.3 that task
// 7.1 recorded:
//
//   <data>/opencode/opencode.db    tables session_v2, session_message, session_part
//
// The tables carry the columns that the reader reads and more of the real
// schema, in the real column order, with the real NOT NULL marks. The
// session rows carry "tokens_*" totals far above the message sums, as a real
// store does (hidden calls such as the title of a session), so a test of the
// exact numbers proves that the reader never reads them. The record builders
// copy the measured "data" shapes: a user message holds "time" and "text", an
// assistant message holds "time", "agent", "model", "content", "finish",
// "cost", and "tokens", a failed one holds "error" and no "tokens", an
// interrupted one holds neither, a synthetic message holds the report of a
// subagent, and a tool part holds "name" and "state" with "status", "input",
// "content", "metadata", and "error". Every time is epoch milliseconds.
//
// The store builder needs node:sqlite. A host with no such module skips
// every test that needs the store, through SQLITE_SKIP. touchStore() writes
// an empty store file with no node:sqlite, for the availability tests that
// open nothing, so those tests run on every host. No builder writes outside
// the temp tree, and the caller removes the tree with removeFixture() of
// installer/test/helpers.js. The env object of the tree points XDG_DATA_HOME
// at the tree, so no read reaches the real store under ~/.local/share.

import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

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

/** The skip message of a test that writes the store, or false. */
export const SQLITE_SKIP = HAS_SQLITE
  ? false
  : 'This host holds no node:sqlite module. Node.js 22.13 and later hold it.';

/** The model of an assistant message that names none. */
export const MODEL = 'claude-sonnet-5';

/** The "tokens_*" total of every session row: far above every message sum of a fixture. */
export const ROW_TOKENS = 999999;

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
 * Build one empty data root, a project root, and a second project root.
 *
 * The env object of the tree sets XDG_DATA_HOME, HOME, CLAUDE_CONFIG_DIR,
 * DSH_HOME, and ANTIGRAVITY_APP_DATA_DIR to the temp tree, so no read
 * reaches the real home directory. The store file does not exist yet.
 *
 * @returns {{ root: string, data: string, store: string, projectRoot: string, cwd: string, otherRoot: string, env: Record<string, string> }}
 */
export function createHome() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-opencode-'));
  const data = path.join(root, 'xdg-data');
  const store = path.join(data, 'opencode', 'opencode.db');
  const projectRoot = path.join(root, 'project');
  const otherRoot = path.join(root, 'other');
  fs.mkdirSync(path.dirname(store), { recursive: true });
  fs.mkdirSync(projectRoot);
  fs.mkdirSync(otherRoot);
  return {
    root,
    data,
    store,
    projectRoot,
    cwd: realPath(projectRoot),
    otherRoot,
    env: {
      XDG_DATA_HOME: data,
      HOME: root,
      CLAUDE_CONFIG_DIR: path.join(root, 'claude'),
      DSH_HOME: path.join(root, 'dsh'),
      ANTIGRAVITY_APP_DATA_DIR: path.join(root, 'agy'),
    },
  };
}

/**
 * The epoch milliseconds of one minute of 10:00 UTC on 2026-03-01.
 *
 * @param {number} minute
 * @returns {number}
 */
export function ms(minute) {
  return Date.UTC(2026, 2, 1, 10, minute);
}

/**
 * The ISO 8601 form of ms(), as the reader returns it.
 *
 * @param {number} minute
 * @returns {string}
 */
export function iso(minute) {
  return new Date(ms(minute)).toISOString();
}

/**
 * One row of session_v2.
 *
 * @typedef {Object} SessionRow
 * @property {string} id
 * @property {string | null} parent The parent session, or null for a top-level session.
 * @property {string} directory
 * @property {number} created Epoch milliseconds.
 * @property {number} updated Epoch milliseconds.
 * @property {string | null} agent The subagent name of a child, null on a top-level session.
 */

/**
 * One row of session_message. An object "data" is written as JSON, and a
 * string as raw text.
 *
 * @typedef {Object} MessageRow
 * @property {string} id
 * @property {string} session
 * @property {string} type
 * @property {number} seq
 * @property {number} created
 * @property {number} updated
 * @property {unknown} data
 */

/**
 * One row of session_part. An object "data" is written as JSON, and a string
 * as raw text.
 *
 * @typedef {Object} PartRow
 * @property {string} message
 * @property {string} session
 * @property {number} ordinal
 * @property {string} type
 * @property {string | null} callId
 * @property {number} created
 * @property {number} updated
 * @property {unknown} data
 */

/**
 * One legacy session of the OpenCode 1 tables, with one assistant message.
 *
 * @typedef {{ id: string, directory: string, created: number }} LegacyRow
 */

/**
 * One session row. A child carries the subagent name "general" unless the
 * test names one.
 *
 * @param {string} id
 * @param {string} directory
 * @param {number} created
 * @param {{ parent?: string, updated?: number, agent?: string }} [opts]
 * @returns {SessionRow}
 */
export function session(id, directory, created, opts = {}) {
  const parent = opts.parent ?? null;
  return {
    id,
    parent,
    directory,
    created,
    updated: opts.updated ?? created,
    agent: opts.agent ?? (parent === null ? null : 'general'),
  };
}

/**
 * One "user" message: the typed text, or the task of a subagent.
 *
 * @param {string} id
 * @param {string} sessionId
 * @param {number} seq
 * @param {number} created
 * @param {string} text
 * @param {{ updated?: number, files?: unknown[] }} [opts]
 * @returns {MessageRow}
 */
export function user(id, sessionId, seq, created, text, opts = {}) {
  /** @type {Record<string, unknown>} */
  const data = { time: { created }, text };
  if (opts.files !== undefined) data.files = opts.files;
  return { id, session: sessionId, type: 'user', seq, created, updated: opts.updated ?? created, data };
}

/**
 * One "assistant" message: one request. "cost" defaults to 0, as a token-plan
 * provider writes it, and null leaves the field out. "outcome" "failed"
 * writes "finish" "error" with an "error" object and no "tokens", and
 * "interrupted" writes "time", "agent", "model", and "content" alone.
 *
 * @param {string} id
 * @param {string} sessionId
 * @param {number} seq
 * @param {number} created
 * @param {{
 *   model?: string,
 *   agent?: string,
 *   input?: number,
 *   output?: number,
 *   reasoning?: number,
 *   cacheRead?: number,
 *   cacheWrite?: number,
 *   cost?: number | null,
 *   finish?: string,
 *   outcome?: 'done' | 'failed' | 'interrupted',
 *   updated?: number,
 * }} [opts]
 * @returns {MessageRow}
 */
export function assistant(id, sessionId, seq, created, opts = {}) {
  const model = { id: opts.model ?? MODEL, providerID: 'fixture', variant: 'default' };
  const agent = opts.agent ?? 'build';
  /** @type {Record<string, unknown>} */
  let data;
  if (opts.outcome === 'interrupted') {
    data = { time: { created }, agent, model, content: [] };
  } else if (opts.outcome === 'failed') {
    data = {
      time: { created, completed: created + 1000 },
      agent,
      model,
      content: [],
      snapshot: 'snapshot-fixture',
      finish: 'error',
      error: { type: 'APIError', message: 'The provider refused the request.', status: 500 },
    };
  } else {
    const finish = opts.finish ?? 'stop';
    data = {
      time: { created, firstToken: created + 100, streamed: created + 200, completed: created + 300 },
      agent,
      model,
      content: [],
      finish,
      rawFinish: finish,
    };
    if (opts.cost !== null) data.cost = opts.cost ?? 0;
    data.tokens = {
      input: opts.input ?? 0,
      output: opts.output ?? 0,
      reasoning: opts.reasoning ?? 0,
      cache: { read: opts.cacheRead ?? 0, write: opts.cacheWrite ?? 0 },
    };
  }
  return { id, session: sessionId, type: 'assistant', seq, created, updated: opts.updated ?? created, data };
}

/**
 * One "synthetic" message: the report of a subagent to its parent.
 *
 * @param {string} id
 * @param {string} sessionId
 * @param {number} seq
 * @param {number} created
 * @param {{ child: string, agent: string, state: 'completed' | 'error', text: string }} report
 * @returns {MessageRow}
 */
export function synthetic(id, sessionId, seq, created, report) {
  return {
    id,
    session: sessionId,
    type: 'synthetic',
    seq,
    created,
    updated: created,
    data: {
      metadata: { source: 'subagent', childID: report.child, agent: report.agent, state: report.state },
      time: { created },
      text: report.text,
      description: 'The subagent reports.',
    },
  };
}

/**
 * One "idle" message: the end of a turn.
 *
 * @param {string} id
 * @param {string} sessionId
 * @param {number} seq
 * @param {number} created
 * @param {'succeeded' | 'failed' | 'interrupted'} [outcome]
 * @returns {MessageRow}
 */
export function idle(id, sessionId, seq, created, outcome = 'succeeded') {
  return { id, session: sessionId, type: 'idle', seq, created, updated: created, data: { time: { created }, outcome } };
}

/**
 * One raw message row, for a "data" value that does not parse.
 *
 * @param {string} id
 * @param {string} sessionId
 * @param {string} type
 * @param {number} seq
 * @param {number} created
 * @param {string} data
 * @returns {MessageRow}
 */
export function rawMessage(id, sessionId, type, seq, created, data) {
  return { id, session: sessionId, type, seq, created, updated: created, data };
}

/**
 * One "tool" part: one call. "status" defaults to "completed". A completed
 * part carries "content" with the output text, and "metadata" when the test
 * names it. A running part carries the input alone. A streaming part
 * carries the raw input text. An error part carries "error" with the
 * message.
 *
 * @param {string} message
 * @param {string} sessionId
 * @param {number} ordinal
 * @param {number} created
 * @param {string} name
 * @param {{
 *   status?: 'completed' | 'running' | 'streaming' | 'error',
 *   input?: unknown,
 *   raw?: string,
 *   output?: string,
 *   metadata?: Record<string, unknown>,
 *   error?: string,
 *   updated?: number,
 * }} [opts]
 * @returns {PartRow}
 */
export function tool(message, sessionId, ordinal, created, name, opts = {}) {
  const callId = `call_${message}_${ordinal}`;
  const status = opts.status ?? 'completed';
  /** @type {Record<string, unknown>} */
  let state;
  if (status === 'streaming') {
    state = { status, input: opts.raw ?? '' };
  } else if (status === 'error') {
    state = { status, input: opts.input ?? {}, error: { message: opts.error ?? 'The tool failed.' } };
  } else if (status === 'running') {
    state = { status, input: opts.input ?? {} };
  } else {
    state = { status, input: opts.input ?? {}, content: [{ type: 'text', text: opts.output ?? '' }] };
    if (opts.metadata !== undefined) state.metadata = opts.metadata;
  }
  return {
    message,
    session: sessionId,
    ordinal,
    type: 'tool',
    callId,
    created,
    updated: opts.updated ?? created,
    data: {
      type: 'tool',
      id: callId,
      name,
      executed: false,
      state,
      time: { created, ran: created + 10, completed: created + 20 },
    },
  };
}

/**
 * One "text" part: assistant text, which gives no step.
 *
 * @param {string} message
 * @param {string} sessionId
 * @param {number} ordinal
 * @param {number} created
 * @param {string} body
 * @returns {PartRow}
 */
export function text(message, sessionId, ordinal, created, body) {
  return { message, session: sessionId, ordinal, type: 'text', callId: null, created, updated: created, data: { type: 'text', text: body } };
}

/**
 * One "reasoning" part: assistant thinking, which gives no step.
 *
 * @param {string} message
 * @param {string} sessionId
 * @param {number} ordinal
 * @param {number} created
 * @param {string} body
 * @returns {PartRow}
 */
export function reasoning(message, sessionId, ordinal, created, body) {
  return {
    message,
    session: sessionId,
    ordinal,
    type: 'reasoning',
    callId: null,
    created,
    updated: created,
    data: { type: 'reasoning', text: body, native: {}, time: { created } },
  };
}

/**
 * One raw part row, for a "data" value that does not parse.
 *
 * @param {string} message
 * @param {string} sessionId
 * @param {number} ordinal
 * @param {number} created
 * @param {string} data
 * @returns {PartRow}
 */
export function rawPart(message, sessionId, ordinal, created, data) {
  return { message, session: sessionId, ordinal, type: 'tool', callId: null, created, updated: created, data };
}

/** The V2 tables of OpenCode 2.4.3, with the columns that the reader reads and more of the real schema. */
const V2_SCHEMA = [
  'CREATE TABLE session_v2 (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, workspace_id TEXT, parent_id TEXT,',
  '  slug TEXT NOT NULL, directory TEXT NOT NULL, path TEXT, title TEXT, version TEXT NOT NULL, cost REAL NOT NULL,',
  '  tokens_input INTEGER NOT NULL, tokens_output INTEGER NOT NULL, tokens_reasoning INTEGER NOT NULL,',
  '  tokens_cache_read INTEGER NOT NULL, tokens_cache_write INTEGER NOT NULL, agent TEXT, model TEXT,',
  '  time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, time_idle INTEGER, idle_outcome TEXT, time_busy INTEGER);',
  'CREATE INDEX session_v2_parent_idx ON session_v2 (parent_id);',
  'CREATE INDEX session_v2_project_idx ON session_v2 (project_id);',
  'CREATE TABLE session_message (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, type TEXT NOT NULL, seq INTEGER NOT NULL,',
  '  time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL);',
  'CREATE INDEX session_message_session_seq_idx ON session_message (session_id, seq);',
  'CREATE INDEX session_message_session_type_seq_idx ON session_message (session_id, type, seq);',
  'CREATE TABLE session_part (message_id TEXT NOT NULL, session_id TEXT NOT NULL, ordinal INTEGER NOT NULL, type TEXT NOT NULL,',
  '  call_id TEXT, time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL,',
  '  PRIMARY KEY (message_id, ordinal));',
  'CREATE INDEX session_part_session_message_idx ON session_part (session_id, message_id, ordinal);',
].join('\n');

/** The V1 tables of OpenCode 1, which a store of OpenCode 2 keeps for migrated legacy data. */
const V1_SCHEMA = [
  'CREATE TABLE session (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, parent_id TEXT, directory TEXT NOT NULL,',
  '  title TEXT NOT NULL, version TEXT NOT NULL, time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL);',
  'CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, time_created INTEGER NOT NULL,',
  '  time_updated INTEGER NOT NULL, data TEXT NOT NULL);',
  'CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT NOT NULL, session_id TEXT NOT NULL,',
  '  time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL);',
].join('\n');

/**
 * The "data" column of one row: JSON for an object, the raw text for a
 * string.
 *
 * @param {unknown} data
 * @returns {string}
 */
function column(data) {
  return typeof data === 'string' ? data : JSON.stringify(data);
}

/**
 * Write the store of a test from scratch, in WAL mode as OpenCode keeps it.
 * "legacy" rows land in the OpenCode 1 tables, which the reader never reads.
 * "v2: false" writes no V2 table, the store of OpenCode 1.
 *
 * @param {{ store: string }} tree
 * @param {{ sessions?: SessionRow[], messages?: MessageRow[], parts?: PartRow[], legacy?: LegacyRow[] }} [rows]
 * @param {{ v2?: boolean, file?: string }} [opts]
 * @returns {string} The absolute path of the store.
 */
export function writeStore(tree, rows = {}, opts = {}) {
  const { sessions = [], messages = [], parts = [], legacy = [] } = rows;
  const file = opts.file ?? tree.store;
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(`${file}${suffix}`, { force: true });
  fs.mkdirSync(path.dirname(file), { recursive: true });

  const db = new sqlite.DatabaseSync(file);
  try {
    db.exec('PRAGMA journal_mode = WAL');
    const v2 = opts.v2 !== false;
    if (v2) db.exec(V2_SCHEMA);
    if (!v2 || legacy.length > 0) db.exec(V1_SCHEMA);
    db.exec('BEGIN');

    if (v2) {
      const insertSession = db.prepare(
        'INSERT INTO session_v2 (id, project_id, parent_id, slug, directory, path, title, version, cost, ' +
          'tokens_input, tokens_output, tokens_reasoning, tokens_cache_read, tokens_cache_write, agent, model, ' +
          'time_created, time_updated, time_idle, idle_outcome, time_busy) ' +
          'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      );
      for (const row of sessions) {
        insertSession.run(
          row.id,
          'prj_fixture',
          row.parent,
          row.id,
          row.directory,
          '',
          `title of ${row.id}`,
          '2.4.3',
          99,
          ROW_TOKENS,
          ROW_TOKENS,
          ROW_TOKENS,
          ROW_TOKENS,
          ROW_TOKENS,
          row.agent,
          JSON.stringify({ id: MODEL, providerID: 'fixture' }),
          row.created,
          row.updated,
          row.updated,
          'succeeded',
          row.created
        );
      }
      const insertMessage = db.prepare(
        'INSERT INTO session_message (id, session_id, type, seq, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?, ?, ?)'
      );
      for (const row of messages) {
        insertMessage.run(row.id, row.session, row.type, row.seq, row.created, row.updated, column(row.data));
      }
      const insertPart = db.prepare(
        'INSERT INTO session_part (message_id, session_id, ordinal, type, call_id, time_created, time_updated, data) ' +
          'VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      );
      for (const row of parts) {
        insertPart.run(row.message, row.session, row.ordinal, row.type, row.callId, row.created, row.updated, column(row.data));
      }
    }

    const insertLegacy = legacy.length > 0
      ? db.prepare(
          'INSERT INTO session (id, project_id, parent_id, directory, title, version, time_created, time_updated) ' +
            'VALUES (?, ?, NULL, ?, ?, ?, ?, ?)'
        )
      : null;
    const insertLegacyMessage = legacy.length > 0
      ? db.prepare('INSERT INTO message (id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?)')
      : null;
    for (const row of legacy) {
      insertLegacy?.run(row.id, 'prj_fixture', row.directory, `title of ${row.id}`, '1.18.0', row.created, row.created);
      insertLegacyMessage?.run(
        `msg_${row.id}`,
        row.id,
        row.created,
        row.created,
        JSON.stringify({
          role: 'assistant',
          modelID: 'legacy-model',
          providerID: 'fixture',
          cost: 1,
          tokens: { input: 777, output: 7, reasoning: 0, cache: { read: 0, write: 0 } },
        })
      );
    }

    db.exec('COMMIT');
  } finally {
    db.close();
  }
  return file;
}

/**
 * Write an empty store file, with no node:sqlite. The availability check
 * reads the path alone, so a test of it runs on every host. SQLite reads an
 * empty file as a store with no table.
 *
 * @param {{ store: string }} tree
 * @param {string} [file] Defaults to the store of the tree.
 * @returns {string} The absolute path of the file.
 */
export function touchStore(tree, file = tree.store) {
  for (const suffix of ['-wal', '-shm']) fs.rmSync(`${file}${suffix}`, { force: true });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '');
  return file;
}

// installer/test/reader-antigravity.test.js
//
// The tests of the Antigravity token reader of installer/readers/antigravity.js:
// a parent, its subagent, and a nested subagent with their exact numbers, the
// workspace match of the database, a subagent in a workspace of its own, a
// conversation of another project, a database row with no log, a log with no
// step, the fallback of a host with no node:sqlite and its note, a database
// that the reader cannot read, the note of the skipped lines, a repeated step
// index, the window, the trailing slash and the symbolic link of the project
// root, the cut log, an unread log, the availability check, and the two
// guards of read().
//
// Every test builds its own data home under os.tmpdir() with the builders of
// test/fixtures/antigravity-home.js, and removes it. Every read passes an env
// object that sets ANTIGRAVITY_APP_DATA_DIR and HOME to the temp tree, so no
// test reads the real home directory. A test that writes the database
// carries the option { skip: SQLITE_SKIP }, and every fallback test sets
// BEAST_MODE_SQLITE to "none", so it runs the same way on every host.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import antigravity, { available, read } from '../readers/antigravity.js';
import {
  SQLITE_SKIP,
  createHome,
  iso,
  response,
  result,
  user,
  writeDatabase,
  writeLastConversations,
  writeLink,
  writeLog,
} from './fixtures/antigravity-home.js';
import { removeFixture } from './helpers.js';

/** The ids of the fixture conversations. Each one has the shape of a real id. */
const PARENT = 'a1a1a1a1-0000-4000-8000-000000000001';
const SUB = 'b2b2b2b2-0000-4000-8000-000000000002';
const NESTED = 'c3c3c3c3-0000-4000-8000-000000000003';
const FOREIGN = 'd4d4d4d4-0000-4000-8000-000000000004';
const GHOST = 'e5e5e5e5-0000-4000-8000-000000000005';
const EMPTY = 'f6f6f6f6-0000-4000-8000-000000000006';
const OLDER = '17171717-0000-4000-8000-000000000007';

/** The model of the fixture steps. */
const MODEL = 'gemini-4-neon-high';

/** The note of a call that names no project root. */
const NO_ROOT_NOTE =
  'The caller named no project root, so the reader read no conversation log of Antigravity.';

/** The tail of every fallback note, after the reason. */
const FALLBACK_TAIL =
  ' The reader matched the project through cache/last_conversations.json and the subagent links instead, ' +
  'and that map names only the newest top-level conversation of each workspace, so older conversations are missing. ' +
  'Run Node.js 22.13 or later, which holds node:sqlite, to read every conversation.';

/** The fallback note of a run with BEAST_MODE_SQLITE "none". */
const SQLITE_OFF_NOTE =
  'BEAST_MODE_SQLITE holds "none", so the reader read no conversation database of Antigravity.' + FALLBACK_TAIL;

/** The skip message of the mode 000 test, or false for a host that runs it. */
const ROOT_SKIP =
  typeof process.getuid === 'function' && process.getuid() !== 0
    ? false
    : 'This process runs as root, or this host holds no user id, so mode 000 stops no read.';

/** The skip message of the symlink test, or false for a host that runs it. */
const SYMLINK_SKIP = canSymlink() ? false : 'This host refuses a symbolic link to this process.';

/**
 * Whether this host lets this process make a symbolic link. The probe
 * writes one directory under os.tmpdir(), and it removes that directory
 * again.
 *
 * @returns {boolean}
 */
function canSymlink() {
  const probe = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-antigravity-probe-'));
  try {
    fs.mkdirSync(path.join(probe, 'target'));
    fs.symlinkSync(path.join(probe, 'target'), path.join(probe, 'link'), 'dir');
    return true;
  } catch {
    return false;
  } finally {
    removeFixture(probe);
  }
}

/**
 * The ids of an answer, in answer order.
 *
 * @param {{ sessions: Record<string, any>[] }} answer
 * @returns {string[]}
 */
function ids(answer) {
  return answer.sessions.map((session) => session.id);
}

/**
 * Write the logs of the main fixture: the parent with three steps, its
 * subagent with one step, a nested subagent with one step, a conversation of
 * the other project, and a log with no step. The ghost conversation holds no
 * log at all.
 *
 * @param {ReturnType<typeof createHome>} tree
 * @returns {void}
 */
function writeMainLogs(tree) {
  writeLog(tree, PARENT, [
    user(0, 0, 'Fix the bug'),
    response(1, 1, { model: MODEL, input: 9000, cacheRead: 0, output: 500, calls: [{ name: 'run_command', args: { CommandLine: 'ls' } }] }),
    result(2, 2, 'Command exited with code 0.'),
    response(3, 3, { model: MODEL, input: 2000, cacheRead: 8000, output: 100 }),
    response(4, 4, { model: 'gemini-4-flash', input: 1000, cacheRead: 9000, output: 40 }),
  ]);
  writeLog(tree, SUB, [response(0, 5, { model: MODEL, input: 500, cacheRead: 1500, output: 20 })]);
  writeLog(tree, NESTED, [response(0, 6, { model: 'gemini-4-flash', input: 100, output: 5 })]);
  writeLog(tree, FOREIGN, [response(0, 7, { model: MODEL, input: 1, output: 1 })]);
  writeLog(tree, EMPTY, [user(0, 8, 'Hello')]);
}

/** The whole parent session of writeMainLogs(). */
const PARENT_SESSION = {
  id: PARENT,
  kind: 'parent',
  parent: null,
  model: MODEL,
  steps: 3,
  finalPromptTokens: 10000,
  promptTokens: 29000,
  cacheReadTokens: 17000,
  outputTokens: 640,
  created: iso(0),
  costUsd: null,
};

/** The whole subagent session of writeMainLogs(). */
const SUB_SESSION = {
  id: SUB,
  kind: 'subagent',
  parent: PARENT,
  model: MODEL,
  steps: 1,
  finalPromptTokens: 2000,
  promptTokens: 2000,
  cacheReadTokens: 1500,
  outputTokens: 20,
  created: iso(5),
  costUsd: null,
};

/** The whole nested subagent session of writeMainLogs(). */
const NESTED_SESSION = {
  id: NESTED,
  kind: 'subagent',
  parent: SUB,
  model: 'gemini-4-flash',
  steps: 1,
  finalPromptTokens: 100,
  promptTokens: 100,
  cacheReadTokens: 0,
  outputTokens: 5,
  created: iso(6),
  costUsd: null,
};

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// The database path
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

test('the reader returns the parent, its subagent, and a nested subagent with the exact numbers', {
  skip: SQLITE_SKIP,
}, () => {
  const tree = createHome();
  try {
    writeMainLogs(tree);
    writeDatabase(tree, [
      { id: PARENT, workspaces: [tree.cwd] },
      { id: SUB, parent: PARENT, workspaces: [tree.cwd] },
      // The nested subagent works in a workspace of its own, and it still
      // belongs to the run of its parent.
      { id: NESTED, parent: SUB, workspaces: [tree.otherRoot] },
      { id: FOREIGN, workspaces: [tree.otherRoot] },
      { id: GHOST, workspaces: [tree.cwd] },
      { id: EMPTY, workspaces: [tree.cwd] },
    ]);

    assert.deepEqual(read({ projectRoot: tree.projectRoot, env: tree.env }), {
      sessions: [PARENT_SESSION, SUB_SESSION, NESTED_SESSION],
      notes: [],
    });
  } finally {
    removeFixture(tree.root);
  }
});

test('a subagent link names the parent of a row with no parent, and of a child with no row', {
  skip: SQLITE_SKIP,
}, () => {
  const tree = createHome();
  try {
    writeMainLogs(tree);
    // The database lags: the row of SUB names no parent, and NESTED holds no row.
    writeDatabase(tree, [
      { id: PARENT, workspaces: [tree.cwd] },
      { id: SUB, workspaces: [tree.cwd] },
    ]);
    writeLink(tree, PARENT, SUB, { workspaces: [tree.cwd] });
    writeLink(tree, SUB, NESTED, { workspaces: [tree.cwd] });

    const answer = read({ projectRoot: tree.projectRoot, env: tree.env });
    assert.deepEqual(answer.sessions, [PARENT_SESSION, SUB_SESSION, NESTED_SESSION]);
    assert.deepEqual(answer.notes, []);
  } finally {
    removeFixture(tree.root);
  }
});

test('a trailing slash of the project root changes no answer', { skip: SQLITE_SKIP }, () => {
  const tree = createHome();
  try {
    writeMainLogs(tree);
    writeDatabase(tree, [{ id: PARENT, workspaces: [tree.cwd] }]);
    const plain = read({ projectRoot: tree.projectRoot, env: tree.env });
    assert.deepEqual(read({ projectRoot: `${tree.projectRoot}${path.sep}`, env: tree.env }), plain);
    assert.deepEqual(ids(plain), [PARENT]);
  } finally {
    removeFixture(tree.root);
  }
});

test('the reader reads a project root that is a symbolic link', {
  skip: SQLITE_SKIP || SYMLINK_SKIP,
}, () => {
  const tree = createHome();
  try {
    writeMainLogs(tree);
    // Antigravity writes the real path of the workspace.
    writeDatabase(tree, [{ id: PARENT, workspaces: [tree.cwd] }]);
    const link = path.join(tree.root, 'link');
    fs.symlinkSync(tree.projectRoot, link, 'dir');
    assert.deepEqual(ids(read({ projectRoot: link, env: tree.env })), [PARENT]);
  } finally {
    removeFixture(tree.root);
  }
});

test('a database that the reader cannot read gives the fallback and one note that names it', {
  skip: SQLITE_SKIP,
}, () => {
  const tree = createHome();
  try {
    writeMainLogs(tree);
    const file = path.join(tree.home, 'conversation_summaries.db');
    fs.writeFileSync(file, 'this is no SQLite database');
    writeLastConversations(tree, { [tree.cwd]: PARENT });

    assert.deepEqual(read({ projectRoot: tree.projectRoot, env: tree.env }), {
      sessions: [PARENT_SESSION],
      notes: [`The reader could not read the conversation database at "${file}".${FALLBACK_TAIL}`],
    });
  } finally {
    removeFixture(tree.root);
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// The fallback path
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

test('the fallback reads the newest conversation of the workspace map and the subagent links, and one note names the gap', () => {
  const tree = createHome();
  try {
    writeMainLogs(tree);
    writeLog(tree, OLDER, [response(0, 0, { model: MODEL, input: 7, output: 7 })]);
    writeLastConversations(tree, { [tree.cwd]: PARENT, [tree.otherRoot]: FOREIGN });
    writeLink(tree, PARENT, SUB, { workspaces: [tree.cwd] });
    // A link of another workspace still brings the child, because a subagent
    // belongs to the run of its parent.
    writeLink(tree, SUB, NESTED, { workspaces: [tree.otherRoot] });

    const env = { ...tree.env, BEAST_MODE_SQLITE: 'none' };
    assert.deepEqual(read({ projectRoot: tree.projectRoot, env }), {
      sessions: [PARENT_SESSION, SUB_SESSION, NESTED_SESSION],
      notes: [SQLITE_OFF_NOTE],
    });

    // The older conversation of the project is the gap that the note names.
    assert.ok(!ids(read({ projectRoot: tree.projectRoot, env })).includes(OLDER));
  } finally {
    removeFixture(tree.root);
  }
});

test('the fallback matches the parent of a subagent link of this workspace, when the map names another conversation', () => {
  const tree = createHome();
  try {
    writeMainLogs(tree);
    writeLastConversations(tree, { [tree.cwd]: EMPTY });
    writeLink(tree, PARENT, SUB, { workspaces: [tree.cwd] });

    const answer = read({ projectRoot: tree.projectRoot, env: { ...tree.env, BEAST_MODE_SQLITE: 'none' } });
    assert.deepEqual(answer.sessions, [PARENT_SESSION, SUB_SESSION]);
    assert.deepEqual(answer.notes, [SQLITE_OFF_NOTE]);
  } finally {
    removeFixture(tree.root);
  }
});

test('a fallback with no workspace map gives no session, the fallback note, and the no-match note', () => {
  const tree = createHome();
  try {
    writeMainLogs(tree);
    assert.deepEqual(read({ projectRoot: tree.projectRoot, env: { ...tree.env, BEAST_MODE_SQLITE: 'none' } }), {
      sessions: [],
      notes: [
        SQLITE_OFF_NOTE,
        'No conversation of Antigravity matches this project. ' +
          `The reader looked for the workspace "${path.resolve(tree.projectRoot)}" under "${tree.home}".`,
      ],
    });
  } finally {
    removeFixture(tree.root);
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// The log parse
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

test('a line that is not JSON adds to one note, and a repeated step index keeps the later record', () => {
  const tree = createHome();
  try {
    writeLog(tree, PARENT, [
      response(0, 0, { model: MODEL, input: 1, output: 1 }),
      '{"step_index": 1, "type": "PLANNER_RES',
      response(0, 0, { model: MODEL, input: 300, cacheRead: 700, output: 9 }),
      'not json either',
      response(1, 1, { input: 10, cacheRead: 0, output: 1 }),
    ]);
    writeLastConversations(tree, { [tree.cwd]: PARENT });

    const answer = read({ projectRoot: tree.projectRoot, env: { ...tree.env, BEAST_MODE_SQLITE: 'none' } });
    assert.deepEqual(answer.sessions, [
      {
        id: PARENT,
        kind: 'parent',
        parent: null,
        model: MODEL,
        steps: 2,
        finalPromptTokens: 10,
        promptTokens: 1010,
        cacheReadTokens: 700,
        outputTokens: 10,
        created: iso(0),
        costUsd: null,
      },
    ]);
    assert.deepEqual(answer.notes, [SQLITE_OFF_NOTE, 'The reader skipped 2 lines of the log that are not JSON.']);
  } finally {
    removeFixture(tree.root);
  }
});

test('a log where no step names a model gives "?", and the cut log serves when the full log is absent', () => {
  const tree = createHome();
  try {
    writeLog(tree, PARENT, [response(0, 0, { input: 5, output: 1 })], { name: 'transcript.jsonl' });
    writeLastConversations(tree, { [tree.cwd]: PARENT });

    const [session] = read({ projectRoot: tree.projectRoot, env: { ...tree.env, BEAST_MODE_SQLITE: 'none' } }).sessions;
    assert.equal(session.model, '?');
    assert.equal(session.promptTokens, 5);
  } finally {
    removeFixture(tree.root);
  }
});

test('the window drops an old parent with its subagents, and keeps a parent with no time', () => {
  const tree = createHome();
  try {
    const now = new Date().toISOString();
    writeLog(tree, PARENT, [{ ...response(0, 0, { model: MODEL, input: 1, output: 1 }), created_at: now }]);
    // An old parent, and its subagent of today: the subagent follows its parent.
    writeLog(tree, OLDER, [response(0, 0, { model: MODEL, input: 2, output: 1 })]);
    writeLog(tree, SUB, [{ ...response(0, 0, { model: MODEL, input: 3, output: 1 }), created_at: now }]);
    writeLink(tree, OLDER, SUB, { workspaces: [tree.cwd] });
    // A parent with no time stays in every window.
    const timeless = response(0, 0, { model: MODEL, input: 4, output: 1 });
    delete timeless.created_at;
    writeLog(tree, EMPTY, [timeless]);
    writeLink(tree, EMPTY, NESTED, { workspaces: [tree.cwd] });
    writeLog(tree, NESTED, [response(0, 0, { model: MODEL, input: 5, output: 1 })]);
    writeLastConversations(tree, { [tree.cwd]: PARENT, [tree.root]: OLDER });

    const env = { ...tree.env, BEAST_MODE_SQLITE: 'none' };
    // EMPTY matches through its link, and OLDER through the link of SUB.
    assert.deepEqual(ids(read({ projectRoot: tree.projectRoot, days: null, env })), [
      OLDER, SUB, PARENT, EMPTY, NESTED,
    ]);
    assert.deepEqual(ids(read({ projectRoot: tree.projectRoot, days: 1, env })), [PARENT, EMPTY, NESTED]);
  } finally {
    removeFixture(tree.root);
  }
});

test('a log that refuses a read raises nothing, and one note counts it', { skip: ROOT_SKIP }, () => {
  const tree = createHome();
  const file = writeLog(tree, PARENT, [response(0, 0, { model: MODEL, input: 1, output: 1 })]);
  try {
    writeLastConversations(tree, { [tree.cwd]: PARENT });
    fs.chmodSync(file, 0o000);
    assert.deepEqual(read({ projectRoot: tree.projectRoot, env: { ...tree.env, BEAST_MODE_SQLITE: 'none' } }), {
      sessions: [],
      notes: [SQLITE_OFF_NOTE, 'The reader could not read 1 log files.'],
    });
  } finally {
    fs.chmodSync(file, 0o644);
    removeFixture(tree.root);
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// The guards and the availability check
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

test('read() with no project root raises nothing, and one note names the state', () => {
  assert.deepEqual(read(), { sessions: [], notes: [NO_ROOT_NOTE] });
  assert.deepEqual(read({ projectRoot: '  ', env: {} }), { sessions: [], notes: [NO_ROOT_NOTE] });
});

test('available() reports ok for a data home with a brain directory, and not ok for one with none', () => {
  const tree = createHome();
  try {
    assert.deepEqual(available({ env: tree.env }), { ok: true });

    const absent = path.join(tree.root, 'absent');
    const answer = available({ env: { ANTIGRAVITY_APP_DATA_DIR: absent } });
    assert.equal(answer.ok, false);
    assert.equal(answer.reason, `Antigravity wrote no conversation directory at "${path.join(absent, 'brain')}".`);
    assert.match(answer.fix, /ANTIGRAVITY_APP_DATA_DIR/);

    // A blank variable names no directory, so the reader reads the default
    // data home under HOME.
    const fallback = available({ env: { ANTIGRAVITY_APP_DATA_DIR: '  ', HOME: tree.root } });
    assert.equal(fallback.ok, false);
    assert.match(fallback.reason, /\.gemini[\\/]antigravity-cli[\\/]brain/);
  } finally {
    removeFixture(tree.root);
  }
});

test('the reader imports five Node.js builtin modules only', () => {
  const file = path.join(import.meta.dirname, '..', 'readers', 'antigravity.js');
  const source = fs.readFileSync(file, 'utf8');
  const imported = [...source.matchAll(/^import .+ from '(.+)';$/gm)].map((match) => match[1]);

  assert.deepEqual(imported, ['node:fs', 'node:module', 'node:os', 'node:path', 'node:url']);

  // The default export carries the three fields of the reader contract.
  assert.equal(antigravity.id, 'antigravity');
  assert.equal(antigravity.available, available);
  assert.equal(antigravity.read, read);
});

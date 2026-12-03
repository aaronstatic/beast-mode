// installer/test/reader-opencode.test.js
//
// The tests of the OpenCode token reader of installer/readers/opencode.js
// (section 11.1, the Phase 7 reader cases): a parent, its subagent, and a
// nested subagent with their exact numbers and the totals, the "tokens_*"
// columns that the reader never reads, a failed and an interrupted request,
// the cost rule, a session of another project, a directory that only starts
// with the project root, a folder inside it, a legacy session of the
// OpenCode 1 tables, the trailing slash and the symbolic link of the project
// root, the window, the pass order of the subagents, a row that does not
// parse, a store with no V2 table, a store that SQLite refuses, the
// availability check with its store lookup order and the channel hint,
// BEAST_MODE_SQLITE "none" on a SQLite-only store, the guard of read(), the
// imports and the store steps that the Orca fact shares, and two runs of
// "beast-mode tokens".
//
// Every test builds its own data root under os.tmpdir() with the builders of
// test/fixtures/opencode-home.js, and removes it. Every read passes an env
// object that sets XDG_DATA_HOME and HOME to the temp tree, so no test reads
// the real OpenCode store under ~/.local/share. A test that writes the store
// carries the option { skip: SQLITE_SKIP }. The availability tests and the
// BEAST_MODE_SQLITE "none" tests open no store, so they run on every host.
// The CLI tests set XDG_DATA_HOME to the tree on process.env, point
// ANTIGRAVITY_APP_DATA_DIR, CLAUDE_CONFIG_DIR, and DSH_HOME at absent folders
// of the tree, delete OPENCODE_DB, OPENCODE_SESSION_ID, BEAST_MODE_SQLITE,
// and the three other current-session variables, and restore all ten in a
// finally block.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { main } from '../bin/beast-mode.js';
import { findPluginRoot } from '../lib/source.js';
import * as tokens from '../lib/tokens.js';
import opencode, {
  MEMORY_STORE,
  STORE_CHANNEL_HINT,
  available,
  loadSqlite,
  read,
  resolveOpenCodeStore,
  sqliteOff,
} from '../readers/opencode.js';
import {
  HAS_SQLITE,
  MODEL,
  SQLITE_SKIP,
  assistant,
  createHome,
  idle,
  iso,
  ms,
  rawMessage,
  session,
  synthetic,
  tool,
  touchStore,
  user,
  writeStore,
} from './fixtures/opencode-home.js';
import { removeFixture } from './helpers.js';

/** The plugin root of this repository, for the CLI tests. */
const PLUGIN_ROOT = findPluginRoot(import.meta.dirname);

/**
 * The ids of the fixture sessions. Each one has the shape of a real id: "ses_",
 * twelve characters of time, and fourteen random ones. The ids of one hour
 * share a long prefix, as real ids do.
 */
const PARENT = 'ses_7f3a9c21e4d0Kp2mXq8RtYv4Lw';
const KID = 'ses_7f3a9c21aa10Hd7sNe3QzUc9Bf';
const GRAND = 'ses_7f3a9c219b22Tg5wPa1MxKe6Jr';
const FOREIGN = 'ses_6e0b11f2c3a4Qm8xDf2NhTp5Gy';
const EMPTY = 'ses_7f3a9c2180f3Wb3nRk7EsLa1Pd';
const OLDER = 'ses_7f3b04d1c2e5Yh6jUo9FtMb2Qe';
const LEGACY = 'ses_5d1c0a9b8e7fLg4hVi8GuNc3Rf';
const PREFIXED = 'ses_7f3a9c21c001Ab1cDe2fGh3iJk';
const INSIDE = 'ses_7f3a9c21c002Lm4nOp5qRs6tUv';
const SECOND = 'ses_7f3a9c21d101Xw2eRt5yUi8oPa';
const SKEWED = 'ses_7f3a9c21d102Zx3cVb6nMl9kJh';

/** The second model of the fixture steps. */
const SMALL = 'glm-5';

/** The note of a call that names no project root. */
const NO_ROOT_NOTE = 'The caller named no project root, so the reader read no session of OpenCode.';

/** The fix of a host with no node:sqlite. */
const FIX_SQLITE = 'Run Node.js 22.13 or later, which holds node:sqlite, to read the OpenCode store.';

/** The reason of a run with BEAST_MODE_SQLITE "none". */
const SQLITE_OFF_REASON =
  'BEAST_MODE_SQLITE holds "none", so the reader opens no SQLite store, and OpenCode keeps its sessions in one.';

/** The fix of a data root with no store. */
const FIX_STORE = 'Run OpenCode (opencode) one time, or set XDG_DATA_HOME or OPENCODE_DB to the data of OpenCode.';

/** The hint that the fix of an absent store adds when OPENCODE_DB does not name the store. */
const CHANNEL_HINT =
  'A build of some OpenCode release channels names its store "opencode-<channel>.db". For such a build, set OPENCODE_DB to that file.';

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
  const probe = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-opencode-probe-'));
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
  return answer.sessions.map((entry) => entry.id);
}

/**
 * Write the store of the main fixture: a parent with three requests, its
 * subagent with a request and an interrupted one, a nested subagent in
 * another directory with a request and a failed one, a session of the other
 * project, a session with no request, and a legacy session of the project in
 * the OpenCode 1 tables.
 *
 * @param {ReturnType<typeof createHome>} tree
 * @returns {void}
 */
function writeMainStore(tree) {
  writeStore(tree, {
    sessions: [
      session(PARENT, tree.cwd, ms(0), { updated: ms(9) }),
      session(KID, tree.cwd, ms(5), { parent: PARENT, agent: 'solution-architect' }),
      // The nested subagent names another directory, and it still belongs to
      // the run of its parent.
      session(GRAND, tree.otherRoot, ms(6), { parent: KID }),
      session(FOREIGN, tree.otherRoot, ms(7)),
      session(EMPTY, tree.cwd, ms(8)),
    ],
    messages: [
      user('msg_p1', PARENT, 1, ms(0), 'Fix the bug'),
      assistant('msg_p2', PARENT, 2, ms(1), { input: 9000, output: 400, reasoning: 100, cacheWrite: 2000, cost: 0.25, finish: 'tool-calls' }),
      assistant('msg_p3', PARENT, 3, ms(2), { input: 500, output: 80, reasoning: 20, cacheRead: 10000, cacheWrite: 500, cost: 0.5, finish: 'tool-calls' }),
      synthetic('msg_p4', PARENT, 4, ms(7), { child: KID, agent: 'solution-architect', state: 'completed', text: 'The plan is ready.' }),
      assistant('msg_p5', PARENT, 5, ms(8), { model: SMALL, input: 100, output: 30, cacheRead: 11000 }),
      idle('msg_p6', PARENT, 6, ms(9)),
      user('msg_k1', KID, 1, ms(5), 'Plan the fix'),
      assistant('msg_k2', KID, 2, ms(5), { model: SMALL, input: 300, output: 40, reasoning: 10, cacheRead: 700, cost: null }),
      assistant('msg_k3', KID, 3, ms(6), { model: SMALL, outcome: 'interrupted' }),
      assistant('msg_g1', GRAND, 1, ms(6), { model: SMALL, input: 50, output: 5 }),
      assistant('msg_g2', GRAND, 2, ms(7), { outcome: 'failed' }),
      assistant('msg_f1', FOREIGN, 1, ms(7), { input: 1, output: 1 }),
      user('msg_e1', EMPTY, 1, ms(8), 'Hello'),
    ],
    parts: [
      tool('msg_p2', PARENT, 0, ms(1), 'read', { input: { path: path.join(tree.cwd, 'src', 'a.js') }, output: 'x' }),
      tool('msg_p3', PARENT, 0, ms(2), 'subagent', {
        input: { agent: 'solution-architect', description: 'Plan the fix', prompt: 'Plan the fix' },
        metadata: { sessionID: KID, status: 'running', truncated: false },
      }),
    ],
    legacy: [{ id: LEGACY, directory: tree.cwd, created: ms(0) }],
  });
}

/**
 * The whole parent session of writeMainStore(). Three requests: the prompt of
 * each is the uncached input, the cache write, and the cache read, and the
 * output holds the reasoning. The cost holds 0.25 + 0.5 + 0.
 */
const PARENT_SESSION = {
  id: PARENT,
  kind: 'parent',
  parent: null,
  model: MODEL,
  steps: 3,
  finalPromptTokens: 11100,
  promptTokens: 33100,
  cacheReadTokens: 21000,
  outputTokens: 630,
  created: iso(0),
  costUsd: 0.75,
};

/**
 * The whole subagent session of writeMainStore(). The interrupted request
 * counts as a step with no tokens, so the final prompt is the one of the
 * request before it. No message holds a cost, so the cost is null.
 */
const KID_SESSION = {
  id: KID,
  kind: 'subagent',
  parent: PARENT,
  model: SMALL,
  steps: 2,
  finalPromptTokens: 1000,
  promptTokens: 1000,
  cacheReadTokens: 700,
  outputTokens: 50,
  created: iso(5),
  costUsd: null,
};

/**
 * The whole nested subagent session of writeMainStore(). The failed request
 * counts as a step with no tokens. Its model ties with the model of the first
 * request, and the first request wins. A cost of 0 is a cost.
 */
const GRAND_SESSION = {
  id: GRAND,
  kind: 'subagent',
  parent: KID,
  model: SMALL,
  steps: 2,
  finalPromptTokens: 50,
  promptTokens: 50,
  cacheReadTokens: 0,
  outputTokens: 5,
  created: iso(6),
  costUsd: 0,
};

/**
 * Run one CLI command in this process, with the two streams collected apart.
 *
 * @param {string[]} args
 * @param {string} cwd
 * @returns {{ status: number, out: string, err: string }}
 */
function cli(args, cwd) {
  let out = '';
  let err = '';
  const outSink = {
    write(/** @type {string} */ text) {
      out += text;
      return true;
    },
    isTTY: false,
  };
  const errSink = {
    write(/** @type {string} */ text) {
      err += text;
      return true;
    },
    isTTY: false,
  };
  const status = main([...args, '--plugin-root', PLUGIN_ROOT], {
    stdout: /** @type {any} */ (outSink),
    stderr: /** @type {any} */ (errSink),
    cwd,
  });
  return { status, out, err };
}

/**
 * Run one function with the environment of the CLI tests, and restore every
 * variable afterwards. XDG_DATA_HOME points at the data root of the tree, the
 * three other harness roots point at absent folders of the tree, and the
 * OpenCode variables and the current-session variables are deleted, so no
 * reader reads a store or a log of the host. "extra" sets more variables.
 *
 * @param {ReturnType<typeof createHome>} tree
 * @param {Record<string, string>} extra
 * @param {() => void} body
 * @returns {void}
 */
function withEnv(tree, extra, body) {
  const names = [
    'XDG_DATA_HOME',
    'ANTIGRAVITY_APP_DATA_DIR',
    'CLAUDE_CONFIG_DIR',
    'DSH_HOME',
    'OPENCODE_DB',
    'OPENCODE_SESSION_ID',
    'BEAST_MODE_SQLITE',
    'ANTIGRAVITY_CONVERSATION_ID',
    'CLAUDE_CODE_SESSION_ID',
    'DSH_SESSION_ID',
  ];
  /** @type {Record<string, string | undefined>} */
  const saved = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  try {
    process.env.XDG_DATA_HOME = tree.data;
    process.env.ANTIGRAVITY_APP_DATA_DIR = tree.env.ANTIGRAVITY_APP_DATA_DIR;
    process.env.CLAUDE_CONFIG_DIR = tree.env.CLAUDE_CONFIG_DIR;
    process.env.DSH_HOME = tree.env.DSH_HOME;
    for (const name of names.slice(4)) delete process.env[name];
    Object.assign(process.env, extra);
    body();
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// The exact numbers and the project match
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

test('the reader returns the parent, its subagent, and a nested subagent with the exact numbers, and the totals match', {
  skip: SQLITE_SKIP,
}, () => {
  const tree = createHome();
  try {
    writeMainStore(tree);

    const answer = read({ projectRoot: tree.projectRoot, env: tree.env });
    assert.deepEqual(answer, { sessions: [PARENT_SESSION, KID_SESSION, GRAND_SESSION], notes: [] });

    // The totals sum the message tokens. The "tokens_*" columns of each
    // session row hold 999999, and no number of the answer reaches them.
    assert.deepEqual(tokens.totals(answer.sessions), {
      sessions: 3,
      steps: 7,
      promptTokens: 34150,
      outputTokens: 685,
      subagentShare: 0.0307,
    });
  } finally {
    removeFixture(tree.root);
  }
});

test('a session of another project never appears: another directory, a directory that only starts with the root, a folder inside it, and a legacy session', {
  skip: SQLITE_SKIP,
}, () => {
  const tree = createHome();
  try {
    writeStore(tree, {
      sessions: [
        session(PARENT, tree.cwd, ms(0)),
        session(FOREIGN, tree.otherRoot, ms(1)),
        session(PREFIXED, `${tree.cwd}-old`, ms(2)),
        session(INSIDE, path.join(tree.cwd, 'sub'), ms(3)),
      ],
      messages: [PARENT, FOREIGN, PREFIXED, INSIDE].map((id, index) =>
        assistant(`msg_${index}`, id, 1, ms(index), { input: 10 + index, output: 1 })
      ),
      // The OpenCode 1 tables hold a session of this project, and the reader reads the V2 tables only.
      legacy: [{ id: LEGACY, directory: tree.cwd, created: ms(4) }],
    });

    assert.deepEqual(ids(read({ projectRoot: tree.projectRoot, env: tree.env })), [PARENT]);

    // The other project reads its own session alone.
    const other = read({ projectRoot: tree.otherRoot, env: tree.env });
    assert.deepEqual(ids(other), [FOREIGN]);
    assert.deepEqual(other.notes, []);

    // A project with no session gives one note that names the directory and the store.
    const lonely = path.join(tree.root, 'lonely');
    fs.mkdirSync(lonely);
    assert.deepEqual(read({ projectRoot: lonely, env: tree.env }), {
      sessions: [],
      notes: [`No session of OpenCode matches this project. The reader looked for the directory "${lonely}" in "${tree.store}".`],
    });
  } finally {
    removeFixture(tree.root);
  }
});

test('a trailing slash of the project root and of a session directory changes no answer', { skip: SQLITE_SKIP }, () => {
  const tree = createHome();
  try {
    writeStore(tree, {
      sessions: [session(PARENT, tree.cwd, ms(0)), session(OLDER, `${tree.cwd}${path.sep}`, ms(1))],
      messages: [assistant('msg_1', PARENT, 1, ms(0), { input: 1 }), assistant('msg_2', OLDER, 1, ms(1), { input: 2 })],
    });

    const plain = read({ projectRoot: tree.projectRoot, env: tree.env });
    assert.deepEqual(ids(plain), [PARENT, OLDER]);
    assert.deepEqual(read({ projectRoot: `${tree.projectRoot}${path.sep}`, env: tree.env }), plain);
  } finally {
    removeFixture(tree.root);
  }
});

test('the reader reads a project root that is a symbolic link', { skip: SQLITE_SKIP || SYMLINK_SKIP }, () => {
  const tree = createHome();
  try {
    // OpenCode writes the real path of the workspace.
    writeStore(tree, {
      sessions: [session(PARENT, tree.cwd, ms(0))],
      messages: [assistant('msg_1', PARENT, 1, ms(0), { input: 1 })],
    });
    const link = path.join(tree.root, 'link');
    fs.symlinkSync(tree.projectRoot, link, 'dir');
    assert.deepEqual(ids(read({ projectRoot: link, env: tree.env })), [PARENT]);
  } finally {
    removeFixture(tree.root);
  }
});

test('the window drops an old parent with its subagents, keeps a new parent with every subagent, and a subagent of a parent with no step falls out', {
  skip: SQLITE_SKIP,
}, () => {
  const tree = createHome();
  try {
    const now = Date.now();
    const hour = 60 * 60 * 1000;
    writeStore(tree, {
      sessions: [
        session(OLDER, tree.cwd, now - 10 * 24 * hour),
        // A subagent of today under an old parent follows its parent.
        session(KID, tree.cwd, now - hour, { parent: OLDER }),
        session(PARENT, tree.cwd, now - 2 * hour),
        session(GRAND, tree.cwd, now - hour, { parent: PARENT }),
        // A parent with no request gives no session, so its subagent has no parent in the answer.
        session(EMPTY, tree.cwd, now - 3 * hour),
        session(INSIDE, tree.cwd, now - 3 * hour, { parent: EMPTY }),
      ],
      messages: [
        assistant('msg_o', OLDER, 1, now - 10 * 24 * hour, { input: 1 }),
        assistant('msg_k', KID, 1, now - hour, { input: 2 }),
        assistant('msg_p', PARENT, 1, now - 2 * hour, { input: 3 }),
        assistant('msg_g', GRAND, 1, now - hour, { input: 4 }),
        user('msg_e', EMPTY, 1, now - 3 * hour, 'Hello'),
        assistant('msg_i', INSIDE, 1, now - 3 * hour, { input: 5 }),
      ],
    });

    assert.deepEqual(ids(read({ projectRoot: tree.projectRoot, days: null, env: tree.env })), [OLDER, KID, PARENT, GRAND]);
    assert.deepEqual(ids(read({ projectRoot: tree.projectRoot, days: 1, env: tree.env })), [PARENT, GRAND]);
    assert.deepEqual(ids(read({ projectRoot: tree.projectRoot, days: 30, env: tree.env })), [OLDER, KID, PARENT, GRAND]);
  } finally {
    removeFixture(tree.root);
  }
});

test('the subagents of a parent come in pass order: creation order inside a pass, and a subagent older than its parent one pass later', {
  skip: SQLITE_SKIP,
}, () => {
  const tree = createHome();
  try {
    // PARENT has two subagents, KID at minute 1 and SECOND at minute 3. GRAND, a subagent of KID, starts at
    // minute 2, between them. SKEWED, a subagent of SECOND, holds a time before KID (a clock that went back), so
    // the walk takes it one pass after the other three. A walk by level would put SECOND before GRAND, and plain
    // creation order would put SKEWED first. The rows go in out of order, so the order of the store plays no part.
    writeStore(tree, {
      sessions: [
        session(SKEWED, tree.cwd, ms(1) - 1000, { parent: SECOND }),
        session(SECOND, tree.cwd, ms(3), { parent: PARENT }),
        session(GRAND, tree.cwd, ms(2), { parent: KID }),
        session(KID, tree.cwd, ms(1), { parent: PARENT }),
        session(PARENT, tree.cwd, ms(0)),
      ],
      messages: [PARENT, KID, GRAND, SECOND, SKEWED].map((id, minute) => assistant(`msg_${id}`, id, 1, ms(minute), { input: 1 })),
    });

    const order = [PARENT, KID, GRAND, SECOND, SKEWED];
    assert.deepEqual(ids(read({ projectRoot: tree.projectRoot, env: tree.env })), order);
    // The transcript brings the subagents of a session in the same order.
    const answer = opencode.transcript({ projectRoot: tree.projectRoot, sessionId: PARENT, env: tree.env });
    assert.deepEqual(answer.transcript?.agents.map((agent) => agent.id), order);
  } finally {
    removeFixture(tree.root);
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// The rows and the store
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

test('a row that does not parse adds to one note and raises nothing', { skip: SQLITE_SKIP }, () => {
  const tree = createHome();
  try {
    writeStore(tree, {
      sessions: [session(PARENT, tree.cwd, ms(0)), session(KID, tree.cwd, ms(1), { parent: PARENT })],
      messages: [
        assistant('msg_1', PARENT, 1, ms(0), { input: 300, cacheRead: 700, output: 9 }),
        rawMessage('msg_2', PARENT, 'assistant', 2, ms(1), '{"time": {"created": 1}, "tokens": {"inp'),
        rawMessage('msg_3', KID, 'assistant', 1, ms(1), '[1, 2]'),
        assistant('msg_4', KID, 2, ms(2), { input: 10 }),
        // A user message is no step of the token mode, so its text stays unread.
        rawMessage('msg_5', PARENT, 'user', 3, ms(3), 'not json'),
      ],
    });

    const answer = read({ projectRoot: tree.projectRoot, env: tree.env });
    assert.deepEqual(
      answer.sessions.map((entry) => [entry.id, entry.steps, entry.promptTokens]),
      [
        [PARENT, 1, 1000],
        [KID, 1, 10],
      ]
    );
    assert.deepEqual(answer.notes, ['The reader skipped 2 rows of the OpenCode store that do not parse.']);
  } finally {
    removeFixture(tree.root);
  }
});

test('a store with no V2 table gives no session and one note, and available() still reports ok', { skip: SQLITE_SKIP }, () => {
  const tree = createHome();
  try {
    writeStore(tree, { legacy: [{ id: LEGACY, directory: tree.cwd, created: ms(0) }] }, { v2: false });

    assert.deepEqual(available({ env: tree.env }), { ok: true });
    assert.deepEqual(read({ projectRoot: tree.projectRoot, env: tree.env }), {
      sessions: [],
      notes: [
        `The OpenCode store at "${tree.store}" holds no table named session_v2, session_message, session_part, ` +
          'so the reader read no session. The reader reads the tables of OpenCode 2 and later.',
      ],
    });

    // An empty store file holds no table either.
    touchStore(tree);
    assert.match(read({ projectRoot: tree.projectRoot, env: tree.env }).notes[0], /holds no table named session_v2/);
  } finally {
    removeFixture(tree.root);
  }
});

test('a store that SQLite refuses gives no session and one note', { skip: SQLITE_SKIP }, () => {
  const tree = createHome();
  try {
    fs.writeFileSync(tree.store, 'this is no SQLite store, and it is long enough to hold a header of one hundred bytes...');
    assert.deepEqual(read({ projectRoot: tree.projectRoot, env: tree.env }), {
      sessions: [],
      notes: [`The reader could not read the OpenCode store at "${tree.store}".`],
    });
  } finally {
    removeFixture(tree.root);
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// The availability check, the guard, and the imports
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

test('available() reports ok for a store, and an absent data root gives ok false with a fix', () => {
  const tree = createHome();
  try {
    // A host with no node:sqlite cannot read the store, and the check says so.
    const noSqlite = {
      ok: false,
      reason: 'This Node.js holds no node:sqlite module, and OpenCode keeps its sessions in a SQLite store.',
      fix: FIX_SQLITE,
    };
    touchStore(tree);
    assert.deepEqual(available({ env: tree.env }), HAS_SQLITE ? { ok: true } : noSqlite);

    // The fix of an absent store that OPENCODE_DB does not name adds the channel hint, and names no channel.
    const absent = path.join(tree.root, 'absent');
    assert.deepEqual(available({ env: { XDG_DATA_HOME: absent, HOME: tree.root } }), {
      ok: false,
      reason: `OpenCode wrote no session store at "${path.join(absent, 'opencode', 'opencode.db')}".`,
      fix: `${FIX_STORE} ${CHANNEL_HINT}`,
    });

    // With no XDG_DATA_HOME, and with an empty one, the store sits under HOME/.local/share.
    const fallback = path.join(tree.root, '.local', 'share', 'opencode', 'opencode.db');
    for (const env of [{ HOME: tree.root }, { HOME: tree.root, XDG_DATA_HOME: '' }]) {
      const answer = available({ env });
      assert.equal(answer.ok, false);
      assert.equal(answer.ok === false && answer.reason, `OpenCode wrote no session store at "${fallback}".`);
      assert.equal(answer.ok === false && answer.fix, `${FIX_STORE} ${CHANNEL_HINT}`);
    }
    touchStore(tree, fallback);
    assert.deepEqual(available({ env: { HOME: tree.root } }), HAS_SQLITE ? { ok: true } : noSqlite);
  } finally {
    removeFixture(tree.root);
  }
});

test('available() takes OPENCODE_DB first: an absolute path, a path relative to the data folder, and a store in memory', () => {
  const tree = createHome();
  try {
    const okOrNoSqlite = (/** @type {ReturnType<typeof available>} */ answer) =>
      HAS_SQLITE ? assert.deepEqual(answer, { ok: true }) : assert.equal(answer.ok === false && answer.fix, FIX_SQLITE);

    // The default store is absent, and OPENCODE_DB names another file.
    const elsewhere = touchStore(tree, path.join(tree.root, 'elsewhere', 'other.db'));
    okOrNoSqlite(available({ env: { ...tree.env, OPENCODE_DB: elsewhere } }));

    touchStore(tree, path.join(tree.data, 'opencode', 'opencode-next.db'));
    okOrNoSqlite(available({ env: { ...tree.env, OPENCODE_DB: 'opencode-next.db' } }));

    const missing = available({ env: { ...tree.env, OPENCODE_DB: 'opencode-local.db' } });
    assert.equal(
      missing.ok === false && missing.reason,
      `OpenCode wrote no session store at "${path.join(tree.data, 'opencode', 'opencode-local.db')}".`
    );
    // A store that OPENCODE_DB names takes no channel name, so the fix holds no channel hint.
    assert.equal(missing.ok === false && missing.fix, FIX_STORE);

    assert.deepEqual(available({ env: { ...tree.env, OPENCODE_DB: ':memory:' } }), {
      ok: false,
      reason: 'OPENCODE_DB holds ":memory:", so OpenCode keeps no store file that the reader can open.',
      fix: 'Point OPENCODE_DB at the store file of OpenCode, or unset it.',
    });
  } finally {
    removeFixture(tree.root);
  }
});

test('BEAST_MODE_SQLITE none on a SQLite-only store gives ok false with the Node.js 22.13 fix, and read() gives one note', () => {
  const tree = createHome();
  try {
    touchStore(tree);
    const env = { ...tree.env, BEAST_MODE_SQLITE: 'none' };
    assert.deepEqual(available({ env }), { ok: false, reason: SQLITE_OFF_REASON, fix: FIX_SQLITE });
    assert.match(FIX_SQLITE, /^Run Node\.js 22\.13 or later/);
    assert.equal(available({ env: { ...env, BEAST_MODE_SQLITE: ' NONE ' } }).ok, false);

    assert.deepEqual(read({ projectRoot: tree.projectRoot, env }), {
      sessions: [],
      notes: [`${SQLITE_OFF_REASON} ${FIX_SQLITE}`],
    });

    // An absent store names the store, and not the module.
    const bare = available({ env: { XDG_DATA_HOME: path.join(tree.root, 'absent'), HOME: tree.root, BEAST_MODE_SQLITE: 'none' } });
    assert.equal(bare.ok === false && bare.fix, `${FIX_STORE} ${CHANNEL_HINT}`);
  } finally {
    removeFixture(tree.root);
  }
});

test('read() with no project root raises nothing, and one note names the state', () => {
  assert.deepEqual(read(), { sessions: [], notes: [NO_ROOT_NOTE] });
  assert.deepEqual(read({ projectRoot: '  ', env: {} }), { sessions: [], notes: [NO_ROOT_NOTE] });
});

test('the reader imports four Node.js builtin modules only, and exports the store steps that the Orca fact shares', () => {
  const file = path.join(import.meta.dirname, '..', 'readers', 'opencode.js');
  const source = fs.readFileSync(file, 'utf8');
  const imported = [...source.matchAll(/^import .+ from '(.+)';$/gm)].map((match) => match[1]);

  assert.deepEqual(imported, ['node:fs', 'node:module', 'node:os', 'node:path']);
  // The one require() through createRequire() loads node:sqlite, a builtin too.
  assert.deepEqual([...source.matchAll(/\('(node:[a-z]+)'\)/g)].map((match) => match[1]), ['node:sqlite']);

  // The default export carries the four members of the reader contract.
  assert.equal(opencode.id, 'opencode');
  assert.equal(opencode.available, available);
  assert.equal(opencode.read, read);
  assert.equal(typeof opencode.transcript, 'function');

  // The store steps of installer/lib/orca/opencode.js: one path rule, one load, one seam, and the two texts.
  assert.deepEqual(resolveOpenCodeStore({ HOME: '/h', XDG_DATA_HOME: '/xdg' }), { file: path.join('/xdg', 'opencode', 'opencode.db'), source: 'XDG_DATA_HOME' });
  assert.deepEqual(resolveOpenCodeStore({ HOME: '/h', OPENCODE_DB: MEMORY_STORE }), { file: null, source: 'OPENCODE_DB' });
  assert.equal(MEMORY_STORE, ':memory:');
  assert.equal(STORE_CHANNEL_HINT, CHANNEL_HINT);
  assert.deepEqual([sqliteOff({ BEAST_MODE_SQLITE: ' None ' }), sqliteOff({ BEAST_MODE_SQLITE: 'auto' }), sqliteOff({})], [true, false, false]);
  assert.equal(loadSqlite() === null, !HAS_SQLITE);
  assert.equal(loadSqlite(), loadSqlite(), 'the module loads one time');
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// The CLI
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

test('beast-mode tokens reports the OpenCode sessions of a project with the opencode harness', { skip: SQLITE_SKIP }, () => {
  const tree = createHome();
  try {
    writeMainStore(tree);
    withEnv(tree, {}, () => {
      assert.equal(cli(['install', 'opencode', '--project', tree.projectRoot], tree.projectRoot).status, 0);

      const run = cli(['tokens', '--json', '--project', tree.projectRoot], tree.projectRoot);
      assert.equal(run.status, 0);
      assert.equal(run.err, '');
      const document = JSON.parse(run.out);
      assert.deepEqual(document.harnesses, [{ id: 'opencode', reader: 'present' }]);
      assert.deepEqual(
        document.sessions.map((/** @type {Record<string, any>} */ s) => [s.id, s.harness, s.kind, s.parent, s.steps, s.promptTokens, s.costUsd]),
        [
          [PARENT, 'opencode', 'parent', null, 3, 33100, 0.75],
          [KID, 'opencode', 'subagent', PARENT, 2, 1000, null],
          [GRAND, 'opencode', 'subagent', KID, 2, 50, 0],
        ]
      );
      assert.deepEqual(document.totals, { sessions: 3, steps: 7, promptTokens: 34150, outputTokens: 685, subagentShare: 0.0307 });
    });
  } finally {
    removeFixture(tree.root);
  }
});

test('beast-mode tokens exits 0 with BEAST_MODE_SQLITE none and a SQLite-only store, and one warning names the Node.js 22.13 fix', () => {
  const tree = createHome();
  try {
    touchStore(tree);
    withEnv(tree, { BEAST_MODE_SQLITE: 'none' }, () => {
      assert.equal(cli(['install', 'opencode', '--project', tree.projectRoot], tree.projectRoot).status, 0);

      const run = cli(['tokens', '--json', '--project', tree.projectRoot], tree.projectRoot);
      assert.equal(run.status, 0);
      const document = JSON.parse(run.out);
      assert.deepEqual(document.harnesses, [{ id: 'opencode', reader: 'unavailable', reason: SQLITE_OFF_REASON }]);
      assert.deepEqual(document.sessions, []);
      assert.ok(run.err.includes(`The token reader of the harness "opencode" cannot run. ${SQLITE_OFF_REASON} ${FIX_SQLITE}`));

      const plain = cli(['tokens', '--project', tree.projectRoot], tree.projectRoot);
      assert.equal(plain.status, 0);
      assert.match(plain.out, /BEAST MODE TOKEN REPORT/);
    });
  } finally {
    removeFixture(tree.root);
  }
});

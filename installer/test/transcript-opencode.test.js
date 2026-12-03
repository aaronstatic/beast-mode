// installer/test/transcript-opencode.test.js
//
// The tests of the transcript mode of the OpenCode reader of
// installer/readers/opencode.js (section 11.1, the Phase 7 transcript
// cases): each kind of TOOL_KINDS, the parts that give no step, a failed
// tool part, a failed command, an answered question, the child of a
// delegate step, the user message and the task of a subagent, the subagents
// at every depth, the pick of the newest write, the pick of
// OPENCODE_SESSION_ID and its fallback, an id, a prefix, an ambiguous
// prefix, a row that does not parse, a store that SQLite refuses, the states
// that give no transcript, one run of "beast-mode transcript" on an OpenCode
// tree, and one run with two subagents whose ids share twelve characters.
//
// Every test builds its own data root under os.tmpdir() with the builders of
// test/fixtures/opencode-home.js, and removes the tree. Every read passes an
// env object that sets XDG_DATA_HOME and HOME to the temp tree, and the
// object holds OPENCODE_SESSION_ID only when the test sets it, so a run
// inside an OpenCode shell gives the same result as a run in any other
// shell. No test reads the real OpenCode store under ~/.local/share.
//
// A test that writes the store carries the option { skip: SQLITE_SKIP }. The
// tests of an absent store, of BEAST_MODE_SQLITE "none", and of a call with
// no project root open no store, so they run on every host. The CLI test
// sets XDG_DATA_HOME to the tree on process.env, points
// ANTIGRAVITY_APP_DATA_DIR, CLAUDE_CONFIG_DIR, and DSH_HOME at absent
// folders of the tree, deletes OPENCODE_DB, OPENCODE_SESSION_ID,
// BEAST_MODE_SQLITE, and the three other current-session variables, and
// restores all ten in a finally block.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { main } from '../bin/beast-mode.js';
import { findPluginRoot } from '../lib/source.js';
import opencode, { transcript } from '../readers/opencode.js';
import {
  SQLITE_SKIP,
  assistant,
  createHome,
  idle,
  iso,
  ms,
  rawMessage,
  rawPart,
  reasoning,
  session,
  synthetic,
  text,
  tool,
  touchStore,
  user,
  writeStore,
} from './fixtures/opencode-home.js';
import { removeFixture } from './helpers.js';

/** The plugin root of this repository, for the CLI tests. */
const PLUGIN_ROOT = findPluginRoot(import.meta.dirname);

/**
 * The ids of the fixture sessions, in the shape of real ids. Every id of the
 * project starts with "ses_7f3a9c21", and KID and SIBLING share fifteen
 * characters, as the ids of one hour do.
 */
const PARENT = 'ses_7f3a9c21e4d0Kp2mXq8RtYv4Lw';
const KID = 'ses_7f3a9c21aa10Hd7sNe3QzUc9Bf';
const GRAND = 'ses_7f3a9c219b22Tg5wPa1MxKe6Jr';
const SIBLING = 'ses_7f3a9c21aa11Zr4kLb6VyWn2Cs';
const KID2 = 'ses_7f3a9c21c003Xa7bYc8dZe9fAg';
const OTHER = 'ses_6e0b11f2c3a4Qm8xDf2NhTp5Gy';

/** One minute, in milliseconds. */
const MINUTE = 60 * 1000;

/**
 * One expected raw step.
 *
 * @param {string} kind
 * @param {string | null} toolName
 * @param {string | null} file
 * @param {string} body
 * @param {number} minute
 * @param {string | null} [error]
 */
function step(kind, toolName, file, body, minute, error = null) {
  return { at: iso(minute), kind, tool: toolName, file, text: body, error };
}

/**
 * Read one transcript of the tree. The env of the read holds
 * OPENCODE_SESSION_ID only when "current" is a string.
 *
 * @param {ReturnType<typeof createHome>} tree
 * @param {string | null} [sessionId]
 * @param {string | null} [current]
 */
function readTree(tree, sessionId = null, current = null) {
  /** @type {Record<string, string>} */
  const env = { ...tree.env };
  if (current !== null) env.OPENCODE_SESSION_ID = current;
  return transcript({ projectRoot: tree.projectRoot, sessionId, env });
}

/**
 * The agent ids of one answer, in answer order.
 *
 * @param {{ transcript: Record<string, any> | null }} answer
 * @returns {string[] | undefined}
 */
function agentIds(answer) {
  return answer.transcript?.agents.map((/** @type {{ id: string }} */ agent) => agent.id);
}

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
    write(/** @type {string} */ chunk) {
      out += chunk;
      return true;
    },
    isTTY: false,
  };
  const errSink = {
    write(/** @type {string} */ chunk) {
      err += chunk;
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

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// The steps of one session
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

test('each kind of TOOL_KINDS gives one step with its tool, file, and text, and the other parts give none', {
  skip: SQLITE_SKIP,
}, () => {
  const tree = createHome();
  try {
    const file = (/** @type {string} */ name) => path.join(tree.cwd, 'src', name);
    const long = { code: 'm'.repeat(200) };
    const patchText = [
      '*** Begin Patch',
      '*** Update File: src/f.js',
      '@@',
      '-a',
      '+b',
      '*** Add File: src/g.js',
      '+x',
      '*** Update File: src/f.js',
      '*** End Patch',
    ].join('\n');

    writeStore(tree, {
      sessions: [session(PARENT, tree.cwd, ms(0), { updated: ms(9) })],
      messages: [
        user('msg_1', PARENT, 1, ms(0), 'Fix the login bug', { files: [{ path: file('a.js') }] }),
        assistant('msg_2', PARENT, 2, ms(1), { finish: 'tool-calls' }),
        assistant('msg_3', PARENT, 3, ms(2), { finish: 'tool-calls' }),
        assistant('msg_4', PARENT, 4, ms(3)),
        // The report of a subagent and the end of a turn give no step.
        synthetic('msg_5', PARENT, 5, ms(4), { child: KID, agent: 'solution-architect', state: 'completed', text: 'Done.' }),
        idle('msg_6', PARENT, 6, ms(5)),
      ],
      parts: [
        // Thinking and assistant text give no step.
        reasoning('msg_2', PARENT, 0, ms(1), 'I read the file first.'),
        text('msg_2', PARENT, 1, ms(1), 'Reading the file.'),
        tool('msg_2', PARENT, 2, ms(1), 'read', { input: { path: file('a.js'), offset: 10, limit: 5 } }),
        tool('msg_2', PARENT, 3, ms(1), 'read', { input: { path: file('b.js') } }),
        // OpenCode 1 named the file "filePath".
        tool('msg_3', PARENT, 0, ms(2), 'read', { input: { filePath: file('c.js'), offset: 40 } }),
        tool('msg_3', PARENT, 1, ms(2), 'read', { input: { path: file('d.js'), limit: 20 } }),
        tool('msg_3', PARENT, 2, ms(2), 'write', { input: { path: file('e.js'), content: 'export {};' } }),
        tool('msg_3', PARENT, 3, ms(2), 'edit', { input: { path: file('a.js'), oldString: 'a', newString: 'b' } }),
        tool('msg_3', PARENT, 4, ms(2), 'patch', { input: { patchText } }),
        tool('msg_3', PARENT, 5, ms(2), 'shell', { input: { command: 'npm test', description: 'Run the tests' }, metadata: { exit: 0 } }),
        tool('msg_3', PARENT, 6, ms(2), 'bash', { input: { command: 'ls' } }),
        tool('msg_3', PARENT, 7, ms(2), 'grep', { input: { pattern: 'TODO', path: 'src', include: '*.js' } }),
        tool('msg_3', PARENT, 8, ms(2), 'glob', { input: { pattern: '**/*.md' } }),
        tool('msg_3', PARENT, 9, ms(2), 'webfetch', { input: { url: 'https://nodejs.org/api/sqlite.html', format: 'markdown' } }),
        tool('msg_3', PARENT, 10, ms(2), 'websearch', { input: { query: 'node sqlite' } }),
        tool('msg_3', PARENT, 11, ms(2), 'question', {
          status: 'running',
          input: { questions: [{ question: 'Which fix?', header: 'Fix', options: [{ label: 'A' }] }, { question: 'Why?' }] },
        }),
        tool('msg_3', PARENT, 12, ms(2), 'subagent', {
          input: { agent: 'solution-architect', description: 'Plan the fix', prompt: 'Plan it.' },
          metadata: { sessionID: KID, status: 'running', truncated: false },
        }),
        tool('msg_3', PARENT, 13, ms(2), 'task', { input: { subagent_type: 'general', description: 'Old style', prompt: 'Go.' } }),
        tool('msg_4', PARENT, 0, ms(3), 'todowrite', { input: { todos: [{ content: 'x', status: 'pending' }] } }),
        tool('msg_4', PARENT, 1, ms(3), 'skill', { input: { id: 'plan-feature' } }),
        tool('msg_4', PARENT, 2, ms(3), 'execute', { input: long }),
        // A part that still streams holds the raw input text.
        tool('msg_4', PARENT, 3, ms(3), 'edit', { status: 'streaming', raw: '{"path": "src/h.js", "oldStr' }),
        tool('msg_4', PARENT, 4, ms(3), 'lsp', { status: 'streaming', raw: '{"op' }),
        text('msg_4', PARENT, 5, ms(3), 'Done.'),
      ],
    });

    const answer = readTree(tree);
    assert.deepEqual(answer.notes, []);

    const other = `${JSON.stringify(long).slice(0, 117)}...`;
    assert.equal(other.length, 120);

    assert.deepEqual(answer.transcript?.agents, [
      {
        id: PARENT,
        steps: [
          step('user', null, null, 'Fix the login bug', 0),
          step('read', 'read', file('a.js'), 'lines 10-14', 1),
          step('read', 'read', file('b.js'), '', 1),
          step('read', 'read', file('c.js'), 'from line 40', 2),
          step('read', 'read', file('d.js'), 'lines 1-20', 2),
          step('write', 'write', file('e.js'), '', 2),
          step('edit', 'edit', file('a.js'), '', 2),
          // A patch names its first file, and its text names every other file one time.
          step('edit', 'patch', 'src/f.js', 'also src/g.js', 2),
          step('shell', 'shell', null, 'npm test', 2),
          step('shell', 'bash', null, 'ls', 2),
          step('search', 'grep', null, 'TODO in src', 2),
          step('search', 'glob', null, '**/*.md', 2),
          step('search', 'webfetch', null, 'https://nodejs.org/api/sqlite.html', 2),
          step('search', 'websearch', null, 'node sqlite', 2),
          step('ask', 'question', null, 'Which fix?', 2),
          step('delegate', 'subagent', null, `solution-architect: Plan the fix -> ${KID}`, 2),
          step('delegate', 'task', null, 'general: Old style', 2),
          step('other', 'todowrite', null, '{"todos":[{"content":"x","status":"pending"}]}', 3),
          step('other', 'skill', null, '{"id":"plan-feature"}', 3),
          step('other', 'execute', null, other, 3),
          step('edit', 'edit', null, '', 3),
          step('other', 'lsp', null, '{"op', 3),
        ],
      },
    ]);
    assert.equal(answer.transcript?.id, PARENT);
    assert.equal(answer.transcript?.kind, 'parent');
    assert.equal(answer.transcript?.parent, null);
    assert.equal(answer.transcript?.created, iso(0));
    // The last write is the newest time_updated of the session, its messages, and its parts.
    assert.equal(answer.transcript?.writtenAt, iso(9));
  } finally {
    removeFixture(tree.root);
  }
});

test('a failed tool part carries its error, a failed command carries its output, and an answered question gives the answer', {
  skip: SQLITE_SKIP,
}, () => {
  const tree = createHome();
  try {
    const file = path.join(tree.cwd, 'src', 'x.js');
    writeStore(tree, {
      sessions: [session(PARENT, tree.cwd, ms(0))],
      messages: [assistant('msg_1', PARENT, 1, ms(1), { finish: 'tool-calls' })],
      parts: [
        tool('msg_1', PARENT, 0, ms(1), 'read', { status: 'error', input: { path: file }, error: 'File not found: src/x.js' }),
        tool('msg_1', PARENT, 1, ms(1), 'shell', { status: 'error', input: { command: 'make' }, error: '' }),
        tool('msg_1', PARENT, 2, ms(1), 'shell', { input: { command: 'npm test' }, output: 'FAIL\n1 test failed', metadata: { exit: 1 } }),
        tool('msg_1', PARENT, 3, ms(1), 'shell', { input: { command: 'false' }, output: '', metadata: { exit: 2 } }),
        tool('msg_1', PARENT, 4, ms(1), 'question', { input: { questions: [{ question: 'Which fix?' }] }, output: 'The user answered: A' }),
        tool('msg_1', PARENT, 5, ms(1), 'question', { input: { questions: [{ question: 'Ship it?' }] }, output: '   ' }),
        tool('msg_1', PARENT, 6, ms(1), 'subagent', {
          status: 'error',
          input: { agent: 'nope', description: 'Try it', prompt: 'x' },
          error: 'Unknown agent: nope',
        }),
        // A call that resumes a subagent names its session in the input.
        tool('msg_1', PARENT, 7, ms(1), 'subagent', { input: { agent: 'general', description: 'Resume', prompt: 'More.', sessionID: KID } }),
      ],
    });

    assert.deepEqual(readTree(tree).transcript?.agents[0].steps, [
      step('read', 'read', file, '', 1, 'File not found: src/x.js'),
      step('shell', 'shell', null, 'make', 1, '(no text)'),
      step('shell', 'shell', null, 'npm test', 1, 'FAIL\n1 test failed'),
      step('shell', 'shell', null, 'false', 1, '(no text)'),
      step('ask', 'question', null, 'The user answered: A', 1),
      step('ask', 'question', null, 'Ship it?', 1),
      step('delegate', 'subagent', null, 'nope: Try it', 1, 'Unknown agent: nope'),
      step('delegate', 'subagent', null, `general: Resume -> ${KID}`, 1),
    ]);
  } finally {
    removeFixture(tree.root);
  }
});

test('only a user message with text gives a user step, and the task of a subagent reads like its first user message', {
  skip: SQLITE_SKIP,
}, () => {
  const tree = createHome();
  try {
    const file = path.join(tree.cwd, 'src', 'a.js');
    writeStore(tree, {
      sessions: [session(PARENT, tree.cwd, ms(0)), session(KID, tree.cwd, ms(2), { parent: PARENT })],
      messages: [
        user('msg_1', PARENT, 1, ms(0), 'parent work'),
        user('msg_2', PARENT, 2, ms(1), '   '),
        synthetic('msg_3', PARENT, 3, ms(4), { child: KID, agent: 'general', state: 'error', text: 'It failed.' }),
        idle('msg_4', PARENT, 4, ms(5), 'failed'),
        user('msg_k1', KID, 1, ms(2), 'kid work'),
        assistant('msg_k2', KID, 2, ms(3)),
      ],
      parts: [tool('msg_k2', KID, 0, ms(3), 'read', { input: { path: file } })],
    });

    assert.deepEqual(readTree(tree).transcript?.agents, [
      { id: PARENT, steps: [step('user', null, null, 'parent work', 0)] },
      { id: KID, steps: [step('user', null, null, 'kid work', 2), step('read', 'read', file, '', 3)] },
    ]);
  } finally {
    removeFixture(tree.root);
  }
});

test('a parent brings its subagents at every depth, and a subagent id brings its own subagents', { skip: SQLITE_SKIP }, () => {
  const tree = createHome();
  try {
    writeStore(tree, {
      sessions: [
        session(PARENT, tree.cwd, ms(0)),
        session(KID, tree.cwd, ms(1), { parent: PARENT }),
        // A child of another directory still belongs to the run of its parent.
        session(GRAND, tree.otherRoot, ms(2), { parent: KID }),
        session(KID2, tree.cwd, ms(3), { parent: PARENT }),
      ],
      messages: [
        user('msg_p', PARENT, 1, ms(0), 'parent work'),
        user('msg_k', KID, 1, ms(1), 'kid work'),
        user('msg_g', GRAND, 1, ms(2), 'grand work'),
        user('msg_k2', KID2, 1, ms(3), 'second kid work'),
      ],
    });

    const whole = readTree(tree);
    assert.deepEqual(agentIds(whole), [PARENT, KID, GRAND, KID2]);
    assert.equal(whole.transcript?.agents[2].steps[0].text, 'grand work');

    const kid = readTree(tree, KID);
    assert.equal(kid.transcript?.kind, 'subagent');
    assert.equal(kid.transcript?.parent, PARENT);
    assert.deepEqual(agentIds(kid), [KID, GRAND]);
  } finally {
    removeFixture(tree.root);
  }
});

test('each row that does not parse adds to one note, and a store that SQLite refuses gives one note', { skip: SQLITE_SKIP }, () => {
  const tree = createHome();
  try {
    writeStore(tree, {
      sessions: [session(PARENT, tree.cwd, ms(0))],
      messages: [
        user('msg_1', PARENT, 1, ms(0), 'Go'),
        rawMessage('msg_2', PARENT, 'user', 2, ms(1), 'not json'),
        assistant('msg_3', PARENT, 3, ms(2)),
      ],
      parts: [
        rawPart('msg_3', PARENT, 0, ms(2), '{"type": "tool", "na'),
        tool('msg_3', PARENT, 1, ms(2), 'shell', { input: { command: 'ls' } }),
      ],
    });

    const answer = readTree(tree);
    assert.deepEqual(answer.transcript?.agents[0].steps, [
      step('user', null, null, 'Go', 0),
      step('shell', 'shell', null, 'ls', 2),
    ]);
    assert.deepEqual(answer.notes, ['The reader skipped 2 rows of the OpenCode store that do not parse.']);

    fs.writeFileSync(tree.store, 'this is no SQLite store, and it is long enough to hold a header of one hundred bytes...');
    assert.deepEqual(readTree(tree), {
      transcript: null,
      notes: [`The reader could not read the OpenCode store at "${tree.store}".`],
    });
  } finally {
    removeFixture(tree.root);
  }
});

test('a project with no session and a store with no V2 table give no transcript', { skip: SQLITE_SKIP }, () => {
  const tree = createHome();
  try {
    writeStore(tree, {
      sessions: [session(OTHER, tree.otherRoot, ms(0))],
      messages: [user('msg_1', OTHER, 1, ms(0), 'their work')],
    });

    // A pick with no id, and an id that names nothing, add no note. The core prints the line of that state.
    assert.deepEqual(readTree(tree), { transcript: null, notes: [] });
    assert.deepEqual(readTree(tree, 'ses_7f3a'), { transcript: null, notes: [] });
    // The session of the other project matches no id of this project.
    assert.deepEqual(readTree(tree, OTHER), { transcript: null, notes: [] });

    writeStore(tree, {}, { v2: false });
    assert.deepEqual(readTree(tree), {
      transcript: null,
      notes: [
        `The OpenCode store at "${tree.store}" holds no table named session_v2, session_message, session_part, ` +
          'so the reader read no session. The reader reads the tables of OpenCode 2 and later.',
      ],
    });
  } finally {
    removeFixture(tree.root);
  }
});

test('an absent store, BEAST_MODE_SQLITE none, and a call with no project root give no transcript, and only the last a note', () => {
  const tree = createHome();
  try {
    // The availability check names an absent store, so the reader adds no note of its own.
    const absent = { ...tree.env, XDG_DATA_HOME: tree.root + path.sep + 'absent' };
    assert.deepEqual(transcript({ projectRoot: tree.projectRoot, sessionId: null, env: absent }), { transcript: null, notes: [] });
    assert.deepEqual(transcript({ projectRoot: tree.projectRoot, sessionId: PARENT, env: absent }), { transcript: null, notes: [] });

    touchStore(tree);
    const off = { ...tree.env, BEAST_MODE_SQLITE: 'none' };
    assert.deepEqual(transcript({ projectRoot: tree.projectRoot, sessionId: null, env: off }), { transcript: null, notes: [] });

    const note = 'The caller named no project root, so the reader read no session of OpenCode.';
    assert.deepEqual(transcript({ projectRoot: '  ', sessionId: null, env: tree.env }), { transcript: null, notes: [note] });
    assert.deepEqual(transcript(), { transcript: null, notes: [note] });
  } finally {
    removeFixture(tree.root);
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// The session pick
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/** The write times of the pick fixture. */
const JANUARY = Date.UTC(2026, 0, 15, 8);
const FEBRUARY = Date.UTC(2026, 1, 15, 8);
const MARCH = Date.UTC(2026, 2, 15, 8);
const APRIL = Date.UTC(2026, 3, 15, 8);
const MAY = Date.UTC(2026, 4, 15, 8);

/**
 * Write the pick fixture: two top-level sessions of the project, a child and
 * a grandchild of the older one, and a session of the other project. The
 * newest writes belong to the subagents and to the other project.
 *
 * @param {ReturnType<typeof createHome>} tree
 * @param {{ partUpdated?: number }} [opts] Adds one tool part to the older top-level session, written at this time.
 * @returns {void}
 */
function writePickTree(tree, opts = {}) {
  writeStore(tree, {
    sessions: [
      session(PARENT, tree.cwd, JANUARY),
      session(KID, tree.cwd, JANUARY + MINUTE, { parent: PARENT, updated: MARCH }),
      session(GRAND, tree.cwd, JANUARY + 2 * MINUTE, { parent: KID, updated: APRIL }),
      session(SIBLING, tree.cwd, FEBRUARY),
      session(OTHER, tree.otherRoot, MARCH, { updated: APRIL }),
    ],
    messages: [
      user('msg_p', PARENT, 1, JANUARY, 'running work'),
      assistant('msg_p2', PARENT, 2, JANUARY + 3 * MINUTE),
      user('msg_k', KID, 1, JANUARY + MINUTE, 'kid work', { updated: MARCH }),
      user('msg_g', GRAND, 1, JANUARY + 2 * MINUTE, 'grand work', { updated: APRIL }),
      user('msg_s', SIBLING, 1, FEBRUARY, 'newer work'),
      user('msg_o', OTHER, 1, MARCH, 'their work', { updated: APRIL }),
    ],
    parts:
      opts.partUpdated === undefined
        ? []
        : [tool('msg_p2', PARENT, 0, JANUARY + 3 * MINUTE, 'shell', { input: { command: 'ls' }, updated: opts.partUpdated })],
  });
}

test('with no id, the reader picks the top-level session of the project with the newest write', { skip: SQLITE_SKIP }, () => {
  const tree = createHome();
  try {
    writePickTree(tree);

    // The newest writes of the tree belong to subagents, and to a session of the other project.
    const answer = readTree(tree);
    assert.deepEqual(answer.notes, []);
    assert.equal(answer.transcript?.id, SIBLING);
    assert.equal(answer.transcript?.created, new Date(FEBRUARY).toISOString());
    assert.equal(answer.transcript?.writtenAt, new Date(FEBRUARY).toISOString());
    assert.notEqual(answer.transcript?.current, true);
    assert.deepEqual(agentIds(answer), [SIBLING]);

    // A part written later makes its session the newest one.
    writePickTree(tree, { partUpdated: MAY });
    const later = readTree(tree);
    assert.equal(later.transcript?.id, PARENT);
    assert.equal(later.transcript?.writtenAt, new Date(MAY).toISOString());
    assert.deepEqual(agentIds(later), [PARENT, KID, GRAND]);
  } finally {
    removeFixture(tree.root);
  }
});

test('with no id, OPENCODE_SESSION_ID picks the run of its session, and an id still wins', { skip: SQLITE_SKIP }, () => {
  const tree = createHome();
  try {
    writePickTree(tree);

    // The shell of a subagent holds the id of that subagent. The walk reaches the top-level session of the run.
    for (const current of [PARENT, KID, GRAND, ` ${GRAND} `]) {
      const answer = readTree(tree, null, current);
      assert.deepEqual(answer.notes, []);
      assert.equal(answer.transcript?.id, PARENT, `the value "${current}" names the run of its parent`);
      assert.equal(answer.transcript?.current, true);
      assert.equal(answer.transcript?.writtenAt, new Date(JANUARY + 3 * MINUTE).toISOString());
      assert.deepEqual(agentIds(answer), [PARENT, KID, GRAND]);
    }

    // An id wins over the variable, and an id pick holds no "current" mark.
    const byId = readTree(tree, SIBLING, KID);
    assert.equal(byId.transcript?.id, SIBLING);
    assert.notEqual(byId.transcript?.current, true);
    assert.equal(readTree(tree, KID, SIBLING).transcript?.kind, 'subagent');

    // A session of another project, an unknown id, a prefix, and a blank value fall back to the newest write.
    for (const current of [OTHER, 'ses_no_such_session', 'ses_7f3a9c21e', '   ']) {
      const answer = readTree(tree, null, current);
      assert.equal(answer.transcript?.id, SIBLING, `the value "${current}" falls back to the newest write`);
      assert.notEqual(answer.transcript?.current, true);
    }
  } finally {
    removeFixture(tree.root);
  }
});

test('an exact id and a unique prefix each pick one session, and an ambiguous prefix gives one note', { skip: SQLITE_SKIP }, () => {
  const tree = createHome();
  try {
    writePickTree(tree);

    assert.equal(readTree(tree, PARENT).transcript?.id, PARENT);
    assert.equal(readTree(tree, 'ses_7f3a9c21e').transcript?.id, PARENT);
    assert.equal(readTree(tree, ' ses_7f3a9c219 ').transcript?.id, GRAND);

    // KID and SIBLING share fifteen characters. The newer write comes first.
    assert.deepEqual(readTree(tree, 'ses_7f3a9c21aa1'), {
      transcript: null,
      notes: [`The id "ses_7f3a9c21aa1" matches more than one session: ${KID}, ${SIBLING}.`],
    });
    // The whole hour of ids: four sessions of the project, newest write first.
    assert.deepEqual(readTree(tree, 'ses_7f3a9c21').notes, [
      `The id "ses_7f3a9c21" matches more than one session: ${GRAND}, ${KID}, ${SIBLING}, ${PARENT}.`,
    ]);

    // A text that names no id of the project gives no transcript and no note.
    assert.deepEqual(readTree(tree, 'zz'), { transcript: null, notes: [] });
    assert.deepEqual(readTree(tree, 'ses_6e0b'), { transcript: null, notes: [] });
  } finally {
    removeFixture(tree.root);
  }
});

test('the default export carries transcript() beside the token members', () => {
  assert.equal(opencode.transcript, transcript);
  assert.equal(typeof opencode.available, 'function');
  assert.equal(typeof opencode.read, 'function');
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// The CLI
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * Run one function with the environment of the CLI test, and restore every
 * variable afterwards. XDG_DATA_HOME points at the data root of the tree, the
 * three other harness roots point at absent folders of the tree, and the
 * OpenCode variables and the current-session variables are deleted, so no
 * reader reads a store or a log of the host.
 *
 * @param {ReturnType<typeof createHome>} tree
 * @param {() => void} body
 * @returns {void}
 */
function withEnv(tree, body) {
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
    body();
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

/**
 * Write the CLI fixture: one parent with a read, a delegate, and a failed
 * command, and one subagent with a web search.
 *
 * @param {ReturnType<typeof createHome>} tree
 * @returns {void}
 */
function writeCliTree(tree) {
  writeStore(tree, {
    sessions: [
      session(PARENT, tree.cwd, ms(0), { updated: ms(6) }),
      session(KID, tree.cwd, ms(3), { parent: PARENT, agent: 'solution-architect', updated: ms(4) }),
    ],
    messages: [
      user('msg_p1', PARENT, 1, ms(0), 'Fix the bug'),
      assistant('msg_p2', PARENT, 2, ms(1), { input: 9000, output: 500, finish: 'tool-calls' }),
      assistant('msg_p3', PARENT, 3, ms(2), { input: 1000, cacheRead: 9000, output: 50, finish: 'tool-calls' }),
      synthetic('msg_p4', PARENT, 4, ms(5), { child: KID, agent: 'solution-architect', state: 'completed', text: 'Planned.' }),
      assistant('msg_p5', PARENT, 5, ms(5), { input: 500, cacheRead: 10000, output: 20, finish: 'tool-calls' }),
      idle('msg_p6', PARENT, 6, ms(6), 'failed'),
      user('msg_k1', KID, 1, ms(3), 'Plan the fix'),
      assistant('msg_k2', KID, 2, ms(4), { input: 800, output: 10 }),
    ],
    parts: [
      tool('msg_p2', PARENT, 0, ms(1), 'read', { input: { path: path.join(tree.cwd, 'src', 'a.js') }, output: 'x' }),
      tool('msg_p3', PARENT, 0, ms(2), 'subagent', {
        input: { agent: 'solution-architect', description: 'Plan the fix', prompt: 'Plan the fix' },
        metadata: { sessionID: KID, status: 'running', truncated: false },
      }),
      tool('msg_p5', PARENT, 0, ms(5), 'shell', { status: 'error', input: { command: 'npm test' }, error: 'Command failed with exit code 1.\nFAIL' }),
      tool('msg_k2', KID, 0, ms(4), 'websearch', { input: { query: 'TODO' } }),
    ],
  });
}

test('beast-mode transcript reads an OpenCode session the same way as a Claude Code session', { skip: SQLITE_SKIP }, () => {
  const tree = createHome();
  try {
    writeCliTree(tree);
    withEnv(tree, () => {
      const outDir = path.join(tree.root, 'out');
      const run = cli(['transcript', '--project', tree.projectRoot, '--out', outDir], tree.projectRoot);
      assert.equal(run.status, 0);
      assert.equal(run.err, '');

      const file = path.join(outDir, `${PARENT}.txt`);
      assert.ok(run.out.includes(`Session:         ${PARENT} (opencode, parent, started 2026-03-01 10:00 UTC)\n`));
      assert.ok(run.out.includes('Steps:           6 (1 user messages, 1 errors, 1 subagents)\n'));
      assert.ok(run.out.includes(`Transcript:      ${file}\n`));

      // KID is the one subagent, so no other subagent id shares its first eight characters, and they stay its label.
      // The next test gives two subagents that share them.
      assert.deepEqual(fs.readFileSync(file, 'utf8').split('\n'), [
        `# Transcript of session ${PARENT}`,
        'Harness: opencode. Kind: parent. Started: 2026-03-01 10:00 UTC. Last write: 2026-03-01 10:06 UTC.',
        'Steps: 6. User messages: 1. Errors: 1. Subagents: 1.',
        `Agent ses_7f3a: ${KID}, 2 steps, first step 4.`,
        'Times are UTC. One line for each step: the number, the time, the agent, the kind, the tool, the file, the text, and the error.',
        '',
        '1 10:00 main user - - | Fix the bug',
        '2 10:01 main read read src/a.js | -',
        `3 10:02 main delegate subagent - | solution-architect: Plan the fix -> ${KID}`,
        '4 10:03 ses_7f3a user - - | Plan the fix',
        '5 10:04 ses_7f3a search websearch - | TODO',
        '6 10:05 main shell shell - | npm test | error: Command failed with exit code 1. FAIL',
        '',
      ]);

      // The shell of the subagent holds its id. The command reads the run of its parent.
      process.env.OPENCODE_SESSION_ID = KID;
      const current = cli(['transcript', '--project', tree.projectRoot], tree.projectRoot);
      assert.equal(current.status, 0);
      assert.ok(current.out.includes(`Session:         ${PARENT} (opencode, parent, started 2026-03-01 10:00 UTC)\n`));
      delete process.env.OPENCODE_SESSION_ID;

      // A unique prefix of the subagent reads the subagent alone.
      const sub = cli(['transcript', 'ses_7f3a9c21aa', '--project', tree.projectRoot], tree.projectRoot);
      assert.equal(sub.status, 0);
      assert.ok(sub.out.includes(`Session:         ${KID} (opencode, subagent, started 2026-03-01 10:03 UTC)\n`));

      // A prefix of both sessions prints the ambiguity note, and no line of a run with no match.
      const both = cli(['transcript', 'ses_7f3a9c21', '--project', tree.projectRoot], tree.projectRoot);
      assert.equal(both.status, 0);
      const said = `${both.out}${both.err}`;
      assert.ok(said.includes(`The id "ses_7f3a9c21" matches more than one session: ${PARENT}, ${KID}.`));
      assert.ok(!said.includes('No session log of this project matches'));
    });
  } finally {
    removeFixture(tree.root);
  }
});

test('two subagents of one parent whose ids share twelve characters get two labels', { skip: SQLITE_SKIP }, () => {
  const tree = createHome();
  try {
    // KID and KID2 both start with "ses_7f3a9c21", as two children of one run do.
    writeStore(tree, {
      sessions: [
        session(PARENT, tree.cwd, ms(0), { updated: ms(9) }),
        session(KID, tree.cwd, ms(2), { parent: PARENT, updated: ms(3) }),
        session(KID2, tree.cwd, ms(6), { parent: PARENT, updated: ms(7) }),
      ],
      messages: [
        user('msg_p1', PARENT, 1, ms(0), 'Build both phases'),
        assistant('msg_p2', PARENT, 2, ms(1), { finish: 'tool-calls' }),
        synthetic('msg_p3', PARENT, 3, ms(4), { child: KID, agent: 'general', state: 'completed', text: 'Phase 1 built.' }),
        assistant('msg_p4', PARENT, 4, ms(5), { finish: 'tool-calls' }),
        synthetic('msg_p5', PARENT, 5, ms(8), { child: KID2, agent: 'general', state: 'completed', text: 'Phase 2 built.' }),
        idle('msg_p6', PARENT, 6, ms(9)),
        user('msg_k1', KID, 1, ms(2), 'Build phase 1'),
        assistant('msg_k2', KID, 2, ms(3)),
        user('msg_c1', KID2, 1, ms(6), 'Build phase 2'),
        assistant('msg_c2', KID2, 2, ms(7)),
      ],
      parts: [
        tool('msg_p2', PARENT, 0, ms(1), 'subagent', {
          input: { agent: 'general', description: 'Phase 1', prompt: 'Build phase 1' },
          metadata: { sessionID: KID, status: 'completed', truncated: false },
        }),
        tool('msg_p4', PARENT, 0, ms(5), 'subagent', {
          input: { agent: 'general', description: 'Phase 2', prompt: 'Build phase 2' },
          metadata: { sessionID: KID2, status: 'completed', truncated: false },
        }),
        tool('msg_k2', KID, 0, ms(3), 'edit', { input: { path: path.join(tree.cwd, 'src', 'a.js'), oldString: 'a', newString: 'b' } }),
        tool('msg_c2', KID2, 0, ms(7), 'shell', { input: { command: 'npm test' } }),
      ],
    });

    withEnv(tree, () => {
      const outDir = path.join(tree.root, 'out');
      const run = cli(['transcript', '--project', tree.projectRoot, '--out', outDir], tree.projectRoot);
      assert.equal(run.status, 0);
      assert.equal(run.err, '');
      assert.ok(run.out.includes('Steps:           7 (1 user messages, 0 errors, 2 subagents)\n'));

      // Eight characters would give both subagents "ses_7f3a". Each label grows to the first character
      // that tells the two ids apart, and each Agent line carries the label of the step lines.
      assert.deepEqual(fs.readFileSync(path.join(outDir, `${PARENT}.txt`), 'utf8').split('\n'), [
        `# Transcript of session ${PARENT}`,
        'Harness: opencode. Kind: parent. Started: 2026-03-01 10:00 UTC. Last write: 2026-03-01 10:09 UTC.',
        'Steps: 7. User messages: 1. Errors: 0. Subagents: 2.',
        `Agent ses_7f3a9c21a: ${KID}, 2 steps, first step 3.`,
        `Agent ses_7f3a9c21c: ${KID2}, 2 steps, first step 6.`,
        'Times are UTC. One line for each step: the number, the time, the agent, the kind, the tool, the file, the text, and the error.',
        '',
        '1 10:00 main user - - | Build both phases',
        `2 10:01 main delegate subagent - | general: Phase 1 -> ${KID}`,
        '3 10:02 ses_7f3a9c21a user - - | Build phase 1',
        '4 10:03 ses_7f3a9c21a edit edit src/a.js | -',
        `5 10:05 main delegate subagent - | general: Phase 2 -> ${KID2}`,
        '6 10:06 ses_7f3a9c21c user - - | Build phase 2',
        '7 10:07 ses_7f3a9c21c shell shell - | npm test',
        '',
      ]);
    });
  } finally {
    removeFixture(tree.root);
  }
});

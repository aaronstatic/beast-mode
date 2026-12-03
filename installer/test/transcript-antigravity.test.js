// installer/test/transcript-antigravity.test.js
//
// The tests of the transcript mode of the Antigravity reader of
// installer/readers/antigravity.js: each step kind, a failed result, a failed
// command, an ask result, the results of parallel calls, the link of a
// delegate step to its child, the request of the user, the task of a
// subagent, the subagents at every depth, the newest pick, the pick of
// ANTIGRAVITY_CONVERSATION_ID and its fallback, an id, a prefix, an
// ambiguous prefix, a line that is not JSON, an unread log, the fallback
// note, and one run of "beast-mode transcript" and of "beast-mode tokens" on
// an Antigravity tree.
//
// Every test builds its own data home under os.tmpdir() with the builders of
// test/fixtures/antigravity-home.js, sets the times of the logs with
// fs.utimesSync(), and removes the tree. Every read passes an env object
// that sets ANTIGRAVITY_APP_DATA_DIR and HOME to the temp tree, and the
// object holds ANTIGRAVITY_CONVERSATION_ID only when the test sets it, so a
// run inside an Antigravity shell gives the same result as a run in any
// other shell. No test reads the real home directory.
//
// A test of the step parser reads one workspace through the fallback
// (BEAST_MODE_SQLITE "none"), so it runs on every host. A test of the pick
// needs two or more top-level conversations of one workspace, which only the
// database names, so it carries the option { skip: SQLITE_SKIP }. The CLI
// tests set ANTIGRAVITY_APP_DATA_DIR, CLAUDE_CONFIG_DIR, DSH_HOME, and
// BEAST_MODE_SQLITE on process.env, point XDG_DATA_HOME at an absent folder
// of the tree, delete the four current-session variables and OPENCODE_DB,
// and restore all ten in a finally block. OpenCode keeps its store under
// XDG_DATA_HOME, else under ~/.local/share, so the commands read no OpenCode
// store of the host.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { main } from '../bin/beast-mode.js';
import { findPluginRoot } from '../lib/source.js';
import antigravity, { transcript } from '../readers/antigravity.js';
import {
  BASE_TIME,
  SQLITE_SKIP,
  createHome,
  iso,
  mail,
  reminder,
  response,
  result,
  spawned,
  user,
  writeDatabase,
  writeLastConversations,
  writeLink,
  writeLog,
} from './fixtures/antigravity-home.js';
import { removeFixture } from './helpers.js';

/** The plugin root of this repository, for the CLI tests. */
const PLUGIN_ROOT = findPluginRoot(import.meta.dirname);

/** The ids of the fixture conversations. Each one has the shape of a real id. */
const PARENT = 'a1a1a1a1-0000-4000-8000-000000000001';
const KID = 'b2b2b2b2-0000-4000-8000-000000000002';
const GRAND = 'c3c3c3c3-0000-4000-8000-000000000003';
const SIBLING = 'b2b2ffff-0000-4000-8000-000000000004';
const OTHER = 'd4d4d4d4-0000-4000-8000-000000000005';

/** The model of the fixture steps. */
const MODEL = 'gemini-4-neon-high';

/** The skip message of the mode 000 test, or false for a host that runs it. */
const ROOT_SKIP =
  typeof process.getuid === 'function' && process.getuid() !== 0
    ? false
    : 'This process runs as root, or this host holds no user id, so mode 000 stops no read.';

/** The fallback note of a run with BEAST_MODE_SQLITE "none". */
const SQLITE_OFF_NOTE =
  'BEAST_MODE_SQLITE holds "none", so the reader read no conversation database of Antigravity. ' +
  'The reader matched the project through cache/last_conversations.json and the subagent links instead, ' +
  'and that map names only the newest top-level conversation of each workspace, so older conversations are missing. ' +
  'Run Node.js 22.13 or later, which holds node:sqlite, to read every conversation.';

/**
 * One expected raw step.
 *
 * @param {string} kind
 * @param {string | null} tool
 * @param {string | null} file
 * @param {string} text
 * @param {number} minute
 * @param {string | null} [error]
 */
function step(kind, tool, file, text, minute, error = null) {
  return { at: iso(minute), kind, tool, file, text, error };
}

/**
 * Read one transcript of the tree through the fallback. The env of the read
 * holds ANTIGRAVITY_CONVERSATION_ID only when "current" is a string.
 *
 * @param {ReturnType<typeof createHome>} tree
 * @param {string | null} [sessionId]
 * @param {string | null} [current]
 * @param {{ database?: boolean }} [opts] True reads the database.
 */
function readTree(tree, sessionId = null, current = null, opts = {}) {
  /** @type {Record<string, string>} */
  const env = { ...tree.env };
  if (opts.database !== true) env.BEAST_MODE_SQLITE = 'none';
  if (current !== null) env.ANTIGRAVITY_CONVERSATION_ID = current;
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
 * The notes of a fallback read, with the fallback note dropped. A test of
 * the step parser reads through the fallback, and that note is no subject
 * of the test.
 *
 * @param {{ notes: string[] }} answer
 * @returns {string[]}
 */
function otherNotes(answer) {
  return answer.notes.filter((note) => note !== SQLITE_OFF_NOTE);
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

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// The steps of one log
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

test('each kind of the kinds table gives one step with its tool, file, and text', () => {
  const tree = createHome();
  try {
    const long = { Message: 'm'.repeat(200), Recipient: KID };
    const file = (/** @type {string} */ name) => path.join(tree.cwd, 'src', name);
    writeLog(tree, PARENT, [
      user(0, 0, 'Fix the login bug'),
      response(1, 1, {
        model: MODEL,
        content: 'I read the file first.',
        calls: [
          { name: 'read_file', args: { Path: file('a.js'), StartLine: 10, EndLine: 14 } },
          { name: 'read_file', args: { Path: file('b.js') } },
        ],
      }),
      response(2, 2, {
        calls: [
          { name: 'read_file', args: { Path: file('c.js'), StartLine: 40 } },
          { name: 'read_file', args: { Path: file('d.js'), EndLine: 20 } },
          { name: 'write_file', args: { Path: file('e.js'), Content: 'export {};', Overwrite: true } },
          { name: 'edit_file', args: { Path: file('a.js'), Target: 'a', Replacement: 'b' } },
          { name: 'run_command', args: { CommandLine: 'npm test', WaitMsBeforeAsync: 5000, toolSummary: 'Test run' } },
          { name: 'search_web', args: { query: 'node sqlite', domain: 'nodejs.org' } },
          { name: 'search_web', args: { query: 'zstd' } },
          { name: 'ask_question', args: { questions: [{ question: 'Which fix?', options: ['A', 'B'] }, { question: 'Why?' }] } },
          { name: 'invoke_subagent', args: { TypeName: 'research', Role: 'Code Reader', Prompt: 'Read it.' } },
          { name: 'send_message', args: long },
          { name: 'manage_subagents', args: { Action: 'list' } },
          { name: 'update_steps' },
        ],
      }),
      // A response with no call gives no step.
      response(3, 3, { model: MODEL, content: 'Done.' }),
    ]);
    writeLastConversations(tree, { [tree.cwd]: PARENT });

    const answer = readTree(tree);
    assert.deepEqual(otherNotes(answer), []);

    const other = `${JSON.stringify(long).slice(0, 117)}...`;
    assert.equal(other.length, 120);

    assert.deepEqual(answer.transcript?.agents, [
      {
        id: PARENT,
        steps: [
          step('user', null, null, 'Fix the login bug', 0),
          step('read', 'read_file', file('a.js'), 'lines 10-14', 1),
          step('read', 'read_file', file('b.js'), '', 1),
          step('read', 'read_file', file('c.js'), 'from line 40', 2),
          step('read', 'read_file', file('d.js'), 'lines 1-20', 2),
          step('write', 'write_file', file('e.js'), '', 2),
          step('edit', 'edit_file', file('a.js'), '', 2),
          step('shell', 'run_command', null, 'npm test', 2),
          step('search', 'search_web', null, 'node sqlite in nodejs.org', 2),
          step('search', 'search_web', null, 'zstd', 2),
          step('ask', 'ask_question', null, 'Which fix?', 2),
          step('delegate', 'invoke_subagent', null, 'research: Code Reader', 2),
          step('other', 'send_message', null, other, 2),
          step('other', 'manage_subagents', null, '{"Action":"list"}', 2),
          // A call with no "args" gives an empty text.
          step('other', 'update_steps', null, '', 2),
        ],
      },
    ]);
    assert.equal(answer.transcript?.id, PARENT);
    assert.equal(answer.transcript?.kind, 'parent');
    assert.equal(answer.transcript?.parent, null);
    assert.equal(answer.transcript?.created, iso(0));
    assert.equal(answer.transcript?.writtenAt, BASE_TIME.toISOString());
  } finally {
    removeFixture(tree.root);
  }
});

test('a failed result gives the error, a failed command gives its output, and an ask result gives the answer', () => {
  const tree = createHome();
  try {
    const a = path.join(tree.cwd, 'a.txt');
    writeLog(tree, PARENT, [
      user(0, 0, 'Go'),
      // Three parallel calls of one response: the results follow in call order.
      response(1, 1, {
        calls: [
          { name: 'read_file', args: { Path: path.join(tree.cwd, 'gone.txt') } },
          { name: 'read_file', args: { Path: a } },
          { name: 'run_command', args: { CommandLine: 'ls /gone' } },
        ],
      }),
      result(2, 2, 'Encountered error in step execution: file does not exist', { error: 'file does not exist' }),
      result(3, 2, 'Showing lines 1-2 of 2\n1: alpha\n2: beta'),
      result(4, 2, "Command exited with code 2.\n\nCommand output:\nls: cannot access '/gone': No such file or directory"),
      response(5, 3, {
        calls: [
          { name: 'edit_file', args: { Path: a, Target: 'zzz', Replacement: 'q' } },
          { name: 'write_file', args: { Path: a, Content: 'hi' } },
          { name: 'run_command', args: { CommandLine: 'true' } },
          { name: 'ask_question', args: { questions: [{ question: 'Ship it?', options: ['Yes', 'No'] }] } },
        ],
      }),
      // An ERROR record with no "error" field keeps its text, and one with no text gives "(no text)".
      result(6, 4, 'target content not found in the file', { status: 'ERROR' }),
      result(7, 4, '', { status: 'ERROR' }),
      result(8, 4, 'Command exited with code 0.\n\nCommand output:\n'),
      result(9, 5, 'The user answered: Yes'),
      // A result with no open call adds nothing.
      result(10, 5, 'Stray result'),
      // One call with no result: the next response starts a fresh list.
      response(11, 6, { calls: [{ name: 'run_command', args: { CommandLine: 'sleep 9' } }] }),
      response(12, 7, { calls: [{ name: 'run_command', args: { CommandLine: 'false' } }] }),
      result(13, 8, 'Command exited with code 1.'),
    ]);
    writeLastConversations(tree, { [tree.cwd]: PARENT });

    const answer = readTree(tree);
    assert.deepEqual(otherNotes(answer), []);
    assert.deepEqual(answer.transcript?.agents[0].steps, [
      step('user', null, null, 'Go', 0),
      step('read', 'read_file', path.join(tree.cwd, 'gone.txt'), '', 1, 'file does not exist'),
      step('read', 'read_file', a, '', 1),
      step(
        'shell',
        'run_command',
        null,
        'ls /gone',
        1,
        "Command exited with code 2.\n\nCommand output:\nls: cannot access '/gone': No such file or directory"
      ),
      step('edit', 'edit_file', a, '', 3, 'target content not found in the file'),
      step('write', 'write_file', a, '', 3, '(no text)'),
      step('shell', 'run_command', null, 'true', 3),
      step('ask', 'ask_question', null, 'The user answered: Yes', 3),
      step('shell', 'run_command', null, 'sleep 9', 6),
      step('shell', 'run_command', null, 'false', 7, 'Command exited with code 1.'),
    ]);
  } finally {
    removeFixture(tree.root);
  }
});

test('a delegate step names its child from the result text, else from one unique spawn link', () => {
  const tree = createHome();
  try {
    const call = (/** @type {string} */ role) => ({
      name: 'invoke_subagent',
      args: { TypeName: 'self', Role: role, Prompt: 'Count.' },
    });
    writeLog(tree, PARENT, [
      user(0, 0, 'Start four helpers'),
      response(1, 1, { calls: [call('Counter A'), call('Counter B')] }),
      // Both links of two parallel calls carry one spawnStepIndex, so the
      // result text is the link that counts.
      result(2, 2, spawned(KID, tree.cwd)),
      result(3, 2, spawned(SIBLING, tree.cwd)),
      response(4, 3, { calls: [call('Counter C')] }),
      // A result with no child id: the one link of index 5 names the child.
      result(5, 4, 'Created the following subagent.'),
      response(6, 5, { calls: [call('Counter D'), call('Counter E')] }),
      // Two links of index 7 and no child id: the step names no child.
      result(7, 6, 'Created the following subagent.'),
      result(8, 6, 'Encountered error in step execution: no such type', { error: 'no such type' }),
    ]);
    writeLink(tree, PARENT, KID, { workspaces: [tree.cwd], spawnStepIndex: 3 });
    writeLink(tree, PARENT, SIBLING, { workspaces: [tree.cwd], spawnStepIndex: 3 });
    writeLink(tree, PARENT, GRAND, { workspaces: [tree.cwd], spawnStepIndex: 5 });
    writeLink(tree, PARENT, OTHER, { workspaces: [tree.cwd], spawnStepIndex: 7 });
    writeLink(tree, PARENT, 'e5e5e5e5-0000-4000-8000-000000000006', { workspaces: [tree.cwd], spawnStepIndex: 7 });
    writeLastConversations(tree, { [tree.cwd]: PARENT });

    const answer = readTree(tree);
    assert.deepEqual(otherNotes(answer), []);
    assert.deepEqual(answer.transcript?.agents[0].steps, [
      step('user', null, null, 'Start four helpers', 0),
      step('delegate', 'invoke_subagent', null, `self: Counter A -> ${KID}`, 1),
      step('delegate', 'invoke_subagent', null, `self: Counter B -> ${SIBLING}`, 1),
      step('delegate', 'invoke_subagent', null, `self: Counter C -> ${GRAND}`, 3),
      step('delegate', 'invoke_subagent', null, 'self: Counter D', 5),
      step('delegate', 'invoke_subagent', null, 'self: Counter E', 5, 'no such type'),
    ]);
  } finally {
    removeFixture(tree.root);
  }
});

test('only the request of the user and the mail of the parent give a user step', () => {
  const tree = createHome();
  try {
    writeLog(tree, PARENT, [
      user(0, 0, 'Count the lines'),
      // A content with no <USER_REQUEST> tag counts whole, and an empty one gives no step.
      { step_index: 1, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: '2026-03-01T10:01:00Z', content: '  plain text  ' },
      { step_index: 2, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: '2026-03-01T10:01:00Z', content: '' },
      reminder(3, 2),
      // The reply of a subagent reaches the parent as mail, and it gives no step.
      mail(4, 3, KID, '3'),
    ]);
    writeLog(tree, KID, [
      // The task of a subagent arrives as mail from its parent.
      mail(0, 4, PARENT, 'Run wc -l notes.txt and reply with only the number.'),
      response(1, 4, { calls: [{ name: 'run_command', args: { CommandLine: 'wc -l notes.txt' } }] }),
      result(2, 5, 'Command exited with code 0.\n\nCommand output:\n3 notes.txt'),
      // Mail from another agent, and a reminder of the harness, give no step.
      mail(3, 6, SIBLING, 'hello'),
      reminder(4, 6),
      response(5, 7, { calls: [{ name: 'send_message', args: { Message: '3', Recipient: PARENT } }] }),
    ]);
    writeLink(tree, PARENT, KID, { workspaces: [tree.cwd] });
    writeLastConversations(tree, { [tree.cwd]: PARENT });

    const answer = readTree(tree);
    assert.deepEqual(otherNotes(answer), []);
    assert.deepEqual(answer.transcript?.agents, [
      {
        id: PARENT,
        steps: [step('user', null, null, 'Count the lines', 0), step('user', null, null, 'plain text', 1)],
      },
      {
        id: KID,
        steps: [
          step('user', null, null, 'Run wc -l notes.txt and reply with only the number.', 4),
          step('shell', 'run_command', null, 'wc -l notes.txt', 4),
          step('other', 'send_message', null, `{"Message":"3","Recipient":"${PARENT}"}`, 7),
        ],
      },
    ]);
  } finally {
    removeFixture(tree.root);
  }
});

test('a parent brings its subagents at every depth, and a subagent id brings its own subagents', () => {
  const tree = createHome();
  try {
    writeLog(tree, PARENT, [user(0, 0, 'parent work')]);
    writeLog(tree, KID, [mail(0, 1, PARENT, 'kid work')]);
    writeLog(tree, GRAND, [mail(0, 2, KID, 'grand work')]);
    writeLog(tree, SIBLING, [mail(0, 3, PARENT, 'sibling work')]);
    writeLink(tree, PARENT, KID, { workspaces: [tree.cwd] });
    writeLink(tree, PARENT, SIBLING, { workspaces: [tree.cwd] });
    // A child of another workspace still belongs to the run of its parent.
    writeLink(tree, KID, GRAND, { workspaces: [tree.otherRoot] });
    writeLastConversations(tree, { [tree.cwd]: PARENT });

    const whole = readTree(tree);
    assert.deepEqual(agentIds(whole), [PARENT, KID, SIBLING, GRAND]);
    assert.equal(whole.transcript?.agents[3].steps[0].text, 'grand work');

    const kid = readTree(tree, KID);
    assert.equal(kid.transcript?.kind, 'subagent');
    assert.equal(kid.transcript?.parent, PARENT);
    assert.deepEqual(agentIds(kid), [KID, GRAND]);
  } finally {
    removeFixture(tree.root);
  }
});

test('each line that is not JSON adds to one note, and each log that the reader cannot read adds to another', {
  skip: ROOT_SKIP,
}, () => {
  const tree = createHome();
  const locked = writeLog(tree, KID, [mail(0, 1, PARENT, 'kid work')]);
  try {
    writeLog(tree, PARENT, [user(0, 0, 'Go'), '{"step_index": 1, "ty', 'not json']);
    writeLink(tree, PARENT, KID, { workspaces: [tree.cwd] });
    writeLastConversations(tree, { [tree.cwd]: PARENT });
    fs.chmodSync(locked, 0o000);

    // A pick with no id adds no fallback note, so the two notes stand alone.
    const answer = readTree(tree);
    assert.deepEqual(agentIds(answer), [PARENT]);
    assert.deepEqual(answer.notes, [
      'The reader skipped 2 lines of the log that are not JSON.',
      'The reader could not read 1 log files.',
    ]);
  } finally {
    fs.chmodSync(locked, 0o644);
    removeFixture(tree.root);
  }
});

test('a project with no conversation, a home with no brain directory, and a call with no project root give no transcript', () => {
  const tree = createHome();
  try {
    writeLog(tree, OTHER, [user(0, 0, 'their work')]);
    writeLastConversations(tree, { [tree.otherRoot]: OTHER });

    // A pick with no id adds no note of its own, also through the fallback.
    assert.deepEqual(readTree(tree), { transcript: null, notes: [] });
    // An id that names nothing adds the fallback note, because the map can miss it.
    assert.deepEqual(readTree(tree, 'abc'), { transcript: null, notes: [SQLITE_OFF_NOTE] });
    // The conversation of the other workspace matches no id of this project.
    assert.deepEqual(readTree(tree, OTHER).transcript, null);

    const bare = { ...tree.env, ANTIGRAVITY_APP_DATA_DIR: path.join(tree.root, 'absent') };
    assert.deepEqual(transcript({ projectRoot: tree.projectRoot, sessionId: null, env: bare }).transcript, null);

    const note = 'The caller named no project root, so the reader read no conversation log of Antigravity.';
    assert.deepEqual(transcript({ projectRoot: '  ', sessionId: null, env: tree.env }), {
      transcript: null,
      notes: [note],
    });
    assert.deepEqual(transcript(), { transcript: null, notes: [note] });
  } finally {
    removeFixture(tree.root);
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// The session pick
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * Write the pick fixture: two top-level conversations of the project, a
 * child and a grandchild of the older one, and a conversation of the other
 * workspace, with the database rows of all five.
 *
 * @param {ReturnType<typeof createHome>} tree
 * @returns {{ january: Date, february: Date, march: Date }}
 */
function writePickTree(tree) {
  const january = new Date('2026-01-15T08:00:00.000Z');
  const february = new Date('2026-02-15T08:00:00.000Z');
  const march = new Date('2026-03-15T08:00:00.000Z');

  writeLog(tree, PARENT, [user(0, 0, 'running work')], { mtime: january });
  writeLog(tree, KID, [mail(0, 1, PARENT, 'kid work')], { mtime: march });
  writeLog(tree, GRAND, [mail(0, 2, KID, 'grand work')], { mtime: march });
  writeLog(tree, SIBLING, [user(0, 3, 'newer work')], { mtime: february });
  writeLog(tree, OTHER, [user(0, 4, 'their work')], { mtime: march });
  writeDatabase(tree, [
    { id: PARENT, workspaces: [tree.cwd] },
    { id: KID, parent: PARENT, workspaces: [tree.cwd] },
    { id: GRAND, parent: KID, workspaces: [tree.cwd] },
    { id: SIBLING, workspaces: [tree.cwd] },
    { id: OTHER, workspaces: [tree.otherRoot] },
  ]);
  return { january, february, march };
}

test('with no id, the reader picks the newest log of a top-level conversation', { skip: SQLITE_SKIP }, () => {
  const tree = createHome();
  try {
    const { february } = writePickTree(tree);

    // The newest logs of the tree are subagent logs, and a log of another workspace.
    const answer = readTree(tree, null, null, { database: true });
    assert.deepEqual(answer.notes, []);
    assert.equal(answer.transcript?.id, SIBLING);
    assert.equal(answer.transcript?.writtenAt, february.toISOString());
    assert.notEqual(answer.transcript?.current, true);
    assert.deepEqual(agentIds(answer), [SIBLING]);
  } finally {
    removeFixture(tree.root);
  }
});

test('with no id, ANTIGRAVITY_CONVERSATION_ID picks the run of its conversation, and an id still wins', {
  skip: SQLITE_SKIP,
}, () => {
  const tree = createHome();
  try {
    const { january } = writePickTree(tree);
    const db = { database: true };

    // The shell of a subagent holds the id of that subagent. The walk reaches the parent of the run.
    for (const current of [PARENT, KID, GRAND, ` ${GRAND} `]) {
      const answer = readTree(tree, null, current, db);
      assert.deepEqual(answer.notes, []);
      assert.equal(answer.transcript?.id, PARENT, `the value "${current}" names the run of its parent`);
      assert.equal(answer.transcript?.current, true);
      assert.equal(answer.transcript?.writtenAt, january.toISOString());
      assert.deepEqual(agentIds(answer), [PARENT, KID, GRAND]);
    }

    // An id wins over the variable, and an id pick holds no "current" mark.
    const byId = readTree(tree, SIBLING, KID, db);
    assert.equal(byId.transcript?.id, SIBLING);
    assert.notEqual(byId.transcript?.current, true);
    assert.equal(readTree(tree, KID, SIBLING, db).transcript?.kind, 'subagent');

    // A value of another workspace, an unknown id, a prefix, and a blank value fall back to the newest log.
    for (const current of [OTHER, 'no-such-conversation', 'a1a1', '   ']) {
      const answer = readTree(tree, null, current, db);
      assert.equal(answer.transcript?.id, SIBLING, `the value "${current}" falls back to the newest log`);
      assert.notEqual(answer.transcript?.current, true);
    }
  } finally {
    removeFixture(tree.root);
  }
});

test('an exact id and a unique prefix each pick one conversation, and an ambiguous prefix gives one note', {
  skip: SQLITE_SKIP,
}, () => {
  const tree = createHome();
  try {
    writePickTree(tree);
    const db = { database: true };

    assert.equal(readTree(tree, PARENT, null, db).transcript?.id, PARENT);
    assert.equal(readTree(tree, 'a1a1', null, db).transcript?.id, PARENT);
    assert.equal(readTree(tree, ' c3 ', null, db).transcript?.id, GRAND);

    // KID and SIBLING both start with "b2b2". The newer log comes first.
    assert.deepEqual(readTree(tree, 'b2b2', null, db), {
      transcript: null,
      notes: [`The id "b2b2" matches more than one session: ${KID}, ${SIBLING}.`],
    });

    // A text that names no id gives no transcript and no note. The core prints the line of that state.
    assert.deepEqual(readTree(tree, 'zz', null, db), { transcript: null, notes: [] });
    assert.deepEqual(readTree(tree, 'd4d4', null, db), { transcript: null, notes: [] });
  } finally {
    removeFixture(tree.root);
  }
});

test('the default export carries transcript() beside the token members', () => {
  assert.equal(antigravity.transcript, transcript);
  assert.equal(typeof antigravity.available, 'function');
  assert.equal(typeof antigravity.read, 'function');
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// The CLI
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * Run one function with the environment of the CLI tests, and restore every
 * variable afterwards. XDG_DATA_HOME points at an absent folder of the tree,
 * and OPENCODE_DB and OPENCODE_SESSION_ID are deleted, so no reader reads the
 * OpenCode store of the host or picks the session of an OpenCode shell.
 *
 * @param {ReturnType<typeof createHome>} tree
 * @param {() => void} body
 * @returns {void}
 */
function withEnv(tree, body) {
  const names = [
    'ANTIGRAVITY_APP_DATA_DIR',
    'CLAUDE_CONFIG_DIR',
    'DSH_HOME',
    'BEAST_MODE_SQLITE',
    'XDG_DATA_HOME',
    'ANTIGRAVITY_CONVERSATION_ID',
    'CLAUDE_CODE_SESSION_ID',
    'DSH_SESSION_ID',
    'OPENCODE_SESSION_ID',
    'OPENCODE_DB',
  ];
  /** @type {Record<string, string | undefined>} */
  const saved = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  try {
    process.env.ANTIGRAVITY_APP_DATA_DIR = tree.home;
    process.env.CLAUDE_CONFIG_DIR = tree.env.CLAUDE_CONFIG_DIR;
    process.env.DSH_HOME = tree.env.DSH_HOME;
    process.env.BEAST_MODE_SQLITE = 'none';
    // No OpenCode data: the store under the real ~/.local/share/opencode never reaches a command.
    process.env.XDG_DATA_HOME = path.join(tree.root, 'xdg-data-absent');
    for (const name of ['ANTIGRAVITY_CONVERSATION_ID', 'CLAUDE_CODE_SESSION_ID', 'DSH_SESSION_ID', 'OPENCODE_SESSION_ID', 'OPENCODE_DB']) {
      delete process.env[name];
    }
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
 * command, and one subagent with a search.
 *
 * @param {ReturnType<typeof createHome>} tree
 * @returns {void}
 */
function writeCliTree(tree) {
  writeLog(tree, PARENT, [
    user(0, 0, 'Fix the bug'),
    response(1, 1, { model: MODEL, input: 9000, output: 500, calls: [{ name: 'read_file', args: { Path: path.join(tree.cwd, 'src', 'a.js') } }] }),
    result(2, 1, 'Showing lines 1-1 of 1\n1: x'),
    response(3, 2, { model: MODEL, input: 1000, cacheRead: 9000, output: 50, calls: [{ name: 'invoke_subagent', args: { TypeName: 'self', Role: 'Gate Runner', Prompt: 'Run the gate' } }] }),
    result(4, 3, spawned(KID, tree.cwd)),
    response(5, 5, { model: MODEL, input: 500, cacheRead: 10000, output: 20, calls: [{ name: 'run_command', args: { CommandLine: 'npm test' } }] }),
    result(6, 6, 'Command exited with code 1.\n\nCommand output:\nFAIL'),
  ]);
  writeLog(tree, KID, [
    mail(0, 3, PARENT, 'Run the gate'),
    response(1, 4, { model: MODEL, input: 800, output: 10, calls: [{ name: 'search_web', args: { query: 'TODO' } }] }),
  ]);
  writeLink(tree, PARENT, KID, { workspaces: [tree.cwd], spawnStepIndex: 4 });
  writeLastConversations(tree, { [tree.cwd]: PARENT });
}

test('beast-mode transcript reads an Antigravity conversation the same way as a Claude Code session', () => {
  const tree = createHome();
  try {
    writeCliTree(tree);
    withEnv(tree, () => {
      const outDir = path.join(tree.root, 'out');
      const run = cli(['transcript', '--project', tree.projectRoot, '--out', outDir], tree.projectRoot);
      assert.equal(run.status, 0);
      assert.equal(run.err, '');

      const file = path.join(outDir, `${PARENT}.txt`);
      assert.ok(run.out.includes(`Session:         ${PARENT} (antigravity, parent, started 2026-03-01 10:00 UTC)\n`));
      assert.ok(run.out.includes('Steps:           6 (1 user messages, 1 errors, 1 subagents)\n'));
      assert.ok(run.out.includes(`Transcript:      ${file}\n`));

      assert.deepEqual(fs.readFileSync(file, 'utf8').split('\n'), [
        `# Transcript of session ${PARENT}`,
        'Harness: antigravity. Kind: parent. Started: 2026-03-01 10:00 UTC. Last write: 2026-03-01 12:00 UTC.',
        'Steps: 6. User messages: 1. Errors: 1. Subagents: 1.',
        `Agent b2b2b2b2: ${KID}, 2 steps, first step 4.`,
        'Times are UTC. One line for each step: the number, the time, the agent, the kind, the tool, the file, the text, and the error.',
        '',
        '1 10:00 main user - - | Fix the bug',
        '2 10:01 main read read_file src/a.js | -',
        `3 10:02 main delegate invoke_subagent - | self: Gate Runner -> ${KID}`,
        '4 10:03 b2b2b2b2 user - - | Run the gate',
        '5 10:04 b2b2b2b2 search search_web - | TODO',
        // The core joins the lines of an error with one space each, so the blank line gives two.
      '6 10:05 main shell run_command - | npm test | error: Command exited with code 1.  Command output: FAIL',
        '',
      ]);

      // The shell of the subagent holds its id. The command reads the run of its parent.
      process.env.ANTIGRAVITY_CONVERSATION_ID = KID;
      const current = cli(['transcript', '--project', tree.projectRoot], tree.projectRoot);
      assert.equal(current.status, 0);
      assert.ok(current.out.includes(`Session:         ${PARENT} (antigravity, parent, started 2026-03-01 10:00 UTC)\n`));

      // An id of the subagent reads the subagent alone.
      const sub = cli(['transcript', 'b2b2', '--project', tree.projectRoot], tree.projectRoot);
      assert.equal(sub.status, 0);
      assert.ok(sub.out.includes(`Session:         ${KID} (antigravity, subagent, started 2026-03-01 10:03 UTC)\n`));
    });
  } finally {
    removeFixture(tree.root);
  }
});

test('beast-mode tokens reports the Antigravity sessions of a project with the antigravity harness', () => {
  const tree = createHome();
  try {
    writeCliTree(tree);
    withEnv(tree, () => {
      assert.equal(cli(['install', 'antigravity', '--project', tree.projectRoot], tree.projectRoot).status, 0);

      const run = cli(['tokens', '--json', '--project', tree.projectRoot], tree.projectRoot);
      assert.equal(run.status, 0);
      const document = JSON.parse(run.out);
      assert.deepEqual(document.harnesses, [{ id: 'antigravity', reader: 'present' }]);
      assert.deepEqual(
        document.sessions.map((/** @type {Record<string, any>} */ s) => [s.id, s.harness, s.kind, s.steps, s.promptTokens]),
        [
          [PARENT, 'antigravity', 'parent', 3, 29500],
          [KID, 'antigravity', 'subagent', 1, 800],
        ]
      );
      // The fallback note of this host-independent run reaches the error stream.
      assert.ok(run.err.includes('BEAST_MODE_SQLITE holds "none"'));
    });
  } finally {
    removeFixture(tree.root);
  }
});

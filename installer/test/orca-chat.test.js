// installer/test/orca-chat.test.js
//
// The chat coordinator (chat-tabs, Phase 1): `/orca-feature` and `/orca-epic`
// run from an Orca chat tab. The tab-kind table, the decisions F1, F1a, E1,
// and E1a, the conductor title of each tab kind (`chat rename` for a chat,
// `terminal rename` for a terminal, nothing for a worker), and the static
// pins: one builder and one caller of `chat rename`, and no caller flag.
//
// The chat worker (Phase 2): the surface of a worker (`surfaceOf()`, the
// record key), the start of a chat worker on the agent path (no Enter, no
// rename, `submit` from the receipt state), the `orcaCall()` refusal, the
// wake sender (`senderOf()`, `senderMatches()`, a wake that names a
// `structworker_` handle), the background wait, the dsh chat homes, the
// close, and the worker specs.
//
// The forced surface (Phase 4): `agents.<id>.surface` and its installer-only
// check (`agent-surface`), `agentPrefs()`, the launch path of decide and of
// every start (`agent launch`, then `worker-start --terminal <address>`), its
// fallback, its failures (a refused launch, a lost one, a failed attach), the
// new lane that makes its worktree first, and the close of a chat that Orca
// keeps.
//
// The model and the effort (Phase 5): `agents.<id>.model` and `.effort`, their installer-only checks
// (`agent-model`, `agent-effort`), `agentPrefs()`, the exact arguments of `worker-start` (the agent path)
// and of `agent launch` (the launch path), the starts that never pass them, the detect fields, the OpenCode
// model on a new lane, and the failed start that names the `model` key.
//
// No test starts a real Orca CLI: every Orca call reaches a fake runner,
// which also fails the test on a `terminal` verb that targets a chat address.
// Git runs for real, in temporary repositories only. No test reads the dsh
// home or the Orca settings of the host: HOME is a temporary folder, and
// DSH_HOME and DSH_SESSION_ID of the shell never reach a step.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { adapters } from '../adapters/index.js';
import { findPluginRoot } from '../lib/source.js';
import {
  AGENT_SURFACES,
  CHAT_WORKER_PREFIX,
  ORCA_SESSION_PREFIX,
  WORKER_SURFACES,
  agentLaunch,
  agentPrefs,
  isChatAddress,
  newRecord,
  parseOrcaConfig,
  parseRecord,
  parseTasks,
  readEpicRecord,
  readRecord,
  surfaceOf,
  writeRecord,
} from '../lib/orca/read.js';
import { DSH_WAIT_SAY, decideFeature, epicSetupStop, senderMatches, senderOf, setupStop, tabKindOf } from '../lib/orca/decide.js';
import { WORKER_START_TIMEOUT_MS, defaultRunner, launchOutcomeOf, normalizeWorker, orcaCalls, resolveOrcaExecutable } from '../lib/orca/exec.js';
import { chatDshHomes, dshProjectKey, readDshChild } from '../lib/orca/dsh.js';
import { detect } from '../lib/orca/setup.js';
import {
  docsSpec,
  epicDocsSpec,
  fixSpec,
  inboxSpec,
  phaseSpec,
  planSpec,
  reviewFixSpec,
  reviewSpec,
  stepSpec,
  taskTitleOf,
  verifySpec,
} from '../lib/orca/spec.js';
import { CHAT_ADDRESS_CODE, CHAT_UNCONFIRMED_SAY, SUBMIT_UNCONFIRMED_SAY, chatAddressRefusal, runOrca } from '../lib/orca/steps.js';
import { createTempProjectRoot, removeFixture } from './helpers.js';

const PLUGIN_ROOT = findPluginRoot(import.meta.dirname);
const LIB_ORCA = path.join(PLUGIN_ROOT, 'installer', 'lib', 'orca');
const NODE = '/usr/bin/node';
const FAKE_ORCA = 'fake-orca';
const NOW = new Date('2026-12-03T08:00:00.000Z');
const CONFIG = { version: 1, orchestration: { stages: { implement: 'dsh', review: false } } };
const HAS_GIT = spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0;
const NO_GIT = HAS_GIT ? false : 'git is not installed';

/** A temporary HOME and XDG_CONFIG_HOME, so no read of a step reaches the files of the host. */
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-orca-chat-home-'));
test.after(() => fs.rmSync(HOME, { recursive: true, force: true }));

// ---------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------

/**
 * @param {number} number
 * @param {{ done?: number, open?: number }} [opts]
 * @returns {string}
 */
function phaseText(number, { done = 0, open = 0 } = {}) {
  const lines = [`## Phase ${number}: Slice ${number} (${done}/${done + open} complete)`, ''];
  for (let i = 1; i <= done; i += 1) lines.push(`- [x] **Task ${number}.${i}** done`);
  for (let i = 1; i <= open; i += 1) lines.push(`- [ ] **Task ${number}.${done + i}** open`);
  lines.push('');
  return lines.join('\n');
}

const TASKS = ['# Demo - Task Checklist', '', phaseText(1, { open: 2 })].join('\n');

const BUILD_ORDER = [
  '# Editor - Epic Overview',
  '',
  '## Build Order / Dependencies',
  '',
  '1. **base** - the foundation.',
  '2. **ux** - it needs base.',
  '',
  '**Dependencies between features:**',
  '- base -> ux',
  '',
].join('\n');

/** A Build Order whose two features build side by side, each in a child worktree. */
const SIDE_BY_SIDE = '## Build Order / Dependencies\n\n1. **base** and **ux** build side by side.\n';

/**
 * A fact set where every check of F1 to F8 passes: an Orca tab, every harness
 * installed, the run branch, no record, and one open phase.
 *
 * @param {Record<string, any>} [patch] Top-level keys replace.
 * @returns {any}
 */
function facts(patch = {}) {
  return {
    feature: 'demo',
    flags: { fresh: false, wake: null, dispatch: null, stop: false, acceptDirty: false },
    terminalHandle: 'term-1',
    config: parseOrcaConfig(JSON.stringify(CONFIG)),
    harnesses: ['claude', 'dsh'],
    git: {
      workTree: true,
      detail: [],
      error: null,
      head: 'feat/demo',
      defaultBranch: 'main',
      runBranch: 'feat/demo',
      runBranchExists: true,
      base: 'main',
      dirty: [],
      subjects: [],
    },
    docs: {
      valid: true,
      reason: null,
      exists: true,
      isEpic: false,
      epic: null,
      has: { requirements: true, implementation: true, tasks: true, context: true, inbox: true, codeReview: false },
      tasks: parseTasks(TASKS),
      tasksError: null,
      advancedPhases: [],
      review: null,
      reviewError: null,
      humanTests: [],
      inbox: [],
      inboxActionable: [],
      inboxNewRequirements: [],
      phaseVerdicts: {},
      stepVerdicts: {},
    },
    record: { record: null, note: null },
    orcaStatus: null,
    worker: null,
    ...patch,
  };
}

/**
 * The epic facts that E1 and E1a read, and one failing doc check (E7) after them, so a pass of E1 ends in a
 * different reason than E1 and E1a.
 *
 * @param {Record<string, any>} [patch]
 * @returns {any}
 */
function epicFacts(patch = {}) {
  return {
    epic: 'editor',
    flags: { fresh: false, wake: null, dispatch: null, stop: false, acceptDirty: false },
    terminalHandle: 'term-1',
    config: parseOrcaConfig(JSON.stringify(CONFIG)),
    harnesses: ['claude', 'dsh'],
    epicDocs: { valid: false, reason: 'bad' },
    ...patch,
  };
}

/**
 * The environment of a step in an Orca chat tab: no terminal handle, a session, the fake Orca CLI, and a temporary home.
 *
 * @param {Record<string, string | undefined>} [extra] A key here replaces the chat default. `undefined` removes it.
 * @returns {Record<string, string | undefined>}
 */
function testEnv(extra = {}) {
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CEILING_DIRECTORIES: os.tmpdir(),
    ORCA_AGENT_SESSION_ID: 'sess-chat-1',
    ORCA_CLI_COMMAND: FAKE_ORCA,
    WSL_DISTRO_NAME: '',
    HOME,
    XDG_CONFIG_HOME: path.join(HOME, '.config'),
    XDG_DATA_HOME: path.join(HOME, '.local', 'share'),
    ...extra,
  };
  delete env.ORCA_TERMINAL_HANDLE;
  if (extra.ORCA_TERMINAL_HANDLE) env.ORCA_TERMINAL_HANDLE = extra.ORCA_TERMINAL_HANDLE;
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_COMMON_DIR', 'OPENCODE_DB', 'OPENCODE_SESSION_ID']) {
    delete env[key];
  }
  // The dsh home and the dsh session of the shell that runs the suite never reach a step (Phase 2), and neither
  // does the Orca user data path of the host (Phase 3): a test that reads Orca settings passes its own.
  for (const key of ['DSH_HOME', 'DSH_SESSION_ID', 'ORCA_USER_DATA_PATH']) {
    if (typeof extra[key] !== 'string') delete env[key];
  }
  for (const [key, value] of Object.entries(extra)) {
    if (value === undefined) delete env[key];
  }
  return env;
}

/**
 * @param {string} root
 * @param {string[]} args
 */
function gitIn(root, args) {
  const result = spawnSync('git', args, { cwd: root, env: testEnv(), encoding: 'utf8' });
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
}

/**
 * @param {string} root
 */
function initRepo(root) {
  gitIn(root, ['init', '-q']);
  gitIn(root, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
  gitIn(root, ['config', 'user.name', 'Orca Test']);
  gitIn(root, ['config', 'user.email', 'orca-test@example.invalid']);
  gitIn(root, ['config', 'commit.gpgsign', 'false']);
  gitIn(root, ['add', '-A']);
  gitIn(root, ['commit', '-q', '-m', 'init']);
}

/**
 * @param {string} root
 * @param {Record<string, any>} [config] The orca.json of the project.
 */
function installHarnesses(root, config = CONFIG) {
  for (const id of ['claude', 'dsh']) {
    const dir = path.join(root, ...adapters[id].harnessRoot.split('/'));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '.beast-mode-manifest.json'), '{}\n');
  }
  fs.mkdirSync(path.join(root, '.beast-mode'), { recursive: true });
  fs.writeFileSync(path.join(root, '.beast-mode', 'orca.json'), `${JSON.stringify(config, null, 2)}\n`);
}

/**
 * A temporary project on its run branch `feat/demo`, with one feature `demo` and one open phase.
 *
 * @param {{ config?: Record<string, any> }} [opts]
 * @returns {string}
 */
function makeProject({ config = CONFIG } = {}) {
  const root = createTempProjectRoot();
  installHarnesses(root, config);
  const feature = path.join(root, 'docs', 'features', 'demo');
  fs.mkdirSync(feature, { recursive: true });
  fs.writeFileSync(path.join(feature, 'implementation.md'), '# Demo - Implementation Plan\n');
  fs.writeFileSync(path.join(feature, 'tasks.md'), TASKS);
  initRepo(root);
  gitIn(root, ['switch', '-q', '-c', 'feat/demo']);
  return root;
}

/**
 * A temporary project with the epic `editor` (two features) on main. `lanes`: the two features build side by
 * side in child worktrees, so the project commits the handoff file that each worktree needs.
 *
 * @param {{ config?: Record<string, any>, lanes?: boolean }} [opts]
 * @returns {string}
 */
function makeEpicProject({ config = CONFIG, lanes = false } = {}) {
  const root = createTempProjectRoot();
  installHarnesses(root, config);
  const epic = path.join(root, 'docs', 'features', 'editor');
  fs.mkdirSync(epic, { recursive: true });
  fs.writeFileSync(path.join(epic, 'epic-overview.md'), lanes ? `# Editor - Epic Overview\n\n${SIDE_BY_SIDE}` : BUILD_ORDER);
  if (lanes) {
    fs.writeFileSync(path.join(root, '.beast-mode', 'phase-handoff.md'), '# Phase handoff\n');
    fs.writeFileSync(path.join(root, '.gitignore'), '.beast-mode/briefs/\n');
  }
  for (const name of ['base', 'ux']) {
    fs.mkdirSync(path.join(epic, name));
    fs.writeFileSync(path.join(epic, name, 'implementation.md'), `# ${name} - Implementation Plan\n`);
    fs.writeFileSync(path.join(epic, name, 'tasks.md'), TASKS);
    fs.writeFileSync(path.join(epic, name, 'context.md'), `# ${name} - Context\n\n## Needs Human Verification\n\n`);
  }
  initRepo(root);
  return root;
}

/**
 * @param {unknown} result
 * @returns {import('../lib/orca/steps.js').RunResult}
 */
function envelope(result) {
  return { status: 0, signal: null, stdout: `${JSON.stringify({ ok: true, result })}\n`, stderr: '', error: null };
}

const RUNNING = envelope({ app: { running: true, pid: 1 }, runtime: { state: 'ready', reachable: true }, graph: {} });
const REFUSED = {
  status: 1,
  signal: null,
  stdout: `${JSON.stringify({ ok: false, error: { code: 'chat_not_found', message: 'No chat.' } })}\n`,
  stderr: '',
  error: null,
};

/**
 * @param {string[]} args
 * @returns {boolean} True for the rename of the conductor tab, in either form.
 */
function isConductorRename(args) {
  const title = args[0] === 'chat' ? args[3] : args[0] === 'terminal' ? args[5] : undefined;
  return args[1] === 'rename' && String(title ?? '').startsWith('[PRT] ');
}

/**
 * A runner that answers each Orca call from `answers`, keyed by the verb, runs git for real, and records every
 * call. The conductor rename of both forms goes to `conductor()`, so the call list of the stages stays exact.
 * The chat guard: a `terminal` verb whose `--terminal` value is a chat address fails the test. A key of two
 * words ("terminal wait", "agent launch") wins over the key of the first word, and an answer that is a
 * function answers by the arguments.
 *
 * @param {Record<string, import('../lib/orca/steps.js').RunResult | ((args: string[]) => import('../lib/orca/steps.js').RunResult)>} answers
 */
function fakeRunner(answers = {}) {
  /** @type {string[][]} */
  const calls = [];
  /** @type {string[][]} */
  const conductor = [];
  /** @type {import('../lib/orca/steps.js').Runner} */
  const runner = (command, args, options) => {
    if (command === 'git') return defaultRunner(command, args, options);
    assert.equal(command, FAKE_ORCA, `the runner got the unexpected command ${command}`);
    if (args[0] === 'terminal') {
      const at = args.indexOf('--terminal');
      if (at >= 0) assert.ok(!isChatAddress(args[at + 1]), `a terminal verb targets a chat address: ${args.join(' ')}`);
    }
    if (isConductorRename(args)) {
      conductor.push([...args]);
      return answers['conductor-rename'] ?? envelope({ renamed: true });
    }
    calls.push([...args]);
    const verb = args[0] === 'orchestration' ? args[1] : args[0];
    const pair = args[0] === 'orchestration' ? undefined : answers[`${args[0]} ${args[1]}`];
    const answer = pair ?? answers[verb];
    assert.ok(answer, `no fake Orca answer for: ${args.join(' ')}`);
    return typeof answer === 'function' ? answer(args) : answer;
  };
  return { runner, orca: () => calls, conductor: () => conductor };
}

/**
 * Run one step and parse its one JSON object.
 *
 * @param {string} root
 * @param {string[]} args
 * @param {{ runner: import('../lib/orca/steps.js').Runner, env?: Record<string, string | undefined> }} opts
 * @returns {Record<string, any>}
 */
function orcaStep(root, args, { runner, env = testEnv() }) {
  let out = '';
  const stdout = /** @type {any} */ ({ write: (chunk) => ((out += chunk), true) });
  runOrca([...args, '--project', root], {
    stdout,
    cwd: root,
    pluginRoot: PLUGIN_ROOT,
    env,
    runner,
    sleep: () => {},
    platform: 'linux',
    execPath: NODE,
    now: () => NOW,
  });
  const lines = out.split('\n').filter((line) => line.length > 0);
  assert.equal(lines.length, 1, `one JSON object per call, got: ${out}`);
  return JSON.parse(lines[0]);
}

// ---------------------------------------------------------------------------
// The tab kind and the chat address
// ---------------------------------------------------------------------------

test('chat address: the two prefixes name a chat, and no other value does', () => {
  assert.equal(CHAT_WORKER_PREFIX, 'structworker_');
  assert.equal(ORCA_SESSION_PREFIX, 'orca_session_id:');
  assert.equal(isChatAddress('structworker_abc'), true);
  assert.equal(isChatAddress('orca_session_id:abc'), true);
  for (const value of ['term-1', 'terminal_abc', '', null, undefined, 7]) assert.equal(isChatAddress(value), false, String(value));
});

test('tab kind table: the worker check comes first, then the terminal, then the chat', () => {
  const kind = (terminalHandle, agentSession) => tabKindOf({ terminalHandle, agentSession });
  assert.equal(kind('term-1', null), 'terminal');
  assert.equal(kind('term-1', 'sess-1'), 'terminal', 'a terminal handle wins over a session');
  assert.equal(kind(null, 'sess-1'), 'chat');
  assert.equal(kind('structworker_abc', null), 'chat-worker');
  assert.equal(kind('structworker_abc', 'sess-1'), 'chat-worker', 'a chat worker carries both variables');
  assert.equal(kind(null, null), 'none');
  assert.equal(tabKindOf({ terminalHandle: null }), 'none', 'a fact set with no agentSession reads as before');
  assert.equal(tabKindOf({ terminalHandle: 'term-1' }), 'terminal');
});

// ---------------------------------------------------------------------------
// The decisions F1, F1a, E1, and E1a
// ---------------------------------------------------------------------------

test('decide F1 and F1a: a chat passes, a worker tab stops worker-tab, and no tab stops not-orca-tab', () => {
  assert.equal(setupStop(facts()), null);
  assert.equal(setupStop(facts({ terminalHandle: null, agentSession: 'sess-1' })), null, 'a chat passes F1');
  assert.equal(setupStop(facts({ agentSession: null })), null, 'a fact set with no agentSession reads as before');

  const none = decideFeature(facts({ terminalHandle: null, agentSession: null }));
  assert.equal(none.action, 'stop');
  assert.equal(none.reason, 'not-orca-tab');
  assert.equal(none.say, 'This run needs an Orca agent tab: a terminal tab or a chat tab.');
  assert.match(none.detail.join(' '), /ORCA_TERMINAL_HANDLE/);
  assert.match(none.detail.join(' '), /ORCA_AGENT_SESSION_ID/);
  assert.match(none.fix, /and run \/orca-feature demo there\.$/);

  for (const agentSession of [null, 'sess-1']) {
    const worker = decideFeature(facts({ terminalHandle: 'structworker_abc', agentSession }));
    assert.equal(worker.action, 'stop');
    assert.equal(worker.reason, 'worker-tab');
    assert.match(worker.fix, /your own agent tab/);
    assert.match(worker.fix, /run \/orca-feature demo there\.$/);
  }
});

test('decide E1 and E1a: a chat passes, a worker tab stops worker-tab, and no tab stops not-orca-tab', () => {
  const reason = (patch) => epicSetupStop(epicFacts(patch))?.reason;
  assert.equal(reason({}), 'epic-missing', 'a terminal passes E1 and meets E7');
  assert.equal(reason({ terminalHandle: null, agentSession: 'sess-1' }), 'epic-missing', 'a chat passes E1');
  assert.equal(reason({ terminalHandle: null, agentSession: null }), 'not-orca-tab');
  assert.equal(reason({ terminalHandle: 'structworker_abc', agentSession: 'sess-1' }), 'worker-tab');

  const none = epicSetupStop(epicFacts({ terminalHandle: null, agentSession: null }));
  assert.equal(none?.say, 'This run needs an Orca agent tab: a terminal tab or a chat tab.');
  assert.match(none?.detail.join(' '), /ORCA_AGENT_SESSION_ID/);
  assert.match(none?.fix, /and run \/orca-epic editor there\.$/);
  const worker = epicSetupStop(epicFacts({ terminalHandle: 'structworker_abc' }));
  assert.match(worker?.fix, /your own agent tab/);
  assert.match(worker?.fix, /run \/orca-epic editor there\.$/);
});

// ---------------------------------------------------------------------------
// The steps
// ---------------------------------------------------------------------------

test('demo: chat coordinator', { skip: NO_GIT }, () => {
  const root = makeProject();
  try {
    const fake = fakeRunner({ status: RUNNING });
    const json = orcaStep(root, ['next', '--feature', 'demo', '--fresh'], { runner: fake.runner });
    assert.equal(json.action, 'start');
    assert.equal(json.conductorTabTitled, true);
    assert.deepEqual(fake.conductor(), [['chat', 'rename', '--name', '[PRT] orca feature demo', '--json']]);
    assert.deepEqual(fake.orca(), [['status', '--json']]);
    assert.equal(
      fake.conductor().some((args) => args[0] === 'terminal'),
      false,
      'no terminal rename'
    );

    const later = orcaStep(root, ['next', '--feature', 'demo'], { runner: fake.runner });
    assert.equal(later.action, 'start');
    assert.equal('conductorTabTitled' in later, false, 'a later call runs no rename');
    assert.equal(fake.conductor().length, 1);
  } finally {
    removeFixture(root);
  }
});

test('chat coordinator: a refused rename keeps the action, with conductorTabTitled false', { skip: NO_GIT }, () => {
  const root = makeProject();
  try {
    const fake = fakeRunner({ status: RUNNING, 'conductor-rename': REFUSED });
    const json = orcaStep(root, ['next', '--feature', 'demo', '--fresh'], { runner: fake.runner });
    assert.equal(json.action, 'start');
    assert.equal(json.conductorTabTitled, false);
    assert.equal(fake.conductor().length, 1);
  } finally {
    removeFixture(root);
  }
});

test('terminal coordinator: a fresh call still runs terminal rename on the handle, and no chat rename', { skip: NO_GIT }, () => {
  const root = makeProject();
  try {
    const fake = fakeRunner({ status: RUNNING });
    const env = testEnv({ ORCA_TERMINAL_HANDLE: 'term-test' });
    const json = orcaStep(root, ['next', '--feature', 'demo', '--fresh'], { runner: fake.runner, env });
    assert.equal(json.action, 'start');
    assert.equal(json.conductorTabTitled, true);
    assert.deepEqual(fake.conductor(), [['terminal', 'rename', '--terminal', 'term-test', '--title', '[PRT] orca feature demo', '--json']]);
  } finally {
    removeFixture(root);
  }
});

test('chat worker tab: next stops worker-tab with no Orca call, for a feature and for an epic', { skip: NO_GIT }, () => {
  const root = makeProject();
  const epicRoot = makeEpicProject();
  try {
    const env = testEnv({ ORCA_TERMINAL_HANDLE: 'structworker_abc' });
    const fake = fakeRunner({});
    const feature = orcaStep(root, ['next', '--feature', 'demo', '--fresh'], { runner: fake.runner, env });
    assert.deepEqual([feature.action, feature.reason], ['stop', 'worker-tab']);
    const epic = orcaStep(epicRoot, ['next', '--epic', 'editor', '--fresh'], { runner: fake.runner, env });
    assert.deepEqual([epic.action, epic.reason], ['stop', 'worker-tab']);
    assert.deepEqual(fake.orca(), []);
    assert.deepEqual(fake.conductor(), []);
  } finally {
    removeFixture(root);
    removeFixture(epicRoot);
  }
});

test('no tab: next stops not-orca-tab with no Orca call', { skip: NO_GIT }, () => {
  const root = makeProject();
  try {
    const env = testEnv({ ORCA_AGENT_SESSION_ID: undefined });
    delete env.ORCA_AGENT_SESSION_ID;
    const fake = fakeRunner({});
    const json = orcaStep(root, ['next', '--feature', 'demo', '--fresh'], { runner: fake.runner, env });
    assert.deepEqual([json.action, json.reason], ['stop', 'not-orca-tab']);
    assert.deepEqual(fake.orca(), []);
    assert.deepEqual(fake.conductor(), []);
  } finally {
    removeFixture(root);
  }
});

test('chat coordinator: a fresh epic call titles [PRT] orca epic <epic> with chat rename', { skip: NO_GIT }, () => {
  const root = makeEpicProject();
  try {
    const fake = fakeRunner({ status: RUNNING });
    const json = orcaStep(root, ['next', '--epic', 'editor', '--fresh'], { runner: fake.runner });
    assert.equal(json.action, 'branch');
    assert.equal(json.conductorTabTitled, true);
    assert.deepEqual(fake.conductor(), [['chat', 'rename', '--name', '[PRT] orca epic editor', '--json']]);
    assert.deepEqual(fake.orca(), [['status', '--json']]);
  } finally {
    removeFixture(root);
  }
});

test('C1: resolveOrcaExecutable takes ORCA_CLI_COMMAND in a chat env', () => {
  assert.equal(resolveOrcaExecutable({ ORCA_AGENT_SESSION_ID: 'sess-chat-1', ORCA_CLI_COMMAND: FAKE_ORCA }, 'linux'), FAKE_ORCA);
  assert.equal(resolveOrcaExecutable({ ORCA_AGENT_SESSION_ID: 'sess-chat-1', ORCA_CLI_COMMAND: '  orca-custom  ' }, 'linux'), 'orca-custom');
});

test('exec: chatRename builds one state-change call, the title one argument, and no --session', () => {
  const call = orcaCalls.chatRename({ title: '[PRT] orca feature demo' });
  assert.deepEqual(call.args, ['chat', 'rename', '--name', '[PRT] orca feature demo', '--json']);
  assert.equal(call.args.includes('--session'), false);
  assert.equal(call.change, true, 'a state change never retries by itself');
});

// ---------------------------------------------------------------------------
// The static pins
// ---------------------------------------------------------------------------

/**
 * @returns {{ name: string, text: string }[]} Every file under installer/lib/orca/.
 */
function orcaSources() {
  return fs
    .readdirSync(LIB_ORCA, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.js'))
    .map((name) => ({ name, text: fs.readFileSync(path.join(LIB_ORCA, name), 'utf8') }));
}

test("pin: 'chat', 'rename' appears only in the chatRename builder, and only titleConductor calls it", () => {
  const sources = orcaSources();
  const holders = sources.filter(({ text }) => text.includes("'chat', 'rename'"));
  assert.deepEqual(
    holders.map(({ name }) => name),
    ['exec.js']
  );
  assert.equal(holders[0].text.split("'chat', 'rename'").length - 1, 1);
  const builder = holders[0].text.split('\n').find((line) => line.includes("'chat', 'rename'")) ?? '';
  assert.match(builder, /^\s*chatRename:/);

  const callers = sources.filter(({ text }) => /orcaCalls\.chatRename\(/.test(text));
  assert.deepEqual(
    callers.map(({ name }) => name),
    ['steps.js']
  );
  const text = callers[0].text;
  assert.equal(text.split('orcaCalls.chatRename(').length - 1, 1);
  const start = text.indexOf('function titleConductor(');
  const end = text.indexOf('\n}\n', start);
  assert.ok(start >= 0 && end > start);
  const at = text.indexOf('orcaCalls.chatRename(');
  assert.ok(at > start && at < end, 'the one call sits inside titleConductor');
});

test("pin: no file under installer/lib/orca/ holds '--from' (A2)", () => {
  for (const { name, text } of orcaSources()) assert.equal(text.includes("'--from'"), false, name);
});

// ===========================================================================
// Phase 2: chat workers on the agent path
// ===========================================================================

const CHAT_HANDLE = 'structworker_abc';
const MINUTE = 60 * 1000;
const PHASE_1_START = ['start', '--feature', 'demo', '--stage', 'phase', '--phase', '1'];
const CLAUDE_CONFIG = { version: 1, orchestration: { stages: { implement: 'claude', review: false } } };
const DSH_WRAPPER_CONFIG = { ...CONFIG, agents: { dsh: { command: 'dsh-personal' } } };
const EMPTY_INBOX = envelope({ messages: [] });
const SHOW_1 = ['orchestration', 'worker-show', '--dispatch', 'disp-1', '--json'];
const RELEASE_1 = ['orchestration', 'worker-release', '--dispatch', 'disp-1', '--json'];
const RUN_MAIL_1 = ['orchestration', 'inbox', '--run', 'run-1', '--limit', '50', '--full', '--json'];
const BACKGROUND = 'waiting on its background task `subagent`, since 2026-12-03T07:55:00.000Z';

/**
 * @param {number} ms
 * @returns {Date} The time `ms` before NOW, the clock of every step.
 */
function ago(ms) {
  return new Date(NOW.getTime() - ms);
}

/**
 * A worker-start receipt of the agent path that names a chat worker (CT5).
 *
 * @param {Record<string, unknown>} [extra] A key set to undefined drops out of the receipt.
 * @returns {import('../lib/orca/steps.js').RunResult}
 */
function chatReceipt(extra = {}) {
  return envelope({ runId: 'run-1', taskId: 'task-1', dispatchId: 'disp-1', state: 'ready', terminal: CHAT_HANDLE, ...extra });
}

/**
 * The field view of `worker-show` for a chat worker (CT6): a live, idle chat with no person in it.
 *
 * @param {Record<string, unknown>} [extra]
 * @returns {Record<string, unknown>}
 */
function chatView(extra = {}) {
  return { dispatchId: 'disp-1', state: 'ready', stage: 'turn', liveness: 'live', activity: 'idle', terminal: CHAT_HANDLE, waitingOnHuman: 'unknown', ...extra };
}

/**
 * The run record of demo with an active Phase 1 tab in a chat worker of claude on the agent path.
 *
 * @param {Record<string, any>} [active]
 * @returns {Record<string, any>}
 */
function chatRecord(active = {}) {
  return {
    ...newRecord('demo'),
    active: {
      stage: 'phase',
      phase: 1,
      step: null,
      round: 0,
      agent: 'claude',
      harness: 'claude',
      surface: 'chat',
      placement: 'current',
      dispatchId: 'disp-1',
      taskId: 'task-1',
      runId: 'run-1',
      startedAt: ago(20 * MINUTE).toISOString(),
      sendBacks: 0,
      escalations: 0,
      ...active,
    },
  };
}

/**
 * Run the Phase 1 start of demo, and list the Orca calls after its worker-start.
 *
 * @param {string} root
 * @param {ReturnType<typeof fakeRunner>} fake
 * @returns {{ json: Record<string, any>, after: string[][] }}
 */
function startPhase1(root, fake) {
  const json = orcaStep(root, PHASE_1_START, { runner: fake.runner });
  const calls = fake.orca();
  const at = calls.findIndex((args) => args[1] === 'worker-start');
  return { json, after: at === -1 ? [] : calls.slice(at + 1) };
}

/**
 * Make one dsh session folder of a workspace: a `session.lock` with the open time, and a log with the time of
 * its last write (the shape that dsh.js reads).
 *
 * @param {string} dshHome
 * @param {string} workspace
 * @param {string} id
 * @param {{ opened: Date, wrote: Date }} times
 */
function dshSession(dshHome, workspace, id, { opened, wrote }) {
  const dir = path.join(dshHome, 'sessions', /** @type {string} */ (dshProjectKey(workspace)), id);
  fs.mkdirSync(dir, { recursive: true });
  const lock = path.join(dir, 'session.lock');
  const log = path.join(dir, 'session.v4.jsonl.zstd');
  fs.writeFileSync(lock, '');
  fs.writeFileSync(log, 'not zstd\n');
  fs.utimesSync(lock, opened, opened);
  fs.utimesSync(log, wrote, wrote);
}

/**
 * A temporary home with a bin folder that holds the live wrapper shape `dsh-personal`.
 *
 * @returns {{ base: string, home: string, bin: string, chatHome: string, wrapperHome: string }}
 */
function dshSetup() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-orca-chat-dsh-'));
  const home = path.join(base, 'home');
  const bin = path.join(base, 'bin');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'dsh-personal'), '#!/bin/sh\nexport DSH_HOME="$HOME/.dsh-personal"\nexec dsh-tui "$@"\n', { mode: 0o755 });
  return { base, home, bin, chatHome: path.join(home, '.dsh'), wrapperHome: path.join(home, '.dsh-personal') };
}

// ---------------------------------------------------------------------------
// The surface of a worker
// ---------------------------------------------------------------------------

test('surface: surfaceOf names a chat worker and a chat session chat, any other handle terminal, and no handle null', () => {
  assert.deepEqual(WORKER_SURFACES, ['chat', 'terminal']);
  assert.equal(surfaceOf(CHAT_HANDLE), 'chat');
  assert.equal(surfaceOf('orca_session_id:sess-1'), 'chat');
  assert.equal(surfaceOf('term-7'), 'terminal');
  for (const value of [null, undefined, '', 7]) assert.equal(surfaceOf(value), null, String(value));
});

test('surface: the record key is additive under schema 1, and readActive normalizes it to chat, terminal, or null', () => {
  const body = (/** @type {unknown} */ surface) =>
    JSON.stringify({ ...newRecord('demo'), active: { stage: 'phase', dispatchId: 'disp-1', ...(surface === undefined ? {} : { surface }) } });
  const parsed = parseRecord(body('chat'), 'demo');
  assert.deepEqual([parsed?.schema, parsed?.active.surface], [1, 'chat']);
  assert.equal(parseRecord(body('terminal'), 'demo')?.active.surface, 'terminal');
  for (const value of [undefined, null, 'tui', 7]) assert.equal(parseRecord(body(value), 'demo')?.active.surface, null, String(value));
});

test('worker-show of a chat worker (CT6): working and the background sentence are busy, idle is idle, succeeded is done, and unverifiable is unknown', () => {
  const ok = (/** @type {Record<string, unknown>} */ result) => /** @type {import('../lib/orca/exec.js').OrcaAnswer} */ ({ kind: 'ok', result, detail: [] });
  const state = (/** @type {Record<string, unknown>} */ extra) => normalizeWorker(ok(chatView(extra))).state;
  assert.equal(state({ activity: 'working' }), 'busy');
  assert.equal(state({ activity: 'idle' }), 'idle');
  assert.equal(state({ activity: BACKGROUND }), 'busy', 'Q4, R9: the chat waits on its own background task');
  assert.equal(state({ state: 'succeeded', stage: 'settled', activity: 'idle' }), 'done');
  assert.equal(state({ liveness: 'unverifiable' }), 'unknown');
  assert.equal(state({ liveness: 'exited' }), 'gone');
  const idle = normalizeWorker(ok(chatView()));
  assert.equal(idle.terminal, CHAT_HANDLE);
  assert.ok(!idle.detail.some((line) => line.includes('waits on a person')), 'waitingOnHuman "unknown" is no person');
});

test('surface: a command-path start records terminal, an agent-path receipt names its surface, and a bare receipt records null', { skip: NO_GIT }, () => {
  let root = makeProject({ config: { ...CLAUDE_CONFIG, agents: { claude: { command: 'claude-work' } } } });
  try {
    const tab = envelope({ terminal: { handle: 'term-7', title: null }, wait: { satisfied: true } });
    const fake = fakeRunner({ terminal: tab, 'worker-start': envelope({ runId: 'run-7', taskId: 'task-7', dispatchId: 'disp-7', state: 'ready' }) });
    const { json } = startPhase1(root, fake);
    assert.deepEqual(fake.orca().map((args) => args.slice(0, 2)), [['terminal', 'create'], ['terminal', 'wait'], ['orchestration', 'worker-start'], ['terminal', 'rename']]);
    assert.deepEqual([json.ok, json.path, json.surface, json.tabTitled, 'submit' in json], [true, 'command', 'terminal', true, false]);
    assert.equal(readRecord(root, 'demo').record?.active.surface, 'terminal');
  } finally {
    removeFixture(root);
  }
  for (const [terminal, surface] of [['term-1', 'terminal'], [undefined, null]]) {
    root = makeProject({ config: CLAUDE_CONFIG });
    try {
      const fake = fakeRunner({ 'worker-start': chatReceipt({ terminal }), terminal: envelope({ renamed: true }) });
      const { json } = startPhase1(root, fake);
      assert.deepEqual([json.ok, json.path, json.surface, 'submit' in json], [true, 'agent', surface, false], String(terminal));
      assert.equal(readRecord(root, 'demo').record?.active.surface, surface, String(terminal));
    } finally {
      removeFixture(root);
    }
  }
});

// ---------------------------------------------------------------------------
// The start of a chat worker
// ---------------------------------------------------------------------------

test('chat worker start: a claude and a dsh agent-path start with a structworker_ receipt run no Enter and no rename, name submit from the state, and record surface chat', { skip: NO_GIT }, () => {
  for (const config of [CLAUDE_CONFIG, CONFIG]) {
    const harness = config.orchestration.stages.implement;
    for (const [state, submit] of [['ready', 'confirmed'], ['start_unknown', 'unconfirmed']]) {
      const root = makeProject({ config });
      const label = `${harness} ${state}`;
      try {
        // No answer for worker-show or a terminal verb: a call to either fails the test.
        const fake = fakeRunner({ 'worker-start': chatReceipt({ state }) });
        const { json, after } = startPhase1(root, fake);
        assert.deepEqual(after, [], `${label}: no read, no Enter, and no rename after the start`);
        assert.deepEqual([json.ok, json.harness, json.path, json.surface, json.submit, json.enters], [true, harness, 'agent', 'chat', submit, 0], label);
        assert.equal('tabTitled' in json, false, `${label}: the Task title names the chat (Q7)`);
        assert.equal(readRecord(root, 'demo').record?.active.surface, 'chat', label);
        assert.doesNotMatch(json.say, /press enter/i, label);
        assert.ok(!json.say.includes(SUBMIT_UNCONFIRMED_SAY), label);
        if (submit === 'confirmed') {
          assert.ok(!json.say.includes(CHAT_UNCONFIRMED_SAY), label);
          assert.equal(json.detail, undefined, label);
        } else {
          assert.ok(json.say.endsWith(` ${CHAT_UNCONFIRMED_SAY}`), json.say);
          assert.deepEqual(json.detail, [`The worker-start receipt names the state start_unknown, not ready, for the chat ${CHAT_HANDLE}.`], label);
        }
      } finally {
        removeFixture(root);
      }
    }
  }
  assert.doesNotMatch(CHAT_UNCONFIRMED_SAY, /enter/i);
});

test('chat worker start: a dsh receipt with no terminal ends its loop at the first worker-show that names structworker_, and the record learns surface chat', { skip: NO_GIT }, () => {
  for (const [state, submit] of [['ready', 'confirmed'], ['starting', 'unconfirmed']]) {
    const root = makeProject();
    try {
      const fake = fakeRunner({ 'worker-start': chatReceipt({ state, terminal: undefined }), 'worker-show': envelope(chatView({ stage: 'input_accepted' })) });
      const { json, after } = startPhase1(root, fake);
      assert.deepEqual(after, [SHOW_1], `${state}: one read, then no Enter and no rename`);
      assert.deepEqual([json.ok, json.surface, json.submit, json.enters, 'tabTitled' in json], [true, 'chat', submit, 0, false], state);
      assert.equal(readRecord(root, 'demo').record?.active.surface, 'chat', `${state}: the learned surface reaches the record`);
      if (submit === 'unconfirmed') {
        assert.ok(json.say.endsWith(` ${CHAT_UNCONFIRMED_SAY}`), json.say);
        assert.equal(json.detail[0], `The worker-start receipt names the state starting, not ready, for the chat ${CHAT_HANDLE}.`);
      }
    } finally {
      removeFixture(root);
    }
  }
});

test('orcaCall refusal: a terminal verb on a chat address answers failed chat-address with one detail line, and no other call is refused', () => {
  assert.equal(CHAT_ADDRESS_CODE, 'chat-address');
  const refused = chatAddressRefusal(['terminal', 'send', '--terminal', CHAT_HANDLE, '--enter', '--json']);
  assert.deepEqual([refused?.kind, refused?.code, refused?.detail.length], ['failed', 'chat-address', 1]);
  assert.match(refused?.detail[0] ?? '', /structworker_abc is the address of an Orca chat/);
  for (const verb of ['send', 'rename', 'wait', 'close']) {
    assert.equal(chatAddressRefusal(['terminal', verb, '--terminal', 'orca_session_id:sess-1', '--json'])?.code, 'chat-address', verb);
  }
  for (const args of [
    ['terminal', 'send', '--terminal', 'term-1', '--enter', '--json'],
    ['terminal', 'create', '--worktree', 'current', '--command', 'dsh-personal', '--json'],
    ['orchestration', 'inbox', '--terminal', 'dispatch:disp-1', '--limit', '50', '--full', '--json'],
    ['orchestration', 'worker-start', '--spec-file', 's.md', '--terminal', 'orca_session_id:sess-1', '--worktree', 'current', '--json'],
    ['orchestration', 'worker-show', '--dispatch', CHAT_HANDLE, '--json'],
  ]) {
    assert.equal(chatAddressRefusal(args), null, args.join(' '));
  }
});

test('orcaCall refusal: a step that reaches a terminal verb on a chat address spawns nothing', { skip: NO_GIT }, () => {
  // A conductor handle that names a chat session: titleConductor reaches terminal rename, and orcaCall refuses it.
  let root = makeProject();
  try {
    const fake = fakeRunner({ status: RUNNING });
    const env = testEnv({ ORCA_TERMINAL_HANDLE: 'orca_session_id:sess-9' });
    const json = orcaStep(root, ['next', '--feature', 'demo', '--fresh'], { runner: fake.runner, env });
    assert.deepEqual([json.action, json.conductorTabTitled], ['start', false]);
    assert.deepEqual(fake.conductor(), [], 'no rename reached the runner');
    assert.deepEqual(fake.orca(), [['status', '--json']]);
  } finally {
    removeFixture(root);
  }
  // A hand-edited record that names a chat as its own terminal: the close releases the worker, and the close of
  // the terminal never spawns.
  root = makeProject();
  try {
    writeRecord(root, 'demo', chatRecord({ path: 'command', command: 'claude-work', terminal: CHAT_HANDLE, ownTerminal: true }));
    const fake = fakeRunner({ 'worker-release': envelope({ state: 'retained' }) });
    const json = orcaStep(root, ['close', '--feature', 'demo'], { runner: fake.runner });
    assert.deepEqual(fake.orca(), [RELEASE_1]);
    assert.deepEqual([json.ok, json.terminalClosed], [true, false]);
  } finally {
    removeFixture(root);
  }
});

// ---------------------------------------------------------------------------
// The wake sender
// ---------------------------------------------------------------------------

test('wake sender: senderOf strips dispatch:, and senderMatches takes the dispatch id, the record terminal, or the shown terminal', () => {
  assert.equal(senderOf('dispatch:disp-1'), 'disp-1');
  assert.equal(senderOf('disp-1'), 'disp-1');
  assert.equal(senderOf(CHAT_HANDLE), CHAT_HANDLE);
  assert.equal(senderOf('dispatch:'), 'dispatch:', 'a bare prefix names no tab');
  for (const value of [null, undefined, '', 7]) assert.equal(senderOf(value), null, String(value));

  const own = { dispatchId: 'disp-1', terminal: 'term-7' };
  assert.equal(senderMatches('disp-1', own, null), true);
  assert.equal(senderMatches('dispatch:disp-1', own, null), true);
  assert.equal(senderMatches('term-7', own, null), true, 'the record terminal of a command-path tab');
  assert.equal(senderMatches(CHAT_HANDLE, { dispatchId: 'disp-1' }, CHAT_HANDLE), true, 'the shown terminal of a chat worker');
  assert.equal(senderMatches('structworker_other', { dispatchId: 'disp-1' }, CHAT_HANDLE), false);
  assert.equal(senderMatches(null, own, CHAT_HANDLE), false, 'no value names no tab');
  assert.equal(senderMatches('disp-1', null, null), false);
});

test('decide: the where text of a busy chat worker names chat <handle>, and a terminal tab keeps terminal <handle>', () => {
  const record = { record: chatRecord(), note: null };
  const fresh = { fresh: true, wake: null, dispatch: null, stop: false, acceptDirty: false };
  const busy = (/** @type {string} */ terminal) =>
    decideFeature(facts({ flags: fresh, orcaStatus: { running: true, detail: [] }, record, worker: { state: 'busy', detail: [], terminal } }));
  const chat = busy(CHAT_HANDLE);
  assert.deepEqual([chat.action, chat.reason], ['stop', 'tab-still-runs']);
  assert.match(chat.say, /\(dispatch disp-1, chat structworker_abc\)\.$/);
  assert.match(busy('term-7').say, /\(dispatch disp-1, terminal term-7\)\.$/);
});

test('wake: --dispatch structworker_ judges the matched chat tab, dispatch:<id> acts as <id>, and an unknown handle waits', { skip: NO_GIT }, () => {
  const root = makeProject({ config: CLAUDE_CONFIG });
  try {
    writeRecord(root, 'demo', chatRecord());
    const fake = fakeRunner({ 'worker-show': envelope(chatView()), inbox: EMPTY_INBOX });
    const next = (/** @type {string} */ dispatch) =>
      orcaStep(root, ['next', '--feature', 'demo', '--wake', 'escalation', '--dispatch', dispatch], { runner: fake.runner });
    for (const dispatch of [CHAT_HANDLE, 'disp-1', 'dispatch:disp-1']) {
      const json = next(dispatch);
      assert.deepEqual([json.action, json.reason, json.dispatchId], ['send', 'escalation', 'disp-1'], dispatch);
      assert.match(json.say, /escalated, and it is idle/, dispatch);
    }
    // An unknown handle names no tab: the run waits, and the timer judges the tab later.
    assert.equal(next('structworker_other').action, 'wait');
    // Each call read the tab, then its run mail, in the same order, and none sent anything.
    assert.deepEqual(fake.orca(), Array.from({ length: 4 }, () => [SHOW_1, RUN_MAIL_1]).flat());
  } finally {
    removeFixture(root);
  }
});

test('wake: a chat worker that Orca shows waiting on its background task gets wait and no send after an escalation (R9)', { skip: NO_GIT }, () => {
  for (const [config, harness] of /** @type {const} */ ([[CLAUDE_CONFIG, 'claude'], [CONFIG, 'dsh']])) {
    const root = makeProject({ config });
    try {
      writeRecord(root, 'demo', chatRecord({ agent: harness, harness }));
      // A quiet background wait is no stale turn either: fix 8 reads a working turn only.
      const fake = fakeRunner({ 'worker-show': envelope(chatView({ activity: BACKGROUND, lastActivity: '20m ago' })), inbox: EMPTY_INBOX });
      const json = orcaStep(root, ['next', '--feature', 'demo', '--wake', 'escalation', '--dispatch', CHAT_HANDLE], { runner: fake.runner });
      assert.equal(json.action, 'wait', harness);
      assert.equal(fake.orca().some((args) => args[1] === 'send'), false, harness);
    } finally {
      removeFixture(root);
    }
  }
});

// ---------------------------------------------------------------------------
// The dsh chat wait
// ---------------------------------------------------------------------------

test('dsh chat homes: the DSH_HOME of the environment, then ~/.dsh of its HOME, unique and absolute, with no fallback to the home of the system and no wrapper home', () => {
  const setup = dshSetup();
  try {
    const { home, base, bin } = setup;
    const dsh = path.join(home, '.dsh');
    assert.deepEqual(chatDshHomes({ env: { HOME: home } }), [{ home: dsh, source: 'default' }]);
    assert.deepEqual(chatDshHomes({ env: { HOME: home, DSH_HOME: '~/.dsh-acp' } }), [
      { home: path.join(home, '.dsh-acp'), source: 'environment' },
      { home: dsh, source: 'default' },
    ]);
    assert.deepEqual(chatDshHomes({ env: { HOME: home, DSH_HOME: `${dsh}/` } }), [{ home: dsh, source: 'environment' }], 'one folder counts once');
    fs.mkdirSync(dsh);
    fs.symlinkSync(dsh, path.join(base, 'dsh-link'));
    assert.deepEqual(
      chatDshHomes({ env: { HOME: home, DSH_HOME: path.join(base, 'dsh-link') } }),
      [{ home: path.join(base, 'dsh-link'), source: 'environment' }],
      'a link to ~/.dsh names the same folder'
    );
    // No HOME: no ~/.dsh, and no fallback to the home folder of the system. A relative home is no home.
    for (const env of [{}, { HOME: '  ' }, { DSH_HOME: 'rel/dsh' }, { DSH_HOME: '~/.dsh-x' }, { DSH_HOME: '   ' }]) {
      assert.deepEqual(chatDshHomes({ env }), [], JSON.stringify(env));
    }
    assert.deepEqual(chatDshHomes({ env: { DSH_HOME: '/abs/dsh/' } }), [{ home: '/abs/dsh', source: 'environment' }]);
    // The wrapper of agents.dsh.command sets DSH_HOME="$HOME/.dsh-personal", and it never counts for a chat.
    const config = parseOrcaConfig(JSON.stringify(DSH_WRAPPER_CONFIG));
    assert.deepEqual(chatDshHomes({ env: { HOME: home, PATH: bin }, config, platform: 'linux', cwd: base }), [{ home: dsh, source: 'default' }]);
  } finally {
    fs.rmSync(setup.base, { recursive: true, force: true });
  }
});

test('dsh chat wait: an idle dsh chat worker waits on a subagent session in ~/.dsh of the temporary home, a wrapper home never counts for it, and a dsh terminal tab still reads its wrapper home', { skip: NO_GIT }, () => {
  const setup = dshSetup();
  const root = makeProject({ config: DSH_WRAPPER_CONFIG });
  try {
    writeRecord(root, 'demo', chatRecord({ agent: 'dsh', harness: 'dsh' }));
    const env = testEnv({ HOME: setup.home, PATH: `${setup.bin}${path.delimiter}${process.env.PATH ?? ''}` });
    const next = (/** @type {string} */ terminal) =>
      orcaStep(root, ['next', '--feature', 'demo', '--wake', 'escalation', '--dispatch', terminal], {
        runner: fakeRunner({ 'worker-show': envelope(chatView({ terminal, workspace: `repo-1::${root}` })), inbox: EMPTY_INBOX }).runner,
        env,
      });
    const subagent = (/** @type {string} */ home) => {
      dshSession(home, root, 'lead', { opened: ago(19 * MINUTE), wrote: ago(2000) });
      dshSession(home, root, 'child', { opened: ago(18 * MINUTE), wrote: ago(30 * 1000) });
    };

    // 1. The tab and its subagent in ~/.dsh: the chat waits on the subagent.
    subagent(setup.chatHome);
    let json = next(CHAT_HANDLE);
    assert.deepEqual([json.action, json.say], ['wait', DSH_WAIT_SAY]);
    assert.equal(json.detail[0], 'dsh: 1 subagent session of the tab wrote in the last 10 minutes, the newest 30 s ago.');
    assert.equal(json.detail.at(-1), `dsh chat homes: ${setup.chatHome} (default).`);

    // 2. The same sessions in the wrapper home only: they never count for the chat, so it gets the resume send.
    fs.rmSync(path.join(setup.chatHome, 'sessions'), { recursive: true, force: true });
    subagent(setup.wrapperHome);
    json = next(CHAT_HANDLE);
    assert.deepEqual([json.action, json.reason], ['send', 'escalation']);

    // 3. A dsh terminal tab of the same settings still reads its wrapper home.
    writeRecord(root, 'demo', chatRecord({ agent: 'dsh', harness: 'dsh', surface: 'terminal' }));
    json = next('term-7');
    assert.deepEqual([json.action, json.say], ['wait', DSH_WAIT_SAY]);
    assert.equal(json.detail.at(-1), `dsh home: ${setup.wrapperHome} (wrapper).`);
  } finally {
    removeFixture(root);
    fs.rmSync(setup.base, { recursive: true, force: true });
  }
});

test('dsh chat wait: the DSH_HOME of the environment and ~/.dsh read as one set, so the session of the tab stays the first one after its start', { skip: NO_GIT }, () => {
  const setup = dshSetup();
  const root = makeProject({ config: DSH_WRAPPER_CONFIG });
  try {
    writeRecord(root, 'demo', chatRecord({ agent: 'dsh', harness: 'dsh' }));
    const envHome = path.join(setup.base, 'dsh-env');
    // The tab opened its session in ~/.dsh, and its subagent writes in the home of the environment.
    dshSession(setup.chatHome, root, 'lead', { opened: ago(19 * MINUTE), wrote: ago(2000) });
    dshSession(envHome, root, 'child', { opened: ago(18 * MINUTE), wrote: ago(30 * 1000) });
    const env = testEnv({ HOME: setup.home, DSH_HOME: envHome });
    const fake = fakeRunner({ 'worker-show': envelope(chatView({ workspace: `repo-1::${root}` })), inbox: EMPTY_INBOX });
    const json = orcaStep(root, ['next', '--feature', 'demo', '--wake', 'escalation', '--dispatch', CHAT_HANDLE], { runner: fake.runner, env });
    assert.deepEqual([json.action, json.say], ['wait', DSH_WAIT_SAY]);
    assert.equal(json.detail.at(-1), `dsh chat homes: ${envHome} (environment), ${setup.chatHome} (default).`);

    // Read alone, the home of the environment holds one session, and it reads as the session of the tab.
    const startedAt = ago(20 * MINUTE).toISOString();
    assert.equal(readDshChild({ home: envHome, workspaces: [root], startedAt, now: NOW }).active, false);
    const both = readDshChild({ homes: [envHome, setup.chatHome], workspaces: [root], startedAt, now: NOW });
    assert.deepEqual([both.active, both.children, both.home, both.homes], [true, 1, envHome, [envHome, setup.chatHome]]);
  } finally {
    removeFixture(root);
    fs.rmSync(setup.base, { recursive: true, force: true });
  }
});

test('dsh chat wait: an idle dsh chat worker waits on a subagent session in the home that agentDefaultEnv.dsh.DSH_HOME names (P3)', { skip: NO_GIT }, () => {
  const setup = dshSetup();
  const root = makeProject({ config: DSH_WRAPPER_CONFIG });
  try {
    writeRecord(root, 'demo', chatRecord({ agent: 'dsh', harness: 'dsh' }));
    // The Orca settings of a temporary user data folder: an orca-data.json profile, so no node:sqlite is needed.
    const userData = path.join(setup.base, 'orca-user-data');
    const settingsHome = path.join(setup.base, 'orca-dsh-home');
    fs.mkdirSync(path.join(userData, 'profiles', 'p1'), { recursive: true });
    fs.writeFileSync(path.join(userData, 'orca-profile-index.json'), JSON.stringify({ activeProfileId: 'p1', profiles: [{ id: 'p1' }] }));
    fs.writeFileSync(
      path.join(userData, 'profiles', 'p1', 'orca-data.json'),
      JSON.stringify({ settings: { nativeChatProviders: { dsh: true }, agentDefaultEnv: { dsh: { DSH_HOME: settingsHome } } } })
    );
    const next = (/** @type {Record<string, string>} */ extra) =>
      orcaStep(root, ['next', '--feature', 'demo', '--wake', 'escalation', '--dispatch', CHAT_HANDLE], {
        runner: fakeRunner({ 'worker-show': envelope(chatView({ workspace: `repo-1::${root}` })), inbox: EMPTY_INBOX }).runner,
        env: testEnv({ HOME: setup.home, ...extra }),
      });
    dshSession(settingsHome, root, 'lead', { opened: ago(19 * MINUTE), wrote: ago(2000) });
    dshSession(settingsHome, root, 'child', { opened: ago(18 * MINUTE), wrote: ago(30 * 1000) });

    // 1. The Orca settings name the home of the subagent session: the chat waits, and the detail names the home first.
    let json = next({ ORCA_USER_DATA_PATH: userData });
    assert.deepEqual([json.action, json.say], ['wait', DSH_WAIT_SAY]);
    assert.equal(json.detail[0], 'dsh: 1 subagent session of the tab wrote in the last 10 minutes, the newest 30 s ago.');
    assert.equal(json.detail.at(-1), `dsh chat homes: ${settingsHome} (orca-settings), ${setup.chatHome} (default).`);

    // 2. With no Orca settings, the same sessions are in no chat home, so the chat gets the resume send.
    json = next({});
    assert.deepEqual([json.action, json.reason], ['send', 'escalation']);
  } finally {
    removeFixture(root);
    fs.rmSync(setup.base, { recursive: true, force: true });
  }
});

test('chatDshHomes: the home of the Orca settings comes first, an explicit settings read wins over a read of its own, and a null read adds none', () => {
  const setup = dshSetup();
  try {
    const { home } = setup;
    const settingsHome = path.join(setup.base, 'orca-dsh-home');
    const read = { state: /** @type {const} */ ('read'), file: null, defaultSurface: null, chatProviders: {}, dshHome: settingsHome, detail: [] };
    assert.deepEqual(chatDshHomes({ env: { HOME: home }, settings: read }), [
      { home: settingsHome, source: 'orca-settings' },
      { home: setup.chatHome, source: 'default' },
    ]);
    // A settings home that equals the DSH_HOME of the environment counts once, as the first source.
    assert.deepEqual(chatDshHomes({ env: { HOME: home, DSH_HOME: settingsHome }, settings: read }), [
      { home: settingsHome, source: 'orca-settings' },
      { home: setup.chatHome, source: 'default' },
    ]);
    assert.deepEqual(chatDshHomes({ env: { HOME: home }, settings: null }), [{ home: setup.chatHome, source: 'default' }]);
    assert.deepEqual(chatDshHomes({ env: { HOME: home }, settings: { ...read, dshHome: null } }), [{ home: setup.chatHome, source: 'default' }]);
    // With no settings argument the function reads them itself: a bare HOME holds none.
    assert.deepEqual(chatDshHomes({ env: { HOME: home }, platform: 'linux' }), [{ home: setup.chatHome, source: 'default' }]);
  } finally {
    fs.rmSync(setup.base, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Chat workers in an epic
// ---------------------------------------------------------------------------

test('chat worker in an epic: the lane start records surface chat, and a wake that names its handle judges the lane tab', { skip: NO_GIT }, () => {
  const root = makeEpicProject({ config: CLAUDE_CONFIG });
  try {
    const fake = fakeRunner({ status: RUNNING, 'worker-start': chatReceipt(), 'worker-show': envelope(chatView()), inbox: EMPTY_INBOX });
    const step = (/** @type {string[]} */ args) => orcaStep(root, args, { runner: fake.runner });
    assert.equal(step(['next', '--epic', 'editor', '--fresh']).action, 'branch');
    assert.equal(step(['branch', '--epic', 'editor']).ok, true);
    assert.equal(step(['next', '--epic', 'editor']).action, 'branch');
    assert.equal(step(['branch', '--epic', 'editor', '--feature', 'editor/base']).ok, true);
    const started = step(['start', '--feature', 'editor/base', '--epic', 'editor', '--stage', 'phase', '--phase', '1']);
    assert.deepEqual([started.ok, started.surface, started.submit, started.enters, 'tabTitled' in started], [true, 'chat', 'confirmed', 0, false]);
    assert.equal(readRecord(root, 'editor/base').record?.active.surface, 'chat');
    const json = step(['next', '--epic', 'editor', '--wake', 'escalation', '--dispatch', CHAT_HANDLE]);
    assert.deepEqual([json.action, json.reason, json.feature, json.dispatchId], ['send', 'escalation', 'editor/base', 'disp-1']);
    assert.equal(step(['next', '--epic', 'editor', '--wake', 'escalation', '--dispatch', 'structworker_other']).action, 'wait');
    assert.equal(fake.orca().some((args) => args[0] === 'terminal'), false, 'no terminal verb in the whole run');
  } finally {
    removeFixture(root);
  }
});

test('chat worker in an epic: a dsh epic docs start with no receipt terminal learns surface chat from worker-show, into the epic record', { skip: NO_GIT }, () => {
  const root = makeEpicProject({ config: { version: 1, orchestration: { stages: { implement: 'dsh', docs: 'dsh', review: false } } } });
  try {
    const fake = fakeRunner({ status: RUNNING, 'worker-start': chatReceipt({ terminal: undefined }), 'worker-show': envelope(chatView({ stage: 'input_accepted' })) });
    const step = (/** @type {string[]} */ args) => orcaStep(root, args, { runner: fake.runner });
    assert.equal(step(['next', '--epic', 'editor', '--fresh']).action, 'branch');
    assert.equal(step(['branch', '--epic', 'editor']).ok, true);
    const started = step(['start', '--epic', 'editor', '--stage', 'epic-docs']);
    assert.deepEqual([started.ok, started.harness, started.surface, started.submit, started.enters, 'tabTitled' in started], [true, 'dsh', 'chat', 'confirmed', 0, false]);
    assert.equal(readEpicRecord(root, 'editor').record?.active.surface, 'chat');
    assert.deepEqual(fake.orca().slice(-2).map((args) => args[1]), ['worker-start', 'worker-show']);
  } finally {
    removeFixture(root);
  }
});

/**
 * A fake Orca for two side-by-side lanes of chat workers, with real git. `worker-start --worktree new-child`
 * makes the worktree `<root>-wt/<name>` on the branch `orca/<name>` from the base branch, as Orca does. Its
 * receipt names that worktree and the chat worker `structworker_<n>`. `worker-show` answers by `shows`: a chat
 * works until the test sets it idle. A terminal verb fails the test.
 *
 * @param {string} root
 */
function chatLaneOrca(root) {
  const wtRoot = `${root}-wt`;
  /** @type {Record<string, string>} */
  const shows = {};
  /** @type {string[][]} */
  const calls = [];
  let count = 0;
  /** @type {import('../lib/orca/steps.js').Runner} */
  const runner = (command, args, options) => {
    if (command === 'git') return defaultRunner(command, args, options);
    assert.equal(command, FAKE_ORCA, `the runner got the unexpected command ${command}`);
    if (isConductorRename(args)) return envelope({ renamed: true });
    assert.notEqual(args[0], 'terminal', `a terminal verb reached a chat lane: ${args.join(' ')}`);
    calls.push([...args]);
    if (args[0] === 'status') return RUNNING;
    if (args[1] === 'worker-start') {
      count += 1;
      const name = args[args.indexOf('--name') + 1];
      const tree = path.join(wtRoot, name);
      gitIn(root, ['worktree', 'add', '-q', '-b', `orca/${name}`, tree, args[args.indexOf('--base-branch') + 1]]);
      shows[`disp-${count}`] = 'working';
      return envelope({ runId: 'run-1', taskId: `task-${count}`, dispatchId: `disp-${count}`, state: 'ready', terminal: `structworker_${count}`, workspace: `repo-1::${tree}` });
    }
    if (args[1] === 'worker-show') {
      const id = args[args.indexOf('--dispatch') + 1];
      return envelope(chatView({ dispatchId: id, terminal: `structworker_${id.slice('disp-'.length)}`, activity: shows[id] ?? 'idle' }));
    }
    if (args[1] === 'inbox') return EMPTY_INBOX;
    return assert.fail(`no fake Orca answer for: ${args.join(' ')}`);
  };
  return { runner, shows, wtRoot, orca: () => calls };
}

test('chat lanes: two side-by-side lanes start as chat workers in new worktrees, and a wake that names one handle judges that lane only', { skip: NO_GIT }, () => {
  const root = makeEpicProject({ config: CLAUDE_CONFIG, lanes: true });
  const fake = chatLaneOrca(root);
  try {
    const step = (/** @type {string[]} */ args) => orcaStep(root, args, { runner: fake.runner });
    assert.equal(step(['next', '--epic', 'editor', '--fresh']).action, 'branch');
    assert.equal(step(['branch', '--epic', 'editor']).ok, true);
    for (const [name, n] of /** @type {const} */ ([['base', 1], ['ux', 2]])) {
      const next = step(['next', '--epic', 'editor']);
      assert.deepEqual([next.action, next.feature, next.placement], ['start', `editor/${name}`, 'new-child'], name);
      const started = step(['start', '--feature', `editor/${name}`, '--epic', 'editor', '--stage', 'phase', '--phase', '1']);
      assert.deepEqual([started.ok, started.placement, started.dispatchId, started.surface, started.submit, 'tabTitled' in started], [true, 'new-child', `disp-${n}`, 'chat', 'confirmed', false], name);
      assert.equal(readRecord(path.join(fake.wtRoot, name), `editor/${name}`).record?.active.surface, 'chat', name);
    }
    // Both chats rest. The wake names the handle of ux, so only the ux lane is judged.
    fake.shows['disp-1'] = 'idle';
    fake.shows['disp-2'] = 'idle';
    let json = step(['next', '--epic', 'editor', '--wake', 'escalation', '--dispatch', 'structworker_2']);
    assert.deepEqual([json.action, json.reason, json.feature, json.dispatchId], ['send', 'escalation', 'editor/ux', 'disp-2']);
    // A handle of no tab judges no lane, so the run waits.
    json = step(['next', '--epic', 'editor', '--wake', 'escalation', '--dispatch', 'structworker_9']);
    assert.equal(json.action, 'wait');
    assert.deepEqual(json.workers.map((/** @type {any} */ worker) => worker.dispatchId), ['disp-1', 'disp-2']);
  } finally {
    removeFixture(root);
    fs.rmSync(fake.wtRoot, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// The close and the specs
// ---------------------------------------------------------------------------

test('chat worker close: the close runs worker-release and nothing else, and close --discard of an unsettled chat worker runs worker-stop', { skip: NO_GIT }, () => {
  let root = makeProject({ config: CLAUDE_CONFIG });
  try {
    writeRecord(root, 'demo', chatRecord());
    const fake = fakeRunner({ 'worker-release': envelope({ state: 'released', processAction: 'closed_agent_terminal' }) });
    const json = orcaStep(root, ['close', '--feature', 'demo'], { runner: fake.runner });
    assert.deepEqual(fake.orca(), [RELEASE_1], 'the release retires the chat (CT7), and no terminal verb runs');
    assert.deepEqual([json.ok, json.release[0].state, 'terminalClosed' in json], [true, 'released', false]);
    assert.equal(readRecord(root, 'demo').record?.active, null);
  } finally {
    removeFixture(root);
  }
  root = makeProject({ config: CLAUDE_CONFIG });
  try {
    writeRecord(root, 'demo', chatRecord());
    const inactive = {
      status: 1,
      signal: null,
      stdout: `${JSON.stringify({ ok: false, error: { code: 'dispatch_inactive', message: 'The worker has not settled.' } })}\n`,
      stderr: '',
      error: null,
    };
    const fake = fakeRunner({ 'worker-release': inactive, 'worker-stop': envelope({ processAction: 'closed_agent_terminal' }) });
    const json = orcaStep(root, ['close', '--feature', 'demo', '--discard'], { runner: fake.runner });
    assert.deepEqual(fake.orca(), [RELEASE_1, ['orchestration', 'worker-stop', '--dispatch', 'disp-1', '--json']]);
    assert.deepEqual([json.ok, json.discard, json.release[0].stopped], [true, true, true]);
    assert.equal(readRecord(root, 'demo').record?.active, null);
  } finally {
    removeFixture(root);
  }
});

test('R14: no worker spec holds "terminal", "press Enter", or "typed"', () => {
  const phase = { number: 1, name: 'Slice' };
  for (const [feature, epic] of [['demo', null], ['editor/base', 'editor']]) {
    const specs = {
      phase: phaseSpec({ feature, epic, phase }),
      verify: verifySpec({ feature, epic, phase, verdictFile: 'v.md', briefFile: 'b.md' }),
      fix: fixSpec({ feature, epic, phase, round: 1, evidence: 'FAIL', verdictFile: 'v.md', verifies: false }),
      plan: planSpec({ feature, epic, form: 'full' }),
      review: reviewSpec({ feature, epic }),
      reviewFix: reviewFixSpec({ feature, epic }),
      inbox: inboxSpec({ feature, epic }),
      docs: docsSpec({ feature, epic }),
      epicDocs: epicDocsSpec({ epic: 'editor' }),
      step: stepSpec({ target: feature, epic, point: 'phase-1', command: '/review-ui', verdictFile: 'v.md' }),
    };
    for (const [name, spec] of Object.entries(specs)) {
      for (const word of [/terminal/i, /press enter/i, /typed/i]) assert.doesNotMatch(spec, word, `${feature} ${name}: ${word}`);
    }
  }
});

test('pin: orcaCall refuses a terminal verb on a chat address before it spawns, and the start and rename gates name the chat', () => {
  const steps = fs.readFileSync(path.join(LIB_ORCA, 'steps.js'), 'utf8');
  const body = (/** @type {string} */ name) => {
    const start = steps.indexOf(`function ${name}(`);
    return steps.slice(start, steps.indexOf('\n}\n', start));
  };
  const call = body('orcaCall');
  assert.ok(call.indexOf('chatAddressRefusal(spec.args)') >= 0 && call.indexOf('chatAddressRefusal(spec.args)') < call.indexOf('call(run'));
  assert.match(body('submitPrompt'), /if \(isChatAddress\(terminal\)\) return chatSubmitted\(/);
  assert.match(body('renameTab'), /if \(!terminal \|\| isChatAddress\(terminal\)\) return null;/);
});

// ===========================================================================
// Phase 4: agents.<id>.surface forces a chat or a terminal
// ===========================================================================

const SESSION_ID = 'sess-abc-1234';
const SESSION_ADDRESS = `orca_session_id:${SESSION_ID}`;
const TITLE_1 = taskTitleOf({ feature: 'demo', stage: 'phase', phase: 1 });
const CHAT_FORCED = { ...CLAUDE_CONFIG, agents: { claude: { surface: 'chat' } } };
const TERMINAL_FORCED = { ...CLAUDE_CONFIG, agents: { claude: { surface: 'terminal' } } };
const LAUNCH_CHAT_ARGS = ['agent', 'launch', '--agent', 'claude', '--worktree', 'current', '--surface', 'chat', '--json'];
const CHAT_LAUNCH = envelope({ outcome: { kind: 'structured', sessionId: SESSION_ID, handle: 'handle-1', tabId: 'tab-1' }, receipt: { mode: 'chat', preferred: 'chat' } });
const TERMINAL_LAUNCH = envelope({ outcome: { kind: 'terminal', handle: 'term-9' }, receipt: { mode: 'terminal', preferred: 'terminal' } });
const FALLBACK_DETAIL = 'claude has no native chat on this host.';
const FALLBACK_LAUNCH = envelope({ outcome: { kind: 'terminal', handle: 'term-9' }, receipt: { mode: 'terminal', preferred: 'chat', detail: FALLBACK_DETAIL } });
const READY_WAIT = envelope({ wait: { satisfied: true } });

/**
 * @param {string} root
 * @returns {string} The spec of the Phase 1 tab of demo.
 */
function spec1(root) {
  return path.join(root, '.beast-mode', 'briefs', 'demo', 'orca-phase-1.md');
}

/**
 * @param {string} terminal The terminal that the receipt names.
 * @returns {import('../lib/orca/steps.js').RunResult} A good `worker-start --terminal` receipt.
 */
function attached(terminal) {
  return envelope({ runId: 'run-1', taskId: 'task-1', dispatchId: 'disp-1', state: 'ready', terminal });
}

/**
 * An Orca error envelope with exit 1.
 *
 * @param {string} code
 * @param {Record<string, unknown>} [data] The `data` object of the error.
 * @param {Record<string, unknown>} [result] The receipt of a failed start (fact O1).
 * @returns {import('../lib/orca/steps.js').RunResult}
 */
function failedAnswer(code, data, result) {
  const body = { ok: false, error: { code, message: `The ${code}.`, ...(data ? { data } : {}) }, ...(result ? { result } : {}) };
  return { status: 1, signal: null, stdout: `${JSON.stringify(body)}\n`, stderr: '', error: null };
}

test('agent-surface: the installer-only check refuses a value outside the three and chat with a command line, at .surface, after the shared problems', () => {
  assert.deepEqual(AGENT_SURFACES, ['orca', 'chat', 'terminal']);
  const read = (/** @type {Record<string, unknown>} */ agents) => parseOrcaConfig(JSON.stringify({ version: 1, agents }));
  /** @type {[string, Record<string, unknown>, string][]} */
  const refused = [
    ['a value outside the three', { claude: { surface: 'tab' } }, '$.agents.claude.surface'],
    ['a capital letter', { dsh: { surface: 'Chat' } }, '$.agents.dsh.surface'],
    ['a number', { 'dsh-chat': { harness: 'dsh', surface: 7 } }, '$.agents.dsh-chat.surface'],
    ['null', { opencode: { surface: null } }, '$.agents.opencode.surface'],
    ['chat with a command', { dsh: { command: 'dsh-personal', surface: 'chat' } }, '$.agents.dsh.surface'],
    ['chat with an args word', { 'claude-opus': { harness: 'claude', args: ['--model', 'opus'], surface: 'chat' } }, '$.agents.claude-opus.surface'],
  ];
  for (const [name, agents, at] of refused) {
    assert.deepEqual(read(agents), { state: 'invalid', problems: [{ code: 'agent-surface', at }] }, name);
  }
  /** @type {[string, Record<string, unknown>][]} */
  const allowed = [
    ['terminal with a command', { dsh: { command: 'dsh-personal', surface: 'terminal' } }],
    ['terminal with an args word', { claude: { args: ['--model', 'opus'], surface: 'terminal' } }],
    ['orca with a command', { dsh: { command: 'dsh-personal', surface: 'orca' } }],
    ['chat with an empty args list', { quiet: { harness: 'claude', args: [], surface: 'chat' } }],
    ['chat on each built-in', { claude: { surface: 'chat' }, dsh: { surface: 'chat' }, antigravity: { surface: 'chat' }, opencode: { surface: 'chat' } }],
  ];
  for (const [name, agents] of allowed) assert.equal(read(agents).state, 'valid', name);

  // The second pass: the shared problems first, in the order of the file, then the surface problems.
  assert.deepEqual(read({ claude: { harness: 'dsh', surface: 'tab' }, dsh: { env: {}, command: 'dsh-personal', surface: 'chat' } }), {
    state: 'invalid',
    problems: [
      { code: 'agent-harness', at: '$.agents.claude.harness' },
      { code: 'agent-env', at: '$.agents.dsh.env' },
      { code: 'agent-surface', at: '$.agents.claude.surface' },
      { code: 'agent-surface', at: '$.agents.dsh.surface' },
    ],
  });
  // An entry that failed agent-name or agent-not-object gets no surface check.
  assert.deepEqual(read({ Bad: { surface: 'tab' }, claude: 'chat' }), {
    state: 'invalid',
    problems: [
      { code: 'agent-name', at: '$.agents.Bad' },
      { code: 'agent-not-object', at: '$.agents.claude' },
    ],
  });
  // The surface problems count toward the cap of 20.
  const crowded = Object.fromEntries(Array.from({ length: 19 }, (_, i) => [`a${i + 1}`, { harness: 'claude', env: {} }]));
  const capped = /** @type {any} */ (read({ ...crowded, b1: { harness: 'claude', surface: 'tab' }, b2: { harness: 'claude', surface: 'tab' } }));
  assert.equal(capped.problems.length, 20);
  assert.deepEqual(capped.problems.at(-1), { code: 'agent-surface', at: '$.agents.b1.surface' });
  assert.equal(capped.problems.filter((/** @type {any} */ problem) => problem.code === 'agent-surface').length, 1);
});

test('agentPrefs: the surface of an agent, orca by default and for a broken value, and null exactly when agentLaunch answers null', () => {
  const config = {
    version: 1,
    agents: {
      claude: { surface: 'chat' },
      dsh: { command: 'dsh-personal', surface: 'terminal' },
      'dsh-chat': { harness: 'dsh', surface: 'chat' },
      'claude-tab': { harness: 'claude', surface: 'tab' },
      'chat-command': { harness: 'claude', command: 'claude-work', surface: 'chat' },
      'chat-args': { harness: 'claude', args: ['--model', 'opus'], surface: 'chat' },
      plain: { harness: 'opencode' },
      follow: { harness: 'antigravity', surface: 'orca' },
      lost: { surface: 'chat' },
    },
  };
  /** @type {[unknown, { surface: string } | null][]} */
  const rows = [
    ['claude', { surface: 'chat' }],
    ['dsh', { surface: 'terminal' }],
    ['dsh-chat', { surface: 'chat' }],
    ['claude-tab', { surface: 'orca' }],
    ['chat-command', { surface: 'orca' }],
    ['chat-args', { surface: 'orca' }],
    ['plain', { surface: 'orca' }],
    ['follow', { surface: 'orca' }],
    ['antigravity', { surface: 'orca' }],
    ['opencode', { surface: 'orca' }],
    ['lost', null],
    ['missing', null],
    ['constructor', null],
    [7, null],
  ];
  for (const [name, want] of rows) {
    assert.deepEqual(agentPrefs(config, name), want === null ? null : { ...want, model: null, effort: null }, String(name));
    assert.equal(agentPrefs(config, name) === null, agentLaunch(config, name) === null, `${String(name)}: null exactly when agentLaunch answers null`);
  }
  assert.deepEqual(agentPrefs(null, 'dsh'), { surface: 'orca', model: null, effort: null });
  assert.equal(agentPrefs(null, 'dsh-chat'), null);
  assert.deepEqual(Object.keys(agentLaunch(config, 'dsh-chat') ?? {}), ['name', 'harness', 'command'], 'agentLaunch keeps its three keys');
});

test('exec: agentLaunchTab builds one state change with the time limit of a start, and launchOutcomeOf names a chat, a terminal, a fallback, or nothing', () => {
  assert.deepEqual(orcaCalls.agentLaunchTab({ agent: 'claude', selector: 'current', surface: 'chat' }), {
    tool: 'orca',
    args: LAUNCH_CHAT_ARGS,
    timeoutMs: WORKER_START_TIMEOUT_MS,
    change: true,
  });
  assert.deepEqual(launchOutcomeOf({ outcome: { kind: 'structured', sessionId: SESSION_ID, handle: 'h', tabId: 't' } }), { kind: 'chat', address: SESSION_ADDRESS });
  assert.deepEqual(launchOutcomeOf({ outcome: { kind: 'terminal', handle: 'term-9' } }), { kind: 'terminal', address: 'term-9' });
  assert.deepEqual(
    launchOutcomeOf({ outcome: { kind: 'terminal', handle: 'term-9' }, receipt: { mode: 'terminal', preferred: 'chat', detail: FALLBACK_DETAIL } }),
    { kind: 'terminal', address: 'term-9', fellBack: FALLBACK_DETAIL }
  );
  assert.deepEqual(
    launchOutcomeOf({ outcome: { kind: 'terminal', handle: 'term-9' }, receipt: { mode: 'terminal', preferred: 'chat' } }),
    { kind: 'terminal', address: 'term-9', fellBack: 'Orca opened a terminal tab in place of a chat tab.' }
  );
  // The same surface, or a receipt that names no preferred surface, is no fallback.
  for (const receipt of [{ mode: 'chat', preferred: 'chat', detail: 'x' }, { mode: 'terminal' }, null]) {
    assert.deepEqual(launchOutcomeOf({ outcome: { kind: 'structured', sessionId: SESSION_ID }, receipt }), { kind: 'chat', address: SESSION_ADDRESS }, JSON.stringify(receipt));
  }
  // No tab: a prefixed, short, or long session id, a terminal with no handle or with a chat address, another kind.
  for (const result of [
    { outcome: { kind: 'structured', sessionId: SESSION_ADDRESS } },
    { outcome: { kind: 'structured', sessionId: 'short' } },
    { outcome: { kind: 'structured', sessionId: 'x'.repeat(129) } },
    { outcome: { kind: 'structured' } },
    { outcome: { kind: 'terminal', handle: '' } },
    { outcome: { kind: 'terminal', handle: CHAT_HANDLE } },
    { outcome: { kind: 'browser', handle: 'h' } },
    { outcome: null },
    {},
    null,
  ]) {
    assert.equal(launchOutcomeOf(result), null, JSON.stringify(result));
  }
});

test("pin: 'agent', 'launch' appears only in the agentLaunchTab builder, and only launchStart calls it", () => {
  const sources = orcaSources();
  const holders = sources.filter(({ text }) => text.includes("'agent', 'launch'"));
  assert.deepEqual(
    holders.map(({ name }) => name),
    ['exec.js']
  );
  assert.equal(holders[0].text.split("'agent', 'launch'").length - 1, 1);
  const builder = holders[0].text.split('\n').find((line) => line.includes("'agent', 'launch'")) ?? '';
  assert.match(builder, /^\s*agentLaunchTab:/);
  const callers = sources.filter(({ text }) => /orcaCalls\.agentLaunchTab\(/.test(text));
  assert.deepEqual(
    callers.map(({ name }) => name),
    ['steps.js']
  );
  const text = callers[0].text;
  const enclosing = [...text.matchAll(/orcaCalls\.agentLaunchTab\(/g)].map(
    (match) => [...text.slice(0, match.index).matchAll(/^function (\w+)\(/gm)].pop()?.[1]
  );
  assert.deepEqual(enclosing, ['launchStart']);
});

test('decide: a forced surface with no command line names path launch and the surface, its say ends with how the tab opens, and a command line wins', () => {
  const decided = (/** @type {Record<string, any>} */ config) => decideFeature(facts({ config: parseOrcaConfig(JSON.stringify(config)) }));
  const chat = decided(CHAT_FORCED);
  assert.deepEqual([chat.action, chat.agent, chat.harness, chat.path, chat.surface, chat.command], ['start', 'claude', 'claude', 'launch', 'chat', null]);
  assert.equal(chat.say, 'Start the Phase 1 tab of demo on claude. It opens as a chat.');
  const terminal = decided(TERMINAL_FORCED);
  assert.deepEqual([terminal.path, terminal.surface, terminal.command], ['launch', 'terminal', null]);
  assert.equal(terminal.say, 'Start the Phase 1 tab of demo on claude. It opens in a terminal.');
  const variant = decided({ version: 1, orchestration: { stages: { implement: 'dsh-chat', review: false } }, agents: { 'dsh-chat': { harness: 'dsh', surface: 'chat' } } });
  assert.deepEqual([variant.agent, variant.harness, variant.path, variant.surface], ['dsh-chat', 'dsh', 'launch', 'chat']);
  // A command line wins over a forced terminal, and orca stays on the agent path with no surface key.
  const command = decided({ ...CLAUDE_CONFIG, agents: { claude: { command: 'claude-work', surface: 'terminal' } } });
  assert.deepEqual([command.path, command.command, 'surface' in command], ['command', 'claude-work', false]);
  const follow = decided({ ...CLAUDE_CONFIG, agents: { claude: { surface: 'orca' } } });
  assert.deepEqual([follow.path, follow.command, 'surface' in follow, follow.say], ['agent', null, false, 'Start the Phase 1 tab of demo on claude.']);
});

test('forced chat: next names path launch, and the start runs agent launch, then worker-start --terminal orca_session_id: with no --agent, and no wait, Enter, or rename', { skip: NO_GIT }, () => {
  const root = makeProject({ config: CHAT_FORCED });
  try {
    const fake = fakeRunner({ status: RUNNING, 'agent launch': CHAT_LAUNCH, 'worker-start': attached(SESSION_ADDRESS) });
    const next = orcaStep(root, ['next', '--feature', 'demo', '--fresh'], { runner: fake.runner });
    assert.deepEqual([next.action, next.path, next.surface, next.command], ['start', 'launch', 'chat', null]);
    assert.ok(next.say.endsWith(' It opens as a chat.'), next.say);
    const before = fake.orca().length;
    const json = orcaStep(root, PHASE_1_START, { runner: fake.runner });
    const calls = fake.orca().slice(before);
    assert.deepEqual(calls, [
      LAUNCH_CHAT_ARGS,
      ['orchestration', 'worker-start', '--spec-file', spec1(root), '--task-title', TITLE_1, '--terminal', SESSION_ADDRESS, '--worktree', 'current', '--json'],
    ]);
    assert.equal(calls[1].includes('--agent'), false, 'worker-start --terminal holds no --agent');
    assert.deepEqual(
      [json.ok, json.path, json.surface, json.terminal, json.submit, json.enters, 'tabTitled' in json, 'fellBack' in json],
      [true, 'launch', 'chat', SESSION_ADDRESS, 'confirmed', 0, false, false]
    );
    assert.equal(json.say, 'Started the Phase 1 tab of demo on claude as a chat.');
    const active = readRecord(root, 'demo').record?.active ?? {};
    assert.deepEqual([active.path, active.surface, active.terminal, 'ownTerminal' in active, 'readyState' in active], ['launch', 'chat', SESSION_ADDRESS, false, false]);
  } finally {
    removeFixture(root);
  }
});

test('forced terminal: the start runs the launch, the tui-idle wait, and the attach, records ownTerminal, and its close runs terminal close', { skip: NO_GIT }, () => {
  const root = makeProject({ config: TERMINAL_FORCED });
  try {
    const fake = fakeRunner({ 'agent launch': TERMINAL_LAUNCH, 'terminal wait': READY_WAIT, 'worker-start': attached('term-9'), 'terminal rename': envelope({ renamed: true }) });
    const json = orcaStep(root, PHASE_1_START, { runner: fake.runner });
    assert.deepEqual(fake.orca(), [
      ['agent', 'launch', '--agent', 'claude', '--worktree', 'current', '--surface', 'terminal', '--json'],
      ['terminal', 'wait', '--terminal', 'term-9', '--for', 'tui-idle', '--timeout-ms', '60000', '--json'],
      ['orchestration', 'worker-start', '--spec-file', spec1(root), '--task-title', TITLE_1, '--terminal', 'term-9', '--worktree', 'current', '--json'],
      ['terminal', 'rename', '--terminal', 'term-9', '--title', TITLE_1, '--json'],
    ]);
    assert.deepEqual([json.ok, json.path, json.surface, json.terminal, json.readyState, json.tabTitled], [true, 'launch', 'terminal', 'term-9', 'ready', true]);
    assert.equal(json.say, 'Started the Phase 1 tab of demo on claude in a terminal.');
    const active = readRecord(root, 'demo').record?.active ?? {};
    assert.deepEqual([active.path, active.surface, active.terminal, active.ownTerminal], ['launch', 'terminal', 'term-9', true]);

    const closer = fakeRunner({ 'worker-release': envelope({ state: 'retained' }), 'terminal close': envelope({ closed: true }) });
    const closed = orcaStep(root, ['close', '--feature', 'demo'], { runner: closer.runner });
    assert.deepEqual(closer.orca(), [RELEASE_1, ['terminal', 'close', '--terminal', 'term-9', '--json']]);
    assert.deepEqual([closed.ok, closed.terminalClosed, 'chatClosed' in closed], [true, true, false]);
  } finally {
    removeFixture(root);
  }
});

test('forced chat with a terminal outcome: the result names the fallback as fellBack, one detail line, and one say sentence, and the record owns the terminal', { skip: NO_GIT }, () => {
  const root = makeProject({ config: CHAT_FORCED });
  try {
    const fake = fakeRunner({ 'agent launch': FALLBACK_LAUNCH, 'terminal wait': READY_WAIT, 'worker-start': attached('term-9'), 'terminal rename': envelope({ renamed: true }) });
    const json = orcaStep(root, PHASE_1_START, { runner: fake.runner });
    assert.deepEqual(fake.orca().map((args) => args.slice(0, 2)), [['agent', 'launch'], ['terminal', 'wait'], ['orchestration', 'worker-start'], ['terminal', 'rename']]);
    assert.deepEqual([json.ok, json.path, json.surface, json.fellBack], [true, 'launch', 'terminal', FALLBACK_DETAIL]);
    assert.deepEqual(json.detail, [`Orca fell back: ${FALLBACK_DETAIL}`]);
    assert.equal(json.say, 'Started the Phase 1 tab of demo on claude in a terminal. Orca fell back to a terminal in place of a chat.');
    const active = readRecord(root, 'demo').record?.active ?? {};
    assert.deepEqual([active.surface, active.terminal, active.ownTerminal], ['terminal', 'term-9', true]);
  } finally {
    removeFixture(root);
  }
});

test('forced chat failures: a refused launch records start-failed, a failed attach names the open chat, and the retry runs a new launch, then worker-start --task --retry-of --terminal', { skip: NO_GIT }, () => {
  let root = makeProject({ config: CHAT_FORCED });
  try {
    const fake = fakeRunner({ status: RUNNING, 'agent launch': failedAnswer('agent_unavailable') });
    const json = orcaStep(root, PHASE_1_START, { runner: fake.runner });
    assert.deepEqual(fake.orca(), [LAUNCH_CHAT_ARGS], 'no attach after a refused launch');
    assert.deepEqual([json.ok, json.code, json.path, json.surface], [false, 'start-failed', 'launch', 'chat']);
    const failed = readRecord(root, 'demo').record?.failedStart ?? {};
    assert.deepEqual([failed.code, failed.path, failed.surface, failed.terminal, failed.unknown], ['agent_unavailable', 'launch', 'chat', null, undefined]);
    const next = orcaStep(root, ['next', '--feature', 'demo'], { runner: fake.runner });
    assert.deepEqual([next.action, next.reason], ['ask', 'start-failed']);
  } finally {
    removeFixture(root);
  }
  root = makeProject({ config: CHAT_FORCED });
  try {
    const refusedAttach = failedAnswer('worker_start_failed', undefined, { taskId: 'task-1', dispatchId: 'disp-1', failedStage: 'admission' });
    const fake = fakeRunner({ status: RUNNING, 'agent launch': CHAT_LAUNCH, 'worker-start': refusedAttach });
    const json = orcaStep(root, PHASE_1_START, { runner: fake.runner });
    assert.deepEqual([json.ok, json.code], [false, 'start-failed']);
    assert.equal(json.detail.at(-1), `The chat tab ${SESSION_ADDRESS} stays open: close it in Orca.`);
    const failed = readRecord(root, 'demo').record?.failedStart ?? {};
    assert.deepEqual([failed.taskId, failed.dispatchId, failed.path, failed.surface, failed.terminal], ['task-1', 'disp-1', 'launch', 'chat', SESSION_ADDRESS]);
    const next = orcaStep(root, ['next', '--feature', 'demo'], { runner: fake.runner });
    assert.deepEqual([next.action, next.reason, next.recommended], ['ask', 'start-failed', 'retry']);
    // The printed action renders the run line of each option.
    assert.match(next.options.find((/** @type {any} */ option) => option.key === 'retry').run, / orca start --feature demo --stage phase --phase 1 --retry /);
    const retryRun = [...PHASE_1_START, '--retry'];

    const second = 'sess-xyz-5678';
    const retrier = fakeRunner({
      'agent launch': envelope({ outcome: { kind: 'structured', sessionId: second }, receipt: { mode: 'chat', preferred: 'chat' } }),
      'worker-start': envelope({ runId: 'run-1', taskId: 'task-1', dispatchId: 'disp-2', state: 'ready', terminal: `orca_session_id:${second}` }),
    });
    const retried = orcaStep(root, retryRun, { runner: retrier.runner });
    assert.deepEqual(retrier.orca(), [
      LAUNCH_CHAT_ARGS,
      ['orchestration', 'worker-start', '--task', 'task-1', '--retry-of', 'disp-1', '--terminal', `orca_session_id:${second}`, '--worktree', 'current', '--json'],
    ]);
    assert.deepEqual([retried.ok, retried.retry, retried.retryOf, retried.path, retried.terminal], [true, true, 'disp-1', 'launch', `orca_session_id:${second}`]);
    assert.equal(retried.say, 'Retried the Phase 1 tab of demo on claude as a chat.');
  } finally {
    removeFixture(root);
  }
  // A fallback, then a failed attach: the refusal keeps every line, the fallback first and the open terminal last.
  root = makeProject({ config: CHAT_FORCED });
  try {
    const refusedAttach = failedAnswer('worker_start_failed', undefined, { taskId: 'task-1', dispatchId: 'disp-1' });
    const fake = fakeRunner({ 'agent launch': FALLBACK_LAUNCH, 'terminal wait': READY_WAIT, 'worker-start': refusedAttach });
    const json = orcaStep(root, PHASE_1_START, { runner: fake.runner });
    assert.deepEqual(fake.orca().map((args) => args.slice(0, 2)), [['agent', 'launch'], ['terminal', 'wait'], ['orchestration', 'worker-start']]);
    assert.deepEqual([json.ok, json.code, json.surface, json.terminal, json.fellBack], [false, 'start-failed', 'terminal', 'term-9', FALLBACK_DETAIL]);
    assert.deepEqual(json.detail, [
      `Orca fell back: ${FALLBACK_DETAIL}`,
      'fake-orca orchestration worker-start: worker_start_failed: The worker_start_failed.',
      'The terminal term-9 stays open: close it in Orca.',
    ]);
    assert.deepEqual(readRecord(root, 'demo').record?.failedStart?.detail, json.detail);
  } finally {
    removeFixture(root);
  }
});

test('forced terminal: a terminal that opened as asked names no fallback when Orca prefers a chat (CR-1)', { skip: NO_GIT }, () => {
  const root = makeProject({ config: TERMINAL_FORCED });
  try {
    const launch = envelope({ outcome: { kind: 'terminal', handle: 'term-9' }, receipt: { mode: 'terminal', preferred: 'chat', detail: FALLBACK_DETAIL } });
    const fake = fakeRunner({ 'agent launch': launch, 'terminal wait': READY_WAIT, 'worker-start': attached('term-9'), 'terminal rename': envelope({ renamed: true }) });
    const json = orcaStep(root, PHASE_1_START, { runner: fake.runner });
    assert.deepEqual([json.ok, json.path, json.surface, 'fellBack' in json], [true, 'launch', 'terminal', false]);
    assert.equal(json.say, 'Started the Phase 1 tab of demo on claude in a terminal.');
    assert.equal((json.detail ?? []).some((/** @type {string} */ line) => line.includes('fell back')), false, JSON.stringify(json.detail));
  } finally {
    removeFixture(root);
  }
});

test('forced chat: a launch past its time limit, or one that Orca lost, asks start-unknown and offers no retry', { skip: NO_GIT }, () => {
  const timeout = { status: null, signal: 'SIGTERM', stdout: '', stderr: '', error: { code: 'ETIMEDOUT', message: 'spawnSync fake-orca ETIMEDOUT' } };
  /** @type {[string, import('../lib/orca/steps.js').RunResult][]} */
  const answers = [
    ['timeout', timeout],
    ['lost', failedAnswer('launch_lost', { operationId: 'op-7' })],
    ['unreadable', envelope({ outcome: { kind: 'structured', sessionId: 'short', handle: 'handle-1', tabId: 'tab-1' }, receipt: { mode: 'chat', preferred: 'chat' } })],
  ];
  for (const [name, answer] of answers) {
    const root = makeProject({ config: CHAT_FORCED });
    try {
      const fake = fakeRunner({ status: RUNNING, 'agent launch': answer });
      const json = orcaStep(root, PHASE_1_START, { runner: fake.runner });
      assert.deepEqual(fake.orca(), [LAUNCH_CHAT_ARGS], name);
      assert.deepEqual([json.ok, json.code], [false, 'start-failed'], name);
      assert.equal(readRecord(root, 'demo').record?.failedStart?.unknown, true, name);
      if (name === 'lost') assert.ok(json.detail.includes('Orca lost the launch op-7, so a tab can be open.'), json.detail.join('\n'));
      const next = orcaStep(root, ['next', '--feature', 'demo'], { runner: fake.runner });
      assert.deepEqual([next.action, next.reason, next.recommended], ['ask', 'start-unknown', 'stop'], name);
      assert.equal(next.options.some((/** @type {any} */ option) => option.key === 'retry'), false, name);
      assert.equal(orcaStep(root, [...PHASE_1_START, '--retry'], { runner: fake.runner }).code, 'retry-unavailable', name);
      assert.deepEqual(fake.orca().filter((args) => args[0] === 'agent'), [LAUNCH_CHAT_ARGS], `${name}: no second launch`);
    } finally {
      removeFixture(root);
    }
  }
});

test('forced chat lane: a new lane with surface chat makes its worktree first, then launches the chat in it', { skip: NO_GIT }, () => {
  const root = makeEpicProject({ config: CHAT_FORCED, lanes: true });
  const wtRoot = `${root}-wt`;
  try {
    const fake = fakeRunner({
      status: RUNNING,
      worktree: (args) => {
        const name = args[args.indexOf('--name') + 1];
        const tree = path.join(wtRoot, name);
        gitIn(root, ['worktree', 'add', '-q', '-b', `orca/${name}`, tree, args[args.indexOf('--base-branch') + 1]]);
        return envelope({ worktree: { id: `repo-1::${tree}`, path: tree } });
      },
      'agent launch': CHAT_LAUNCH,
      'worker-start': attached(SESSION_ADDRESS),
    });
    const step = (/** @type {string[]} */ args) => orcaStep(root, args, { runner: fake.runner });
    assert.equal(step(['next', '--epic', 'editor', '--fresh']).action, 'branch');
    assert.equal(step(['branch', '--epic', 'editor']).ok, true);
    const next = step(['next', '--epic', 'editor']);
    assert.deepEqual([next.action, next.feature, next.placement, next.path, next.surface], ['start', 'editor/base', 'new-child', 'launch', 'chat']);
    const before = fake.orca().length;
    const json = step(['start', '--feature', 'editor/base', '--epic', 'editor', '--stage', 'phase', '--phase', '1']);
    const tree = path.join(wtRoot, 'base');
    const selector = `path:${tree}`;
    const spec = path.join(tree, '.beast-mode', 'briefs', 'editor', 'base', 'orca-phase-1.md');
    const title = taskTitleOf({ feature: 'editor/base', stage: 'phase', phase: 1 });
    assert.deepEqual(fake.orca().slice(before), [
      ['worktree', 'create', '--name', 'base', '--parent-worktree', 'active', '--base-branch', 'epic/editor', '--json'],
      ['agent', 'launch', '--agent', 'claude', '--worktree', selector, '--surface', 'chat', '--json'],
      ['orchestration', 'worker-start', '--spec-file', spec, '--task-title', title, '--terminal', SESSION_ADDRESS, '--worktree', selector, '--json'],
    ]);
    assert.deepEqual(
      [json.ok, json.placement, json.worktree, json.path, json.surface, json.terminal, 'tabTitled' in json],
      [true, 'new-child', tree, 'launch', 'chat', SESSION_ADDRESS, false]
    );
    const active = readRecord(tree, 'editor/base').record?.active ?? {};
    assert.deepEqual([active.path, active.surface, active.terminal, active.worktree, 'ownTerminal' in active], ['launch', 'chat', SESSION_ADDRESS, tree, false]);
  } finally {
    removeFixture(root);
    fs.rmSync(wtRoot, { recursive: true, force: true });
  }
});

test('forced chat close: a retained chat says that it stays open, with chatClosed false, and runs no terminal close, in a feature and in an epic', { skip: NO_GIT }, () => {
  const stays = ` The chat tab ${SESSION_ADDRESS} stays open: close it in Orca.`;
  let root = makeProject({ config: CHAT_FORCED });
  try {
    const fake = fakeRunner({ 'agent launch': CHAT_LAUNCH, 'worker-start': attached(SESSION_ADDRESS) });
    assert.equal(orcaStep(root, PHASE_1_START, { runner: fake.runner }).ok, true);
    const closer = fakeRunner({ 'worker-release': envelope({ state: 'retained' }) });
    const json = orcaStep(root, ['close', '--feature', 'demo'], { runner: closer.runner });
    assert.deepEqual(closer.orca(), [RELEASE_1], 'the release only: no terminal verb runs on a chat');
    assert.deepEqual([json.ok, json.chatClosed, 'terminalClosed' in json], [true, false, false]);
    assert.ok(json.say.endsWith(stays), json.say);
    assert.equal(readRecord(root, 'demo').record?.active, null);
  } finally {
    removeFixture(root);
  }
  root = makeEpicProject({ config: { version: 1, orchestration: { stages: { implement: 'claude', docs: 'claude', review: false } }, agents: { claude: { surface: 'chat' } } } });
  try {
    const fake = fakeRunner({ status: RUNNING, 'agent launch': CHAT_LAUNCH, 'worker-start': attached(SESSION_ADDRESS) });
    const step = (/** @type {string[]} */ args) => orcaStep(root, args, { runner: fake.runner });
    assert.equal(step(['next', '--epic', 'editor', '--fresh']).action, 'branch');
    assert.equal(step(['branch', '--epic', 'editor']).ok, true);
    const before = fake.orca().length;
    const started = step(['start', '--epic', 'editor', '--stage', 'epic-docs']);
    assert.deepEqual(fake.orca().slice(before).map((args) => args.slice(0, 2)), [['agent', 'launch'], ['orchestration', 'worker-start']]);
    assert.deepEqual([started.ok, started.path, started.surface, started.terminal], [true, 'launch', 'chat', SESSION_ADDRESS]);
    assert.equal(readEpicRecord(root, 'editor').record?.active.path, 'launch');
    const closer = fakeRunner({ 'worker-release': envelope({ state: 'retained' }) });
    const json = orcaStep(root, ['close', '--epic', 'editor'], { runner: closer.runner });
    assert.deepEqual(closer.orca(), [RELEASE_1]);
    assert.deepEqual([json.ok, json.chatClosed, 'terminalClosed' in json], [true, false, false]);
    assert.ok(json.say.endsWith(stays), json.say);
  } finally {
    removeFixture(root);
  }
});

// ---------------------------------------------------------------------------
// The model and the effort of an agent (Phase 5)
// ---------------------------------------------------------------------------

test('agent-model and agent-effort: the installer-only check refuses another shape, a dsh terminal, a command line, and an effort with no model, at the key, after agent-surface', () => {
  const read = (/** @type {Record<string, unknown>} */ agents) => parseOrcaConfig(JSON.stringify({ version: 1, agents }));
  /** @type {[string, Record<string, unknown>, string, string][]} */
  const refused = [
    ['a dsh terminal', { dsh: { surface: 'terminal', model: 'x1' } }, 'agent-model', '$.agents.dsh.model'],
    ['a dsh variant terminal', { 'dsh-fast': { harness: 'dsh', surface: 'terminal', model: 'x1' } }, 'agent-model', '$.agents.dsh-fast.model'],
    ['a dsh command', { dsh: { command: 'dsh-orca-max', model: 'x1' } }, 'agent-model', '$.agents.dsh.model'],
    ['a command', { claude: { command: 'claude-work', model: 'opus' } }, 'agent-model', '$.agents.claude.model'],
    ['an args word', { 'claude-opus': { harness: 'claude', args: ['--fast'], model: 'opus' } }, 'agent-model', '$.agents.claude-opus.model'],
    ['the empty string', { claude: { model: '' } }, 'agent-model', '$.agents.claude.model'],
    ['a first character of -', { claude: { model: '-opus' } }, 'agent-model', '$.agents.claude.model'],
    ['a first character of .', { claude: { model: '.opus' } }, 'agent-model', '$.agents.claude.model'],
    ['a space', { claude: { model: 'claude opus' } }, 'agent-model', '$.agents.claude.model'],
    ['a #', { opencode: { model: 'anthropic/opus#high' } }, 'agent-model', '$.agents.opencode.model'],
    ['129 characters', { claude: { model: 'm'.repeat(129) } }, 'agent-model', '$.agents.claude.model'],
    ['a number', { claude: { model: 7 } }, 'agent-model', '$.agents.claude.model'],
    ['null', { claude: { model: null } }, 'agent-model', '$.agents.claude.model'],
    ['an effort alone', { claude: { effort: 'high' } }, 'agent-effort', '$.agents.claude.effort'],
    ['a capital letter', { claude: { model: 'opus', effort: 'High' } }, 'agent-effort', '$.agents.claude.effort'],
    ['a first digit', { claude: { model: 'opus', effort: '1x' } }, 'agent-effort', '$.agents.claude.effort'],
    ['33 characters', { claude: { model: 'opus', effort: 'e'.repeat(33) } }, 'agent-effort', '$.agents.claude.effort'],
    ['the empty effort', { claude: { model: 'opus', effort: '' } }, 'agent-effort', '$.agents.claude.effort'],
    ['an effort that is a number', { claude: { model: 'opus', effort: 7 } }, 'agent-effort', '$.agents.claude.effort'],
  ];
  for (const [name, agents, code, at] of refused) {
    assert.deepEqual(read(agents), { state: 'invalid', problems: [{ code, at }] }, name);
  }
  /** @type {[string, Record<string, unknown>][]} */
  const allowed = [
    ['OpenCode with a model', { opencode: { model: 'anthropic/claude-opus-4' } }],
    ['an OpenCode variant with a model and an effort', { 'oc-high': { harness: 'opencode', model: 'openai/gpt-5:latest', effort: 'high' } }],
    ['claude with a model and an effort', { 'claude-opus': { harness: 'claude', model: 'opus', effort: 'high' } }],
    ['antigravity with a model', { antigravity: { model: 'gemini-3.1-pro' } }],
    ['a model of 128 characters and an effort of 32', { claude: { model: 'm'.repeat(128), effort: `e${'-'.repeat(31)}` } }],
    ['every character of the set', { claude: { model: 'A0._/:@+-z' } }],
    ['a model with an empty args list and a surface', { claude: { args: [], model: 'opus', surface: 'chat' } }],
    ['a dsh agent with no model', { dsh: { surface: 'chat' } }],
    ['a dsh chat with a model and an effort', { dsh: { surface: 'chat', model: 'qwen-token-plan/qwen4-max', effort: 'high' } }],
    ['a dsh variant on the orca surface with a model', { 'dsh-fast': { harness: 'dsh', model: 'qwen-token-plan/qwen3.8-flash' } }],
  ];
  for (const [name, agents] of allowed) assert.equal(read(agents).state, 'valid', name);
  // A broken model already has its problem: the effort is not refused a second time for "no model".
  assert.deepEqual(read({ claude: { model: 7, effort: 'high' } }), { state: 'invalid', problems: [{ code: 'agent-model', at: '$.agents.claude.model' }] });
  // One row with every new code, in the order surface, model, effort, after the shared problems.
  assert.deepEqual(
    read({ claude: { surface: 'tab', model: 7, effort: 'High' }, dsh: { env: {}, surface: 'terminal', model: 'x1' }, 'claude-b': { harness: 'claude', effort: 'high' } }),
    {
      state: 'invalid',
      problems: [
        { code: 'agent-env', at: '$.agents.dsh.env' },
        { code: 'agent-surface', at: '$.agents.claude.surface' },
        { code: 'agent-model', at: '$.agents.claude.model' },
        { code: 'agent-effort', at: '$.agents.claude.effort' },
        { code: 'agent-model', at: '$.agents.dsh.model' },
        { code: 'agent-effort', at: '$.agents.claude-b.effort' },
      ],
    }
  );
  // An entry that failed agent-name or agent-not-object gets no check, and the problems count toward the cap of 20.
  assert.deepEqual(read({ Bad: { model: 7 }, claude: 'x' }).problems?.map((/** @type {any} */ problem) => problem.code), ['agent-name', 'agent-not-object']);
  const crowded = Object.fromEntries(Array.from({ length: 19 }, (_, i) => [`a${i + 1}`, { harness: 'claude', env: {} }]));
  const capped = /** @type {any} */ (read({ ...crowded, b1: { harness: 'claude', model: 7 }, b2: { harness: 'claude', model: 7 } }));
  assert.equal(capped.problems.length, 20);
  assert.deepEqual(capped.problems.at(-1), { code: 'agent-model', at: '$.agents.b1.model' });
});

test('agentPrefs: model and effort answer the value that the check accepts, else null, and an effort needs a valid model', () => {
  const config = {
    version: 1,
    agents: {
      'claude-opus': { harness: 'claude', model: 'opus', effort: 'high' },
      'claude-model': { harness: 'claude', model: 'opus' },
      'claude-effort': { harness: 'claude', effort: 'high' },
      'claude-shape': { harness: 'claude', model: 'bad model', effort: 'high' },
      'claude-badeffort': { harness: 'claude', model: 'opus', effort: 'High' },
      'claude-command': { harness: 'claude', command: 'claude-work', model: 'opus', effort: 'high' },
      'dsh-model': { harness: 'dsh', model: 'x1', effort: 'high' },
      'dsh-terminal': { harness: 'dsh', surface: 'terminal', model: 'x1', effort: 'high' },
      opencode: { model: 'anthropic/claude-opus-4', surface: 'chat' },
    },
  };
  /** @type {[string, { surface: string, model: string | null, effort: string | null }][]} */
  const rows = [
    ['claude-opus', { surface: 'orca', model: 'opus', effort: 'high' }],
    ['claude-model', { surface: 'orca', model: 'opus', effort: null }],
    ['claude-effort', { surface: 'orca', model: null, effort: null }],
    ['claude-shape', { surface: 'orca', model: null, effort: null }],
    ['claude-badeffort', { surface: 'orca', model: 'opus', effort: null }],
    ['claude-command', { surface: 'orca', model: null, effort: null }],
    ['dsh-model', { surface: 'orca', model: 'x1', effort: 'high' }],
    ['dsh-terminal', { surface: 'terminal', model: null, effort: null }],
    ['opencode', { surface: 'chat', model: 'anthropic/claude-opus-4', effort: null }],
    ['claude', { surface: 'orca', model: null, effort: null }],
  ];
  for (const [name, want] of rows) assert.deepEqual(agentPrefs(config, name), want, name);
  assert.equal(agentPrefs(config, 'missing'), null);
  assert.deepEqual(Object.keys(agentLaunch(config, 'claude-opus') ?? {}), ['name', 'harness', 'command'], 'agentLaunch keeps its three keys');
});

const MODEL_WORKER_TAIL = ['--timeout-ms', '120000', '--json'];

test('exec: workerStart and agentLaunchTab add --model, then --effort only with a model, each value one argument; no other builder takes them', () => {
  const start = (/** @type {Record<string, unknown>} */ extra) => orcaCalls.workerStart({ specFile: '/p/spec.md', agent: 'claude', ...extra }).args;
  const head = ['orchestration', 'worker-start', '--spec-file', '/p/spec.md', '--worktree', 'current', '--agent', 'claude'];
  assert.deepEqual(start({ model: 'opus', effort: 'high' }), [...head, '--model', 'opus', '--effort', 'high', ...MODEL_WORKER_TAIL]);
  assert.deepEqual(start({ model: 'opus' }), [...head, '--model', 'opus', ...MODEL_WORKER_TAIL]);
  assert.deepEqual(start({ model: 'opus', effort: null }), [...head, '--model', 'opus', ...MODEL_WORKER_TAIL]);
  assert.deepEqual(start({ effort: 'high' }), [...head, ...MODEL_WORKER_TAIL], 'an effort with no model adds nothing');
  assert.deepEqual(start({ model: null, effort: null }), [...head, ...MODEL_WORKER_TAIL]);
  assert.deepEqual(start({ model: '', effort: 'high' }), [...head, ...MODEL_WORKER_TAIL]);
  assert.deepEqual(start({ model: 'a b;c', effort: 'high' }).slice(8, 12), ['--model', 'a b;c', '--effort', 'high'], 'one argument each');
  assert.deepEqual(start({}), [...head, ...MODEL_WORKER_TAIL]);

  const launch = (/** @type {Record<string, unknown>} */ extra) => orcaCalls.agentLaunchTab({ agent: 'claude', selector: 'current', surface: 'chat', ...extra });
  assert.deepEqual(launch({ model: 'opus', effort: 'high' }).args, ['agent', 'launch', '--agent', 'claude', '--model', 'opus', '--effort', 'high', '--worktree', 'current', '--surface', 'chat', '--json']);
  assert.deepEqual(launch({ model: 'opus' }).args, ['agent', 'launch', '--agent', 'claude', '--model', 'opus', '--worktree', 'current', '--surface', 'chat', '--json']);
  assert.deepEqual(launch({ effort: 'high' }).args, LAUNCH_CHAT_ARGS);
  assert.deepEqual(launch({}).args, LAUNCH_CHAT_ARGS);
  assert.equal(launch({ model: 'opus' }).timeoutMs, WORKER_START_TIMEOUT_MS);

  // The retry, the attach, the attach retry, and terminal create never take them, even when a caller offers them.
  const never = { model: 'opus', effort: 'high' };
  const others = [
    orcaCalls.workerRetry({ taskId: 'task-1', retryOf: 'disp-1', agent: 'claude', ...never }).args,
    orcaCalls.workerAttach({ specFile: '/p/spec.md', terminal: 'term-9', selector: 'current', ...never }).args,
    orcaCalls.workerAttachRetry({ taskId: 'task-1', retryOf: 'disp-1', terminal: 'term-9', selector: 'current', ...never }).args,
    orcaCalls.terminalCreate({ selector: 'current', command: 'claude --model opus', ...never }).args,
  ];
  assert.deepEqual(others, [
    ['orchestration', 'worker-start', '--task', 'task-1', '--retry-of', 'disp-1', '--worktree', 'current', '--agent', 'claude', ...MODEL_WORKER_TAIL],
    ['orchestration', 'worker-start', '--spec-file', '/p/spec.md', '--terminal', 'term-9', '--worktree', 'current', '--json'],
    ['orchestration', 'worker-start', '--task', 'task-1', '--retry-of', 'disp-1', '--terminal', 'term-9', '--worktree', 'current', '--json'],
    ['terminal', 'create', '--worktree', 'current', '--command', 'claude --model opus', '--json'],
  ]);
});

const OPUS_CONFIG = {
  version: 1,
  orchestration: { stages: { implement: 'claude', implementAdvanced: 'claude-opus', review: false } },
  agents: { 'claude-opus': { harness: 'claude', model: 'opus', effort: 'high' } },
};
const AGENT_RECEIPT = envelope({ runId: 'run-1', taskId: 'task-1', dispatchId: 'disp-1', state: 'ready', terminal: 'term-1' });

/**
 * The project of a model test: the demo feature, its phase 1 flagged ADVANCED when `advanced`.
 *
 * @param {Record<string, any>} config
 * @param {boolean} [advanced]
 * @returns {string}
 */
function makeModelProject(config, advanced = false) {
  const root = makeProject({ config });
  if (advanced) {
    const file = path.join(root, 'docs', 'features', 'demo', 'implementation.md');
    fs.writeFileSync(file, '# Demo - Implementation Plan\n\n### Phase 1: Slice\n\n**Agent tier: ADVANCED**\n');
    gitIn(root, ['add', '-A']);
    gitIn(root, ['commit', '-q', '-m', 'advanced']);
  }
  return root;
}

test('agent path: an advanced phase on claude-opus runs worker-start with --agent claude --model opus --effort high, and a model alone adds no effort', { skip: NO_GIT }, () => {
  let root = makeModelProject(OPUS_CONFIG, true);
  try {
    const fake = fakeRunner({ status: RUNNING, 'worker-start': AGENT_RECEIPT, terminal: envelope({ renamed: true }) });
    const next = orcaStep(root, ['next', '--feature', 'demo', '--fresh'], { runner: fake.runner });
    assert.deepEqual([next.action, next.agent, next.harness, next.path], ['start', 'claude-opus', 'claude', 'agent'], JSON.stringify(next));
    const before = fake.orca().length;
    const json = orcaStep(root, PHASE_1_START, { runner: fake.runner });
    assert.deepEqual(fake.orca().slice(before, before + 1), [
      ['orchestration', 'worker-start', '--spec-file', spec1(root), '--task-title', TITLE_1, '--worktree', 'current', '--agent', 'claude', '--model', 'opus', '--effort', 'high', ...MODEL_WORKER_TAIL],
    ]);
    assert.deepEqual([json.ok, json.agent, json.harness, json.path], [true, 'claude-opus', 'claude', 'agent']);
  } finally {
    removeFixture(root);
  }
  // A standard phase of the same file starts on claude with no model.
  root = makeModelProject(OPUS_CONFIG);
  try {
    const fake = fakeRunner({ 'worker-start': AGENT_RECEIPT, terminal: envelope({ renamed: true }) });
    orcaStep(root, PHASE_1_START, { runner: fake.runner });
    assert.deepEqual(fake.orca()[0], ['orchestration', 'worker-start', '--spec-file', spec1(root), '--task-title', TITLE_1, '--worktree', 'current', '--agent', 'claude', ...MODEL_WORKER_TAIL]);
  } finally {
    removeFixture(root);
  }
  // A model with no effort.
  root = makeProject({ config: { ...CLAUDE_CONFIG, orchestration: { stages: { implement: 'claude-fast', review: false } }, agents: { 'claude-fast': { harness: 'claude', model: 'haiku' } } } });
  try {
    const fake = fakeRunner({ 'worker-start': AGENT_RECEIPT, terminal: envelope({ renamed: true }) });
    orcaStep(root, PHASE_1_START, { runner: fake.runner });
    assert.deepEqual(fake.orca()[0], ['orchestration', 'worker-start', '--spec-file', spec1(root), '--task-title', TITLE_1, '--worktree', 'current', '--agent', 'claude', '--model', 'haiku', ...MODEL_WORKER_TAIL]);
  } finally {
    removeFixture(root);
  }
});

test('agent path retry: the retry of a failed start with a model runs worker-start --task --retry-of with no --model and no --effort', { skip: NO_GIT }, () => {
  const root = makeModelProject({ ...OPUS_CONFIG, orchestration: { stages: { implement: 'claude-opus', review: false } } });
  try {
    const refused = failedAnswer('worker_start_failed', undefined, { taskId: 'task-1', dispatchId: 'disp-1', failedStage: 'admission' });
    const first = orcaStep(root, PHASE_1_START, { runner: fakeRunner({ 'worker-start': refused }).runner });
    assert.deepEqual([first.ok, first.code], [false, 'start-failed']);
    const fake = fakeRunner({ 'worker-start': envelope({ runId: 'run-1', taskId: 'task-1', dispatchId: 'disp-2', state: 'ready', terminal: 'term-1' }), terminal: envelope({ renamed: true }) });
    const retried = orcaStep(root, [...PHASE_1_START, '--retry'], { runner: fake.runner });
    assert.equal(retried.ok, true);
    assert.deepEqual(fake.orca()[0], ['orchestration', 'worker-start', '--task', 'task-1', '--retry-of', 'disp-1', '--worktree', 'current', '--agent', 'claude', ...MODEL_WORKER_TAIL]);
  } finally {
    removeFixture(root);
  }
});

test('failed start: a refused start of an agent with a model adds one say sentence that names the model key, and an agent with no model adds none', { skip: NO_GIT }, () => {
  let root = makeModelProject({ ...OPUS_CONFIG, orchestration: { stages: { implement: 'claude-opus', review: false } } });
  try {
    const refused = failedAnswer('worker_start_failed', undefined, { taskId: 'task-1', dispatchId: 'disp-1', failedStage: 'admission' });
    const json = orcaStep(root, PHASE_1_START, { runner: fakeRunner({ 'worker-start': refused }).runner });
    assert.deepEqual([json.ok, json.code], [false, 'start-failed']);
    assert.ok(
      json.say.endsWith(' The agent "claude-opus" starts with the model "opus": if Orca refused it, change the "model" key of "agents.claude-opus" in .beast-mode/orca.json.'),
      json.say
    );
    assert.equal(json.say.split('"model" key').length - 1, 1);
    assert.equal(json.say.includes('dsh model'), false, json.say);
  } finally {
    removeFixture(root);
  }
  // A dsh agent with a model starts on the agent path with --model, and its refusal adds the chat sentence.
  root = makeModelProject({ version: 1, orchestration: { stages: { implement: 'dsh-max', review: false } }, agents: { 'dsh-max': { harness: 'dsh', model: 'qwen-token-plan/qwen4-max' } } });
  try {
    const refused = failedAnswer('worker_start_failed', undefined, { taskId: 'task-1', dispatchId: 'disp-1', failedStage: 'admission' });
    const fake = fakeRunner({ 'worker-start': refused });
    const json = orcaStep(root, PHASE_1_START, { runner: fake.runner });
    assert.deepEqual([json.ok, json.code], [false, 'start-failed']);
    const start = fake.orca().find((args) => args[1] === 'worker-start');
    assert.ok(start && start.includes('--agent') && start[start.indexOf('--agent') + 1] === 'dsh', JSON.stringify(start));
    assert.equal(start[start.indexOf('--model') + 1], 'qwen-token-plan/qwen4-max', JSON.stringify(start));
    assert.ok(
      json.say.endsWith(' Orca takes a dsh model only in a chat, from Orca 1.4.290: set "surface": "chat" on "agents.dsh-max", or drop its "model" and pin the model in a dsh profile.'),
      json.say
    );
  } finally {
    removeFixture(root);
  }
  root = makeProject({ config: CLAUDE_CONFIG });
  try {
    const refused = failedAnswer('worker_start_failed', undefined, { taskId: 'task-1', dispatchId: 'disp-1', failedStage: 'admission' });
    const json = orcaStep(root, PHASE_1_START, { runner: fakeRunner({ 'worker-start': refused }).runner });
    assert.equal(json.code, 'start-failed');
    assert.equal(json.say.includes('"model" key'), false, json.say);
  } finally {
    removeFixture(root);
  }
});

test('launch path: a forced chat with a model and an effort runs agent launch with both, and its attach and its retry attach hold none', { skip: NO_GIT }, () => {
  const config = { ...CLAUDE_CONFIG, agents: { claude: { surface: 'chat', model: 'opus', effort: 'high' } } };
  const launchArgs = ['agent', 'launch', '--agent', 'claude', '--model', 'opus', '--effort', 'high', '--worktree', 'current', '--surface', 'chat', '--json'];
  const root = makeProject({ config });
  try {
    const refusedAttach = failedAnswer('worker_start_failed', undefined, { taskId: 'task-1', dispatchId: 'disp-1' });
    const fake = fakeRunner({ status: RUNNING, 'agent launch': CHAT_LAUNCH, 'worker-start': refusedAttach });
    const json = orcaStep(root, PHASE_1_START, { runner: fake.runner });
    assert.deepEqual(fake.orca(), [
      launchArgs,
      ['orchestration', 'worker-start', '--spec-file', spec1(root), '--task-title', TITLE_1, '--terminal', SESSION_ADDRESS, '--worktree', 'current', '--json'],
    ]);
    assert.ok(json.say.includes('starts with the model "opus"'), json.say);
    // The retry opens a new tab, so its launch holds the model again, and its attach holds none.
    const second = 'sess-xyz-5678';
    const retrier = fakeRunner({
      'agent launch': envelope({ outcome: { kind: 'structured', sessionId: second }, receipt: { mode: 'chat', preferred: 'chat' } }),
      'worker-start': envelope({ runId: 'run-1', taskId: 'task-1', dispatchId: 'disp-2', state: 'ready', terminal: `orca_session_id:${second}` }),
    });
    assert.equal(orcaStep(root, [...PHASE_1_START, '--retry'], { runner: retrier.runner }).ok, true);
    assert.deepEqual(retrier.orca(), [
      launchArgs,
      ['orchestration', 'worker-start', '--task', 'task-1', '--retry-of', 'disp-1', '--terminal', `orca_session_id:${second}`, '--worktree', 'current', '--json'],
    ]);
  } finally {
    removeFixture(root);
  }
  // A forced terminal with a model: the launch holds it, the wait and the attach hold none.
  const terminal = makeProject({ config: { ...CLAUDE_CONFIG, agents: { claude: { surface: 'terminal', model: 'opus' } } } });
  try {
    const fake = fakeRunner({ 'agent launch': TERMINAL_LAUNCH, 'terminal wait': READY_WAIT, 'worker-start': attached('term-9'), 'terminal rename': envelope({ renamed: true }) });
    assert.equal(orcaStep(terminal, PHASE_1_START, { runner: fake.runner }).ok, true);
    assert.deepEqual(fake.orca()[0], ['agent', 'launch', '--agent', 'claude', '--model', 'opus', '--worktree', 'current', '--surface', 'terminal', '--json']);
    const flagged = fake.orca().slice(1).filter((args) => args.includes('--model') || args.includes('--effort'));
    assert.deepEqual(flagged, []);
  } finally {
    removeFixture(terminal);
  }
});

test('command path: a project command starts with no --model and no --effort argument, in any call, and an agent that holds a command line ignores a model key it cannot hold', { skip: NO_GIT }, () => {
  const root = makeProject({ config: { ...CLAUDE_CONFIG, agents: { claude: { command: 'claude --model opus' } } } });
  try {
    const tab = envelope({ terminal: { handle: 'term-7', title: null }, wait: { satisfied: true } });
    const fake = fakeRunner({ terminal: tab, 'worker-start': envelope({ runId: 'run-7', taskId: 'task-7', dispatchId: 'disp-7', state: 'ready' }) });
    const { json } = startPhase1(root, fake);
    assert.equal(json.ok, true);
    assert.deepEqual(fake.orca(), [
      ['terminal', 'create', '--worktree', 'current', '--command', 'claude --model opus', '--json'],
      ['terminal', 'wait', '--terminal', 'term-7', '--for', 'tui-idle', '--timeout-ms', '60000', '--json'],
      ['orchestration', 'worker-start', '--spec-file', spec1(root), '--task-title', TITLE_1, '--terminal', 'term-7', '--worktree', 'current', '--json'],
      ['terminal', 'rename', '--terminal', 'term-7', '--title', TITLE_1, '--json'],
    ]);
    assert.deepEqual(fake.orca().flat().filter((word) => word === '--model' || word === '--effort'), []);
  } finally {
    removeFixture(root);
  }
  // A model next to a command line is refused by the schema, so no start runs it.
  const refused = makeProject({ config: { ...CLAUDE_CONFIG, agents: { claude: { command: 'claude-work', model: 'opus' } } } });
  try {
    const fake = fakeRunner({ status: RUNNING });
    const json = orcaStep(refused, PHASE_1_START, { runner: fake.runner });
    assert.equal(json.ok, false);
    assert.deepEqual(fake.orca().filter((args) => args[0] !== 'status'), []);
  } finally {
    removeFixture(refused);
  }
});

/**
 * A fake runner for the lane starts of an epic: it makes each worktree with real git, and answers the tab calls.
 *
 * @param {string} root
 * @param {string} wtRoot
 * @param {Record<string, any>} [answers]
 */
function laneRunner(root, wtRoot, answers = {}) {
  return fakeRunner({
    status: RUNNING,
    worktree: (args) => {
      const name = args[args.indexOf('--name') + 1];
      const tree = path.join(wtRoot, name);
      gitIn(root, ['worktree', 'add', '-q', '-b', `orca/${name}`, tree, args[args.indexOf('--base-branch') + 1]]);
      return envelope({ worktree: { id: `repo-1::${tree}`, path: tree } });
    },
    ...answers,
  });
}

test('new lane: an OpenCode agent with a model makes its worktree first, then runs worker-start --worktree path:<new> --agent opencode --model, and another harness keeps new-child', { skip: NO_GIT }, () => {
  const ocConfig = {
    version: 1,
    orchestration: { stages: { implement: 'oc-opus', docs: 'oc-opus', review: false } },
    agents: { 'oc-opus': { harness: 'opencode', model: 'anthropic/claude-opus-4', effort: 'high' } },
  };
  let root = makeEpicProject({ config: ocConfig, lanes: true });
  let wtRoot = `${root}-wt`;
  try {
    const opencodeDir = path.join(root, '.opencode');
    fs.mkdirSync(opencodeDir, { recursive: true });
    fs.writeFileSync(path.join(opencodeDir, '.beast-mode-manifest.json'), '{}\n');
    gitIn(root, ['add', '-A']);
    gitIn(root, ['commit', '-q', '-m', 'opencode']);
    const fake = laneRunner(root, wtRoot, { 'worker-start': envelope({ runId: 'run-1', taskId: 'task-1', dispatchId: 'disp-1', state: 'ready', terminal: 'term-3' }), terminal: envelope({ renamed: true }) });
    const step = (/** @type {string[]} */ args) => orcaStep(root, args, { runner: fake.runner });
    const fresh = step(['next', '--epic', 'editor', '--fresh']);
    assert.equal(fresh.action, 'branch', JSON.stringify(fresh));
    assert.equal(step(['branch', '--epic', 'editor']).ok, true);
    const next = step(['next', '--epic', 'editor']);
    assert.deepEqual([next.action, next.feature, next.placement, next.path, next.agent], ['start', 'editor/base', 'new-child', 'agent', 'oc-opus']);
    const before = fake.orca().length;
    const json = step(['start', '--feature', 'editor/base', '--epic', 'editor', '--stage', 'phase', '--phase', '1']);
    const tree = path.join(wtRoot, 'base');
    const selector = `path:${tree}`;
    const spec = path.join(tree, '.beast-mode', 'briefs', 'editor', 'base', 'orca-phase-1.md');
    const title = taskTitleOf({ feature: 'editor/base', stage: 'phase', phase: 1 });
    assert.deepEqual(fake.orca().slice(before, before + 2), [
      ['worktree', 'create', '--name', 'base', '--parent-worktree', 'active', '--base-branch', 'epic/editor', '--json'],
      ['orchestration', 'worker-start', '--spec-file', spec, '--task-title', title, '--worktree', selector, '--agent', 'opencode', '--model', 'anthropic/claude-opus-4', '--effort', 'high', ...MODEL_WORKER_TAIL],
    ]);
    assert.equal(fake.orca().slice(before).some((args) => args.includes('new-child')), false, 'no new-child start for an OpenCode model');
    assert.deepEqual([json.ok, json.placement, json.worktree, json.path, json.harness, json.agent], [true, 'new-child', tree, 'agent', 'opencode', 'oc-opus']);
    const active = readRecord(tree, 'editor/base').record?.active ?? {};
    assert.deepEqual([active.worktree, active.placement, active.harness, 'path' in active], [tree, 'new-child', 'opencode', false]);
    assert.ok(json.say.endsWith(`in the new worktree ${tree}, on ${json.branch}.`), json.say);
  } finally {
    removeFixture(root);
    fs.rmSync(wtRoot, { recursive: true, force: true });
  }
  // A claude model on a new lane keeps worker-start --worktree new-child, with the model.
  root = makeEpicProject({ config: { ...ocConfig, orchestration: { stages: { implement: 'claude-opus', docs: 'claude-opus', review: false } }, agents: { 'claude-opus': { harness: 'claude', model: 'opus' } } }, lanes: true });
  wtRoot = `${root}-wt`;
  try {
    const fake = laneRunner(root, wtRoot, {
      'worker-start': (args) => {
        const name = args[args.indexOf('--name') + 1];
        const tree = path.join(wtRoot, name);
        gitIn(root, ['worktree', 'add', '-q', '-b', `orca/${name}`, tree, args[args.indexOf('--base-branch') + 1]]);
        return envelope({ runId: 'run-1', taskId: 'task-1', dispatchId: 'disp-1', state: 'ready', terminal: 'term-3', worktree: { id: `repo-1::${tree}`, path: tree } });
      },
      terminal: envelope({ renamed: true }),
    });
    const step = (/** @type {string[]} */ args) => orcaStep(root, args, { runner: fake.runner });
    step(['next', '--epic', 'editor', '--fresh']);
    step(['branch', '--epic', 'editor']);
    const before = fake.orca().length;
    const json = step(['start', '--feature', 'editor/base', '--epic', 'editor', '--stage', 'phase', '--phase', '1']);
    const spec = path.join(root, '.beast-mode', 'briefs', 'editor', 'base', 'orca-phase-1.md');
    const title = taskTitleOf({ feature: 'editor/base', stage: 'phase', phase: 1 });
    assert.deepEqual(fake.orca().slice(before, before + 1), [
      ['orchestration', 'worker-start', '--spec-file', spec, '--task-title', title, '--worktree', 'new-child', '--name', 'base', '--base-branch', 'epic/editor', '--agent', 'claude', '--model', 'opus', ...MODEL_WORKER_TAIL],
    ]);
    assert.equal(json.ok, true, JSON.stringify(json));
  } finally {
    removeFixture(root);
    fs.rmSync(wtRoot, { recursive: true, force: true });
  }
});

test('new lane: a failed start of an OpenCode agent with a model, in its new worktree, names the model key', { skip: NO_GIT }, () => {
  const ocConfig = {
    version: 1,
    orchestration: { stages: { implement: 'oc-opus', docs: 'oc-opus', review: false } },
    agents: { 'oc-opus': { harness: 'opencode', model: 'anthropic/claude-opus-4' } },
  };
  const root = makeEpicProject({ config: ocConfig, lanes: true });
  const wtRoot = `${root}-wt`;
  try {
    fs.mkdirSync(path.join(root, '.opencode'), { recursive: true });
    fs.writeFileSync(path.join(root, '.opencode', '.beast-mode-manifest.json'), '{}\n');
    gitIn(root, ['add', '-A']);
    gitIn(root, ['commit', '-q', '-m', 'opencode']);
    const refused = failedAnswer('worker_start_failed', undefined, { taskId: 'task-1', dispatchId: 'disp-1', failedStage: 'admission' });
    const fake = laneRunner(root, wtRoot, { 'worker-start': refused });
    const step = (/** @type {string[]} */ args) => orcaStep(root, args, { runner: fake.runner });
    step(['next', '--epic', 'editor', '--fresh']);
    step(['branch', '--epic', 'editor']);
    const json = step(['start', '--feature', 'editor/base', '--epic', 'editor', '--stage', 'phase', '--phase', '1']);
    assert.deepEqual([json.ok, json.code], [false, 'start-failed']);
    assert.ok(json.say.endsWith('change the "model" key of "agents.oc-opus" in .beast-mode/orca.json.'), json.say);
    const tree = path.join(wtRoot, 'base');
    const failed = readRecord(tree, 'editor/base').record?.failedStart ?? {};
    assert.deepEqual([failed.code, failed.taskId, failed.dispatchId], ['worker_start_failed', 'task-1', 'disp-1']);
  } finally {
    removeFixture(root);
    fs.rmSync(wtRoot, { recursive: true, force: true });
  }
});

/**
 * Run `detect` with a fake `status` call and a PATH of fake agent commands.
 *
 * @param {string} root
 * @param {string} bin
 * @returns {Record<string, any>}
 */
function detectModelFacts(root, bin) {
  /** @type {import('../lib/orca/exec.js').Runner} */
  const runner = (command, args) => {
    assert.equal(command, FAKE_ORCA);
    assert.deepEqual(args, ['status', '--json']);
    return RUNNING;
  };
  const env = { PATH: bin, ORCA_CLI_COMMAND: FAKE_ORCA, HOME, XDG_CONFIG_HOME: path.join(HOME, '.config'), ORCA_USER_DATA_PATH: path.join(HOME, 'orca-user-data') };
  return detect({ runner, orca: FAKE_ORCA, projectRoot: root, env, platform: 'linux' });
}

test('detect: a dsh agent with a model that the Orca setting opens as a terminal gets the chat hint, and a dsh chat gets none', () => {
  const root = createTempProjectRoot();
  const bin = createTempProjectRoot();
  const userData = createTempProjectRoot();
  try {
    installHarnesses(root, {
      version: 1,
      agents: {
        dsh: { model: 'qwen-token-plan/qwen4-max' },
        'dsh-flash': { harness: 'dsh', surface: 'chat', model: 'qwen-token-plan/qwen3.8-flash' },
      },
    });
    for (const name of ['claude', 'dsh', 'dsh-tui']) {
      fs.writeFileSync(path.join(bin, name), '#!/bin/sh\nexit 0\n');
      fs.chmodSync(path.join(bin, name), 0o755);
    }
    fs.mkdirSync(path.join(userData, 'profiles', 'p1'), { recursive: true });
    fs.writeFileSync(path.join(userData, 'orca-profile-index.json'), JSON.stringify({ activeProfileId: 'p1', profiles: [{ id: 'p1' }] }));
    fs.writeFileSync(path.join(userData, 'profiles', 'p1', 'orca-data.json'), JSON.stringify({ settings: { nativeChatProviders: { dsh: false } } }));
    /** @type {import('../lib/orca/exec.js').Runner} */
    const runner = () => RUNNING;
    const env = { PATH: bin, ORCA_CLI_COMMAND: FAKE_ORCA, HOME, XDG_CONFIG_HOME: path.join(HOME, '.config'), ORCA_USER_DATA_PATH: userData };
    const facts = detect({ runner, orca: FAKE_ORCA, projectRoot: root, env, platform: 'linux' });
    const dsh = facts.harnesses.find((/** @type {any} */ entry) => entry.id === 'dsh');
    assert.deepEqual([dsh.surface, dsh.surfaceFrom, dsh.model], ['terminal', 'orca-setting', 'qwen-token-plan/qwen4-max']);
    assert.ok(
      typeof dsh.hint === 'string' &&
        dsh.hint.includes('names the model "qwen-token-plan/qwen4-max", and the Orca setting opens dsh as a terminal') &&
        dsh.hint.includes('set "surface": "chat" on this agent'),
      dsh.hint
    );
    const flash = facts.variants.find((/** @type {any} */ entry) => entry.name === 'dsh-flash');
    assert.equal(flash.hint, undefined);
  } finally {
    removeFixture(root);
    removeFixture(bin);
    removeFixture(userData);
  }
});

test('detect: each harness and variant names model and effort, and a surface key of orca.json comes first with surfaceFrom orca.json', () => {
  const root = createTempProjectRoot();
  const bin = createTempProjectRoot();
  try {
    installHarnesses(root, {
      version: 1,
      agents: {
        claude: { surface: 'chat' },
        dsh: { command: 'dsh --profile mine', surface: 'terminal' },
        'claude-opus': { harness: 'claude', model: 'opus', effort: 'high' },
        'claude-model': { harness: 'claude', model: 'haiku', surface: 'terminal' },
        'dsh-chat': { harness: 'dsh', surface: 'chat' },
        'claude-cli': { harness: 'claude', args: ['--fast'] },
        'claude-follow': { harness: 'claude', model: 'opus', surface: 'orca' },
        'dsh-max': { harness: 'dsh', surface: 'chat', model: 'qwen-token-plan/qwen4-max', effort: 'high' },
      },
    });
    for (const name of ['claude', 'dsh', 'dsh-tui']) {
      fs.writeFileSync(path.join(bin, name), '#!/bin/sh\nexit 0\n');
      fs.chmodSync(path.join(bin, name), 0o755);
    }
    const facts = detectModelFacts(root, bin);
    const pick = (/** @type {any[]} */ list, /** @type {string} */ key, /** @type {string} */ value) => list.find((entry) => entry[key] === value);
    const shape = (/** @type {any} */ entry) => [entry.surface, entry.surfaceFrom, entry.chat, entry.model, entry.effort];
    // A built-in id: the surface key comes first, and a command line still decides for dsh.
    assert.deepEqual(shape(pick(facts.harnesses, 'id', 'claude')), ['chat', 'orca.json', true, null, null]);
    assert.deepEqual(shape(pick(facts.harnesses, 'id', 'dsh')), ['terminal', 'command', false, null, null]);
    // A variant.
    assert.deepEqual(shape(pick(facts.variants, 'name', 'claude-opus')), ['unknown', 'unknown', true, 'opus', 'high']);
    assert.deepEqual(shape(pick(facts.variants, 'name', 'claude-model')), ['terminal', 'orca.json', true, 'haiku', null]);
    assert.deepEqual(shape(pick(facts.variants, 'name', 'dsh-chat')), ['chat', 'orca.json', true, null, null]);
    assert.deepEqual(shape(pick(facts.variants, 'name', 'claude-cli')), ['terminal', 'command', false, null, null]);
    assert.deepEqual(shape(pick(facts.variants, 'name', 'claude-follow')), ['unknown', 'unknown', true, 'opus', null], 'surface orca follows the Orca setting');
    assert.deepEqual(shape(pick(facts.variants, 'name', 'dsh-max')), ['chat', 'orca.json', true, 'qwen-token-plan/qwen4-max', 'high']);
    assert.equal(pick(facts.variants, 'name', 'dsh-max').hint, undefined, 'a dsh chat with a model has no hint');
    // A dsh variant whose surface is chat makes the dsh chat facts ask for the acp profile.
    assert.notEqual(facts.dshChat, null);
    for (const entry of [...facts.harnesses, ...facts.variants]) {
      assert.ok('model' in entry && 'effort' in entry, JSON.stringify(entry));
    }
  } finally {
    removeFixture(root);
    removeFixture(bin);
  }
});

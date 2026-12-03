// installer/test/orca-variants.test.js
//
// The agent variants of `.beast-mode/orca.json` and the `implementAdvanced`
// stage: the shared table of the agent rules (fixtures/agent-variants.json,
// which orca/src/launch/rules.test.ts runs through the launch rules too), the
// stage and step references, the effective launch command, the agent tier of
// a phase, the routing of a phase and its fix and verify tabs, the review in
// the last phase tab, the harness rules of a variant tab (the child wait, the
// dsh Enter loop, `--agent`), the dsh home of a variant, and `/orca-setup`.
// No test starts a real Orca CLI: every Orca call reaches a fake runner. Git
// runs for real, in temporary repositories only.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { adapters } from '../adapters/index.js';
import { findPluginRoot } from '../lib/source.js';
import {
  ADVANCED_TIER,
  AGENT_IDS,
  HARNESS_BINARIES,
  agentLaunch,
  checkFeaturePath,
  harnessOfTab,
  isAdvancedPhase,
  isCommandWord,
  newRecord,
  parseAdvancedPhases,
  parseOrcaConfig,
  parseTasks,
  phaseAgentOf,
  readFeatureDocs,
  readRecord,
  resolveOrchestration,
} from '../lib/orca/read.js';
import {
  childWaitSay,
  decideFeature,
  harnessOf,
  lastPhaseAgentOf,
  projectCommandOf,
  reviewPlacement,
  wantsChildFact,
  wantsPendingMail,
} from '../lib/orca/decide.js';
import { resolveDshHome } from '../lib/orca/dsh.js';
import { agentCommand, detect, suggestStages, writeOrchestration } from '../lib/orca/setup.js';
import { defaultRunner } from '../lib/orca/exec.js';
import { runOrca } from '../lib/orca/steps.js';
import { createTempProjectRoot, removeFixture } from './helpers.js';

const PLUGIN_ROOT = findPluginRoot(import.meta.dirname);
const NODE = '/usr/bin/node';
const FAKE_ORCA = 'fake-orca';
const NOW = new Date('2026-11-18T07:10:00.000Z');
const SHARED = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'agent-variants.json'), 'utf8'));

/** The motivating file of the feature: dsh with a project command, claude with opus and with fable. */
const VARIANTS = {
  version: 1,
  agents: {
    dsh: { command: 'dsh-personal' },
    'claude-opus': { harness: 'claude', args: ['--model', 'opus'] },
    'claude-fable': { harness: 'claude', args: ['--model', 'claude-fable-5-2'] },
  },
  orchestration: {
    stages: { plan: 'claude', implement: 'dsh', implementAdvanced: 'claude-opus', review: 'claude-fable' },
    steps: [{ after: 'feature', command: '/review-ux {feature}', agent: 'claude-fable' }],
  },
};

// ---------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------

/**
 * @param {number} number
 * @param {{ done?: number, open?: number }} [opts]
 * @returns {string} One `## Phase <n>` section of a tasks.md text.
 */
function phaseText(number, { done = 0, open = 0 } = {}) {
  const lines = [`## Phase ${number}: Slice ${number} (${done}/${done + open} complete)`, ''];
  for (let i = 1; i <= done; i += 1) lines.push(`- [x] **Task ${number}.${i}** done`);
  for (let i = 1; i <= open; i += 1) lines.push(`- [ ] **Task ${number}.${done + i}** open`);
  lines.push('');
  return lines.join('\n');
}

/**
 * @param {...string} phases
 * @returns {string}
 */
function tasksDoc(...phases) {
  return ['# Demo - Task Checklist', '', ...phases].join('\n');
}

/**
 * @param {number[]} advanced The phases that the plan flags for an advanced dev agent.
 * @param {number} [count] The phases of the plan.
 * @returns {string} An implementation.md text in the form of the template.
 */
function planDoc(advanced, count = 2) {
  const lines = ['# Demo - Implementation Plan', '', '## Implementation Phases', ''];
  for (let n = 1; n <= count; n += 1) {
    lines.push(`### Phase ${n}: Slice ${n}`, '**Goal:** a path', '');
    lines.push(advanced.includes(n) ? '**Agent tier: ADVANCED** (`tooling-dev-advanced`)' : '**Agent tier: STANDARD** (`tooling-dev`)', '', '---', '');
  }
  lines.push('## Key Technical Decisions', '', 'Nothing here flags a phase. **Agent tier: ADVANCED**', '');
  return lines.join('\n');
}

/**
 * A fact set where every check passes, on the motivating file: an Orca tab,
 * every harness installed, the run branch, no record, and the phases given.
 *
 * @param {Record<string, any>} [patch] Top-level keys replace. `flags`, `git`, and `docs` merge one level.
 * @returns {any}
 */
function facts(patch = {}) {
  const base = {
    feature: 'demo',
    flags: { fresh: false, wake: null, dispatch: null, stop: false, acceptDirty: false },
    terminalHandle: 'term-1',
    config: parseOrcaConfig(JSON.stringify(VARIANTS)),
    harnesses: ['claude', 'dsh', 'antigravity'],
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
      tasks: parseTasks(tasksDoc(phaseText(1, { open: 2 }), phaseText(2, { open: 1 }))),
      tasksError: null,
      advancedPhases: [2],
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
  };
  const out = { ...base, ...patch };
  for (const key of ['flags', 'git', 'docs']) {
    if (patch[key]) out[key] = { ...base[key], ...patch[key] };
  }
  return out;
}

/**
 * @param {Record<string, any>} [config] Replaces the motivating file.
 * @returns {import('../lib/orca/read.js').OrcaConfigRead}
 */
function configOf(config) {
  const read = parseOrcaConfig(JSON.stringify(config));
  assert.equal(read.state, 'valid', JSON.stringify(read));
  return read;
}

/**
 * @param {Record<string, any>} [active]
 * @returns {{ record: Record<string, any>, note: null }}
 */
function recordWith(active = {}) {
  return {
    record: {
      ...newRecord('demo'),
      active: {
        stage: 'phase',
        phase: 1,
        step: null,
        round: 0,
        agent: 'dsh',
        placement: 'current',
        dispatchId: 'disp-1',
        taskId: 'task-1',
        runId: 'run-1',
        startedAt: '2026-11-18T07:10:00.000Z',
        sendBacks: 0,
        escalations: 0,
        ...active,
      },
    },
    note: null,
  };
}

/**
 * @param {Record<string, string | undefined>} [extra]
 * @returns {Record<string, string | undefined>}
 */
function testEnv(extra = {}) {
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CEILING_DIRECTORIES: os.tmpdir(),
    ORCA_TERMINAL_HANDLE: 'term-test',
    ORCA_CLI_COMMAND: FAKE_ORCA,
    WSL_DISTRO_NAME: '',
    ...extra,
  };
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_COMMON_DIR']) delete env[key];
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
 * A temporary project on its run branch `feat/demo`: every harness installed,
 * the given orca.json, and one feature with the given plan and task list.
 *
 * @param {{ config?: Record<string, any>, plan?: string, tasks?: string }} [opts]
 * @returns {string}
 */
function makeProject({ config = VARIANTS, plan = planDoc([2]), tasks = tasksDoc(phaseText(1, { open: 2 }), phaseText(2, { open: 1 })) } = {}) {
  const root = createTempProjectRoot();
  for (const id of AGENT_IDS) {
    const dir = path.join(root, ...adapters[id].harnessRoot.split('/'));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '.beast-mode-manifest.json'), '{}\n');
  }
  fs.mkdirSync(path.join(root, '.beast-mode'), { recursive: true });
  fs.writeFileSync(path.join(root, '.beast-mode', 'orca.json'), `${JSON.stringify(config, null, 2)}\n`);
  const feature = path.join(root, 'docs', 'features', 'demo');
  fs.mkdirSync(feature, { recursive: true });
  fs.writeFileSync(path.join(feature, 'implementation.md'), plan);
  fs.writeFileSync(path.join(feature, 'tasks.md'), tasks);
  gitIn(root, ['init', '-q']);
  gitIn(root, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
  gitIn(root, ['config', 'user.name', 'Orca Test']);
  gitIn(root, ['config', 'user.email', 'orca-test@example.invalid']);
  gitIn(root, ['config', 'commit.gpgsign', 'false']);
  gitIn(root, ['add', '-A']);
  gitIn(root, ['commit', '-q', '-m', 'init']);
  gitIn(root, ['switch', '-q', '-c', 'feat/demo']);
  return root;
}

/**
 * @param {unknown} result
 * @returns {import('../lib/orca/steps.js').RunResult}
 */
function envelope(result) {
  return { status: 0, signal: null, stdout: `${JSON.stringify({ ok: true, result })}\n`, stderr: '', error: null };
}

/**
 * A runner that answers each Orca call by its verb (`worker-start`, or the
 * first two words of a `terminal` call), runs git for real, and records every
 * Orca call. `worker-show` answers from `shows`, one per read; the last repeats.
 *
 * @param {Record<string, import('../lib/orca/steps.js').RunResult>} answers
 * @param {import('../lib/orca/steps.js').RunResult[]} [shows]
 */
function fakeRunner(answers, shows = []) {
  /** @type {string[][]} */
  const orca = [];
  const queue = [...shows];
  /** @type {import('../lib/orca/steps.js').Runner} */
  const runner = (command, args, options) => {
    if (command === 'git') return defaultRunner(command, args, options);
    assert.equal(command, FAKE_ORCA, `the runner got the unexpected command ${command}`);
    orca.push([...args]);
    const key = args[0] === 'orchestration' ? args[1] : args[0] === 'terminal' ? `${args[0]} ${args[1]}` : args[0];
    if (key === 'worker-show') {
      assert.ok(queue.length > 0, `no worker-show answer for: ${args.join(' ')}`);
      return /** @type {import('../lib/orca/steps.js').RunResult} */ (queue.length > 1 ? queue.shift() : queue[0]);
    }
    if (key === 'terminal rename' && !answers[key]) return envelope({ terminal: args[3], title: args[5] });
    assert.ok(answers[key], `no fake Orca answer for: ${args.join(' ')}`);
    return answers[key];
  };
  return { runner, orca };
}

/**
 * Run one step and parse its one JSON object.
 *
 * @param {string} root
 * @param {string[]} args
 * @param {import('../lib/orca/steps.js').Runner} runner
 * @returns {Record<string, any>}
 */
function orcaStep(root, args, runner) {
  let out = '';
  const stdout = /** @type {any} */ ({ write: (chunk) => ((out += chunk), true) });
  runOrca([...args, '--project', root], {
    stdout,
    cwd: root,
    pluginRoot: PLUGIN_ROOT,
    env: testEnv(),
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

/**
 * @param {string[]} names
 * @returns {string} A folder of runnable stand-ins, one per name.
 */
function makeBin(names) {
  const bin = createTempProjectRoot();
  for (const name of names) {
    const file = path.join(bin, name);
    fs.writeFileSync(file, '#!/bin/sh\nexit 0\n');
    fs.chmodSync(file, 0o755);
  }
  return bin;
}

const TERMINAL_7 = envelope({ terminal: { handle: 'term-7', worktreeId: 'repo-1::/tmp/demo', title: null } });
const IDLE_7 = envelope({ wait: { handle: 'term-7', condition: 'tui-idle', satisfied: true, status: 'running', exitCode: null } });
const STARTED_7 = envelope({ runId: 'run-7', taskId: 'task-7', dispatchId: 'disp-7', state: 'ready' });
const RECEIPT_1 = envelope({ runId: 'run-1', taskId: 'task-1', dispatchId: 'disp-1', state: 'ready', terminal: 'term-1' });

// ---------------------------------------------------------------------------
// The shared table: one answer for the installer reader and the launch rules
// ---------------------------------------------------------------------------

for (const row of SHARED.schema) {
  test(`shared agent rules: ${row.name}`, () => {
    const read = parseOrcaConfig(row.text);
    if (row.problems.length === 0) {
      assert.equal(read.state, 'valid', JSON.stringify(read));
    } else {
      assert.deepEqual(read, { state: 'invalid', problems: row.problems });
    }
  });
}

for (const row of SHARED.launches) {
  test(`shared agent launch: ${row.name}`, () => {
    assert.deepEqual(agentLaunch(JSON.parse(row.text), row.agent), row.launch);
  });
}

test('the shared table covers every agent code of both validators', () => {
  const codes = new Set(SHARED.schema.flatMap((row) => row.problems.map((problem) => problem.code)));
  for (const code of ['agents-too-many', 'agent-name', 'agent-not-object', 'agent-harness', 'agent-env', 'agent-args', 'agent-command']) {
    assert.ok(codes.has(code), `the shared table holds a row of ${code}`);
  }
});

// ---------------------------------------------------------------------------
// The installer half of the schema: stage and step references
// ---------------------------------------------------------------------------

test('variants: the motivating file is valid, and every stage resolves to the name it names', () => {
  const read = parseOrcaConfig(JSON.stringify(VARIANTS));
  assert.equal(read.state, 'valid', JSON.stringify(read));
  assert.deepEqual(read.orchestration.stages, {
    plan: 'claude',
    implement: 'dsh',
    implementAdvanced: 'claude-opus',
    verify: 'dsh',
    review: 'claude-fable',
    docs: 'dsh',
  });
  assert.deepEqual(read.orchestration.steps, VARIANTS.orchestration.steps);
});

test('variants: a stage or a step that names an undefined agent answers stage-agent or step-agent', () => {
  const cases = [
    [{ stages: { implementAdvanced: 'claude-opus' } }, 'stage-agent', '$.orchestration.stages.implementAdvanced'],
    [{ stages: { review: 'constructor' } }, 'stage-agent', '$.orchestration.stages.review'],
    [{ stages: { plan: 'Claude' } }, 'stage-agent', '$.orchestration.stages.plan'],
    [{ steps: [{ after: 'feature', command: '/review-ux {feature}', agent: 'claude-fable' }] }, 'step-agent', '$.orchestration.steps[0].agent'],
  ];
  for (const [orchestration, code, at] of cases) {
    const read = parseOrcaConfig(JSON.stringify({ version: 1, agents: { dsh: { command: 'dsh-personal' } }, orchestration }));
    assert.deepEqual(read, { state: 'invalid', problems: [{ code, at }] }, JSON.stringify(orchestration));
  }
  // A name that agents defines is valid in every stage and step.
  const ok = parseOrcaConfig(JSON.stringify({ version: 1, agents: { fast: { harness: 'dsh', args: ['--fast'] } }, orchestration: { stages: { plan: 'fast', implement: 'fast', implementAdvanced: 'fast', verify: 'fast', review: 'fast', docs: 'fast' }, steps: [{ after: 'phase', command: '/x {phase}', agent: 'fast' }] } }));
  assert.equal(ok.state, 'valid', JSON.stringify(ok));
});

test('variants: a stage that names a broken variant entry gets no second problem', () => {
  const read = parseOrcaConfig(JSON.stringify({ version: 1, agents: { fast: { command: 'claude' } }, orchestration: { stages: { implement: 'fast' } } }));
  assert.deepEqual(read, { state: 'invalid', problems: [{ code: 'agent-harness', at: '$.agents.fast.harness' }] });
});

test('variants: implementAdvanced defaults to implement, and a raw object with no config takes built-in ids only', () => {
  assert.equal(parseOrcaConfig('{"version":1,"orchestration":{"stages":{"implement":"claude"}}}').orchestration.stages.implementAdvanced, 'claude');
  assert.equal(parseOrcaConfig('{"version":1,"orchestration":{}}').orchestration.stages.implementAdvanced, 'dsh');
  // resolveOrchestration with no config: a variant name falls back to its default.
  assert.deepEqual(resolveOrchestration(VARIANTS.orchestration).stages, {
    plan: 'claude',
    implement: 'dsh',
    implementAdvanced: 'dsh',
    verify: 'dsh',
    review: 'claude',
    docs: 'dsh',
  });
  assert.equal(resolveOrchestration(VARIANTS.orchestration, VARIANTS).stages.implementAdvanced, 'claude-opus');
});

test('variants: the command word takes "," anywhere and "=" in a flag word only', () => {
  for (const word of ['opus', '--model=opus', '-p=1', '--tools=Read,Write', 'a,b', '~/bin/x', 'x:y@z+1']) assert.equal(isCommandWord(word), true, word);
  for (const word of ['', 'MODEL=opus', 'a=b', 'x;y', 'a b', '$HOME', '`x`', "'x'", '"x"', 7, null]) assert.equal(isCommandWord(word), false, String(word));
  assert.deepEqual(HARNESS_BINARIES, { claude: 'claude', dsh: 'dsh', antigravity: 'agy', opencode: 'opencode' });
});

// ---------------------------------------------------------------------------
// The agent tier of a phase
// ---------------------------------------------------------------------------

test('agent tier: parseAdvancedPhases reads each form of the tier line, and a STANDARD tier never flags', () => {
  const text = [
    '# Demo - Implementation Plan',
    '',
    '## Implementation Phases',
    '',
    '### Phase 1: Bold with the colon inside',
    '**Agent tier: ADVANCED (`tooling-dev-advanced`).** The decision function.',
    '',
    '### Phase 2: Standard with an escalation note',
    '**Agent tier: STANDARD (`tooling-dev`).** Escalate to `tooling-dev-advanced` on a failure.',
    '',
    '### Phase 3: Bold with the colon outside',
    '**Agent tier:** ADVANCED (opus): `tooling-dev-advanced` for group A.',
    '',
    '### Phase 4: The new line of the solution architect',
    '#### Group A',
    '**Agent tier: ADVANCED**',
    '',
    '### Phase 5: No tier line',
    'Nothing.',
    '',
    '## Key Technical Decisions',
    '',
    '**Agent tier: ADVANCED** in a decision flags no phase.',
    '',
    '```',
    '### Phase 6: Inside a fence',
    '**Agent tier: ADVANCED**',
    '```',
  ].join('\n');
  assert.deepEqual(parseAdvancedPhases(text), [1, 3, 4]);
  assert.deepEqual(parseAdvancedPhases('## Phase 0: Base\n**Agent tier: advanced**\n\n## Phase 1: Next\nplain\n'), [0], 'a ## phase and a lower-case tier');
  assert.deepEqual(parseAdvancedPhases('### Phase 2: A\n## Phase 2: Again\n**Agent tier: ADVANCED**\n'), [2], 'each number once');
  assert.deepEqual(parseAdvancedPhases(null), []);
  assert.deepEqual(parseAdvancedPhases(planDoc([2], 3)), [2]);
  assert.equal(ADVANCED_TIER.test('**Agent tier: STANDARD**'), false);
});

test('agent tier: readFeatureDocs reads the flagged phases of implementation.md, and phaseAgentOf routes them', () => {
  const root = makeProject({ plan: planDoc([2]) });
  try {
    const docs = readFeatureDocs(root, checkFeaturePath('demo'));
    assert.deepEqual(docs.advancedPhases, [2]);
    assert.equal(isAdvancedPhase(docs, 2), true);
    assert.equal(isAdvancedPhase(docs, 1), false);
    const { stages } = parseOrcaConfig(JSON.stringify(VARIANTS)).orchestration;
    assert.equal(phaseAgentOf(stages, docs, 1), 'dsh');
    assert.equal(phaseAgentOf(stages, docs, 2), 'claude-opus');
    // A stages object of an earlier shape builds every phase on implement.
    assert.equal(phaseAgentOf({ implement: 'dsh' }, docs, 2), 'dsh');
    // No plan flags no phase.
    fs.rmSync(path.join(root, 'docs', 'features', 'demo', 'implementation.md'));
    assert.deepEqual(readFeatureDocs(root, checkFeaturePath('demo')).advancedPhases, []);
  } finally {
    removeFixture(root);
  }
});

// ---------------------------------------------------------------------------
// The routing of `next`
// ---------------------------------------------------------------------------

test('routing: a standard phase starts on implement, an advanced phase on implementAdvanced with its launch command', () => {
  const first = decideFeature(facts());
  assert.deepEqual(
    [first.action, first.stage, first.phase, first.agent, first.harness, first.path, first.command],
    ['start', 'phase', 1, 'dsh', 'dsh', 'command', 'dsh-personal']
  );
  assert.equal(first.say, 'Start the Phase 1 tab of demo on dsh with the project command "dsh-personal".');

  const second = decideFeature(facts({ docs: { tasks: parseTasks(tasksDoc(phaseText(1, { done: 2 }), phaseText(2, { open: 1 }))), phaseVerdicts: { 1: { verdict: 'PASS', evidence: '', demo: null } } }, git: { subjects: ['feat: demo phase 1'] } }));
  assert.deepEqual(
    [second.action, second.stage, second.phase, second.agent, second.harness, second.path, second.command],
    ['start', 'phase', 2, 'claude-opus', 'claude', 'command', 'claude --model opus']
  );
  assert.equal(second.say, 'Start the Phase 2 tab of demo on claude-opus with the project command "claude --model opus" (an advanced phase).');
  assert.deepEqual(second.run, ['start', '--feature', 'demo', '--stage', 'phase', '--phase', '2']);
});

test('routing: a fix tab of an advanced phase runs on implementAdvanced, and verify opens its own tab only when it differs from the phase agent', () => {
  const done = parseTasks(tasksDoc(phaseText(1, { done: 2 }), phaseText(2, { done: 1 })));
  // Phase 1 (dsh) verifies itself: verify is dsh. Phase 2 ran on claude-opus, so a verify tab of dsh checks it.
  const verify = decideFeature(facts({ docs: { tasks: done, phaseVerdicts: { 1: { verdict: 'PASS', evidence: '', demo: null } } }, git: { subjects: ['feat: demo phase 1'] } }));
  assert.deepEqual([verify.action, verify.stage, verify.phase, verify.agent, verify.harness], ['start', 'verify', 2, 'dsh', 'dsh']);

  // A FAIL of the verify tab starts the fix tab on the phase agent.
  const fix = decideFeature(
    facts({
      docs: { tasks: done, phaseVerdicts: { 1: { verdict: 'PASS', evidence: '', demo: null }, 2: { verdict: 'FAIL', evidence: 'a test fails', demo: null } } },
      git: { subjects: ['feat: demo phase 1'] },
    })
  );
  assert.deepEqual([fix.action, fix.stage, fix.phase, fix.round, fix.agent, fix.harness, fix.command], ['start', 'fix', 2, 1, 'claude-opus', 'claude', 'claude --model opus']);
  assert.match(fix.say, /^Start the fix tab of Phase 2 of demo on claude-opus with the project command "claude --model opus", fix round 1\.$/);

  // With verify equal to the advanced agent, the advanced phase verifies itself, and the standard phase gets a verify tab.
  // The verify gate runs for the newest work only, so Phase 2 holds no done task yet.
  const sameAdvanced = configOf({ ...VARIANTS, orchestration: { stages: { ...VARIANTS.orchestration.stages, verify: 'claude-opus' } } });
  const firstDone = parseTasks(tasksDoc(phaseText(1, { done: 2 }), phaseText(2, { open: 1 })));
  const standardVerify = decideFeature(facts({ config: sameAdvanced, docs: { tasks: firstDone } }));
  assert.deepEqual([standardVerify.stage, standardVerify.phase, standardVerify.agent], ['verify', 1, 'claude-opus']);
  const selfVerify = decideFeature(
    facts({ config: sameAdvanced, docs: { tasks: done, phaseVerdicts: { 1: { verdict: 'PASS', evidence: '', demo: null } } }, git: { subjects: ['feat: demo phase 1'] } })
  );
  assert.notEqual(selfVerify.stage, 'verify', 'no verify tab for the phase that ran on the verify agent');
});

test('routing: the review runs in the last phase tab only when its agent equals the agent of that tab', () => {
  const { stages } = configOf({ ...VARIANTS, orchestration: { stages: { implement: 'dsh', implementAdvanced: 'claude-opus', review: 'claude-opus' } } }).orchestration;
  const advancedLast = { tasks: parseTasks(tasksDoc(phaseText(1), phaseText(2))), advancedPhases: [2] };
  const standardLast = { tasks: parseTasks(tasksDoc(phaseText(1), phaseText(2))), advancedPhases: [1] };
  assert.equal(lastPhaseAgentOf(stages, advancedLast), 'claude-opus');
  assert.equal(reviewPlacement(stages, lastPhaseAgentOf(stages, advancedLast)), 'tab');
  assert.equal(reviewPlacement(stages, lastPhaseAgentOf(stages, standardLast)), 'split');
  assert.equal(reviewPlacement(stages), 'split', 'with no last agent, the review compares with implement');
  assert.equal(reviewPlacement({ implement: 'dsh', review: false }), 'off');

  const config = configOf({ ...VARIANTS, orchestration: { stages: { implement: 'dsh', implementAdvanced: 'claude-opus', review: 'claude-opus' } } });
  const last = decideFeature(
    facts({
      config,
      docs: { tasks: parseTasks(tasksDoc(phaseText(1, { done: 2 }), phaseText(2, { open: 1 }))), phaseVerdicts: { 1: { verdict: 'PASS', evidence: '', demo: null } } },
      git: { subjects: ['feat: demo phase 1'] },
    })
  );
  assert.deepEqual([last.stage, last.phase, last.agent], ['phase', 2, 'claude-opus']);
  assert.match(last.say, /, with the cross-phase review\.$/);
});

test('routing: rule F5 checks the harness of a variant, only while an advanced phase has work', () => {
  const missing = decideFeature(facts({ harnesses: ['dsh'] }));
  assert.equal(missing.action, 'stop');
  assert.equal(missing.reason, 'harness-missing');
  assert.ok(missing.detail.includes('stages.implementAdvanced is "claude-opus", on the harness claude.'), JSON.stringify(missing.detail));
  assert.match(missing.fix, /"beast-mode install claude"/);

  // Phase 2 done and committed, review and docs on dsh: no stage of the run uses claude any more.
  const config = configOf({ ...VARIANTS, orchestration: { stages: { plan: 'dsh', implement: 'dsh', implementAdvanced: 'claude-opus', review: 'dsh' } } });
  const after = decideFeature(
    facts({
      config,
      harnesses: ['dsh'],
      docs: {
        tasks: parseTasks(tasksDoc(phaseText(1, { done: 2 }), phaseText(2, { done: 1 }))),
        phaseVerdicts: { 1: { verdict: 'PASS', evidence: '', demo: null }, 2: { verdict: 'PASS', evidence: '', demo: null } },
      },
      git: { subjects: ['feat: demo phase 1', 'feat: demo phase 2'] },
    })
  );
  assert.notEqual(after.reason, 'harness-missing', JSON.stringify(after));
});

// ---------------------------------------------------------------------------
// The harness of a variant tab
// ---------------------------------------------------------------------------

/** A file with a dsh variant and an antigravity variant, so a tab of each harness has a name of its own. */
const HARNESS_FILE = {
  version: 1,
  agents: {
    'dsh-fast': { harness: 'dsh', args: ['--fast'] },
    'agy-pro': { harness: 'antigravity', args: ['--model=pro'] },
    'claude-opus': { harness: 'claude', args: ['--model', 'opus'] },
  },
  orchestration: { stages: { implement: 'dsh-fast' } },
};

test('harness: harnessOfTab reads the recorded harness, else the settings, else a built-in name', () => {
  const config = configOf(HARNESS_FILE);
  const lost = configOf({ version: 1, orchestration: {} });
  assert.equal(harnessOfTab({ agent: 'dsh-fast', harness: 'dsh' }, lost), 'dsh', 'a record whose variant the settings lost keeps its harness');
  assert.equal(harnessOfTab({ agent: 'dsh-fast' }, config), 'dsh', 'a record with no harness resolves its name by the settings');
  assert.equal(harnessOfTab({ agent: 'dsh-fast' }, lost), null, 'no record and no settings: no harness');
  assert.equal(harnessOfTab({ agent: 'antigravity' }, lost), 'antigravity', 'a record of an earlier version names a built-in id');
  assert.equal(harnessOf(config, 'agy-pro'), 'antigravity');
  assert.equal(projectCommandOf(config, 'agy-pro'), 'agy --model=pro');
  assert.equal(projectCommandOf(config, 'nope'), null);
});

test('harness: a dsh-harness variant tab gets the child wait and the mail read, a claude-harness variant tab gets neither', () => {
  const config = configOf(HARNESS_FILE);
  const idle = { state: 'idle' };
  const flags = { fresh: true, wake: null, dispatch: null, stop: false };
  assert.equal(wantsChildFact(flags, { agent: 'dsh-fast', harness: 'dsh' }, idle), true);
  assert.equal(wantsChildFact(flags, { agent: 'dsh-fast' }, idle, config), true, 'no recorded harness: the settings resolve it');
  assert.equal(wantsChildFact(flags, { agent: 'agy-pro', harness: 'antigravity' }, idle), true);
  assert.equal(wantsChildFact(flags, { agent: 'claude-opus', harness: 'claude' }, idle, config), false);
  assert.equal(wantsPendingMail(flags, { agent: 'dsh-fast', harness: 'dsh' }, idle), true);
  assert.equal(wantsPendingMail(flags, { agent: 'claude-opus', harness: 'claude' }, idle, config), false);

  // An idle dsh-fast tab with open work and a subagent that still writes waits on it.
  const waiting = decideFeature(
    facts({
      config,
      flags: { fresh: true },
      orcaStatus: { running: true, detail: [] },
      record: recordWith({ agent: 'dsh-fast', harness: 'dsh' }),
      worker: { state: 'idle', detail: [], child: { active: true, detail: ['dsh: 1 subagent session of the tab wrote in the last 10 minutes.'] } },
    })
  );
  assert.deepEqual([waiting.action, waiting.say], ['wait', childWaitSay('dsh-fast')]);

  // The same tab on a claude variant gets the resume text: its delegate call returns in the same turn.
  const resume = decideFeature(
    facts({
      config,
      flags: { fresh: true },
      orcaStatus: { running: true, detail: [] },
      record: recordWith({ agent: 'claude-opus', harness: 'claude' }),
      worker: { state: 'idle', detail: [], child: { active: true, detail: [] } },
    })
  );
  assert.deepEqual([resume.action, resume.reason], ['send', 'escalation']);
});

test('harness: the start of a variant with args takes the command path with its launch command and records the harness', () => {
  const root = makeProject();
  try {
    // Phase 1 is complete and committed, so the start is Phase 2: the advanced phase, on claude-opus.
    const tasks = tasksDoc(phaseText(1, { done: 2 }), phaseText(2, { open: 1 }));
    fs.writeFileSync(path.join(root, 'docs', 'features', 'demo', 'tasks.md'), tasks);
    const fake = fakeRunner({ 'terminal create': TERMINAL_7, 'terminal wait': IDLE_7, 'worker-start': STARTED_7 });
    const json = orcaStep(root, ['start', '--feature', 'demo', '--stage', 'phase', '--phase', '2'], fake.runner);
    assert.deepEqual(
      [json.ok, json.agent, json.harness, json.path, json.command, 'submit' in json],
      [true, 'claude-opus', 'claude', 'command', 'claude --model opus', false],
      JSON.stringify(json)
    );
    assert.deepEqual(fake.orca[0], ['terminal', 'create', '--worktree', 'current', '--command', 'claude --model opus', '--json']);
    assert.deepEqual(fake.orca.map((args) => args.slice(0, 2)), [['terminal', 'create'], ['terminal', 'wait'], ['orchestration', 'worker-start'], ['terminal', 'rename']]);
    assert.ok(fake.orca.every((args) => !args.includes('--agent')), 'the command path names no agent');
    const { record } = readRecord(root, 'demo');
    assert.deepEqual([record.active.agent, record.active.harness, record.active.path, record.active.command], ['claude-opus', 'claude', 'command', 'claude --model opus']);
  } finally {
    removeFixture(root);
  }
});

test('harness: a variant with no command line takes the agent path of its harness, and a dsh variant gets the Enter loop', () => {
  const config = { version: 1, agents: { alias: { harness: 'dsh' } }, orchestration: { stages: { implement: 'alias' } } };
  const root = makeProject({ config, plan: planDoc([]) });
  try {
    const preTurn = envelope({ dispatchId: 'disp-1', state: 'ready', stage: 'input_accepted', liveness: 'live', activity: 'idle', terminal: 'term-1' });
    const working = envelope({ dispatchId: 'disp-1', state: 'ready', stage: 'input_accepted', liveness: 'live', activity: 'working' });
    const fake = fakeRunner({ 'worker-start': RECEIPT_1, 'terminal send': envelope({ send: { handle: 'term-1', accepted: true } }) }, [preTurn, working]);
    const json = orcaStep(root, ['start', '--feature', 'demo', '--stage', 'phase', '--phase', '1'], fake.runner);
    assert.deepEqual([json.ok, json.agent, json.harness, json.path, json.submit, json.enters], [true, 'alias', 'dsh', 'agent', 'confirmed', 1], JSON.stringify(json));
    const start = fake.orca.find((args) => args[1] === 'worker-start');
    assert.equal(start[start.indexOf('--agent') + 1], 'dsh', 'Orca starts the harness of the variant');
    assert.ok(fake.orca.some((args) => args[0] === 'terminal' && args[1] === 'send'), 'the dsh harness gets its Enter loop');
    const { record } = readRecord(root, 'demo');
    assert.deepEqual([record.active.agent, record.active.harness], ['alias', 'dsh']);
  } finally {
    removeFixture(root);
  }
});

test('harness: the dsh home of a variant tab comes from its own command, and a tab on the agent path reads the environment', () => {
  const bin = createTempProjectRoot();
  const home = createTempProjectRoot();
  try {
    fs.writeFileSync(path.join(bin, 'dsh-work'), '#!/bin/sh\nexport DSH_HOME="$HOME/.dsh-work"\nexec dsh-tui "$@"\n');
    fs.writeFileSync(path.join(bin, 'dsh-personal'), '#!/bin/sh\nexport DSH_HOME="$HOME/.dsh-personal"\nexec dsh-tui "$@"\n');
    fs.chmodSync(path.join(bin, 'dsh-work'), 0o755);
    fs.chmodSync(path.join(bin, 'dsh-personal'), 0o755);
    const env = { PATH: bin, HOME: home, DSH_HOME: path.join(home, '.dsh-env') };
    const config = configOf({ version: 1, agents: { dsh: { command: 'dsh-personal' }, 'dsh-work': { harness: 'dsh', command: 'dsh-work --profile=x' } } });
    const at = (command) => resolveDshHome({ config, env, platform: 'linux', cwd: home, command });
    assert.deepEqual([at('dsh-work --profile=x').home, at('dsh-work --profile=x').source], [path.join(home, '.dsh-work'), 'wrapper']);
    assert.deepEqual([at(undefined).home, at(undefined).source], [path.join(home, '.dsh-personal'), 'wrapper'], 'no command: the wrapper of agents.dsh');
    assert.deepEqual([at(null).home, at(null).source], [path.join(home, '.dsh-env'), 'environment'], 'the agent path: the home of the environment');
  } finally {
    removeFixture(bin);
    removeFixture(home);
  }
});

// ---------------------------------------------------------------------------
// /orca-setup
// ---------------------------------------------------------------------------

test('setup: detect offers each variant whose harness is installed and whose binary is on PATH', () => {
  const config = {
    version: 1,
    agents: {
      dsh: { command: 'dsh-personal' },
      'claude-opus': { harness: 'claude', args: ['--model', 'opus'] },
      'dsh-work': { harness: 'dsh', command: 'dsh-work' },
      'agy-pro': { harness: 'antigravity', args: ['--model=pro'] },
    },
  };
  const root = createTempProjectRoot();
  const bin = makeBin(['claude', 'dsh-personal', 'agy']);
  try {
    // Beast Mode is installed for claude and dsh only.
    for (const id of ['claude', 'dsh']) {
      const dir = path.join(root, ...adapters[id].harnessRoot.split('/'));
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, '.beast-mode-manifest.json'), '{}\n');
    }
    fs.mkdirSync(path.join(root, '.beast-mode'), { recursive: true });
    fs.writeFileSync(path.join(root, '.beast-mode', 'orca.json'), JSON.stringify(config));
    const facts = detect({
      runner: () => envelope({ app: { running: true }, runtime: { state: 'ready', reachable: true } }),
      orca: FAKE_ORCA,
      projectRoot: root,
      env: { PATH: bin },
      platform: 'linux',
      sleep: () => {},
    });
    assert.deepEqual(
      facts.variants.map((variant) => [variant.name, variant.harness, variant.launch, variant.command, variant.installed, variant.onPath, variant.usable]),
      [
        ['claude-opus', 'claude', 'claude --model opus', 'claude', true, true, true],
        ['dsh-work', 'dsh', 'dsh-work', 'dsh-work', true, false, false],
        ['agy-pro', 'antigravity', 'agy --model=pro', 'agy', false, true, false],
      ]
    );
    assert.deepEqual(facts.usable, ['claude', 'dsh', 'claude-opus'], 'the built-in ids first, then each usable variant');
    assert.equal(facts.suggested.stages.implementAdvanced, facts.suggested.stages.implement);
  } finally {
    removeFixture(root);
    removeFixture(bin);
  }
});

test('setup: agentCommand names the binary of a variant, and the launch table may name a variant', () => {
  const agents = { 'claude-opus': { harness: 'claude', args: ['--model', 'opus'] }, alias: { harness: 'antigravity' }, 'dsh-work': { harness: 'dsh', command: '~/bin/dsh-work .' } };
  assert.equal(agentCommand(agents, 'claude-opus'), 'claude');
  assert.equal(agentCommand(agents, 'alias'), 'agy', 'no command line: the binary of the harness');
  assert.equal(agentCommand(agents, 'dsh-work'), '~/bin/dsh-work');
  assert.deepEqual(suggestStages({ plan: 'claude-opus', implement: 'dsh' }, ['claude', 'dsh', 'claude-opus']).stages, {
    plan: 'claude-opus',
    implement: 'dsh',
    implementAdvanced: 'dsh',
    verify: 'dsh',
    review: 'claude',
    docs: 'dsh',
  });
});

test('setup: the writer takes variant names, keeps agents byte for byte, and refuses a name that agents does not define', () => {
  const root = createTempProjectRoot();
  try {
    const before = { version: 1, agents: VARIANTS.agents, commands: { 'plan-feature': 'claude-opus' } };
    fs.mkdirSync(path.join(root, '.beast-mode'), { recursive: true });
    const file = path.join(root, '.beast-mode', 'orca.json');
    fs.writeFileSync(file, `${JSON.stringify(before, null, 2)}\n`);
    const written = writeOrchestration(root, VARIANTS.orchestration);
    assert.equal(written.ok, true, JSON.stringify(written));
    const after = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(after.agents, VARIANTS.agents, 'the writer never touches agents');
    assert.deepEqual(Object.keys(after), ['version', 'agents', 'commands', 'orchestration']);
    assert.equal(parseOrcaConfig(fs.readFileSync(file, 'utf8')).orchestration.stages.implementAdvanced, 'claude-opus');

    const bytes = fs.readFileSync(file, 'utf8');
    const refused = writeOrchestration(root, { stages: { implementAdvanced: 'claude-sonnet' } });
    assert.equal(refused.ok, false);
    assert.deepEqual(refused.problems, [{ code: 'stage-agent', at: '$.orchestration.stages.implementAdvanced' }]);
    assert.equal(fs.readFileSync(file, 'utf8'), bytes, 'a refused write changes no byte');

    // A new file holds no agents, so a variant name is refused there.
    const empty = createTempProjectRoot();
    try {
      assert.equal(writeOrchestration(empty, { stages: { implement: 'claude-opus' } }).ok, false);
      assert.equal(fs.existsSync(path.join(empty, '.beast-mode', 'orca.json')), false);
    } finally {
      removeFixture(empty);
    }
  } finally {
    removeFixture(root);
  }
});

test('opencode variants: oc-fast on the opencode harness resolves its harness and launches opencode with its model flag', () => {
  const text = JSON.stringify({
    version: 1,
    agents: { 'oc-fast': { harness: 'opencode', args: ['--model', 'anthropic/claude-haiku-4-5'] } },
    orchestration: { stages: { implement: 'oc-fast' } },
  });
  const read = parseOrcaConfig(text);
  assert.equal(read.state, 'valid', JSON.stringify(read));
  assert.equal(read.orchestration.stages.implement, 'oc-fast');
  assert.equal(harnessOf(read, 'oc-fast'), 'opencode');
  assert.deepEqual(agentLaunch(JSON.parse(text), 'oc-fast'), {
    name: 'oc-fast',
    harness: 'opencode',
    command: 'opencode --model anthropic/claude-haiku-4-5',
  });
});

test('opencode variants: a "#variant" in args is refused with agent-args (the word rule of Decision 17)', () => {
  const text = JSON.stringify({ version: 1, agents: { 'oc-high': { harness: 'opencode', args: ['--model', 'anthropic/claude-sonnet-4-5#high'] } } });
  assert.deepEqual(parseOrcaConfig(text), { state: 'invalid', problems: [{ code: 'agent-args', at: '$.agents.oc-high.args' }] });
});

test('opencode variants: an agents.opencode entry on another harness is refused with agent-harness (a built-in id keeps its own harness)', () => {
  const text = JSON.stringify({ version: 1, agents: { opencode: { harness: 'claude' } } });
  const read = parseOrcaConfig(text);
  assert.equal(read.state, 'invalid', JSON.stringify(read));
  assert.equal(read.problems[0].code, 'agent-harness');
});

test('opencode variants: an idle tab of a variant on the opencode harness gets the child wait and the mail read', () => {
  const config = configOf({
    version: 1,
    agents: { 'oc-fast': { harness: 'opencode', args: ['--model', 'anthropic/claude-haiku-4-5'] } },
    orchestration: { stages: { implement: 'oc-fast' } },
  });
  const idle = { state: 'idle' };
  const flags = { fresh: true, wake: null, dispatch: null, stop: false };
  assert.equal(wantsChildFact(flags, { agent: 'oc-fast', harness: 'opencode' }, idle), true);
  assert.equal(wantsChildFact(flags, { agent: 'oc-fast' }, idle, config), true, 'no recorded harness: the settings resolve it');
  assert.equal(wantsChildFact({ ...flags, stop: true }, { agent: 'oc-fast', harness: 'opencode' }, idle), false);
  assert.equal(wantsPendingMail(flags, { agent: 'oc-fast', harness: 'opencode' }, idle), true);

  // An idle oc-fast tab with open work and a subagent session that still writes waits on it, under its own name.
  const waiting = decideFeature(
    facts({
      config,
      harnesses: ['claude', 'dsh', 'antigravity', 'opencode'],
      flags: { fresh: true },
      orcaStatus: { running: true, detail: [] },
      record: recordWith({ agent: 'oc-fast', harness: 'opencode' }),
      worker: { state: 'idle', detail: [], child: { active: true, detail: ['opencode: 1 subagent of the tab is busy or wrote in the last 10 minutes, the newest write 30 s ago.'] } },
    })
  );
  assert.deepEqual([waiting.action, waiting.say], ['wait', childWaitSay('oc-fast')]);
});

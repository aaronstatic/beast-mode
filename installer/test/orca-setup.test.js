// installer/test/orca-setup.test.js
//
// The suite of `/orca-setup` (Phase 4, group A): `detect` over temporary
// projects with a fake runner and a fake PATH, the PATH search, the merge
// writer table, and the `detect` and `config` steps. No test starts a real
// Orca CLI: the one Orca call of `detect` (`status --json`) reaches the fake
// runner. No test touches this repo or the PATH of the machine.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { adapters } from '../adapters/index.js';
import { UsageError } from '../lib/errors.js';
import { findPluginRoot } from '../lib/source.js';
import { orcaUserDataPath, readOrcaSettings, surfaceFor } from '../lib/orca/app-settings.js';
import { DSH_PROFILE_MAX_BYTES, acpBundleOf } from '../lib/orca/dsh.js';
import { loadSqlite } from '../readers/opencode.js';
import { ORCA_JSON_MAX_BYTES, parseOrcaConfig } from '../lib/orca/read.js';
import { AGENT_BINARIES, AGENT_PATH_BINARIES, agentCommand, detect, findOnPath, suggestStages, writeOrchestration } from '../lib/orca/setup.js';
import { runOrca } from '../lib/orca/steps.js';
import { createTempProjectRoot, removeFixture, snapshotTree } from './helpers.js';

const PLUGIN_ROOT = findPluginRoot(import.meta.dirname);
const FAKE_ORCA = 'fake-orca';
const ORCHESTRATION = { stages: { plan: 'claude', implement: 'dsh' }, commit: 'phase', concurrent: true };

// ---------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------

/**
 * @param {unknown} result
 * @returns {import('../lib/orca/exec.js').RunResult}
 */
function envelope(result) {
  return { status: 0, signal: null, stdout: `${JSON.stringify({ ok: true, result })}\n`, stderr: '', error: null };
}

const RUNNING = envelope({ app: { running: true, pid: 1 }, runtime: { state: 'ready', reachable: true }, graph: {} });
const NOT_RUNNING = envelope({ app: { running: false }, runtime: { state: 'stopped', reachable: false }, graph: {} });
const NOT_FOUND = {
  status: null,
  signal: null,
  stdout: '',
  stderr: '',
  error: { code: 'ENOENT', message: 'spawn fake-orca ENOENT' },
};

/**
 * A runner for `detect`: it answers `status --json` and nothing else, and it
 * records every call. Any other call fails the test.
 *
 * @param {import('../lib/orca/exec.js').RunResult} answer
 */
function fakeRunner(answer) {
  /** @type {{ command: string, args: string[] }[]} */
  const calls = [];
  /** @type {import('../lib/orca/exec.js').Runner} */
  const runner = (command, args) => {
    calls.push({ command, args: [...args] });
    assert.equal(command, FAKE_ORCA, `the runner got the unexpected command ${command}`);
    assert.deepEqual(args, ['status', '--json'], 'detect makes one Orca call: status --json');
    return answer;
  };
  return { runner, calls };
}

/**
 * A project with the given harnesses installed (a manifest file marks each
 * one) and an optional `.beast-mode/orca.json`.
 *
 * @param {{ harnesses?: string[], config?: unknown }} [opts] A string `config` is written as it is.
 * @returns {string}
 */
function makeProject({ harnesses = [], config = null } = {}) {
  const root = createTempProjectRoot();
  for (const id of harnesses) {
    const dir = path.join(root, ...adapters[id].harnessRoot.split('/'));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '.beast-mode-manifest.json'), '{}\n');
  }
  if (config !== null) {
    fs.mkdirSync(path.join(root, '.beast-mode'), { recursive: true });
    fs.writeFileSync(path.join(root, '.beast-mode', 'orca.json'), typeof config === 'string' ? config : `${JSON.stringify(config, null, 2)}\n`);
  }
  return root;
}

/**
 * A folder of fake agent commands, to serve as PATH.
 *
 * @param {string[]} names
 * @returns {string}
 */
function makeBin(names) {
  const dir = createTempProjectRoot();
  for (const name of names) {
    const file = path.join(dir, name);
    fs.writeFileSync(file, '#!/bin/sh\nexit 0\n');
    fs.chmodSync(file, 0o755);
  }
  return dir;
}

// The three folders that every test environment names (Phase 3): empty and temporary, so no test reads the Orca
// settings or the dsh home of the host. A test that needs content passes its own through `extra`.
const BASE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-orca-setup-home-'));
const BASE_XDG = path.join(BASE_HOME, 'xdg');
const BASE_USER_DATA = path.join(BASE_HOME, 'orca-user-data');
process.on('exit', () => fs.rmSync(BASE_HOME, { recursive: true, force: true }));

/**
 * @param {string} bin The fake PATH.
 * @param {Record<string, string>} [extra] Replaces a default, for example HOME or ORCA_USER_DATA_PATH.
 * @returns {Record<string, string>}
 */
function testEnv(bin, extra = {}) {
  return {
    PATH: bin,
    ORCA_CLI_COMMAND: FAKE_ORCA,
    ORCA_TERMINAL_HANDLE: 'term-test',
    HOME: BASE_HOME,
    XDG_CONFIG_HOME: BASE_XDG,
    ORCA_USER_DATA_PATH: BASE_USER_DATA,
    ...extra,
  };
}

/**
 * Run one step and parse its one JSON object.
 *
 * @param {string} root
 * @param {string[]} args
 * @param {{ runner?: import('../lib/orca/exec.js').Runner, env?: Record<string, string>, cwd?: string }} [opts]
 * @returns {{ code: number, json: Record<string, any> }}
 */
function step(root, args, { runner = fakeRunner(RUNNING).runner, env = testEnv(''), cwd = root } = {}) {
  let out = '';
  const stdout = /** @type {any} */ ({ write: (chunk) => ((out += chunk), true) });
  const code = runOrca([...args, '--project', root], {
    stdout,
    cwd,
    pluginRoot: PLUGIN_ROOT,
    env,
    runner,
    platform: 'linux',
    execPath: process.execPath,
  });
  const lines = out.split('\n').filter((line) => line.length > 0);
  assert.equal(lines.length, 1, `one JSON object per call, got: ${out}`);
  const json = JSON.parse(lines[0]);
  assert.equal(json.schema, 1);
  return { code, json };
}

/**
 * Run `detect` through the library, with a fake runner and a fake PATH.
 *
 * @param {string} root
 * @param {{ bin: string, answer?: import('../lib/orca/exec.js').RunResult, env?: Record<string, string> }} opts
 */
function detectIn(root, { bin, answer = RUNNING, env = {} }) {
  const fake = fakeRunner(answer);
  const facts = detect({ runner: fake.runner, orca: FAKE_ORCA, projectRoot: root, env: testEnv(bin, env), platform: 'linux' });
  return { facts, calls: fake.calls };
}

/**
 * @param {string} root
 * @returns {string}
 */
function orcaJson(root) {
  return path.join(root, '.beast-mode', 'orca.json');
}

/**
 * @param {string} root
 * @returns {string[]} The entries of `.beast-mode`.
 */
function beastModeEntries(root) {
  return fs.readdirSync(path.join(root, '.beast-mode')).sort();
}

/**
 * @param {string[]} dirs
 * @param {() => void} body
 */
function withCleanup(dirs, body) {
  try {
    body();
  } finally {
    for (const dir of dirs) removeFixture(dir);
  }
}

// ---------------------------------------------------------------------------
// detect: the harnesses
// ---------------------------------------------------------------------------

test('detect: a project with no harness finds none, and suggests no agent', () => {
  const root = makeProject();
  const bin = makeBin(['claude', 'dsh']);
  withCleanup([root, bin], () => {
    const { facts } = detectIn(root, { bin });
    assert.deepEqual(facts.harnesses, []);
    assert.deepEqual(facts.usable, []);
    assert.deepEqual(facts.suggested, {
      stages: { plan: null, implement: null, implementAdvanced: null, verify: null, review: null, docs: null },
      source: 'defaults',
    });
  });
});

test('detect: one installed harness with its command on PATH is usable and takes every stage', () => {
  const root = makeProject({ harnesses: ['claude'] });
  const bin = makeBin(['claude']);
  withCleanup([root, bin], () => {
    const { facts } = detectIn(root, { bin });
    assert.equal(facts.harnesses.length, 1);
    assert.deepEqual(
      { id: facts.harnesses[0].id, command: facts.harnesses[0].command, onPath: facts.harnesses[0].onPath, usable: facts.harnesses[0].usable },
      { id: 'claude', command: 'claude', onPath: true, usable: true }
    );
    assert.equal(facts.harnesses[0].path, path.join(bin, 'claude'));
    assert.deepEqual(facts.usable, ['claude']);
    assert.deepEqual(facts.suggested.stages, { plan: 'claude', implement: 'claude', implementAdvanced: 'claude', verify: 'claude', review: 'claude', docs: 'claude' });
  });
});

test('detect: two harnesses with both commands on PATH suggest the A3 defaults', () => {
  const root = makeProject({ harnesses: ['claude', 'dsh'] });
  const bin = makeBin(['claude', 'dsh-tui']);
  withCleanup([root, bin], () => {
    const { facts } = detectIn(root, { bin });
    assert.deepEqual(facts.harnesses.map((harness) => harness.id), ['claude', 'dsh']);
    assert.deepEqual(facts.usable, ['claude', 'dsh']);
    assert.deepEqual(facts.suggested, {
      stages: { plan: 'claude', implement: 'dsh', implementAdvanced: 'dsh', verify: 'dsh', review: 'claude', docs: 'dsh' },
      source: 'defaults',
    });
  });
});

test('detect: an installed harness whose command is not on PATH is listed and not usable', () => {
  const root = makeProject({ harnesses: ['claude', 'dsh'] });
  const bin = makeBin(['claude']);
  withCleanup([root, bin], () => {
    const { facts } = detectIn(root, { bin });
    const dsh = facts.harnesses.find((harness) => harness.id === 'dsh');
    assert.deepEqual([dsh.onPath, dsh.path, dsh.usable], [false, null, false]);
    assert.deepEqual(facts.usable, ['claude']);
    // The A3 build agent dsh gives way to the one usable id.
    assert.deepEqual(facts.suggested.stages, { plan: 'claude', implement: 'claude', implementAdvanced: 'claude', verify: 'claude', review: 'claude', docs: 'claude' });
  });
});

test('detect: a dsh agent on the agent path needs dsh-tui, and only the official dsh gives the install hint', () => {
  const plain = makeProject({ harnesses: ['claude', 'dsh'] });
  const variant = makeProject({ harnesses: ['claude', 'dsh'], config: { version: 1, agents: { 'dsh-plain': { harness: 'dsh' } } } });
  const official = makeProject({ harnesses: ['claude', 'dsh'], config: { version: 1, agents: { dsh: { command: 'dsh --profile my-tui' } } } });
  const onlyDsh = makeBin(['claude', 'dsh']);
  const withTui = makeBin(['claude', 'dsh', 'dsh-tui']);
  const neither = makeBin(['claude']);
  withCleanup([plain, variant, official, onlyDsh, withTui, neither], () => {
    const dshOf = (/** @type {string} */ root, /** @type {string} */ bin) => detectIn(root, { bin }).facts.harnesses.find((harness) => harness.id === 'dsh');
    let dsh = dshOf(plain, onlyDsh);
    assert.deepEqual([dsh.command, dsh.onPath, dsh.usable], ['dsh-tui', false, false]);
    assert.match(dsh.hint, /only the official dsh is on PATH/);
    assert.match(dsh.hint, /npm install -g @deepseek-harness-tui\/dsh-tui/);
    dsh = dshOf(plain, withTui);
    assert.deepEqual([dsh.command, dsh.usable, 'hint' in dsh], ['dsh-tui', true, false]);
    dsh = dshOf(plain, neither);
    assert.deepEqual([dsh.usable, 'hint' in dsh], [false, false]);
    // A launch command that boots a profile of the user runs the official dsh.
    dsh = dshOf(official, onlyDsh);
    assert.deepEqual([dsh.command, dsh.usable, 'hint' in dsh], ['dsh', true, false]);
    // A variant with no command and no args starts on the agent path too.
    const facts = detectIn(variant, { bin: onlyDsh }).facts;
    const plainVariant = facts.variants.find((entry) => entry.name === 'dsh-plain');
    assert.deepEqual([plainVariant.command, plainVariant.usable], ['dsh-tui', false]);
    assert.match(plainVariant.hint, /@deepseek-harness-tui\/dsh-tui/);
  });
});

test('detect: the command is the first word of agents.<id>.command, else the id', () => {
  const root = makeProject({
    harnesses: ['claude', 'dsh'],
    config: { version: 1, agents: { dsh: { command: 'dsh-personal --profile x' } } },
  });
  withCleanup([root], () => {
    const found = makeBin(['claude', 'dsh-personal']);
    const missing = makeBin(['claude', 'dsh']);
    try {
      let { facts } = detectIn(root, { bin: found });
      assert.deepEqual(facts.harnesses.map((harness) => [harness.id, harness.command, harness.usable]), [
        ['claude', 'claude', true],
        ['dsh', 'dsh-personal', true],
      ]);
      // The plain id "dsh" on PATH does not make the custom command usable.
      ({ facts } = detectIn(root, { bin: missing }));
      assert.deepEqual(facts.harnesses.map((harness) => [harness.id, harness.command, harness.usable]), [
        ['claude', 'claude', true],
        ['dsh', 'dsh-personal', false],
      ]);
    } finally {
      removeFixture(found);
      removeFixture(missing);
    }
  });
});

// ---------------------------------------------------------------------------
// The PATH search
// ---------------------------------------------------------------------------

test('findOnPath: a runnable file is found, a plain file with no execute bit and a missing name are not', () => {
  const bin = makeBin(['tool']);
  withCleanup([bin], () => {
    fs.writeFileSync(path.join(bin, 'plain'), 'x');
    fs.chmodSync(path.join(bin, 'plain'), 0o644);
    fs.mkdirSync(path.join(bin, 'folder'));
    const env = { PATH: `/nonexistent-bm-dir:${bin}` };
    assert.equal(findOnPath('tool', env, 'linux'), path.join(bin, 'tool'));
    assert.equal(findOnPath('absent', env, 'linux'), null);
    assert.equal(findOnPath('folder', env, 'linux'), null);
    assert.equal(findOnPath('', env, 'linux'), null);
    assert.equal(findOnPath('tool', {}, 'linux'), null);
    // A command with a path separator is checked where it stands.
    assert.equal(findOnPath(path.join(bin, 'tool'), {}, 'linux'), path.join(bin, 'tool'));
    if (process.getuid && process.getuid() !== 0) assert.equal(findOnPath('plain', env, 'linux'), null);
  });
});

test('findOnPath: on Windows PATHEXT adds the extension, and the PATH name is not case sensitive', () => {
  const bin = createTempProjectRoot();
  withCleanup([bin], () => {
    fs.writeFileSync(path.join(bin, 'dsh.CMD'), 'x');
    fs.writeFileSync(path.join(bin, 'plain.EXE'), 'x');
    assert.equal(findOnPath('dsh', { Path: bin, PathExt: '.EXE;.CMD' }, 'win32'), path.join(bin, 'dsh.CMD'));
    assert.equal(findOnPath('plain.EXE', { PATH: bin, PATHEXT: '.EXE' }, 'win32'), path.join(bin, 'plain.EXE'));
    // With PATHEXT unset the default list applies.
    assert.equal(findOnPath('dsh', { PATH: bin }, 'win32'), path.join(bin, 'dsh.CMD'));
    assert.equal(findOnPath('absent', { PATH: bin }, 'win32'), null);
  });
});

// ---------------------------------------------------------------------------
// detect: the Orca CLI, the launch table, and the offer
// ---------------------------------------------------------------------------

test('detect: the Orca CLI is found and running, found and stopped, or not found', () => {
  const root = makeProject();
  const bin = makeBin([]);
  withCleanup([root, bin], () => {
    let { facts, calls } = detectIn(root, { bin, answer: RUNNING });
    assert.deepEqual([facts.orca.executable, facts.orca.found, facts.orca.running], [FAKE_ORCA, true, true]);
    assert.deepEqual(calls, [{ command: FAKE_ORCA, args: ['status', '--json'] }]);

    ({ facts } = detectIn(root, { bin, answer: NOT_RUNNING }));
    assert.deepEqual([facts.orca.found, facts.orca.running], [true, false]);
    assert.ok(facts.orca.detail.length > 0);

    ({ facts } = detectIn(root, { bin, answer: NOT_FOUND }));
    assert.deepEqual([facts.orca.found, facts.orca.running], [false, false]);
    assert.ok(facts.orca.detail.length > 0);
  });
});

test('detect: the launch table maps plan-feature and autorun-feature, and usable ids only reach the suggestion', () => {
  const both = makeProject({ harnesses: ['claude', 'dsh'], config: { version: 1, commands: { 'plan-feature': 'dsh', 'autorun-feature': 'claude' } } });
  const one = makeProject({ harnesses: ['claude'], config: { version: 1, commands: { 'plan-feature': 'dsh', 'autorun-feature': 'dsh' } } });
  const bad = makeProject({ harnesses: ['claude', 'dsh'], config: { version: 1, commands: { 'plan-feature': 'gemini', 'autorun-feature': 7 } } });
  const bin = makeBin(['claude', 'dsh-tui']);
  withCleanup([both, one, bad, bin], () => {
    let { facts } = detectIn(both, { bin });
    assert.deepEqual(facts.config.launchTable, { plan: 'dsh', implement: 'claude' });
    assert.deepEqual(facts.suggested, {
      stages: { plan: 'dsh', implement: 'claude', implementAdvanced: 'claude', verify: 'claude', review: 'claude', docs: 'claude' },
      source: 'launch-table',
    });

    // dsh is installed in none of the two roles that the table names, so claude takes both.
    ({ facts } = detectIn(one, { bin }));
    assert.deepEqual(facts.config.launchTable, { plan: 'dsh', implement: 'dsh' });
    assert.deepEqual(facts.suggested.stages, { plan: 'claude', implement: 'claude', implementAdvanced: 'claude', verify: 'claude', review: 'claude', docs: 'claude' });

    // A value that names no known agent is ignored.
    ({ facts } = detectIn(bad, { bin }));
    assert.deepEqual(facts.config.launchTable, { plan: null, implement: null });
    assert.equal(facts.suggested.source, 'defaults');
  });
});

test('suggestStages: implementAdvanced, verify, and docs follow the build agent, review stays on claude', () => {
  assert.deepEqual(suggestStages({ plan: null, implement: 'claude' }, ['claude', 'dsh']).stages, {
    plan: 'claude',
    implement: 'claude',
    implementAdvanced: 'claude',
    verify: 'claude',
    review: 'claude',
    docs: 'claude',
  });
  assert.deepEqual(suggestStages({ plan: null, implement: null }, ['dsh']).stages, {
    plan: 'dsh',
    implement: 'dsh',
    implementAdvanced: 'dsh',
    verify: 'dsh',
    review: 'dsh',
    docs: 'dsh',
  });
});

test('detect: offer is setup when the CLI is found and the orchestration object is missing or invalid, else none', () => {
  const cases = [
    { name: 'no file', config: null, answer: RUNNING, state: 'missing', offer: 'setup' },
    { name: 'a file with no orchestration key', config: { version: 1 }, answer: RUNNING, state: 'valid', offer: 'setup' },
    { name: 'an invalid orchestration object', config: { version: 1, orchestration: { comit: 'phase' } }, answer: RUNNING, state: 'invalid', offer: 'setup' },
    { name: 'a file that is not JSON', config: '{ nope', answer: RUNNING, state: 'invalid', offer: 'setup' },
    { name: 'a valid orchestration object', config: { version: 1, orchestration: ORCHESTRATION }, answer: RUNNING, state: 'valid', offer: 'none' },
    { name: 'a valid object with the app stopped', config: { version: 1, orchestration: {} }, answer: NOT_RUNNING, state: 'valid', offer: 'none' },
    { name: 'no CLI and no file', config: null, answer: NOT_FOUND, state: 'missing', offer: 'none' },
    { name: 'no CLI and an invalid file', config: '{ nope', answer: NOT_FOUND, state: 'invalid', offer: 'none' },
  ];
  const bin = makeBin([]);
  const roots = [bin];
  try {
    for (const item of cases) {
      const root = makeProject({ config: item.config });
      roots.push(root);
      const { facts } = detectIn(root, { bin, answer: item.answer });
      assert.equal(facts.config.state, item.state, item.name);
      assert.equal(facts.offer, item.offer, item.name);
    }
  } finally {
    for (const dir of roots) removeFixture(dir);
  }
});

test('detect: an invalid file lists its problems, and a valid object shows the resolved settings', () => {
  const invalid = makeProject({ config: { version: 1, orchestration: { stages: { plan: 'gemini' } } } });
  const valid = makeProject({ config: { version: 1, orchestration: { stages: { implement: 'claude' } } } });
  const bin = makeBin([]);
  withCleanup([invalid, valid, bin], () => {
    let { facts } = detectIn(invalid, { bin });
    assert.deepEqual(facts.config.problems, [{ code: 'stage-agent', at: '$.orchestration.stages.plan' }]);
    assert.equal(facts.config.hasOrchestration, false);

    ({ facts } = detectIn(valid, { bin }));
    assert.equal(facts.config.hasOrchestration, true);
    assert.deepEqual(facts.config.orchestration, { stages: { implement: 'claude' } });
    assert.deepEqual(facts.config.resolved.stages, { plan: 'claude', implement: 'claude', implementAdvanced: 'claude', verify: 'claude', review: 'claude', docs: 'claude' });
    assert.deepEqual([facts.config.resolved.backstopSeconds, facts.config.resolved.statusEveryMinutes], [600, 30]);
  });
});

test('writer: backstopSeconds and statusEveryMinutes are written as given, and read back resolved (fix 7)', () => {
  const root = makeProject();
  withCleanup([root], () => {
    const answer = writeOrchestration(root, { commit: 'phase', backstopSeconds: 900, statusEveryMinutes: 60, steps: [] });
    assert.equal(answer.ok, true);
    const after = JSON.parse(fs.readFileSync(orcaJson(root), 'utf8'));
    assert.deepEqual([after.orchestration.backstopSeconds, after.orchestration.statusEveryMinutes], [900, 60]);
    const read = parseOrcaConfig(fs.readFileSync(orcaJson(root), 'utf8'));
    assert.deepEqual([read.orchestration.backstopSeconds, read.orchestration.statusEveryMinutes], [900, 60]);
  });
});

// ---------------------------------------------------------------------------
// The detect and config steps
// ---------------------------------------------------------------------------

test('step detect: one JSON object, one Orca call, no git call, and no file written', () => {
  const root = makeProject({ harnesses: ['claude'], config: { version: 1 } });
  const bin = makeBin(['claude']);
  withCleanup([root, bin], () => {
    const before = snapshotTree(root);
    const fake = fakeRunner(RUNNING);
    const { code, json } = step(root, ['detect'], { runner: fake.runner, env: testEnv(bin) });
    assert.equal(code, 0);
    assert.deepEqual([json.step, json.ok, json.offer], ['detect', true, 'setup']);
    assert.deepEqual(Object.keys(json).sort(), ['config', 'dshChat', 'editedAutoruns', 'harnesses', 'numberSettings', 'offer', 'ok', 'orca', 'orcaSettings', 'projectSkills', 'say', 'schema', 'step', 'suggested', 'usable', 'variants']);
    assert.equal(json.dshChat, null, 'no dsh harness, no dsh chat facts');
    assert.equal(json.orcaSettings.state, 'none');
    assert.deepEqual(json.variants, [], 'a file with no agents defines no variant');
    // Fix 7: the backstop timer and the status cadence, with their defaults and bounds.
    assert.deepEqual(json.numberSettings, {
      backstopSeconds: { default: 600, min: 60, max: 86400, unit: 'seconds' },
      statusEveryMinutes: { default: 30, min: 1, max: 1440, unit: 'minutes' },
      stepRoundCap: { default: 3, min: 1, max: 20, unit: 'rounds' },
    });
    assert.deepEqual(fake.calls, [{ command: FAKE_ORCA, args: ['status', '--json'] }]);
    assert.deepEqual(snapshotTree(root), before);
  });
});

test('step detect and config: an unknown flag is a usage error', () => {
  const root = makeProject();
  withCleanup([root], () => {
    const ctx = { stdout: /** @type {any} */ ({ write: () => true }), cwd: root, pluginRoot: PLUGIN_ROOT, env: testEnv(''), runner: fakeRunner(RUNNING).runner };
    for (const args of [['detect', '--feature', 'x'], ['detect', 'extra'], ['config', '--feature', 'x'], ['config', '--write']]) {
      assert.throws(() => runOrca([...args, '--project', root], ctx), UsageError, args.join(' '));
    }
  });
});

test('step config: with no --write it prints the file state and writes nothing', () => {
  const missing = makeProject();
  const valid = makeProject({ config: { version: 1, agents: { dsh: { command: 'dsh-personal' } }, orchestration: ORCHESTRATION } });
  const invalid = makeProject({ config: { version: 2 } });
  withCleanup([missing, valid, invalid], () => {
    let { code, json } = step(missing, ['config']);
    assert.equal(code, 0);
    assert.deepEqual([json.step, json.ok, json.state, json.written, json.hasOrchestration], ['config', true, 'missing', false, false]);
    assert.ok(!fs.existsSync(path.join(missing, '.beast-mode')));

    ({ json } = step(valid, ['config']));
    assert.deepEqual([json.state, json.hasOrchestration, json.written], ['valid', true, false]);
    assert.deepEqual(json.orchestration, ORCHESTRATION);
    assert.equal(json.resolved.stages.verify, 'dsh');

    ({ code, json } = step(invalid, ['config']));
    assert.equal(code, 0);
    assert.deepEqual([json.state, json.problems], ['invalid', [{ code: 'version', at: '$.version' }]]);
  });
});

test('step config --write: a missing file, bad JSON, and a non-object are refusals with exit 0', () => {
  const root = makeProject();
  withCleanup([root], () => {
    const body = path.join(root, 'body.json');
    let { code, json } = step(root, ['config', '--write', path.join(root, 'absent.json')]);
    assert.deepEqual([code, json.ok, json.code, json.written], [0, false, 'write-file-missing', false]);

    fs.writeFileSync(body, '{ nope');
    ({ code, json } = step(root, ['config', '--write', body]));
    assert.deepEqual([code, json.ok, json.code], [0, false, 'write-file-not-json']);

    fs.writeFileSync(body, '[1]');
    ({ code, json } = step(root, ['config', '--write', body]));
    assert.deepEqual([code, json.ok, json.code], [0, false, 'write-file-not-object']);
    assert.ok(!fs.existsSync(path.join(root, '.beast-mode')), 'a refusal writes no settings file');
  });
});

test('step config --write: a new file, then a second write over a hand-added key keeps the key and its place', () => {
  const root = makeProject();
  withCleanup([root], () => {
    const body = path.join(root, 'body.json');
    fs.writeFileSync(body, JSON.stringify(ORCHESTRATION));

    let { code, json } = step(root, ['config', '--write', body], { cwd: root });
    assert.deepEqual([code, json.ok, json.written, json.created, json.replaced], [0, true, true, true, false]);
    assert.deepEqual(json.orchestration, ORCHESTRATION);
    assert.equal(
      fs.readFileSync(orcaJson(root), 'utf8'),
      `${JSON.stringify({ version: 1, orchestration: ORCHESTRATION }, null, 2)}\n`
    );

    // The user adds a key before and a key after the orchestration object.
    const hand = { version: 1, mine: { note: 'keep me' }, orchestration: ORCHESTRATION, zzz: [1, 2] };
    fs.writeFileSync(orcaJson(root), `${JSON.stringify(hand, null, 2)}\n`);
    const changed = { stages: { plan: 'dsh', implement: 'claude' }, commit: 'feature', concurrent: false };
    fs.writeFileSync(body, JSON.stringify(changed));

    ({ code, json } = step(root, ['config', '--write', body]));
    assert.deepEqual([code, json.ok, json.created, json.replaced], [0, true, false, true]);
    const after = JSON.parse(fs.readFileSync(orcaJson(root), 'utf8'));
    assert.deepEqual(Object.keys(after), ['version', 'mine', 'orchestration', 'zzz']);
    assert.deepEqual(after.mine, { note: 'keep me' });
    assert.deepEqual(after.zzz, [1, 2]);
    assert.deepEqual(after.orchestration, changed);
    assert.deepEqual(beastModeEntries(root), ['orca.json']);
  });
});

test('step config --write: a relative file name resolves against the working directory', () => {
  const root = makeProject();
  withCleanup([root], () => {
    fs.writeFileSync(path.join(root, 'rel.json'), JSON.stringify(ORCHESTRATION));
    const { json } = step(root, ['config', '--write', 'rel.json'], { cwd: root });
    assert.equal(json.written, true);
  });
});

// ---------------------------------------------------------------------------
// The writer table
// ---------------------------------------------------------------------------

test('writer: a new file is { version: 1, orchestration } in 2-space JSON with a final newline', () => {
  const root = makeProject();
  withCleanup([root], () => {
    const answer = writeOrchestration(root, ORCHESTRATION);
    assert.equal(answer.ok, true);
    assert.deepEqual([answer.created, answer.replaced, answer.file], [true, false, '.beast-mode/orca.json']);
    const text = fs.readFileSync(orcaJson(root), 'utf8');
    assert.equal(text, `${JSON.stringify({ version: 1, orchestration: ORCHESTRATION }, null, 2)}\n`);
    assert.ok(text.endsWith('}\n') && !text.endsWith('\n\n'));
    assert.match(text, /\n {2}"version": 1,\n/);
    assert.deepEqual(beastModeEntries(root), ['orca.json']);
  });
});

test('writer: an extend appends orchestration last and keeps agents, commands, and unknown keys', () => {
  const start = {
    version: 1,
    agents: { dsh: { command: 'dsh-personal' } },
    commands: { 'plan-feature': 'claude' },
    future: { x: [1, { y: 2 }] },
  };
  const root = makeProject({ config: start });
  withCleanup([root], () => {
    const answer = writeOrchestration(root, ORCHESTRATION);
    assert.deepEqual([answer.ok, answer.created, answer.replaced], [true, false, false]);
    const after = JSON.parse(fs.readFileSync(orcaJson(root), 'utf8'));
    assert.deepEqual(Object.keys(after), ['version', 'agents', 'commands', 'future', 'orchestration']);
    assert.deepEqual({ ...after, orchestration: undefined }, { ...start, orchestration: undefined });
    assert.deepEqual(after.orchestration, ORCHESTRATION);
  });
});

test('writer: an existing orchestration value is replaced in place, and every key order holds', () => {
  const start = { zeta: 1, version: 1, orchestration: { commit: 'feature' }, agents: { claude: { command: 'claude' } }, alpha: { b: 1, a: 2 } };
  const root = makeProject({ config: start });
  withCleanup([root], () => {
    const answer = writeOrchestration(root, ORCHESTRATION);
    assert.deepEqual([answer.ok, answer.replaced], [true, true]);
    const after = JSON.parse(fs.readFileSync(orcaJson(root), 'utf8'));
    assert.deepEqual(Object.keys(after), ['zeta', 'version', 'orchestration', 'agents', 'alpha']);
    assert.deepEqual(Object.keys(after.alpha), ['b', 'a']);
    assert.deepEqual(after.orchestration, ORCHESTRATION);
  });
});

test('writer: a second write of the same value changes no byte', () => {
  const root = makeProject({ config: { version: 1, hand: true } });
  withCleanup([root], () => {
    assert.equal(writeOrchestration(root, ORCHESTRATION).ok, true);
    const first = fs.readFileSync(orcaJson(root), 'utf8');
    assert.equal(writeOrchestration(root, ORCHESTRATION).ok, true);
    assert.equal(fs.readFileSync(orcaJson(root), 'utf8'), first);
  });
});

test('writer: an invalid current file is refused with its bytes unchanged', () => {
  const bodies = [
    ['not json', '{ nope\n', 'config-invalid'],
    ['not an object', '[1, 2]\n', 'config-invalid'],
    ['a wrong version', '{ "version": 2 }\n', 'config-invalid'],
    ['a bad agent command', '{ "version": 1, "agents": { "dsh": { "command": "rm -rf; x" } } }\n', 'config-invalid'],
    ['a bad orchestration object', '{ "version": 1, "orchestration": { "comit": "phase" } }\n', 'config-invalid'],
  ];
  for (const [name, text, code] of bodies) {
    const root = makeProject({ config: text });
    try {
      const answer = writeOrchestration(root, ORCHESTRATION);
      assert.equal(answer.ok, false, name);
      assert.equal(answer.code, code, name);
      assert.ok(answer.ok === false && answer.detail.length > 0 || name === 'not json', name);
      assert.equal(fs.readFileSync(orcaJson(root), 'utf8'), text, `${name}: bytes unchanged`);
      assert.deepEqual(beastModeEntries(root), ['orca.json'], `${name}: no temporary file`);
    } finally {
      removeFixture(root);
    }
  }
});

test('writer: the problems of an invalid file come back with their JSON paths', () => {
  const root = makeProject({ config: { version: 1, orchestration: { stages: { plan: 'gemini' }, commit: 'never' } } });
  withCleanup([root], () => {
    const answer = writeOrchestration(root, ORCHESTRATION);
    assert.equal(answer.ok, false);
    assert.deepEqual(answer.problems, [
      { code: 'stage-agent', at: '$.orchestration.stages.plan' },
      { code: 'commit-value', at: '$.orchestration.commit' },
    ]);
  });
});

test('writer: a value that fails the schema is refused, and nothing is written', () => {
  const fresh = makeProject();
  const existing = makeProject({ config: { version: 1, keep: true } });
  withCleanup([fresh, existing], () => {
    const before = fs.readFileSync(orcaJson(existing), 'utf8');
    for (const bad of [{ comit: 'phase' }, { stages: { plan: 'gemini' } }, { stages: { review: 'maybe' } }, { commit: 'week' }, { concurrent: 'yes' }, { backstopSeconds: 30 }, { statusEveryMinutes: 0 }]) {
      let answer = writeOrchestration(fresh, bad);
      assert.deepEqual([answer.ok, answer.code], [false, 'config-invalid'], JSON.stringify(bad));
      assert.ok(answer.problems.length > 0);
      answer = writeOrchestration(existing, bad);
      assert.deepEqual([answer.ok, answer.code], [false, 'config-invalid'], JSON.stringify(bad));
    }
    assert.ok(!fs.existsSync(path.join(fresh, '.beast-mode')), 'no file and no folder for a refused new file');
    assert.equal(fs.readFileSync(orcaJson(existing), 'utf8'), before);
    for (const bad of [null, [], 'text', 4]) {
      assert.equal(writeOrchestration(existing, bad).code, 'bad-input');
    }
  });
});

test('writer: the 64 KiB cap refuses a result that grows over it and a file that is over it', () => {
  const nearly = `${JSON.stringify({ version: 1, pad: 'x'.repeat(ORCA_JSON_MAX_BYTES - 120) }, null, 2)}\n`;
  const over = `${JSON.stringify({ version: 1, pad: 'x'.repeat(ORCA_JSON_MAX_BYTES + 10) }, null, 2)}\n`;
  assert.ok(Buffer.byteLength(nearly) < ORCA_JSON_MAX_BYTES);
  const growing = makeProject({ config: nearly });
  const huge = makeProject({ config: over });
  withCleanup([growing, huge], () => {
    let answer = writeOrchestration(growing, ORCHESTRATION);
    assert.deepEqual([answer.ok, answer.code], [false, 'config-too-large']);
    assert.equal(fs.readFileSync(orcaJson(growing), 'utf8'), nearly);
    assert.deepEqual(beastModeEntries(growing), ['orca.json']);

    answer = writeOrchestration(huge, ORCHESTRATION);
    assert.deepEqual([answer.ok, answer.code], [false, 'config-too-large']);
    assert.equal(fs.readFileSync(orcaJson(huge), 'utf8'), over);
  });
});

test('writer: a link in place of orca.json or .beast-mode is refused, and the target is untouched', { skip: process.platform === 'win32' }, () => {
  const fileLink = makeProject();
  const dirLink = makeProject();
  const elsewhere = createTempProjectRoot();
  withCleanup([fileLink, dirLink, elsewhere], () => {
    const target = path.join(elsewhere, 'real.json');
    const text = `${JSON.stringify({ version: 1 })}\n`;
    fs.writeFileSync(target, text);
    fs.mkdirSync(path.join(fileLink, '.beast-mode'));
    fs.symlinkSync(target, orcaJson(fileLink));
    let answer = writeOrchestration(fileLink, ORCHESTRATION);
    assert.deepEqual([answer.ok, answer.code], [false, 'config-not-file']);
    assert.equal(fs.readFileSync(target, 'utf8'), text);
    assert.ok(fs.lstatSync(orcaJson(fileLink)).isSymbolicLink());

    const realDir = path.join(elsewhere, 'dir');
    fs.mkdirSync(realDir);
    fs.writeFileSync(path.join(realDir, 'orca.json'), text);
    fs.symlinkSync(realDir, path.join(dirLink, '.beast-mode'));
    answer = writeOrchestration(dirLink, ORCHESTRATION);
    assert.deepEqual([answer.ok, answer.code], [false, 'config-not-file']);
    assert.equal(fs.readFileSync(path.join(realDir, 'orca.json'), 'utf8'), text);
    assert.deepEqual(fs.readdirSync(realDir), ['orca.json']);
  });
});

test('writer: a folder in place of orca.json or of .beast-mode is refused', () => {
  const folder = makeProject();
  const dotFile = makeProject();
  withCleanup([folder, dotFile], () => {
    fs.mkdirSync(orcaJson(folder), { recursive: true });
    let answer = writeOrchestration(folder, ORCHESTRATION);
    assert.deepEqual([answer.ok, answer.code], [false, 'config-not-file']);
    assert.ok(fs.statSync(orcaJson(folder)).isDirectory());
    assert.deepEqual(fs.readdirSync(orcaJson(folder)), []);

    fs.writeFileSync(path.join(dotFile, '.beast-mode'), 'a file, not a folder');
    answer = writeOrchestration(dotFile, ORCHESTRATION);
    assert.deepEqual([answer.ok, answer.code], [false, 'config-not-file']);
    assert.equal(fs.readFileSync(path.join(dotFile, '.beast-mode'), 'utf8'), 'a file, not a folder');
  });
});

test('writer: no temporary file stays after a write, a refusal, or a write fault', () => {
  const ok = makeProject({ config: { version: 1 } });
  const refusal = makeProject({ config: '{ nope' });
  const fault = makeProject({ config: { version: 1 } });
  withCleanup([ok, refusal, fault], () => {
    assert.equal(writeOrchestration(ok, ORCHESTRATION).ok, true);
    assert.deepEqual(beastModeEntries(ok), ['orca.json']);

    assert.equal(writeOrchestration(refusal, ORCHESTRATION).ok, false);
    assert.deepEqual(beastModeEntries(refusal), ['orca.json']);

    // A read-only folder stops the temporary file. The run as root cannot make that fault.
    if (process.platform !== 'win32' && process.getuid && process.getuid() !== 0) {
      const dir = path.join(fault, '.beast-mode');
      const before = fs.readFileSync(orcaJson(fault), 'utf8');
      fs.chmodSync(dir, 0o555);
      try {
        const answer = writeOrchestration(fault, ORCHESTRATION);
        assert.deepEqual([answer.ok, answer.code], [false, 'write-failed']);
      } finally {
        fs.chmodSync(dir, 0o755);
      }
      assert.deepEqual(beastModeEntries(fault), ['orca.json']);
      assert.equal(fs.readFileSync(orcaJson(fault), 'utf8'), before);
    }
  });
});


test('agentCommand: antigravity runs as agy, dsh on the agent path as dsh-tui, every other id as itself, and a project command wins', () => {
  assert.deepEqual({ ...AGENT_BINARIES }, { antigravity: 'agy' });
  assert.deepEqual({ ...AGENT_PATH_BINARIES }, { dsh: 'dsh-tui' });
  assert.equal(agentCommand({}, 'antigravity'), 'agy');
  assert.equal(agentCommand({}, 'claude'), 'claude');
  // Orca starts a dsh tab of the agent path with its own dsh-tui; a launch command starts the binary of the harness.
  assert.equal(agentCommand({}, 'dsh'), 'dsh-tui');
  assert.equal(agentCommand({ dsh: {} }, 'dsh'), 'dsh-tui');
  assert.equal(agentCommand({ dsh: { args: ['--fast'] } }, 'dsh'), 'dsh');
  assert.equal(agentCommand({ dsh: { command: 'dsh --profile my-tui' } }, 'dsh'), 'dsh');
  assert.equal(agentCommand({ 'dsh-fast': { harness: 'dsh', args: ['--fast'] } }, 'dsh-fast'), 'dsh');
  assert.equal(agentCommand({ 'dsh-plain': { harness: 'dsh' } }, 'dsh-plain'), 'dsh-tui');
  assert.equal(agentCommand({}, 'opencode'), 'opencode');
  assert.equal(agentCommand({ opencode: { command: 'opencode-work --flag' } }, 'opencode'), 'opencode-work');
  assert.equal(agentCommand({ antigravity: { command: 'agy-work --flag' } }, 'antigravity'), 'agy-work');
  assert.equal(agentCommand({ antigravity: { command: '   ' } }, 'antigravity'), 'agy');
});

test('detect: an installed antigravity harness is usable when agy is on PATH, and can take a stage from the launch table', () => {
  const root = makeProject({
    harnesses: ['claude', 'antigravity'],
    config: { version: 1, commands: { 'plan-feature': 'claude', 'autorun-feature': 'antigravity' } },
  });
  const missing = makeProject({ harnesses: ['claude', 'antigravity'] });
  const bin = makeBin(['claude', 'agy']);
  const noAgy = makeBin(['claude', 'antigravity']);
  withCleanup([root, missing, bin, noAgy], () => {
    let { facts } = detectIn(root, { bin });
    const agy = facts.harnesses.find((harness) => harness.id === 'antigravity');
    assert.deepEqual(
      { command: agy.command, onPath: agy.onPath, usable: agy.usable, path: agy.path },
      { command: 'agy', onPath: true, usable: true, path: path.join(bin, 'agy') }
    );
    assert.deepEqual(facts.usable.slice().sort(), ['antigravity', 'claude']);
    assert.deepEqual(facts.config.launchTable, { plan: 'claude', implement: 'antigravity' });
    assert.deepEqual(facts.suggested.stages, { plan: 'claude', implement: 'antigravity', implementAdvanced: 'antigravity', verify: 'antigravity', review: 'claude', docs: 'antigravity' });

    // A binary named "antigravity" is not the Antigravity CLI: with no agy on PATH, the harness is not usable.
    ({ facts } = detectIn(missing, { bin: noAgy }));
    assert.equal(facts.harnesses.find((harness) => harness.id === 'antigravity').usable, false);
    assert.deepEqual(facts.usable, ['claude']);
  });
});

test('detect: an installed opencode harness is usable when opencode is on PATH, and not usable when it is absent', () => {
  const root = makeProject({ harnesses: ['claude', 'opencode'] });
  const missing = makeProject({ harnesses: ['claude', 'opencode'] });
  const bin = makeBin(['claude', 'opencode']);
  const noOpencode = makeBin(['claude']);
  withCleanup([root, missing, bin, noOpencode], () => {
    let { facts } = detectIn(root, { bin });
    const oc = facts.harnesses.find((harness) => harness.id === 'opencode');
    assert.deepEqual(
      { command: oc.command, onPath: oc.onPath, usable: oc.usable, path: oc.path },
      { command: 'opencode', onPath: true, usable: true, path: path.join(bin, 'opencode') }
    );
    assert.deepEqual(facts.usable.slice().sort(), ['claude', 'opencode']);

    ({ facts } = detectIn(missing, { bin: noOpencode }));
    assert.equal(facts.harnesses.find((harness) => harness.id === 'opencode').usable, false);
    assert.deepEqual(facts.usable, ['claude']);
  });
});

// ===========================================================================
// Phase 3: the Orca settings read, the surface of each agent, and the dsh chat
// ===========================================================================

const HAS_SQLITE = loadSqlite() !== null;
const NO_SQLITE = HAS_SQLITE ? false : 'this Node.js holds no node:sqlite';
const SETTINGS = {
  agentDefaultSurface: 'chat',
  nativeChatProviders: { claude: false, dsh: true, junk: 'yes' },
  agentDefaultEnv: { dsh: { DSH_HOME: '~/dsh-acp' }, claude: { X: '1' } },
  unrelated: 1,
};
const DSH_HOME_TEXT = 'dsh plugin --profile acp add beast-mode';

/**
 * @param {string} prefix
 * @returns {string} A new temporary folder.
 */
function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `bm-orca-p3-${prefix}-`));
}

/**
 * Write the profile index of an Orca user data folder.
 *
 * @param {string} userData
 * @param {{ file?: string, activeProfileId?: unknown, profiles?: unknown }} [opts]
 */
function writeIndex(userData, { file = 'orca-profile-index.json', activeProfileId = 'p1', profiles = [{ id: 'p1' }] } = {}) {
  fs.mkdirSync(userData, { recursive: true });
  fs.writeFileSync(path.join(userData, file), JSON.stringify({ activeProfileId, profiles }));
}

/**
 * A profile that keeps its settings in `orca-data.json`.
 *
 * @param {string} userData
 * @param {string} id
 * @param {string | Record<string, unknown>} data A string is written as it is.
 * @returns {string} The file.
 */
function writeJsonProfile(userData, id, data) {
  const dir = path.join(userData, 'profiles', id);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'orca-data.json');
  fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
  return file;
}

/**
 * A profile that keeps its settings in `profile-state.db`. With no node:sqlite, the file is plain bytes.
 *
 * @param {string} userData
 * @param {string} id
 * @param {string | null} payload The text of the `settings` row, or null for no row.
 * @returns {string} The file.
 */
function writeSqliteProfile(userData, id, payload) {
  const dir = path.join(userData, 'profiles', id);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'profile-state.db');
  const sqlite = loadSqlite();
  if (sqlite === null) {
    fs.writeFileSync(file, 'not a database');
    return file;
  }
  const db = new sqlite.DatabaseSync(file);
  db.exec('CREATE TABLE profile_state_documents (domain TEXT PRIMARY KEY, payload TEXT NOT NULL)');
  db.prepare('INSERT INTO profile_state_documents (domain, payload) VALUES (?, ?)').run('other', '{"agentDefaultSurface":"terminal"}');
  if (payload !== null) db.prepare('INSERT INTO profile_state_documents (domain, payload) VALUES (?, ?)').run('settings', payload);
  db.close();
  return file;
}

/**
 * @param {string} home
 * @returns {Record<string, string>} An environment whose Orca user data path is unset: the platform default under `home`.
 */
function homeEnv(home) {
  return { HOME: home, XDG_CONFIG_HOME: path.join(home, '.config') };
}

test('orcaUserDataPath: ORCA_USER_DATA_PATH first, then the platform default from the environment only', () => {
  assert.equal(orcaUserDataPath({ ORCA_USER_DATA_PATH: '/data/orca', HOME: '/home/u' }, 'linux'), '/data/orca');
  assert.equal(orcaUserDataPath({ HOME: '/home/u' }, 'linux'), '/home/u/.config/orca');
  assert.equal(orcaUserDataPath({ HOME: '/home/u', XDG_CONFIG_HOME: '/xdg' }, 'linux'), '/xdg/orca');
  assert.equal(orcaUserDataPath({ XDG_CONFIG_HOME: '/xdg' }, 'freebsd'), '/xdg/orca', 'any other platform follows the Linux rule');
  assert.equal(orcaUserDataPath({ HOME: '/Users/u' }, 'darwin'), '/Users/u/Library/Application Support/orca');
  assert.equal(orcaUserDataPath({ HOME: '/Users/u', XDG_CONFIG_HOME: '/xdg' }, 'darwin'), '/Users/u/Library/Application Support/orca');
  assert.equal(orcaUserDataPath({ APPDATA: 'C:\\Users\\u\\AppData\\Roaming' }, 'win32'), 'C:\\Users\\u\\AppData\\Roaming\\orca');
  assert.equal(orcaUserDataPath({ ORCA_USER_DATA_PATH: 'D:\\orca-data' }, 'win32'), 'D:\\orca-data');
  // No fallback to the home of the system, and a blank value is no value.
  for (const [env, platform] of [
    [{}, 'linux'],
    [{ HOME: '  ', XDG_CONFIG_HOME: '' }, 'linux'],
    [{}, 'darwin'],
    [{ HOME: '/home/u' }, 'win32'],
    [{}, 'win32'],
  ]) {
    assert.equal(orcaUserDataPath(/** @type {any} */ (env), /** @type {string} */ (platform)), null, JSON.stringify([env, platform]));
  }
  // A path that is not absolute for the platform: a relative one, and a Windows path on WSL (platform linux).
  assert.equal(orcaUserDataPath({ ORCA_USER_DATA_PATH: 'rel/orca' }, 'linux'), null);
  assert.equal(orcaUserDataPath({ ORCA_USER_DATA_PATH: 'C:\\Users\\u\\orca' }, 'linux'), null);
  assert.equal(orcaUserDataPath({ HOME: 'home/u' }, 'linux'), null);
  assert.equal(orcaUserDataPath({ HOME: '/home/u', XDG_CONFIG_HOME: 'rel' }, 'linux'), null);
});

test('readOrcaSettings: an orca-data.json profile gives the surface, the chat choices, and the dsh home (a leading ~ expands)', () => {
  const base = tempDir('json');
  withCleanup([base], () => {
    const userData = path.join(base, 'user-data');
    writeIndex(userData);
    const file = writeJsonProfile(userData, 'p1', { settings: SETTINGS, other: {} });
    const env = { ORCA_USER_DATA_PATH: userData, HOME: base };
    assert.deepEqual(readOrcaSettings({ env, platform: 'linux' }), {
      state: 'read',
      file,
      defaultSurface: 'chat',
      chatProviders: { claude: false, dsh: true },
      dshHome: path.join(base, 'dsh-acp'),
      detail: [],
    });
    // The platform default is used with no ORCA_USER_DATA_PATH.
    const fromHome = path.join(base, '.config', 'orca');
    fs.cpSync(userData, fromHome, { recursive: true });
    assert.equal(readOrcaSettings({ env: homeEnv(base), platform: 'linux' }).state, 'read');
    // A profile with no settings key reads as the Orca defaults: no surface, no chat choice, no dsh home.
    writeJsonProfile(userData, 'p1', {});
    assert.deepEqual(
      { ...readOrcaSettings({ env, platform: 'linux' }), file: null },
      { state: 'read', file: null, defaultSurface: null, chatProviders: {}, dshHome: null, detail: [] }
    );
    // A dsh home that is not absolute reads as none, with one detail line.
    writeJsonProfile(userData, 'p1', { settings: { agentDefaultEnv: { dsh: { DSH_HOME: 'rel/dsh' } } } });
    const relative = readOrcaSettings({ env, platform: 'linux' });
    assert.equal(relative.dshHome, null);
    assert.match(relative.detail[0], /DSH_HOME .* not an absolute path/);
  });
});

test('readOrcaSettings: a sqlite profile gives its settings row, and a profile with a database ignores a stale orca-data.json', { skip: NO_SQLITE }, () => {
  const base = tempDir('sqlite');
  withCleanup([base], () => {
    const userData = path.join(base, 'user-data');
    writeIndex(userData);
    writeJsonProfile(userData, 'p1', { settings: { agentDefaultSurface: 'terminal' } });
    const db = writeSqliteProfile(userData, 'p1', JSON.stringify(SETTINGS));
    const env = { ORCA_USER_DATA_PATH: userData, HOME: base };
    assert.deepEqual(readOrcaSettings({ env, platform: 'linux' }), {
      state: 'read',
      file: db,
      defaultSurface: 'chat',
      chatProviders: { claude: false, dsh: true },
      dshHome: path.join(base, 'dsh-acp'),
      detail: [],
    });
    // A database with no settings row reads as the defaults.
    const empty = path.join(base, 'empty');
    writeIndex(empty);
    writeSqliteProfile(empty, 'p1', null);
    assert.deepEqual(
      { ...readOrcaSettings({ env: { ORCA_USER_DATA_PATH: empty, HOME: base }, platform: 'linux' }), file: null },
      { state: 'read', file: null, defaultSurface: null, chatProviders: {}, dshHome: null, detail: [] }
    );
    // A payload that does not parse is unreadable, and no file was written.
    const bad = path.join(base, 'bad');
    writeIndex(bad);
    writeSqliteProfile(bad, 'p1', '{not json');
    const answer = readOrcaSettings({ env: { ORCA_USER_DATA_PATH: bad, HOME: base }, platform: 'linux' });
    assert.equal(answer.state, 'unreadable');
    assert.deepEqual(fs.readdirSync(path.join(bad, 'profiles', 'p1')).sort(), ['profile-state.db']);
  });
});

test('readOrcaSettings: BEAST_MODE_SQLITE=none and a host with no node:sqlite give no-sqlite for a profile that keeps a database', () => {
  const base = tempDir('nosqlite');
  withCleanup([base], () => {
    const userData = path.join(base, 'user-data');
    writeIndex(userData);
    const db = writeSqliteProfile(userData, 'p1', JSON.stringify(SETTINGS));
    const env = { ORCA_USER_DATA_PATH: userData, HOME: base, BEAST_MODE_SQLITE: 'none' };
    const answer = readOrcaSettings({ env, platform: 'linux' });
    assert.deepEqual(
      { state: answer.state, file: answer.file, defaultSurface: answer.defaultSurface, chatProviders: answer.chatProviders, dshHome: answer.dshHome },
      { state: 'no-sqlite', file: db, defaultSurface: null, chatProviders: {}, dshHome: null }
    );
    assert.match(answer.detail[0], /BEAST_MODE_SQLITE/);
    // The surface of an unread setting is unknown, so the PATH rule of today holds.
    assert.equal(surfaceFor(answer, 'dsh'), 'unknown');
    // An orca-data.json profile needs no database, so the switch does not touch it.
    const older = path.join(base, 'older');
    writeIndex(older);
    writeJsonProfile(older, 'p1', { settings: SETTINGS });
    assert.equal(readOrcaSettings({ env: { ...env, ORCA_USER_DATA_PATH: older }, platform: 'linux' }).state, 'read');
  });
});

test('readOrcaSettings: no index, a bad or unlisted id, an index kept only as .bak, a file that does not parse, and a file over 8 MiB', () => {
  const base = tempDir('faults');
  withCleanup([base], () => {
    const env = (/** @type {string} */ userData) => ({ ORCA_USER_DATA_PATH: userData, HOME: base });
    const read = (/** @type {string} */ userData) => readOrcaSettings({ env: env(userData), platform: 'linux' });

    // No index: none. A missing folder, an empty folder, and an environment with no path all say none.
    const nothing = path.join(base, 'nothing');
    assert.equal(read(nothing).state, 'none');
    fs.mkdirSync(nothing);
    assert.equal(read(nothing).state, 'none');
    assert.equal(readOrcaSettings({ env: {}, platform: 'linux' }).state, 'none');
    assert.equal(readOrcaSettings({ env: { ORCA_USER_DATA_PATH: 'C:\\win\\orca' }, platform: 'linux' }).state, 'none');

    // An id that breaks the id rule, an id that the profiles list lacks, and an index with no list: the read fails closed.
    for (const [name, index] of /** @type {[string, Parameters<typeof writeIndex>[1]][]} */ ([
      ['traversal', { activeProfileId: '../evil', profiles: [{ id: '../evil' }] }],
      ['unlisted', { activeProfileId: 'p1', profiles: [{ id: 'p2' }] }],
      ['no-list', { activeProfileId: 'p1', profiles: 'x' }],
      ['number', { activeProfileId: 7, profiles: [{ id: 7 }] }],
    ])) {
      const dir = path.join(base, name);
      writeIndex(dir, index);
      writeJsonProfile(dir, 'p1', { settings: SETTINGS });
      writeJsonProfile(dir, 'evil', { settings: SETTINGS });
      const answer = read(dir);
      assert.equal(answer.state, 'unreadable', name);
      assert.equal(answer.defaultSurface, null, name);
    }

    // An index kept only as .bak still names the profile, and a good .bak backs up a bad index.
    const bak = path.join(base, 'bak');
    writeIndex(bak, { file: 'orca-profile-index.json.bak' });
    writeJsonProfile(bak, 'p1', { settings: SETTINGS });
    assert.equal(read(bak).state, 'read');
    fs.writeFileSync(path.join(bak, 'orca-profile-index.json'), '{broken');
    assert.equal(read(bak).state, 'read');

    // An index that exists and names a profile with no file: none.
    const hollow = path.join(base, 'hollow');
    writeIndex(hollow);
    assert.equal(read(hollow).state, 'none');

    // A file that does not parse, one that is no object, and one over the cap.
    const text = path.join(base, 'text');
    writeIndex(text);
    writeJsonProfile(text, 'p1', '{not json');
    assert.equal(read(text).state, 'unreadable');
    writeJsonProfile(text, 'p1', '[1]');
    assert.equal(read(text).state, 'unreadable');
    const big = path.join(base, 'big');
    writeIndex(big);
    writeJsonProfile(big, 'p1', ` ${' '.repeat(8 * 1024 * 1024)}{}`);
    const huge = read(big);
    assert.equal(huge.state, 'unreadable');
    assert.match(huge.detail[0], /over 8388608 bytes/);
  });
});

test('surfaceFor: a boolean in chatProviders wins, else the default surface chat gives chat, else terminal, and no read gives unknown', () => {
  const read = (/** @type {Record<string, unknown>} */ patch) => ({ state: 'read', defaultSurface: null, chatProviders: {}, ...patch });
  /** @type {[unknown, string, string][]} */
  const table = [
    [read({}), 'claude', 'terminal'],
    [read({ defaultSurface: 'terminal' }), 'claude', 'terminal'],
    [read({ defaultSurface: 'chat' }), 'claude', 'chat'],
    [read({ defaultSurface: 'chat', chatProviders: { claude: false } }), 'claude', 'terminal'],
    [read({ defaultSurface: 'chat', chatProviders: { claude: false } }), 'dsh', 'chat'],
    [read({ defaultSurface: 'terminal', chatProviders: { dsh: true } }), 'dsh', 'chat'],
    [read({ chatProviders: { dsh: true } }), 'opencode', 'terminal'],
    [read({ defaultSurface: 'chat', chatProviders: { dsh: 'yes' } }), 'dsh', 'chat'],
    [{ state: 'none', defaultSurface: 'chat', chatProviders: { dsh: true } }, 'dsh', 'unknown'],
    [{ state: 'no-sqlite', defaultSurface: null, chatProviders: {} }, 'dsh', 'unknown'],
    [{ state: 'unreadable', defaultSurface: null, chatProviders: {} }, 'dsh', 'unknown'],
    [null, 'dsh', 'unknown'],
    [undefined, 'dsh', 'unknown'],
  ];
  for (const [settings, harness, expected] of table) {
    assert.equal(surfaceFor(/** @type {any} */ (settings), harness), expected, JSON.stringify([settings, harness]));
  }
});

test('detect: each harness and variant carries a surface, where it came from, and chat; a command line is a terminal', () => {
  const home = tempDir('surface');
  const root = makeProject({
    harnesses: ['claude', 'dsh'],
    config: {
      version: 1,
      agents: {
        dsh: { command: 'dsh --profile mine' },
        'claude-opus': { harness: 'claude' },
        'claude-cli': { harness: 'claude', args: ['--fast'] },
      },
    },
  });
  const bin = makeBin(['claude', 'dsh']);
  withCleanup([home, root, bin], () => {
    // No settings read: unknown, except where the command line decides.
    let { facts } = detectIn(root, { bin });
    assert.deepEqual(facts.orcaSettings, { state: 'none', file: path.join(BASE_USER_DATA, 'orca-profile-index.json'), defaultSurface: null, chatProviders: {}, detail: facts.orcaSettings.detail });
    const pick = (/** @type {any[]} */ list, /** @type {string} */ key, /** @type {string} */ value) => list.find((entry) => entry[key] === value);
    const shape = (/** @type {any} */ entry) => [entry.surface, entry.surfaceFrom, entry.chat];
    assert.deepEqual(shape(pick(facts.harnesses, 'id', 'claude')), ['unknown', 'unknown', true]);
    assert.deepEqual(shape(pick(facts.harnesses, 'id', 'dsh')), ['terminal', 'command', false]);
    assert.deepEqual(shape(pick(facts.variants, 'name', 'claude-opus')), ['unknown', 'unknown', true]);
    assert.deepEqual(shape(pick(facts.variants, 'name', 'claude-cli')), ['terminal', 'command', false]);

    // Claude set to Chat in Orca: the harness and the variant with no command line follow it.
    const userData = path.join(home, 'user-data');
    writeIndex(userData);
    writeJsonProfile(userData, 'p1', { settings: { agentDefaultSurface: 'terminal', nativeChatProviders: { claude: true, dsh: true } } });
    ({ facts } = detectIn(root, { bin, env: { ORCA_USER_DATA_PATH: userData, HOME: home } }));
    assert.equal(facts.orcaSettings.state, 'read');
    assert.deepEqual(facts.orcaSettings.chatProviders, { claude: true, dsh: true });
    assert.equal(facts.orcaSettings.defaultSurface, 'terminal');
    assert.deepEqual(shape(pick(facts.harnesses, 'id', 'claude')), ['chat', 'orca-setting', true]);
    assert.deepEqual(shape(pick(facts.harnesses, 'id', 'dsh')), ['terminal', 'command', false], 'a command line beats the Orca setting');
    assert.deepEqual(shape(pick(facts.variants, 'name', 'claude-opus')), ['chat', 'orca-setting', true]);
    assert.deepEqual(shape(pick(facts.variants, 'name', 'claude-cli')), ['terminal', 'command', false]);

    // The default surface applies when no agent has its own choice.
    writeJsonProfile(userData, 'p1', { settings: { agentDefaultSurface: 'chat' } });
    ({ facts } = detectIn(root, { bin, env: { ORCA_USER_DATA_PATH: userData, HOME: home } }));
    assert.deepEqual(shape(pick(facts.harnesses, 'id', 'claude')), ['chat', 'orca-setting', true]);
    writeJsonProfile(userData, 'p1', { settings: {} });
    ({ facts } = detectIn(root, { bin, env: { ORCA_USER_DATA_PATH: userData, HOME: home } }));
    assert.deepEqual(shape(pick(facts.harnesses, 'id', 'claude')), ['terminal', 'orca-setting', true]);
  });
});

test('detect: a dsh chat needs only dsh on PATH, so it is usable with no dsh-tui; a dsh terminal on the agent path still needs dsh-tui', () => {
  const home = tempDir('chat-usable');
  const root = makeProject({ harnesses: ['claude', 'dsh'], config: { version: 1, agents: { 'dsh-plain': { harness: 'dsh' } } } });
  const onlyDsh = makeBin(['claude', 'dsh']);
  const withTui = makeBin(['claude', 'dsh-tui']);
  withCleanup([home, root, onlyDsh, withTui], () => {
    const userData = path.join(home, 'user-data');
    writeIndex(userData);
    const env = { ORCA_USER_DATA_PATH: userData, HOME: home };
    const dshOf = (/** @type {string} */ bin) => {
      const { facts } = detectIn(root, { bin, env });
      return { dsh: facts.harnesses.find((harness) => harness.id === 'dsh'), plain: facts.variants.find((variant) => variant.name === 'dsh-plain'), facts };
    };

    writeJsonProfile(userData, 'p1', { settings: { nativeChatProviders: { dsh: true } } });
    let { dsh, plain, facts } = dshOf(onlyDsh);
    assert.deepEqual([dsh.surface, dsh.command, dsh.onPath, dsh.usable, 'hint' in dsh], ['chat', 'dsh', true, true, false]);
    assert.deepEqual([plain.surface, plain.command, plain.usable, 'hint' in plain], ['chat', 'dsh', true, false]);
    assert.deepEqual(facts.usable, ['claude', 'dsh', 'dsh-plain']);

    // A chat with no dsh on PATH is not usable, also with dsh-tui there.
    ({ dsh, plain } = dshOf(withTui));
    assert.deepEqual([dsh.command, dsh.usable, plain.usable], ['dsh', false, false]);

    // A terminal surface keeps the dsh-tui rule: only dsh is not enough, and dsh-tui is.
    writeJsonProfile(userData, 'p1', { settings: { nativeChatProviders: { dsh: false } } });
    ({ dsh, plain } = dshOf(onlyDsh));
    assert.deepEqual([dsh.surface, dsh.command, dsh.usable, plain.usable], ['terminal', 'dsh-tui', false, false]);
    ({ dsh, plain } = dshOf(withTui));
    assert.deepEqual([dsh.command, dsh.usable, plain.usable], ['dsh-tui', true, true]);

    // An unknown surface (no settings file) keeps the rule of today.
    fs.rmSync(userData, { recursive: true, force: true });
    ({ dsh } = dshOf(onlyDsh));
    assert.deepEqual([dsh.surface, dsh.command, dsh.usable], ['unknown', 'dsh-tui', false]);
  });
});

test('detect: the dsh-tui hint names the chat route, and the old sentence about chat tabs is gone', () => {
  const root = makeProject({ harnesses: ['claude', 'dsh'] });
  const bin = makeBin(['claude', 'dsh']);
  withCleanup([root, bin], () => {
    const { hint } = detectIn(root, { bin }).facts.harnesses.find((harness) => harness.id === 'dsh');
    assert.match(hint, /only the official dsh is on PATH/);
    assert.match(hint, /npm install -g @deepseek-harness-tui\/dsh-tui/);
    assert.match(hint, /set dsh to Chat in Orca \(Settings > Agents\), which needs only dsh/);
    assert.match(hint, /add the Beast Mode bundle to the acp profile \(dsh plugin --profile acp add beast-mode\)/);
    assert.doesNotMatch(hint, /do not run chat tabs yet/);
  });
});

/**
 * Write the `acp` profile `package.json` of a dsh home.
 *
 * @param {string} dshHome
 * @param {string | Record<string, unknown>} data A string is written as it is.
 */
function writeAcp(dshHome, data) {
  const dir = path.join(dshHome, 'profiles', 'acp');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), typeof data === 'string' ? data : JSON.stringify(data));
}

const ACP_WITH_BUNDLE = { name: 'p', dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', 'beast-mode'] } } };
const ACP_WITHOUT_BUNDLE = { name: 'p', dsh: { profile: { bundles: ['@deepseek-ai/dsh-base'] } } };

test('acpBundleOf: present, no-profile, no-bundle, and unreadable (a file that does not parse, is no object, is over 64 KiB, or is a folder)', () => {
  const dir = tempDir('acp');
  withCleanup([dir], () => {
    assert.equal(acpBundleOf(path.join(dir, 'missing')), 'no-profile');
    assert.equal(acpBundleOf(dir), 'no-profile');
    writeAcp(dir, ACP_WITH_BUNDLE);
    assert.equal(acpBundleOf(dir), 'present');
    writeAcp(dir, ACP_WITHOUT_BUNDLE);
    assert.equal(acpBundleOf(dir), 'no-bundle');
    for (const text of ['{}', '{"dsh":{}}', '{"dsh":{"profile":{}}}', '{"dsh":{"profile":{"bundles":"beast-mode"}}}', '{"dsh":{"profile":{"bundles":["beast-mode-x"]}}}']) {
      writeAcp(dir, text);
      assert.equal(acpBundleOf(dir), 'no-bundle', text);
    }
    for (const text of ['{broken', '[]', 'null', '"beast-mode"']) {
      writeAcp(dir, text);
      assert.equal(acpBundleOf(dir), 'unreadable', text);
    }
    // Over the 64 KiB cap: unreadable, though the bundle is in it.
    writeAcp(dir, `${JSON.stringify(ACP_WITH_BUNDLE)}${' '.repeat(DSH_PROFILE_MAX_BYTES)}`);
    assert.equal(acpBundleOf(dir), 'unreadable');
    // The file at the cap exactly still reads.
    const exact = JSON.stringify(ACP_WITH_BUNDLE);
    writeAcp(dir, exact + ' '.repeat(DSH_PROFILE_MAX_BYTES - exact.length));
    assert.equal(acpBundleOf(dir), 'present');
    // A folder where the file belongs.
    fs.rmSync(path.join(dir, 'profiles', 'acp', 'package.json'));
    fs.mkdirSync(path.join(dir, 'profiles', 'acp', 'package.json'));
    assert.equal(acpBundleOf(dir), 'unreadable');
  });
});

test('detect: dshChat is null with no dsh harness, and reports each chat home with its acp bundle when dsh is installed', () => {
  const home = tempDir('chat-homes');
  const noDsh = makeProject({ harnesses: ['claude'] });
  const root = makeProject({ harnesses: ['claude', 'dsh'] });
  const bin = makeBin(['claude', 'dsh', 'dsh-tui']);
  withCleanup([home, noDsh, root, bin], () => {
    assert.equal(detectIn(noDsh, { bin, env: { HOME: home } }).facts.dshChat, null);
    const dshHome = path.join(home, '.dsh');

    // ~/.dsh has no acp profile: a terminal surface and dsh-tui on PATH give no hint.
    let chat = detectIn(root, { bin, env: { HOME: home } }).facts.dshChat;
    assert.deepEqual(chat, { homes: [{ home: dshHome, source: 'default', bundle: 'no-profile' }], ready: false });

    writeAcp(dshHome, ACP_WITH_BUNDLE);
    chat = detectIn(root, { bin, env: { HOME: home } }).facts.dshChat;
    assert.deepEqual(chat, { homes: [{ home: dshHome, source: 'default', bundle: 'present' }], ready: true });

    // A second home from the environment: the DSH_HOME of the environment comes first.
    const envHome = path.join(home, 'dsh-env');
    writeAcp(envHome, ACP_WITHOUT_BUNDLE);
    chat = detectIn(root, { bin, env: { HOME: home, DSH_HOME: envHome } }).facts.dshChat;
    assert.deepEqual(chat.homes, [
      { home: envHome, source: 'environment', bundle: 'no-bundle' },
      { home: dshHome, source: 'default', bundle: 'present' },
    ]);
    assert.equal(chat.ready, true, 'one home with the bundle is enough');
    assert.equal('hint' in chat, false);
  });
});

test('detect: dshChat.hint when no home holds the bundle and a dsh chat is the surface or only the official dsh is on PATH, per acp case', () => {
  const home = tempDir('chat-hint');
  const root = makeProject({ harnesses: ['claude', 'dsh'] });
  const onlyDsh = makeBin(['claude', 'dsh']);
  const withTui = makeBin(['claude', 'dsh', 'dsh-tui']);
  withCleanup([home, root, onlyDsh, withTui], () => {
    const dshHome = path.join(home, '.dsh');
    const userData = path.join(home, 'user-data');
    writeIndex(userData);
    const chatSurface = { ORCA_USER_DATA_PATH: userData, HOME: home };
    writeJsonProfile(userData, 'p1', { settings: { nativeChatProviders: { dsh: true } } });
    const chatOf = (/** @type {string} */ bin, /** @type {Record<string, string>} */ env = chatSurface) => detectIn(root, { bin, env }).facts.dshChat;

    // Each acp case with a dsh chat surface names ~/.dsh and the command, with no DSH_HOME prefix for the default home.
    /** @type {[string, (() => void) | null, string, string][]} */
    const cases = [
      ['no-profile', null, 'no-profile', `The dsh home ${dshHome} has no acp profile`],
      ['no-bundle', () => writeAcp(dshHome, ACP_WITHOUT_BUNDLE), 'no-bundle', `The acp profile of the dsh home ${dshHome} does not list the beast-mode bundle`],
      ['unreadable', () => writeAcp(dshHome, '{broken'), 'unreadable', `The acp profile of the dsh home ${dshHome} cannot be read`],
      [
        'over 64 KiB',
        () => writeAcp(dshHome, `${JSON.stringify(ACP_WITH_BUNDLE)}${' '.repeat(DSH_PROFILE_MAX_BYTES)}`),
        'unreadable',
        `The acp profile of the dsh home ${dshHome} cannot be read`,
      ],
    ];
    for (const [name, make, bundle, sentence] of cases) {
      make?.();
      const chat = chatOf(withTui);
      assert.equal(chat.homes[0].bundle, bundle, name);
      assert.equal(chat.ready, false, name);
      assert.ok(chat.hint.includes(sentence), `${name}: ${chat.hint}`);
      assert.ok(chat.hint.endsWith(`Add the bundle with: ${DSH_HOME_TEXT}`), `${name}: ${chat.hint}`);
      assert.doesNotMatch(chat.hint, /DSH_HOME=/, name);
    }

    // The bundle is present: ready, and no hint, also with a chat surface.
    writeAcp(dshHome, ACP_WITH_BUNDLE);
    assert.deepEqual(chatOf(onlyDsh), { homes: [{ home: dshHome, source: 'default', bundle: 'present' }], ready: true });

    // No bundle and a terminal surface with dsh-tui on PATH: no hint. Only the official dsh on PATH: the hint, with no chat setting.
    writeAcp(dshHome, ACP_WITHOUT_BUNDLE);
    writeJsonProfile(userData, 'p1', { settings: { nativeChatProviders: { dsh: false } } });
    assert.equal('hint' in chatOf(withTui), false);
    assert.match(chatOf(onlyDsh).hint, new RegExp(`Add the bundle with: ${DSH_HOME_TEXT}$`));
    fs.rmSync(userData, { recursive: true, force: true });
    assert.equal('hint' in chatOf(withTui), false, 'an unknown surface with dsh-tui on PATH gives no hint');
    assert.match(chatOf(onlyDsh).hint, /dsh plugin --profile acp add beast-mode/);
  });
});

test('detect: dshChat names the home of the Orca agent settings first, a home other than ~/.dsh gets a DSH_HOME prefix, and a wrapper home never counts', () => {
  const home = tempDir('chat-settings-home');
  const wrapperBin = makeBin(['claude', 'dsh']);
  const root = makeProject({ harnesses: ['claude', 'dsh'], config: { version: 1, agents: { dsh: { command: 'dsh-personal' } } } });
  withCleanup([home, wrapperBin, root], () => {
    fs.writeFileSync(path.join(wrapperBin, 'dsh-personal'), '#!/bin/sh\nexport DSH_HOME="$HOME/.dsh-personal"\nexec dsh-tui "$@"\n', { mode: 0o755 });
    const userData = path.join(home, 'user-data');
    writeIndex(userData);
    const settingsHome = path.join(home, 'orca-dsh');
    writeJsonProfile(userData, 'p1', { settings: { nativeChatProviders: { dsh: true }, agentDefaultEnv: { dsh: { DSH_HOME: settingsHome } } } });
    const envHome = path.join(home, 'dsh-env');
    const env = { ORCA_USER_DATA_PATH: userData, HOME: home, DSH_HOME: envHome };
    // The wrapper sets DSH_HOME to ~/.dsh-personal, and the wrapper home is not in the list.
    const chat = detectIn(root, { bin: wrapperBin, env }).facts.dshChat;
    assert.deepEqual(chat.homes, [
      { home: settingsHome, source: 'orca-settings', bundle: 'no-profile' },
      { home: envHome, source: 'environment', bundle: 'no-profile' },
      { home: path.join(home, '.dsh'), source: 'default', bundle: 'no-profile' },
    ]);
    assert.ok(!chat.homes.some((entry) => entry.home.endsWith('.dsh-personal')));
    assert.ok(chat.hint.includes(`The dsh home ${settingsHome} has no acp profile`), chat.hint);
    assert.ok(chat.hint.endsWith(`Add the bundle with: DSH_HOME=${settingsHome} ${DSH_HOME_TEXT}`), chat.hint);

    // The first home that holds the bundle is enough, wherever it is.
    writeAcp(envHome, ACP_WITH_BUNDLE);
    const ready = detectIn(root, { bin: wrapperBin, env }).facts.dshChat;
    assert.equal(ready.ready, true);
    assert.equal('hint' in ready, false);

    // With no Orca settings read, the environment home comes first and is named.
    fs.rmSync(envHome, { recursive: true, force: true });
    fs.rmSync(userData, { recursive: true, force: true });
    const second = detectIn(root, { bin: wrapperBin, env }).facts.dshChat;
    assert.deepEqual(second.homes.map((entry) => entry.source), ['environment', 'default']);
  });
});

test('detect: a home with a space in its path is quoted in the DSH_HOME prefix, and an environment with no HOME names no home', () => {
  const base = tempDir('chat-space');
  const root = makeProject({ harnesses: ['claude', 'dsh'] });
  const bin = makeBin(['claude', 'dsh']);
  withCleanup([base, root, bin], () => {
    const spaced = path.join(base, 'my dsh');
    const chat = detectIn(root, { bin, env: { HOME: base, DSH_HOME: spaced } }).facts.dshChat;
    assert.ok(chat.hint.endsWith(`Add the bundle with: DSH_HOME="${spaced}" ${DSH_HOME_TEXT}`), chat.hint);
    // With no HOME and no DSH_HOME there is no home to read, and the hint still names the command.
    const facts = detect({ runner: fakeRunner(RUNNING).runner, orca: FAKE_ORCA, projectRoot: root, env: { PATH: bin }, platform: 'linux' });
    assert.deepEqual(facts.dshChat.homes, []);
    assert.equal(facts.dshChat.ready, false);
    assert.match(facts.dshChat.hint, /No dsh home was found/);
    assert.ok(facts.dshChat.hint.endsWith(`Add the bundle with: ${DSH_HOME_TEXT}`));
    assert.equal(facts.orcaSettings.state, 'none');
  });
});

test('agentCommand: a chat surface runs the binary of the harness, and every other surface keeps the rule of today', () => {
  assert.equal(agentCommand({}, 'dsh', 'chat'), 'dsh');
  assert.equal(agentCommand({ 'dsh-plain': { harness: 'dsh' } }, 'dsh-plain', 'chat'), 'dsh');
  assert.equal(agentCommand({}, 'antigravity', 'chat'), 'agy');
  assert.equal(agentCommand({}, 'claude', 'chat'), 'claude');
  assert.equal(agentCommand({ dsh: { command: 'dsh-personal --x' } }, 'dsh', 'chat'), 'dsh-personal', 'a command line wins');
  for (const surface of /** @type {const} */ (['terminal', 'unknown'])) assert.equal(agentCommand({}, 'dsh', surface), 'dsh-tui');
  assert.equal(agentCommand({}, 'dsh'), 'dsh-tui');
});

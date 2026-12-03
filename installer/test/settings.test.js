// installer/test/settings.test.js
//
// Covers lib/settings.js, the harness-local store of implementation.md
// section 5.12, and the "settings" argument of render(): the store and
// render cases 1 to 4 of section 11.1 "Phase 3 core", plus merge() and
// checkValue(). The core names no harness, so a stub check and a stub
// adapter stand in for any adapter that writes an agent model. The last
// test pins that rule for installer/lib and the CLI.
//
// Every store lives under a fresh temp project root. No test writes into
// this repo.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { adapters } from '../adapters/index.js';
import claude from '../adapters/claude.js';
import { UsageError } from '../lib/errors.js';
import { render } from '../lib/plan.js';
import { findPluginRoot, readSource } from '../lib/source.js';
import {
  SCHEMA,
  SETTINGS_FILE,
  checkValue,
  emptySettings,
  merge,
  read,
  resolve,
  settingsPath,
  write,
} from '../lib/settings.js';
import { createFixturePluginRoot, createTempProjectRoot, removeFixture } from './helpers.js';

const PLUGIN_ROOT = findPluginRoot(import.meta.dirname);

/** The harness root of every store in this file. */
const ROOT = '.stub';

/** The refusal sentence of the stub check. */
const STUB_REASON = 'The stub check takes "<a>/<b>" or "<a>/<b>#<c>" only.';

/**
 * A stub agent model check: lowercase "<a>/<b>", with an optional "#<c>".
 *
 * @param {string} value
 * @returns {string | null}
 */
function stubCheck(value) {
  return /^[a-z]+\/[a-z]+(#[a-z]+)?$/.test(value) ? null : STUB_REASON;
}

/**
 * Write raw store text into a project, and return the store path.
 *
 * @param {string} projectRoot
 * @param {string} text
 * @returns {string}
 */
function writeStore(projectRoot, text) {
  const file = settingsPath(projectRoot, ROOT);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

/**
 * Assert that fn raises a UsageError (exit 2) whose message names the file
 * and that carries a cause and a fix.
 *
 * @param {() => unknown} fn
 * @param {string} file
 * @param {string} label
 * @returns {UsageError}
 */
function assertStoreError(fn, file, label) {
  /** @type {any} */
  let caught = null;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  assert.ok(caught instanceof UsageError, `${label}: expected a UsageError, got ${caught}`);
  assert.equal(caught.exitCode, 2, label);
  assert.ok(caught.message.includes(file), `${label}: the message names the file: ${caught.message}`);
  assert.ok(typeof caught.causeText === 'string' && caught.causeText.length > 0, `${label}: a cause`);
  assert.ok(typeof caught.fix === 'string' && caught.fix.length > 0, `${label}: a fix`);
  return caught;
}

test('settingsPath() names .beast-mode-settings.json inside the harness root', () => {
  assert.equal(SETTINGS_FILE, '.beast-mode-settings.json');
  assert.equal(settingsPath('/p', ROOT), path.join('/p', ROOT, SETTINGS_FILE));
  assert.equal(settingsPath('/p', 'a/b'), path.join('/p', 'a', 'b', SETTINGS_FILE));
});

test('read() of a missing store returns an empty agentModels', () => {
  const projectRoot = createTempProjectRoot();
  try {
    const file = settingsPath(projectRoot, ROOT);
    assert.deepEqual(read({ path: file }), { agentModels: {} });
    assert.deepEqual(read({ path: file, check: stubCheck }), { agentModels: {} });
    assert.deepEqual(emptySettings(), { agentModels: {} });
    // A read creates nothing.
    assert.deepEqual(fs.readdirSync(projectRoot), []);
  } finally {
    removeFixture(projectRoot);
  }
});

test('read() of a valid store returns its values, with sorted keys', () => {
  const projectRoot = createTempProjectRoot();
  try {
    const file = writeStore(
      projectRoot,
      JSON.stringify({
        schema: SCHEMA,
        agentModels: { two: 'p/m#high', one: 'p/m' },
        aNewerKey: true,
      })
    );
    const settings = read({ path: file, check: stubCheck });
    assert.deepEqual(settings, { agentModels: { one: 'p/m', two: 'p/m#high' } });
    assert.deepEqual(Object.keys(settings.agentModels), ['one', 'two']);
    // With no check, the read checks the shape only.
    assert.deepEqual(read({ path: file }), settings);
  } finally {
    removeFixture(projectRoot);
  }
});

test('read() raises UsageError for a bad store, and the message names the file', () => {
  const cases = [
    { label: 'bad JSON', text: '{ "schema": 1, ' },
    { label: 'an empty file', text: '' },
    { label: 'a JSON array', text: '[]' },
    { label: 'JSON null', text: 'null' },
    { label: 'a JSON string', text: '"p/m"' },
    { label: 'another schema', text: '{ "schema": 2, "agentModels": {} }' },
    { label: 'a string schema', text: '{ "schema": "1", "agentModels": {} }' },
    { label: 'no schema', text: '{ "agentModels": {} }' },
    { label: 'no agentModels', text: '{ "schema": 1 }' },
    { label: 'an array agentModels', text: '{ "schema": 1, "agentModels": [] }' },
    { label: 'a string agentModels', text: '{ "schema": 1, "agentModels": "p/m" }' },
    { label: 'a null agentModels', text: '{ "schema": 1, "agentModels": null }' },
    { label: 'a number value', text: '{ "schema": 1, "agentModels": { "one": 5 } }' },
    { label: 'a null value', text: '{ "schema": 1, "agentModels": { "one": null } }' },
    { label: 'an object value', text: '{ "schema": 1, "agentModels": { "one": { "model": "p/m" } } }' },
  ];

  const projectRoot = createTempProjectRoot();
  try {
    for (const c of cases) {
      const file = writeStore(projectRoot, c.text);
      assertStoreError(() => read({ path: file }), file, c.label);
      // A refused read leaves the file as it was.
      assert.equal(fs.readFileSync(file, 'utf8'), c.text, c.label);
    }

    const schemaError = assertStoreError(
      () => read({ path: writeStore(projectRoot, '{ "schema": 2, "agentModels": {} }') }),
      settingsPath(projectRoot, ROOT),
      'schema cause'
    );
    assert.match(schemaError.causeText, /Expected "schema": 1, found "schema": 2\./);

    const valueError = assertStoreError(
      () => read({ path: writeStore(projectRoot, '{ "schema": 1, "agentModels": { "one": 5 } }') }),
      settingsPath(projectRoot, ROOT),
      'value cause'
    );
    assert.match(valueError.causeText, /"one"/);
  } finally {
    removeFixture(projectRoot);
  }
});

test('read() with a check raises UsageError for a value the check refuses, and names the file, the agent, and the reason', () => {
  const projectRoot = createTempProjectRoot();
  try {
    const file = writeStore(
      projectRoot,
      JSON.stringify({ schema: 1, agentModels: { one: 'p/m', two: 'Not A Model' } })
    );
    const err = assertStoreError(() => read({ path: file, check: stubCheck }), file, 'refused value');
    assert.match(err.message, /"two"/);
    assert.ok(err.causeText.includes('Not A Model'), err.causeText);
    assert.ok(err.causeText.includes(STUB_REASON), err.causeText);
    assert.ok(err.fix.includes(file), err.fix);

    // A stored empty string reaches the check like any other value.
    const empty = writeStore(projectRoot, JSON.stringify({ schema: 1, agentModels: { one: '' } }));
    assertStoreError(() => read({ path: empty, check: stubCheck }), empty, 'empty stored value');
  } finally {
    removeFixture(projectRoot);
  }
});

test('read() raises UsageError for a store path that cannot be read', () => {
  const projectRoot = createTempProjectRoot();
  try {
    const file = settingsPath(projectRoot, ROOT);
    fs.mkdirSync(file, { recursive: true });
    assertStoreError(() => read({ path: file }), file, 'a directory at the store path');
  } finally {
    removeFixture(projectRoot);
  }
});

test('checkValue() passes null through and refuses every other return of the check', () => {
  assert.equal(checkValue(() => null, 'p/m'), null);
  assert.equal(checkValue(() => 'The rule.', 'p/m'), 'The rule.');
  for (const bad of [undefined, false, true, '', 0]) {
    const reason = checkValue(() => bad, 'p/m');
    assert.equal(typeof reason, 'string', `return ${String(bad)}`);
    assert.ok(reason.length > 0, `return ${String(bad)}`);
  }
  // The check receives the value.
  let seen = null;
  checkValue((value) => {
    seen = value;
    return null;
  }, 'p/m#high');
  assert.equal(seen, 'p/m#high');
});

test('merge() sets and replaces a key, removes a key for an empty value, sorts the keys, and changes neither input', () => {
  const stored = { agentModels: { two: 'p/old', three: 'p/m' } };
  const flags = new Map([
    ['two', 'p/new'],
    ['one', 'p/m#high'],
    ['three', ''],
    ['absent', ''],
  ]);
  const merged = merge(stored, flags);
  assert.deepEqual(merged, { agentModels: { one: 'p/m#high', two: 'p/new' } });
  assert.deepEqual(Object.keys(merged.agentModels), ['one', 'two']);
  assert.deepEqual(stored, { agentModels: { two: 'p/old', three: 'p/m' } });
  assert.equal(flags.size, 4);
  // No flag returns the stored values, sorted.
  assert.deepEqual(Object.keys(merge(stored, new Map()).agentModels), ['three', 'two']);
});

test('resolve() merges the flags over the stored values, drops each key of an agent the source does not ship, and names the changed agents', () => {
  const projectRoot = createTempProjectRoot();
  try {
    // "gone" and "older" name no shipped agent, and their values would
    // fail the check and the string rule.
    const text = JSON.stringify({
      schema: SCHEMA,
      agentModels: { two: 'p/old', three: 'p/m', four: 'p/m', gone: 'Not A Model', older: 5 },
    });
    const file = writeStore(projectRoot, text);
    const flags = new Map([
      ['two', 'p/new'],
      ['one', 'p/m#high'],
      ['three', ''],
      ['four', 'p/m'],
      ['five', ''],
    ]);
    const agents = ['five', 'four', 'one', 'three', 'two'];

    const result = resolve({ path: file, flags, agents, check: stubCheck, command: 'cmd' });
    // "four" repeats its stored value and "five" removes a key the store
    // lacks, so neither one changed.
    assert.deepEqual(result, {
      settings: { agentModels: { four: 'p/m', one: 'p/m#high', two: 'p/new' } },
      dropped: ['gone', 'older'],
      changed: ['one', 'three', 'two'],
    });
    assert.deepEqual(Object.keys(result.settings.agentModels), ['four', 'one', 'two']);
    assert.equal(fs.readFileSync(file, 'utf8'), text, 'a resolve writes nothing');
    assert.equal(flags.size, 5);

    // With no flag, the stored values of the shipped agents pass through.
    assert.deepEqual(resolve({ path: file, flags: new Map(), agents, check: stubCheck, command: 'cmd' }), {
      settings: { agentModels: { four: 'p/m', three: 'p/m', two: 'p/old' } },
      dropped: ['gone', 'older'],
      changed: [],
    });

    // A missing store resolves to the flags alone, and creates nothing.
    const missing = settingsPath(projectRoot, '.absent');
    const fromFlags = resolve({
      path: missing,
      flags: new Map([['one', 'p/m'], ['two', '']]),
      agents: ['one', 'two'],
      check: stubCheck,
      command: 'cmd',
    });
    assert.deepEqual(fromFlags, { settings: { agentModels: { one: 'p/m' } }, dropped: [], changed: ['one'] });
    assert.equal(fs.existsSync(path.dirname(missing)), false);
  } finally {
    removeFixture(projectRoot);
  }
});

test('resolve() lets a flag replace or remove a bad stored value, and refuses one that no flag names with both flags in the fix', () => {
  const projectRoot = createTempProjectRoot();
  try {
    const agents = ['one', 'two'];
    const command = 'beast-mode upgrade some-harness';

    for (const bad of ['Not A Model', '', 5, null, { model: 'p/m' }, ['p/m']]) {
      const label = JSON.stringify(bad);
      const file = writeStore(projectRoot, JSON.stringify({ schema: 1, agentModels: { one: bad, two: 'p/m' } }));

      // A flag for another agent leaves the bad value in place.
      const err = assertStoreError(
        () => resolve({ path: file, flags: new Map([['two', 'p/n']]), agents, check: stubCheck, command }),
        file,
        label
      );
      if (typeof bad === 'string') {
        assert.match(err.message, /holds a bad model for the agent "one"\./, label);
        assert.equal(err.causeText, `The key "one" holds "${bad}". ${STUB_REASON}`, label);
      } else {
        assert.match(err.message, /holds a model that is not a string\./, label);
        assert.match(err.causeText, /^The key "one" of "agentModels" holds /, label);
      }
      assert.equal(
        err.fix,
        `Fix the value of "one" in "${file}", or run "${command} --agent-model one=<value>" to replace it, ` +
          `or "${command} --agent-model one=" to remove it.`,
        label
      );

      // A flag for the agent replaces it, and an empty flag removes it.
      assert.deepEqual(
        resolve({ path: file, flags: new Map([['one', 'p/n']]), agents, check: stubCheck, command }),
        { settings: { agentModels: { one: 'p/n', two: 'p/m' } }, dropped: [], changed: ['one'] },
        label
      );
      assert.deepEqual(
        resolve({ path: file, flags: new Map([['one', '']]), agents, check: stubCheck, command }),
        { settings: { agentModels: { two: 'p/m' } }, dropped: [], changed: ['one'] },
        label
      );
    }

    // No flag value reaches the check: the caller checks the flags first.
    const seen = [];
    const file = writeStore(projectRoot, JSON.stringify({ schema: 1, agentModels: { two: 'p/m' } }));
    resolve({
      path: file,
      flags: new Map([['one', 'p/n']]),
      agents,
      check: (value) => {
        seen.push(value);
        return null;
      },
      command,
    });
    assert.deepEqual(seen, ['p/m']);
  } finally {
    removeFixture(projectRoot);
  }
});

test('resolve() raises UsageError for a bad file with or without a flag, because no flag repairs the file', () => {
  const projectRoot = createTempProjectRoot();
  try {
    const texts = [
      '{ "schema": 1, ',
      '[]',
      '{ "schema": 2, "agentModels": {} }',
      '{ "agentModels": {} }',
      '{ "schema": 1 }',
      '{ "schema": 1, "agentModels": [] }',
    ];
    for (const text of texts) {
      const file = writeStore(projectRoot, text);
      for (const flags of [new Map(), new Map([['one', 'p/m']]), new Map([['one', '']])]) {
        assertStoreError(
          () => resolve({ path: file, flags, agents: ['one'], check: stubCheck, command: 'cmd' }),
          file,
          `${text} with ${flags.size} flag`
        );
      }
      assert.equal(fs.readFileSync(file, 'utf8'), text, text);
    }

    const dir = settingsPath(projectRoot, '.dir');
    fs.mkdirSync(dir, { recursive: true });
    assertStoreError(
      () => resolve({ path: dir, flags: new Map([['one', 'p/m']]), agents: ['one'], check: stubCheck, command: 'cmd' }),
      dir,
      'a directory at the store path'
    );
  } finally {
    removeFixture(projectRoot);
  }
});

test('write() sorts the keys, indents two spaces, and ends with one newline', () => {
  const projectRoot = createTempProjectRoot();
  try {
    // The harness root does not exist yet, so write() creates it.
    const file = settingsPath(projectRoot, ROOT);
    write(file, { agentModels: { 'solution-architect': 'p/m#high', 'feature-orchestrator': 'p/m:free' } });

    const expected =
      '{\n' +
      '  "schema": 1,\n' +
      '  "agentModels": {\n' +
      '    "feature-orchestrator": "p/m:free",\n' +
      '    "solution-architect": "p/m#high"\n' +
      '  }\n' +
      '}\n';
    const text = fs.readFileSync(file, 'utf8');
    assert.equal(text, expected);
    assert.ok(text.endsWith('}\n') && !text.endsWith('\n\n'));

    // The written store reads back to the same values.
    assert.deepEqual(read({ path: file }), {
      agentModels: { 'feature-orchestrator': 'p/m:free', 'solution-architect': 'p/m#high' },
    });

    write(file, emptySettings());
    assert.equal(fs.readFileSync(file, 'utf8'), '{\n  "schema": 1,\n  "agentModels": {}\n}\n');
  } finally {
    removeFixture(projectRoot);
  }
});

/**
 * The Claude adapter with a recording mapFrontmatter(). Each call lands in
 * "calls" with the entry, the data, and the settings that the core passed.
 * The map renders "description" plus a stored "model" for an agent, and
 * keeps the source bytes of every other entry.
 *
 * @returns {{ adapter: import('../adapters/index.js').Adapter, calls: { entry: any, data: any, settings: any }[] }}
 */
function recordingAdapter() {
  /** @type {{ entry: any, data: any, settings: any }[]} */
  const calls = [];
  const adapter = {
    ...claude,
    mapFrontmatter(entry, data, settings) {
      calls.push({ entry, data, settings });
      if (entry.kind !== 'agent') return null;
      /** @type {Record<string, string>} */
      const out = { description: data?.description ?? '' };
      if (Object.hasOwn(settings.agentModels, entry.name)) out.model = settings.agentModels[entry.name];
      return out;
    },
  };
  return { adapter, calls };
}

/**
 * @param {string} pluginRoot
 */
function readFixtureSource(pluginRoot) {
  return readSource({ pluginRoot, harnessId: claude.id, glossaryHarnessId: claude.glossaryHarnessId });
}

test('render() passes settings to mapFrontmatter(), the probe call included', () => {
  const pluginRoot = createFixturePluginRoot({ skillName: 'one-skill', agentName: 'one' });
  try {
    const source = readFixtureSource(pluginRoot);
    const { adapter, calls } = recordingAdapter();
    const settings = { agentModels: { one: 'p/m#high' } };

    const { rendered } = render({ source, adapter, settings });

    assert.ok(calls.length > 0);
    for (const call of calls) {
      assert.equal(call.settings, settings, `the call for ${call.entry.sourcePath} takes the caller object`);
    }

    // The agent takes two calls: the probe, with no data, then the real map.
    const agentCalls = calls.filter((call) => call.entry.kind === 'agent');
    assert.equal(agentCalls.length, 2);
    assert.equal(agentCalls[0].data, undefined);
    assert.equal(agentCalls[1].data.description, 'A fixture agent.');

    // Every other entry takes the probe call only, and keeps the fast path.
    for (const kind of ['skill', 'dev-doc', 'format']) {
      const kindCalls = calls.filter((call) => call.entry.kind === kind);
      assert.ok(kindCalls.length > 0, kind);
      assert.ok(kindCalls.every((call) => call.data === undefined), kind);
    }

    // The stored value reaches the rendered agent, quoted by join().
    const agent = rendered.find((item) => item.kind === 'agent');
    assert.equal(agent.content, '---\ndescription: A fixture agent.\nmodel: "p/m#high"\n---\n\nFixture agent body.\n');
  } finally {
    removeFixture(pluginRoot);
  }
});

test('render() passes an empty agentModels when the caller passes none', () => {
  const pluginRoot = createFixturePluginRoot({ skillName: 'one-skill', agentName: 'one' });
  try {
    const source = readFixtureSource(pluginRoot);
    const { adapter, calls } = recordingAdapter();

    const { rendered } = render({ source, adapter });

    assert.ok(calls.length > 0);
    const objects = new Set(calls.map((call) => call.settings));
    assert.equal(objects.size, 1, 'one settings object for the whole render');
    assert.deepEqual([...objects][0], { agentModels: {} });

    const agent = rendered.find((item) => item.kind === 'agent');
    assert.equal(agent.content, '---\ndescription: A fixture agent.\n---\n\nFixture agent body.\n');

    // A second render takes a fresh default, so no render sees a value
    // that an adapter left in the object of another render.
    const second = recordingAdapter();
    render({ source, adapter: second.adapter });
    assert.notEqual(second.calls[0].settings, calls[0].settings);
  } finally {
    removeFixture(pluginRoot);
  }
});

test('the core names no harness: installer/lib and the CLI name no "opencode", and lib/settings.js names no adapter id', () => {
  const libDir = path.join(PLUGIN_ROOT, 'installer', 'lib');
  const files = fs
    .readdirSync(libDir)
    .filter((name) => name.endsWith('.js'))
    .map((name) => path.join(libDir, name));
  files.push(path.join(PLUGIN_ROOT, 'installer', 'bin', 'beast-mode.js'));

  assert.ok(files.some((file) => file.endsWith('settings.js')));
  for (const file of files) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /opencode/i, file);
  }

  const settingsText = fs.readFileSync(path.join(libDir, 'settings.js'), 'utf8');
  for (const id of Object.keys(adapters)) {
    assert.doesNotMatch(settingsText, new RegExp(`\\b${id}\\b`, 'i'), `lib/settings.js names "${id}"`);
  }
});

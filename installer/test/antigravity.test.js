// installer/test/antigravity.test.js
//
// Covers the Antigravity CLI adapter: the destination map under ".agent/",
// the arguments note, the agent frontmatter join, the byte-identical shared
// ".beast-mode/" root, the manifest, the check() shadow and collision
// report, and a project that holds the dsh install and the Antigravity
// install side by side (".agents/" and ".agent/").
//
// Every test runs against the real plugin source (read-only) or a project
// root under os.tmpdir(). No test writes into this repo.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { main } from '../bin/beast-mode.js';
import { findPluginRoot, readSource, validateGlossary } from '../lib/source.js';
import { split as splitFrontmatter } from '../lib/frontmatter.js';
import { parse } from '../lib/glossary.js';
import { render, planInstall } from '../lib/plan.js';
import { apply } from '../lib/apply.js';
import { createReporter } from '../lib/report.js';
import { adapters, getAdapter } from '../adapters/index.js';
import dsh from '../adapters/dsh.js';
import antigravity, { ARGUMENTS_NOTE } from '../adapters/antigravity.js';
import { createTempProjectRoot, FOOTPRINT, removeFixture, snapshotTree } from './helpers.js';

const PLUGIN_ROOT = findPluginRoot(import.meta.dirname);

/** A writable sink that swallows every write, so a test prints nothing. */
function nullStream() {
  return { write: () => true, isTTY: false };
}

/**
 * @param {string | Buffer} content
 * @returns {string}
 */
function text(content) {
  return Buffer.isBuffer(content) ? content.toString('utf8') : content;
}

/**
 * @param {import('../adapters/index.js').Adapter} adapter
 */
function readAndRender(adapter) {
  const source = readSource({
    pluginRoot: PLUGIN_ROOT,
    harnessId: adapter.id,
    glossaryHarnessId: adapter.glossaryHarnessId,
  });
  const { rendered } = render({ source, adapter });
  return { source, rendered };
}

/**
 * @param {import('../adapters/index.js').Adapter} adapter
 * @param {string} projectRoot
 */
function renderInto(adapter, projectRoot) {
  const { source, rendered } = readAndRender(adapter);
  const plan = planInstall({
    rendered,
    projectRoot,
    harnessRoot: adapter.harnessRoot,
    manifest: null,
    includeGitignoreAndDocs: false,
  });
  apply(plan, {
    projectRoot,
    pluginRoot: PLUGIN_ROOT,
    adapter,
    source,
    reporter: createReporter(nullStream()),
    dryRun: false,
    mode: 'render',
  });
}

/**
 * Run one CLI command in this process, with the output collected.
 *
 * @param {string[]} args
 * @param {string} projectRoot
 * @returns {{ status: number, out: string }}
 */
function cli(args, projectRoot) {
  let out = '';
  const sink = {
    write(chunk) {
      out += chunk;
      return true;
    },
    isTTY: false,
  };
  const status = main([...args, '--project', projectRoot, '--plugin-root', PLUGIN_ROOT], {
    stdout: sink,
    stderr: sink,
    cwd: projectRoot,
  });
  return { status, out };
}

/** @returns {string[]} The rendered command skill names, sorted. */
function skillNamesOf() {
  const { rendered } = readAndRender(antigravity);
  return [...new Set(rendered.filter((r) => r.kind === 'skill').map((r) => r.name))].sort();
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// The registry and the glossary
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

test('the registry holds the antigravity adapter, with the harness root .agent', () => {
  assert.equal(adapters.antigravity, antigravity);
  assert.equal(getAdapter('antigravity'), antigravity);
  assert.equal(antigravity.id, 'antigravity');
  assert.equal(antigravity.glossaryHarnessId, 'antigravity');
  assert.equal(antigravity.harnessRoot, '.agent');
});

test('the antigravity glossary passes validateGlossary() and names no tool of another harness', () => {
  const glossary = fs.readFileSync(path.join(PLUGIN_ROOT, 'templates', 'harness', 'antigravity.md'), 'utf8');
  assert.doesNotThrow(() => validateGlossary(glossary, 'templates/harness/antigravity.md', 'antigravity'));
  for (const name of ['ask_question', 'invoke_subagent', 'send_message', 'search_web', 'run_command', 'read_file']) {
    assert.match(glossary, new RegExp(`\`${name}\``), `the glossary must name the ${name} tool`);
  }
  for (const foreign of ['AskUserQuestion', 'ask_user_question', 'SendMessage', 'WebSearch', '`subagent`']) {
    assert.ok(!glossary.includes(foreign), `the glossary must not name ${foreign}`);
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// destination(), the arguments note, the agent join
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

test('destination() maps every skill to .agent/skills/<name>/SKILL.md, and each agent to .agent/skills/<name>.md', () => {
  const { rendered } = readAndRender(antigravity);
  const skills = rendered.filter((r) => r.kind === 'skill' && r.destination.endsWith('/SKILL.md'));
  assert.equal(skills.length, FOOTPRINT.skills);
  for (const item of skills) {
    assert.equal(item.destination, `.agent/skills/${item.name}/SKILL.md`);
  }

  const agents = rendered.filter((r) => r.kind === 'agent');
  assert.deepEqual(
    agents.map((a) => a.destination).sort(),
    ['.agent/skills/feature-orchestrator.md', '.agent/skills/solution-architect.md']
  );
});

test('a skill that holds $ARGUMENTS gains the arguments note, and the body under it stays byte-identical', () => {
  const { rendered } = readAndRender(antigravity);
  let withNote = 0;
  for (const item of rendered.filter((r) => r.kind === 'skill' && r.destination.endsWith('/SKILL.md'))) {
    const src = splitFrontmatter(fs.readFileSync(path.join(PLUGIN_ROOT, ...item.source.split('/')), 'utf8'));
    const out = splitFrontmatter(text(item.content));
    assert.equal(out.raw, src.raw, `${item.name}: the header block must stay byte-identical`);
    if (!src.body.includes('$ARGUMENTS')) {
      assert.equal(out.body, src.body);
      continue;
    }
    withNote += 1;
    const note = ARGUMENTS_NOTE.replace('<name>', item.name);
    assert.ok(out.body.startsWith(`${note}\n\n`), `${item.name}: the body must start with its own note`);
    assert.equal(out.body.slice(note.length + 2), src.body);
  }
  assert.equal(withNote, FOOTPRINT.argumentNotes);
});

test('the rendered agent and skill files are identical to the dsh render apart from the root', () => {
  const agy = readAndRender(antigravity).rendered;
  const ds = readAndRender(dsh).rendered;
  assert.equal(agy.length, ds.length);
  for (const item of agy) {
    if (item.kind !== 'skill' && item.kind !== 'agent') continue;
    const twin = ds.find((d) => d.destination === item.destination.replace(/^\.agent\//, '.agents/'));
    assert.ok(twin, `no dsh twin for ${item.destination}`);
    assert.equal(text(item.content), text(twin.content), `${item.destination} must match its dsh twin`);
  }
});

test('every agent gains user-invocable: false, keeps every source key, and no file holds disable-model-invocation', () => {
  const { rendered } = readAndRender(antigravity);
  for (const item of rendered.filter((r) => r.kind === 'agent')) {
    const src = splitFrontmatter(fs.readFileSync(path.join(PLUGIN_ROOT, ...item.source.split('/')), 'utf8'));
    const out = splitFrontmatter(text(item.content));
    assert.equal(out.data['user-invocable'], 'false');
    for (const [key, value] of Object.entries(src.data)) assert.equal(out.data[key], value);
  }
  for (const item of rendered) assert.doesNotMatch(text(item.content), /disable-model-invocation/);
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// The render, the shared root, and the manifest
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

test('render antigravity writes the skill folders, two flat agents, the version file, and the manifest under .agent/', () => {
  const outDir = createTempProjectRoot();
  try {
    renderInto(antigravity, outDir);
    const skillDirs = fs
      .readdirSync(path.join(outDir, '.agent', 'skills'), { withFileTypes: true })
      .filter((d) => d.isDirectory());
    assert.equal(skillDirs.length, FOOTPRINT.skills);
    for (const agent of ['solution-architect', 'feature-orchestrator']) {
      assert.ok(fs.statSync(path.join(outDir, '.agent', 'skills', `${agent}.md`)).isFile());
    }
    assert.ok(fs.existsSync(path.join(outDir, '.agent', '.beast-mode-version')));
    assert.ok(!fs.existsSync(path.join(outDir, '.agents')), 'the render must not touch .agents/');

    const manifest = JSON.parse(fs.readFileSync(path.join(outDir, '.agent', '.beast-mode-manifest.json'), 'utf8'));
    assert.equal(manifest.harness, 'antigravity');
    assert.equal(manifest.harnessRoot, '.agent');
    assert.equal(manifest.files.length, FOOTPRINT.manifestEntries);
    assert.equal(manifest.files.filter((f) => f.destination === '.beast-mode/harness.md').length, 0);
  } finally {
    removeFixture(outDir);
  }
});

test('every .beast-mode/ output is byte-identical between the dsh render and the antigravity render, apart from harness.md', () => {
  const dshOut = createTempProjectRoot();
  const agyOut = createTempProjectRoot();
  try {
    renderInto(dsh, dshOut);
    renderInto(antigravity, agyOut);
    const a = snapshotTree(path.join(dshOut, '.beast-mode'));
    const b = snapshotTree(path.join(agyOut, '.beast-mode'));
    delete a['harness.md'];
    delete b['harness.md'];
    assert.deepEqual(b, a);
  } finally {
    removeFixture(dshOut);
    removeFixture(agyOut);
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// dsh and Antigravity in one project
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

test('install dsh, then install antigravity: two roots, one composed glossary, and a quiet upgrade of each', () => {
  const projectRoot = createTempProjectRoot();
  try {
    assert.equal(cli(['install', 'dsh'], projectRoot).status, 0);
    const dshBefore = snapshotTree(path.join(projectRoot, '.agents'));

    const install = cli(['install', 'antigravity'], projectRoot);
    assert.equal(install.status, 0, install.out);
    assert.deepEqual(snapshotTree(path.join(projectRoot, '.agents')), dshBefore, '.agents/ must stay unchanged');
    assert.ok(fs.existsSync(path.join(projectRoot, '.agent', 'skills', 'plan-feature', 'SKILL.md')));

    const marker = JSON.parse(fs.readFileSync(path.join(projectRoot, '.beast-mode', 'version.json'), 'utf8'));
    assert.deepEqual(Object.keys(marker.harnesses).sort(), ['antigravity', 'dsh']);
    assert.equal(marker.harnesses.antigravity.harnessRoot, '.agent');

    const composed = fs.readFileSync(path.join(projectRoot, '.beast-mode', 'harness.md'), 'utf8');
    assert.match(composed, /antigravity \(\.agent\/\), dsh \(\.agents\/\)/);
    const sections = parse(composed);
    assert.deepEqual(sections.map((s) => s.id), ['antigravity', 'dsh']);
    assert.equal(
      sections[0].text,
      fs.readFileSync(path.join(PLUGIN_ROOT, 'templates', 'harness', 'antigravity.md'), 'utf8')
    );

    for (const harness of ['dsh', 'antigravity']) {
      const upgrade = cli(['upgrade', harness], projectRoot);
      assert.equal(upgrade.status, 0, upgrade.out);
      assert.match(upgrade.out, /⏭️ Skipped: 0/);
      assert.doesNotMatch(upgrade.out, /you edited it/);
    }
  } finally {
    removeFixture(projectRoot);
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// check(): the shadow and collision report
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

test('check() passes clean on a project with no collision, and on a project that holds the dsh install', () => {
  const projectRoot = createTempProjectRoot();
  try {
    const skillNames = skillNamesOf();
    assert.deepEqual(antigravity.check({ projectRoot, skillNames, pluginRoot: PLUGIN_ROOT }), { ok: true, notes: [] });

    // The dsh copy under .agents/ loses to the .agent/ copy, so it is no shadow.
    renderInto(dsh, projectRoot);
    assert.deepEqual(antigravity.check({ projectRoot, skillNames, pluginRoot: PLUGIN_ROOT }), { ok: true, notes: [] });
  } finally {
    removeFixture(projectRoot);
  }
});

test('check() reports a _agents/skills/plan-feature folder, and changes nothing', () => {
  const projectRoot = createTempProjectRoot();
  try {
    const dir = path.join(projectRoot, '_agents', 'skills', 'plan-feature');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'SKILL.md'), 'a user override\n');

    const result = antigravity.check({ projectRoot, skillNames: skillNamesOf(), pluginRoot: PLUGIN_ROOT });
    assert.equal(result.ok, false);
    assert.ok(result.notes.some((n) => n.includes('_agents/skills/plan-feature')));
    assert.equal(fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8'), 'a user override\n');
  } finally {
    removeFixture(projectRoot);
  }
});

test('check() reports a flat .agent/skills/plan-feature.md and a solution-architect folder', () => {
  const projectRoot = createTempProjectRoot();
  try {
    fs.mkdirSync(path.join(projectRoot, '.agent', 'skills', 'solution-architect'), { recursive: true });
    fs.writeFileSync(path.join(projectRoot, '.agent', 'skills', 'plan-feature.md'), 'a flat file\n');

    const result = antigravity.check({ projectRoot, skillNames: skillNamesOf(), pluginRoot: PLUGIN_ROOT });
    assert.equal(result.ok, false);
    assert.ok(result.notes.some((n) => n.includes('.agent/skills/plan-feature.md')));
    assert.ok(result.notes.some((n) => n.includes('.agent/skills/solution-architect/')));
  } finally {
    removeFixture(projectRoot);
  }
});

// installer/test/opencode.test.js
//
// Covers the OpenCode adapter. Phase 1: the registry entry, the glossary,
// the destination map under ".opencode/", the arguments note, the agent
// allowlist frontmatter, the render and its manifest, the byte-identical
// shared ".beast-mode/" root, a project that holds the Claude Code install
// and the OpenCode install side by side, the status line, and check().
// Phase 2: the command files of commandFile() with the bytes of
// implementation.md section 5.5, their manifest entries, a user's own
// command file at install and upgrade, an edited command file and --force,
// the prune of a command file the plugin stopped shipping, check() rule 2,
// and the install output of the other harnesses. Phase 3 (section 5.12):
// checkAgentModel() and its exported shape, the "model" line of
// mapFrontmatter() rule 7, the install, upgrade, replace, remove, and
// --force paths of a stored model, a bad store, "render --out", and the
// OpenCode install skill.
//
// Every test runs against the real plugin source (read-only) or a project
// root under os.tmpdir(). No test writes into this repo.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { main } from '../bin/beast-mode.js';
import { findPluginRoot, readSource, validateGlossary } from '../lib/source.js';
import { join as joinFrontmatter, split as splitFrontmatter } from '../lib/frontmatter.js';
import { parse } from '../lib/glossary.js';
import { render, planInstall } from '../lib/plan.js';
import { apply } from '../lib/apply.js';
import { sha256 } from '../lib/manifest.js';
import { createReporter } from '../lib/report.js';
import { adapters, getAdapter } from '../adapters/index.js';
import claude from '../adapters/claude.js';
import dsh from '../adapters/dsh.js';
import opencode, { AGENT_MODEL_MAX_LENGTH, AGENT_MODEL_PATTERN, ARGUMENTS_NOTE } from '../adapters/opencode.js';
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
  const { rendered } = readAndRender(opencode);
  return [...new Set(rendered.filter((r) => r.kind === 'skill').map((r) => r.name))].sort();
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 1. The registry
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

test('the registry holds the opencode adapter, with the harness root .opencode', () => {
  assert.equal(adapters.opencode, opencode);
  assert.equal(getAdapter('opencode'), opencode);
  assert.equal(opencode.id, 'opencode');
  assert.equal(opencode.glossaryHarnessId, 'opencode');
  assert.equal(opencode.harnessRoot, '.opencode');
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 2. The glossary
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

test('the opencode glossary passes validateGlossary(), names the OpenCode tools, and names no tool of another harness', () => {
  const glossary = fs.readFileSync(path.join(PLUGIN_ROOT, 'templates', 'harness', 'opencode.md'), 'utf8');
  assert.doesNotThrow(() => validateGlossary(glossary, 'templates/harness/opencode.md', 'opencode'));
  for (const name of ['question', 'subagent', 'skill', 'websearch', 'webfetch', 'shell', 'read', 'edit', 'write']) {
    assert.match(glossary, new RegExp(`\`${name}\``), `the glossary must name the ${name} tool`);
  }
  for (const foreign of [
    'AskUserQuestion',
    'ask_user_question',
    'ask_question',
    'invoke_subagent',
    'SendMessage',
    'send_message',
    'WebSearch',
    'web_search',
    'search_web',
    'run_command',
    'read_file',
    '`bash`',
    '`Task`',
  ]) {
    assert.ok(!glossary.includes(foreign), `the glossary must not name ${foreign}`);
  }
});

test('the opencode glossary is settled: no Draft status line, and Targets names the measured version 2.4.3', () => {
  const glossary = fs.readFileSync(path.join(PLUGIN_ROOT, 'templates', 'harness', 'opencode.md'), 'utf8');
  assert.doesNotMatch(glossary, /^\*\*Status:\*\*\s*Draft\b/m, 'the glossary must hold no Draft status line');
  assert.doesNotMatch(glossary, /\bDraft\b/, 'the glossary must not say Draft');
  assert.match(glossary, /^\*\*Targets:\*\* OpenCode 2\.4\.3 /m);
  assert.match(glossary, /<background-result kind="subagent">/, 'the glossary must name the background-result message');
  assert.match(glossary, /`sessionID`/);
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 3-5. destination(), the arguments note, the agent allowlist
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

test('destination() maps every skill to .opencode/skills/<name>/SKILL.md, and each agent to .opencode/agents/<name>.md', () => {
  const { rendered } = readAndRender(opencode);
  const skills = rendered.filter((r) => r.kind === 'skill' && r.destination.endsWith('/SKILL.md'));
  assert.equal(skills.length, FOOTPRINT.skills);
  for (const item of skills) {
    assert.equal(item.destination, `.opencode/skills/${item.name}/SKILL.md`);
  }

  const agents = rendered.filter((r) => r.kind === 'agent');
  assert.deepEqual(
    agents.map((a) => a.destination).sort(),
    ['.opencode/agents/feature-orchestrator.md', '.opencode/agents/solution-architect.md']
  );
});

test('a skill that holds $ARGUMENTS gains the arguments note, and the header and the body under it stay byte-identical', () => {
  const { rendered } = readAndRender(opencode);
  let withNote = 0;
  let untouched = 0;
  for (const item of rendered.filter((r) => r.kind === 'skill' && r.destination.endsWith('/SKILL.md'))) {
    const raw = fs.readFileSync(path.join(PLUGIN_ROOT, ...item.source.split('/')), 'utf8');
    const src = splitFrontmatter(raw);
    const out = splitFrontmatter(text(item.content));
    assert.equal(out.raw, src.raw, `${item.name}: the header block must stay byte-identical`);
    if (!src.body.includes('$ARGUMENTS')) {
      untouched += 1;
      assert.equal(text(item.content), raw, `${item.name}: a skill with no token must stay byte-identical whole`);
      continue;
    }
    withNote += 1;
    const note = ARGUMENTS_NOTE.replace('<name>', item.name);
    assert.ok(out.body.startsWith(`${note}\n\n`), `${item.name}: the body must start with its own note`);
    assert.equal(out.body.slice(note.length + 2), src.body);
  }
  assert.equal(withNote, FOOTPRINT.argumentNotes);
  assert.equal(untouched, FOOTPRINT.skills - FOOTPRINT.argumentNotes);
});

test('every agent renders exactly description and mode: subagent, with the source description and the source body', () => {
  const { rendered } = readAndRender(opencode);
  const agents = rendered.filter((r) => r.kind === 'agent');
  assert.equal(agents.length, 2);
  for (const item of agents) {
    const src = splitFrontmatter(fs.readFileSync(path.join(PLUGIN_ROOT, ...item.source.split('/')), 'utf8'));
    const out = splitFrontmatter(text(item.content));
    assert.deepEqual(Object.keys(out.data).sort(), ['description', 'mode'], `${item.name}: the allowlist keys`);
    assert.equal(out.data.mode, 'subagent');
    assert.equal(out.data.description, src.data.description);
    assert.equal(out.body, src.body, `${item.name}: the body must equal the source body`);
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 6-7. The render, the shared root, and the manifest
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

test('render opencode writes the skill folders, two agents, the version file, and the manifest under .opencode/', () => {
  const outDir = createTempProjectRoot();
  try {
    assert.equal(cli(['render', 'opencode', '--out', outDir], outDir).status, 0);
    const skillDirs = fs
      .readdirSync(path.join(outDir, '.opencode', 'skills'), { withFileTypes: true })
      .filter((d) => d.isDirectory());
    assert.equal(skillDirs.length, FOOTPRINT.skills);
    const agentFiles = fs
      .readdirSync(path.join(outDir, '.opencode', 'agents'), { withFileTypes: true })
      .filter((d) => d.isFile())
      .map((d) => d.name)
      .sort();
    assert.deepEqual(agentFiles, ['feature-orchestrator.md', 'solution-architect.md']);
    assert.ok(fs.existsSync(path.join(outDir, '.opencode', '.beast-mode-version')));

    const manifest = JSON.parse(fs.readFileSync(path.join(outDir, '.opencode', '.beast-mode-manifest.json'), 'utf8'));
    assert.equal(manifest.harness, 'opencode');
    assert.equal(manifest.harnessRoot, '.opencode');
    // One entry per source-backed file, plus one per command file (Phase 2).
    assert.equal(manifest.files.length, FOOTPRINT.manifestEntries + FOOTPRINT.skills);
    assert.equal(manifest.files.filter((f) => f.destination === '.beast-mode/harness.md').length, 0);
  } finally {
    removeFixture(outDir);
  }
});

test('every .beast-mode/ output is byte-identical between the claude render and the opencode render, apart from harness.md', () => {
  const claudeOut = createTempProjectRoot();
  const ocOut = createTempProjectRoot();
  try {
    renderInto(claude, claudeOut);
    renderInto(opencode, ocOut);
    const a = snapshotTree(path.join(claudeOut, '.beast-mode'));
    const b = snapshotTree(path.join(ocOut, '.beast-mode'));
    delete a['harness.md'];
    delete b['harness.md'];
    assert.deepEqual(b, a);
  } finally {
    removeFixture(claudeOut);
    removeFixture(ocOut);
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 8. Claude Code and OpenCode in one project
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

test('install claude, then install opencode: two roots, one composed glossary, and a quiet upgrade of each', () => {
  const projectRoot = createTempProjectRoot();
  try {
    assert.equal(cli(['install', 'claude'], projectRoot).status, 0);
    const claudeBefore = snapshotTree(path.join(projectRoot, '.claude'));

    const install = cli(['install', 'opencode'], projectRoot);
    assert.equal(install.status, 0, install.out);
    assert.deepEqual(snapshotTree(path.join(projectRoot, '.claude')), claudeBefore, '.claude/ must stay unchanged');
    assert.ok(fs.existsSync(path.join(projectRoot, '.opencode', 'skills', 'plan-feature', 'SKILL.md')));

    const marker = JSON.parse(fs.readFileSync(path.join(projectRoot, '.beast-mode', 'version.json'), 'utf8'));
    assert.deepEqual(Object.keys(marker.harnesses).sort(), ['claude', 'opencode']);
    assert.equal(marker.harnesses.opencode.harnessRoot, '.opencode');

    const composed = fs.readFileSync(path.join(projectRoot, '.beast-mode', 'harness.md'), 'utf8');
    assert.match(composed, /claude \(\.claude\/\), opencode \(\.opencode\/\)/);
    const sections = parse(composed);
    assert.deepEqual(sections.map((s) => s.id), ['claude', 'opencode']);
    assert.equal(
      sections[1].text,
      fs.readFileSync(path.join(PLUGIN_ROOT, 'templates', 'harness', 'opencode.md'), 'utf8')
    );

    for (const harness of ['claude', 'opencode']) {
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
// 9. status
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

test('status prints a line with opencode, .opencode, and the plugin version', () => {
  const projectRoot = createTempProjectRoot();
  try {
    assert.equal(cli(['install', 'opencode'], projectRoot).status, 0);
    const version = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, '.claude-plugin', 'plugin.json'), 'utf8')).version;
    const result = cli(['status'], projectRoot);
    assert.equal(result.status, 0, result.out);
    assert.match(result.out, new RegExp(`opencode\\s+\\.opencode\\s+v${version.replace(/\./g, '\\.')}\\s+up to date`));
  } finally {
    removeFixture(projectRoot);
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 10. check()
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

test('check() passes clean on a project that holds the claude and dsh renders', () => {
  const projectRoot = createTempProjectRoot();
  try {
    const skillNames = skillNamesOf();
    renderInto(claude, projectRoot);
    renderInto(dsh, projectRoot);
    assert.deepEqual(opencode.check({ projectRoot, skillNames, pluginRoot: PLUGIN_ROOT }), { ok: true, notes: [] });
  } finally {
    removeFixture(projectRoot);
  }
});

test('check() reports a flat .opencode/skills/plan-feature.md, and changes nothing', () => {
  const projectRoot = createTempProjectRoot();
  try {
    const flat = path.join(projectRoot, '.opencode', 'skills', 'plan-feature.md');
    fs.mkdirSync(path.dirname(flat), { recursive: true });
    fs.writeFileSync(flat, 'a flat file\n');
    const before = snapshotTree(projectRoot);

    const result = opencode.check({ projectRoot, skillNames: skillNamesOf(), pluginRoot: PLUGIN_ROOT });
    assert.equal(result.ok, false);
    assert.ok(result.notes.some((n) => n.includes('.opencode/skills/plan-feature.md')));
    assert.equal(fs.readFileSync(flat, 'utf8'), 'a flat file\n');
    assert.deepEqual(snapshotTree(projectRoot), before);
  } finally {
    removeFixture(projectRoot);
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 11-17. Phase 2: the command files
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/** The command file of plan-feature, byte for byte (implementation.md section 5.5). */
const PLAN_FEATURE_COMMAND = [
  '---',
  'description: "Plan a new feature by gathering requirements and creating an implementation plan. Usage: /plan-feature <feature-name> [initial requirements]"',
  '---',
  'Load the `plan-feature` skill with the `skill` tool, then follow it to the end.',
  'This session runs in OpenCode. When `.beast-mode/harness.md` holds a section for each harness, use the OpenCode section.',
  'Arguments: $ARGUMENTS',
  '',
].join('\n');

/**
 * The three body lines of every command file, for one skill name, ending
 * with one newline.
 *
 * @param {string} name
 * @returns {string}
 */
function commandBodyOf(name) {
  return [
    `Load the \`${name}\` skill with the \`skill\` tool, then follow it to the end.`,
    'This session runs in OpenCode. When `.beast-mode/harness.md` holds a section for each harness, use the OpenCode section.',
    'Arguments: $ARGUMENTS',
    '',
  ].join('\n');
}

/**
 * The entry of one command skill, in the shape the core passes to
 * commandFile().
 *
 * @param {string} name
 * @returns {import('../lib/source.js').Entry}
 */
function skillEntry(name) {
  return { kind: 'skill', name, relPath: 'SKILL.md', sourcePath: `templates/skills/${name}/SKILL.md` };
}

/**
 * @param {string} projectRoot
 * @param {string} rel Project-relative, forward slashes.
 * @returns {string}
 */
function abs(projectRoot, rel) {
  return path.join(projectRoot, ...rel.split('/'));
}

/**
 * @param {string} projectRoot
 * @returns {string[]} The backup directory names under .opencode/.
 */
function backupDirNames(projectRoot) {
  return fs.readdirSync(abs(projectRoot, '.opencode')).filter((name) => name.startsWith('.beast-mode-backup-'));
}

/**
 * @param {string} projectRoot
 * @returns {string} The absolute path to the one backup directory of the run.
 */
function onlyBackupDir(projectRoot) {
  const names = backupDirNames(projectRoot);
  assert.equal(names.length, 1, 'the run must create one backup directory');
  return abs(projectRoot, `.opencode/${names[0]}`);
}

/**
 * @param {string} projectRoot
 * @returns {{ files: { destination: string, source: string, sha256?: string, owned: boolean, reason?: string }[] }}
 */
function readOpencodeManifest(projectRoot) {
  return JSON.parse(fs.readFileSync(abs(projectRoot, '.opencode/.beast-mode-manifest.json'), 'utf8'));
}

test('render() gives every skill one command file at .opencode/commands/<name>.md, and the plan-feature file equals section 5.5 byte for byte', () => {
  const { rendered } = readAndRender(opencode);
  const skillNames = [...new Set(rendered.filter((r) => r.kind === 'skill').map((r) => r.name))].sort();
  const commands = rendered.filter((r) => r.kind === 'command');
  assert.equal(commands.length, FOOTPRINT.skills);
  assert.deepEqual(commands.map((c) => c.name).sort(), skillNames);

  for (const item of commands) {
    assert.equal(item.destination, `.opencode/commands/${item.name}.md`);
    assert.equal(item.source, `templates/skills/${item.name}/SKILL.md`);
    assert.equal(
      rendered[rendered.indexOf(item) - 1].destination,
      `.opencode/skills/${item.name}/SKILL.md`,
      `${item.name}: the command item must follow its SKILL.md item`
    );

    const src = splitFrontmatter(fs.readFileSync(path.join(PLUGIN_ROOT, ...item.source.split('/')), 'utf8'));
    const out = splitFrontmatter(text(item.content));
    assert.deepEqual(Object.keys(out.data), ['description'], `${item.name}: description must be the only key`);
    assert.equal(out.data.description, src.data.description, `${item.name}: the source description`);
    assert.equal(out.body, commandBodyOf(item.name), `${item.name}: the three body lines`);
  }

  const planFeature = commands.find((c) => c.name === 'plan-feature');
  assert.equal(text(planFeature.content), PLAN_FEATURE_COMMAND);
});

test('commandFile() keeps description only, quotes a value with ":" or "#", writes no key with no description, and maps no other entry', () => {
  const entry = skillEntry('some-skill');
  const destination = '.opencode/commands/some-skill.md';
  const body = commandBodyOf('some-skill');

  // Every other source key is dropped: no agent, model, or subtask key
  // reaches the command file, so the command runs in the primary agent.
  assert.deepEqual(
    opencode.commandFile(entry, {
      name: 'some-skill',
      description: 'Plain words',
      'argument-hint': '[arg]',
      agent: 'build',
      model: 'provider/model',
      subtask: 'true',
    }),
    { destination, content: `---\ndescription: Plain words\n---\n${body}` }
  );
  assert.equal(opencode.commandFile(entry, { description: 'Usage: /x' }).content, `---\ndescription: "Usage: /x"\n---\n${body}`);
  assert.equal(opencode.commandFile(entry, { description: 'Tag #one' }).content, `---\ndescription: "Tag #one"\n---\n${body}`);

  // A source with no frontmatter block (data undefined) and a source with
  // no description both get a header with no key.
  for (const data of [undefined, { name: 'some-skill' }]) {
    assert.deepEqual(opencode.commandFile(entry, data), { destination, content: `---\n---\n${body}` });
  }

  assert.equal(opencode.commandFile({ ...entry, relPath: 'notes.md' }, { description: 'd' }), null);
  assert.equal(
    opencode.commandFile({ kind: 'agent', name: 'x', relPath: 'x.md', sourcePath: 'templates/agents/x.md' }, { description: 'd' }),
    null
  );
});

test('render opencode writes the command files, and each command file entry of the manifest names its skill source path', () => {
  const outDir = createTempProjectRoot();
  try {
    const result = cli(['render', 'opencode', '--out', outDir], outDir);
    assert.equal(result.status, 0, result.out);

    const manifest = readOpencodeManifest(outDir);
    assert.equal(manifest.files.length, FOOTPRINT.manifestEntries + FOOTPRINT.skills);

    const entries = manifest.files.filter((f) => f.destination.startsWith('.opencode/commands/'));
    assert.equal(entries.length, FOOTPRINT.skills);
    assert.deepEqual(
      entries.map((f) => path.posix.basename(f.destination)).sort(),
      fs.readdirSync(abs(outDir, '.opencode/commands')).sort()
    );
    for (const entry of entries) {
      const name = path.posix.basename(entry.destination, '.md');
      assert.equal(entry.source, `templates/skills/${name}/SKILL.md`);
      assert.equal(entry.owned, true);
      assert.equal(entry.sha256, sha256(fs.readFileSync(abs(outDir, entry.destination))));
    }
    assert.equal(fs.readFileSync(abs(outDir, '.opencode/commands/plan-feature.md'), 'utf8'), PLAN_FEATURE_COMMAND);
  } finally {
    removeFixture(outDir);
  }
});

test("a user's own .opencode/commands/proceed.md survives install and upgrade byte for byte, and the upgrade lists it as skipped", () => {
  const projectRoot = createTempProjectRoot();
  const rel = '.opencode/commands/proceed.md';
  const mine = Buffer.from('---\ndescription: My own proceed\n---\nRun my own proceed steps.\n');
  try {
    fs.mkdirSync(path.dirname(abs(projectRoot, rel)), { recursive: true });
    fs.writeFileSync(abs(projectRoot, rel), mine);

    const install = cli(['install', 'opencode'], projectRoot);
    assert.equal(install.status, 0, install.out);
    assert.ok(fs.readFileSync(abs(projectRoot, rel)).equals(mine), 'the install must keep the user file byte for byte');
    assert.match(install.out, /Skipped \(already exists\): \.opencode\/commands\/proceed\.md\n/);
    assert.ok(install.out.includes(`Installed ${FOOTPRINT.skills - 1} command files\n`));
    assert.deepEqual(
      readOpencodeManifest(projectRoot).files.find((f) => f.destination === rel),
      {
        destination: rel,
        source: 'templates/skills/proceed/SKILL.md',
        owned: false,
        reason: 'the file already existed at install time',
      }
    );
    // The skill itself installs, and every other command file is written.
    assert.ok(fs.existsSync(abs(projectRoot, '.opencode/skills/proceed/SKILL.md')));
    assert.equal(fs.readdirSync(abs(projectRoot, '.opencode/commands')).length, FOOTPRINT.skills);

    const upgrade = cli(['upgrade', 'opencode'], projectRoot);
    assert.equal(upgrade.status, 0, upgrade.out);
    assert.ok(fs.readFileSync(abs(projectRoot, rel)).equals(mine), 'the upgrade must keep the user file byte for byte');
    assert.match(upgrade.out, /⏭️ Skipped files/);
    assert.match(upgrade.out, /⏭️ Skipped \(yours\): \.opencode\/commands\/proceed\.md\n/);
    assert.match(upgrade.out, /⏭️ Skipped: 1\n/);
  } finally {
    removeFixture(projectRoot);
  }
});

test('an edited command file is a conflict, and upgrade opencode --force takes the plugin copy with a backup', () => {
  const projectRoot = createTempProjectRoot();
  const rel = '.opencode/commands/plan-feature.md';
  try {
    assert.equal(cli(['install', 'opencode'], projectRoot).status, 0);
    fs.appendFileSync(abs(projectRoot, rel), 'my own note\n');
    const edited = fs.readFileSync(abs(projectRoot, rel));

    const plain = cli(['upgrade', 'opencode'], projectRoot);
    assert.equal(plain.status, 0, plain.out);
    assert.match(plain.out, /⏭️ Skipped \(you edited it\): \.opencode\/commands\/plan-feature\.md\n/);
    assert.match(plain.out, /upgrade opencode --force/);
    assert.ok(fs.readFileSync(abs(projectRoot, rel)).equals(edited), 'a plain upgrade must keep the edit');
    assert.deepEqual(backupDirNames(projectRoot), [], 'a conflict needs no backup');

    const forced = cli(['upgrade', 'opencode', '--force'], projectRoot);
    assert.equal(forced.status, 0, forced.out);
    assert.match(forced.out, /✅ Forced: \.opencode\/commands\/plan-feature\.md\n/);
    assert.match(forced.out, /✅ Forced: 1\n/);
    assert.match(forced.out, /📦 Backup: \.opencode\/\.beast-mode-backup-/);
    assert.equal(fs.readFileSync(abs(projectRoot, rel), 'utf8'), PLAN_FEATURE_COMMAND);
    assert.ok(
      fs.readFileSync(path.join(onlyBackupDir(projectRoot), ...rel.split('/'))).equals(edited),
      'the backup must hold the edited bytes'
    );
  } finally {
    removeFixture(projectRoot);
  }
});

test('the upgrade prunes a command file the plugin no longer ships, with a backup, when its hash matches the manifest', () => {
  const projectRoot = createTempProjectRoot();
  try {
    assert.equal(cli(['install', 'opencode'], projectRoot).status, 0);

    // The state after the plugin stopped shipping a skill: its command
    // file on disk, and a manifest entry with the matching hash.
    const old = opencode.commandFile(skillEntry('old-command'), { description: 'A command the plugin used to ship.' });
    const rel = old.destination;
    assert.equal(rel, '.opencode/commands/old-command.md');
    fs.writeFileSync(abs(projectRoot, rel), old.content);
    const manifest = readOpencodeManifest(projectRoot);
    manifest.files.push({
      destination: rel,
      source: 'templates/skills/old-command/SKILL.md',
      sha256: sha256(old.content),
      owned: true,
    });
    fs.writeFileSync(abs(projectRoot, '.opencode/.beast-mode-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

    const upgrade = cli(['upgrade', 'opencode'], projectRoot);
    assert.equal(upgrade.status, 0, upgrade.out);
    assert.match(upgrade.out, /🗑️ Pruned: \.opencode\/commands\/old-command\.md\n/);
    assert.match(upgrade.out, /🗑️ Pruned: 1\n/);
    assert.ok(!fs.existsSync(abs(projectRoot, rel)), 'the stale command file must be gone');
    assert.equal(fs.readFileSync(path.join(onlyBackupDir(projectRoot), ...rel.split('/')), 'utf8'), old.content);

    const after = readOpencodeManifest(projectRoot);
    assert.equal(after.files.length, FOOTPRINT.manifestEntries + FOOTPRINT.skills);
    assert.ok(!after.files.some((f) => f.destination === rel));
    // The shipped command files stay.
    assert.equal(fs.readdirSync(abs(projectRoot, '.opencode/commands')).length, FOOTPRINT.skills);
  } finally {
    removeFixture(projectRoot);
  }
});

test('check() reports a legacy .opencode/command/plan-feature.md, and changes nothing', () => {
  const projectRoot = createTempProjectRoot();
  try {
    // The command files of the install sit in commands/ and trip no rule.
    assert.equal(cli(['install', 'opencode'], projectRoot).status, 0);
    const skillNames = skillNamesOf();
    assert.deepEqual(opencode.check({ projectRoot, skillNames, pluginRoot: PLUGIN_ROOT }), { ok: true, notes: [] });

    const legacy = abs(projectRoot, '.opencode/command/plan-feature.md');
    fs.mkdirSync(path.dirname(legacy), { recursive: true });
    fs.writeFileSync(legacy, 'a legacy command\n');
    // A legacy file whose name Beast Mode does not ship collides with nothing.
    fs.writeFileSync(abs(projectRoot, '.opencode/command/my-own.md'), 'my own command\n');
    const before = snapshotTree(projectRoot);

    const result = opencode.check({ projectRoot, skillNames, pluginRoot: PLUGIN_ROOT });
    assert.equal(result.ok, false);
    assert.equal(result.notes.length, 1);
    assert.ok(result.notes[0].includes('".opencode/command/plan-feature.md"'), result.notes[0]);
    assert.ok(result.notes[0].includes('".opencode/commands/plan-feature.md"'), result.notes[0]);
    assert.match(result.notes[0], /precedence between the two folders is not documented/);
    assert.deepEqual(snapshotTree(projectRoot), before);

    // The upgrade runs the check, prints the note, and keeps the legacy file.
    const upgrade = cli(['upgrade', 'opencode'], projectRoot);
    assert.equal(upgrade.status, 0, upgrade.out);
    assert.ok(upgrade.out.includes('".opencode/command/plan-feature.md" exists.'), upgrade.out);
    assert.equal(fs.readFileSync(legacy, 'utf8'), 'a legacy command\n');
  } finally {
    removeFixture(projectRoot);
  }
});

test('the install output of claude, dsh, and antigravity holds no command-file line, and the opencode install prints the command group', () => {
  for (const harness of ['claude', 'dsh', 'antigravity']) {
    const projectRoot = createTempProjectRoot();
    try {
      const install = cli(['install', harness], projectRoot);
      assert.equal(install.status, 0, install.out);
      assert.ok(!install.out.includes('⌨️'), `${harness}: the output must hold no command group`);
      assert.doesNotMatch(install.out, /command files?\b/i, `${harness}: the output must hold no command-file line`);
      assert.ok(!fs.existsSync(abs(projectRoot, '.opencode')), `${harness}: the install must write no .opencode/ root`);
    } finally {
      removeFixture(projectRoot);
    }
  }

  const projectRoot = createTempProjectRoot();
  try {
    const install = cli(['install', 'opencode'], projectRoot);
    assert.equal(install.status, 0, install.out);
    assert.ok(install.out.includes('⌨️ Installing command files...\n'));
    assert.ok(install.out.includes('Copied: .opencode/commands/plan-feature.md\n'));
    assert.ok(install.out.includes(`Installed ${FOOTPRINT.skills} command files\n`));
    assert.ok(
      install.out.includes(
        `  ✓ ${FOOTPRINT.skills} command skills (.opencode/skills/)\n  ✓ ${FOOTPRINT.skills} command files (.opencode/commands/)\n`
      )
    );
  } finally {
    removeFixture(projectRoot);
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 18-25. Phase 3: the agent model (implementation.md section 5.12)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/** The agent model store of the OpenCode install, project-relative. */
const STORE = '.opencode/.beast-mode-settings.json';

/** A value with a variant. join() quotes it for its "#". */
const ARCHITECT_MODEL = 'openai/gpt-6.1-sol#high';

/** A value with no "#" and no ":". join() writes it bare. */
const ORCHESTRATOR_MODEL = 'openrouter/vendor/model';

/** The stems of the shipped agents, sorted. */
const SHIPPED_AGENTS = ['feature-orchestrator', 'solution-architect'];

/** The flags of a run that sets a model for both shipped agents. */
const BOTH_MODEL_FLAGS = [
  '--agent-model',
  `solution-architect=${ARCHITECT_MODEL}`,
  '--agent-model',
  `feature-orchestrator=${ORCHESTRATOR_MODEL}`,
];

/**
 * @param {string} name The agent stem.
 * @returns {string} The project-relative agent file of the OpenCode install.
 */
function agentRel(name) {
  return `.opencode/agents/${name}.md`;
}

/**
 * The rendered text of each shipped agent with no stored model, which an
 * install with no flag and "render --out" both write.
 *
 * @returns {Record<string, string>} Keyed by the agent stem.
 */
function plainAgents() {
  const { rendered } = readAndRender(opencode);
  return Object.fromEntries(rendered.filter((r) => r.kind === 'agent').map((r) => [r.name, text(r.content)]));
}

/**
 * @param {string} projectRoot
 * @returns {unknown} The parsed agent model store.
 */
function readStore(projectRoot) {
  return JSON.parse(fs.readFileSync(abs(projectRoot, STORE), 'utf8'));
}

/**
 * @param {Record<string, string>} agentModels
 * @returns {string} A schema 1 store that holds these values.
 */
function storeTextOf(agentModels) {
  return `${JSON.stringify({ schema: 1, agentModels }, null, 2)}\n`;
}

/**
 * @param {string} projectRoot
 * @param {string} out The output of one upgrade.
 * @returns {string} The absolute backup directory that the output names.
 */
function backupDirOf(projectRoot, out) {
  const match = out.match(/📦 Backup: (\.opencode\/\.beast-mode-backup-[^/\n]+)\//);
  assert.ok(match, `the output must name a backup directory:\n${out}`);
  return abs(projectRoot, match[1]);
}

test('checkAgentModel() takes the shape of section 5.12, and refuses each broken rule with one sentence', () => {
  assert.equal(typeof opencode.checkAgentModel, 'function');
  for (const id of ['claude', 'dsh', 'antigravity']) {
    assert.equal(adapters[id].checkAgentModel, undefined, `${id} must hold no checkAgentModel(), so it reads no store`);
  }
  assert.equal(AGENT_MODEL_MAX_LENGTH, 200);

  const good = [
    'a/b',
    'a/b#high',
    'openrouter/vendor/model',
    // A model id with ":", ".", and "@".
    'bedrock/anthropic.claude-v2@20240229:0',
    'ollama/qwen3:8b',
    'google-vertex/gemini_2.5+pro#max-thinking',
    ARCHITECT_MODEL,
    `a/${'b'.repeat(AGENT_MODEL_MAX_LENGTH - 2)}`,
  ];
  for (const value of good) {
    assert.equal(opencode.checkAgentModel(value), null, value);
    assert.match(value, AGENT_MODEL_PATTERN, value);
  }

  const bad = [
    { label: 'no "/"', value: 'gpt-6', has: /holds no "\/"/ },
    { label: 'an empty provider', value: '/gpt-6', has: /provider id before the first "\/" is empty/ },
    { label: 'an empty model', value: 'openai/', has: /model id after the first "\/" is empty/ },
    { label: 'an empty model before a variant', value: 'openai/#high', has: /model id after the first "\/" is empty/ },
    { label: '"#" with no variant', value: 'openai/gpt-6#', has: /variant after "#" is empty/ },
    { label: 'two "#"', value: 'openai/gpt-6#high#low', has: /2 "#" characters/ },
    { label: 'a space', value: 'openai/gpt 6', has: /space/ },
    { label: 'a leading space', value: ' openai/gpt-6', has: /space/ },
    { label: 'a line break', value: 'openai/gpt-6\nmode: primary', has: /space or another blank character/ },
    { label: 'over 200 characters', value: `a/${'b'.repeat(AGENT_MODEL_MAX_LENGTH - 1)}`, has: /201 characters, and the limit is 200/ },
    { label: 'a provider that starts with "-"', value: '-openai/gpt-6', has: /provider id .* starts with "-"/ },
    { label: 'a ":" in the provider', value: 'open:ai/gpt-6', has: /provider id .* holds ":"/ },
    { label: 'a model that starts with "@"', value: 'openai/@gpt-6', has: /model id .* starts with "@"/ },
    { label: 'a quote in the model', value: 'openai/gpt"6', has: /model id .* holds "\\""/ },
    { label: 'a "/" in the variant', value: 'openai/gpt-6#hi/gh', has: /variant after "#" holds "\/"/ },
    { label: 'the empty value of a stored key', value: '', has: /is empty/ },
  ];
  for (const c of bad) {
    const reason = opencode.checkAgentModel(c.value);
    assert.equal(typeof reason, 'string', c.label);
    assert.ok(reason.length > 0, c.label);
    assert.match(reason, c.has, `${c.label}: ${reason}`);
    assert.doesNotMatch(reason, /\n/, `${c.label}: the reason is one line`);
    // The pattern holds the shape. The length limit sits outside it.
    if (c.label !== 'over 200 characters') assert.doesNotMatch(c.value, AGENT_MODEL_PATTERN, c.label);
  }

  // The check throws for no input, a value that is not a string included.
  for (const value of [undefined, null, 5, {}]) {
    assert.equal(typeof opencode.checkAgentModel(/** @type {any} */ (value)), 'string', String(value));
  }
});

test('mapFrontmatter() renders description, mode: subagent, then model for an agent with a stored value, and no model key with none (rule 7)', () => {
  /** @type {import('../lib/source.js').Entry} */
  const entry = {
    kind: 'agent',
    name: 'solution-architect',
    relPath: 'solution-architect.md',
    sourcePath: 'templates/agents/solution-architect.md',
  };
  const data = { name: 'solution-architect', description: 'Plans a feature.', tools: 'Read', model: 'opus', effort: 'high' };
  // A frozen object throws on a change, so each call proves it reads only.
  const settings = Object.freeze({ agentModels: Object.freeze({ 'solution-architect': ARCHITECT_MODEL }) });

  // The key order. The stored value replaces the dropped source "model".
  assert.deepEqual(Object.entries(opencode.mapFrontmatter(entry, data, settings)), [
    ['description', 'Plans a feature.'],
    ['mode', 'subagent'],
    ['model', ARCHITECT_MODEL],
  ]);
  // The probe call takes the same settings, and gets an object too.
  assert.deepEqual(Object.entries(opencode.mapFrontmatter(entry, undefined, settings)), [
    ['mode', 'subagent'],
    ['model', ARCHITECT_MODEL],
  ]);
  // The value of one agent never reaches another agent.
  assert.deepEqual(Object.entries(opencode.mapFrontmatter({ ...entry, name: 'feature-orchestrator' }, data, settings)), [
    ['description', 'Plans a feature.'],
    ['mode', 'subagent'],
  ]);
  // No value gives the Phase 1 allowlist exactly. An inherited key is no value.
  for (const agentModels of [{}, Object.create({ 'solution-architect': ARCHITECT_MODEL })]) {
    assert.deepEqual(Object.entries(opencode.mapFrontmatter(entry, data, { agentModels })), [
      ['description', 'Plans a feature.'],
      ['mode', 'subagent'],
    ]);
  }
  // A skill keeps its source header bytes.
  assert.equal(opencode.mapFrontmatter(skillEntry('plan-feature'), { description: 'd' }, settings), null);

  // join() quotes a value with "#" or ":", and writes any other value bare.
  assert.equal(
    joinFrontmatter(opencode.mapFrontmatter(entry, data, settings), 'Body.\n'),
    `---\ndescription: Plans a feature.\nmode: subagent\nmodel: "${ARCHITECT_MODEL}"\n---\nBody.\n`
  );
  const withColon = { agentModels: { 'solution-architect': 'ollama/qwen3:8b' } };
  assert.match(joinFrontmatter(opencode.mapFrontmatter(entry, data, withColon), ''), /^model: "ollama\/qwen3:8b"$/m);
  const bare = { agentModels: { 'solution-architect': ORCHESTRATOR_MODEL } };
  assert.match(joinFrontmatter(opencode.mapFrontmatter(entry, data, bare), ''), /^model: openrouter\/vendor\/model$/m);
});

test('install opencode with --agent-model for both shipped agents writes description, mode, and model in order, keeps the body, and writes the store', () => {
  const projectRoot = createTempProjectRoot();
  try {
    const install = cli(['install', 'opencode', ...BOTH_MODEL_FLAGS], projectRoot);
    assert.equal(install.status, 0, install.out);
    assert.ok(
      install.out.includes(`Agent models: ${STORE} holds the model of feature-orchestrator, solution-architect.`),
      install.out
    );

    const expected = {
      'feature-orchestrator': { value: ORCHESTRATOR_MODEL, line: `model: ${ORCHESTRATOR_MODEL}` },
      'solution-architect': { value: ARCHITECT_MODEL, line: `model: "${ARCHITECT_MODEL}"` },
    };
    const manifest = readOpencodeManifest(projectRoot);
    for (const name of SHIPPED_AGENTS) {
      const rel = agentRel(name);
      const bytes = fs.readFileSync(abs(projectRoot, rel));
      const src = splitFrontmatter(fs.readFileSync(path.join(PLUGIN_ROOT, 'templates', 'agents', `${name}.md`), 'utf8'));
      const out = splitFrontmatter(bytes.toString('utf8'));
      assert.deepEqual(Object.keys(out.data), ['description', 'mode', 'model'], `${name}: the key order`);
      assert.equal(out.data.description, src.data.description, name);
      assert.equal(out.data.mode, 'subagent', name);
      assert.equal(out.data.model, expected[name].value, name);
      assert.equal(out.raw.split('\n')[2], expected[name].line, `${name}: the model line`);
      assert.equal(out.body, src.body, `${name}: the body must equal the source body`);

      const entry = manifest.files.find((f) => f.destination === rel);
      assert.equal(entry.owned, true, name);
      assert.equal(entry.sha256, sha256(bytes), `${name}: the manifest hash must equal the file hash`);
    }

    // The store: sorted keys, a two-space indent, one final newline, and
    // no manifest entry.
    assert.equal(
      fs.readFileSync(abs(projectRoot, STORE), 'utf8'),
      `{\n  "schema": 1,\n  "agentModels": {\n    "feature-orchestrator": "${ORCHESTRATOR_MODEL}",\n` +
        `    "solution-architect": "${ARCHITECT_MODEL}"\n  }\n}\n`
    );
    assert.equal(manifest.files.some((f) => f.destination === STORE), false);
    assert.equal(manifest.files.length, FOOTPRINT.manifestEntries + FOOTPRINT.skills);
  } finally {
    removeFixture(projectRoot);
  }
});

test('an agent with no value holds no model key: one flag leaves the other agent at the plain render, and no flag writes no store', () => {
  const projectRoot = createTempProjectRoot();
  const bareRoot = createTempProjectRoot();
  try {
    const plain = plainAgents();
    for (const name of SHIPPED_AGENTS) assert.doesNotMatch(plain[name], /^model:/m, name);

    const install = cli(['install', 'opencode', '--agent-model', `solution-architect=${ARCHITECT_MODEL}`], projectRoot);
    assert.equal(install.status, 0, install.out);
    assert.equal(fs.readFileSync(abs(projectRoot, agentRel('feature-orchestrator')), 'utf8'), plain['feature-orchestrator']);
    assert.match(fs.readFileSync(abs(projectRoot, agentRel('solution-architect')), 'utf8'), /^model: "openai\/gpt-6\.1-sol#high"$/m);
    assert.deepEqual(readStore(projectRoot), { schema: 1, agentModels: { 'solution-architect': ARCHITECT_MODEL } });

    const bare = cli(['install', 'opencode'], bareRoot);
    assert.equal(bare.status, 0, bare.out);
    assert.doesNotMatch(bare.out, /Agent models:/);
    assert.equal(fs.existsSync(abs(bareRoot, STORE)), false, 'an install with no flag writes no store');
    for (const name of SHIPPED_AGENTS) {
      assert.equal(fs.readFileSync(abs(bareRoot, agentRel(name)), 'utf8'), plain[name], name);
    }
  } finally {
    removeFixture(projectRoot);
    removeFixture(bareRoot);
  }
});

test('upgrade opencode and upgrade with no harness keep each model line and the store, with Skipped: 0', () => {
  const projectRoot = createTempProjectRoot();
  try {
    assert.equal(cli(['install', 'claude'], projectRoot).status, 0);
    const install = cli(['install', 'opencode', ...BOTH_MODEL_FLAGS], projectRoot);
    assert.equal(install.status, 0, install.out);
    const agentsBefore = Object.fromEntries(
      SHIPPED_AGENTS.map((name) => [name, fs.readFileSync(abs(projectRoot, agentRel(name)))])
    );
    const storeBefore = fs.readFileSync(abs(projectRoot, STORE));

    const one = cli(['upgrade', 'opencode'], projectRoot);
    assert.equal(one.status, 0, one.out);
    assert.match(one.out, /✅ Updated: 0\n/);
    assert.match(one.out, /⏭️ Skipped: 0\n/);
    assert.doesNotMatch(one.out, /you edited it/);
    assert.doesNotMatch(one.out, /Agent models:/, 'a run with no flag writes no store');

    const all = cli(['upgrade'], projectRoot);
    assert.equal(all.status, 0, all.out);
    assert.equal(all.out.match(/⏭️ Skipped: 0\n/g)?.length, 2, 'claude and opencode each skip nothing');
    assert.match(all.out, /✓ claude \(\.claude\): exit 0/);
    assert.match(all.out, /✓ opencode \(\.opencode\): exit 0/);
    assert.doesNotMatch(all.out, /you edited it/);

    const manifest = readOpencodeManifest(projectRoot);
    for (const name of SHIPPED_AGENTS) {
      const bytes = fs.readFileSync(abs(projectRoot, agentRel(name)));
      assert.ok(bytes.equals(agentsBefore[name]), `${name} keeps its model line`);
      assert.match(bytes.toString('utf8'), /^model: /m, name);
      assert.equal(manifest.files.find((f) => f.destination === agentRel(name)).sha256, sha256(bytes), name);
    }
    assert.ok(fs.readFileSync(abs(projectRoot, STORE)).equals(storeBefore), 'no run with no flag rewrites the store');
    assert.deepEqual(backupDirNames(projectRoot), [], 'an upgrade that changes nothing needs no backup');
  } finally {
    removeFixture(projectRoot);
  }
});

test('a new value replaces the model line with a backup, and an empty value removes the line and the store key', () => {
  const projectRoot = createTempProjectRoot();
  try {
    assert.equal(cli(['install', 'opencode', ...BOTH_MODEL_FLAGS], projectRoot).status, 0);
    const rel = agentRel('solution-architect');
    const installed = fs.readFileSync(abs(projectRoot, rel));
    const orchestrator = fs.readFileSync(abs(projectRoot, agentRel('feature-orchestrator')));

    // A new value is a plugin-side change to an owned file.
    const newModel = 'openai/gpt-6.1-sol#low';
    const changed = cli(['upgrade', 'opencode', '--agent-model', `solution-architect=${newModel}`], projectRoot);
    assert.equal(changed.status, 0, changed.out);
    assert.match(changed.out, /✅ Updated: \.opencode\/agents\/solution-architect\.md\n/);
    assert.match(changed.out, /✅ Updated: 1\n/);
    assert.match(changed.out, /⏭️ Skipped: 0\n/);
    const changedBytes = fs.readFileSync(abs(projectRoot, rel));
    assert.equal(
      changedBytes.toString('utf8'),
      installed.toString('utf8').replace(`model: "${ARCHITECT_MODEL}"`, `model: "${newModel}"`),
      'only the model line changes'
    );
    assert.ok(
      fs.readFileSync(path.join(backupDirOf(projectRoot, changed.out), ...rel.split('/'))).equals(installed),
      'the backup holds the old line'
    );
    assert.ok(fs.readFileSync(abs(projectRoot, agentRel('feature-orchestrator'))).equals(orchestrator));
    assert.deepEqual(readStore(projectRoot), {
      schema: 1,
      agentModels: { 'feature-orchestrator': ORCHESTRATOR_MODEL, 'solution-architect': newModel },
    });
    assert.equal(readOpencodeManifest(projectRoot).files.find((f) => f.destination === rel).sha256, sha256(changedBytes));

    // An empty value removes the key, and the agent falls back to the plain render.
    const removed = cli(['upgrade', 'opencode', '--agent-model', 'solution-architect='], projectRoot);
    assert.equal(removed.status, 0, removed.out);
    assert.match(removed.out, /✅ Updated: \.opencode\/agents\/solution-architect\.md\n/);
    assert.match(removed.out, /⏭️ Skipped: 0\n/);
    assert.ok(removed.out.includes(`Agent models: ${STORE} holds the model of feature-orchestrator.`), removed.out);
    const plain = plainAgents();
    assert.equal(fs.readFileSync(abs(projectRoot, rel), 'utf8'), plain['solution-architect']);
    assert.ok(
      fs.readFileSync(path.join(backupDirOf(projectRoot, removed.out), ...rel.split('/'))).equals(changedBytes),
      'the backup holds the removed line'
    );
    assert.deepEqual(readStore(projectRoot), { schema: 1, agentModels: { 'feature-orchestrator': ORCHESTRATOR_MODEL } });

    // The last key goes the same way, and the store keeps an empty agentModels.
    const none = cli(['upgrade', 'opencode', '--agent-model', 'feature-orchestrator='], projectRoot);
    assert.equal(none.status, 0, none.out);
    assert.ok(none.out.includes(`Agent models: ${STORE} holds no agent model.`), none.out);
    assert.equal(fs.readFileSync(abs(projectRoot, STORE), 'utf8'), '{\n  "schema": 1,\n  "agentModels": {}\n}\n');
    for (const name of SHIPPED_AGENTS) {
      assert.equal(fs.readFileSync(abs(projectRoot, agentRel(name)), 'utf8'), plain[name], name);
    }
  } finally {
    removeFixture(projectRoot);
  }
});

test('a hand edit of the model line is skipped as "you edited it", and upgrade opencode --force writes the stored value back with a backup', () => {
  const projectRoot = createTempProjectRoot();
  try {
    const install = cli(['install', 'opencode', '--agent-model', `solution-architect=${ARCHITECT_MODEL}`], projectRoot);
    assert.equal(install.status, 0, install.out);
    const rel = agentRel('solution-architect');
    const installed = fs.readFileSync(abs(projectRoot, rel));
    fs.writeFileSync(
      abs(projectRoot, rel),
      installed.toString('utf8').replace(`model: "${ARCHITECT_MODEL}"`, 'model: openai/gpt-6.1-mini')
    );
    const edited = fs.readFileSync(abs(projectRoot, rel));
    assert.ok(!edited.equals(installed));

    const plain = cli(['upgrade', 'opencode'], projectRoot);
    assert.equal(plain.status, 0, plain.out);
    assert.match(plain.out, /⏭️ Skipped \(you edited it\): \.opencode\/agents\/solution-architect\.md\n/);
    assert.match(plain.out, /⏭️ Skipped: 1\n/);
    assert.match(plain.out, /upgrade opencode --force/);
    assert.ok(fs.readFileSync(abs(projectRoot, rel)).equals(edited), 'a plain upgrade must keep the hand edit');
    assert.deepEqual(backupDirNames(projectRoot), [], 'a conflict needs no backup');

    const forced = cli(['upgrade', 'opencode', '--force'], projectRoot);
    assert.equal(forced.status, 0, forced.out);
    assert.match(forced.out, /✅ Forced: \.opencode\/agents\/solution-architect\.md\n/);
    assert.match(forced.out, /✅ Forced: 1\n/);
    assert.ok(fs.readFileSync(abs(projectRoot, rel)).equals(installed), 'the stored value comes back');
    assert.ok(
      fs.readFileSync(path.join(onlyBackupDir(projectRoot), ...rel.split('/'))).equals(edited),
      'the backup must hold the hand edit'
    );
    assert.deepEqual(readStore(projectRoot), { schema: 1, agentModels: { 'solution-architect': ARCHITECT_MODEL } });
  } finally {
    removeFixture(projectRoot);
  }
});

test('a bad --agent-model value exits 2 on install and upgrade opencode, names the broken rule, and writes nothing', () => {
  const projectRoot = createTempProjectRoot();
  try {
    const cases = [
      { flag: 'solution-architect=gpt-6', has: 'holds no "/"' },
      { flag: 'solution-architect=openai/gpt 6', has: 'space' },
      { flag: 'feature-orchestrator=openai/gpt-6#', has: 'The variant after "#" is empty.' },
    ];
    for (const c of cases) {
      const result = cli(['install', 'opencode', '--agent-model', c.flag], projectRoot);
      assert.equal(result.status, 2, result.out);
      assert.ok(result.out.includes(`"--agent-model ${c.flag}" holds a bad model value.`), result.out);
      assert.ok(result.out.includes(c.has), result.out);
      assert.deepEqual(fs.readdirSync(projectRoot), [], `install ${c.flag}: no file`);
    }

    assert.equal(cli(['install', 'opencode'], projectRoot).status, 0);
    const before = snapshotTree(projectRoot);
    for (const c of cases) {
      const result = cli(['upgrade', 'opencode', '--agent-model', c.flag], projectRoot);
      assert.equal(result.status, 2, result.out);
      assert.ok(result.out.includes(c.has), result.out);
      assert.deepEqual(snapshotTree(projectRoot), before, `upgrade ${c.flag}: no file changes`);
    }
    assert.equal(fs.existsSync(abs(projectRoot, STORE)), false);
  } finally {
    removeFixture(projectRoot);
  }
});

test('a bad model in the store exits 2 on upgrade opencode before any write, and upgrade with no harness fails opencode alone while claude upgrades', () => {
  const projectRoot = createTempProjectRoot();
  try {
    assert.equal(cli(['install', 'claude'], projectRoot).status, 0);
    const install = cli(['install', 'opencode', '--agent-model', `solution-architect=${ARCHITECT_MODEL}`], projectRoot);
    assert.equal(install.status, 0, install.out);
    const storeFile = abs(projectRoot, STORE);

    const badStores = [
      { label: 'a space', models: { 'solution-architect': 'openai/gpt 6' }, has: 'space' },
      { label: 'an empty value', models: { 'solution-architect': '' }, has: 'The model value is empty' },
      { label: '"#" with no variant', models: { 'feature-orchestrator': 'openai/gpt-6#' }, has: 'The variant after "#" is empty.' },
    ];
    for (const c of badStores) {
      fs.writeFileSync(storeFile, storeTextOf(c.models));
      const before = snapshotTree(projectRoot);

      const result = cli(['upgrade', 'opencode'], projectRoot);
      assert.equal(result.status, 2, `${c.label}: ${result.out}`);
      assert.ok(result.out.includes(storeFile), `${c.label}: the message names the file`);
      assert.ok(result.out.includes(c.has), `${c.label}: the cause names the broken rule`);
      assert.deepEqual(snapshotTree(projectRoot), before, `${c.label}: no file changes`);
    }

    // The batch: claude restores the file that this test deletes, and
    // opencode fails alone with no file changed.
    fs.writeFileSync(storeFile, storeTextOf({ 'solution-architect': 'openai/gpt 6' }));
    const claudeSkill = abs(projectRoot, '.claude/skills/plan-feature/SKILL.md');
    const claudeBytes = fs.readFileSync(claudeSkill);
    fs.rmSync(claudeSkill);
    const opencodeBefore = snapshotTree(abs(projectRoot, '.opencode'));

    const all = cli(['upgrade'], projectRoot);
    assert.equal(all.status, 2, all.out);
    assert.ok(all.out.includes(storeFile), all.out);
    assert.match(all.out, /✓ claude \(\.claude\): exit 0/);
    assert.match(all.out, /✗ opencode \(\.opencode\): exit 2/);
    assert.ok(fs.readFileSync(claudeSkill).equals(claudeBytes), 'the claude upgrade ran and restored its file');
    assert.deepEqual(snapshotTree(abs(projectRoot, '.opencode')), opencodeBefore, 'opencode wrote no file');
  } finally {
    removeFixture(projectRoot);
  }
});

test('render opencode --out reads no store and writes no model key', () => {
  const projectRoot = createTempProjectRoot();
  const outParent = createTempProjectRoot();
  try {
    // The working directory holds an OpenCode install with a stored model
    // for each agent, and the render must ignore it.
    assert.equal(cli(['install', 'opencode', ...BOTH_MODEL_FLAGS], projectRoot).status, 0);

    const outDir = path.join(outParent, 'out');
    const result = cli(['render', 'opencode', '--out', outDir], projectRoot);
    assert.equal(result.status, 0, result.out);
    assert.doesNotMatch(result.out, /Agent models:/);

    const plain = plainAgents();
    for (const name of SHIPPED_AGENTS) {
      const content = fs.readFileSync(path.join(outDir, '.opencode', 'agents', `${name}.md`), 'utf8');
      assert.deepEqual(Object.keys(splitFrontmatter(content).data), ['description', 'mode'], name);
      assert.doesNotMatch(content, /^model:/m, name);
      assert.equal(content, plain[name], name);
    }
    assert.equal(fs.existsSync(path.join(outDir, ...STORE.split('/'))), false, 'the render writes no store');
  } finally {
    removeFixture(projectRoot);
    removeFixture(outParent);
  }
});

test('the OpenCode install skill holds name and description, names the question tool and --agent-model, and names no tool of another harness', () => {
  const skillPath = path.join(PLUGIN_ROOT, 'opencode', 'skills', 'install-beast-mode', 'SKILL.md');
  const skill = fs.readFileSync(skillPath, 'utf8');
  const parsed = splitFrontmatter(skill);
  assert.ok(parsed, 'the skill must open with a frontmatter block');
  assert.deepEqual(Object.keys(parsed.data), ['name', 'description']);

  // A valid OpenCode skill: the name equals the folder name, in the
  // lowercase hyphen form, with a description of 1 to 1024 characters.
  assert.equal(parsed.data.name, path.basename(path.dirname(skillPath)));
  assert.match(parsed.data.name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
  assert.ok(parsed.data.description.length > 0 && parsed.data.description.length <= 1024);

  assert.match(skill, /`question`/);
  assert.match(skill, /`shell`/);
  for (const phrase of [
    '--agent-model',
    'installer/bin/beast-mode.js install opencode',
    'upgrade opencode',
    // The L13 result, each error on one line, and the command that lists
    // the model ids.
    '"Variant unavailable for <provider>/<model>: <variant>"',
    '"Model unavailable: <provider>/<model>"',
    'opencode models',
    // The live finding: the OpenCode service caches the agents.
    'opencode reload',
  ]) {
    assert.ok(skill.includes(phrase), `the skill must hold ${phrase}`);
  }
  for (const name of SHIPPED_AGENTS) assert.ok(skill.includes(`'${name}=`), `the skill must pass a quoted ${name} flag`);

  for (const foreign of ['AskUserQuestion', 'ask_user_question', 'ask_question', '`Bash`', '`bash`']) {
    assert.ok(!skill.includes(foreign), `the skill must not name ${foreign}`);
  }
  const lines = skill.split('\n').length - (skill.endsWith('\n') ? 1 : 0);
  assert.ok(lines < 150, `the skill must stay under 150 lines, and it holds ${lines}`);
});

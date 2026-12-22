// installer/test/cli.test.js
//
// Spawns installer/bin/beast-mode.js as a real process and asserts exit
// codes, stdout/stderr content, and the on-disk effect of --dry-run,
// install twice, render --out, and upgrade with a conflict. The last
// section covers "--agent-model" and the settings store, partly through
// main() in this process with a stub adapter in the registry.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

import { findPluginRoot } from '../lib/source.js';
import { checkNodeVersion, main } from '../bin/beast-mode.js';
import { adapters } from '../adapters/index.js';
import {
  createFixturePluginRoot,
  createTempProjectRoot,
  FOOTPRINT,
  goodAgentText,
  goodGlossaryText,
  removeFixture,
  snapshotTree,
} from './helpers.js';

const PLUGIN_ROOT = findPluginRoot(import.meta.dirname);
const CLI = path.join(PLUGIN_ROOT, 'installer', 'bin', 'beast-mode.js');

/**
 * @param {string[]} args
 * @param {{ cwd?: string }} [opts]
 */
function run(args, opts = {}) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd: opts.cwd ?? PLUGIN_ROOT,
    encoding: 'utf8',
  });
}

test('--help exits 0 and names install, upgrade, and render', () => {
  const result = run(['--help']);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /\binstall\b/);
  assert.match(result.stdout, /\bupgrade\b/);
  assert.match(result.stdout, /\brender\b/);
});

test('--version prints the plugin version', () => {
  const pluginJson = JSON.parse(
    fs.readFileSync(path.join(PLUGIN_ROOT, '.claude-plugin', 'plugin.json'), 'utf8')
  );
  const result = run(['--version']);
  assert.equal(result.status, 0);
  assert.equal(result.stdout.trim(), pluginJson.version);
});

test('the CLI runs through a symlink, as "npm install -g" links it', { skip: process.platform === 'win32' }, () => {
  const dir = createTempProjectRoot();
  try {
    const link = path.join(dir, 'beast-mode');
    fs.symlinkSync(CLI, link);
    const result = spawnSync(process.execPath, [link, '--version'], { encoding: 'utf8' });
    assert.equal(result.status, 0);
    assert.match(result.stdout, /^\d+\.\d+\.\d+/);
  } finally {
    removeFixture(dir);
  }
});

test('checkNodeVersion throws below 20 and passes at 20 or later', () => {
  assert.throws(() => checkNodeVersion('18.19.0'), /Node\.js 18\.19\.0 is too old\./);
  assert.doesNotThrow(() => checkNodeVersion('20.0.0'));
});

test('an unknown flag exits 2', () => {
  const result = run(['install', 'claude', '--not-a-real-flag']);
  assert.equal(result.status, 2);
});

test('an unknown harness exits 3', () => {
  const projectRoot = createTempProjectRoot();
  try {
    const result = run(['install', 'not-a-real-harness', '--project', projectRoot]);
    assert.equal(result.status, 3);
  } finally {
    removeFixture(projectRoot);
  }
});

test('install claude --dry-run creates nothing in the project', () => {
  const projectRoot = createTempProjectRoot();
  try {
    const before = fs.readdirSync(projectRoot).sort();
    const result = run(['install', 'claude', '--dry-run', '--project', projectRoot]);
    assert.equal(result.status, 0);
    const after = fs.readdirSync(projectRoot).sort();
    assert.deepEqual(after, before);
  } finally {
    removeFixture(projectRoot);
  }
});

test('install claude writes the shared version marker and names the composed glossary', () => {
  const projectRoot = createTempProjectRoot();
  try {
    const result = run(['install', 'claude', '--project', projectRoot]);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /Harness glossary: \.beast-mode\/harness\.md, composed from 1 harness \(claude\)\./);

    const marker = JSON.parse(
      fs.readFileSync(path.join(projectRoot, '.beast-mode', 'version.json'), 'utf8')
    );
    assert.equal(marker.schema, 1);
    assert.deepEqual(Object.keys(marker.harnesses), ['claude']);
    assert.equal(marker.harnesses.claude.harnessRoot, '.claude');

    // The shared glossary carries no manifest entry any more.
    const manifest = JSON.parse(
      fs.readFileSync(path.join(projectRoot, '.claude', '.beast-mode-manifest.json'), 'utf8')
    );
    assert.equal(manifest.files.length, FOOTPRINT.manifestEntries);
    assert.equal(manifest.files.filter((f) => f.destination.endsWith('harness.md')).length, 0);
  } finally {
    removeFixture(projectRoot);
  }
});

test('install claude twice exits 7 the second time and names upgrade', () => {
  const projectRoot = createTempProjectRoot();
  try {
    const first = run(['install', 'claude', '--project', projectRoot]);
    assert.equal(first.status, 0);

    const second = run(['install', 'claude', '--project', projectRoot]);
    assert.equal(second.status, 7);
    assert.match(second.stdout + second.stderr, /upgrade/);
  } finally {
    removeFixture(projectRoot);
  }
});

test('render claude --out <dir> writes the tree and touches nothing in cwd', () => {
  const outDir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bm-render-')), 'out');
  const cwdDir = createTempProjectRoot();
  try {
    const cwdBefore = fs.readdirSync(cwdDir).sort();
    const result = run(['render', 'claude', '--out', outDir], { cwd: cwdDir });
    assert.equal(result.status, 0);

    assert.equal(fs.readdirSync(path.join(outDir, '.claude', 'skills')).length, FOOTPRINT.skills);
    assert.ok(fs.existsSync(path.join(outDir, '.beast-mode', 'harness.md')));

    const cwdAfter = fs.readdirSync(cwdDir).sort();
    assert.deepEqual(cwdAfter, cwdBefore);
  } finally {
    removeFixture(path.dirname(outDir));
    removeFixture(cwdDir);
  }
});

test('render onto a non-empty --out exits 2', () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-render-'));
  try {
    fs.writeFileSync(path.join(outDir, 'already-here.txt'), 'x');
    const result = run(['render', 'claude', '--out', outDir]);
    assert.equal(result.status, 2);
  } finally {
    removeFixture(outDir);
  }
});

test('render with no --out exits 2', () => {
  const result = run(['render', 'claude']);
  assert.equal(result.status, 2);
});

test('upgrade with no harness argument exits 2', () => {
  const result = run(['upgrade']);
  assert.equal(result.status, 2);
  assert.match(result.stdout + result.stderr, /harness/);
});

test('install claude --force exits 2 and names upgrade as the only user of the flag', () => {
  const projectRoot = createTempProjectRoot();
  try {
    const result = run(['install', 'claude', '--force', '--project', projectRoot]);
    assert.equal(result.status, 2);
    assert.match(result.stdout + result.stderr, /upgrade/);
    assert.deepEqual(fs.readdirSync(projectRoot), []);
  } finally {
    removeFixture(projectRoot);
  }
});

test('upgrade claude after an edit exits 0 and prints the skip list', () => {
  const projectRoot = createTempProjectRoot();
  try {
    assert.equal(run(['install', 'claude', '--project', projectRoot]).status, 0);

    const skillFile = path.join(projectRoot, '.claude', 'skills', 'plan-feature', 'SKILL.md');
    fs.appendFileSync(skillFile, 'my own note\n');

    const result = run(['upgrade', 'claude', '--project', projectRoot]);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /Skipped files/);
    assert.match(result.stdout, /Skipped \(you edited it\): \.claude\/skills\/plan-feature\/SKILL\.md/);
    assert.match(result.stdout, /UPGRADE COMPLETE/);
    // The manifest owns the file, so --force can take the plugin version.
    assert.match(result.stdout, /upgrade claude --force/);
    assert.ok(fs.readFileSync(skillFile, 'utf8').endsWith('my own note\n'));
  } finally {
    removeFixture(projectRoot);
  }
});

test('upgrade claude --dry-run changes no file and writes no manifest', () => {
  const projectRoot = createTempProjectRoot();
  try {
    assert.equal(run(['install', 'claude', '--project', projectRoot]).status, 0);

    fs.appendFileSync(path.join(projectRoot, '.claude', 'skills', 'plan-feature', 'SKILL.md'), 'note\n');
    fs.rmSync(path.join(projectRoot, '.claude', '.beast-mode-manifest.json'));

    const before = snapshotTree(projectRoot);
    const result = run(['upgrade', 'claude', '--dry-run', '--project', projectRoot]);
    const after = snapshotTree(projectRoot);

    assert.equal(result.status, 0);
    assert.match(result.stdout, /UPGRADE PLAN \(dry run\)/);
    // A project with no manifest can still take the plugin copy, through
    // row 16, so the plan offers --force.
    assert.match(result.stdout, /upgrade claude --force/);
    assert.deepEqual(after, before);
    assert.ok(!fs.existsSync(path.join(projectRoot, '.claude', '.beast-mode-manifest.json')));

    // CR-11: a dry run with a forced write still needs a backup. The
    // preview must read like every other path the CLI prints: project
    // relative, never absolute.
    const forcedPreview = run(['upgrade', 'claude', '--force', '--dry-run', '--project', projectRoot]);
    assert.equal(forcedPreview.status, 0);
    assert.match(forcedPreview.stdout, /Backup would be written to: \.claude\/\.beast-mode-backup-/);
    assert.doesNotMatch(forcedPreview.stdout, /Backup would be written to: \//);
  } finally {
    removeFixture(projectRoot);
  }
});

test('upgrade claude with no changes prints Backup: none needed', () => {
  const projectRoot = createTempProjectRoot();
  try {
    assert.equal(run(['install', 'claude', '--project', projectRoot]).status, 0);

    const result = run(['upgrade', 'claude', '--project', projectRoot]);

    assert.equal(result.status, 0);
    assert.match(result.stdout, /UPGRADE COMPLETE/);
    assert.match(result.stdout, /Backup: none needed/);
  } finally {
    removeFixture(projectRoot);
  }
});

test('upgrade claude --force on a project with no manifest exits 0 and forces one file', () => {
  const projectRoot = createTempProjectRoot();
  try {
    assert.equal(run(['install', 'claude', '--project', projectRoot]).status, 0);

    // The v5.0.0 shape: the files, no manifest, one edited skill.
    fs.rmSync(path.join(projectRoot, '.claude', '.beast-mode-manifest.json'));
    const skillFile = path.join(projectRoot, '.claude', 'skills', 'plan-feature', 'SKILL.md');
    fs.appendFileSync(skillFile, 'my own note\n');

    const plain = run(['upgrade', 'claude', '--project', projectRoot]);
    assert.equal(plain.status, 0);
    assert.match(plain.stdout, /Skipped \(yours\): \.claude\/skills\/plan-feature\/SKILL\.md/);
    assert.match(plain.stdout, /upgrade claude --force/);

    const forced = run(['upgrade', 'claude', '--force', '--project', projectRoot]);
    assert.equal(forced.status, 0);
    assert.match(forced.stdout, /Forced: 1/);
    assert.match(forced.stdout, /Backup: \.claude\/\.beast-mode-backup-/);

    const pluginBytes = fs.readFileSync(
      path.join(PLUGIN_ROOT, 'templates', 'skills', 'plan-feature', 'SKILL.md')
    );
    assert.ok(fs.readFileSync(skillFile).equals(pluginBytes));
  } finally {
    removeFixture(projectRoot);
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// status (Phase 2, plan section 3.6)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

test('status on a fresh project prints the empty state and exits 0', () => {
  const projectRoot = createTempProjectRoot();
  try {
    const result = run(['status', '--project', projectRoot]);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /No installed harness found in this project\./);
    assert.match(result.stdout, /beast-mode install <harness>/);
    assert.match(result.stdout, /claude, dsh/);
  } finally {
    removeFixture(projectRoot);
  }
});

test('status on a one-harness project prints Plugin version, the row, and up to date', () => {
  const projectRoot = createTempProjectRoot();
  try {
    assert.equal(run(['install', 'claude', '--project', projectRoot]).status, 0);

    const result = run(['status', '--project', projectRoot]);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /Plugin version:\s+\S+/);
    assert.match(result.stdout, /claude\s+\.claude\s+v\S+\s+up to date/);
    assert.doesNotMatch(result.stdout, /stale/);
  } finally {
    removeFixture(projectRoot);
  }
});

test('status flags a harness whose own version file falls behind the plugin version', () => {
  const projectRoot = createTempProjectRoot();
  try {
    assert.equal(run(['install', 'claude', '--project', projectRoot]).status, 0);
    fs.writeFileSync(path.join(projectRoot, '.claude', '.beast-mode-version'), '0.0.0\n');

    const result = run(['status', '--project', projectRoot]);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /claude\s+\.claude\s+v0\.0\.0\s+stale/);
    assert.match(result.stdout, /1 harness is behind the plugin version\./);
  } finally {
    removeFixture(projectRoot);
  }
});

test('status writes nothing: a tree snapshot before and after is identical', () => {
  const projectRoot = createTempProjectRoot();
  try {
    assert.equal(run(['install', 'claude', '--project', projectRoot]).status, 0);

    const before = snapshotTree(projectRoot);
    const result = run(['status', '--project', projectRoot]);
    const after = snapshotTree(projectRoot);

    assert.equal(result.status, 0);
    assert.deepEqual(after, before);
  } finally {
    removeFixture(projectRoot);
  }
});

test('status rejects a harness argument with exit 2', () => {
  const result = run(['status', 'claude']);
  assert.equal(result.status, 2);
  assert.match(result.stdout + result.stderr, /takes no harness argument/);
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// upgrade with no harness (Phase 2, plan section 3.5)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

test('upgrade with no harness on an empty project exits 2 and names install and upgrade', () => {
  const projectRoot = createTempProjectRoot();
  try {
    const result = run(['upgrade', '--project', projectRoot]);
    assert.equal(result.status, 2);
    const out = result.stdout + result.stderr;
    assert.match(out, /beast-mode install <harness>/);
    assert.match(out, /beast-mode upgrade <harness>/);
  } finally {
    removeFixture(projectRoot);
  }
});

test('upgrade with no harness on a one-harness project upgrades it and prints one roll-up', () => {
  const projectRoot = createTempProjectRoot();
  try {
    assert.equal(run(['install', 'claude', '--project', projectRoot]).status, 0);

    const result = run(['upgrade', '--project', projectRoot]);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /UPGRADING claude \(\.claude\)/);
    assert.match(result.stdout, /UPGRADE SUMMARY \(ALL HARNESSES\)/);
    assert.match(result.stdout, /claude \(\.claude\): exit 0/);
  } finally {
    removeFixture(projectRoot);
  }
});

test('upgrade with no harness matches upgrade <harness> in effect on a one-harness project', () => {
  const a = createTempProjectRoot();
  const b = createTempProjectRoot();
  try {
    assert.equal(run(['install', 'claude', '--project', a]).status, 0);
    assert.equal(run(['install', 'claude', '--project', b]).status, 0);

    assert.equal(run(['upgrade', 'claude', '--project', a]).status, 0);
    assert.equal(run(['upgrade', '--project', b]).status, 0);

    // Compare with every timestamp stripped, since "generated", "installed",
    // and "updated" always differ between two separate runs.
    const manifestShape = (root) => {
      const data = JSON.parse(
        fs.readFileSync(path.join(root, '.claude', '.beast-mode-manifest.json'), 'utf8')
      );
      delete data.generated;
      return data;
    };
    assert.deepEqual(manifestShape(a), manifestShape(b));

    const markerShape = (root) => {
      const data = JSON.parse(fs.readFileSync(path.join(root, '.beast-mode', 'version.json'), 'utf8'));
      delete data.generated;
      for (const entry of Object.values(data.harnesses)) {
        delete entry.installed;
        delete entry.updated;
      }
      return data;
    };
    assert.deepEqual(markerShape(a), markerShape(b));

    assert.ok(
      fs
        .readFileSync(path.join(a, '.beast-mode', 'harness.md'))
        .equals(fs.readFileSync(path.join(b, '.beast-mode', 'harness.md')))
    );
  } finally {
    removeFixture(a);
    removeFixture(b);
  }
});

test('upgrade with no harness on a two-harness project upgrades both and prints one roll-up', () => {
  const projectRoot = createTempProjectRoot();
  try {
    assert.equal(run(['install', 'dsh', '--project', projectRoot]).status, 0);
    assert.equal(run(['install', 'claude', '--project', projectRoot]).status, 0);

    const result = run(['upgrade', '--project', projectRoot]);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /UPGRADING claude \(\.claude\)/);
    assert.match(result.stdout, /UPGRADING dsh \(\.agents\)/);
    assert.match(result.stdout, /UPGRADE SUMMARY \(ALL HARNESSES\)/);
    assert.match(result.stdout, /claude \(\.claude\): exit 0/);
    assert.match(result.stdout, /dsh \(\.agents\): exit 0/);
  } finally {
    removeFixture(projectRoot);
  }
});

test('upgrade with no harness returns the highest exit code, and the other harness still upgrades', () => {
  const projectRoot = createTempProjectRoot();
  try {
    assert.equal(run(['install', 'dsh', '--project', projectRoot]).status, 0);
    assert.equal(run(['install', 'claude', '--project', projectRoot]).status, 0);

    // Break the dsh manifest: unreadable JSON, per manifest.read().
    fs.writeFileSync(path.join(projectRoot, '.agents', '.beast-mode-manifest.json'), 'not json\n');

    const result = run(['upgrade', '--project', projectRoot]);
    assert.equal(result.status, 5);
    assert.match(result.stdout, /dsh \(\.agents\): exit 5/);
    assert.match(result.stdout, /claude \(\.claude\): exit 0/);

    const claudeManifest = JSON.parse(
      fs.readFileSync(path.join(projectRoot, '.claude', '.beast-mode-manifest.json'), 'utf8')
    );
    assert.equal(claudeManifest.files.length, FOOTPRINT.manifestEntries);
  } finally {
    removeFixture(projectRoot);
  }
});

test('upgrade with no harness exits 2 when the marker names only an unknown harness id', () => {
  const projectRoot = createTempProjectRoot();
  try {
    // No install ran here, so the marker starts as the only harness record.
    // "phantom" names no adapter this plugin version ships, so the batch
    // loop skips it and must refuse rather than print an empty roll-up.
    const now = new Date().toISOString();
    const markerFile = path.join(projectRoot, '.beast-mode', 'version.json');
    fs.mkdirSync(path.dirname(markerFile), { recursive: true });
    fs.writeFileSync(
      markerFile,
      `${JSON.stringify(
        {
          schema: 1,
          beastModeVersion: '5.4.0-fixture',
          generated: now,
          harnesses: {
            phantom: { harnessRoot: '.phantom', version: 'unknown', installed: now, updated: now },
          },
        },
        null,
        2
      )}\n`
    );

    const result = run(['upgrade', '--project', projectRoot]);
    assert.equal(result.status, 2);
    const out = result.stdout + result.stderr;
    assert.match(out, /holds no installed harness to upgrade/);
    assert.match(out, /beast-mode install <harness>/);
  } finally {
    removeFixture(projectRoot);
  }
});

test('--dry-run on the all-harness upgrade writes nothing at all', () => {
  const projectRoot = createTempProjectRoot();
  try {
    assert.equal(run(['install', 'dsh', '--project', projectRoot]).status, 0);
    assert.equal(run(['install', 'claude', '--project', projectRoot]).status, 0);

    const before = snapshotTree(projectRoot);
    const result = run(['upgrade', '--dry-run', '--project', projectRoot]);
    const after = snapshotTree(projectRoot);

    assert.equal(result.status, 0);
    assert.deepEqual(after, before);
  } finally {
    removeFixture(projectRoot);
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// The stale-install warning (Phase 2, plan section 3.7)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

test('a real upgrade prints the exact singular stale-warning text', () => {
  const projectRoot = createTempProjectRoot();
  try {
    assert.equal(run(['install', 'claude', '--project', projectRoot]).status, 0);

    // Seed one other harness in the marker, with no real install behind it,
    // so readHarnessVersion() finds no file and falls back to "unknown",
    // which always differs from the plugin version.
    const markerFile = path.join(projectRoot, '.beast-mode', 'version.json');
    const seeded = JSON.parse(fs.readFileSync(markerFile, 'utf8'));
    seeded.harnesses.dsh = {
      harnessRoot: '.agents',
      version: 'unknown',
      installed: seeded.generated,
      updated: seeded.generated,
    };
    fs.writeFileSync(markerFile, `${JSON.stringify(seeded, null, 2)}\n`);

    const result = run(['upgrade', 'claude', '--project', projectRoot]);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /⚠ 1 other harness in this project is behind the plugin version:/);
    assert.match(result.stdout, /dsh \(\.agents\/\) holds unknown\. The plugin ships v\S+\./);
    assert.match(
      result.stdout,
      /Run `beast-mode upgrade` to upgrade every installed harness in this project\./
    );
  } finally {
    removeFixture(projectRoot);
  }
});

test('a real upgrade prints the exact plural stale-warning text', () => {
  const projectRoot = createTempProjectRoot();
  try {
    assert.equal(run(['install', 'claude', '--project', projectRoot]).status, 0);

    const markerFile = path.join(projectRoot, '.beast-mode', 'version.json');
    const seeded = JSON.parse(fs.readFileSync(markerFile, 'utf8'));
    for (const id of ['dsh', 'third-harness']) {
      seeded.harnesses[id] = {
        harnessRoot: `.${id}`,
        version: 'unknown',
        installed: seeded.generated,
        updated: seeded.generated,
      };
    }
    fs.writeFileSync(markerFile, `${JSON.stringify(seeded, null, 2)}\n`);

    const result = run(['upgrade', 'claude', '--project', projectRoot]);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /⚠ 2 other harnesses in this project are behind the plugin version:/);
  } finally {
    removeFixture(projectRoot);
  }
});

test('a manifest whose destination climbs out of the project exits 5 and deletes nothing', () => {
  const projectRoot = createTempProjectRoot();
  const outsideDir = createTempProjectRoot();
  try {
    assert.equal(run(['install', 'claude', '--project', projectRoot]).status, 0);

    const outsideFile = path.join(outsideDir, 'keep-me.txt');
    fs.writeFileSync(outsideFile, 'not yours to delete\n');

    const manifestFile = path.join(projectRoot, '.claude', '.beast-mode-manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    manifest.files.push({
      destination: '../../etc/passwd',
      source: 'templates/dev-docs/gone.md',
      sha256: 'a'.repeat(64),
      owned: true,
    });
    fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);

    const result = run(['upgrade', 'claude', '--project', projectRoot]);
    assert.equal(result.status, 5);
    assert.ok(fs.existsSync(outsideFile));
  } finally {
    removeFixture(projectRoot);
    removeFixture(outsideDir);
  }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// --agent-model and the settings store (implementation.md section 5.12,
// section 11.1 "Phase 3 core", cases 5 to 8)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//
// The core names no harness, so a stub adapter that holds checkAgentModel()
// stands in for any adapter that writes an agent model. It joins the
// adapter registry for one call at a time and runs through main() in this
// process, against a fixture plugin root that ships its glossary and the
// two agents "one" and "two". The real harnesses run as a spawned process,
// as above.

const STUB_ID = 'stub-models';
const STUB_ROOT = `.${STUB_ID}`;
const STUB_STORE = `${STUB_ROOT}/.beast-mode-settings.json`;
const STUB_REASON = 'The stub check takes "<a>/<b>" or "<a>/<b>#<c>" only.';

/** @type {import('../adapters/index.js').Adapter} */
const stubAdapter = {
  id: STUB_ID,
  glossaryHarnessId: STUB_ID,
  harnessRoot: STUB_ROOT,
  destination(entry) {
    if (entry.kind === 'skill') return `${STUB_ROOT}/skills/${entry.name}/${entry.relPath}`;
    if (entry.kind === 'agent') return `${STUB_ROOT}/agents/${entry.name}.md`;
    return null;
  },
  mapFrontmatter(entry, data, settings) {
    if (entry.kind !== 'agent') return null;
    /** @type {Record<string, string>} */
    const out = { description: data?.description ?? '' };
    if (Object.hasOwn(settings.agentModels, entry.name)) out.model = settings.agentModels[entry.name];
    return out;
  },
  renderBody(_entry, body) {
    return body;
  },
  extraFiles({ version }) {
    return [{ destination: `${STUB_ROOT}/.beast-mode-version`, content: `${version}\n` }];
  },
  check() {
    return { ok: true, notes: [] };
  },
  checkAgentModel(value) {
    return /^[a-z]+\/[a-z]+(#[a-z]+)?$/.test(value) ? null : STUB_REASON;
  },
};

/**
 * A fixture plugin root with the stub glossary and the agents "one" and
 * "two", beside the claude glossary of the base fixture.
 *
 * @returns {string}
 */
function createStubPluginRoot() {
  const pluginRoot = createFixturePluginRoot({ agentName: 'one' });
  fs.writeFileSync(path.join(pluginRoot, 'templates', 'agents', 'two.md'), goodAgentText('two'));
  fs.writeFileSync(
    path.join(pluginRoot, 'templates', 'harness', `${STUB_ID}.md`),
    goodGlossaryText(STUB_ID)
  );
  return pluginRoot;
}

/**
 * Run one CLI command through main() in this process, with the stub adapter
 * in the registry for the length of the call, and the output collected.
 * "adapter" replaces the stub for one call, for example to hook its check.
 *
 * @param {string[]} args
 * @param {{ projectRoot: string, pluginRoot: string, adapter?: import('../adapters/index.js').Adapter }} roots
 * @returns {{ status: number, out: string }}
 */
function runStub(args, { projectRoot, pluginRoot, adapter = stubAdapter }) {
  let out = '';
  const sink = {
    write(text) {
      out += text;
      return true;
    },
    isTTY: false,
  };
  adapters[STUB_ID] = adapter;
  try {
    const status = main([...args, '--project', projectRoot, '--plugin-root', pluginRoot], {
      stdout: /** @type {any} */ (sink),
      stderr: /** @type {any} */ (sink),
      cwd: projectRoot,
    });
    return { status, out };
  } finally {
    delete adapters[STUB_ID];
  }
}

/**
 * @param {string} projectRoot
 * @param {string} relPath Project-relative, forward slashes.
 * @returns {string}
 */
function readRel(projectRoot, relPath) {
  return fs.readFileSync(path.join(projectRoot, ...relPath.split('/')), 'utf8');
}

/**
 * @param {string[]} values The raw "--agent-model" values.
 * @returns {string[]}
 */
function agentModelFlags(values) {
  return values.flatMap((value) => ['--agent-model', value]);
}

test('the help text names --agent-model', () => {
  const result = run(['--help']);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /^ {2}--agent-model <a>=<v> +install, upgrade +\S/m);
});

test('--agent-model exits 2 for render, status, tokens, transcript, upgrade with no harness, and a harness with no check, and writes no file', () => {
  const projectRoot = createTempProjectRoot();
  const renderParent = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-render-'));
  try {
    const flag = agentModelFlags(['solution-architect=a/b']);
    const outDir = path.join(renderParent, 'out');
    const cases = [
      { label: 'render', args: ['render', 'claude', '--out', outDir], has: 'The "render" command takes no "--agent-model" flag.' },
      { label: 'status', args: ['status'], has: 'The "status" command takes no "--agent-model" flag.' },
      { label: 'tokens', args: ['tokens'], has: 'The "tokens" command takes no "--agent-model" flag.' },
      { label: 'transcript', args: ['transcript'], has: 'The "transcript" command takes no "--agent-model" flag.' },
      { label: 'upgrade with no harness', args: ['upgrade'], has: '"beast-mode upgrade" with no harness takes no "--agent-model" flag.' },
      { label: 'install claude', args: ['install', 'claude'], has: 'The "claude" harness takes no "--agent-model" flag.' },
      { label: 'upgrade claude', args: ['upgrade', 'claude'], has: 'The "claude" harness takes no "--agent-model" flag.' },
      { label: 'install dsh', args: ['install', 'dsh'], has: 'The "dsh" harness takes no "--agent-model" flag.' },
      { label: 'install antigravity', args: ['install', 'antigravity'], has: 'The "antigravity" harness takes no "--agent-model" flag.' },
    ];

    for (const c of cases) {
      const project = c.label === 'render' ? [] : ['--project', projectRoot];
      const result = run([...c.args, ...project, ...flag]);
      assert.equal(result.status, 2, `${c.label}: ${result.stdout}${result.stderr}`);
      assert.ok(result.stderr.includes(c.has), `${c.label}: ${result.stderr}`);
      assert.deepEqual(fs.readdirSync(projectRoot), [], c.label);
    }
    assert.equal(fs.existsSync(outDir), false, 'render created no output directory');
  } finally {
    removeFixture(projectRoot);
    removeFixture(renderParent);
  }
});

test('--agent-model exits 2 for an agent the source does not ship, a value the check refuses, and a malformed flag, and writes no file', () => {
  const pluginRoot = createStubPluginRoot();
  const projectRoot = createTempProjectRoot();
  try {
    const cases = [
      { label: 'an agent the source does not ship', values: ['nope=a/b'], has: '"--agent-model" names the agent "nope", which this plugin does not ship.' },
      { label: 'an empty value for an agent the source does not ship', values: ['nope='], has: 'names the agent "nope"' },
      { label: 'a value the check refuses', values: ['one=Not A Model'], has: STUB_REASON },
      { label: 'a refused value after a good flag', values: ['one=a/b', 'two=bad'], has: '"--agent-model two=bad" holds a bad model value.' },
      { label: 'a flag with no "="', values: ['one'], has: '"--agent-model one" holds no "=".' },
      { label: 'a flag with no agent', values: ['=a/b'], has: '"--agent-model =a/b" names no agent.' },
      { label: 'one agent two times', values: ['one=a/b', 'one=c/d'], has: '"--agent-model" names the agent "one" two times.' },
    ];

    for (const command of ['install', 'upgrade']) {
      for (const c of cases) {
        const label = `${command}: ${c.label}`;
        const result = runStub([command, STUB_ID, ...agentModelFlags(c.values)], { projectRoot, pluginRoot });
        assert.equal(result.status, 2, `${label}: ${result.out}`);
        assert.ok(result.out.includes(c.has), `${label}: ${result.out}`);
        assert.deepEqual(fs.readdirSync(projectRoot), [], label);
      }
    }

    // The stub leaves the registry after each call.
    assert.equal(adapters[STUB_ID], undefined);
  } finally {
    removeFixture(pluginRoot);
    removeFixture(projectRoot);
  }
});

test('install --dry-run and upgrade --dry-run with --agent-model write no store and change no file', () => {
  const pluginRoot = createStubPluginRoot();
  const projectRoot = createTempProjectRoot();
  try {
    const roots = { projectRoot, pluginRoot };

    const dryInstall = runStub(['install', STUB_ID, '--dry-run', ...agentModelFlags(['one=a/b'])], roots);
    assert.equal(dryInstall.status, 0, dryInstall.out);
    assert.ok(dryInstall.out.includes(`Would write: ${STUB_STORE}, with the model of one.`), dryInstall.out);
    assert.deepEqual(fs.readdirSync(projectRoot), []);

    assert.equal(runStub(['install', STUB_ID], roots).status, 0);
    assert.equal(fs.existsSync(path.join(projectRoot, ...STUB_STORE.split('/'))), false, 'no flag, no store');

    const before = snapshotTree(projectRoot);
    const dryUpgrade = runStub(['upgrade', STUB_ID, '--dry-run', ...agentModelFlags(['one=a/b'])], roots);
    assert.equal(dryUpgrade.status, 0, dryUpgrade.out);
    assert.ok(dryUpgrade.out.includes(`Would write: ${STUB_STORE}, with the model of one.`), dryUpgrade.out);
    assert.deepEqual(snapshotTree(projectRoot), before);
  } finally {
    removeFixture(pluginRoot);
    removeFixture(projectRoot);
  }
});

test('--agent-model writes the store after a good apply, and the model line survives an upgrade', () => {
  const pluginRoot = createStubPluginRoot();
  const projectRoot = createTempProjectRoot();
  try {
    const roots = { projectRoot, pluginRoot };
    const agentOne = `${STUB_ROOT}/agents/one.md`;
    const agentTwo = `${STUB_ROOT}/agents/two.md`;

    const install = runStub(['install', STUB_ID, ...agentModelFlags(['two=a/b#high', 'one=a/b'])], roots);
    assert.equal(install.status, 0, install.out);
    assert.equal(
      readRel(projectRoot, STUB_STORE),
      '{\n  "schema": 1,\n  "agentModels": {\n    "one": "a/b",\n    "two": "a/b#high"\n  }\n}\n'
    );
    assert.ok(install.out.includes(`Agent models: ${STUB_STORE} holds the model of one, two.`), install.out);
    assert.match(readRel(projectRoot, agentOne), /^model: a\/b$/m);
    assert.match(readRel(projectRoot, agentTwo), /^model: "a\/b#high"$/m);

    // The store carries no manifest entry.
    const manifest = JSON.parse(readRel(projectRoot, `${STUB_ROOT}/.beast-mode-manifest.json`));
    assert.equal(manifest.files.some((file) => file.destination === STUB_STORE), false);

    // An upgrade with no flag renders the same line from the store, so the
    // agent file stays owned, the run skips nothing, and the store stays.
    const storeBefore = readRel(projectRoot, STUB_STORE);
    const plain = runStub(['upgrade', STUB_ID], roots);
    assert.equal(plain.status, 0, plain.out);
    assert.match(plain.out, /⏭️ Skipped: 0\n/);
    assert.doesNotMatch(plain.out, /you edited it/);
    assert.doesNotMatch(plain.out, /Agent models:/);
    assert.match(readRel(projectRoot, agentOne), /^model: a\/b$/m);
    assert.equal(readRel(projectRoot, STUB_STORE), storeBefore);

    // The upgrade with no harness reads the store too.
    const all = runStub(['upgrade'], roots);
    assert.equal(all.status, 0, all.out);
    assert.match(all.out, /⏭️ Skipped: 0\n/);
    assert.match(readRel(projectRoot, agentOne), /^model: a\/b$/m);

    // A hand edit of the store renders on the next upgrade.
    fs.writeFileSync(
      path.join(projectRoot, ...STUB_STORE.split('/')),
      JSON.stringify({ schema: 1, agentModels: { one: 'x/y', two: 'a/b#high' } })
    );
    assert.equal(runStub(['upgrade', STUB_ID], roots).status, 0);
    assert.match(readRel(projectRoot, agentOne), /^model: x\/y$/m);

    // An empty value removes the key, and the render drops the line.
    const removed = runStub(['upgrade', STUB_ID, ...agentModelFlags(['one='])], roots);
    assert.equal(removed.status, 0, removed.out);
    assert.doesNotMatch(readRel(projectRoot, agentOne), /^model:/m);
    assert.match(readRel(projectRoot, agentTwo), /^model: "a\/b#high"$/m);
    assert.deepEqual(JSON.parse(readRel(projectRoot, STUB_STORE)), {
      schema: 1,
      agentModels: { two: 'a/b#high' },
    });
  } finally {
    removeFixture(pluginRoot);
    removeFixture(projectRoot);
  }
});

test('a bad store stops its own harness with exit 2 before any write, and the upgrade with no harness goes on to the next harness', () => {
  const pluginRoot = createStubPluginRoot();
  const projectRoot = createTempProjectRoot();
  try {
    const roots = { projectRoot, pluginRoot };
    assert.equal(runStub(['install', 'claude'], roots).status, 0);
    assert.equal(runStub(['install', STUB_ID, ...agentModelFlags(['one=a/b'])], roots).status, 0);

    const storeFile = path.join(projectRoot, ...STUB_STORE.split('/'));
    const badStores = [
      '{ not json',
      '{ "schema": 2, "agentModels": {} }',
      '{ "schema": 1, "agentModels": [] }',
      '{ "schema": 1, "agentModels": { "one": 5 } }',
      '{ "schema": 1, "agentModels": { "one": "Not A Model" } }',
    ];

    for (const bad of badStores) {
      fs.writeFileSync(storeFile, bad);
      const before = snapshotTree(projectRoot);

      const plain = runStub(['upgrade', STUB_ID], roots);
      assert.equal(plain.status, 2, `${bad}: ${plain.out}`);
      assert.ok(plain.out.includes(storeFile), `${bad}: ${plain.out}`);
      assert.deepEqual(snapshotTree(projectRoot), before, bad);

      // A run with a flag reads the store before any write as well.
      const flagged = runStub(['upgrade', STUB_ID, ...agentModelFlags(['two=a/b'])], roots);
      assert.equal(flagged.status, 2, `${bad}: ${flagged.out}`);
      assert.deepEqual(snapshotTree(projectRoot), before, bad);
    }

    // The batch upgrades claude, and the stub harness fails alone.
    const stubBefore = snapshotTree(path.join(projectRoot, STUB_ROOT));
    const all = runStub(['upgrade'], roots);
    assert.equal(all.status, 2, all.out);
    assert.ok(all.out.includes(storeFile), all.out);
    assert.match(all.out, /✓ claude \(\.claude\): exit 0/);
    assert.match(all.out, /✗ stub-models \(\.stub-models\): exit 2/);
    assert.deepEqual(snapshotTree(path.join(projectRoot, STUB_ROOT)), stubBefore);
  } finally {
    removeFixture(pluginRoot);
    removeFixture(projectRoot);
  }
});

// Code review CR-1, CR-2, CR-4, and CR-10: the flags of a run merge over
// the store before the check, a stored key of an agent the source does not
// ship drops out, a failed store write names the upgrade that heals it, and
// a skipped agent file is named next to the store line.

test('a flag replaces or removes a bad stored value, and a bad stored value that no flag names still exits 2 with the file, the cause, and the fix', () => {
  const pluginRoot = createStubPluginRoot();
  const projectRoot = createTempProjectRoot();
  try {
    const roots = { projectRoot, pluginRoot };
    const storeFile = path.join(projectRoot, ...STUB_STORE.split('/'));
    const agentOne = `${STUB_ROOT}/agents/one.md`;
    const agentTwo = `${STUB_ROOT}/agents/two.md`;
    const writeStore = (models) => fs.writeFileSync(storeFile, JSON.stringify({ schema: 1, agentModels: models }));
    const storedModels = () => JSON.parse(readRel(projectRoot, STUB_STORE)).agentModels;

    // Before the first install, the fix names the install, which writes
    // nothing, and the flag it names repairs that install.
    fs.mkdirSync(path.dirname(storeFile), { recursive: true });
    writeStore({ one: 'Not A Model' });
    const first = runStub(['install', STUB_ID], roots);
    assert.equal(first.status, 2, first.out);
    assert.ok(first.out.includes(`or run "beast-mode install ${STUB_ID} --agent-model one=<value>" to replace it`), first.out);
    assert.deepEqual(fs.readdirSync(path.join(projectRoot, STUB_ROOT)), ['.beast-mode-settings.json']);
    const repaired = runStub(['install', STUB_ID, ...agentModelFlags(['one=a/b', 'two=a/b'])], roots);
    assert.equal(repaired.status, 0, repaired.out);
    assert.deepEqual(storedModels(), { one: 'a/b', two: 'a/b' });

    // A bad value that no flag names stops the run before any write. The
    // project holds an install now, so "install" names the upgrade too: a
    // second install exits 7.
    writeStore({ one: 'Not A Model', two: 'a/b' });
    const before = snapshotTree(projectRoot);
    const fix =
      `Fix the value of "one" in "${storeFile}", or run "beast-mode upgrade ${STUB_ID} --agent-model one=<value>" ` +
      `to replace it, or "beast-mode upgrade ${STUB_ID} --agent-model one=" to remove it.`;
    for (const args of [['upgrade', STUB_ID, ...agentModelFlags(['two=c/d'])], ['upgrade', STUB_ID], ['install', STUB_ID]]) {
      const label = args.join(' ');
      const blocked = runStub(args, roots);
      assert.equal(blocked.status, 2, `${label}: ${blocked.out}`);
      assert.ok(
        blocked.out.includes(`✗ The settings store at "${storeFile}" holds a bad model for the agent "one".\n`),
        `${label}: ${blocked.out}`
      );
      assert.ok(blocked.out.includes(`\nThe key "one" holds "Not A Model". ${STUB_REASON}\n`), `${label}: ${blocked.out}`);
      assert.ok(blocked.out.includes(`\n${fix}\n`), `${label}: ${blocked.out}`);
      assert.deepEqual(snapshotTree(projectRoot), before, label);
    }

    // A flag that names the agent replaces the bad value.
    const replaced = runStub(['upgrade', STUB_ID, ...agentModelFlags(['one=c/d'])], roots);
    assert.equal(replaced.status, 0, replaced.out);
    assert.deepEqual(storedModels(), { one: 'c/d', two: 'a/b' });
    assert.match(readRel(projectRoot, agentOne), /^model: c\/d$/m);

    // An empty flag removes a bad value, a value that is not a string included.
    for (const bad of ['Not A Model', '', 5, null, ['a/b']]) {
      const label = JSON.stringify(bad);
      writeStore({ one: bad, two: 'a/b' });
      const removed = runStub(['upgrade', STUB_ID, ...agentModelFlags(['one='])], roots);
      assert.equal(removed.status, 0, `${label}: ${removed.out}`);
      assert.deepEqual(storedModels(), { two: 'a/b' }, label);
      assert.doesNotMatch(readRel(projectRoot, agentOne), /^model:/m, label);
      assert.match(readRel(projectRoot, agentTwo), /^model: a\/b$/m, label);
    }
  } finally {
    removeFixture(pluginRoot);
    removeFixture(projectRoot);
  }
});

test('a stored key of an agent the source does not ship stops no run, and the next write drops it with one info line', () => {
  const pluginRoot = createStubPluginRoot();
  const projectRoot = createTempProjectRoot();
  try {
    const roots = { projectRoot, pluginRoot };
    const storeFile = path.join(projectRoot, ...STUB_STORE.split('/'));
    const agentOne = `${STUB_ROOT}/agents/one.md`;
    const drop = /dropped the model of|Would drop:/;
    assert.equal(runStub(['install', STUB_ID, ...agentModelFlags(['one=a/b'])], roots).status, 0);

    // Two stale keys, whose values fail the check and the string rule.
    const staleText = JSON.stringify({ schema: 1, agentModels: { 'old-agent': 'Not A Model', one: 'a/b', zombie: 5 } });
    fs.writeFileSync(storeFile, staleText);

    // A run with no flag writes no store, so it drops nothing and prints no line.
    for (const args of [['upgrade', STUB_ID], ['upgrade']]) {
      const label = args.join(' ');
      const plain = runStub(args, roots);
      assert.equal(plain.status, 0, `${label}: ${plain.out}`);
      assert.match(plain.out, /⏭️ Skipped: 0\n/, label);
      assert.doesNotMatch(plain.out, drop, label);
      assert.equal(fs.readFileSync(storeFile, 'utf8'), staleText, label);
      assert.match(readRel(projectRoot, agentOne), /^model: a\/b$/m, label);
    }

    // A dry run names the drop and writes nothing.
    const before = snapshotTree(projectRoot);
    const dry = runStub(['upgrade', STUB_ID, '--dry-run', ...agentModelFlags(['two=c/d'])], roots);
    assert.equal(dry.status, 0, dry.out);
    assert.ok(dry.out.includes(`ℹ Would write: ${STUB_STORE}, with the model of one, two.\n`), dry.out);
    assert.ok(
      dry.out.includes(
        `ℹ Would drop: the model of old-agent, zombie from ${STUB_STORE}, because this plugin ships no agent of those names.\n`
      ),
      dry.out
    );
    assert.deepEqual(snapshotTree(projectRoot), before);

    // The next write drops both keys, and one info line names them.
    const written = runStub(['upgrade', STUB_ID, ...agentModelFlags(['two=c/d'])], roots);
    assert.equal(written.status, 0, written.out);
    assert.deepEqual(JSON.parse(readRel(projectRoot, STUB_STORE)), { schema: 1, agentModels: { one: 'a/b', two: 'c/d' } });
    assert.ok(written.out.includes(`ℹ Agent models: ${STUB_STORE} holds the model of one, two.\n`), written.out);
    assert.deepEqual(
      written.out.split('\n').filter((line) => drop.test(line)),
      [`ℹ Agent models: dropped the model of old-agent, zombie from ${STUB_STORE}, because this plugin ships no agent of those names.`]
    );

    // One stale key takes the singular, and a store with none prints no drop line.
    fs.writeFileSync(storeFile, JSON.stringify({ schema: 1, agentModels: { gone: 'a/b', one: 'a/b', two: 'c/d' } }));
    const single = runStub(['upgrade', STUB_ID, ...agentModelFlags(['one='])], roots);
    assert.equal(single.status, 0, single.out);
    assert.ok(
      single.out.includes(
        `ℹ Agent models: dropped the model of gone from ${STUB_STORE}, because this plugin ships no agent of that name.\n`
      ),
      single.out
    );
    assert.deepEqual(JSON.parse(readRel(projectRoot, STUB_STORE)), { schema: 1, agentModels: { two: 'c/d' } });
    const clean = runStub(['upgrade', STUB_ID, ...agentModelFlags(['one=a/b'])], roots);
    assert.equal(clean.status, 0, clean.out);
    assert.doesNotMatch(clean.out, drop);
  } finally {
    removeFixture(pluginRoot);
    removeFixture(projectRoot);
  }
});

test('a store write that fails after a good apply exits 6, and its fix names the upgrade with the same flags, which brings the store in line', () => {
  const pluginRoot = createStubPluginRoot();
  const projectRoot = createTempProjectRoot();
  try {
    const roots = { projectRoot, pluginRoot };
    const storeFile = path.join(projectRoot, ...STUB_STORE.split('/'));
    const agentOne = `${STUB_ROOT}/agents/one.md`;
    const agentTwo = `${STUB_ROOT}/agents/two.md`;
    const flags = agentModelFlags(['one=a/b', 'two=a/b#high']);

    // apply() runs the adapter check after the files land and before the
    // manifest, so this check puts a directory at the store path: every read
    // of the run passes, every file lands, and only the store write fails.
    /** @type {import('../adapters/index.js').Adapter} */
    const blocked = {
      ...stubAdapter,
      check({ projectRoot: root }) {
        const file = path.join(root, ...STUB_STORE.split('/'));
        fs.rmSync(file, { force: true });
        fs.mkdirSync(file);
        return { ok: true, notes: [] };
      },
    };

    const install = runStub(['install', STUB_ID, ...flags], { ...roots, adapter: blocked });
    assert.equal(install.status, 6, install.out);
    assert.ok(
      install.out.includes(`✗ Beast Mode wrote the files of "${STUB_ID}", but not its settings store at "${storeFile}".\n`),
      install.out
    );
    assert.match(install.out, /^E[A-Z]+: /m);
    assert.ok(
      install.out.includes(
        `\nFix the cause, then run "beast-mode upgrade ${STUB_ID} --agent-model 'one=a/b' --agent-model 'two=a/b#high'". ` +
          'Keep the same flags: a run without them renders the agents from the old store.\n'
      ),
      install.out
    );
    assert.doesNotMatch(install.out, /Agent models:|run the command again/);
    assert.match(readRel(projectRoot, agentOne), /^model: a\/b$/m);
    assert.match(readRel(projectRoot, agentTwo), /^model: "a\/b#high"$/m);
    assert.ok(fs.statSync(storeFile).isDirectory());

    // "Run the command again" would mislead: a second install exits 7.
    fs.rmdirSync(storeFile);
    assert.equal(runStub(['install', STUB_ID, ...flags], roots).status, 7);

    // The command of the fix writes the store and changes no other file.
    const recover = runStub(['upgrade', STUB_ID, ...flags], roots);
    assert.equal(recover.status, 0, recover.out);
    assert.match(recover.out, /✅ Updated: 0\n/);
    assert.match(recover.out, /⏭️ Skipped: 0\n/);
    assert.deepEqual(JSON.parse(readRel(projectRoot, STUB_STORE)), {
      schema: 1,
      agentModels: { one: 'a/b', two: 'a/b#high' },
    });

    // An upgrade names its own flags, a removal flag included.
    const upgrade = runStub(['upgrade', STUB_ID, ...agentModelFlags(['one='])], { ...roots, adapter: blocked });
    assert.equal(upgrade.status, 6, upgrade.out);
    assert.ok(upgrade.out.includes(`\nFix the cause, then run "beast-mode upgrade ${STUB_ID} --agent-model 'one='". `), upgrade.out);
    assert.doesNotMatch(readRel(projectRoot, agentOne), /^model:/m);
  } finally {
    removeFixture(pluginRoot);
    removeFixture(projectRoot);
  }
});

test('an agent file that the run skips takes one info line when the run changed its model: the file does not hold it, and --force writes it', () => {
  const pluginRoot = createStubPluginRoot();
  const projectRoot = createTempProjectRoot();
  try {
    const roots = { projectRoot, pluginRoot };
    const agentOne = `${STUB_ROOT}/agents/one.md`;
    const agentTwo = `${STUB_ROOT}/agents/two.md`;
    const force = `Run \`beast-mode upgrade ${STUB_ID} --force\` to write it. A backup runs first.`;
    const skippedLines = (out) => out.split('\n').filter((line) => line.includes(' skipped, so it '));

    // Install: an agent file that the user already had is skipped.
    fs.mkdirSync(path.join(projectRoot, STUB_ROOT, 'agents'), { recursive: true });
    fs.writeFileSync(path.join(projectRoot, ...agentOne.split('/')), 'My own agent.\n');
    const install = runStub(['install', STUB_ID, ...agentModelFlags(['one=a/b', 'two=a/b'])], roots);
    assert.equal(install.status, 0, install.out);
    assert.deepEqual(skippedLines(install.out), [
      `ℹ ${agentOne} was skipped, so it does not hold the stored model "a/b". ${force}`,
    ]);
    assert.equal(readRel(projectRoot, agentOne), 'My own agent.\n');
    assert.match(readRel(projectRoot, agentTwo), /^model: a\/b$/m);

    // Upgrade: an edited agent file is skipped too. The line names only the
    // agent whose model this run changed. The flag of "one" repeats its
    // stored value, so its skipped file takes no line.
    fs.appendFileSync(path.join(projectRoot, ...agentTwo.split('/')), '\nMy edit.\n');
    const edited = readRel(projectRoot, agentTwo);
    const flags = agentModelFlags(['one=a/b', 'two=c/d#high']);

    const dry = runStub(['upgrade', STUB_ID, '--dry-run', ...flags], roots);
    assert.equal(dry.status, 0, dry.out);
    assert.deepEqual(skippedLines(dry.out), [
      `ℹ ${agentTwo} would be skipped, so it would not hold the stored model "c/d#high". ${force}`,
    ]);

    const upgrade = runStub(['upgrade', STUB_ID, ...flags], roots);
    assert.equal(upgrade.status, 0, upgrade.out);
    assert.deepEqual(skippedLines(upgrade.out), [
      `ℹ ${agentTwo} was skipped, so it does not hold the stored model "c/d#high". ${force}`,
    ]);
    assert.equal(readRel(projectRoot, agentTwo), edited);
    assert.deepEqual(JSON.parse(readRel(projectRoot, STUB_STORE)).agentModels, { one: 'a/b', two: 'c/d#high' });

    // The fix of the line writes each stored model, with a backup first.
    const forced = runStub(['upgrade', STUB_ID, '--force'], roots);
    assert.equal(forced.status, 0, forced.out);
    assert.match(forced.out, /📦 Backup: \S/);
    assert.match(readRel(projectRoot, agentOne), /^model: a\/b$/m);
    assert.match(readRel(projectRoot, agentTwo), /^model: "c\/d#high"$/m);
  } finally {
    removeFixture(pluginRoot);
    removeFixture(projectRoot);
  }
});

test('a store file in the root of claude, dsh, or antigravity changes no byte of its install, and the run reads none', () => {
  const storeText = '{\n  "schema": 1,\n  "agentModels": {\n    "solution-architect": "a/b#high"\n  }\n}\n';

  for (const id of ['claude', 'dsh', 'antigravity']) {
    const { harnessRoot } = adapters[id];
    const storeRel = `${harnessRoot}/.beast-mode-settings.json`;
    const clean = createTempProjectRoot();
    const stray = createTempProjectRoot();
    try {
      const storeFile = path.join(stray, ...storeRel.split('/'));
      fs.mkdirSync(path.dirname(storeFile), { recursive: true });
      fs.writeFileSync(storeFile, storeText);

      assert.equal(run(['install', id, '--project', clean]).status, 0, id);
      assert.equal(run(['install', id, '--project', stray]).status, 0, id);

      // Every file but the store and the two timestamped records is equal.
      const timestamped = [`${harnessRoot}/.beast-mode-manifest.json`, '.beast-mode/version.json'];
      const skip = new Set([storeRel, ...timestamped]);
      const strip = (tree) => Object.fromEntries(Object.entries(tree).filter(([rel]) => !skip.has(rel)));
      const strayTree = snapshotTree(stray);
      assert.ok(Object.keys(strayTree).length > 40, id);
      assert.deepEqual(strip(strayTree), strip(snapshotTree(clean)), id);

      const files = (root) =>
        JSON.parse(fs.readFileSync(path.join(root, ...timestamped[0].split('/')), 'utf8')).files;
      assert.deepEqual(files(stray), files(clean), id);
      assert.equal(files(stray).some((file) => file.destination === storeRel), false, id);
      assert.equal(fs.readFileSync(storeFile, 'utf8'), storeText, id);

      // A store that is not JSON stops nothing, because the run reads none.
      fs.writeFileSync(storeFile, '{ not json');
      const upgrade = run(['upgrade', id, '--project', stray]);
      assert.equal(upgrade.status, 0, `${id}: ${upgrade.stdout}${upgrade.stderr}`);
      assert.match(upgrade.stdout, /⏭️ Skipped: 0\n/, id);
      assert.equal(fs.readFileSync(storeFile, 'utf8'), '{ not json', id);
    } finally {
      removeFixture(clean);
      removeFixture(stray);
    }
  }
});

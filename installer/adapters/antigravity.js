// installer/adapters/antigravity.js
//
// The Google Antigravity CLI (agy) adapter. It renders the command skills
// into ".agent/skills/<name>/SKILL.md" and the shipped agents into the flat
// file ".agent/skills/<name>.md", the same shape as the dsh adapter under a
// different root.
//
// The root is ".agent/", not ".agents/". Antigravity reads workspace skills
// from ".agent/skills/" and ".agents/skills/" both, and on a duplicate name
// the ".agent/" copy wins (measured on agy 1.5.18). dsh owns ".agents/", so
// a project that holds both harnesses keeps two rendered trees, and agy
// still runs its own copy of each command.
//
// Antigravity, like dsh, does not substitute "$ARGUMENTS", so a command
// skill that holds the token gains the same note at the top of its body. It
// reads no project-level agent file, so a shipped agent becomes a flat file
// with "user-invocable: false", which agy does not list as a skill.
//
// This adapter transforms no shared file: every entry outside "skill" and
// "agent" falls through mapFrontmatter() and renderBody() unchanged, so the
// shared dev-doc root stays byte-identical across every harness (Decision 9).

import fs from 'node:fs';
import path from 'node:path';

import { ARGUMENTS_NOTE } from './dsh.js';

/** @typedef {import('../lib/source.js').Entry} Entry */

/** The harness root, project-relative. */
const ROOT = '.agent';

/**
 * The other workspace customization roots that Antigravity reads, besides
 * ROOT. A skill folder of the same name in one of them collides with the
 * rendered command. ".agents/" is left out on purpose: the dsh adapter
 * writes the same skill names there, and the ".agent/" copy wins.
 */
const OTHER_ROOTS = ['_agent', '_agents'];

export { ARGUMENTS_NOTE };

/**
 * @param {Entry} entry
 * @returns {string | null}
 */
function destination(entry) {
  if (entry.kind === 'skill') {
    return `${ROOT}/skills/${entry.name}/${entry.relPath}`;
  }
  if (entry.kind === 'agent') {
    return `${ROOT}/skills/${entry.name}.md`;
  }
  return null;
}

/**
 * A skill keeps its source frontmatter bytes, so this returns null for a
 * skill entry. An agent gains "user-invocable: false" on top of every
 * source key, so a user never runs an agent directly. Every other entry
 * kind returns null, so this adapter transforms no shared file.
 *
 * @param {Entry} entry
 * @param {Record<string, string> | undefined} data
 * @returns {Record<string, string> | null}
 */
function mapFrontmatter(entry, data) {
  if (entry.kind === 'agent') {
    return { ...data, 'user-invocable': 'false' };
  }
  return null;
}

/**
 * Insert the arguments note above a command skill body that holds the
 * token. Every other body returns unchanged.
 *
 * @param {Entry} entry
 * @param {string} body
 * @returns {string}
 */
function renderBody(entry, body) {
  if (entry.kind === 'skill' && body.includes('$ARGUMENTS')) {
    const note = ARGUMENTS_NOTE.replace('<name>', entry.name);
    return `${note}\n\n${body}`;
  }
  return body;
}

/**
 * @param {{ version: string }} ctx
 * @returns {{ destination: string, content: string }[]}
 */
function extraFiles(ctx) {
  return [{ destination: `${ROOT}/.beast-mode-version`, content: `${ctx.version}\n` }];
}

/**
 * List the agent names this plugin ships, read from templates/agents/.
 *
 * @param {string} pluginRoot
 * @returns {string[]}
 */
function readAgentNames(pluginRoot) {
  const agentsDir = path.join(pluginRoot, 'templates', 'agents');
  if (!fs.existsSync(agentsDir)) return [];
  return fs
    .readdirSync(agentsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => entry.name.slice(0, -3));
}

/**
 * The Antigravity shadow and collision check. It reports every hit and
 * changes no file.
 *
 * @param {{ projectRoot: string, skillNames: string[], pluginRoot: string }} ctx
 * @returns {{ ok: boolean, notes: string[] }}
 */
function check({ projectRoot, skillNames, pluginRoot }) {
  const notes = [];

  // Rule 1: a skill folder of the same name under another root that
  // Antigravity reads. The precedence between those roots is not
  // documented, so the command may answer the other copy.
  for (const root of OTHER_ROOTS) {
    for (const name of skillNames) {
      const otherPath = path.join(projectRoot, root, 'skills', name);
      if (fs.existsSync(otherPath)) {
        notes.push(
          `"${root}/skills/${name}" exists. Antigravity reads that root as well as ` +
            `"${ROOT}/", so "/${name}" may answer the "${root}" copy instead of the ` +
            'file this adapter wrote.'
        );
      }
    }
  }

  // Rule 2: a flat file sits where this adapter writes a skill folder.
  for (const name of skillNames) {
    const flatPath = path.join(projectRoot, ROOT, 'skills', `${name}.md`);
    if (fs.existsSync(flatPath) && fs.statSync(flatPath).isFile()) {
      notes.push(
        `"${ROOT}/skills/${name}.md" is a flat file, but this adapter writes the ` +
          `command "${name}" as a folder at "${ROOT}/skills/${name}/SKILL.md". ` +
          'The flat file and the folder collide on the same name.'
      );
    }
  }

  // Rule 3: a folder sits where this adapter writes a flat agent file.
  for (const name of readAgentNames(pluginRoot)) {
    const folderPath = path.join(projectRoot, ROOT, 'skills', name);
    if (fs.existsSync(folderPath) && fs.statSync(folderPath).isDirectory()) {
      notes.push(
        `"${ROOT}/skills/${name}/" is a folder, but this adapter writes the agent ` +
          `"${name}" as a flat file at "${ROOT}/skills/${name}.md". ` +
          'The folder and the flat file collide on the same name.'
      );
    }
  }

  return notes.length > 0 ? { ok: false, notes } : { ok: true, notes: [] };
}

/** @type {import('./index.js').Adapter} */
export const antigravity = {
  id: 'antigravity',
  glossaryHarnessId: 'antigravity',
  harnessRoot: ROOT,
  destination,
  mapFrontmatter,
  renderBody,
  extraFiles,
  check,
};

export default antigravity;

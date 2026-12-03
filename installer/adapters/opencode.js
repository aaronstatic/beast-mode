// installer/adapters/opencode.js
//
// The OpenCode adapter. It renders the command skills into
// ".opencode/skills/<name>/SKILL.md", one thin command file per command
// skill into ".opencode/commands/<name>.md", and the shipped agents into
// ".opencode/agents/<name>.md", with the allowlist frontmatter of a native
// OpenCode subagent.
//
// Facts this adapter rests on (docs/features/harness-support/opencode-support):
//
// A2. OpenCode reads project skills from ".claude/skills", ".agents/skills",
//     and ".opencode/skills", and the last one wins a name clash. So the
//     OpenCode copy of a command beats the Claude Code and the dsh copy
//     inside one project. OpenCode never reads ".agent/", the Antigravity
//     root. https://opencode.ai/docs/skills.md
// A3. OpenCode substitutes "$ARGUMENTS" in a command file, not in a skill,
//     and the model cannot run a command. So a skill that holds the token
//     gains an arguments note. The typed "/name" gesture needs a file at
//     ".opencode/commands/<name>.md", so commandFile() writes one per
//     skill: the skill description, then three lines that load the skill
//     and pass the arguments (Decision 4). OpenCode also reads the legacy
//     folder ".opencode/command/", which check() reports.
//     https://opencode.ai/docs/commands.md
// A4. OpenCode reads a project agent from ".opencode/agents/<name>.md". It
//     takes the agent id from the file name, advertises a subagent by its
//     "description", and defaults to "mode: primary". So a Beast Mode agent
//     renders "description" and "mode: subagent", and no other source key.
//     https://opencode.ai/docs/agents.md
// A11. OpenCode V2 has no effort key on an agent. The variant of the model
//     is the one effort knob, so the user picks a model per agent as
//     "<provider>/<model>#<variant>". A subagent with no "model" key runs on
//     the model of the session. https://opencode.ai/docs/models.md
//
// The agent model (implementation.md section 5.12, Decision 16). The core
// keeps the model of each shipped agent in ".opencode/.beast-mode-settings.json"
// and passes it to mapFrontmatter() as the third argument, settings, on
// every install and upgrade. An agent with a stored value renders "model"
// after "mode" (rule 7), so the manifest hash covers the line and an
// upgrade that renders the same value finds the file owned. An agent with
// no value renders no "model" key, the same bytes as before the store.
// checkAgentModel() proves the shape of a value only. No install can check
// that the provider, the model, or the variant exists. OpenCode 2.4.3 loads
// an agent file with an unknown model or variant without a warning, and the
// agent then fails when it starts (live check L13).
//
// This adapter transforms no shared file: every entry outside "skill" and
// "agent" falls through mapFrontmatter() and renderBody() unchanged, so the
// shared dev-doc root stays byte-identical across every harness (Decision 9).
// It imports node:fs, node:path, and join() of lib/frontmatter.js, and it
// writes nothing.

import fs from 'node:fs';
import path from 'node:path';

import { join as joinFrontmatter } from '../lib/frontmatter.js';

/** @typedef {import('../lib/source.js').Entry} Entry */
/** @typedef {import('../lib/settings.js').Settings} Settings */

/** The harness root, project-relative. */
const ROOT = '.opencode';

/** The folder, under the root, that OpenCode reads a typed "/name" from. */
const COMMAND_FOLDER = 'commands';

/** The legacy folder, under the root, that OpenCode still reads. */
const LEGACY_COMMAND_FOLDER = 'command';

/**
 * The OpenCode arguments note. OpenCode does not substitute "$ARGUMENTS" in a
 * skill. The command file sends the text that follows "/<name>" on an
 * "Arguments:" line instead.
 */
export const ARGUMENTS_NOTE = `> **Arguments on this harness.** OpenCode does not substitute \`$ARGUMENTS\` in a skill.
> When the user typed \`/<name>\`, the command file sent the text that followed it on an
> \`Arguments:\` line. Use that text wherever this skill writes \`$ARGUMENTS\`. When another
> skill loads this skill, use the arguments that the caller states. When no such text
> exists, treat \`$ARGUMENTS\` as empty.`;

/** The longest agent model value, in characters (section 5.12, "The value"). */
export const AGENT_MODEL_MAX_LENGTH = 200;

/**
 * The shape of an agent model value (section 5.12, "The value"): a provider
 * id, one "/", a model id, and an optional "#" and variant name. Each part
 * starts with a letter or a digit. The provider id and the variant then take
 * letters, digits, ".", "_", and "-". The model id also takes ":", "@", "/",
 * and "+", so "openrouter/vendor/model" splits at the first "/". The pattern
 * admits no space, no quote, and no line break, so a value that matches
 * stays one frontmatter line. It proves the shape only, and it does not
 * hold the length limit, AGENT_MODEL_MAX_LENGTH.
 */
export const AGENT_MODEL_PATTERN =
  /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._:@/+-]*(?:#[A-Za-z0-9][A-Za-z0-9._-]*)?$/;

/** The first character of a provider id, a model id, and a variant. */
const LEAD_CHAR = /^[A-Za-z0-9]$/;

/** A later character of a provider id and a variant. */
const NAME_CHAR = /^[A-Za-z0-9._-]$/;

/** A later character of a model id. */
const MODEL_CHAR = /^[A-Za-z0-9._:@/+-]$/;

/**
 * Check one part of an agent model value. Returns null for a good part,
 * else the sentence that names the broken rule.
 *
 * @param {string} part
 * @param {{ label: string, empty: string, later: RegExp, allowed: string }} rule
 *   label names the part. empty is the sentence for an empty part. later
 *   matches one character after the first. allowed lists those characters.
 * @returns {string | null}
 */
function checkPart(part, { label, empty, later, allowed }) {
  if (part === '') return empty;
  const [first, ...rest] = part;
  if (!LEAD_CHAR.test(first)) {
    return `${label} starts with ${JSON.stringify(first)}, and it must start with an ASCII letter or a digit.`;
  }
  const bad = rest.find((char) => !later.test(char));
  if (bad !== undefined) {
    return `${label} holds ${JSON.stringify(bad)}, and it takes only ASCII letters, digits, ${allowed}.`;
  }
  return null;
}

/**
 * Check the shape of one agent model value, from "--agent-model
 * <agent>=<value>" or from the settings store (section 5.12, "The value").
 * Returns null for a good value, else one sentence that names the broken
 * rule, which the core prints as the cause of an exit-2 error. A stored
 * empty value is refused. The check proves the shape only: it cannot know
 * whether the provider, the model, or the variant exists. It reads no file,
 * and it throws for no input.
 *
 * @param {string} value
 * @returns {string | null}
 */
function checkAgentModel(value) {
  if (typeof value !== 'string') {
    return 'The model value is not a string.';
  }
  if (value.length <= AGENT_MODEL_MAX_LENGTH && AGENT_MODEL_PATTERN.test(value)) {
    return null;
  }

  // The value fails. Find the first broken rule, so the cause line names it.
  if (value === '') {
    return 'The model value is empty, and it must name <provider>/<model> or <provider>/<model>#<variant>.';
  }
  if (value.length > AGENT_MODEL_MAX_LENGTH) {
    return `The model value holds ${value.length} characters, and the limit is ${AGENT_MODEL_MAX_LENGTH}.`;
  }
  if (/\s/.test(value)) {
    return 'The model value holds a space or another blank character, and it must hold none.';
  }

  const slash = value.indexOf('/');
  if (slash === -1) {
    return 'The model value holds no "/", and it must name <provider>/<model> or <provider>/<model>#<variant>.';
  }

  const provider = value.slice(0, slash);
  const providerReason = checkPart(provider, {
    label: 'The provider id before the first "/"',
    empty: 'The provider id before the first "/" is empty.',
    later: NAME_CHAR,
    allowed: '".", "_", and "-"',
  });
  if (providerReason !== null) return providerReason;

  const rest = value.slice(slash + 1);
  const hashes = rest.split('#').length - 1;
  if (hashes > 1) {
    return `The model value holds ${hashes} "#" characters, and it takes at most one, before the variant.`;
  }

  const hash = rest.indexOf('#');
  const model = hash === -1 ? rest : rest.slice(0, hash);
  const modelReason = checkPart(model, {
    label: 'The model id after the first "/"',
    empty: 'The model id after the first "/" is empty.',
    later: MODEL_CHAR,
    allowed: '".", "_", ":", "@", "/", "+", and "-"',
  });
  if (modelReason !== null) return modelReason;

  if (hash !== -1) {
    const variantReason = checkPart(rest.slice(hash + 1), {
      label: 'The variant after "#"',
      empty: 'The variant after "#" is empty.',
      later: NAME_CHAR,
      allowed: '".", "_", and "-"',
    });
    if (variantReason !== null) return variantReason;
  }

  // Every part passed one by one, so no rule above fails. Refuse anyway, so
  // a gap between the parts and the pattern never lets a value through.
  return 'The model value must take the shape <provider>/<model> or <provider>/<model>#<variant>.';
}

/**
 * @param {Entry} entry
 * @returns {string | null}
 */
function destination(entry) {
  if (entry.kind === 'skill') {
    return `${ROOT}/skills/${entry.name}/${entry.relPath}`;
  }
  if (entry.kind === 'agent') {
    return `${ROOT}/agents/${entry.name}.md`;
  }
  return null;
}

/**
 * A skill keeps its source frontmatter bytes, so this returns null for a
 * skill entry. An agent renders an allowlist: "description" when the source
 * holds a string, "mode: subagent", and then "model" when settings holds a
 * value for the agent stem (section 5.12, rule 7). join() quotes a model
 * value that holds "#" or ":". Every other source key is dropped, the source
 * "model" included, so an agent with no stored value renders no "model" key
 * and runs on the model of the session. The probe call of renderContent()
 * passes data as undefined and gets the object too. Every other entry kind
 * returns null. settings is read, never changed.
 *
 * @param {Entry} entry
 * @param {Record<string, string> | undefined} data
 * @param {Settings} settings The agent models of the run. The core passes
 *   one on every call, and every value already passed checkAgentModel().
 * @returns {Record<string, string> | null}
 */
function mapFrontmatter(entry, data, settings) {
  if (entry.kind !== 'agent') return null;
  /** @type {Record<string, string>} */
  const out = {};
  if (data && typeof data.description === 'string') {
    out.description = data.description;
  }
  out.mode = 'subagent';
  const models = settings ? settings.agentModels : undefined;
  if (models && Object.hasOwn(models, entry.name) && typeof models[entry.name] === 'string') {
    out.model = models[entry.name];
  }
  return out;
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
 * The body of every command file, with the skill name in place: load the
 * skill, use the OpenCode section of the glossary, and the "Arguments:" line
 * that OpenCode fills in for "$ARGUMENTS". It ends with one newline.
 *
 * @param {string} name
 * @returns {string}
 */
function commandBody(name) {
  return [
    `Load the \`${name}\` skill with the \`skill\` tool, then follow it to the end.`,
    'This session runs in OpenCode. When `.beast-mode/harness.md` holds a section for each harness, use the OpenCode section.',
    'Arguments: $ARGUMENTS',
    '',
  ].join('\n');
}

/**
 * The command file of one command skill, at ".opencode/commands/<name>.md",
 * so the user types "/<name>" (A3). The frontmatter holds the source
 * "description" when the source holds a string, and no other key. With no
 * "agent", "model", or "subtask" key, the command runs in the current
 * primary agent. join() quotes a value that holds ":" or "#". The core
 * passes data as undefined for a source with no frontmatter block, and that
 * skill gets a header with no key. Every entry but the SKILL.md file of a
 * skill returns null.
 *
 * @param {Entry} entry
 * @param {Record<string, string> | undefined} data
 * @returns {{ destination: string, content: string } | null}
 */
function commandFile(entry, data) {
  if (entry.kind !== 'skill' || entry.relPath !== 'SKILL.md') return null;
  /** @type {Record<string, string>} */
  const header = {};
  if (data && typeof data.description === 'string') {
    header.description = data.description;
  }
  return {
    destination: `${ROOT}/${COMMAND_FOLDER}/${entry.name}.md`,
    content: joinFrontmatter(header, commandBody(entry.name)),
  };
}

/**
 * The OpenCode collision check. It reports every hit and changes no file.
 * A copy under ".claude/skills/" or ".agents/skills/" loses to
 * ".opencode/skills/" (A2), so it is no collision and reports nothing. The
 * check reports two collisions only (Decision 7): a flat skill file beside
 * a skill folder, and a legacy command file beside a command file.
 *
 * @param {{ projectRoot: string, skillNames: string[], pluginRoot: string }} ctx
 * @returns {{ ok: boolean, notes: string[] }}
 */
function check({ projectRoot, skillNames }) {
  const notes = [];

  // Rule 1: a flat file sits where this adapter writes a skill folder.
  // OpenCode reads both skill shapes, so the pair answers one name.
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

  // Rule 2: a legacy command file answers the same "/name" as the command
  // file this adapter writes. OpenCode reads both command folders, and the
  // precedence between the two folders is not documented.
  for (const name of skillNames) {
    const legacyPath = path.join(projectRoot, ROOT, LEGACY_COMMAND_FOLDER, `${name}.md`);
    if (fs.existsSync(legacyPath) && fs.statSync(legacyPath).isFile()) {
      notes.push(
        `"${ROOT}/${LEGACY_COMMAND_FOLDER}/${name}.md" exists. OpenCode reads that legacy ` +
          `folder as well as "${ROOT}/${COMMAND_FOLDER}/", so "/${name}" may answer that file ` +
          `instead of the command file this adapter writes at "${ROOT}/${COMMAND_FOLDER}/${name}.md". ` +
          'The precedence between the two folders is not documented.'
      );
    }
  }

  return notes.length > 0 ? { ok: false, notes } : { ok: true, notes: [] };
}

/** @type {import('./index.js').Adapter} */
export const opencode = {
  id: 'opencode',
  glossaryHarnessId: 'opencode',
  harnessRoot: ROOT,
  destination,
  mapFrontmatter,
  renderBody,
  extraFiles,
  check,
  commandFile,
  checkAgentModel,
};

export default opencode;

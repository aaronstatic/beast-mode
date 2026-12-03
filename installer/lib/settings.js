// installer/lib/settings.js
//
// The harness-local settings store of implementation.md section 5.12, at
// "<harnessRoot>/.beast-mode-settings.json". It keeps the model of each
// shipped agent that the user set with "--agent-model <agent>=<value>", so
// render() writes the same agent file on every install and upgrade
// (Decision 16). The manifest hash covers the rendered line, so an upgrade
// that renders the same value finds the file owned.
//
//   {
//     "schema": 1,
//     "agentModels": {
//       "<agent stem>": "<value>"
//     }
//   }
//
// The core reads a store only for an adapter that holds the optional member
// checkAgentModel(). A run reads it with resolve(): the flags of the run
// merge over the stored values first, and the check runs on the merged
// result after (code review CR-1). A flag therefore replaces or removes a
// stored value that the check refuses. A stored key that names no shipped
// agent drops out of the merged result, so it stops no run, and the next
// write of the store leaves it out. The store carries no manifest entry,
// and no run prunes the file. The user may edit it, and the next upgrade
// renders the edit.
//
// A missing file reads as an empty agentModels. A file that cannot be read,
// is not JSON, holds another schema, or holds no agentModels object raises
// UsageError (exit 2), because no flag can repair it. So does a stored
// value of a shipped agent that no flag replaces, when it is not a string
// or fails the check. The caller resolves the store before any write, so a
// refusal stops the run of its harness with no file changed. read() is the
// strict read of a whole store: every value must be a string, and with a
// check, every value must pass it. The writer keeps the two keys of schema
// 1, sorts the agent keys, indents two spaces, and ends the file with one
// newline.
//
// This module holds no harness name and no harness path. The harness root
// and the command that a fix line names come from the caller, and the value
// check comes from the adapter.

import fs from 'node:fs';
import path from 'node:path';

import { UsageError } from './errors.js';

/** The one schema version this module writes and reads. */
export const SCHEMA = 1;

/** The basename of the store, inside the harness root. */
export const SETTINGS_FILE = '.beast-mode-settings.json';

/** The cause of a refusal whose check returned no sentence. */
const GENERIC_REFUSAL = 'The agent model check of this harness refuses the value.';

/**
 * @typedef {Object} Settings
 * @property {Record<string, string>} agentModels The model of each shipped
 *   agent, keyed by the agent stem, with sorted keys. An agent with no key
 *   takes no model.
 */

/**
 * @param {string} projectRoot
 * @param {string} harnessRoot Project-relative harness root, one adapter's own root path.
 * @returns {string} The absolute store path.
 */
export function settingsPath(projectRoot, harnessRoot) {
  return path.join(projectRoot, ...harnessRoot.split('/'), SETTINGS_FILE);
}

/**
 * @returns {Settings} A fresh store that holds no agent model.
 */
export function emptySettings() {
  return { agentModels: {} };
}

/**
 * Run an agent model check on one value. Returns null when the check
 * returns null, else the sentence that names the broken rule. Any other
 * return refuses the value too, with a generic sentence, so a faulty check
 * fails loudly instead of letting a value through.
 *
 * @param {(value: string) => unknown} check
 * @param {string} value
 * @returns {string | null}
 */
export function checkValue(check, value) {
  const reason = check(value);
  if (reason === null) return null;
  return typeof reason === 'string' && reason.length > 0 ? reason : GENERIC_REFUSAL;
}

/**
 * Build an agentModels object with sorted keys. Object.fromEntries() defines
 * every key as an own property, so a key such as "__proto__" stays a plain
 * key and sets no prototype.
 *
 * @param {Iterable<[string, string]>} entries
 * @returns {Record<string, string>}
 */
function sortedModels(entries) {
  return Object.fromEntries([...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Name the JSON type of a value for a cause line.
 *
 * @param {unknown} value
 * @returns {string}
 */
function kindOf(value) {
  if (value === undefined) return 'no value';
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'an array';
  if (typeof value === 'object') return 'an object';
  return `a ${typeof value}`;
}

/**
 * Read the file of the store and check its shape. Returns null for a
 * missing file, else the raw "agentModels" object, whose values may hold
 * any JSON type. Raises UsageError (exit 2) for a file that cannot be read,
 * is not JSON, holds no JSON object, holds a "schema" other than SCHEMA, or
 * holds no agentModels object. Every message names the file. Keys outside
 * "schema" and "agentModels" are ignored.
 *
 * @param {string} file
 * @returns {Record<string, unknown> | null}
 */
function readModels(file) {
  if (!fs.existsSync(file)) return null;

  const fix =
    `Fix "${file}", or delete it and set each model again with "--agent-model <agent>=<value>". ` +
    'Then run the command again.';

  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    throw new UsageError(
      `The settings store at "${file}" cannot be read.`,
      err instanceof Error ? err.message : String(err),
      fix
    );
  }

  let data;
  try {
    data = JSON.parse(text);
  } catch (err) {
    throw new UsageError(
      `The settings store at "${file}" is not valid JSON.`,
      err instanceof Error ? err.message : String(err),
      fix
    );
  }

  if (!isObject(data)) {
    throw new UsageError(
      `The settings store at "${file}" holds no JSON object.`,
      `The file holds ${kindOf(data)}.`,
      fix
    );
  }

  if (data.schema !== SCHEMA) {
    const found = data.schema === undefined ? 'no "schema" key' : `"schema": ${JSON.stringify(data.schema)}`;
    throw new UsageError(
      `The settings store at "${file}" holds an unknown schema.`,
      `Expected "schema": ${SCHEMA}, found ${found}.`,
      fix
    );
  }

  const models = data.agentModels;
  if (!isObject(models)) {
    throw new UsageError(
      `The settings store at "${file}" holds no "agentModels" object.`,
      `"agentModels" holds ${kindOf(models)}.`,
      fix
    );
  }

  return models;
}

/**
 * The refusal of a stored value that is not a string.
 *
 * @param {string} file
 * @param {string} agent
 * @param {unknown} value
 * @param {string} fix
 * @returns {UsageError}
 */
function notStringError(file, agent, value, fix) {
  return new UsageError(
    `The settings store at "${file}" holds a model that is not a string.`,
    `The key "${agent}" of "agentModels" holds ${kindOf(value)}.`,
    fix
  );
}

/**
 * The refusal of a stored value that the check refuses.
 *
 * @param {string} file
 * @param {string} agent
 * @param {string} value
 * @param {string} reason The sentence of checkValue().
 * @param {string} fix
 * @returns {UsageError}
 */
function refusedError(file, agent, value, reason, fix) {
  return new UsageError(
    `The settings store at "${file}" holds a bad model for the agent "${agent}".`,
    `The key "${agent}" holds "${value}". ${reason}`,
    fix
  );
}

/**
 * Read the whole store, strictly. A missing file returns an empty
 * agentModels. Raises UsageError (exit 2) for every file that readModels()
 * refuses, and for a value that is not a string. With a check, it also
 * raises UsageError for a value that the check refuses. Every message names
 * the file. A run of the CLI reads the store with resolve() instead, which
 * lets a flag replace a bad value.
 *
 * @param {{ path: string, check?: ((value: string) => unknown) | null }} args
 *   check is the checkAgentModel() member of the adapter, or null to check
 *   the shape of the file only.
 * @returns {Settings}
 */
export function read({ path: file, check = null }) {
  const models = readModels(file);
  if (models === null) return emptySettings();

  for (const [agent, value] of Object.entries(models)) {
    if (typeof value !== 'string') {
      throw notStringError(
        file,
        agent,
        value,
        `Fix "${file}", or delete it and set each model again with "--agent-model <agent>=<value>". ` +
          'Then run the command again.'
      );
    }
    const reason = check ? checkValue(check, value) : null;
    if (reason !== null) {
      throw refusedError(
        file,
        agent,
        value,
        reason,
        `Fix the value of "${agent}" in "${file}", or remove the key, then run the command again.`
      );
    }
  }

  return { agentModels: sortedModels(/** @type {[string, string][]} */ (Object.entries(models))) };
}

/**
 * Resolve the settings of one run (section 5.12, rules 3 and 5, and code
 * review CR-1). Reads the store, leaves out every stored key that names no
 * shipped agent, merges the flags of the run over the stored values, and
 * checks each value that the merge keeps from the store. A flag therefore
 * replaces a bad stored value, and an empty flag value removes it. A stored
 * key of an agent that the source does not ship takes no check: the merged
 * result leaves it out, so the next write of the store drops it, and
 * "dropped" names it for the caller to report.
 *
 * Raises UsageError (exit 2) for every file that readModels() refuses, with
 * or without a flag, because no flag can repair the file. Raises UsageError
 * (exit 2) for a stored value of a shipped agent that no flag names, when
 * the value is not a string or the check refuses it. That message names
 * the file, the agent, and the cause, and its fix names the flag that
 * replaces the value and the flag that removes it. The caller checks every
 * flag before this call, the agent and the value, so no flag value reaches
 * the check here.
 *
 * @param {{
 *   path: string,
 *   flags: Map<string, string>,
 *   agents: Iterable<string>,
 *   check: (value: string) => unknown,
 *   command: string,
 * }} args
 *   flags holds the "--agent-model" values of the run, keyed by the agent
 *   stem, where an empty value removes the key. agents holds the stem of
 *   every agent that the source ships. check is the checkAgentModel() member
 *   of the adapter. command is the command that a fix line names, for
 *   example "beast-mode upgrade <harness>".
 * @returns {{ settings: Settings, dropped: string[], changed: string[] }}
 *   settings is the merged result, with sorted keys. dropped names each
 *   stored key of an agent that the source does not ship. changed names each
 *   agent whose stored value a flag set to another value or removed. Both
 *   lists are sorted.
 */
export function resolve({ path: file, flags, agents, check, command }) {
  const models = readModels(file) ?? {};
  const shipped = new Set(agents);
  const fixFor = (/** @type {string} */ agent) =>
    `Fix the value of "${agent}" in "${file}", or run "${command} --agent-model ${agent}=<value>" to replace it, ` +
    `or "${command} --agent-model ${agent}=" to remove it.`;

  /** @type {[string, string][]} */
  const kept = [];
  /** @type {string[]} */
  const dropped = [];

  for (const [agent, value] of Object.entries(models)) {
    if (!shipped.has(agent)) {
      dropped.push(agent);
      continue;
    }
    // A flag of this run replaces or removes this value, so it takes no check.
    if (flags.has(agent)) continue;

    if (typeof value !== 'string') throw notStringError(file, agent, value, fixFor(agent));
    const reason = checkValue(check, value);
    if (reason !== null) throw refusedError(file, agent, value, reason, fixFor(agent));
    kept.push([agent, value]);
  }

  /** @type {string[]} */
  const changed = [];
  for (const [agent, value] of flags) {
    const before = Object.hasOwn(models, agent) ? models[agent] : undefined;
    const after = value === '' ? undefined : value;
    if (before !== after) changed.push(agent);
  }

  return {
    settings: merge({ agentModels: Object.fromEntries(kept) }, flags),
    dropped: dropped.sort(),
    changed: changed.sort(),
  };
}

/**
 * Merge the "--agent-model" values of one run into a store: a value sets
 * the key of its agent, and an empty value removes it. Returns a new store
 * with sorted keys, and changes neither input.
 *
 * @param {Settings} settings
 * @param {Map<string, string>} flags The flag values of the run, keyed by the agent stem.
 * @returns {Settings}
 */
export function merge(settings, flags) {
  const next = new Map(Object.entries(settings.agentModels));
  for (const [agent, value] of flags) {
    if (value === '') next.delete(agent);
    else next.set(agent, value);
  }
  return { agentModels: sortedModels(next) };
}

/**
 * Write the store: the two keys of schema 1, the agent keys sorted, a
 * two-space indent, and one final newline. Creates the parent directory
 * when it does not exist. The caller writes the store only after a good
 * apply, and only when the run held an "--agent-model" flag.
 *
 * @param {string} file
 * @param {Settings} settings
 * @returns {void}
 */
export function write(file, settings) {
  const data = {
    schema: SCHEMA,
    agentModels: sortedModels(Object.entries(settings.agentModels)),
  };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
}

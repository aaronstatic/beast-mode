// installer/adapters/index.js
//
// The adapter registry, keyed by CLI harness id. A future harness owner
// adds an adapter here with one import and one registry line, and changes
// no file under installer/lib/.
//
// The Adapter typedef below is the whole interface. Every member is
// required, apart from commandFile() and checkAgentModel(). An adapter that
// holds commandFile() gets one command file per command skill, with the
// core file kind "command". The core gives that kind a manifest entry, the
// install skip rule, and the 16-row upgrade table, so a user's own command
// file is never overwritten. An adapter with no commandFile() renders no
// command file.
//
// An adapter that holds checkAgentModel() takes the flag
// "--agent-model <agent>=<value>" on "install" and "upgrade <harness>". The
// core keeps the values in "<harnessRoot>/.beast-mode-settings.json"
// (lib/settings.js) and passes them to mapFrontmatter() as the third
// argument on every install and upgrade. An adapter with no
// checkAgentModel() refuses the flag, the core reads no store for it, and
// its third argument always holds an empty agentModels.

import { UnknownHarnessError } from '../lib/errors.js';
import antigravity from './antigravity.js';
import claude from './claude.js';
import dsh from './dsh.js';
import opencode from './opencode.js';

/**
 * @typedef {import('../lib/source.js').Entry} Entry
 * @typedef {import('../lib/settings.js').Settings} Settings
 */

/**
 * The whole adapter interface of implementation.md section 3.2. An adapter
 * returns paths and strings only. It never touches the file system, apart
 * from the read-only checks that check() runs.
 *
 * @typedef {Object} Adapter
 * @property {string} id The command-line argument and the basename of the glossary file.
 * @property {string} glossaryHarnessId The value the glossary "**Harness:**" line must hold.
 * @property {string} harnessRoot The harness root, project-relative.
 * @property {(entry: Entry) => string | null} destination
 *   Map one entry to a project-relative destination. Return null to drop the entry.
 * @property {(entry: Entry, data: Record<string, string> | undefined, settings: Settings) => Record<string, string> | null} mapFrontmatter
 *   Map the frontmatter of a skill or an agent. Return null to keep the source bytes.
 *   The core passes one settings object to every call of one render, the
 *   probe call included, whose data is undefined. settings.agentModels maps
 *   the stem of a shipped agent to its stored model. It is empty for an
 *   adapter with no checkAgentModel(), for "render --out", and when the
 *   store holds no value. Every value is a string that already passed
 *   checkAgentModel(). Read a value with Object.hasOwn(), and never change
 *   the object. An adapter may ignore the argument.
 * @property {(entry: Entry, body: string) => string} renderBody
 *   Transform the body. Return the input to keep the source bytes.
 * @property {(ctx: { version: string }) => { destination: string, content: string }[]} extraFiles
 *   Files the adapter owns that have no source file.
 * @property {(ctx: { projectRoot: string, skillNames: string[], pluginRoot: string }) => { ok: boolean, notes: string[] }} check
 *   Run after apply. Report a problem. Never change a file.
 * @property {(entry: Entry, data: Record<string, string> | undefined) => { destination: string, content: string } | null} [commandFile]
 *   Optional. Map one command skill to the command file that the harness
 *   reads for a typed "/name". The core calls it once for each skill entry
 *   whose relPath is "SKILL.md", with the parsed source frontmatter, and
 *   pushes the result with the kind "command" right after that SKILL.md
 *   item. Return null to write no command file for the skill. The
 *   destination is project-relative, with forward slashes, inside the
 *   harness root, and unique among the rendered files. Any other
 *   destination stops the render with SourceInvalidError.
 * @property {(value: string) => string | null} [checkAgentModel]
 *   Optional. Check the shape of one agent model value, from the flag
 *   "--agent-model <agent>=<value>" or from the settings store. Return null
 *   for a good value. Else return one sentence that names the broken rule:
 *   the core prints it as the cause of a UsageError (exit 2), and any other
 *   return refuses the value too. The core never passes the empty value of
 *   a flag, because that value removes the key. The member is pure: it
 *   reads no file and throws for no string. Holding it opts the adapter
 *   into the flag and the store.
 */

/** @type {Record<string, Adapter>} */
export const adapters = {
  antigravity,
  claude,
  dsh,
  opencode,
};

/**
 * @param {string} id The CLI harness argument.
 * @returns {Adapter}
 */
export function getAdapter(id) {
  const adapter = adapters[id];
  if (!adapter) {
    throw new UnknownHarnessError(
      `No adapter for the harness "${id}".`,
      `installer/adapters/ holds no adapter with id "${id}".`,
      `Check the harness id, or add "templates/harness/${id}.md" and a matching adapter, then run the command again.`
    );
  }
  return adapter;
}

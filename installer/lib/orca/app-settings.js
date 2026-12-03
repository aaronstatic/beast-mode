// installer/lib/orca/app-settings.js
//
// The Orca app settings that `detect` and the dsh chat wait need (chat-tabs
// P3, Decision 8): the default surface of an agent (chat or terminal), the
// per-agent chat choice, and the `DSH_HOME` that Orca's agent settings give
// to dsh. No Orca CLI verb answers them, so this file reads the files that
// Orca keeps, by the rules of Orca itself:
//
// - The user data path: `ORCA_USER_DATA_PATH`, else the platform default
//   (`resolveLaunchUserDataPath()` and `getPlatformUserDataPath()` of
//   `src/cli/runtime/profile/`). The default comes from the environment only
//   (`HOME`, `XDG_CONFIG_HOME`, `APPDATA`), never from the home of the
//   system, so a bare test environment reads no file of the host.
// - The active profile: `orca-profile-index.json`, then its `.bak`
//   (`profile-state-active-location.ts`).
// - The settings: the row `domain = 'settings'` of `profile_state_documents`
//   in `profiles/<id>/profile-state.db` (read-only, `node:sqlite`), else the
//   `settings` key of `profiles/<id>/orca-data.json` of an older profile.
//
// Every fault gives a state, never an exception. The SQLite load is the one
// of installer/readers/opencode.js (Node.js 22.13+). A host with no
// `node:sqlite`, and `BEAST_MODE_SQLITE=none`, give `no-sqlite` for a profile
// that keeps its settings in a database. This file starts no child process.

import fs from 'node:fs';
import path from 'node:path';

import { loadSqlite, sqliteOff } from '../../readers/opencode.js';

/** The largest file or payload that the read takes: 8 MiB. */
export const ORCA_SETTINGS_MAX_BYTES = 8 * 1024 * 1024;

/** The profile id rule of `profile-state-active-location.ts`. */
const PROFILE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

/**
 * @typedef {'read' | 'none' | 'no-sqlite' | 'unreadable'} SettingsState
 *
 * @typedef {Object} OrcaSettings What readOrcaSettings() answers.
 * @property {SettingsState} state `read`: the settings were read. `none`: no user data path, no profile, or no
 *   settings file. `no-sqlite`: the profile keeps its settings in a database that this run cannot open.
 *   `unreadable`: a file is over its cap, does not parse, or cannot be opened.
 * @property {string | null} file The file that the read ended at: the settings file, else the last file tried.
 * @property {'chat' | 'terminal' | null} defaultSurface `agentDefaultSurface`, null when the settings name none.
 * @property {Record<string, boolean>} chatProviders The boolean entries of `nativeChatProviders`.
 * @property {string | null} dshHome The `DSH_HOME` of `agentDefaultEnv.dsh`: absolute, a leading `~` expanded.
 * @property {string[]} detail
 */

/**
 * @param {unknown} value
 * @returns {value is Record<string, any>}
 */
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * @param {Record<string, string | undefined>} env
 * @param {string} name
 * @returns {string} The value of one variable, with no blank value.
 */
function envText(env, name) {
  const value = env[name];
  return typeof value === 'string' && value.trim().length > 0 ? value : '';
}

/**
 * The user data path of Orca, from the environment only: `ORCA_USER_DATA_PATH`
 * first, else `~/Library/Application Support/orca` on darwin, `%APPDATA%/orca`
 * on win32, and `${XDG_CONFIG_HOME:-~/.config}/orca` on any other platform.
 * The `~` is the `HOME` of the environment, with no fallback to the home of
 * the system. A path that is not absolute for its platform (a Windows path on
 * WSL is one) answers null, and so does an environment with none of the values.
 *
 * @param {Record<string, string | undefined>} env
 * @param {string} platform
 * @returns {string | null}
 */
export function orcaUserDataPath(env, platform) {
  const flavor = platform === 'win32' ? path.win32 : path.posix;
  /** @param {string} base @returns {string | null} */
  const checked = (base) => (flavor.isAbsolute(base) ? flavor.normalize(base) : null);
  const explicit = envText(env, 'ORCA_USER_DATA_PATH');
  if (explicit) return checked(explicit);
  const home = envText(env, 'HOME');
  if (platform === 'darwin') {
    return home ? checked(flavor.join(home, 'Library', 'Application Support', 'orca')) : null;
  }
  if (platform === 'win32') {
    const appData = envText(env, 'APPDATA');
    return appData ? checked(flavor.join(appData, 'orca')) : null;
  }
  const config = envText(env, 'XDG_CONFIG_HOME');
  if (config) return checked(flavor.join(config, 'orca'));
  return home ? checked(flavor.join(home, '.config', 'orca')) : null;
}

/**
 * @param {string} file
 * @returns {string | null} The text of a regular file of at most 8 MiB. Null for a missing file.
 * @throws {Error} For a file over the cap, and for a read fault other than a missing file.
 */
function readCapped(file) {
  let stat;
  try {
    stat = fs.statSync(file);
  } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err)?.code === 'ENOENT' || /** @type {NodeJS.ErrnoException} */ (err)?.code === 'ENOTDIR') {
      return null;
    }
    throw err;
  }
  if (!stat.isFile()) return null;
  if (stat.size > ORCA_SETTINGS_MAX_BYTES) throw new Error(`${file} is over ${ORCA_SETTINGS_MAX_BYTES} bytes.`);
  return fs.readFileSync(file, 'utf8');
}

/**
 * The active profile id, from `orca-profile-index.json` then its `.bak`. The
 * id must match the id rule and the `profiles` list.
 *
 * @param {string} userData
 * @returns {{ id: string | null, found: boolean, detail: string[] }} `found`: an index file exists.
 */
function activeProfile(userData) {
  const index = path.join(userData, 'orca-profile-index.json');
  /** @type {string[]} */
  const detail = [];
  let found = false;
  for (const candidate of [index, `${index}.bak`]) {
    let text;
    try {
      text = readCapped(candidate);
    } catch (err) {
      found = true;
      detail.push(err instanceof Error ? err.message : String(err));
      continue;
    }
    if (text === null) continue;
    found = true;
    try {
      const parsed = JSON.parse(text);
      if (!isPlainObject(parsed) || !Array.isArray(parsed.profiles)) {
        detail.push(`${candidate} holds no profiles list.`);
        continue;
      }
      const id = parsed.activeProfileId;
      if (typeof id === 'string' && PROFILE_ID.test(id) && parsed.profiles.some((profile) => isPlainObject(profile) && profile.id === id)) {
        return { id, found, detail };
      }
      detail.push(`${candidate} names no usable active profile.`);
    } catch {
      detail.push(`${candidate} does not parse.`);
    }
  }
  return { id: null, found, detail };
}

/**
 * @param {unknown} value
 * @param {string} home The `HOME` of the environment, or ''.
 * @returns {string | null} An absolute folder, a leading `~` expanded, else null.
 */
function homeOf(value, home) {
  if (typeof value !== 'string' || value.trim().length === 0) return null;
  let text = value.trim();
  if (text === '~' && home) text = home;
  else if ((text.startsWith('~/') || text.startsWith('~\\')) && home) text = path.join(home, text.slice(2));
  return path.isAbsolute(text) ? path.resolve(text) : null;
}

/**
 * @param {SettingsState} state
 * @param {string | null} file
 * @param {string[]} detail
 * @param {unknown} [settings] The settings object, when read.
 * @param {string} [home]
 * @returns {OrcaSettings}
 */
function answer(state, file, detail, settings, home = '') {
  const object = isPlainObject(settings) ? settings : {};
  const surface = object.agentDefaultSurface;
  /** @type {Record<string, boolean>} */
  const chatProviders = {};
  if (isPlainObject(object.nativeChatProviders)) {
    for (const [name, value] of Object.entries(object.nativeChatProviders)) {
      if (typeof value === 'boolean') chatProviders[name] = value;
    }
  }
  const dshEnv = isPlainObject(object.agentDefaultEnv) && isPlainObject(object.agentDefaultEnv.dsh) ? object.agentDefaultEnv.dsh : {};
  const dshHome = homeOf(dshEnv.DSH_HOME, home);
  if (typeof dshEnv.DSH_HOME === 'string' && dshEnv.DSH_HOME.trim().length > 0 && dshHome === null) {
    detail = [...detail, `The DSH_HOME of the dsh agent settings is not an absolute path: ${dshEnv.DSH_HOME}`];
  }
  return {
    state,
    file,
    defaultSurface: surface === 'chat' || surface === 'terminal' ? surface : null,
    chatProviders,
    dshHome,
    detail,
  };
}

/**
 * The settings row of one profile database, or a state that says why not.
 *
 * @param {string} db
 * @param {Record<string, string | undefined>} env
 * @returns {{ ok: true, settings: unknown } | { ok: false, state: SettingsState, detail: string }}
 */
function readDatabase(db, env) {
  if (sqliteOff(env)) {
    return { ok: false, state: 'no-sqlite', detail: 'BEAST_MODE_SQLITE holds "none", so the settings database is not opened.' };
  }
  const sqlite = loadSqlite();
  if (sqlite === null) {
    return { ok: false, state: 'no-sqlite', detail: 'This Node.js holds no node:sqlite module, and the profile keeps its settings in a database.' };
  }
  /** @type {any} */
  let handle = null;
  try {
    handle = new sqlite.DatabaseSync(db, { readOnly: true });
    const row = handle.prepare("SELECT payload FROM profile_state_documents WHERE domain = 'settings'").get();
    if (!row) return { ok: true, settings: null };
    const payload = row.payload;
    const text = typeof payload === 'string' ? payload : Buffer.isBuffer(payload) || payload instanceof Uint8Array ? Buffer.from(payload).toString('utf8') : null;
    if (text === null) return { ok: false, state: 'unreadable', detail: 'The settings payload is not text.' };
    if (text.length > ORCA_SETTINGS_MAX_BYTES) return { ok: false, state: 'unreadable', detail: 'The settings payload is over 8 MiB.' };
    return { ok: true, settings: JSON.parse(text) };
  } catch (err) {
    return { ok: false, state: 'unreadable', detail: `The settings database cannot be read: ${err instanceof Error ? err.message : String(err)}` };
  } finally {
    try {
      handle?.close();
    } catch {
      // A handle that is closed already raises nothing that matters.
    }
  }
}

/**
 * Read the Orca app settings. Writes nothing and never throws. A profile
 * with a `profile-state.db` keeps its settings there, and an older one in
 * `orca-data.json`.
 *
 * @param {{ env: Record<string, string | undefined>, platform?: string }} opts
 * @returns {OrcaSettings}
 */
export function readOrcaSettings({ env, platform = process.platform }) {
  try {
    return readOf(env ?? {}, platform);
  } catch (err) {
    return answer('unreadable', null, [`The Orca settings read failed: ${err instanceof Error ? err.message : String(err)}`]);
  }
}

/**
 * @param {Record<string, string | undefined>} env
 * @param {string} platform
 * @returns {OrcaSettings}
 */
function readOf(env, platform) {
  const userData = orcaUserDataPath(env, platform);
  if (userData === null) {
    return answer('none', null, ['No Orca user data path: the environment holds no ORCA_USER_DATA_PATH, no usable HOME, XDG_CONFIG_HOME, or APPDATA.']);
  }
  const home = envText(env, 'HOME');
  const profile = activeProfile(userData);
  if (profile.id === null) {
    return profile.found
      ? answer('unreadable', path.join(userData, 'orca-profile-index.json'), profile.detail)
      : answer('none', path.join(userData, 'orca-profile-index.json'), [`${userData} holds no orca-profile-index.json.`]);
  }
  const folder = path.join(userData, 'profiles', profile.id);
  const db = path.join(folder, 'profile-state.db');
  const json = path.join(folder, 'orca-data.json');
  if (fs.existsSync(db)) {
    const read = readDatabase(db, env);
    if (!read.ok) return answer(read.state, db, [read.detail], null, home);
    return answer('read', db, [], read.settings, home);
  }
  let text;
  try {
    text = readCapped(json);
  } catch (err) {
    return answer('unreadable', json, [err instanceof Error ? err.message : String(err)]);
  }
  if (text === null) return answer('none', json, [`Profile ${profile.id} holds no profile-state.db and no orca-data.json.`]);
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return answer('unreadable', json, [`${json} does not parse.`]);
  }
  if (!isPlainObject(parsed)) return answer('unreadable', json, [`${json} holds no JSON object.`]);
  return answer('read', json, [], parsed.settings, home);
}

/**
 * The surface that Orca opens for one agent: a boolean in
 * `chatProviders[harness]` wins, else `defaultSurface: "chat"` gives `chat`,
 * else `terminal`. A settings read that did not read gives `unknown`. It
 * mirrors nativeChatPreferenceFor() of `structured-native-chat-launch-route.ts`.
 * Pure.
 *
 * @param {Pick<OrcaSettings, 'state' | 'defaultSurface' | 'chatProviders'> | null | undefined} settings
 * @param {string} harness
 * @returns {'chat' | 'terminal' | 'unknown'}
 */
export function surfaceFor(settings, harness) {
  if (!settings || settings.state !== 'read') return 'unknown';
  const override = isPlainObject(settings.chatProviders) ? settings.chatProviders[harness] : undefined;
  if (typeof override === 'boolean') return override ? 'chat' : 'terminal';
  return settings.defaultSurface === 'chat' ? 'chat' : 'terminal';
}

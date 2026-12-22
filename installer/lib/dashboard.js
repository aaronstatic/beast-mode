// installer/lib/dashboard.js
//
// The `beast-mode dashboard` sub-CLI: the standalone web dashboard as a
// background service of the user. bin/beast-mode.js hands it the argument
// list after `dashboard`. The server is the committed bundle
// dashboard/bin/server.js (scripts/build-dashboard.mjs builds it).
//
// `setup` adds projects to the settings file, writes the service, starts it,
// and checks that it answers. A second run is the update path: it keeps every
// other line of the settings file, and it restarts the service on the current
// Node.js and the current install. The settings file is the .env that the
// server reads (web/.env.example lists the keys), so a hand edit survives.
//
// The command sets no host and no token, because the browser UI sends no
// token: a server with one is for federation only (web/README.md).
//
// Every child process runs through `runner`, so no test touches a service.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { BeastModeError, SourceInvalidError, UsageError } from './errors.js';

const ACTIONS = ['setup', 'start', 'status', 'remove'];
const DEFAULT_PORT = 4319;
const DEFAULT_HOST = '127.0.0.1';
const SETUP_HINT = 'Run "beast-mode dashboard setup" in a Beast Mode project.';

/** The first line of a service file that this command wrote. */
const MARK = 'Written by "beast-mode dashboard setup"';

/** Exit 6. The service manager refused, or the server does not answer. */
class DashboardError extends BeastModeError {}
DashboardError.exitCode = 6;

/** One KEY=VALUE entry of a .env file. A quoted value may span lines. */
const ENTRY = /^[ \t]*(?:export[ \t]+)?([\w.-]+)[ \t]*=[ \t]*('[^']*'|"[^"]*"|`[^`]*`|[^#\r\n]*)[^\r\n]*$/gm;

/**
 * @param {string} text
 * @returns {Record<string, string>}
 */
export function parseEnvText(text) {
  /** @type {Record<string, string>} */
  const values = {};
  for (const [, key, raw] of text.matchAll(ENTRY)) {
    values[key] = raw.trim().replace(/^(['"`])([\s\S]*)\1$/, '$2');
  }
  return values;
}

/**
 * Set one key, and keep every other byte of the file.
 *
 * @param {string} text
 * @param {string} key
 * @param {string} value
 * @returns {string}
 */
export function setEnvValue(text, key, value) {
  // Single quotes: dotenv expands "\n" of a Windows path in double quotes.
  const line = `${key}='${value}'`;
  let found = false;
  const next = text.replace(ENTRY, (entry, name) => {
    if (name !== key) return entry;
    found = true;
    return line;
  });
  if (found) return next;
  return `${next}${next === '' || next.endsWith('\n') ? '' : '\n'}${line}\n`;
}

/**
 * The entries of BEAST_PROJECTS, by the rules of web/src/server/env.ts.
 *
 * @param {string | undefined} raw
 * @returns {{ name: string, path: string }[]}
 */
export function parseProjects(raw) {
  return (raw ?? '')
    .split(/[\n,]/)
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const colon = entry.indexOf(':');
      const dir = path.resolve(entry.slice(colon + 1).trim());
      return { name: (colon === -1 ? '' : entry.slice(0, colon).trim()) || path.basename(dir), path: dir };
    });
}

/**
 * @param {{ name: string, path: string }[]} projects
 * @param {string} dir An absolute path.
 * @returns {{ name: string, path: string } | null} The new entry, or null for a known path.
 */
function addProject(projects, dir) {
  if (projects.some((project) => project.path === dir)) return null;
  if (/[,'\r\n]/.test(dir)) {
    throw new UsageError(
      `The dashboard cannot list "${dir}".`,
      'The settings file separates projects with a comma and quotes them with an apostrophe, so a path holds neither.',
      'Rename the folder, then run the command again.'
    );
  }
  const base = path.basename(dir).replace(/[^\w.-]+/g, '-') || 'project';
  let name = base;
  for (let n = 2; projects.some((project) => project.name === name); n += 1) name = `${base}-${n}`;
  const project = { name, path: dir };
  projects.push(project);
  return project;
}

/** @param {string} dir */
function isDirectory(dir) {
  return fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory() ?? false;
}

/** @param {string} dir */
function isBeastProject(dir) {
  return ['.beast-mode', '.claude/.beast-mode-version', 'docs/features'].some((marker) =>
    fs.existsSync(path.join(dir, marker))
  );
}

/** @param {string} text */
const xml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * A quoted argument of an ExecStart line. systemd expands "%" and "$".
 *
 * @param {string} text
 */
const unitArg = (text) => `"${text.replace(/[\\"]/g, '\\$&').replace(/%/g, '%%').replace(/\$/g, '$$$$')}"`;

/**
 * The service of one platform: its file, and the commands that drive it.
 * /setup-web-app used the same service names, so one machine never runs two.
 *
 * @param {{ platform: string, home: string, configHome: string, uid: number, node: string, server: string, cli: string, dir: string }} at
 */
export function serviceFor({ platform, home, configHome, uid, node, server, cli, dir }) {
  if (platform === 'linux') {
    const unit = 'beast-web.service';
    return {
      name: unit,
      file: path.join(configHome, 'systemd', 'user', unit),
      text: `# ${MARK}
[Unit]
Description=Beast Mode web dashboard
After=network.target

[Service]
Type=simple
WorkingDirectory=${dir.replace(/%/g, '%%')}
ExecStart=${unitArg(node)} ${unitArg(server)}
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
`,
      stop: [['systemctl', '--user', 'stop', unit]],
      start: [
        ['systemctl', '--user', 'daemon-reload'],
        ['systemctl', '--user', 'enable', '--now', unit],
      ],
      remove: [['systemctl', '--user', 'disable', '--now', unit]],
      afterRemove: [['systemctl', '--user', 'daemon-reload']],
      query: ['systemctl', '--user', 'is-active', unit],
      logs: `journalctl --user -u ${unit} -n 50`,
    };
  }
  if (platform === 'darwin') {
    const label = 'com.beastmode.web';
    const file = path.join(home, 'Library', 'LaunchAgents', `${label}.plist`);
    const log = path.join(dir, 'dashboard.log');
    return {
      name: label,
      file,
      text: `<?xml version="1.0" encoding="UTF-8"?>
<!-- ${MARK} -->
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key><array><string>${xml(node)}</string><string>${xml(server)}</string></array>
  <key>WorkingDirectory</key><string>${xml(dir)}</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>${xml(log)}</string>
  <key>StandardErrorPath</key><string>${xml(log)}</string>
</dict></plist>
`,
      stop: [['launchctl', 'bootout', `gui/${uid}/${label}`]],
      start: [['launchctl', 'bootstrap', `gui/${uid}`, file]],
      remove: [['launchctl', 'bootout', `gui/${uid}/${label}`]],
      afterRemove: [],
      query: ['launchctl', 'print', `gui/${uid}/${label}`],
      logs: `tail -n 50 "${log}"`,
    };
  }
  if (platform === 'win32') {
    const task = 'BeastModeWeb';
    // A scheduled task takes no working directory, so it runs `start`.
    return {
      name: task,
      file: null,
      text: null,
      stop: [['schtasks', '/end', '/tn', task]],
      start: [
        ['schtasks', '/create', '/tn', task, '/tr', `"${node}" "${cli}" dashboard start`, '/sc', 'onlogon', '/f'],
        ['schtasks', '/run', '/tn', task],
      ],
      remove: [
        ['schtasks', '/end', '/tn', task],
        ['schtasks', '/delete', '/tn', task, '/f'],
      ],
      afterRemove: [],
      query: ['schtasks', '/query', '/tn', task],
      logs: `schtasks /query /tn ${task} /v /fo list`,
    };
  }
  return null;
}

/** Print the HTTP status of argv[1] and retry for argv[2] ms. Exit 1 with no answer. */
const PROBE = `const [url, ms] = process.argv.slice(1); const end = Date.now() + Number(ms);
for (;;) {
  try { console.log((await fetch(url, { signal: AbortSignal.timeout(2000) })).status); process.exit(0); } catch {}
  if (Date.now() >= end) process.exit(1);
  await new Promise((r) => setTimeout(r, 250));
}`;

/** @type {(command: string, args: string[], options?: object) => { status: number | null, stdout?: string, stderr?: string, error?: Error }} */
const defaultRunner = (command, args, options) => spawnSync(command, args, { encoding: 'utf8', ...options });

/**
 * @param {string[]} argv The argument list after `dashboard`.
 * @param {{
 *   cwd: string,
 *   pluginRoot: string,
 *   report: ReturnType<typeof import('./report.js').createReporter>,
 *   env?: Record<string, string | undefined>,
 *   runner?: typeof defaultRunner,
 *   platform?: string,
 *   home?: string,
 * }} ctx
 * @returns {number}
 */
export function runDashboard(argv, ctx) {
  const { cwd, pluginRoot, report, env = process.env, runner = defaultRunner, platform = process.platform } = ctx;
  const home = ctx.home ?? os.homedir();

  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        project: { type: 'string', multiple: true },
        port: { type: 'string' },
        force: { type: 'boolean' },
      },
    });
  } catch (err) {
    throw new UsageError(
      'The dashboard command line holds an unknown flag or a missing option value.',
      err instanceof Error ? err.message : String(err),
      'Run "beast-mode --help" to see the flags, then run the command again.'
    );
  }
  const { values, positionals } = parsed;
  const [action] = positionals;
  if (positionals.length !== 1 || !ACTIONS.includes(action)) {
    throw new UsageError(
      action ? `"${positionals.join(' ')}" is not a dashboard action.` : 'No dashboard action given.',
      `The dashboard command runs one of: ${ACTIONS.join(', ')}.`,
      SETUP_HINT
    );
  }
  if (action !== 'setup' && Object.keys(values).length > 0) {
    throw new UsageError(
      `"beast-mode dashboard ${action}" takes no flag.`,
      'Only "beast-mode dashboard setup" takes "--project", "--port", and "--force".',
      `Run "beast-mode dashboard ${action}".`
    );
  }

  const configHome = env.XDG_CONFIG_HOME || path.join(home, '.config');
  const dir = path.join(configHome, 'beast-mode', 'dashboard');
  const envFile = path.join(dir, '.env');
  const server = path.join(pluginRoot, 'dashboard', 'bin', 'server.js');
  const service = serviceFor({
    platform,
    home,
    configHome,
    uid: process.getuid?.() ?? 0,
    node: process.execPath,
    server,
    cli: path.join(pluginRoot, 'installer', 'bin', 'beast-mode.js'),
    dir,
  });

  const oldText = fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8') : null;
  const settings = parseEnvText(oldText ?? '');
  const urlOf = (/** @type {Record<string, string>} */ from) => {
    const host = from.BEAST_HOST || DEFAULT_HOST;
    return `http://${host === '0.0.0.0' ? DEFAULT_HOST : host}:${from.PORT || DEFAULT_PORT}`;
  };
  const probe = (/** @type {string} */ url, /** @type {number} */ ms) =>
    runner(process.execPath, ['--input-type=module', '-e', PROBE, `${url}/`, String(ms)]).stdout?.trim() ?? '';
  const isRunning = () => {
    if (!service) return false;
    const result = runner(service.query[0], service.query.slice(1));
    // launchctl and schtasks also answer for a loaded service that is down.
    return result.status === 0 && (platform !== 'darwin' || /state = running/.test(result.stdout ?? ''));
  };
  const foreign = () =>
    Boolean(service?.file && fs.existsSync(service.file) && !fs.readFileSync(service.file, 'utf8').includes(MARK));

  if (action === 'status') {
    report.section('📊 BEAST MODE DASHBOARD');
    if (oldText === null) {
      report.info(`The dashboard is not set up. ${SETUP_HINT}`);
      return 0;
    }
    const url = urlOf(settings);
    const answer = probe(url, 0);
    if (answer) report.ok(`${url} answers.`);
    else report.warn(`${url} does not answer. Run "beast-mode dashboard setup", or read the logs: ${service?.logs ?? 'none'}`);
    report.line(`Settings: ${envFile}`);
    report.line(`Service:  ${service ? `${service.name} (${isRunning() ? 'running' : 'not running'})` : 'none'}`);
    report.line('Projects:');
    for (const project of parseProjects(settings.BEAST_PROJECTS)) {
      report.line(`  ${project.name}  ${project.path}${isDirectory(project.path) ? '' : '  (missing)'}`);
    }
    return 0;
  }

  if (action === 'remove') {
    if (!service || (service.file && !fs.existsSync(service.file))) {
      report.info('No dashboard service is installed.');
      return 0;
    }
    if (foreign()) {
      throw new UsageError(
        `"${service.file}" is not a service of this command.`,
        'The file does not hold the mark of "beast-mode dashboard setup".',
        'Remove the service by hand.'
      );
    }
    for (const [command, ...args] of service.remove) runner(command, args);
    if (service.file) fs.rmSync(service.file, { force: true });
    for (const [command, ...args] of service.afterRemove) runner(command, args);
    report.ok(`Removed the service ${service.name}.`);
    report.info(`The settings stay in ${envFile}.`);
    return 0;
  }

  if (!fs.existsSync(server)) {
    throw new SourceInvalidError(
      'This install holds no dashboard build.',
      `"${server}" does not exist.`,
      'Reinstall the Beast Mode CLI. In a clone of the repository, run "node scripts/build-dashboard.mjs".'
    );
  }

  if (action === 'start') {
    if (oldText === null) {
      throw new UsageError('The dashboard is not set up.', `"${envFile}" does not exist.`, SETUP_HINT);
    }
    // The server prefers the environment over its .env, and a shell often
    // holds a PORT of another tool.
    const childEnv = Object.fromEntries(
      Object.entries(env).filter(([key]) => key !== 'PORT' && !key.startsWith('BEAST_'))
    );
    const result = runner(process.execPath, [server], { cwd: dir, env: childEnv, stdio: 'inherit' });
    return result.status ?? 0;
  }

  // setup
  if (values.port !== undefined && !(/^\d+$/.test(values.port) && +values.port > 0 && +values.port <= 65535)) {
    throw new UsageError(
      `"--port ${values.port}" is not a port.`,
      'A port is a whole number from 1 to 65535.',
      `Run "beast-mode dashboard setup --port ${DEFAULT_PORT}".`
    );
  }
  if (foreign() && !values.force) {
    throw new UsageError(
      `Another dashboard service exists: "${service?.file}".`,
      'This command did not write it. It may hold its own projects, port, and token.',
      `Copy the settings that you want to keep into "${envFile}", then run ` +
        '"beast-mode dashboard setup --force". It backs the old service file up and replaces it.'
    );
  }

  const known = parseProjects(settings.BEAST_PROJECTS);
  // The server refuses to start on a missing path, so one deleted project
  // would take the whole dashboard down.
  const projects = known.filter((project) => isDirectory(project.path));
  for (const project of known) {
    if (!projects.includes(project)) report.warn(`Dropped ${project.name}: ${project.path} does not exist.`);
  }

  const asked = values.project?.map((project) => path.resolve(cwd, project));
  for (const project of asked ?? []) {
    if (!isDirectory(project)) {
      throw new UsageError(
        `"${project}" is not a directory.`,
        '"--project" takes the root of a project.',
        'Check the path, then run the command again.'
      );
    }
  }
  for (const project of asked ?? (isBeastProject(cwd) ? [cwd] : [])) {
    const added = addProject(projects, project);
    if (added) report.ok(`Added ${added.name}: ${added.path}`);
  }
  if (projects.length === 0) {
    throw new UsageError(
      'The dashboard has no project to show.',
      `"${cwd}" is not a Beast Mode project, and no "--project" flag was given.`,
      'Run the command in a Beast Mode project, or pass "--project <dir>". Repeat the flag for more projects.'
    );
  }

  let text = setEnvValue(oldText ?? '', 'BEAST_PROJECTS', projects.map((p) => `${p.name}:${p.path}`).join(','));
  if (values.port !== undefined || !settings.PORT) text = setEnvValue(text, 'PORT', values.port ?? String(DEFAULT_PORT));
  const url = urlOf(parseEnvText(text));
  fs.mkdirSync(dir, { recursive: true });
  // The file can hold a token (BEAST_TOKEN, BEAST_REMOTES).
  fs.writeFileSync(envFile, text, { mode: 0o600 });
  report.ok(`Wrote ${envFile}`);

  const byHand = 'Run "beast-mode dashboard start" to run the dashboard in a terminal instead.';
  if (!service) {
    report.info(`This platform (${platform}) has no service support. ${byHand}`);
    return 0;
  }

  for (const [command, ...args] of service.stop) runner(command, args);
  if (probe(url, 0)) {
    throw new DashboardError(
      `Another program already answers on ${url}.`,
      'The dashboard cannot use the port.',
      'Run "beast-mode dashboard setup --port <port>" with a free port.'
    );
  }
  if (service.file && service.text) {
    if (foreign()) {
      fs.copyFileSync(service.file, `${service.file}.bak`);
      report.info(`Backed the old service file up: ${service.file}.bak`);
    }
    fs.mkdirSync(path.dirname(service.file), { recursive: true });
    fs.writeFileSync(service.file, service.text);
  }
  for (const [command, ...args] of service.start) {
    const result = runner(command, args);
    if (result.status !== 0) {
      throw new DashboardError(
        `"${command} ${args.join(' ')}" failed.`,
        (result.error?.message ?? result.stderr ?? '').trim() || `It exited with code ${result.status}.`,
        `The settings are saved. ${byHand}`
      );
    }
  }
  if (!probe(url, 10000)) {
    throw new DashboardError(
      `The dashboard does not answer on ${url}.`,
      `The service ${service.name} is installed, but the server did not start.`,
      `Read its logs: ${service.logs}`
    );
  }
  report.ok(`The dashboard runs at ${url}, and it starts when you log in.`);
  if (platform === 'linux') report.info('To keep it running after you log out, run "loginctl enable-linger".');
  return 0;
}

// installer/test/dashboard.test.js
//
// Covers `beast-mode dashboard`. A fake runner records every child process,
// so no test touches a real service. The last test runs the committed
// server bundle on a free port of this machine.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import test from 'node:test';

import { parseEnvText, parseProjects, runDashboard, serviceFor, setEnvValue } from '../lib/dashboard.js';
import { createReporter } from '../lib/report.js';
import { findPluginRoot } from '../lib/source.js';
import { createTempProjectRoot, removeFixture } from './helpers.js';

const PLUGIN_ROOT = findPluginRoot(import.meta.dirname);

/**
 * A home folder with one Beast Mode project, and a runner in which the
 * server answers after a start command and not before it.
 */
function fixture(t, { platform = 'linux', up = true, busy = false } = {}) {
  const home = createTempProjectRoot();
  t.after(() => removeFixture(home));
  const project = path.join(home, 'my app');
  fs.mkdirSync(path.join(project, 'docs', 'features'), { recursive: true });

  const calls = [];
  let running = false;
  let output = '';
  const runner = (command, args, options) => {
    if (command === process.execPath) {
      if (options?.stdio === 'inherit') {
        calls.push({ command, args, options });
        return { status: 0 };
      }
      return busy || running ? { status: 0, stdout: '200\n' } : { status: 1, stdout: '' };
    }
    const line = [command, ...args].join(' ');
    calls.push(line);
    if (/enable --now|bootstrap|\/run/.test(line)) running = up;
    if (/ stop |bootout|\/end/.test(line)) running = false;
    if (/is-active/.test(line)) return { status: running ? 0 : 3, stdout: '' };
    return { status: 0, stdout: '', stderr: '' };
  };
  const dir = path.join(home, '.config', 'beast-mode', 'dashboard');
  return {
    home,
    project,
    calls,
    dir,
    envFile: path.join(dir, '.env'),
    unit: path.join(home, '.config', 'systemd', 'user', 'beast-web.service'),
    output: () => output,
    run: (args, cwd = project, env = {}) =>
      runDashboard(args, {
        cwd,
        env,
        home,
        platform,
        runner,
        pluginRoot: PLUGIN_ROOT,
        report: createReporter({ write: (chunk) => (output += chunk) }),
      }),
  };
}

test('setup writes the settings and the unit, and starts the service', (t) => {
  const f = fixture(t);
  assert.equal(f.run(['setup']), 0);
  const settings = parseEnvText(fs.readFileSync(f.envFile, 'utf8'));
  assert.equal(settings.BEAST_PROJECTS, `my-app:${f.project}`);
  assert.equal(settings.PORT, '4319');
  assert.equal(settings.BEAST_HOST, undefined);
  if (process.platform !== 'win32') assert.equal(fs.statSync(f.envFile).mode & 0o777, 0o600);
  assert.match(fs.readFileSync(f.unit, 'utf8'), /dashboard\/bin\/server\.js"/);
  assert.ok(f.calls.includes('systemctl --user enable --now beast-web.service'));
  assert.match(f.output(), /runs at http:\/\/127\.0\.0\.1:4319/);
});

test('a second setup keeps the hand edits, adds one project, and drops a missing one', (t) => {
  const f = fixture(t);
  const other = path.join(f.home, 'x', 'my app');
  fs.mkdirSync(other, { recursive: true });
  fs.mkdirSync(f.dir, { recursive: true });
  fs.writeFileSync(f.envFile, `# mine\nBEAST_REMOTES=nas=http://n:1|a\nPORT=5000\nBEAST_PROJECTS=gone:/no/such/dir,mine:${f.project}\n`);
  assert.equal(f.run(['setup']), 0);
  assert.equal(f.run(['setup', '--project', other]), 0);
  assert.equal(f.run(['setup', '--project', other]), 0);
  const text = fs.readFileSync(f.envFile, 'utf8');
  assert.match(text, /^# mine\nBEAST_REMOTES=nas=http:\/\/n:1\|a\nPORT=5000\n/);
  assert.deepEqual(parseProjects(parseEnvText(text).BEAST_PROJECTS), [
    { name: 'mine', path: f.project },
    { name: 'my-app', path: other },
  ]);
  assert.match(f.output(), /Dropped gone/);
});

test('two projects with one folder name get two names', (t) => {
  const f = fixture(t);
  const other = path.join(f.home, 'x', 'my app');
  fs.mkdirSync(other, { recursive: true });
  f.run(['setup', '--project', f.project, '--project', other]);
  const names = parseProjects(parseEnvText(fs.readFileSync(f.envFile, 'utf8')).BEAST_PROJECTS).map((p) => p.name);
  assert.deepEqual(names, ['my-app', 'my-app-2']);
});

test('setup refuses a folder with no project, a bad port, a missing path, and a comma', (t) => {
  const f = fixture(t);
  const comma = path.join(f.home, 'a,b');
  fs.mkdirSync(comma);
  assert.throws(() => f.run(['setup'], path.dirname(f.project)), /no project to show/);
  assert.throws(() => f.run(['setup', '--port', '70000']), /not a port/);
  assert.throws(() => f.run(['setup', '--project', '/no/such/dir']), /not a directory/);
  assert.throws(() => f.run(['setup', '--project', comma]), /cannot list/);
  assert.ok(!fs.existsSync(f.envFile));
  assert.deepEqual(f.calls, []);
});

test('setup and remove refuse a service of someone else, and --force backs it up', (t) => {
  const f = fixture(t);
  fs.mkdirSync(path.dirname(f.unit), { recursive: true });
  fs.writeFileSync(f.unit, 'old unit');
  assert.throws(() => f.run(['setup']), /Another dashboard service exists/);
  assert.throws(() => f.run(['remove']), /not a service of this command/);
  assert.equal(fs.readFileSync(f.unit, 'utf8'), 'old unit');
  assert.deepEqual(f.calls, []);
  assert.equal(f.run(['setup', '--force']), 0);
  assert.equal(fs.readFileSync(`${f.unit}.bak`, 'utf8'), 'old unit');
});

test('setup stops when the port is taken, and when the server does not answer', { timeout: 20000 }, (t) => {
  const taken = fixture(t, { busy: true });
  assert.throws(() => taken.run(['setup']), /Another program already answers/);
  assert.ok(!fs.existsSync(taken.unit));
  const down = fixture(t, { up: false });
  assert.throws(() => down.run(['setup']), (err) => err.exitCode === 6 && /journalctl/.test(err.fix));
});

test('remove deletes the unit and keeps the settings', (t) => {
  const f = fixture(t);
  f.run(['setup']);
  assert.equal(f.run(['remove']), 0);
  assert.ok(!fs.existsSync(f.unit));
  assert.ok(fs.existsSync(f.envFile));
  assert.equal(f.run(['remove']), 0);
});

test('status names the service state and a missing project', (t) => {
  const f = fixture(t);
  assert.equal(f.run(['status']), 0);
  assert.match(f.output(), /not set up/);
  f.run(['setup']);
  fs.rmSync(f.project, { recursive: true });
  f.run(['status'], f.home);
  assert.match(f.output(), /beast-web\.service \(running\)/);
  assert.match(f.output(), /\(missing\)/);
});

test('start runs the server in the settings folder, without the PORT of the shell', (t) => {
  const f = fixture(t);
  assert.throws(() => f.run(['start']), /not set up/);
  f.run(['setup']);
  assert.equal(f.run(['start'], f.project, { PORT: '1', BEAST_TOKEN: 'x', PATH: '/bin' }), 0);
  const { options } = f.calls.at(-1);
  assert.equal(options.cwd, f.dir);
  assert.deepEqual(options.env, { PATH: '/bin' });
});

test('a bad action and a flag of another action are usage errors', (t) => {
  const f = fixture(t);
  assert.throws(() => f.run([]), /No dashboard action/);
  assert.throws(() => f.run(['open']), /not a dashboard action/);
  assert.throws(() => f.run(['status', '--port', '1']), /takes no flag/);
  assert.throws(() => f.run(['setup', '--host', 'x']), /unknown flag/);
});

test('the macOS and Windows services escape their paths', () => {
  const at = { home: '/h', configHome: '/h/.config', uid: 501, node: '/n&n/node', server: '/s', cli: 'C:\\cli.js', dir: '/d' };
  const mac = serviceFor({ ...at, platform: 'darwin' });
  assert.match(mac.text, /<string>\/n&amp;n\/node<\/string>/);
  assert.deepEqual(mac.start, [['launchctl', 'bootstrap', 'gui/501', mac.file]]);
  const win = serviceFor({ ...at, platform: 'win32' });
  assert.ok(win.start[0].includes('"/n&n/node" "C:\\cli.js" dashboard start'));
  assert.equal(serviceFor({ ...at, platform: 'aix' }), null);
});

test('a Windows path survives a write and a read of the settings', () => {
  const text = setEnvValue('', 'BEAST_PROJECTS', 'app:C:\\new\\repo');
  assert.equal(parseEnvText(text).BEAST_PROJECTS, 'app:C:\\new\\repo');
});

test('the dashboard build carries the plugin version', () => {
  const read = (file) => JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, file), 'utf8'));
  assert.equal(
    read('dashboard/build-info.json').beastModeVersion,
    read('.claude-plugin/plugin.json').version,
    'run "node scripts/build-dashboard.mjs"'
  );
});

test('the committed server bundle runs with no node_modules and shows a project', { timeout: 20000 }, async (t) => {
  const f = fixture(t);
  const port = await new Promise((resolve) => {
    const probe = net.createServer().listen(0, '127.0.0.1', () => {
      const { port: free } = probe.address();
      probe.close(() => resolve(free));
    });
  });
  // The settings that setup writes must be settings that the server reads.
  f.run(['setup', '--port', String(port)]);
  const install = path.join(f.home, 'install');
  fs.cpSync(path.join(PLUGIN_ROOT, 'dashboard'), install, { recursive: true });
  fs.writeFileSync(path.join(install, 'package.json'), '{"type":"module"}');

  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key === 'PORT' || key.startsWith('BEAST_')) delete env[key];
  const child = spawn(process.execPath, [path.join(install, 'bin', 'server.js')], { cwd: f.dir, env, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => child.kill());
  await new Promise((resolve, reject) => {
    child.stdout.once('data', resolve);
    child.once('exit', () => reject(new Error('the server ended')));
  });
  const get = (route) => fetch(`http://127.0.0.1:${port}${route}`);
  assert.match(await (await get('/')).text(), /<div id="root">/);
  const listed = await (await get('/api/projects')).json();
  assert.deepEqual(listed.map((p) => [p.name, p.path]), [['my-app', f.project]]);
});

---
description: "Stand up the @beast-mode/web standalone dashboard for all your Beast Mode projects, running always-on in the background via your OS's service manager. Usage: /setup-web-app"
---

Set up the Beast Mode standalone web dashboard: one server that shows every Beast Mode project of this machine, as a background service that starts on login. The server is `${CLAUDE_PLUGIN_ROOT}/web/dist/bin/beast-web.js`, and it runs under Node.

Every file of this command has a fixed path, so a second run updates the setup in place. This command changes nothing of the Discord bridge.

## Process

1. **Check the build.** When `${CLAUDE_PLUGIN_ROOT}/web/dist/bin/beast-web.js` is missing, run `bun run build` in `${CLAUDE_PLUGIN_ROOT}/web`. On a failed build, show the error, and stop. `which node` must find Node 20 or later.
2. **Find the projects.** A project holds `.claude/.beast-mode-version`. Search `$HOME`, the usual code folders under it (`code`, `projects`, `dev`, `Developer`, `repos`, `work`, `src`, `git`), and this directory, five levels deep, outside `node_modules`. Add each `name` and `path` of `~/.config/beast-mode-discord/projects.json`, when that file exists. Drop duplicates by absolute path, and prefer the name of the Discord bridge. With no project found, ask the user where to look, with `AskUserQuestion`, and search there.
3. **Confirm the list.** Show each name with its path, and ask: "Use this project list for the dashboard?" Let the user remove an entry, or add a `name:path` pair. Every path must be an existing directory.
4. **Ask for the port and the host.** The default port is `4319`. Ask: "Bind to localhost only, or make the dashboard reachable from other machines on the network?"
   - Localhost only (recommended): `BEAST_HOST=127.0.0.1`, and no token.
   - The network: `BEAST_HOST=0.0.0.0`, and a `BEAST_TOKEN` is required, because the dashboard has no other authentication, and anyone who reaches the port can read and change the docs, the bugs, and the git state of the projects. Make one with `openssl rand -hex 32`, or take a token of the user. A client sends it as `Authorization: Bearer <token>`. A server that another dashboard federates with needs the same setup: see `web/README.md`.
5. **Write `${CLAUDE_PLUGIN_ROOT}/web/.env`,** in place of an old one:

   ```dotenv
   BEAST_PROJECTS=<name-1>:<path-1>,<name-2>:<path-2>
   PORT=<port>
   BEAST_HOST=<127.0.0.1 or 0.0.0.0>
   BEAST_TOKEN=<token, or leave the line out>
   ```
6. **Install the service** of the platform (`uname -s`). Use the absolute path of `node`, because a service runs with a minimal path.
   - **macOS:** write `~/Library/LaunchAgents/com.beastmode.web.plist`, with the label `com.beastmode.web`, `ProgramArguments` of the node path and the server path, `WorkingDirectory` `${CLAUDE_PLUGIN_ROOT}/web`, `RunAtLoad` and `KeepAlive` true, and the logs `/tmp/beast-web.log` and `/tmp/beast-web.err.log`. Then:

     ```bash
     launchctl bootout gui/$(id -u) ~/Library/LaunchAgents/com.beastmode.web.plist 2>/dev/null
     launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.beastmode.web.plist
     launchctl kickstart -k gui/$(id -u)/com.beastmode.web
     ```
   - **Linux:** write `~/.config/systemd/user/beast-web.service`, then run `systemctl --user daemon-reload`, `systemctl --user enable --now beast-web.service`, and `systemctl --user restart beast-web.service`. Tell the user that `loginctl enable-linger $USER` keeps the service running after a logout, and do not run it.

     ```ini
     [Unit]
     Description=Beast Mode standalone web dashboard
     After=network.target

     [Service]
     Type=simple
     WorkingDirectory=${CLAUDE_PLUGIN_ROOT}/web
     ExecStart=<absolute path of node> ${CLAUDE_PLUGIN_ROOT}/web/dist/bin/beast-web.js
     Restart=always
     RestartSec=5

     [Install]
     WantedBy=default.target
     ```
   - **Windows:** the default is a scheduled task. When `nssm` or `pm2` is installed, ask the user which one to use.

     ```bash
     schtasks /create /tn "BeastModeWeb" /tr "\"<absolute path of node>\" \"${CLAUDE_PLUGIN_ROOT}\\web\\dist\\bin\\beast-web.js\"" /sc onlogon /rl highest /f
     schtasks /run /tn "BeastModeWeb"
     ```
7. **Verify:** after a few seconds, `curl -s -o /dev/null -w "%{http_code}" http://<host>:<port>/` prints `200`. Else read the status and the logs of the service (`launchctl print gui/$(id -u)/com.beastmode.web`, `systemctl --user status beast-web.service` and `journalctl --user -u beast-web.service -n 50`, or `schtasks /query /tn BeastModeWeb`). The usual causes are a project path in `.env` that no longer exists, and a port in use.
8. **Summarize:** the dashboard URL, the projects, the path of `.env`, the name of the service, the token when one was made, and the command that restarts or stops the service on this platform. A second run of `/setup-web-app` changes the projects, the port, or the token.

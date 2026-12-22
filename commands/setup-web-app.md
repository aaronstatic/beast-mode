---
description: "Set up the standalone Beast Mode web dashboard for your projects, running in the background via your OS's service manager. Usage: /setup-web-app"
---

Set up the standalone web dashboard with the Beast Mode CLI. The CLI does the work: write no settings file and no service file yourself. The CLI is `node ${CLAUDE_PLUGIN_ROOT}/installer/bin/beast-mode.js`, written as `beast-mode` below.

## Process

1. **Read the state:** run `beast-mode dashboard status`. Show the projects that the dashboard already lists.
2. **Find the projects.** A project holds `.beast-mode/version.json` or `.claude/.beast-mode-version`. Search this directory and the usual code folders under `$HOME` (`code`, `projects`, `dev`, `Developer`, `repos`, `work`, `src`, `git`), five levels deep, outside `node_modules`. With no project found, ask the user where to look, with `AskUserQuestion`.
3. **Confirm the list.** Show each new path, and ask which ones to add.
4. **Set up:** run `beast-mode dashboard setup` with one `--project <dir>` per chosen path. Add `--port <n>` when the user wants another port than 4319.
5. **On an error,** show the three lines of the CLI.
   - "Another dashboard service exists": an earlier version of this command wrote it. Its settings are in the `.env` of its working directory and in the `Environment` lines of the service file. Ask before you copy them to the path that the error names, never print a token, and then run the setup again with `--force`.
   - "Another program already answers": ask for another port.
6. **Report** the address, the projects, and `beast-mode dashboard status`, `start`, and `remove`. A run of `beast-mode dashboard setup` after a plugin update restarts the dashboard on the new version.

The dashboard listens on this machine only, because its browser UI sends no token. For another machine, name an SSH tunnel: `ssh -L 4319:127.0.0.1:4319 <host>`.

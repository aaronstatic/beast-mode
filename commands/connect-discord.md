---
description: "Connect the current project to the Beast Mode Discord Bridge. Requires the bot to already be running. Usage: /connect-discord"
---

Connect this project to a Beast Mode Discord Bridge bot that already runs under pm2 (`/setup-discord-bridge` sets the bot up). This command sets up the channel of this project only.

## Process

1. **Find the bot.** Ask whether the bot runs on this machine or on a remote server. Local: `BOT_HOST` is `127.0.0.1`. Remote: ask for the IP address or the hostname. The bot URL is `http://<BOT_HOST>:3847`.
2. **Check the bot:** `curl -s http://<BOT_HOST>:3847/health`. On a failure, tell the user that the bot is not reachable, and stop. For a remote bot, name the two usual causes: a firewall that blocks port 3847, and a bot that listens on `127.0.0.1` only.
3. **Check for a config.** When `.beast-mode-channel.json` exists, show its project name and port, and ask whether to reconfigure. For no, stop.
4. **Ask** for the project name (a short slug; suggest the name of this directory) and the Discord channel ID (Developer Mode on, then right-click the channel, "Copy Channel ID").
5. **Find a free port,** from 3850 up. Local: skip each port that `~/.config/beast-mode-discord/projects.json` holds. Remote: take the port of `curl -s http://<BOT_HOST>:3847/next-port`, which returns `{"port": <number>}`. In both cases, raise the port until nothing listens on it on this machine.
6. **Make the secret:** `openssl rand -hex 32`.
7. **Set the channel host,** the address that the bot uses to reach this machine: `127.0.0.1` for a local bot, else ask the user for the IP address of this machine as the bot server sees it.
8. **Write `.beast-mode-channel.json`:**

   ```json
   {
     "projectName": "<project-name>",
     "channelPort": <port>,
     "channelHost": "<channelHost>",
     "botUrl": "http://<BOT_HOST>:3847",
     "hmacSecret": "<secret>"
   }
   ```
9. **Write `claude-agent.sh`,** then run `chmod 700 ./claude-agent.sh`:

   ```bash
   #!/bin/bash

   claude --enable-auto-mode --dangerously-load-development-channels server:beast-mode-discord
   ```
10. **Update `.gitignore`.** Add `.beast-mode-channel.json`, `.mcp.json`, and `claude-agent.sh`, each only when the file does not hold it. The config holds a secret.
11. **Register the MCP server.** Find the absolute path of `bun` (`which bun`), and of the channel server, `${CLAUDE_PLUGIN_ROOT}/channel/server.ts`. The server takes the argument `--config=<absolute project path>/.beast-mode-channel.json`.
    - **A normal project:** add the entry to `.mcp.json`, and keep every entry that the file holds:

      ```json
      { "mcpServers": { "beast-mode-discord": { "command": "<bun>", "args": ["<server.ts>", "--config=<project>/.beast-mode-channel.json"], "env": {} } } }
      ```
    - **A plugin checkout** (this directory holds `.claude-plugin/plugin.json`): write no `.mcp.json`. Claude Code loads a root `.mcp.json` of a plugin into every project, and every session then collides on the fixed port. Register at local scope instead: `claude mcp add beast-mode-discord -s local -- <bun> <server.ts> --config=<project>/.beast-mode-channel.json`. When `claude mcp list` in an unrelated directory shows a `plugin:…:beast-mode-discord` server, delete the root `.mcp.json` of the checkout first.
12. **Update the bot config.** `channelProjects` in `~/.config/beast-mode-discord/config.json` is a flat map of `"<discord-channel-id>": "<project-name>"`.
    - Local: add the entry, and run `pm2 restart beast-mode-discord-bot`.
    - Remote: tell the user the entry to add on the bot machine, and the restart command.
13. **Verify:** after a few seconds, `curl -s http://<BOT_HOST>:3847/health`.
14. **Summarize:** the project name, the port, the channel ID, the files written, where the MCP server is registered, and `./claude-agent.sh` as the way to start. For a remote bot, add what the user still has to do: open the port from the bot server to this machine, add the entry, and restart the bot.

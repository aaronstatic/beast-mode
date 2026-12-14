---
description: "Guided first-time setup for the Beast Mode Discord Bridge. Configures the central bot, per-project channel, and starts services. Usage: /setup-discord-bridge"
---

Set up the Beast Mode Discord Bridge: a central Discord bot that runs under pm2, and a channel of this project that runs inside Claude Code as an MCP server. The two sign their messages with a shared HMAC secret. Afterwards the user runs `/beast` commands from Discord, follows the progress in a thread, and answers questions there.

Work through the steps in order. When a step fails, say what went wrong and how to fix it, before you continue. Troubleshooting lives in `docs/discord-bridge-setup.md`.

## Process

1. **Check the prerequisites:** `which bun` and `which pm2`. Without `bun`, name `curl -fsSL https://bun.sh/install | bash`. Without `pm2`, name `npm install -g pm2`. Continue only when both exist.
2. **Collect the bot.** The user needs a Discord bot application. When they have none, give these steps:
   - Create an application at https://discord.com/developers/applications, and take the bot token from "Bot" > "Reset Token".
   - Turn on the MESSAGE CONTENT privileged intent.
   - Under "OAuth2 > URL Generator", pick the scopes `bot` and `applications.commands`, and the permissions Send Messages, Create Public Threads, Send Messages in Threads, Manage Threads, and Read Message History. Open the URL, and add the bot to the server.

   Ask for the bot token and for the server (guild) ID. An ID is a number of 17 to 20 digits: with Developer Mode on, a right-click copies it.
3. **Map the channels.** One Discord text channel maps to one project. Ask for the channel ID of this project, and for a project name (letters, digits, and hyphens). Ask whether to map more channels, and repeat.
4. **Set the allowlist.** Only listed users can run `/beast` commands. Ask for the user IDs to allow, and for the ones that are admins.
5. **Make the secret and pick the ports.** `openssl rand -hex 32` gives the HMAC secret. The bot port is 3847. The channel port is 3850, or the next port that nothing listens on.
6. **Write the config files.**
   - `~/.config/beast-mode-discord/config.json`, then `chmod 600` on it, because it holds the bot token:

     ```json
     {
       "botToken": "<token>",
       "guildId": "<guild id>",
       "channelProjects": { "<channel id>": "<project name>" },
       "allowedUsers": ["<user id>"],
       "adminUsers": ["<user id>"],
       "botPort": 3847
     }
     ```
   - `.beast-mode-channel.json` in this project:

     ```json
     {
       "projectName": "<project name>",
       "channelPort": <port>,
       "botUrl": "http://127.0.0.1:3847",
       "hmacSecret": "<secret>"
     }
     ```
   - Add `.beast-mode-channel.json` to `.gitignore`, because it holds the secret.
7. **Install the dependencies:** `bun install` in `${CLAUDE_PLUGIN_ROOT}/bot`, and in `${CLAUDE_PLUGIN_ROOT}/channel`. On a failure, show the error, and stop.
8. **Start the bot:** `pm2 start ${CLAUDE_PLUGIN_ROOT}/bot/ecosystem.config.cjs`, then `pm2 status beast-mode-discord-bot`. When the status is not `online`, show `pm2 logs beast-mode-discord-bot --lines 20 --nostream`, and name the likely cause: a bad token, or port 3847 in use. Then run `pm2 save`, and tell the user to run the command that `pm2 startup` prints (it needs sudo), so that the bot starts on boot.
9. **Check the health:** `curl -s http://127.0.0.1:3847/health` returns `"discordReady": true` once the bot is connected. A `false` means that it still connects: wait, and check again. After 30 seconds, point at the token and the intents.
10. **Register the MCP server** in `.mcp.json` of this project, and keep every entry that the file holds. Use the absolute path of `bun`, because the subprocess of Claude Code may not have it on its path:

    ```json
    { "mcpServers": { "beast-mode-discord": { "command": "<absolute path of bun>", "args": ["${CLAUDE_PLUGIN_ROOT}/channel/server.ts", "--config=<absolute project path>/.beast-mode-channel.json"], "env": {} } } }
    ```
11. **Tell the user how to test.** Restart Claude Code with `claude --dangerously-load-development-channels server:beast-mode-discord`. Without that flag, the server connects, but no channel message arrives. The channel then registers with the bot, and `/beast status` in Discord shows the project as online. A new `/beast` command can take a minute or two to appear in Discord.
12. **Summarize:** the two config files, the pm2 process, the channel mapping, the allowed users, the test steps, and where the logs are (`pm2 logs beast-mode-discord-bot`). Name `/connect-discord` as the command that connects another project.

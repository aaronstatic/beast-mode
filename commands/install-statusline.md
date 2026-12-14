---
description: "Install the Beast Mode statusline into the user's Claude Code settings. Adds a custom status bar showing folder + git status on line 1 and context/rate-limit progress bars on line 2. Usage: /install-statusline"
---

Install the Beast Mode statusline into `~/.claude/settings.json`. Line 1 shows the folder and the git status. Line 2 shows bars for the context window and the 5-hour and 7-day rate limits. The script is `${CLAUDE_PLUGIN_ROOT}/scripts/statusline.sh`.

## Process

1. **Check `jq`.** The script needs it: `command -v jq`. Without it, name `apt install jq` or `brew install jq`, and stop.
2. **Resolve the script path.** `${CLAUDE_PLUGIN_ROOT}` is not set when Claude Code runs the statusline, so the settings hold the absolute path: `realpath "${CLAUDE_PLUGIN_ROOT}/scripts/statusline.sh"`. Run `chmod +x` on the script when it is not executable.
3. **Check the settings.** When `~/.claude/settings.json` already holds a `statusLine` field, show its value, and ask with `AskUserQuestion`: "A statusLine is already configured. Replace it with the Beast Mode statusline?" For "Keep existing", stop.
4. **Write the settings.** Copy `~/.claude/settings.json` to `~/.claude/settings.json.bak` first. Merge the field with `jq`, so that every other field stays as it is:

   ```bash
   tmp=$(mktemp)
   jq --arg cmd "$SCRIPT_PATH" \
      '.statusLine = {type: "command", command: $cmd, padding: 2}' \
      ~/.claude/settings.json > "$tmp" && mv "$tmp" ~/.claude/settings.json
   ```

   With no settings file, create one:

   ```bash
   jq -n --arg cmd "$SCRIPT_PATH" \
      '{statusLine: {type: "command", command: $cmd, padding: 2}}' \
      > ~/.claude/settings.json
   ```

   Check the result with `jq . ~/.claude/settings.json`. When it is not valid JSON, restore the backup.
5. **Test the script.** Run `"$SCRIPT_PATH"` with no input: it prints two lines from its bundled test data. On an error, show it.
6. **Summarize:** the settings file, the script path, and how to remove the statusline (delete the `statusLine` block, or run `/statusline delete`). The settings reload on their own. The statusline runs only after the user accepts the workspace trust dialog: `statusline skipped · restart to fix` means a restart of Claude Code.

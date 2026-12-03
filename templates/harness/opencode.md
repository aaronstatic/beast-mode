# Harness Glossary - OpenCode

**Harness:** opencode
**Targets:** OpenCode 2.4.3 (the opencode binary), measured 2026-12-02.
**Last Updated:** 2026-12-02 11:30

This file maps each neutral term of a Beast Mode command to a tool of OpenCode. Read the row before you act on the term. Use the mapped tool, and use no tool name from another harness.

## Term map

| Neutral term | This harness |
| --- | --- |
| ask the user to choose | Use the `question` tool. Put the recommended option first, with "(Recommended)" at the end of its label. The tool adds a typed-answer option by itself. |
| delegate to the `<name>` agent | Call the `subagent` tool with `agent` set to `<name>`, a short `description`, and the task as the `prompt`. It starts the agent in the background and returns at once with a `sessionID`. The result arrives as a `<background-result kind="subagent">` message when the agent goes idle. End the turn and wait for that message. Do not poll, and do not start the same work again. |
| run the `/<name>` command | Load the `<name>` skill with the `skill` tool, then follow it to the end. |
| load the `<name>` skill | Use the `skill` tool with the skill id `<name>`. |
| search the web | Use the `websearch` tool. Use `webfetch` to read one page. |
| the harness skills directory | Use the path `.opencode/skills/`. |
| the harness agents directory | Use the path `.opencode/agents/`. |
| the project instruction file | Read `AGENTS.md` at the project root. Read `CLAUDE.md` when the project holds no `AGENTS.md`. |
| the browser automation tool | OpenCode attaches no browser tool by default. Use a browser MCP server of `opencode.json` when the user configured one, or skip the browser step. |
| the arguments token `$ARGUMENTS` | OpenCode does not substitute `$ARGUMENTS` in a skill. Read the `Arguments:` line of the command message, or the arguments that the caller states. |
| edit a file | Use the `edit` tool. |
| write a file | Use the `write` tool. |
| read a file range | Use the `read` tool with `offset` (the first line, 1-based) and `limit` (the line count). |
| run a shell command | Use the `shell` tool. |
| evaluate in the browser | Use the evaluate call of the browser tool of row 9. Skip the step when the user configured no browser tool. |
| take a page snapshot | Use the snapshot call of the same browser tool. Skip the step when the user configured no browser tool. |
| send a message to an agent | Call the `subagent` tool with the same `agent`, a short `description`, the `sessionID` that the delegation returned, and the text as the `prompt`. A message to a running agent joins its current run. The reply arrives as a new `<background-result kind="subagent">` message. |

## Notes

- OpenCode does not substitute `$ARGUMENTS` in a skill. A command file in `.opencode/commands/` sends the text after `/<name>` on its `Arguments:` line.
- A shared file under `.beast-mode/` may name `$ARGUMENTS`. Apply row 10 there too.
- The Beast Mode shared files live in `.beast-mode/`. Never write a harness path into them.
- A command skill stays one folder deep, at `.opencode/skills/<name>/SKILL.md`.
- OpenCode also reads skills from `.claude/skills/` and `.agents/skills/`. A skill in `.opencode/skills/` wins a name clash, so a project that also holds the Claude Code or the dsh install runs the OpenCode copy of each command.
- A flat file in `.agents/skills/` that holds `user-invocable: false` is a dsh agent file. OpenCode lists the dsh flat agent files of `.agents/skills/<name>.md` as skills, and it does not read `.claude/agents/`. Do not load such a file as a skill. Delegate to the agent of the same name.
- An agent file at `.opencode/agents/<name>.md` holds the frontmatter keys `description` and `mode: subagent`, and `model` when it names a model. Write a new agent file the same way. Add `model: <provider>/<model>`, or `model: "<provider>/<model>#<variant>"`, only when the user names one. The variant carries the reasoning effort.
- A shipped agent names the model that `--agent-model <agent>=<provider>/<model>[#<variant>]` stored, or no model. With no model, it runs on the model of the session. Change it with `beast-mode upgrade opencode --agent-model ...`, never in its file, because `beast-mode upgrade` skips an agent file that the user edited.
- The body of a shipped agent says that it runs on Opus at the xhigh effort level. That sentence describes Claude Code. On OpenCode, a shipped agent runs on the model that `--agent-model` stored, or on the model of the session, and OpenCode has no effort key for an agent.
- A dev agent of the install skill is a file of the user. Change its `model` line in the file. The install does not check that a variant exists for the model, and OpenCode then loads the agent without a warning. The agent fails when it starts, with `Variant unavailable for <provider>/<model>: <variant>`, or `Model unavailable: <provider>/<model>` for an unknown model, and it falls back to no other model. Run `opencode models` to see the model ids. It lists no variants.
- Use the `glob` and `grep` tools to search files.
- OpenCode reads `AGENTS.md` in each folder from the current directory up to the project root, or up to the home directory when the project sits under it, and `CLAUDE.md` in a folder that holds no `AGENTS.md` ([rules](https://opencode.ai/docs/rules.md)). It also reads the global `~/.config/opencode/AGENTS.md`. `OPENCODE_DISABLE_CLAUDE_CODE=1` turns the `CLAUDE.md` read and the `.claude/skills/` read off.
- The Beast Mode CLI runs as `node <plugin root>/installer/bin/beast-mode.js`. Use that form when the shell does not find the name `beast-mode`.

# Harness Glossary - Google Antigravity CLI

**Harness:** antigravity
**Targets:** Antigravity CLI 1.5.18 and later (the `agy` binary)
**Last Updated:** 2026-11-27 12:00

This file maps each neutral term of a Beast Mode command to a tool of the Antigravity CLI. Read the row before you act on the term. Use the mapped tool, and use no tool name from another harness.

## Term map

| Neutral term | This harness |
| --- | --- |
| ask the user to choose | Use the `ask_question` tool. Put the recommended option first, prefixed with `(Recommended)`. |
| delegate to the `<name>` agent | Call `invoke_subagent` with `TypeName` set to `self`. It starts the agent and returns at once. The result arrives as a new message when the agent finishes. End the turn and wait for that message. Do not poll, and do not start the same work again. Start its `Prompt` with the body of the `<name>` agent file. |
| run the `/<name>` command | Read `.agent/skills/<name>/SKILL.md` with `read_file`, then follow it to the end. |
| load the `<name>` skill | Read `.agent/skills/<name>/SKILL.md` with `read_file`, and apply it. |
| search the web | Use the `search_web` tool. |
| the harness skills directory | Use the path `.agent/skills/`. |
| the harness agents directory | Antigravity has no agents directory. Read an agent file as a flat file at `.agent/skills/<name>.md`. |
| the project instruction file | Read `AGENTS.md` at the project root. Read `GEMINI.md` and `CLAUDE.md` too, when the project holds them. |
| the browser automation tool | Antigravity attaches no browser tool to the agent by default. Use a browser MCP server from `mcp_config.json` when the user configured one, or skip the browser step. |
| the arguments token `$ARGUMENTS` | Antigravity does not substitute `$ARGUMENTS`. Read the text the user typed after `/<name>` in the same message. |
| edit a file | Use the `edit_file` tool, with an absolute `Path`. |
| write a file | Use the `write_file` tool, with an absolute `Path`. |
| read a file range | Use the `read_file` tool with an absolute `Path`, `StartLine`, and `EndLine`. |
| run a shell command | Use the `run_command` tool. |
| evaluate in the browser | Use the evaluate call of the browser tool of row 9. Skip the step when the user configured no browser tool. |
| take a page snapshot | Use the snapshot call of the same browser tool. Skip the step when the user configured no browser tool. |
| send a message to an agent | Use the `send_message` tool with `Recipient` set to the `conversationId` that `invoke_subagent` returned, and `Message`. A working child reads it at its next step. An idle child starts a new turn with it. The result is a delivery confirmation, not the answer of the child. |

## Notes

- Antigravity does not substitute `$ARGUMENTS`. Read the text after `/<name>` in the same user message instead.
- A shared file under `.beast-mode/` may name `$ARGUMENTS`. Apply the row of this table there too.
- The Beast Mode shared files live in `.beast-mode/`. Never write a harness path into them.
- A command skill stays one folder deep, at `.agent/skills/<name>/SKILL.md`.
- Antigravity reads workspace skills from both `.agent/skills/` and `.agents/skills/`. A skill in `.agent/` wins over a skill of the same name in `.agents/`, so a project that also holds the dsh install still runs the Antigravity copy of each command.
- The file tools take an absolute path. Resolve a project-relative path against the project root first.
- The `read_file` tool returns at most 800 lines per call. Read a long file in ranges.
- Antigravity has no search tool of its own. Use `run_command` with `rg`, `grep`, or `find` to search files.
- Read the `<name>` agent file at `.agent/skills/<name>.md` first. Put its full body before the task in the `Prompt`.
- The `invoke_subagent` call needs a `Role` of two to five words, and it passes the `Prompt` with no parent history. Leave `Model` out, so the child runs on the parent model.
- The `invoke_subagent` tool always starts the agent in the background and returns at once. The result arrives as a new message when the agent finishes. End the turn and wait for that message. Never wait with `sleep`, `schedule`, or `manage_subagents`.
- A child agent cannot call `ask_question`. A child reports an open question in its result instead.
- `manage_subagents` with `Action` set to `list` shows each direct child with its `conversationId` and live state.
- A `run_command` call carries `ANTIGRAVITY_CONVERSATION_ID`, the conversation of the agent that calls.
- Antigravity reads `AGENTS.md` and `GEMINI.md` from the current directory up to the repository root. It removes duplicates.
- The Beast Mode CLI runs as `node <plugin root>/installer/bin/beast-mode.js`. Use that form when the shell does not find the name `beast-mode`.

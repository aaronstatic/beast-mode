# Install Beast Mode (instructions for an agent)

You are an AI coding agent, and the user asked you to set up Beast Mode in this project. Follow the steps in order, from the project root. A person who installs by hand can follow the [README](README.md#installation) instead.

Rules for the whole run:

- Ask only the questions that a step names, and one more when you are truly blocked.
- The CLI writes every shipped file. Copy no template by hand, and edit no file that the CLI wrote.
- When a command fails, show its output and stop. Never use `sudo`, and never work around a refusal of the CLI.
- Overwrite no file that the user already has. Commit nothing, unless the user asks.

## 1. Install the CLI

Run `node --version`. Beast Mode needs Node.js 20 or later. When it is missing or older, tell the user to install it from https://nodejs.org, and stop.

```bash
npm install -g github:aaronstatic/beast-mode
beast-mode --version
```

When npm reports a permission error, show it, and point the user at https://docs.npmjs.com/resolving-eacces-permissions-errors-when-installing-packages-globally.

## 2. Install Beast Mode in the project

Use the row of the harness that you run in. When you cannot tell which one it is, ask the user.

| Harness | `<harness>` | Dev agent files |
|---------|-------------|-----------------|
| Claude Code | `claude` | `.claude/agents/<name>.md` |
| DeepSeek Harness (dsh) | `dsh` | `.agents/skills/<name>.md` |
| Google Antigravity CLI (`agy`) | `antigravity` | `.agent/skills/<name>.md` |
| OpenCode | `opencode` | `.opencode/agents/<name>.md` |

```bash
beast-mode install <harness>
```

Exit code 7 means that the project already holds this install. Run `beast-mode upgrade <harness>` instead, then go on.

## 3. Create the dev agents

Dev agents build the phases of a plan. The CLI cannot create them, because they depend on the project.

1. Read the project: the languages and frameworks, the package manager, and the commands for the type check, the lint, the tests, and the build. In an empty project, ask the user what they plan to build and with which stack.
2. Pick one domain for each main part of the stack, and name its standard agent:

   | Project | Standard agent |
   |---------|----------------|
   | Web or mobile frontend | `frontend-dev` |
   | Server or API | `backend-dev` |
   | Full stack or monorepo | `frontend-dev` and `backend-dev` |
   | Python, machine learning, or AI | `ml-dev` |
   | Game | `game-dev` |
   | CLI, scripts, or a library | `dev` |
   | Anything else | One name for the main technology, ending with `-dev` |

3. Read `.beast-mode/agent-structure-example.md`. For each domain, write two files with the same body at the path of the table in step 2: the standard agent, and an advanced agent with the same name plus `-advanced`. `/proceed` uses the first for normal phases, and the second builds high-risk ones. Skip a file that exists.

The body holds three parts, and no role statement or coding advice:

- **Process.** Read the phase brief that the caller names, and the project instruction file. Build the tasks of the brief. Run the checks. Update `tasks.md` and `context.md`. Return what was built, the result of each check, and each open question.
- **Project facts.** The stack, and the real commands that you found.
- **Tool rules.** One line that names `.beast-mode/tool-rules.md`.

The frontmatter depends on the harness. Use these keys and no other:

- **Claude Code:** `name`, `description`, `tools: Read, Write, Edit, Bash, Glob, Grep`, `model` (`sonnet` for the standard agent, `opus` for the advanced one), and `effort: high`.
- **dsh and Antigravity:** `name`, `description`, and `user-invocable: false`.
- **OpenCode:** `description` and `mode: subagent`. Ask the user once whether the agents run on the session model (recommended) or on a model of their own. For their own, add `model: "<provider>/<model>"`, with an optional `#<variant>` for the effort.

## 4. Write the project docs

The planning commands read `docs/mission-statement.md` and `docs/technical-design.md`. For each one that is missing, draft it from `.beast-mode/mission-statement-template.md` or `.beast-mode/technical-design-template.md`. Take the facts from the code and the README. Ask the user only what those do not answer, such as the audience, the goals, and what the project must never become. Drop a section that does not apply.

## 5. Finish

Run `beast-mode status`, and check that the harness shows as up to date. Then tell the user:

- What you created: the dev agents, one line each, and the project docs, which they should review.
- To commit `.beast-mode/`, the harness folder, and `docs/`.
- To restart the agent, so that it finds the new commands.
- What to run first: `/suggest-epic` for ideas, `/plan-epic <name>` for something they already have in mind, or `/discover-feature <name>` to document a feature that exists.
- That `/orca-setup` sets up Orca, which runs an epic in separate agent tabs, when they use it.

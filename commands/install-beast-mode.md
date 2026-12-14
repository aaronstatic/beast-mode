# Install Beast Mode

Set up the Beast Mode workflow system in this project: the command skills, the agents, the feature doc templates, and two project docs. Follow the steps in order. Ask each question with `AskUserQuestion`.

The plugin root is `${CLAUDE_PLUGIN_ROOT}`. A command skill that this install writes is not visible before Claude Code restarts (for example with `claude -c`). So steps 6 and 8 read a skill file from the plugin, and follow it inline.

## Step 1: Detect the project

Read the project files: the language and the framework (from `package.json`, `requirements.txt`, `pyproject.toml`, or the equivalent manifest), the build tool, the package manager, the test framework, a monorepo marker, a README, and whether the project holds source code beyond the config files. Show the result, and ask: "Is this detection correct?" Take the correction of the user, then continue.

## Step 2: Run the installer CLI

```bash
node --version
node ${CLAUDE_PLUGIN_ROOT}/installer/bin/beast-mode.js install claude
```

The installer needs Node.js 20 or later. When `node --version` fails, tell the user to install Node.js from https://nodejs.org, and stop.

The CLI writes every shipped file, so copy no file by hand: the command skills in `.claude/skills/`, the shipped agents in `.claude/agents/`, the feature doc templates, the format references, and the harness glossary in `.beast-mode/`, `docs/features/`, two `.gitignore` lines, the version file, and the manifest. It skips a file that exists. The project commits `.beast-mode/`, because every harness reads it.

Show the CLI output. A good run ends with the `✅ TEMPLATES INSTALLED!` banner. On a non-zero exit, the CLI prints three lines: what failed, why it failed, and what to do next. Show the three lines, and stop. Work around no guard.

- Exit 7: the project already holds an install. Name `/upgrade-beast-mode`, which keeps every file that the user edited, and backs up every file that it replaces.
- A stale warning after the install names another harness that falls behind. Show it, and name `beast-mode upgrade` with no harness as the fix.

## Step 3: Choose the effort preset

One preset sets the `effort` of every agent. The role sets the model: a standard dev agent runs on `sonnet`, and every other agent runs on `opus`. Ask: "Which agent effort preset?"

| Preset | `effort` | |
|---|---|---|
| `High` (recommended, first) | `high` | Strong results at a moderate token cost |
| `Max` | `xhigh` | The strongest results, at the highest token cost |
| `Medium` | `medium` | The leanest token use |

## Step 4: Create the dev agents

1. Edit `.claude/agents/solution-architect.md`: set its `effort` line to the preset value. Leave `.claude/agents/feature-orchestrator.md` as it is, because its `model` and `effort` are fixed.
2. Read `${CLAUDE_PLUGIN_ROOT}/templates/formats/agent-structure-example.md`.
3. For each domain that Step 1 detected, create two agents in `.claude/agents/`: a standard agent on `model: sonnet`, and an advanced agent with the same name plus `-advanced` on `model: opus`. `/proceed` uses the standard agent, and `/proceed-advanced` uses the advanced agent.

| Project type | Standard agent | Colour |
|---|---|---|
| React, Next.js, or another frontend | `frontend-dev` | blue |
| Node.js, Express, NestJS, or another backend | `backend-dev` | green |
| Full stack or monorepo | `frontend-dev` and `backend-dev` | blue, green |
| Python, machine learning, or AI | `ml-dev` | green |
| C#, Unity, or game development | `game-dev` | green |
| CLI or scripts | `dev` | green |
| Another stack | one name for the primary technology | green |

```yaml
---
name: frontend-dev
description: Builds the frontend tasks of a phase from its brief. Use after an implementation plan exists.
tools: Read, Write, Edit, Bash, Glob, Grep
model: sonnet
effort: <the preset value>
color: blue
---
```

Both agents of one domain hold the same body, and only `name`, `description`, and `model` differ:

1. **Process.** Read the phase brief that the caller names, and the project instruction file. Build the tasks of the brief. Update `tasks.md` and `context.md`. Return what was built, the result of each check, and each open question.
2. **Project facts.** The frameworks and the libraries that Step 1 found, and the commands of the project for the type check, the lint, and the tests.
3. **Tool rules.** One line that names `.beast-mode/tool-rules.md`. The caller pastes its rules into the prompt.

Write no role statement ("You are a senior…") and no coding advice into an agent. Show the user one line per agent, with its model and its effort.

## Step 5: Write the mission statement and the technical design

Read `${CLAUDE_PLUGIN_ROOT}/templates/formats/mission-statement-template.md` and `${CLAUDE_PLUGIN_ROOT}/templates/formats/technical-design-template.md`.

- **A project with source code:** read the README, `CLAUDE.md`, the package manifest, the directory tree, the key source files, and the git log. Ask only what the code does not answer: the mission, the audience, the design principles, and the decisions that are not obvious.
- **A project with no source code:** ask what the project builds, who uses it, which stack it takes, which priorities rule, and what it must never become.

Write `docs/mission-statement.md` and `docs/technical-design.md` from the answers, with content that is specific to this project. Drop a section that does not apply. Show a short summary, and ask for a review.

## Step 6: Discover the features, or plan the project setup

- **A project with source code:** ask "Do I detect and document your existing features?" For yes, list the features that you found, and ask the user to confirm the list. Read `${CLAUDE_PLUGIN_ROOT}/templates/skills/discover-feature/SKILL.md`, and follow it inline for each confirmed feature, with the feature name as `$ARGUMENTS`. For no, name `/discover-feature <feature-name>`, to run after a restart of Claude Code.
- **A project with no source code:** ask "Do I plan the initial project setup?" For yes, read `${CLAUDE_PLUGIN_ROOT}/templates/skills/plan-feature/SKILL.md`, and follow it inline, with `project-setup` as `$ARGUMENTS`. For no, name `/plan-feature <feature-name>`, to run after a restart of Claude Code.

## Step 7: Show the summary

Name what the install wrote: the command skills and the agents in `.claude/`, the shared files in `.beast-mode/`, `docs/features/`, and the two project docs. Tell the user to commit `.beast-mode/` with the project. Name `/plan-feature <name>`, `/discover-feature <name>`, `/plan-epic <name>`, and `/autorun-epic <name>` as the commands to start with, after a restart of Claude Code.

The install writes no `CLAUDE.md` and no `AGENTS.md`. Shared project guidance goes in `AGENTS.md` at the project root, with the one line `@AGENTS.md` in `CLAUDE.md`.

## Step 8: Offer the Orca setup

Run `node ${CLAUDE_PLUGIN_ROOT}/installer/bin/beast-mode.js orca detect`, and read the `offer` key of the JSON object that it prints.

- `"none"`: show nothing, and end.
- `"setup"`: ask "The Orca CLI is installed. Do I set up Orca orchestration now?" For now, read `${CLAUDE_PLUGIN_ROOT}/templates/skills/orca-setup/SKILL.md`, and follow it inline. For later, name `/orca-setup`, to run after a restart of Claude Code.

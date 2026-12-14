---
name: install-beast-mode
description: "Install the Beast Mode workflow system in this project. Usage: /install-beast-mode"
user-invocable: true
---

# Install Beast Mode

Set up the Beast Mode workflow system in this project. Follow the steps in order.

When you copied this file by hand, replace `{{BEAST_MODE_ROOT}}` with the absolute path of the beast-mode package.

Ask each question with the `ask_user_question` tool, with the recommended option first and `(Recommended)` at the end of its label. Write no file outside this project, and never write `settings.yaml`.

## Step 1: Detect the project stack

Read the project files: the language and the framework (from `package.json`, `requirements.txt`, `pyproject.toml`, or the equivalent manifest), the build tool, the package manager, the test framework, a monorepo marker, and whether the project holds source code beyond the config files. Show the result, and ask: "Is this detection correct?" Take the correction of the user, then continue.

## Step 2: Run the installer CLI

Run the two commands below with the `bash` tool.

```bash
node --version
node {{BEAST_MODE_ROOT}}/installer/bin/beast-mode.js install dsh
```

The installer needs Node.js 20 or later. When `node --version` fails, tell the user to install Node.js from https://nodejs.org, and stop. The CLI writes every shipped file, so copy no template file by hand.

Show the CLI output. A good run ends with the `✅ TEMPLATES INSTALLED!` banner. On a non-zero exit, the CLI prints three lines: what failed, why it failed, and what to do next. Show the three lines, and stop. Work around no guard. Exit 7 means that the project already holds an install: name `/upgrade-beast-mode`, which keeps every file that the user edited, and backs up every file that it replaces. A stale warning after the install names another harness that falls behind: show it, and name `beast-mode upgrade` with no harness as the fix.

## Step 3: Create the project dev agents

The install wrote the shipped agents, `solution-architect` and `feature-orchestrator`. Create the project dev agents now.

A dev agent is a flat skill file at `.agents/skills/<name>.md`, one level deep, because dsh finds no deeper file. Give it a name that no command skill holds. Its frontmatter holds these three keys and no other, because dsh reads these three keys only:

```yaml
name: frontend-dev
description: Builds the frontend tasks of a phase from its brief. Load it before a task starts.
user-invocable: false
```

Create two agents for each domain that Step 1 detected: a standard agent, and an advanced agent with the same name plus `-advanced`. `/proceed` names the standard agent, and `/proceed-advanced` names the advanced agent.

| Project type | Standard agent |
| --- | --- |
| React, Next.js, or another frontend | `frontend-dev` |
| Node.js, Express, NestJS, or another backend | `backend-dev` |
| Full stack or monorepo | `frontend-dev` and `backend-dev` |
| Python, machine learning, or AI | `ml-dev` |
| C#, Unity, or game development | `game-dev` |
| CLI or scripts | `dev` |
| Another stack | one name for the primary technology |

Both agents of one domain hold the same body, as `.beast-mode/agent-structure-example.md` shows it:

1. **Process.** Read the phase brief that the caller names, and the project instruction file. Build the tasks of the brief. Update `tasks.md` and `context.md`. Return what was built, the result of each check, and each open question.
2. **Project facts.** The frameworks and the libraries that Step 1 found, and the commands of the project for the type check, the lint, and the tests.
3. **Tool rules.** One line that names `.beast-mode/tool-rules.md`.

Write no role statement and no coding advice into an agent. Show the user one line per created file.

**Model route (optional).** Ask: "Do I set a model route for a standard dev agent?" The recommended answer is Skip: every dev agent then runs on the parent model. For Yes:

1. Tell the user to open the dsh settings UI, to turn on the `subagent-model-selection` setting in the "Subagent Models" card, to add the provider and the model of each route, and to save the card. `list_subagent_models` in a new dsh session shows the allowed routes.
2. For each standard dev agent, ask which provider and which model it takes, with "Skip this agent" as the recommended option.
3. For a named route, write the line `**Model route:**` into the body of that agent file, after the frontmatter, followed by `provider`, the provider id in backticks, `, model`, and the model id in backticks.

Write a route line into no advanced agent, and into neither shipped agent. Tell the user to start a new dsh session, because dsh samples the setting when a session starts.

## Step 4: Write the mission statement and the technical design

Read `.beast-mode/mission-statement-template.md` and `.beast-mode/technical-design-template.md`.

- **A project with source code:** read the README, the project instruction file, the package manifest, the directory tree, the key source files, and the git log. Ask only what the code does not answer: the mission, the audience, the design principles, and the decisions that are not obvious.
- **A project with no source code:** ask what the project builds, who uses it, which stack it takes, which priorities rule, and what it must never become.

Write `docs/mission-statement.md` and `docs/technical-design.md` from the answers. Drop a section that does not apply. Show a short summary, and ask for a review.

## Step 5: Discover the features, or plan the project setup

dsh watches the skill root one level deep, so the new command skills need no restart. When the catalog does not list a skill yet, read `.agents/skills/<name>/SKILL.md`, and follow it inline.

- **A project with source code:** ask "Do I detect and document your existing features?" For yes, list the features that you found, ask the user to confirm the list, and run the `discover-feature` skill one time per confirmed feature. For no, name `/discover-feature <feature-name>`.
- **A project with no source code:** ask "Do I plan the initial project setup?" For yes, run the `plan-feature` skill with the argument `project-setup`. For no, name `/plan-feature <feature-name>`.

## Step 6: Show the summary

Name what the install wrote: the command skills, the two shipped agents, the dev agents, the version file, and the manifest in `.agents/`; the feature doc templates, the format references, and the harness glossary in `.beast-mode/`; and `docs/features/`, `docs/mission-statement.md`, and `docs/technical-design.md`. Tell the user to commit `.beast-mode/` with the project, because every harness reads it. Name `/plan-feature <name>`, `/discover-feature <name>`, `/plan-epic <name>`, and `/autorun-epic <name>` as the commands to start with. Put shared project guidance in `AGENTS.md` at the project root, with the one line `@AGENTS.md` in `CLAUDE.md`. dsh reads both files, and it drops a byte-identical duplicate.

## Step 7: Offer the Orca setup

Run `node {{BEAST_MODE_ROOT}}/installer/bin/beast-mode.js orca detect` with the `bash` tool, and read the `offer` key of the JSON object that it prints.

- `"none"`: show nothing, and end.
- `"setup"`: ask "The Orca CLI is installed. Do I set up Orca orchestration now?" For now, run the `orca-setup` skill. For later, name `/orca-setup`.

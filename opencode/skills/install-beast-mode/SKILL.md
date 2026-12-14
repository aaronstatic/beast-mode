---
name: install-beast-mode
description: Install Beast Mode for OpenCode in this project, and choose the model of each agent role. Run it from the project root.
---

# Install Beast Mode for OpenCode

Set up the Beast Mode workflow system for OpenCode in this project. Follow the five steps in order. Run each command with the `shell` tool. Ask each question with the `question` tool, with the recommended option first and `(Recommended)` at the end of its label. Write no file outside this project, and never write `opencode.json`.

This file sits at `<plugin root>/opencode/skills/install-beast-mode/SKILL.md`, so the plugin root is three folders above the folder of this file. Take it from the path that you read this file from, and write it in place of `<plugin root>` below. When `<plugin root>/installer/bin/beast-mode.js` does not exist, ask the person for the folder of the beast-mode plugin.

## Step 1: Detect the stack

Read the project files: the language and the framework (from `package.json`, `requirements.txt`, `pyproject.toml`, or the equivalent manifest), the build tool, the package manager, the test framework, and a monorepo marker. Show the result, and ask: "Is this detection correct?" Take the correction, then continue.

## Step 2: Ask the model of each agent role

Tell the person this first: the install checks the shape of a model only, not that the provider, the model, or the variant exists. OpenCode loads an agent with an unknown model or variant without a warning, and the agent then fails when it starts, with "Model unavailable: <provider>/<model>" or "Variant unavailable for <provider>/<model>: <variant>", and no fallback. `opencode models` lists the model ids. It lists no variants.

Ask one question per role, in this order:

| Role | Agents | Question |
| --- | --- | --- |
| Architect | `solution-architect` and `feature-orchestrator` | "Which model plans each feature and runs each feature of an epic?" |
| Standard dev | each dev agent of Step 4 named `dev` or `<domain>-dev` | "Which model builds a standard phase?" |
| Advanced dev | each dev agent of Step 4 whose name ends with `-advanced` | "Which model builds a complex or high-risk phase?" |

- Option 1: "Inherit the session model (Recommended)". The agent gets no model line, and it runs on the model of the session.
- Option 2: "Name a model". The person types `<provider>/<model>`, or `<provider>/<model>#<variant>`. The variant sets the reasoning effort.

A model is a provider id, one `/`, and a model id, then optionally `#` and a variant. Each part starts with a letter or a digit. The provider id and the variant then take letters, digits, `.`, `_`, and `-`. The model id also takes `:`, `@`, `/`, and `+`. A model holds no space, and at most 200 characters. When an answer breaks a rule, name the rule, and ask the same question again.

## Step 3: Run the installer CLI

Both flags take the architect answer. For "Inherit the session model", pass an empty value, for example `'solution-architect='`. Keep the single quotes, because a value can hold `#`. Quote the plugin root when it holds a space.

```sh
node --version
node <plugin root>/installer/bin/beast-mode.js install opencode --agent-model 'solution-architect=<architect model>' --agent-model 'feature-orchestrator=<architect model>'
```

The CLI needs Node.js 20 or later. When `node --version` fails, tell the person to install Node.js from https://nodejs.org, and stop. The CLI writes every shipped file, so copy no template file by hand.

A good run ends with the `✅ TEMPLATES INSTALLED!` banner: show it, and the lines under it. On a non-zero exit, the CLI prints three lines: what failed, why it failed, and what to do next. Show the three lines, and stop. Work around no guard. Two exits go on:

- Exit 2 for a model that the person typed: ask that role again, then run this step again.
- Exit 7, the project already holds the OpenCode install: run the same command with `upgrade opencode` in place of `install opencode`, and show the `✅ UPGRADE COMPLETE!` banner and its counts. This lets a second run of this skill change the models. When the upgrade lists a shipped agent as `Skipped (you edited it)`, tell the person that the store holds the new model but that file does not, and that `upgrade opencode --force` writes it, with a backup of the edit.

## Step 4: Create the project dev agents

The CLI wrote the shipped agents. Set the model of a shipped agent with `--agent-model` only, and never edit its file, because `beast-mode upgrade` skips an agent file that the person edited.

For each domain that Step 1 detected, create a standard agent and an advanced agent at `.opencode/agents/<name>.md`, when the file is missing. Give each a name that no command skill holds. The advanced agent takes the standard name plus `-advanced`. `/proceed` names the standard agent, and `/proceed-advanced` names the advanced agent.

| Project type | Standard agent |
| --- | --- |
| React, Next.js, or another frontend | `frontend-dev` |
| Node.js, Express, NestJS, or another backend | `backend-dev` |
| Full stack or monorepo | `frontend-dev` and `backend-dev` |
| Python, machine learning, or AI | `ml-dev` |
| C#, Unity, or game development | `game-dev` |
| CLI or scripts | `dev` |
| Another stack | one name for the primary technology, ending with `-dev` |

Start each file with this frontmatter. Write `model` only when the role of the agent has a model. Put a value in double quotes when it holds `#` or `:`. Add no other key.

```yaml
---
description: Builds the frontend tasks of a phase from its brief.
mode: subagent
model: "openai/gpt-6.1-sol#high"
---
```

Both agents of one domain hold the same body:

1. **Process.** Read the phase brief that the caller names, and the project instruction file. Build the tasks of the brief. Update `tasks.md` and `context.md`. Return what was built, the result of each check, and each open question.
2. **Project facts.** The frameworks and the libraries that Step 1 found, and the commands of the project for the type check, the lint, and the tests.
3. **Tool rules.** One line that names `.beast-mode/tool-rules.md`.

Write no role statement and no coding advice into an agent. When a dev agent of a domain already exists, change only its `model` line: add it, replace it, or remove it for "Inherit the session model". Show one line per file that you created or changed.

## Step 5: Show the summary

Show the model of each agent, or "inherits the session model". Tell the person these things:

- To change a model, run this skill again. For a shipped agent, `node <plugin root>/installer/bin/beast-mode.js upgrade opencode --agent-model '<agent>=<model>'` also works. The model line of a dev agent is an edit of its own file.
- Run `opencode reload`, or restart opencode, so that the new agents show.
- Start with `/plan-feature <name>`, `/discover-feature <name>`, or `/orca-setup`.

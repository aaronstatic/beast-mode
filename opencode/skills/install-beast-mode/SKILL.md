---
name: install-beast-mode
description: Install Beast Mode for OpenCode in this project, and choose the model of each agent role. Run it from the project root.
---

# Install Beast Mode for OpenCode

You set up the Beast Mode workflow system for OpenCode in this project. Follow the five steps in order. Run each command with the `shell` tool, and ask each question with the `question` tool.

This file sits at `<plugin root>/opencode/skills/install-beast-mode/SKILL.md`, so the plugin root is three folders above the folder of this file. Take it from the path that you read this file from, and write it in place of `<plugin root>` below. When `<plugin root>/installer/bin/beast-mode.js` does not exist, ask the person for the folder of the beast-mode plugin.

## Step 1: Show the banner, and detect the stack

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
BEAST MODE INSTALLATION FOR OPENCODE
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
I set up Beast Mode here: a dev docs workflow, the
command skills and their /commands, and project dev
agents, each on the model you choose.
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
```

Read the project files. Which language and which framework does the project use? Read `package.json`, `requirements.txt`, `pyproject.toml`, or the equivalent manifest. Which build tool, package manager, and test framework does it use? Does it hold a monorepo marker, for example a workspace list or `lerna.json`? Print the language, the framework, the tooling, and the structure: single repo, monorepo, backend, frontend, or fullstack.

Confirm it with one `question`: "Is this detection correct?" Header: "Detection". Option 1: "Yes, this is correct (Recommended)". Option 2: "No, I give the details". Take the correction, then continue.

## Step 2: Ask the model of each agent role

Print this note first.

```
The install checks the shape of a model only, not that the provider,
the model, or the variant exists. OpenCode loads an agent with an
unknown model or variant without a warning. The agent then fails when
it starts, with "Model unavailable: <provider>/<model>" or
"Variant unavailable for <provider>/<model>: <variant>", and no fallback.
Run "opencode models" to see the model ids. It lists no variants.
```

Ask one `question` per role, in this order, each with the two options below the table.

| Role | Agents | Question | Header |
| --- | --- | --- | --- |
| Architect | `solution-architect` and `feature-orchestrator` | "Which model plans each feature and runs each feature of an epic?" | "Architect" |
| Standard dev | each dev agent of Step 4 named `dev` or `<domain>-dev` | "Which model builds a standard phase?" | "Standard dev" |
| Advanced dev | each dev agent of Step 4 whose name ends with `-advanced` | "Which model builds a complex or high-risk phase?" | "Advanced dev" |

- Option 1: "Inherit the session model (Recommended)". Description: "Write no model line. The agent runs on the model of the session."
- Option 2: "Name a model". Description: "Type it as your own answer: <provider>/<model>, or <provider>/<model>#<variant>. The variant sets the reasoning effort."

A model is a provider id, one `/`, and a model id, then optionally `#` and a variant. Each part starts with a letter or a digit. The provider id and the variant then take letters, digits, `.`, `_`, and `-`. The model id also takes `:`, `@`, `/`, and `+`. A model holds no space and at most 200 characters. When an answer names no model or breaks a rule, name the rule and ask the same question again.

## Step 3: Run the installer CLI

Run the two commands below. Both flags take the architect answer. For "Inherit the session model", pass an empty value, for example `'solution-architect='`. Keep the single quotes, because a value can hold `#`. Quote the plugin root when it holds a space.

```sh
node --version
node <plugin root>/installer/bin/beast-mode.js install opencode --agent-model 'solution-architect=<architect model>' --agent-model 'feature-orchestrator=<architect model>'
```

The CLI needs Node.js 20 or later. When `node --version` fails, tell the person to install Node.js 20 or later from https://nodejs.org, and stop.

A good run ends with the `✅ TEMPLATES INSTALLED!` banner. Show that banner and the lines under it. When the CLI exits non-zero, it prints three lines: what failed, why it failed, and what to do next. Show the three lines, then take the action of the exit code.

| Exit | Meaning | Action |
| --- | --- | --- |
| 1 | Source invalid. A template failed validation | Show the file and the rule. Update the plugin, then run this skill again |
| 2 | Usage error: a bad model, a bad `.opencode/.beast-mode-settings.json`, or a Node.js older than 20 | Show the fix line. For a model that the person typed, ask that role again, then rerun this step. Else stop |
| 3 | Unknown harness. The plugin ships no `opencode` adapter | Update the plugin, then run this skill again |
| 4 | Guard refusal. A Beast Mode path is a symlink, or the project is the Beast Mode repo | Show the paths and stop. Work around no guard |
| 5 | Manifest conflict. `.opencode/.beast-mode-manifest.json` is unreadable | Ask the person to move that file aside, then rerun this step |
| 6 | Write failure. A permission error, a full disk, or a folder in the place of a file | Show the path. Ask the person to fix it, then rerun this step |
| 7 | Install refused. The project already holds the OpenCode install | Run the same command with `upgrade opencode` in place of `install opencode`. Show the `✅ UPGRADE COMPLETE!` banner and its counts, or take the action of its exit code |

The upgrade of exit 7 lets a second run of this skill change the models. It keeps each file that the person edited. When it lists a shipped agent as `Skipped (you edited it)`, tell the person that the store holds the new model but that file does not, and that `upgrade opencode --force` writes it, with a backup of the edit.

## Step 4: Create the project dev agents

The CLI wrote the shipped agents. Never edit them. For each domain that Step 1 detected, create a standard and an advanced dev agent at `.opencode/agents/<name>.md` when the file is missing. Give each a name that no command skill holds.

| Project type | Standard agent |
| --- | --- |
| React, Next.js, or another frontend | `frontend-dev` |
| Node.js, Express, NestJS, or another backend | `backend-dev` |
| Full stack or monorepo | `frontend-dev` and `backend-dev` |
| Python, machine learning, or AI | `ml-dev` |
| C#, Unity, or game development | `game-dev` |
| CLI or scripts | `dev` |
| Another stack | one name for the primary technology, ending with `-dev` |

The advanced agent takes the standard name plus `-advanced`, for example `frontend-dev-advanced`. `/proceed` names the standard agent, and `/proceed-advanced` names the advanced agent.

Start each file with this frontmatter. Write `model` only when the role of the agent has a model. Put a value in double quotes when it holds `#` or `:`. Add no other key.

```yaml
---
description: Implements frontend features from an implementation plan.
mode: subagent
model: "openai/gpt-6.1-sol#high"
---
```

Write the same body in both agents of one domain.

1. Role. "You are a senior <domain> developer. You implement features from a plan."
2. Process. Read the phase brief that the caller names. Read the project instruction file. Follow the plan. Update `tasks.md`.
3. Technology. Name the frameworks and the libraries that Step 1 found.
4. Quality and rules. Run the type check. Follow the project conventions. Update the dev docs. Ask a question when the plan is unclear. Name `.beast-mode/tool-rules.md` in the prompt.

Add three sentences to the advanced agent only. Trace every integration point before a change to shared code. Prefer a small verifiable step. Name every migration risk.

When a dev agent of a domain already exists, change only its `model` line: add it, replace it, or remove it for "Inherit the session model". Touch no other agent. Show one line per file that you created or changed.

## Step 5: Show the summary

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
BEAST MODE INSTALLED FOR OPENCODE!
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Agent models:
  solution-architect     [model, or "inherits the session model"]
  feature-orchestrator   [model, or "inherits the session model"]
  [each dev agent]       [model, or "inherits the session model"]

Change a model: run this skill again. For a shipped agent, you can
also run "node <plugin root>/installer/bin/beast-mode.js upgrade
opencode --agent-model '<agent>=<model>'". Never edit the model line
of a shipped agent. Edit the model line of a dev agent in its file.

Run "opencode reload", or restart opencode, so the new agents show.

Start here:  /plan-feature <name>  /discover-feature <name>  /orca-setup
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
```

## Rules

- Run the installer CLI for every shipped file. Copy no template file by hand.
- Set the model of a shipped agent with `--agent-model` only, because `beast-mode upgrade` skips an agent file that the person edited.
- Put the recommended option first in every `question` call, with `(Recommended)` at the end of its label.
- Report a CLI failure with the three lines that the CLI printed. Work around no guard.
- Write a new file with the `write` tool, and change a file with the `edit` tool.
- Write no file outside this project. Never write `opencode.json`.

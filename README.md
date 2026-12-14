# Beast Mode Plugin

Beast Mode is a **human-in-the-loop workflow for AI-assisted, spec-driven development**. It is explicitly not "vibe coding." Every feature is planned and approved before implementation begins, and built-in review and evaluation gates keep you in the loop throughout. The workflow is: plan → approve → implement → test → review. You can ask Claude Code to drive the whole cycle autonomously, but the default is a workflow designed to keep you informed and in control at every step.

Beast Mode runs on four harnesses: Claude Code (as a plugin), DeepSeek Harness (dsh, as an npm bundle), the Google Antigravity CLI (`agy`, through the Beast Mode CLI), and OpenCode (through the Beast Mode CLI). One project can hold all four installs.

Based on the Reddit post: **"Claude Code is a beast: Tips from 6 months of hardcore use"**

---

## Installation

**Prerequisite:** Node.js 20 or later. The installer CLI that `/install-beast-mode` runs is a Node script.

### 1. Add the Beast Mode marketplace

```
/plugin marketplace add aaronstatic/beast-mode
```

### 2. Install Beast Mode

```
/plugin install beast-mode@aaronstatic
```

### 3. Set up your project

In any project directory, run:

```
/beast-mode:install-beast-mode
```

This sets up your project with command skills in `.claude/skills/`, agents, and a shared `.beast-mode/` directory of doc templates and reference files.

---

## What's Included

**30 command skills** covering a full feature-development lifecycle — planning, implementation, review, evaluation, bug tracking, epics, token reporting, session review, and Orca orchestration. See [Command Reference](docs/command-reference.md) for the full list.

**Feature Docs** — Three Markdown files per feature (`implementation.md`, `context.md`, `tasks.md`) keep Claude's context alive across sessions. Nothing is lost between conversations.

**Lean skills** — Each command is a `SKILL.md` of under 100 lines that holds the process only: the steps, the files, and the points where you decide. The model works the rest out from your code.

**Agents** — Specialized sub-agents tuned by model and effort level (solution-architect on opus, standard dev on sonnet, advanced dev on opus for high-risk work).

**Epics** — Group related features into tracked epics with `/create-epic`, `/plan-epic`, `/update-epic`, `/review-epic`.

**Token Reports** — See the token and step use of every session, and find the session that carries a flag, with `/token-report`.

**Session Review** — Read the log of one session, not the code, with `/review-session`. It ranks findings that each quote one step, and it applies the ones you pick: a pointer, a check, or a rule line.

**Orca Orchestration** — Run a feature or an epic as Orca agent tabs, one fresh tab per phase, with `/orca-feature`, `/orca-epic`, and `/orca-setup`. Each stage (plan, implement, verify, review, docs) and each custom step can run on Claude Code, dsh, Antigravity, OpenCode, or a named variant of one with its own flags (see [Orca agent variants](#orca-agent-variants)). The conductor tab asks every question, plan questions included, with a select box, and tab titles start with `[PRT]` (the conductor) or `[WRK]` (a worker). No agent deletes data it did not make. See [Orca Orchestration](docs/orca-orchestration.md).

**Feature Pane** — In Claude Code 2.1.287 or later, `/feature [name]` opens a pane that shows the path, the status, the progress, the current phase with its tasks, and the open bugs of a feature. The pane redraws after an edit of the shown docs, and it starts no model request. An older release keeps every skill and command.

**Dashboard Pane** — In Claude Code 2.1.287 or later, `/dashboard` opens a pane with four views: the project, an epic, a feature, and a bug. A Back button returns to the last view. A button fills the prompt with the next Beast Mode command, and it never sends the prompt. The pane redraws after an edit of a shown doc, and it starts no model request.

---

## Docs

- [New Project Quick Start](docs/new-project-quick-start.md) — starting a brand new project with Beast Mode
- [Existing Project Quick Start](docs/existing-project-quick-start.md) — adding Beast Mode to a project that already has code
- [Command Reference](docs/command-reference.md) — all 30 command skills
- [Orca Orchestration](docs/orca-orchestration.md) — run a feature or an epic as Orca agent tabs
- [Discord Bridge Setup](docs/discord-bridge-setup.md) — run Beast Mode workflows from any Discord channel
- [Desktop MCP Setup](docs/desktop-mcp-setup.md) — manage projects from Claude Desktop, Cursor, or Windsurf

---

## Discord Bridge

Run Beast Mode workflows remotely from any Discord channel — plan features, fix bugs, and check project status from your phone.

**Setup:** Run `/setup-discord-bridge` and follow the wizard. See [Discord Bridge Setup](docs/discord-bridge-setup.md).

---

## Web Dashboard

Browser-based interface for managing feature docs and bugs across all registered projects. Runs on the same port as the Discord bot — no additional setup required. Features: project sidebar with online/offline status, feature cards grouped by status, Tiptap WYSIWYG Markdown editor, per-project bug tracker, Discord OAuth2 auth, and mobile-responsive design.

---

## Desktop MCP Server

Exposes Beast Mode project data as 13 MCP tools for Claude Desktop, Cursor, Windsurf, or any MCP-compatible client. See [Desktop MCP Setup](docs/desktop-mcp-setup.md).

---

## DeepSeek Harness

Beast Mode also runs on DeepSeek Harness (dsh), pinned to `0.1.5-rc.1`.

```
dsh plugin --profile <name> add beast-mode
```

Then run `/install-beast-mode`. Files land in `.agents/skills/` and the shared `.beast-mode/` directory.

A dsh web session also shows a "Beast Mode" tab beside the Chat tab. The tab holds the whole dashboard: seven run buttons on a feature page, three on an epic page, and a plain textarea editor in place of the rich one. Each button starts a new session and queues the matching command. Update the panel with `dsh plugin --profile <name> update beast-mode`, then reload the web UI. See [The dsh web panel](docs/dsh-web-panel.md) for the full guide.

## Google Antigravity CLI

Beast Mode also runs on the Google Antigravity CLI (`agy`), 1.5.18 and later. Install it from the project root with the Beast Mode CLI:

```
node <plugin root>/installer/bin/beast-mode.js install antigravity
```

Files land in `.agent/skills/` and the shared `.beast-mode/` directory. Run each command as `/<name>` in `agy`. Antigravity also reads `.agents/skills/`, the dsh root, but the `.agent/` copy of a command wins, so a project can hold both installs.

An Antigravity tab can take any stage of an Orca run: set `antigravity` in `orchestration.stages` of `.beast-mode/orca.json`, or pick it in `/orca-setup`. See [Orca orchestration](docs/orca-orchestration.md).

## OpenCode

Beast Mode also runs on OpenCode, pinned to 2.4.3. Install it from the project root with the Beast Mode CLI:

```
node <plugin root>/installer/bin/beast-mode.js install opencode
```

Files land in `.opencode/` (`skills/`, `commands/`, and `agents/`) and the shared `.beast-mode/` directory. Run each command as `/<name>` in `opencode`. The command files in `.opencode/commands/` make the typed `/<name>` work and pass the text after it to the skill. OpenCode also reads `.claude/skills/` and `.agents/skills/`, but the `.opencode/skills/` copy of a command wins, so a project can hold every install.

**Guided install.** To choose the models, start `opencode` in the project root and send:

```
Read <plugin root>/opencode/skills/install-beast-mode/SKILL.md and follow it.
```

The skill asks one model question per role: the architect (`solution-architect` and `feature-orchestrator`), the standard dev agents, and the advanced dev agents. A model is `<provider>/<model>`, with an optional `#<variant>` for the reasoning effort, for example `openai/gpt-6.1-sol#high`. The first option is to inherit the session model, which writes no `model` line, so the agent runs on the model of your session. The install cannot check that a provider, a model, or a variant exists. OpenCode loads an unknown one without a warning, and the agent then fails when it starts. Run `opencode models` to see the model ids. After the skill writes agents, run `opencode reload` if OpenCode was already running.

**Change a model later.** For a shipped agent, run `beast-mode upgrade opencode --agent-model solution-architect=<provider>/<model>#<variant>`. An empty value goes back to inheriting. The value lives in `.opencode/.beast-mode-settings.json`, and the line survives every upgrade. Do not edit a shipped agent file: `beast-mode upgrade` skips a file that you edited. A dev agent that the skill wrote is your own file, so change its `model` line there.

**Orca.** An OpenCode tab can take any stage of an Orca run: set `opencode` in `orchestration.stages` of `.beast-mode/orca.json`, or pick it in `/orca-setup`. Give a tab its own model with an agent variant, such as `{ "harness": "opencode", "args": ["--model", "<provider>/<model>"] }`. The root OpenCode screen has no `--model` flag, so a project script in `command` that sets the model (with a `#variant`) is the reliable route until a live Orca run proves the `args` form. See [Orca orchestration](docs/orca-orchestration.md).

`beast-mode tokens` and `beast-mode transcript` read OpenCode sessions from its SQLite store. That needs Node.js 22.13 or later. On Node.js 20 the OpenCode rows say so, and the command still exits 0.

## Orca agent variants

Name as many agents as you like in `.beast-mode/orca.json`. Each one is based on `claude`, `dsh`, `antigravity`, or `opencode` and carries its own command-line flags. Any Orca stage or custom step can then name it. `stages.implementAdvanced` builds each phase that the plan flags as needing an advanced dev agent (an `**Agent tier: ADVANCED**` line), and every other phase uses `stages.implement`.

```json
{
  "version": 1,
  "agents": {
    "dsh": { "command": "dsh-personal" },
    "claude-opus":  { "harness": "claude", "args": ["--model", "opus"] },
    "claude-fable": { "harness": "claude", "args": ["--model", "claude-fable-5-2"] }
  },
  "orchestration": {
    "stages": {
      "plan": "claude-opus",
      "implement": "dsh",
      "implementAdvanced": "claude-opus",
      "verify": "antigravity",
      "review": "claude-fable",
      "docs": "dsh"
    },
    "steps": [
      { "after": "feature", "command": "/review-ux {feature}", "agent": "claude-fable" }
    ]
  }
}
```

Here standard phases build on dsh, advanced phases build in Claude Code on Opus, Antigravity verifies each phase, and reviews run in Claude Code on Fable. A variant tab behaves as its harness does. `/orca-setup` offers every variant whose binary is on PATH and whose harness is installed. See [Agent variants](docs/orca-orchestration.md#agent-variants) for the full rules.

## Several harnesses on one project

Install Beast Mode for Claude Code, dsh, Antigravity, and OpenCode in the same project. `.beast-mode/version.json` records every installed harness, and `.beast-mode/harness.md` holds one section per harness so each reads only its own tools. Run `beast-mode upgrade` with no harness to upgrade every installed harness in one run, and `beast-mode status` to see them all at a glance. See [Several harnesses on one project](docs/multi-harness.md) for the full guide.

## Upgrading

```
/beast-mode:upgrade-beast-mode
```

Compares versions, shows what's new, and installs updated templates while preserving your customizations.

---

## Community

Join the Discord: https://discord.gg/aWa6kasxYC

---

## License

MIT

---

## Credits

Based on the Reddit post: **"Claude Code is a beast: Tips from 6 months of hardcore use"**

Created to make battle-tested Claude Code workflow patterns easy to deploy across any project.

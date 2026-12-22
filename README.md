# Beast Mode Plugin

Beast Mode is a **human-in-the-loop workflow for AI-assisted, spec-driven development**. It is explicitly not "vibe coding." Every feature is planned and approved before implementation begins, and built-in review and evaluation gates keep you in the loop throughout. The workflow is: plan → approve → implement → test → review. You can ask your agent to drive the whole cycle autonomously, but the default is a workflow designed to keep you informed and in control at every step.

Based on the Reddit post: **"Claude Code is a beast: Tips from 6 months of hardcore use"**

---

## Installation

**Prerequisite:** Node.js 20 or later.

**Supported harnesses:**

| Harness | Name in the CLI | Installs to |
|---------|-----------------|-------------|
| Claude Code | `claude` | `.claude/` |
| DeepSeek Harness (dsh) | `dsh` | `.agents/` |
| Google Antigravity CLI (`agy`) | `antigravity` | `.agent/` |
| OpenCode | `opencode` | `.opencode/` |

### Let your agent do it

Open your agent in the project and paste this:

```
Set up Beast Mode for me and install it in this project, including dev agents for my stack.
Follow https://github.com/aaronstatic/beast-mode/blob/main/INSTALL.md
```

It installs the CLI, sets up the project for your harness, creates dev agents that fit your stack, and drafts the project docs with you.

### Install it yourself

**1. Install the Beast Mode CLI**

```bash
npm install -g github:aaronstatic/beast-mode
```

**2. Install Beast Mode in your project**

From the project root, run `install` with the name of your harness:

```bash
beast-mode install claude
```

To use more than one harness in the same project, run it once for each. `beast-mode status` shows what is installed.

**3. Create your dev agents**

Dev agents build the phases of a plan. They depend on your stack, so the CLI can't create them. Ask your agent to:

```
Create Beast Mode dev agents for this project. Follow step 3 of
https://github.com/aaronstatic/beast-mode/blob/main/INSTALL.md
```

Commit the new files, including the shared `.beast-mode/` directory, then restart your agent so it finds the new commands and agents.

### Claude Code and dsh plugins

Claude Code and dsh can also install Beast Mode as a plugin. Its guided install detects your stack, creates dev agents for it, and helps you write the project docs.

**Claude Code**

```
/plugin marketplace add aaronstatic/beast-mode
/plugin install beast-mode@aaronstatic
```

Then run `/beast-mode:install-beast-mode` in your project.

**dsh**

```bash
dsh plugin --profile <name> add github:aaronstatic/beast-mode
```

Then start a new dsh session in your project and run `/install-beast-mode`. The plugin also adds a Beast Mode tab to the dsh web UI. See [The dsh web panel](docs/dsh-web-panel.md).

---

## Upgrading

Update the CLI, then upgrade every installed harness from the project root:

```bash
npm install -g github:aaronstatic/beast-mode
beast-mode upgrade
```

Files you edited are skipped, and files that are replaced are backed up first. Add `--dry-run` to see the plan without changing anything.

If you have customized the workflow and want your agent to help with the upgrade, use the plugin command instead:

- **Claude Code plugin:** `/beast-mode:upgrade-beast-mode`
- **dsh plugin:** `/upgrade-beast-mode`

---

## Getting Started

Run these commands in your agent, from your project.

1. **Describe the project.** Write `docs/mission-statement.md` and `docs/technical-design.md`, or ask your agent to draft them with you. `/suggest-epic` reads both. If your agent did the install, it already drafted them.

2. **Find the next epic.** An epic is a group of related features.

   ```
   /suggest-epic
   ```

   Your agent surveys the project and suggests two to four epics. Pick one, and it writes the requirements. If you already know what to build, go straight to step 3.

3. **Plan the epic.**

   ```
   /plan-epic <epic-name>
   ```

   Your agent interviews you, then writes the feature list, the build order, and the requirements of each feature. Read these before you build: this is where your input counts most.

4. **Build the epic.** Pick one:

   ```
   /orca-epic <epic-name>
   ```

   **With Orca (recommended).** Each phase runs in a fresh agent tab, and the finished features are merged into an `epic/<epic-name>` branch for you to review. It never pushes. Set up [Orca](#orca) first.

   ```
   /autorun-epic <epic-name>
   ```

   **Without Orca.** The whole epic builds from one session, with a fresh agent for each feature. It commits each finished feature, merges it into the branch you started from, and **pushes**, so start from a clean, up-to-date branch.

5. **Test and review.** Work through the manual checks that the run collected in `docs/features/<epic-name>/human-testing.md`, then check how the features fit together:

   ```
   /review-epic <epic-name>
   ```

For a single feature, use `/plan-feature`, then `/orca-feature` or `/autorun-feature`. To approve each phase as it is built, use `/start-feature` and `/proceed`. See the [Command Reference](docs/command-reference.md) for every command.

---

## Orca

Orca runs each phase of a feature or an epic in its own agent tab, and each stage (plan, implement, verify, review, docs) can use a different agent.

1. Install and start the Orca app, and make sure the `orca` command is on your `PATH`.
2. In your project, run the setup from any harness that has Beast Mode installed:

   ```
   /orca-setup
   ```

   It detects your installed agents, asks which one runs each stage, and writes `.beast-mode/orca.json`. Commit that file to share the settings with your team.
3. In an Orca agent tab, run `/orca-epic <epic-name>` or `/orca-feature <feature-name>`.

To set it up by hand, or to give an agent its own model and flags, see [the `orchestration` settings](docs/orca-orchestration.md#the-orchestration-object) and [agent variants](docs/orca-orchestration.md#agent-variants) in the [Orca Orchestration guide](docs/orca-orchestration.md).

---

## Docs

- [New Project Quick Start](docs/new-project-quick-start.md) — starting a brand new project with Beast Mode
- [Existing Project Quick Start](docs/existing-project-quick-start.md) — adding Beast Mode to a project that already has code
- [Command Reference](docs/command-reference.md) — all 30 command skills
- [Orca Orchestration](docs/orca-orchestration.md) — run a feature or an epic as Orca agent tabs

---

## Web Dashboard

Browse and edit the feature docs, epics, and bugs of all your projects in the browser.

From the root of a project with Beast Mode installed:

```bash
beast-mode dashboard setup
```

This adds the project to the dashboard, runs it as a background service that starts when you log in, and prints the address (`http://127.0.0.1:4319` by default). Run it again in each project you want to add, or pass `--project <dir>` one or more times. Use `--port <n>` for a different port.

| Command | What it does |
|---------|--------------|
| `beast-mode dashboard status` | Shows the address, the service, and the projects |
| `beast-mode dashboard start` | Runs the dashboard in your terminal, without the service |
| `beast-mode dashboard remove` | Removes the service and keeps your settings |

After you update the CLI, run `beast-mode dashboard setup` again to restart the dashboard on the new version. The dashboard only listens on your own machine. To open it from another one, use an SSH tunnel: `ssh -L 4319:127.0.0.1:4319 <host>`.

---

## Community

Join the Discord: https://discord.gg/aWa6kasxYC

---

## License

MIT

---

## Credits

Based on the Reddit post: **"Claude Code is a beast: Tips from 6 months of hardcore use"**

Created to make battle-tested agent workflow patterns easy to deploy across any project.

# Beast Mode — New Project Quick Start

A step-by-step guide to starting a brand new project with Beast Mode from day one. Covers initial setup, planning and building your first epic, and growing your project over time.

---

## Table of Contents

1. [What Beast Mode Does](#1-what-beast-mode-does)
2. [Setting Up Your Project](#2-setting-up-your-project)
3. [Planning Your First Epic](#3-planning-your-first-epic)
4. [Building Your Epic](#4-building-your-epic)
5. [Building a Single Feature](#5-building-a-single-feature)
6. [Growing Your Project](#6-growing-your-project)
7. [Quality & Review Commands](#7-quality--review-commands)
8. [Bug Tracking & Fixes](#8-bug-tracking--fixes)
9. [Quick Command Reference](#9-quick-command-reference)
10. [Tips & Best Practices](#10-tips--best-practices)

---

## 1. What Beast Mode Does

Beast Mode gives your agent a structured workflow for managing features in your project. Instead of losing context between conversations, your agent keeps track of:

- **What each feature does** — architecture, files, decisions
- **What work has been done** — task checklists with progress
- **What to do next** — clear next steps so you can pick up where you left off
- **The big picture** — a master overview of all features and how they connect

Everything is stored as simple Markdown files in your project's `docs/` folder. You control the workflow through **slash commands** — short commands that start with `/`, typed in your agent. Each one tells your agent to follow a specific workflow: read files, ask you questions, write docs, or build.

Beast Mode works with Claude Code, DeepSeek Harness (dsh), Google Antigravity CLI, and OpenCode.

---

## 2. Setting Up Your Project

### Step 1: Create Your Project Directory

Start with an empty directory (or a freshly scaffolded project):

```bash
mkdir my-project
cd my-project
git init
```

### Step 2: Install Beast Mode

The simplest way is to let your agent do it. Open it in the project and paste:

```
Set up Beast Mode for me and install it in this project, including dev agents for my stack.
Follow https://github.com/aaronstatic/beast-mode/blob/main/INSTALL.md
```

It also creates dev agents for your stack and drafts the project docs with you.

To install it yourself, start with the CLI, which needs Node.js 20 or later:

```bash
npm install -g github:aaronstatic/beast-mode
```

Then, from the project root, run `install` with the name of your harness (`claude`, `dsh`, `antigravity`, or `opencode`):

```bash
beast-mode install claude
```

Commit the new files, then restart your agent so it finds the new commands.

> **Claude Code and dsh: the guided install**
>
> On these two harnesses you can install Beast Mode as a plugin instead. Its guided install also creates dev agents for your stack and helps you write the project docs. It can plan the initial project setup with you too. See [Claude Code and dsh plugins](../README.md#claude-code-and-dsh-plugins).

### Step 3: Describe the Project

Write `docs/mission-statement.md` (what you are building, for whom, and why) and `docs/technical-design.md` (the stack and the architecture), or ask your agent to draft them with you. The templates are in `.beast-mode/`. The suggest commands read both files. Skip this step if your agent did the install, or if the guided install created them.

### What You Should Have Now

This is a Claude Code project. The other harnesses use their own folder in place of `.claude/`: `.agents/` (dsh), `.agent/` (Antigravity), or `.opencode/` (OpenCode).

```
my-project/
  .claude/
    skills/                 # The 30 command skills
    agents/                 # solution-architect, feature-orchestrator, and any dev agents
  .beast-mode/              # Shared by every harness. Commit it
    templates/              # Feature doc templates
    harness.md              # The harness glossary
    version.json            # The installed harnesses
    ...                     # Workflow rules and format references
  docs/
    features/               # One folder per feature or epic
    mission-statement.md    # Project mission
    technical-design.md     # Technical design
  .gitignore                # Updated with Beast Mode entries
```

The CLI install creates no dev agents. Your agent can build without them, but `/proceed-advanced` and the advanced phases of a plan look for one. To add them, ask your agent:

```
Create Beast Mode dev agents for this project. Follow step 3 of
https://github.com/aaronstatic/beast-mode/blob/main/INSTALL.md
```

---

## 3. Planning Your First Epic

An epic is a group of related features. It is the best way to build something new from the ground up. For something small, go to [Building a Single Feature](#5-building-a-single-feature).

### Step 1: Get a Suggestion (Optional)

If you're not sure where to start:

```
/suggest-epic
```

Your agent reads the project docs and the code, then suggests 2-4 epics. Pick one, and it writes the requirements to `docs/features/<epic-name>/`.

### Step 2: Plan the Epic

```
/plan-epic accounts
```

Or with a description to give your agent more context:

```
/plan-epic accounts Sign-up, login, and profile management
```

Your agent interviews you: numbered questions with a recommended answer, then a list of its assumptions for you to confirm. Then it writes:

- `epic-overview.md` — the feature list, the build order, and the status of the epic
- `epic-requirements.md` — what the epic must do
- `<feature>/requirements.md` — what each feature must do

> **Take Your Time Planning**
>
> The planning phase is where you have the most leverage. Read these files before you build, and change what is wrong.

---

## 4. Building Your Epic

### Step 1: Build It

**With Orca (recommended):**

```
/orca-epic accounts
```

Each phase runs in a fresh agent tab. The finished features are merged into an `epic/accounts` branch for you to review and merge. It never pushes. Run `/orca-setup` once first, and start the command in an Orca agent tab. See [Orca Orchestration](orca-orchestration.md).

**Without Orca:**

```
/autorun-epic accounts
```

The whole epic builds from one session, with a fresh agent for each feature. It commits each finished feature, merges it into the branch you started from, and **pushes**. Start from a clean branch that tracks a remote and is up to date with it.

Both runs ask you questions when a feature needs a plan, and both can resume: run the same command again.

### Step 2: Test and Review

The run collects the manual checks in `docs/features/accounts/human-testing.md`. Work through them, then check how the features fit together:

```
/review-epic accounts
```

This records its findings in the epic docs. It changes no code.

---

## 5. Building a Single Feature

Use this flow for a feature that stands alone, or when you want to approve each phase as it is built. For ideas, run `/suggest-feature`. For a feature inside an epic, use `<epic>/<feature>` as the name.

### Plan the Feature

```
/plan-feature dark-mode Add a dark/light theme toggle
```

Your agent will:

1. **Run a plan interview** — numbered questions with a recommended answer, then a list of its assumptions for you to confirm
2. **Propose 2-3 approaches** — each with its trade-offs
3. **Write the plan** — phases that each end in something you can try, and a "Definition of Done" to check against later
4. **Ask for your approval** — nothing is built until you say go

The plan is saved to `docs/features/dark-mode/implementation.md`.

### Start the Feature

When you approve the plan, your agent offers to start the feature. You can also start it yourself:

```
/start-feature dark-mode
```

This creates `context.md`, `tasks.md`, and `inbox.md`, and sets the status to "In Progress".

### Build It: /proceed

```
/proceed
```

Your agent builds the next phase, checks it, and shows you a demo line: one thing to try and what you should see. Test it and answer. If something broke, your agent fixes it. If it works, your agent goes on to the next phase.

You can type a bug, a change, or guidance at any time. Your agent notes it in the feature's `inbox.md` and acts on it after the current phase.

- For one hard or risky phase, use `/proceed-advanced`
- To build the whole feature with less input, use `/orca-feature dark-mode` or `/autorun-feature dark-mode`

### Save Your Progress: /update-feature

```
/update-feature dark-mode
```

This marks the finished tasks, records the decisions, and writes the next steps. **Always run it before you end a session** or when the conversation is getting long.

### Resume: /continue-feature

```
/continue-feature dark-mode
```

Use this at the start of a new session. Your agent reads the feature docs and shows the current phase, what is done, what is next, and any blockers. With no name, it lists your features.

---

## 6. Growing Your Project

### Planning the Next Step

Run `/suggest-epic` or `/suggest-feature` again when you finish something. Your agent takes the current state of the project into account.

If you built several features that belong together, group them with `/create-epic <epic-name> <what it covers>`. It shows a preview before it moves anything.

### Keeping the Big Picture Updated

The master overview (`docs/overview.md`) tracks all your features in one place. An epic is one row.

```
/update-master
```

Run it after you complete a feature or reach a milestone. Your agent updates the status table, notes the connections between features, and adds a changelog entry. The autorun and Orca epic runs do this for you.

To see your projects in the browser, run `beast-mode dashboard setup` in the project. See [Web Dashboard](../README.md#web-dashboard).

---

## 7. Quality & Review Commands

Use these when a feature is complete or when you want to improve your code.

### /evaluate-feature

```
/evaluate-feature dark-mode
```

Checks whether the feature works as specified. An independent evaluator agent checks each criterion of the Definition of Done and gives a verdict with evidence. Each failed criterion becomes a new task for `/proceed`.

### /review-feature

```
/review-feature dark-mode
```

Reviews React code against the Vercel best practices and writes a report with findings by severity. Then use `/proceed` to fix them. It needs the `vercel-react-best-practices` and `vercel-composition-patterns` skills, and stops without them.

### /audit-feature

```
/audit-feature dark-mode
```

A higher-level review of architecture, integration with other features, duplication, and developer experience. Useful once you have several features. To act on a finding, plan it with `/plan-feature`.

There are also reviews for UI, UX, mobile apps, and pull requests. See the [Command Reference](command-reference.md#quality--review).

---

## 8. Bug Tracking & Fixes

Bugs are Markdown files in `docs/bugs/`. When a feature is finished, `/update-feature` files each open bug of its inbox there.

### /fix-bug

```
/fix-bug BUG-001
```

Fixes one bug. Your agent loads the bug and its linked feature, fixes the cause, and closes the bug after you confirm.

### /fix-feature

```
/fix-feature dark-mode
```

Fixes all open bugs of a feature, critical first. You test, and confirm which fixes are good. With no name, it works through every open bug of the project, one feature at a time.

---

## 9. Quick Command Reference

| Situation | Command |
|-----------|---------|
| Not sure what to build next | `/suggest-epic`, or `/suggest-feature` for one feature |
| Ready to plan | `/plan-epic`, or `/plan-feature` for one feature |
| Existing features belong together | `/create-epic` |
| Build a whole epic | `/orca-epic` or `/autorun-epic` |
| Build a feature phase by phase | `/start-feature` then `/proceed` |
| Build a whole feature | `/orca-feature` or `/autorun-feature` |
| Resuming work from yesterday | `/continue-feature` |
| Done for the day | `/update-feature` |
| Check a feature works as specified | `/evaluate-feature` |
| Review a finished epic | `/review-epic` |
| Fix a bug | `/fix-bug` or `/fix-feature` |
| Update the big picture | `/update-master` |

See the [Command Reference](command-reference.md) for every command.

---

## 10. Tips & Best Practices

### Context Window Management

Your agent has a limited context window (like short-term memory), and long conversations fill it up. The Beast Mode docs are its long-term memory.

- **Always** run `/update-feature` before ending a session or when the conversation is getting long
- **Always** run `/continue-feature` at the start of a new session

### Feature Naming

- Use **kebab-case**: `user-auth`, `payment-flow`, `dark-mode`
- Keep names short and descriptive

### Build in Slices

Beast Mode cuts a plan into slices: each phase works end to end for one path, and you can try it. Phase 1 is the smallest path that proves the idea. Validation, edge cases, and polish come in later phases. When you review a plan, check that each phase has a demo you can do.

### Keeping Beast Mode Up to Date

```bash
npm install -g github:aaronstatic/beast-mode
beast-mode upgrade
```

Files you edited are skipped. See [Upgrading](../README.md#upgrading).

> **Remember:** Beast Mode is just a workflow layer on top of your agent. All the docs it creates are plain Markdown files you can read and edit yourself at any time. You're always in control.

---

Questions? Join the community: https://discord.gg/aWa6kasxYC

Based on "Claude Code is a beast: Tips from 6 months of hardcore use"

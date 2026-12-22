# Beast Mode — Existing Project Quick Start

A step-by-step guide to adding Beast Mode to a project that already has code. Covers discovering existing features, planning and building new work, and keeping everything organized.

---

## Table of Contents

1. [What Beast Mode Does](#1-what-beast-mode-does)
2. [Installing Beast Mode](#2-installing-beast-mode)
3. [How Your Project Is Organized](#3-how-your-project-is-organized)
4. [Getting Started: Discovering Your Existing Code](#4-getting-started-discovering-your-existing-code)
5. [Planning & Building an Epic](#5-planning--building-an-epic)
6. [Planning & Building a Single Feature](#6-planning--building-a-single-feature)
7. [Keeping the Big Picture Updated](#7-keeping-the-big-picture-updated)
8. [Quality & Review Commands](#8-quality--review-commands)
9. [Bug Tracking & Fixes](#9-bug-tracking--fixes)
10. [Quick Command Reference](#10-quick-command-reference)
11. [Tips & Best Practices](#11-tips--best-practices)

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

## 2. Installing Beast Mode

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
> On these two harnesses you can install Beast Mode as a plugin instead. Its guided install also creates dev agents for your stack and helps you write the project docs, and it offers to document your existing features. See [Claude Code and dsh plugins](../README.md#claude-code-and-dsh-plugins).

If you installed it yourself, also write `docs/mission-statement.md` and `docs/technical-design.md`, or ask your agent to draft them from your code. The templates are in `.beast-mode/`. The suggest commands read both files.

The CLI install creates no dev agents. Your agent can build without them, but `/proceed-advanced` and the advanced phases of a plan look for one. To add them, ask your agent:

```
Create Beast Mode dev agents for this project. Follow step 3 of
https://github.com/aaronstatic/beast-mode/blob/main/INSTALL.md
```

---

## 3. How Your Project Is Organized

After the install, your project has these new folders. This is a Claude Code project. The other harnesses use their own folder in place of `.claude/`: `.agents/` (dsh), `.agent/` (Antigravity), or `.opencode/` (OpenCode).

```
your-project/
  .claude/
    skills/            # The 30 command skills
    agents/            # solution-architect, feature-orchestrator, and any dev agents
  .beast-mode/         # Shared by every harness. Commit it
    templates/         # Feature doc templates
    harness.md         # The harness glossary
    version.json       # The installed harnesses
    ...                # Workflow rules and format references
  docs/
    features/          # One folder per feature or epic (the important part!)
```

The commands fill the `docs/` folder as you work:

```
docs/
  overview.md                 # Master overview of ALL features
  bugs/                       # One file per bug
  features/
    dark-mode/                # A feature
      implementation.md
      context.md
      tasks.md
      inbox.md
    billing/                  # An epic: a group of related features
      epic-overview.md
      epic-requirements.md
      invoices/               # A feature inside the epic
```

| File | What It Contains |
|------|-----------------|
| `implementation.md` | The plan — goals, architecture, phases, technical decisions, and the Definition of Done. The single source of truth for *what* to build and *why*. |
| `context.md` | Living document — current status, key files, decisions made during development, gotchas, and what to work on next. |
| `tasks.md` | Task checklist organized by phase, with the completion percentage. |
| `inbox.md` | The bugs, changes, and notes you type while your agent builds. |
| `epic-overview.md` | The features of an epic, their build order, and their status. |

---

## 4. Getting Started: Discovering Your Existing Code

The first thing to do is **document what already exists**. This is what `/discover-feature` is for. If the guided install already documented your features, go to the next section.

`/discover-feature` looks at your existing code, understands how a feature works, and creates documentation for it — as if the feature had been planned with Beast Mode from the start. It **does not change any code**.

### Step-by-Step: Discovering Your First Feature

**Step 1: Think about the main parts of your app**

Break your app into logical features, such as `user-auth`, `dashboard`, `notifications`, `settings`, or `payments`. Use short, kebab-case names (lowercase with dashes).

**Step 2: Run the discover command**

```
/discover-feature user-auth
```

**Step 3: Answer the questions**

Your agent will ask you:

- **Where is the code?** — File paths or directory names (e.g. `src/components/Auth/`)
- **What does it do?** — In your own words
- **How is it used?** — The user workflow
- **Any known issues?** — Bugs, tech debt, things you want to improve

You can be as brief or detailed as you like. Your agent investigates the code, shows you what it found, and asks a few more questions about what the code leaves open.

**Step 4: Review the docs and choose what to do next**

Your agent writes `implementation.md`, `context.md`, and `tasks.md`. Then you can start on the improvements it found, keep the docs as a reference, or request a change.

> **Tip: Document Everything First**
>
> Keep the docs as a reference until you've discovered all the major parts of your app. This gives your agent a complete picture before you start making changes.

### Discovering All Your Features

Repeat the process for each major part of your app, then create the master overview:

```
/update-master
```

If some of these features belong together, group them with `/create-epic <epic-name> <what it covers>`. It shows a preview before it moves anything.

---

## 5. Planning & Building an Epic

An epic is a group of related features. This is the recommended way to add something substantial to your app. For something small, go to [Planning & Building a Single Feature](#6-planning--building-a-single-feature).

### Step 1: Get Suggestions (Optional)

If you're not sure what to work on next:

```
/suggest-epic
```

Your agent looks at the current state of the project and suggests 2-4 epics. Pick one, and it writes the requirements.

### Step 2: Plan the Epic

```
/plan-epic billing
```

Your agent interviews you, then writes the feature list, the build order, and the requirements of each feature. Read these before you build: this is where your input counts most.

### Step 3: Build It

**With Orca (recommended):**

```
/orca-epic billing
```

Each phase runs in a fresh agent tab. The finished features are merged into an `epic/billing` branch for you to review and merge. It never pushes. Run `/orca-setup` once first, and start the command in an Orca agent tab. See [Orca Orchestration](orca-orchestration.md).

**Without Orca:**

```
/autorun-epic billing
```

The whole epic builds from one session, with a fresh agent for each feature. It commits each finished feature, merges it into the branch you started from, and **pushes**. Start from a clean branch that tracks a remote and is up to date with it.

Both runs ask you questions when a feature needs a plan, and both can resume: run the same command again.

### Step 4: Test and Review

The run collects the manual checks in `docs/features/billing/human-testing.md`. Work through them, then check how the features fit together:

```
/review-epic billing
```

This records its findings in the epic docs. It changes no code.

---

## 6. Planning & Building a Single Feature

Use this flow for a feature that stands alone, or when you want to approve each phase as it is built. For ideas, run `/suggest-feature`. For a feature inside an epic, use `<epic>/<feature>` as the name.

```
/plan-feature  -->  /start-feature  -->  /proceed  -->  /update-feature
Create a plan       Set up docs          Build it       Save your progress
```

### Plan the Feature

```
/plan-feature dark-mode Add a dark/light theme toggle to the app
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

## 7. Keeping the Big Picture Updated

The master overview (`docs/overview.md`) tracks all your features in one place. An epic is one row.

```
/update-master
```

Run it after you complete a feature or reach a milestone. Your agent updates the status table, notes the connections between features, and adds a changelog entry. The autorun and Orca epic runs do this for you.

To see your projects in the browser, run `beast-mode dashboard setup` in the project. See [Web Dashboard](../README.md#web-dashboard).

---

## 8. Quality & Review Commands

Use these when a feature is complete or when you want to improve existing code. `/evaluate-feature` needs a Definition of Done, and it offers to write one for a feature you discovered.

### /evaluate-feature

```
/evaluate-feature dashboard
```

Checks whether the feature works as specified. An independent evaluator agent checks each criterion of the Definition of Done and gives a verdict with evidence. Each failed criterion becomes a new task for `/proceed`.

### /review-feature

```
/review-feature dashboard
```

Reviews React code against the Vercel best practices and writes a report with findings by severity. Then use `/proceed` to fix them. It needs the `vercel-react-best-practices` and `vercel-composition-patterns` skills, and stops without them.

### /audit-feature

```
/audit-feature dashboard
```

A higher-level review of architecture, integration with other features, duplication, and developer experience. Useful once you have several features. To act on a finding, plan it with `/plan-feature`.

There are also reviews for UI, UX, mobile apps, and pull requests. See the [Command Reference](command-reference.md#quality--review).

---

## 9. Bug Tracking & Fixes

Bugs are Markdown files in `docs/bugs/`. When a feature is finished, `/update-feature` files each open bug of its inbox there.

### /fix-bug

```
/fix-bug BUG-001
```

Fixes one bug. Your agent loads the bug and its linked feature, fixes the cause, and closes the bug after you confirm.

### /fix-feature

```
/fix-feature dashboard
```

Fixes all open bugs of a feature, critical first. You test, and confirm which fixes are good. With no name, it works through every open bug of the project, one feature at a time.

---

## 10. Quick Command Reference

| Situation | Command |
|-----------|---------|
| Existing code is not documented | `/discover-feature` |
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

## 11. Tips & Best Practices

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

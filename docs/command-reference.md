# Beast Mode — Command Reference

The 30 command skills that Beast Mode installs into a project, grouped by category. They are the same on every supported harness: Claude Code, dsh, Antigravity, and OpenCode. The [Claude Code mods](#claude-code-mods) and the [plugin commands](#plugin-commands) come with a plugin only.

A `<name>` is required, and a `[name]` is optional. With no name, most commands use the feature of the conversation, or list the choices and ask. A feature inside an epic is `<epic>/<feature>`.

Some commands use dev agents, such as `frontend-dev` and `frontend-dev-advanced`. The guided plugin install creates them. The CLI install does not: it writes `solution-architect` and `feature-orchestrator` only.

---

## Epics

Epics group related features into a single tracked folder. A folder is an epic when it contains `epic-overview.md`.

| Command | Description |
|---------|-------------|
| `/suggest-epic` | Suggests 2–4 epics to build next based on project state, mission, and technical design. A pick writes `epic-requirements.md` and hands off to `/plan-epic` |
| `/plan-epic <epic-name> [requirements]` | Drafts the feature set and the build order, and runs a plan interview (rounds of numbered questions, then a stop check). Writes `epic-overview.md`, `epic-requirements.md`, and one `requirements.md` for each feature, not a plan |
| `/create-epic <epic-name> <prompt>` | Groups existing features into an epic: moves the folders, drops the shared name prefix, and rewrites the references. Shows a full preview, and changes nothing before you confirm. For an epic with no existing features, use `/plan-epic` |
| `/autorun-epic <epic-name>` | Runs a whole epic to completion from one session, one feature at a time. Plans each feature, delegates the build to a fresh agent, then commits, fast-forwards the base branch, and **pushes** per feature. Needs two or more features, and a clean branch that matches its remote. Collects the manual checks in `human-testing.md`. A medium inbox change asks one scope question, then builds the feature on. A large change ends the run. Resumable |
| `/update-epic [name]` | Updates `epic-overview.md` with the status of every child feature, and the one epic row in `docs/overview.md` |
| `/review-epic <name>` | Reviews how the features of an epic fit together, and the tech debt of each one. Records the findings in the epic docs and changes no code |

To run an epic in Orca, see `/orca-epic` in the next section.

---

## Orca Orchestration

These commands run Beast Mode work in Orca, with a fresh agent tab for each phase. They need the Orca app and its CLI. See [Orca Orchestration](orca-orchestration.md).

| Command | Description |
|---------|-------------|
| `/orca-setup` | Detects the agents of the machine, then asks which agent runs each stage (plan, build, advanced build, verify, review, docs), how often a commit runs, whether lanes run side by side, the timers, and which custom steps run. Writes the `orchestration` object of `.beast-mode/orca.json` |
| `/orca-feature <feature-name \| epic/feature>` | Runs a feature to completion on its own feature branch. A step script decides each step, and this tab ends its turn while a phase tab works. Commits each phase by default. Resumable. Never pushes |
| `/orca-epic <epic-name>` | Runs a whole epic on the branch `epic/<epic>`. Builds each feature on its own branch and merges it into the epic branch. Features that share one Build Order item build side by side in child worktrees when the settings allow it. Never merges into the default branch, and never pushes. Resumable |

---

## Feature Development

| Command | Description |
|---------|-------------|
| `/suggest-feature` | Suggests 2–4 features to build next based on project state, mission, and technical design. A pick writes `requirements.md` and hands off to `/plan-feature` |
| `/plan-feature <feature-name> [requirements]` | Runs a plan interview, proposes 2–3 approaches with trade-offs, and writes `implementation.md`: phases cut into slices, each with a demo line and acceptance criteria. Then asks for your approval |
| `/start-feature [name]` | Creates `context.md`, `tasks.md`, and `inbox.md` from the approved plan, and sets the status to "In Progress" |
| `/continue-feature [name]` | Loads the feature docs and shows a status summary. Use it at the start of each session. With an epic name, it summarizes the whole epic |
| `/proceed` | Builds the next phase, checks it, shows its demo line, and waits for your test. Then goes on to the next phase. Builds a small phase itself and delegates a large one. Asks before it uses an advanced agent. After `/review-feature`, it fixes the review findings instead |
| `/proceed-advanced` | The same for one phase only, and always with an advanced agent. Then it stops |
| `/autorun-feature [name]` | Runs a feature to completion: plans it (if there is no plan) and starts it, builds and checks each phase, then runs `/review-feature`, fixes the findings, and updates the docs. Shows each demo line and goes on. Stops on a blocker. Makes no commit and no push. Resumable |
| `/update-feature [name]` | Saves the progress of the conversation to `tasks.md` and `context.md`. **Always run before ending a session.** Folds the done inbox items into `context.md`. Once every task is done, it files each open inbox bug in `docs/bugs/` |
| `/update-master [name]` | Updates `docs/overview.md`: the feature status table, the integration points, and the changelog. An epic is one row |
| `/discover-feature <feature-name> [description]` | Documents an existing feature by analyzing its code. Does not change code |

**The inbox.** During a run, you can type a bug, a change, or guidance at any point. Your agent notes it in `inbox.md` of the feature and acts on it after the current phase.

---

## Quality & Review

The review commands report first. Where a command can fix, you pick what it fixes.

| Command | Description |
|---------|-------------|
| `/review-feature [name]` | Reviews React code against the Vercel best practices, and writes `code-review.md` with findings by severity. Needs the `vercel-react-best-practices` and `vercel-composition-patterns` skills, and stops without them. `/proceed` fixes the findings |
| `/review-pr [PR-number]` | Independent PR review. With a number, it reviews that GitHub PR. With no number, it reviews your local changes, then opens the PR. Run it in a fresh session |
| `/audit-feature [name]` | Audits architecture, integration, duplication, and developer experience, and writes `audit.md`. Changes no code |
| `/evaluate-feature [name]` | Checks a feature against its Definition of Done with an independent evaluator agent. Writes `evaluation.md` with a verdict per criterion, and adds a task for each failed one |
| `/review-ui [layer]` | Reviews layout, CSS, design tokens, and accessibility through the scripts of the project. `/review-ui live` audits the running app in a browser |
| `/review-ux [scope]` | Reviews the experience from the view of a persona: scores ten dimensions and lists the friction points. `/review-ux live` adds an audit of the running app |
| `/review-mobile [scope]` | Reviews a mobile app: detects the stack (React Native/Expo, Flutter, iOS, Android, Capacitor), then checks touch targets, accessibility, performance, security, and the rules of that stack |

---

## Bug Tracking

Bugs are Markdown files in `docs/bugs/`.

| Command | Description |
|---------|-------------|
| `/fix-bug [bug-ID]` | Fixes one bug with its linked feature context, and closes it after you confirm the fix |
| `/fix-feature [name]` | Fixes all open bugs of a feature, by priority. With no name, it works through every open bug of the project |

---

## Reporting

| Command | Description |
|---------|-------------|
| `/token-report` | Reports the token and step use of every session, and names every flagged session |
| `/review-session [session-id]` | Reads the log of a session, not the code. Ranks findings that each quote one step, and applies the ones you pick: a pointer in the project instruction file, a new check, or one rule line. With no id, it reads the current session |

---

## Claude Code Mods

These commands come with the Claude Code plugin, and they need Claude Code 2.1.287 or later. They start no model request. Where no pane draws, they answer as text.

| Command | Description |
|---------|-------------|
| `/feature [name]` | Shows a pane for a feature: the path, the status, the progress, the current phase with its tasks, and the open bugs. With no name, it shows the feature with the newest `**Last Updated:**` stamp in `tasks.md` |
| `/dashboard` | Opens a pane with four views: the project, an epic, a feature, and a bug. A Back button (hotkey `b`) returns to the last view. A button fills the prompt with a Beast Mode command and never sends it |

On any harness, `beast-mode dashboard setup` adds the project to the browser-based [web dashboard](../README.md#web-dashboard).

---

## Plugin Commands

These commands come with a plugin, not with the CLI install.

| Claude Code | dsh | Description |
|-------------|-----|-------------|
| `/beast-mode:install-beast-mode` | `/install-beast-mode` | The guided install: detects the stack, installs the files, creates dev agents, and helps you write the project docs |
| `/beast-mode:upgrade-beast-mode` | `/upgrade-beast-mode` | The guided upgrade, for a workflow that you customized. Otherwise, use `beast-mode upgrade` |

---

## Typical Workflow

For an epic:

```
/suggest-epic              # get ideas
/plan-epic <epic>          # agree the features and the build order
/orca-epic <epic>          # build it in Orca (recommended), or:
/autorun-epic <epic>       # build it from one session
/review-epic <epic>        # check how the features fit, after you work through human-testing.md
```

For a single feature:

```
/plan-feature <name>       # create a plan and approve it
/start-feature <name>      # set up the docs
/proceed                   # build, and test each phase
/update-feature <name>     # save before ending a session
/continue-feature <name>   # resume in a new session
/evaluate-feature <name>   # verify against acceptance criteria
/update-master             # update the big picture
```

To build a planned feature with less input, use `/orca-feature <name>` or `/autorun-feature <name>` in place of `/start-feature` and `/proceed`.

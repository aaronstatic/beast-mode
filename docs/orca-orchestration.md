# Orca Orchestration

Orca orchestration runs Beast Mode work as Orca agent tabs. One fresh tab builds each phase of a feature. A step script decides each step. The tab that you start the command in only does the one action that the script names, then asks the script again.

Three commands make up the feature:

| Command | Does |
|---------|------|
| `/orca-setup` | Writes the `orchestration` settings of the project |
| `/orca-feature <feature-name \| epic/feature>` | Builds one feature, one tab per phase |
| `/orca-epic <epic-name>` | Builds a whole epic on its own branch, one feature after the other or side by side |

> **Status.** The step script has a full test suite over fixtures and temporary git repositories. The live Orca runs are `MANUAL`: no desktop has proven them yet (source facts O1 to O16 of the plan). Run one small feature first.

---

## What you need

1. **The Orca CLI.** The `orca` command must be on `PATH`, or `ORCA_CLI_COMMAND` must name it. The Orca app must run, because the tabs live in it.
2. **A coordinator in an Orca agent tab: a terminal tab or a chat tab.** Start `/orca-feature` or `/orca-epic` in an agent tab of Orca, in a terminal tab or in a chat tab (see "Chat tabs"). Orca wakes that tab when a worker tab reports. A coordinator outside Orca gets no wake, and the run cannot go on.
3. **Git.** The script creates one branch per run and commits on it.
4. **Node 20 or later.** The script is part of the `beast-mode` installer CLI (`beast-mode orca`).
5. **Beast Mode in the project, for each harness that a tab uses.** Each worker tab needs the Beast Mode files of its harness. `/orca-setup` offers only the agents that are installed and on `PATH`, and the agent variants whose harness is installed and whose binary is on `PATH`.
6. **On WSL2, the Orca host.** `beast-mode orca` reads the first 8 KiB of the Orca launcher (`ORCA_CLI_COMMAND`, else `orca-ide` or `orca` on `PATH`) and finds where the Orca CLI runs. A Windows launcher (it runs `orca.exe` or calls `wslpath -w`, or it is in `wsl-managed-cli`) gets the spec path in Windows form: `\\wsl.localhost\<distro>\...`. A Linux launcher (a binary, or a script that runs `node` on `out/cli/index.js` at a Linux path) gets the Linux path as it is. An unknown launcher gets the Windows form. The `--worktree path:` selector of a lane takes the same form. If a start fails because Orca could not read the spec path, the step says so and names `ORCA_CLI_COMMAND`. It never retries the start by itself. Set `BEAST_MODE_ORCA_HOST=linux` or `windows` to override the probe.

---

## `/orca-setup`

Run `/orca-setup` one time per project. A run command stops with `orchestration-missing` until the settings exist.

1. The command runs `beast-mode orca detect`. It finds the Orca CLI, the installed harnesses, and the current settings.
2. It asks which agent runs each stage, how often a commit runs, whether lanes run side by side, and the backstop timer, the status cadence, and the step round cap. The agent variants of `agents` are choices too (see "Agent variants").
3. It suggests custom steps (see "Custom steps").
4. It writes the `orchestration` object of `.beast-mode/orca.json` with `beast-mode orca config --write`. The writer keeps every other key of the file in place, such as the `agents` of the launch settings. It refuses a bad value and leaves the file unchanged.

Commit `.beast-mode/orca.json`, so the team shares the settings.

### The `orchestration` object

```json
{
  "version": 1,
  "agents": { "dsh": { "command": "dsh-personal" } },
  "orchestration": {
    "stages": { "plan": "claude", "implement": "dsh", "verify": "dsh", "review": "claude", "docs": "dsh" },
    "commit": "phase",
    "concurrent": true,
    "backstopSeconds": 600,
    "statusEveryMinutes": 30,
    "stepRoundCap": 3,
    "steps": [
      { "after": "feature", "command": "/review-ux {feature}", "agent": "claude" }
    ]
  }
}
```

| Key | Value | Default | Problem code |
|---|---|---|---|
| `orchestration` | an object | none | `orchestration-not-object` |
| `stages` | an object with only the six keys below | every default | `stages-not-object`, `stage-unknown` |
| `stages.plan` | an agent: `"claude"`, `"dsh"`, `"antigravity"`, `"opencode"`, or a variant that `agents` defines | `"claude"` | `stage-agent` |
| `stages.implement` | an agent | `"dsh"` | `stage-agent` |
| `stages.implementAdvanced` | an agent: it builds each phase that the plan flags advanced (see "The advanced stage") | the `implement` value | `stage-agent` |
| `stages.verify` | an agent | the `implement` value | `stage-agent` |
| `stages.review` | an agent, or `false` (no review) | `"claude"` | `stage-agent` |
| `stages.docs` | an agent | the `implement` value | `stage-agent` |
| `commit` | `"phase"` or `"feature"` | `"phase"` | `commit-value` |
| `concurrent` | `true` or `false` | `true` | `concurrent-value` |
| `steps` | an array of at most 16 lines | `[]` | `steps-not-array`, `steps-too-many` |
| `steps[i]` | an object with exactly `after`, `command`, `agent` | none | `step-not-object`, `step-unknown-key` |
| `steps[i].after` | `"phase"`, `"feature"`, or `"epic"` | none | `step-after` |
| `steps[i].command` | 1 to 200 characters, starts with `/`, one line | none | `step-command` |
| tokens in `command` | see "Custom steps" | none | `step-token` |
| `steps[i].agent` | an agent: `"claude"`, `"dsh"`, `"antigravity"`, `"opencode"`, or a variant that `agents` defines | none | `step-agent` |
| `backstopSeconds` | a whole number of seconds, 60 to 86400: the backstop timer of every wait | `600` | `backstop-value` |
| `statusEveryMinutes` | a whole number of minutes, 1 to 1440: the most often a quiet timer check posts a "still working" line | `30` | `status-every-value` |
| `stepRoundCap` | a whole number of rounds, 1 to 20: the `FAIL` rounds of one step before the run asks `step-fail-cap` | `3` | `step-round-cap-value` |
| any other key in `orchestration` | refused | none | `orchestration-unknown-key` |

- `implementAdvanced`, `verify`, and `docs` follow `implement` when the file names no value. A changed build agent therefore opens no surprise verify tab.
- A stage or a step that names a variant that `agents` does not define answers `stage-agent` or `step-agent`.
- The file rules shared with the launch settings keep their codes: `config-too-large` (64 KiB), `not-json`, `not-object`, `version` (exactly `1`), and for `agents` the codes `agents-not-object`, `agents-too-many`, `agent-name`, `agent-not-object`, `agent-harness`, `agent-env`, `agent-args`, and `agent-command` (see "Agent variants").
- The reader stops at 20 problems. Each problem names a code and a JSON path, such as `$.orchestration.stages.verify`.
- A file with no `orchestration` key is valid. A file with a problem makes `/orca-setup` show the problems and stop. Fix the file, or delete it, and run `/orca-setup` again.

### Agent variants

An agent is a name. The four built-in agents are `claude`, `dsh`, `antigravity`, and `opencode`. Any other key of `agents` is an agent variant: one of the four harnesses with its own command line. A stage and a step line take a built-in id or a variant name.

```json
{
  "version": 1,
  "agents": {
    "dsh": { "command": "dsh-personal" },
    "claude-opus":  { "harness": "claude", "args": ["--model", "opus"] },
    "claude-fable": { "harness": "claude", "args": ["--model", "claude-fable-5-2"] }
  },
  "orchestration": {
    "stages": { "plan": "claude", "implement": "dsh", "implementAdvanced": "claude-opus", "review": "claude-fable" },
    "steps": [ { "after": "feature", "command": "/review-ux {feature}", "agent": "claude-fable" } ]
  }
}
```

The standard phases run on dsh. A phase that the plan flags for an advanced dev agent runs in claude with opus. The review and the step run in claude with fable.

An OpenCode variant sets the model of its tab:

```json
{
  "agents": {
    "opencode-sonnet": { "harness": "opencode", "args": ["--model", "<provider>/<model>"] }
  }
}
```

The tab opens on that model. Its subagents take the `model` line of their agent file, else the tab model. The bare `opencode` TUI has no `--model` flag, so this form relies on the launch rewrite of Orca, which moves a root `--model` into an `OPENCODE_CONFIG_CONTENT` overlay for a verified OpenCode version. Open fact: a variant tab may not reach that rewrite, and no live run has measured it yet.

A `#<variant>` suffix, as in `<provider>/<model>#<variant>`, fails the word rule of `args` (`agent-args`), so a project script in `command` carries it. The script sets the model of the primary agent in `OPENCODE_CONFIG_CONTENT` and starts `opencode`:

```sh
#!/bin/sh
export OPENCODE_CONFIG_CONTENT='{"agent":{"build":{"model":"<provider>/<model>#<variant>"}}}'
exec opencode "$@"
```

With `"opencode-high": { "harness": "opencode", "command": "./scripts/opencode-high" }`, this route needs no rewrite by Orca, and it is the reliable one until a live run proves the `args` form.

| Part of `agents` | Rule | Problem code |
|---|---|---|
| `agents` | an object of at most 32 entries | `agents-not-object`, `agents-too-many` |
| a key | an agent name: a lowercase letter, then up to 31 lowercase letters, digits, and dashes | `agent-name` |
| an entry | an object | `agent-not-object` |
| `harness` | a variant: `"claude"`, `"dsh"`, `"antigravity"`, or `"opencode"`, required. A built-in agent: optional, and equal to its key | `agent-harness` |
| `command` | optional. 1 to 200 characters, words split by one space, each word out of `[A-Za-z0-9._/~:@+,-]`, and `=` only in a word that starts with `-` | `agent-command` |
| `args` | optional. A list of at most 32 words, each by the word rule of `command` | `agent-args` |
| `env` | refused | `agent-env` |
| `surface` | optional. `"orca"` (follow the Orca setting, the default), `"chat"`, or `"terminal"` (see "Chat tabs") | `agent-surface`: another value, or `"chat"` with a command line (`command`, or an `args` word) |
| `model` | optional. 1 to 128 characters of `[A-Za-z0-9._/:@+-]`, the first a letter or a digit | `agent-model`: another shape, a dsh agent with `surface: "terminal"`, or a command line |
| `effort` | optional. 1 to 32 characters of `[a-z0-9-]`, the first a letter | `agent-effort`: another shape, or no `model` (`--effort requires --model`) |

- The launch command of an agent is its `command`, else the binary of its harness (`claude`, `dsh`, `agy`, or `opencode`), then the words of `args`, joined by one space. It holds at most 200 characters, else `agent-command` names the entry.
- An agent with no `command` and no word in `args` starts on the agent path: `worker-start --agent <harness>`, or on the launch path when its `surface` is `chat` or `terminal` (see "Chat tabs"). Any other agent starts on the command path with its launch command (see "Project agent commands").
- A variant takes nothing from the entry of its built-in agent. `{ "harness": "dsh", "args": ["--fast"] }` runs `dsh --fast`, also when `agents.dsh.command` names a wrapper.
- A tab of a variant follows the rules of its harness: the Enter loop of dsh, the subagent wait and the mail read of dsh, Antigravity, and OpenCode, and the Beast Mode files of that harness. The run record holds the agent name and the harness of each tab, so a resumed run knows the harness after a variant leaves `agents`.
- The word rule keeps a `KEY=value` prefix out: `--model=opus` is one flag word, and `FOO=1 claude` is refused.
- `/orca-setup` offers a variant when Beast Mode is installed for its harness and the first word of its launch command is on `PATH`. It asks no question that edits `agents`.
- The Orca panel and the web app hold the same agent rules (`orca/src/launch/rules.ts`), so the `agents` of a file are valid in all of them or in none. They keep the three keys `surface`, `model`, and `effort`, and they check none of them: only the installer checks those keys (`checkLaunchKeys()`, a second pass after the shared rules). A `commands` entry of the launch settings may name a variant too.

### The advanced stage

`stages.implementAdvanced` builds each phase that the plan flags for an advanced dev agent, and the fix tabs of that phase. The solution architect writes the line `**Agent tier: ADVANCED**` in the section of such a phase of `implementation.md`. A phase section runs from its `## Phase <n>` or `### Phase <n>` heading to the next heading of the same level or a higher one. A line in it that matches `agent tier: advanced`, with or without bold marks, flags the phase. With no value, `implementAdvanced` is the `implement` value, so a plan with flags still builds every phase on one agent.

- `verify` and `docs` follow `implement`, not `implementAdvanced`.
- A verify tab opens when the verify agent differs from the agent that built the phase. With `verify` at its default, an advanced phase gets a verify tab of the `implement` agent, and a standard phase verifies itself. With `verify` equal to `implementAdvanced`, an advanced phase verifies itself, and a standard phase gets the verify tab.
- The review runs in the last phase tab when the review agent equals the agent of that tab: `implementAdvanced` for a last phase that the plan flags advanced.
- The review fixes and the inbox tab run on `implement`.

---

## The stage order and where each stage runs

**One feature:**

1. The plan tab, when the feature has no plan.
2. Each phase: the phase tab, the verify and fix tabs (only for a split verify), the phase steps, and the phase commit.
3. The cross-phase review.
4. The feature steps, then the inbox tab when an inbox line is open.
5. The docs tab, then the summary.

**One epic:**

1. The epic branch.
2. For each Build Order item, each feature through the feature order. A lane then writes its feature docs, commits the feature end, and merges.
3. The epic steps, then the epic docs tab.
4. The summary, with no epic commit.

| Stage | Agent | Work |
|---|---|---|
| `plan` | `stages.plan` | `/plan-feature`, then `/start-feature`. The plan tab sends each question of the plan interview to the coordinator as a `question` message, as the other stages do, so you answer every question in the coordinator tab. The coordinator answers it with `reply`, and the plan tab waits for each reply |
| `phase` | `stages.implement`, or `stages.implementAdvanced` for a phase that the plan flags advanced | One phase, by `.beast-mode/phase-handoff.md`. The phase tab is itself an orchestrator: it splits the phase into task groups and delegates each group to a project agent |
| `verify` | `stages.verify`, only when it differs from the agent of the phase | The verification brief of the phase, then a verdict file |
| `fix` | the agent of the phase | The evidence of a `FAIL` verdict as the fix brief |
| `review` | `stages.review`, only when it differs from the agent of the last phase | `/review-feature`, findings only |
| `review-fix` | `stages.implement` | The open findings, fixed by group, with one verifier |
| `inbox` | `stages.implement` | The open lines of `inbox.md` |
| `step` | the `agent` of the step | One custom command, then a verdict file |
| `docs` | `stages.docs` | `/update-feature`, `/update-epic`, and `/update-master`. In an epic lane: `/update-feature` only |
| `epic-docs` | `stages.docs` | `/update-epic <epic>`, then `/update-master` |

- When `verify` equals the agent of the phase, the phase tab verifies the phase itself. When they differ, a verify tab of the other agent checks the phase and writes the verdict (`PASS`, `FAIL`, or `BLOCKED`, the evidence, and a last `Demo:` line).
- A `FAIL` starts a fix tab, then a new verify tab. One phase gets at most three fix rounds. After the fourth `FAIL`, the run asks: stop, or one more round.
- A phase commits only after a `PASS`. A phase tab of the same agent that writes no verdict still commits. Only a `FAIL` or a `BLOCKED` verdict holds the commit back.
- When `review` equals the agent of the last phase, the review runs in the last phase tab. When it differs, a review tab and a review-fix tab run, then the review commit. `"review": false` runs no review.

---

## The cadence

`commit` sets when the script commits.

- **`phase`** (default). One commit after each phase, plus one commit for the review fixes. The subjects are `feat: <path> phase <n>` and `fix: <path> cross-phase review`.
- **`feature`**. `/orca-feature` makes no commit. The run ends with the changes uncommitted, and the summary lists them. In `/orca-epic`, a lane still commits once at its feature end, `feat: <epic>/<feature>`, because the merge needs a commit.

The script commits only through the cadence. It stages every change except the helper files under `.beast-mode/briefs/`.

---

## Branches and merges

| Run | Branch | From | Commits | Merge |
|---|---|---|---|---|
| `/orca-feature` | `feat/<epic>/<feature>` or `feat/<feature>` | the default branch | by the cadence | none |
| `/orca-epic` | `epic/<epic>` | the default branch | one `docs:` commit per merged feature that adds human tests | receives every lane |
| a lane, built one after the other | `feat/<epic>/<feature>` | `epic/<epic>` | as `/orca-feature`, plus the feature end | `--no-ff` into `epic/<epic>` |
| a lane, built side by side | the branch that Orca names for the child worktree | `epic/<epic>` | as above, inside the worktree | `--no-ff` into `epic/<epic>`, then the worktree goes away |

- The merge subject is `Merge <epic>/<feature> into epic/<epic>`. The human test commit is `docs: <epic>/<feature> human testing`.
- The default branch is the target of `origin/HEAD`, else `main`, else `master`. With none of them, the run stops `no-default-branch`.
- **A foreign branch.** A run that starts on a branch of its own work, or on a `feat/<epic>/<feature>` branch that `epic/<epic>` does not hold, stops `branch-foreign`.
- **A dirty tree.** A start with uncommitted changes asks first: go on with them, or stop.
- **A merge conflict.** The script aborts the merge, stops `merge-conflict`, and names the files. You resolve the conflict by hand.
- Each lane branch carries git config keys (`beast-mode-base`, `beast-mode-epic`, `beast-mode-feature`, `beast-mode-merged`). They tell a later run which lane is merged.
- The feature branches stay after the merge, for you to delete.
- `/orca-epic` adds each feature with human tests to `human-testing.md` of the epic as the lane merges, and it adds the demo line of each slice.

---

## Concurrency and the Build Order rule

`/orca-epic` reads the numbered items of the `## Build Order / Dependencies` section of `epic-overview.md`.

- One numbered item is one group. The bold names in the item are the features of the group.
- The groups run in order. The features of one group build at the same time when `concurrent` is `true` and the group holds two or more features left to build.
- Each side-by-side feature builds in its own child worktree, on its own branch from `epic/<epic>`. The conductor merges every lane of a group into `epic/<epic>` and removes its worktree before the next group starts.
- `/plan-epic` writes the Build Order in this form, and `/update-epic` keeps it. Put the features that need nothing from each other in one item.
- A feature folder that no item names, or a name in two items, stops the run with `build-order`. Fix `epic-overview.md` and run again.
- A feature built outside the run, with its tasks at 100 percent and no branch, leaves the run list.

A group builds one feature after the other, in the main workspace, in these cases:

- `concurrent` is `false`.
- The group holds one feature.
- Orca refuses to create a worktree. The run then stops `lane-worktree-refused`, and the fix line names the command that clears the mark. The marked lane builds in the main workspace, and its whole group builds in sequence. The mark stays until you delete the lane record.

A side-by-side lane needs `.beast-mode/phase-handoff.md` committed on `epic/<epic>`, because the worktree holds only committed files. A project that does not commit `.beast-mode/` stops `beast-mode-uncommitted`. Commit the directory (the briefs folder stays out), or set `"concurrent": false`.

---

## Custom steps and tokens

A **step** is one command that a worker tab runs at a point of the run. The tab writes a verdict file. A line of `steps` holds three parts:

| Part | Rule |
|---|---|
| `after` | `phase`, `feature`, or `epic` |
| `command` | Starts with `/`, one line, 1 to 200 characters. May hold tokens |
| `agent` | `claude`, `dsh`, `antigravity`, `opencode`, or a variant that `agents` defines |

| Token | Valid after |
|---|---|
| `{feature}` | `phase`, `feature` |
| `{phase}` | `phase` |
| `{epic}` | `epic` |

Example: `{ "after": "feature", "command": "/review-ux {feature}", "agent": "claude" }`.

- A phase step runs after the verify gate and before the phase commit. A feature step runs after the review commit and before the inbox. An epic step runs after the last lane merge and before the epic docs tab. A step with `after: "epic"` runs only in `/orca-epic`.
- The tab writes a verdict file. A `PASS` verdict closes the step. A `FAIL` or a `BLOCKED` verdict asks you: stop, or go on (the step is recorded `overridden`).
- A step that has run is not run again. A start of new work for a phase clears the step marks of that phase, so its steps run again. A start of a phase, review, review-fix, or inbox tab clears the feature step marks, so a feature step runs again after new work, such as an inbox tab that fixes its findings.
- The run record counts the `FAIL` rounds of each step (`stepRounds`, beside the marks). The count survives the starts that clear the marks. A `PASS` starts it again, and a new Phase n tab starts it again for the steps of Phase n. When a step fails its `stepRoundCap`th round (3 by default), the run asks `step-fail-cap` instead: accept the result (recommended: the step is recorded `overridden-final`, no later start clears it, and the run goes on to the inbox, the docs, and the commit), one more round (recorded `overridden`, so the step runs again after the next new work and the question comes back if it fails), or stop.
- `/orca-setup` suggests steps from the current lines, the project skills, the lines that you added to an edited autorun skill, and the Beast Mode review commands.

---

## Project agent commands

The `agents` object of `.beast-mode/orca.json` is shared with the launch settings of the Orca panel. A launch command there changes how a tab starts (see "Agent variants"):

```json
{ "version": 1, "agents": { "dsh": { "command": "dsh-personal" } } }
```

- An agent with a launch command (a `command`, an `args` word, or both) starts a terminal with that command, waits until it is ready, and attaches the worker to it. With `agents.dsh.command` set, this is how a dsh profile reaches the tab of the `dsh` agent. A variant with `args` reaches its tab the same way, for example `claude --model opus`.
- The `antigravity` agent is the Google Antigravity CLI. Its binary is `agy`, so `/orca-setup` looks for `agy` on PATH, and Orca starts it with `--agent antigravity`. Install the harness with `beast-mode install antigravity` (it renders into `.agent/`).
- The `dsh` agent with no launch command starts on the agent path, and Orca starts its own `dsh-tui` there. So `/orca-setup` looks for `dsh-tui` on PATH. The official DeepSeek install (`npm install -g @deepseek-ai/dsh`) gives only `dsh`, and it ships no terminal app: its shipped profiles are `web`, `headless`, `sdk`, `sdk-minimal`, and `acp`, and `dsh tui` boots a profile named `tui` only when you made one. Orca releases with #55332 count a host with only `dsh` as one with dsh, for its chat, but a terminal tab still needs `dsh-tui`. With only `dsh` on PATH, `/orca-setup` shows a hint: install the launcher (`npm install -g @deepseek-harness-tui/dsh-tui`), or set `agents.dsh.command` to a launcher of your own that boots a dsh terminal profile with the Beast Mode bundle. Orca's Chat mode for dsh (`dsh --profile acp`) needs only `dsh`, and the orca commands run chat tabs too (see "Chat tabs"), so a dsh agent without `dsh-tui` works as a chat. A dsh variant with no `command` and no `args` follows the same rule.
- The `opencode` agent is the OpenCode CLI. Its binary is `opencode`, the same as its id, so `/orca-setup` looks for `opencode` on PATH. Install the harness with `beast-mode install opencode` (it renders into `.opencode/`), or with the OpenCode install skill `opencode/skills/install-beast-mode/SKILL.md`.
- `/orca-setup` asks no question about commands. Edit `agents` by hand, or edit the `command` of a built-in agent in the launch settings.
- A start result `ready-unconfirmed` means that Orca did not confirm the ready state. It is not a fault, and the run goes on.
- A failed start leaves its terminal open. Close it in Orca.
- Each first start gives the Orca Task a short title (`--task-title`), and Orca shows it as the tab title, for example `[WRK] nebula-light: Phase 2 implement`, `[WRK] nebula-light: review fixes`, or `[WRK] map-view: epic docs`. Every worker title starts with the `[WRK] ` prefix (`WORKER_TAB_PREFIX` in `spec.js`). The feature name comes next, so the tabs of one run sort together, and the title has at most 60 characters. Orca opens the worker tab of the agent path with the fixed title `worker-<taskId>`, and that title protects a terminal tab from the Task title. So after every good start that has a terminal handle, the step runs `terminal rename` with the same title, and the result holds `tabTitled: true` or `false`. A failed rename never fails the start. On the command path, the rename runs after the Enter loop of a dsh tab, so it never delays the prompt. A retry opens a new tab, and the step renames it too. A start with no terminal handle runs no rename. The rename does not change the agent status of the worker. A chat worker gets no `terminal rename`: Orca names a worker chat from the Task title (`--task-title`), so the title above is the only title step of a chat worker.
- The fresh `next` call titles the tab of the coordinator itself, `[PRT] orca feature <path>` or `[PRT] orca epic <epic>` (`CONDUCTOR_TAB_PREFIX`). A terminal coordinator gets `terminal rename` on `ORCA_TERMINAL_HANDLE`, and a chat coordinator gets `chat rename --name <title>` (with no `--session`, so Orca renames the chat that calls). It runs only on a `--fresh` call while Orca runs, and the action then holds `conductorTabTitled: true` or `false`. A failed rename never changes the action.
- Orca does not own a terminal that the project command opened, so it leaves the tab open after `worker-release`. The `close` step (and the `merge` step of a lane) closes that terminal with `terminal close --terminal <handle>`, only when the run record shows that the start opened it. A start, a retry, and an agent-path tab never close a terminal, and no step runs a terminal verb on a chat. When the close fails, or when Orca refuses to release the dispatch (the worker can still run), the step stays good, closes no terminal, names the tab, and says that the tab stays open for you to close in Orca.
- Orca releases only a settled worker. A tab that `close --discard` drops before it reported (a stalled tab, or a tab whose turn ended on an error) gets the refusal `dispatch_inactive`, and before fix 10 it stayed a live worker with an open terminal and a mailbox: a "continue" typed into it, or its old resume mail, started it again beside the new tab of the same work, on the same tree. So `close --discard` now runs `orchestration worker-stop --dispatch <id>` for each dispatch that Orca refused as not settled. The stop fences the dispatch and stops its agent terminal and its helpers, and the step closes an own terminal that Orca does not close. A plain `close` never stops a tab, and a gone dispatch gets no stop. A failed stop never fails the close: the say line ends "Its tab can still work: stop it in Orca before a new tab of the same work starts."

A dsh terminal tab refuses Enter until its session opens, and it keeps the prompt as a draft. Orca presses Enter only one time. So after each good start of a dsh terminal tab (the `dsh` agent or a variant on the dsh harness), with or without a launch command, `start` reads the tab and presses Enter every 2 seconds until the turn starts. It stops after 45 seconds, and it presses nothing while the tab waits on a person. A Claude Code tab and an Antigravity tab get no extra Enter: Orca watches the turn start of both, and an Antigravity tab submits the prompt Orca types (measured on agy 1.5.18 with Orca 1.4.265). Whether an OpenCode tab needs an extra Enter is not yet measured (task 4.6 of the opencode-support feature). Orca does not watch the turn start of an opencode tab, so a start receipt can read `ready` with no proof. The start result names `submit`: `confirmed` or `unconfirmed`. `unconfirmed` is not a fault. When the prompt is still a draft in the tab, press Enter there yourself. A chat worker runs no Enter loop (fix 1): its task arrives as a turn, and `submit` comes from the state of the start receipt.

A dsh tab that starts a subagent ends its turn at once. dsh brings the result in as a new turn later, often after 15 minutes or more, and Orca reports the turn end as an escalation. So before `next` sends the resume text to an idle dsh tab with open work, it reads the file times of the session folders of that workspace in the dsh home. When a subagent session of the tab wrote in the last 10 minutes, `next` gives `wait`, sends nothing, and counts no escalation. The session of the tab, an older session, and the session of a coordinator on dsh never count. The dsh home is the first `DSH_HOME=` line of the script that the launch command of the tab names on PATH, for example `export DSH_HOME="$HOME/.dsh-personal"`, else the `DSH_HOME` of the environment, else `~/.dsh`. The launch command of the tab is the command that the tab ran, else the launch command of its agent (none on the agent path), else, for an agent that the settings no longer define, the launch command of `agents.dsh`. The launch rules refuse an `env` key in an agent entry (`agent-env`), so set the home in that script. A dsh chat worker runs the `dsh` binary that Orca starts in its ACP mode, never the wrapper of `agents.dsh.command`, so the read takes the chat homes instead (see "Chat tabs"): the `DSH_HOME` of the dsh agent settings of Orca, the `DSH_HOME` of the environment, and `~/.dsh`, each counted once. When a dsh tab stays idle and no subagent runs, say "resume" to the coordinator.

Orca #55332 adds native dsh status hooks. With them, Orca keeps a dsh tab `working` while its subagents run (`SubagentStart` and `SubagentStop`), holds back the turn end, and `worker-show` names the tab as `waiting on its background task`. `next` reads that text as busy, so the run waits for the wake that Orca sends when the last subagent stops. The session read above stays as the fallback, for three cases: Orca installs its hooks only into the dsh home of its own process (`DSH_HOME`, else `~/.dsh`), so a wrapper home such as `~/.dsh-personal` gets none (a dsh chat gets no wrapper at all, and a dsh chat gets no background wake from Orca, so for a dsh chat the session read is required, not a fallback: it reads the chat homes); Orca drops the subagents of a tab at a compact; and Orca stops counting a subagent after 45 quiet minutes. Orca's longer retry of a held dsh prompt (4 minutes) skips orchestration sends, so the Enter loop above stays too.

An Antigravity tab delegates the same way: `invoke_subagent` returns at once, the tab ends its turn, and the result comes back as a message. Orca 1.4.265 keeps such a tab `working` while it waits, so the run usually just waits. When Orca does show an idle Antigravity tab with open work, `next` reads the Antigravity data folder (`$ANTIGRAVITY_APP_DATA_DIR`, else `~/.gemini/antigravity-cli`) before it sends the resume text: the conversation of the tab is the entry of its worktree in `cache/last_conversations.json` that started after the tab, and its subagents are the files of `brain/<conversation>/.system_generated/subagents/`. When a subagent log of the tab wrote in the last 10 minutes, `next` gives `wait`. The conversation of a coordinator on Antigravity (`ANTIGRAVITY_CONVERSATION_ID`) never counts as the tab. An Antigravity tab with mail that Orca never delivered gets the resume text with a mail line, as a dsh tab does.

An OpenCode tab waits the same way. When Orca shows an idle or quiet OpenCode tab with open work, and its own subagent counts (it is busy now, with a write in the last 60 minutes, or it wrote in the last 10 minutes), `next` gives `wait` with `opencode:` detail lines, and sends no resume text. The fact reads the OpenCode store read-only: `$OPENCODE_DB`, else `${XDG_DATA_HOME:-~/.local/share}/opencode/opencode.db`. A build of some OpenCode release channels names its store `opencode-<channel>.db`: set `OPENCODE_DB` to that file. The session of the tab is the one that started after the tab in its worktree, and its subagents are the child sessions of that session. A busy flag counts only while the subagent wrote in the last 60 minutes, so a stale flag from a crashed process cannot hold the run. The read needs Node.js 22.13 or later for `node:sqlite`. Any fault, a missing store, or an older Node.js gives "not active" with one detail line, so the run keeps the resume send. An OpenCode tab with mail that Orca never delivered gets the resume text with a mail line, as a dsh tab does.

---

## Chat tabs

An Orca agent tab is a terminal or a chat. Both roles of a run work in either one: the coordinator tab that you start `/orca-feature` or `/orca-epic` in, and each worker tab.

### The four tab kinds

`beast-mode orca` reads the kind of the tab that calls it from two variables of Orca:

| Kind | Environment | Result |
|---|---|---|
| terminal | `ORCA_TERMINAL_HANDLE` set, and it does not start with `structworker_` | The run goes on. The fresh call titles the tab with `terminal rename` |
| chat | `ORCA_AGENT_SESSION_ID` set, and no terminal handle | The run goes on. The fresh call titles the tab with `chat rename --name` |
| chat worker | `ORCA_TERMINAL_HANDLE` starts with `structworker_` | The run stops `worker-tab`: the tab is a worker of an Orca run, and a run started there would nest inside a worker. Open your own agent tab, a terminal tab or a chat tab, and run the command there |
| none | neither variable | The run stops `not-orca-tab`, and the text names both kinds |

A chat worker carries both variables, so the check for it comes first. No step passes a caller handle or `--from`: from a chat, the Orca CLI finds the caller from the session.

### The surface of a worker tab

The surface is `chat` or `terminal`. The run decides it in this order:

1. **A command line forces a terminal.** An agent with a `command` or an `args` word starts a terminal with that command line, on the command path (see "Project agent commands"). `"surface": "chat"` with a command line is refused (`agent-surface`).
2. **`agents.<id>.surface`.** `"chat"` or `"terminal"` forces the surface. A forced surface starts on the launch path: `agent launch --surface <surface>`, then `worker-start --terminal <address>` on the tab that opened. The record holds `path: launch` and the `surface`, and the start result names both.
3. **The Orca setting.** With `surface` at `"orca"` (the default) or absent, Orca picks the surface of its own setting (Settings, Agents: Chat or CLI for each agent). The run starts on the agent path (`worker-start --agent <harness>`) and reads the surface from the receipt and from `worker-show`. A chat tab has the address `structworker_...` or `orca_session_id:...`.

`beast-mode orca detect` reports each agent's `surface` (`chat`, `terminal`, or `unknown`) and `surfaceFrom`: `command`, `orca.json`, `orca-setting`, or `unknown`. It reads the Orca setting read-only from the Orca user data (`profile-state.db` through `node:sqlite`, else `orca-data.json`), and it reports `orcaSettings.state` as `read`, `none`, `no-sqlite`, or `unreadable`. A read that fails never fails `detect`: the surface reads `unknown`, and the run learns it from Orca at the first start. A worker's surface is read again from Orca on each `next`, and the record value only helps a run whose read failed.

```json
{
  "version": 1,
  "agents": {
    "claude": { "surface": "chat" },
    "dsh": { "command": "dsh-personal" },
    "dsh-chat": { "harness": "dsh", "surface": "chat" }
  }
}
```

Here the Claude phases open as chat tabs, the dsh phases open as terminals through the `dsh-personal` wrapper, and the `dsh-chat` variant opens dsh as a chat.

### The fallback and the forced chat

- **The fallback to a terminal.** When Orca opens another surface than the one that the run asked for (an `agent launch` that answers a terminal for a chat), the record holds the surface that really opened, and the result names the fallback (`fellBack`). The run treats the tab as that terminal, so its release closes the terminal.
- **A forced chat stays open.** A chat that the launch path opened and `worker-start --terminal` adopted holds no worker resource of Orca, so `worker-release` answers `retained`, and no CLI closes a chat. The `close` step then says that the chat tab stays open, and the result holds `chatClosed: false`. Close that tab in Orca. A chat worker that Orca made itself (the agent path) is released and retired by Orca. A forced terminal is a terminal that `close` closes (fix 3).
- A forced surface that Orca cannot open fails the start like any start: stop or clear when Orca named no Task, retry or stop when it named one, and `start-unknown` for a launch past its time limit or one that Orca lost.

### The dsh chat setup

Orca's Chat mode for dsh runs `dsh --profile acp`, and it needs only the official `dsh` (no `dsh-tui`). The Beast Mode skills reach a dsh chat through the `acp` profile, so add the bundle to it:

```sh
dsh plugin --profile acp add github:aaronstatic/beast-mode
```

- **The chat homes.** A dsh chat writes its session, and the sessions of its subagents, under `<chat home>/sessions/<project key>/`. The chat homes are the `DSH_HOME` of the dsh agent settings of Orca, the `DSH_HOME` of the environment, and `~/.dsh`, with a repeated folder counted once.
- **A wrapper home does not apply.** Orca starts a chat with the `dsh` binary, never with the wrapper of `agents.dsh.command`. A `DSH_HOME` that only the wrapper script sets is not a chat home, and the bundle that you add through the wrapper profile does not reach a chat.
- **`detect` reports it.** `dshChat` holds the chat homes with the state of the bundle in each (`present`, `no-profile`, `no-bundle`, or `unreadable`), `ready`, and a `hint` when no chat home holds the bundle. The hint names the short form `add beast-mode`, which fails, because the package is not on the npm registry. Use the command above. `/orca-setup` shows that hint when a dsh agent is a chat, or when only the official `dsh` is on PATH.
- **No background wake.** A dsh chat gets no wake from Orca while its subagent runs, so the child-activity read (fix 2) is required for a dsh chat: it reads the chat homes. A dsh chat worker therefore waits the way an idle dsh terminal tab does.

### `model` and `effort`

A variant sets the model of its tab with `model`, and the effort level with `effort`:

```json
{
  "version": 1,
  "agents": {
    "claude-opus": { "harness": "claude", "model": "opus", "effort": "high" }
  }
}
```

- The step passes both values to `worker-start --agent` (the agent path) and to `agent launch` (the launch path). It never passes them to a `worker-start --terminal`, to a retry (Orca carries the model over), or to `terminal create`.
- `model` is refused for an agent with a command line: put the model in the command line. `effort` needs `model`. See "Agent variants" for the shape and the codes.
- **dsh takes a model in a chat only** (Orca 1.4.290 or later, Orca #55852 and #56891). A dsh chat sets the model and the effort over ACP (`session/set_config_option`), and `dsh-tui` has no model flag. So `model` is refused for a dsh agent with `surface: "terminal"`. Give a dsh agent with a model `surface: "chat"`, or leave `surface` out and set dsh to Chat in Orca: Orca refuses the start when its setting opens a terminal, and `/orca-setup` shows a hint for that case. The model is a value of the `acp` profile catalog, `provider/model` or a unique bare id, for example `"dsh-max": { "harness": "dsh", "surface": "chat", "model": "qwen-token-plan/qwen4-max", "effort": "high" }`. Run `orca agent models --agent dsh` to list them. A model that a dsh profile adds (an `llm-pi-ai` provider) must be in the patch layer of the `acp` profile, `~/.dsh/profiles/acp/cordis.patch.yml`. A dsh terminal still pins its model through a command line: a wrapper that passes `--patch <overlay>`.
- The check proves the shape only. Orca checks the model and the effort against its own catalog at the start, and a refusal names the agent and the `model` key to change. The run never retries such a start by itself.
- An OpenCode model in a new lane makes the worktree first, because Orca refuses an OpenCode model in a new worktree.
- **A known limit.** The `model` shape refuses `#`, so an OpenCode `provider/model#variant` value is refused. A project script in `command` stays the way to give a tab a model with a `#variant` (see "Agent variants").

### What each workaround does for a chat

The run holds workarounds for known Orca behavior, each marked `fix <n>` in the code. This table says what each one does for a terminal tab, a chat worker, and a chat coordinator.

| Fix | Terminal tab | Chat worker | Chat coordinator |
|---|---|---|---|
| fix 1, the dsh Enter loop | presses Enter until the turn starts | off: the task arrives as a turn, and `submit` comes from the receipt state | none |
| fix 2, the child-activity wait | an idle dsh, Antigravity, or OpenCode tab with a writing subagent waits | kept as the fallback. Required for dsh: a dsh chat gets no background wake. A dsh chat reads the chat homes | none |
| fix 3, the own-terminal close | closes the terminal of a command-path start after its release | never on a chat. A forced terminal is closed. A forced chat stays open | none |
| fix 5 and fix 6, the titles | `--task-title`, then `terminal rename` | `--task-title` only: Orca names a worker chat from the Task title | `chat rename --name` |
| fix 7, undelivered mail and lost wakes | the resume send names stuck mail, and the run mailbox read finds a lost wake | kept | kept |
| fix 8, the stale turn | a quiet `working` tab gets the resume text | kept | none |
| fix 9 and fix 13, open questions | the `question` action | kept: the payload names the dispatch | kept |
| fix 10, `worker-stop` on a discard | stops an unsettled tab | kept: it stops the chat worker | none |
| fix 14, the timer early end | ends early on run mail that Orca holds while a background command runs (stablyai/orca#50863) | none | kept. A chat coordinator holds no wake card for its background command, so a wake can come before the timer ends |

The #50863 hold is a fact about a terminal coordinator only. The live behavior of a chat coordinator is `MANUAL`, like the other live Orca runs.

---

## The steps and the actions of `beast-mode orca`

You never run these steps by hand in a normal run. The commands run them. They are here for debugging.

Every step prints one JSON object with `"schema": 1` and nothing else. Every decided outcome exits 0, a refusal included. A usage error exits 2, and an internal error exits 1.

| Step | Does |
|---|---|
| `next` | Reads the docs, git, the run record, and the Orca state. Prints the next action. Writes nothing |
| `branch` | Creates or switches to the run branch, and writes the config keys |
| `start` | Writes the spec of a stage and starts its tab |
| `close` | Releases a tab and records its end. `--discard` stops a tab that Orca did not release as not settled (fix 10) |
| `commit` | Stages and commits by the cadence |
| `merge` | Merges a lane into the epic branch and removes its worktree |
| `send` | Sends a worker a message: open tasks, a resume, a report request, or a missing verdict |
| `reply` | Answers a question of a worker |
| `note` | Writes a user message to the inbox, or sends it to the running tab. A tab that has ended its work (Orca reads its worker settled) gets no send, so no follow-up dispatch starts behind an ask or a close |
| `timer` | Waits up to `--seconds <n>` as the backstop timer of a `wait`. It reads the run mail every 30 seconds, and it ends early on new mail that Orca has not delivered. Writes nothing |
| `detect` | Reads the machine and the settings for `/orca-setup` |
| `config` | Prints the settings. With `--write <file>`, writes the `orchestration` object |

Every step takes `--project <dir>` and `--plugin-root <dir>`.

A `start` action names its `path`: `agent` (`worker-start --agent`), `command` (a terminal that the project command opens), or `launch` (`agent launch --surface`, for an agent with `surface` `chat` or `terminal`). A `start` action on the launch path also names the `surface` it asks for: `chat` or `terminal`. The start result and the record name the surface of the tab that opened.

`next` answers with one action:

| Action | The coordinator does |
|---|---|
| `branch`, `start`, `send`, `commit`, `merge` | Runs the `run` line, then calls `next` |
| `close` | Prints the slice block, runs the `run` line, then calls `next` |
| `wait` | Starts the `timer` of the action in the background, and ends its turn. Orca wakes it when a worker reports. When the timer ends first, it calls `next --wake timer` |
| `ask` | Asks you with a select box (the tool to ask the user to choose), the recommended option first and marked (Recommended), and runs the line of the option that you pick. Wakes queue while the box is open, and Orca types them in after your answer. A harness with no such tool gets one plain chat message with numbered options |
| `question` | A tab asked a question that has no answer yet. Asks it with the same select box, keeps the tag of the tab at its start, and sends your answer with `reply` |
| `stop` | Shows the reason, the detail lines, and the fix, and ends the run |
| `done` | Prints the summary, and ends the run |

The coordinator never composes a command. It runs a line that the script gives it. It starts no tab of its own, and it uses no git command.

A step refuses with `"ok": false` and a `code`. These refusals guard the tab and the record:

- `start`, `commit`, and `merge` refuse `tab-active` while a tab of the work still runs. A refused `merge` releases no tab.
- `record-unreadable`: the run record exists and cannot be read or parsed. A step never reads it as absent.
- `record-unwritable`: the run record cannot be written after a good start. The step exits 1. The result names the dispatch, the Task, and the agent. The coordinator ends the run, and you check Orca for the tab.

### The run summary

The `done` action prints the summary. Each phase line ends with the verify result, for example `verified PASS after 2 fix rounds`. A `Steps:` block lists the result of each custom step, and a step recorded `overridden` comes first. A step accepted at its round cap reads `overridden after <n> rounds`. The epic summary holds the same `Steps:` block, and a `Verify:` block with one line for each phase.

### Your messages during a run

Type a fault, a change, or guidance at any point of a run. The coordinator writes one line to `inbox.md` (or sends the text to the running tab) and answers `Noted, handled after this phase.` It never interrupts a tab. A question gets a short answer and no line. A request to stop calls `next --stop`: the run stops at the next safe point. A medium or a large change becomes a question or a stop, by `.beast-mode/phase-handoff.md`.

---

## Resume

The docs, git, and the Orca state are the state of record. The run record under `.beast-mode/briefs/` is a helper that names the active tab. An absent record costs at most one repeated stage. A record that exists and cannot be read or parsed stops the run (`record-unreadable`). It never reads as absent, because a new start would open a second tab on the same work.

- When the run ends, or the coordinator tab closes, run the same command again: `/orca-feature <path>` or `/orca-epic <epic>`. The script reads the real state and goes on.
- A resume reads the surface of each active tab again from Orca (`worker-show`). The `surface` of the run record only helps when that read fails, so a changed Orca setting or a lost record never leaves the run with a wrong tab kind.
- While a tab of the run still works, a second run stops `tab-still-runs` and names the tab. Wait for that tab, then run the command again.
- A tab that Orca lost gives a question: open a new tab for the work, or stop.
- A failed start gives a question: retry, or stop. After three failed starts of one chain, the run stops `circuit-broken`.
- A start with an unknown result gives the question `start-unknown`: stop (recommended), or clear. The start timed out, or the record write failed after a good start, so a tab can be open. Check Orca for a new tab of the work first. The run offers no retry, because a retry can open a second tab.
- A worker that sends more than one escalation gets a stop or a new tab, by the proof in the docs. When its open items dropped since the last resume text, the count starts again, so a worker that makes progress gets the resume text again.
- A deleted run record loses the guard against a second tab that still works. Check Orca for open tabs before you run again. Move an unreadable record away only after that check.

---

## What the run never does

- No push, pull, fetch, rebase, reset, stash, clean, or tag. No branch deletion.
- No `--force` and no `--no-verify`.
- No merge into the default branch, and no commit on it.
- No change to a shared or production environment.
- No git command by the coordinator. The script owns every git call. A static test pins the verbs `push`, `pull`, `fetch`, `rebase`, `reset`, `stash`, `clean`, and `tag`, the delete flags, `--force`, `--no-verify`, and `shell: true`. A runtime test checks every argument of every git and Orca call. The static list does not hold `checkout` of a path.
- No other Beast Mode command by the coordinator. The tabs run them.
- No wait loop. The end of the coordinator turn is the wait, and the one background command is the backstop timer.
- No call from an autorun flow. `/autorun-feature` and `/autorun-epic` do not call these commands.

You push the branch and open the pull request yourself.

---

See also: [Command Reference](command-reference.md), [Multi-harness guide](multi-harness.md), and the command bodies in `templates/skills/orca-setup/SKILL.md`, `templates/skills/orca-feature/SKILL.md`, and `templates/skills/orca-epic/SKILL.md`.

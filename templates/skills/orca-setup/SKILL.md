---
name: orca-setup
description: "Set up the orchestration settings of /orca-feature and /orca-epic: which agent plans, builds, verifies, reviews, and writes the docs, how often a commit runs, and whether lanes run side by side. Writes .beast-mode/orca.json. Usage: /orca-setup"
user-invocable: true
---

You have been asked to set up the orchestration settings of this project. The settings tell `/orca-feature` and `/orca-epic` which agent runs each stage. You find out what the machine can run, ask a few questions, and write the `orchestration` object of `.beast-mode/orca.json`.

- `beast-mode orca detect` reads the machine and the settings file. It prints one JSON object.
- `beast-mode orca config --write <file>` writes the answers. The writer owns the file, keeps every other key, and refuses a bad value.

You change no other file. You start no Orca tab, and you run no other Orca command. Run every command from the project root.

---

## Harness

This command runs on any agent harness. Read `.beast-mode/harness.md` first.
It maps the neutral terms in this command to the tools of this harness.
Terms include: ask the user to choose, delegate to an agent, search the web,
and the harness skills directory. Use the mapped tool. Do not use a tool name
from another harness.

## Epic awareness

This command is epic-aware. It takes no argument and writes `.beast-mode/orca.json`
only, so it needs no epic-reference resolution and it reads no feature path.
If no epics exist in `docs/features/`, behave exactly as before.

`.beast-mode/epic-resolution.md` is the single source of truth for epic detection and resolution. This command's body is the setup workflow; it does **not** re-specify those rules.

---

## Process

### 1. Detect

Run a shell command: `beast-mode orca detect`. When the shell finds no `beast-mode`, read the `## Notes` section of `.beast-mode/harness.md` for the absolute form of the CLI, and use that form for every command below.

When the command exits with a code that is not 0, end the run, and show the output as it is. Else read the one JSON object that it prints. When its `schema` is not `1`, end the run, and tell the user to upgrade Beast Mode. Else show its `say` line.

The object holds these fields:

- `orca`: `found`, `running`, `detail`.
- `orcaSettings`: the Orca app settings that name the surface of each agent. It holds `state` (`read`, `none`, `no-sqlite`, or `unreadable`), `file`, `defaultSurface`, `chatProviders`, and `detail` (a list of lines).
- `harnesses`: each installed harness, with `id`, `command`, `onPath`, `usable`, `surface`, `surfaceFrom`, `chat`, and a `hint` when one applies. `surface` is `chat`, `terminal`, or `unknown`. `surfaceFrom` is `command` (a launch command forces a terminal), `orca.json` (the `surface` key of `agents.<id>` names it, `chat` or `terminal`), `orca-setting` (the Orca setting names the surface), or `unknown`. A launch command wins over `agents.<id>.surface`, and that key wins over the Orca setting. `chat` is true when the agent has no launch command, so it can run as a chat. `model` and `effort` are the strings of `agents.<id>`, or null when the key is absent or refused (a bad shape, a dsh agent, a launch command, or an effort with no valid model).
- `variants`: each agent variant of `agents` in `.beast-mode/orca.json` (a name that runs one of the harnesses with its own command line), with `name`, `harness`, `launch` (its launch command, or null), `command` (the binary that PATH must hold), `installed`, `onPath`, `usable`, `surface`, `surfaceFrom`, `chat`, `model`, `effort` (the same five fields as a harness), and a `hint` when one applies.
- `dshChat`: null when no dsh harness is installed. Else `homes` (each dsh home that a chat can use, with `home`, `source` as `orca-settings`, `environment`, or `default`, and `bundle` as `present`, `no-profile`, `no-bundle`, or `unreadable`), `ready` (true when a home holds the bundle in its `acp` profile), and a `hint` when no home holds it and a dsh agent runs as a chat or only the official dsh is on PATH.
- `usable`: the agent names that you may offer: the usable built-in ids, then the usable variant names.
- `config`: `file`, `state`, `problems`, `hasOrchestration`, `orchestration`, `resolved`, `launchTable`.
- `suggested`: `stages` and `source`.
- `projectSkills`: the skills of the project, each with `harness`, `name`, `description`, and `path`. A skill that Beast Mode ships is not in the list.
- `editedAutoruns`: each autorun skill that the user edited, with `harness`, `skill`, `path`, `sourceFound`, `added` (the lines that the user added), and `more` (true when the list was cut).
- `offer`: `"setup"` or `"none"`.

### 2. Stops

Check these in order. On the first one that applies, show the text, and end the run. Offer no write.

1. **No Orca CLI** (`orca.found` is false): show each line of `orca.detail`. Tell the user to install Orca and to run `/orca-setup` again.
2. **No usable harness** (`usable` is empty): list each harness of `harnesses` with its `command`, its `onPath` value, and its `hint` when it has one. Tell the user to install a harness with `beast-mode install <harness>`, and to put its command on `PATH`. Then end the run.
3. **An invalid file** (`config.state` is `invalid`): show `config.file` and each entry of `config.problems`, as its `code` and its `at` path. Tell the user to fix the file or to delete it, and to run `/orca-setup` again. The writer refuses an invalid file, so do not try to write over it.

An Orca app that does not run (`orca.running` is false) is not a stop. Show a warning line: the settings are written now, and a run needs the app.

### 3. Show the current state

Show a short block:

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
ORCA SETUP
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Settings file: <config.file> (<config.state>)
Usable agents: <usable, with commas>
Commands: <each harness id with its command, such as claude=claude, dsh=dsh-personal, antigravity=agy, opencode=opencode>
Variants: <each variant with its launch, model, effort, and harness, such as claude-opus=default launch, model opus, effort high (claude), or none>
Surfaces: <each harness id and variant name with its surface and its source in brackets, such as claude=chat (Orca setting), opencode=chat (orca.json), dsh=terminal (command)>
Plan / Build / Advanced build / Verify / Review / Docs: <the six values>
Commit: <phase | feature>    Concurrent: <true | false>
Backstop timer: <n> s    Status line at most every: <n> min
Step round cap: <n>
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
```

Take each command from `harnesses[].command`. It is the first word of the launch command of the agent in `config.agents`, else the binary that Orca starts for the agent (`dsh-tui` for dsh), else the binary of the harness. Under the block, show the `hint` of each harness and variant that has one, as it is. Take each variant from `variants`, with its `launch`, else the words `default launch`, then `model <model>` and `effort <effort>` for each one that is not null, and its `harness`. A launch command of `orca.json` starts the tab of that agent. Ask no question about commands or variants: the user edits `agents` by hand, or the command of a built-in agent in the launch settings.

Take each surface from `surface` of `harnesses` and `variants`, and name its source from `surfaceFrom`: `command` is `command`, `orca.json` is `orca.json`, `orca-setting` is `Orca setting`, and `unknown` is `unknown`. Under the block, show `dshChat.hint` as it is, when `dshChat` holds one. When `orcaSettings.state` is not `read` and not `none`, show each line of `orcaSettings.detail`: the surface of an agent is then `unknown`.

Take the six values from `config.resolved.stages`, the commit value from `config.resolved.commit`, and the concurrent value from `config.resolved.concurrent`, when `config.hasOrchestration` is true. Else take the stages from `suggested.stages` and say where they come from: `suggested.source` is `launch-table` (the nine-button table of the launch settings) or `defaults`. Name the commit value as `phase` and the concurrent value as `true`, the defaults.

Take the backstop timer from `config.resolved.backstopSeconds`, the status cadence from `config.resolved.statusEveryMinutes`, and the step round cap from `config.resolved.stepRoundCap`, when `config.hasOrchestration` is true. Else name the defaults of `numberSettings`: `backstopSeconds.default` (600), `statusEveryMinutes.default` (30), and `stepRoundCap.default` (3).

---

## The questions

Use two calls of "ask the user to choose" for the agents, one for the backstop timer and the step round cap, then the steps round below. Put the **current** value first in each option list, and mark it as the recommended option. With no current value, put the **suggested** value first. Offer only names from `usable`: the built-in ids and the variant names. When `usable` holds one name, still ask, with that one name. When `usable` holds more names than one question can show, show the current value and the suggested value first, then as many others as fit, and the user may type any other name of `usable`.

### Call 1: the four agents

| Question | Options | Meaning |
|---|---|---|
| Plan | the usable names | The agent that runs `/plan-feature` and `/start-feature`. |
| Build | the usable names | The agent that builds each phase. The key is `implement`. |
| Verify | the usable names | The agent that verifies a phase. The same name as the agent of a phase means no separate verify tab for that phase. |
| Review | the usable names, then `off` | The agent that runs the cross-phase review. `off` means no review. |

For Review, the same name as the agent of the last phase means the review runs in that phase tab. `off` is an option in every list, and it is never the first one, unless the current value is `false`.

### Call 2: advanced build, docs, commit, and concurrency

| Question | Options | Meaning |
|---|---|---|
| Advanced build | the usable names | The agent that builds each phase that the plan flags for an advanced dev agent (a `**Agent tier: ADVANCED**` line), and its fix tabs. The key is `implementAdvanced`. Put the Build answer first, unless the current value differs. The same name as Build builds every phase on one agent. |
| Docs | the usable names | The agent that writes the docs at the end of a feature. Put the Build answer first. |
| Commit | `phase`, `feature` | `phase` commits after each phase. `feature` commits one time at the end. Recommend the current value, else `phase`. |
| Concurrent | `true`, `false` | `true` lets the lanes of an epic run side by side. `false` runs one lane at a time. Recommend the current value, else `true`. |

### Call 3: the backstop timer

The coordinator of `/orca-feature` and `/orca-epic` starts a backstop timer while a tab works, because a wake can fail to come: Orca reports no later idle turn of a dsh tab, and it can fail to deliver wakes to the coordinator itself. Each timer runs one quiet check. The same call asks for the step round cap: a feature step (or an epic step) runs again after each inbox round, so a review step that keeps finding something new can fail for ever. Ask three questions in one call:

| Question | Options | Meaning |
|---|---|---|
| Backstop timer | the current value, else `600`, then `300` and `1200` (seconds) | How long the coordinator waits before it checks a dsh tab that sent no wake. `backstopSeconds`, a whole number from `numberSettings.backstopSeconds.min` (60) to `max` (86400). |
| Status line | the current value, else `30`, then `15` and `60` (minutes) | The most often a quiet check posts one "still working" line. `statusEveryMinutes`, a whole number from `numberSettings.statusEveryMinutes.min` (1) to `max` (1440). |
| Step round cap | the current value, else `3`, then `2` and `5` (rounds) | After this many `FAIL` rounds of one step, the run asks `step-fail-cap` (accept the result, one more round, or stop) instead of `step-failed`. `stepRoundCap`, a whole number from `numberSettings.stepRoundCap.min` (1) to `max` (20). |

Mark the current value, else the default, as the recommended option, and name the default in its label, such as `600 (default)`. The user may type another whole number. Check it against the bounds above before you use it.

---

## The steps round

A **step** is one command that a worker tab runs at a point of the run, and that writes a verdict. This round suggests step lines. Run it after call 3.

### Name the candidates

1. **The current lines.** Each line of `config.orchestration.steps`. These come first.
2. **Project skills.** Each entry of `projectSkills`. Use its `description` to judge the point. A skill that reviews or checks work fits after a phase or a feature.
3. **Added lines of an edited autorun.** Each entry of `editedAutoruns` with a non-empty `added` list. Read the lines in `added`. When a line runs a command that the user added, such as a review, a check, or a test, suggest that command as a step. When `sourceFound` is false, say that the plugin source was not found, and suggest nothing from that entry. When `more` is true, say that the list was cut.
4. **Beast Mode review commands.** `/review-ux`, `/review-ui`, `/review-mobile`, `/review-pr`, `/review-feature`, and `/review-epic`. Suggest a command only when it makes sense for the project, such as `/review-mobile` for a mobile project.

Suggest at most 16 lines in all, with the current lines counted.

### Make each suggestion

Show each candidate as one step line with three parts:

| Part | Rule |
|---|---|
| Point (`after`) | `phase`, `feature`, or `epic`. A review of one feature fits `feature`. A review of an epic fits `epic`. A check of one phase fits `phase`. |
| Command | Starts with `/`, one line, 1 to 200 characters. Put tokens in it: `{feature}` and `{phase}` after a phase, `{feature}` after a feature, `{epic}` after the epic. No other token is valid. |
| Agent | `claude`, `dsh`, `antigravity`, `opencode`, or a variant name. Use a name from `usable`. Recommend the Review agent of call 1. |

Example: `{ "after": "feature", "command": "/review-ux {feature}", "agent": "claude" }`.

### Ask

Use one call of "ask the user to choose", with multi-select. Each option is one suggested line. Put the current lines first, and mark them as the recommended options. Add the option `no steps`. The user may also name a line by hand. Check a hand-written line against the table above before you use it.

The writer replaces the whole `orchestration` object, so a patch with no `steps` key removes the current lines. Always put `steps` into the patch. When the user picks `no steps`, write `"steps": []`.

---

## The write

1. **Build the patch.** Write a file `.beast-mode/briefs/orca-setup/orchestration.json`. It holds only the `orchestration` object, with this shape:

```json
{
  "stages": {
    "plan": "claude",
    "implement": "dsh",
    "implementAdvanced": "dsh",
    "verify": "dsh",
    "review": "claude",
    "docs": "dsh"
  },
  "commit": "phase",
  "concurrent": true,
  "backstopSeconds": 600,
  "statusEveryMinutes": 30,
  "stepRoundCap": 3,
  "steps": [
    { "after": "feature", "command": "/review-ux {feature}", "agent": "claude" }
  ]
}
```

   Write the answers as given. Write `"review": false` for the answer `off`. Write `concurrent` as a JSON boolean, not as a string. Write `backstopSeconds`, `statusEveryMinutes`, and `stepRoundCap` as JSON whole numbers, not as strings. Write `steps` as the array of the chosen lines, each with exactly `after`, `command`, and `agent`. Write `"steps": []` when the user chose no line.

2. **Run the writer.** Run a shell command: `beast-mode orca config --write .beast-mode/briefs/orca-setup/orchestration.json`. Use the same form of the CLI as in step 1.
3. **Read the result.** When the command exits with a code that is not 0, end the run, and show the output as it is. Else read the one JSON object that it prints.
   - `"ok": false` is a refusal. Show its `say`, each line of `detail`, and its `code`. Show each entry of `problems` when it holds any. The settings file did not change. Offer to ask the questions again, and end the run.
   - `"written": true` is a success. Show its `say`, and show the new `resolved` values as in the block of step 3.
4. **Next commands.** Tell the user:
   - Commit `.beast-mode/orca.json`, so the team shares the settings.
   - Run `/orca-feature <feature>` to build one feature, or `/orca-epic <epic>` to build an epic.
   - Run `/orca-setup` again to change a value.

---

## When to stop

Stop when the user ends the run, when a stop of step 2 applies, or after the result of the writer. Do not retry a refused write with the same patch.

## Notes

- Offer only usable names. A usable built-in id is an installed harness whose command is on `PATH`. A usable variant is a variant whose harness is installed and whose binary is on `PATH`. The worker tab needs the Beast Mode files of its harness, and the CLI must start.
- The writer keeps unknown keys and their order, and it never changes `agents`, so the launch settings of the Orca panel and this command share the file. A stage that names a variant that `agents` does not define is refused.
- `implementAdvanced`, `verify`, and `docs` follow `implement` when the file names no value. A changed Build answer therefore opens no surprise verify tab.
- The surface of an agent follows the Orca setting (Settings > Agents, Chat or CLI), unless `agents.<id>.surface` (`chat` or `terminal`) names it. A launch command in `agents` forces a terminal tab. This command changes neither the Orca setting nor `agents`.
- `surface`, `model`, and `effort` are hand edits of `agents`, like `command` and `args`. This command only shows them.
- A dsh chat runs `dsh --profile acp`, so the `acp` profile of its home needs the Beast Mode bundle. A wrapper home (a launcher script of your own) does not apply to a chat.
- Use only the neutral terms of `.beast-mode/harness.md`. Name no tool of a harness.

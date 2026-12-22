# Beast Mode — Several Harnesses on One Project

Beast Mode installs into the same project for more than one agent harness — Claude Code, DeepSeek Harness (dsh), the Google Antigravity CLI, and OpenCode, for example. Each harness gets its own rendered tree. One shared directory, `.beast-mode/`, serves every harness that this project holds.

---

## The layout

```
<project>/
├── .beast-mode/
│   ├── version.json     # the shared version marker, every installed harness
│   └── harness.md        # the composed glossary, one section per harness
├── .claude/               # Claude Code
│   ├── skills/<name>/SKILL.md
│   └── agents/<name>.md
├── .agents/                # dsh
│   ├── skills/<name>/SKILL.md
│   └── skills/<name>.md    # an agent, as a flat file
├── .agent/                 # Antigravity
│   ├── skills/<name>/SKILL.md
│   └── skills/<name>.md    # an agent, as a flat file
└── .opencode/              # OpenCode
    ├── skills/<name>/SKILL.md
    ├── commands/<name>.md  # makes the typed /<name> work
    └── agents/<name>.md
```

A harness root holds the rendered skills and agents of one harness. `.beast-mode/` holds the files every harness reads. Commit `.beast-mode/` and every harness root with the project. A harness root can also hold the user's own files. `.beast-mode/` also holds the doc templates and the format references.

---

## Install each harness

Run `beast-mode install <harness>` from the project root, one time per harness. On every harness, a command runs as `/<name>`.

| Harness | Install | Version |
| --- | --- | --- |
| Claude Code | `beast-mode install claude`, or the guided `/beast-mode:install-beast-mode` of the plugin | 2.1.267 and later |
| dsh | `beast-mode install dsh`, or the guided `/install-beast-mode` of the bundle | `0.2.1-rc.3`. The web panel is confirmed at `0.1.5-rc.1`, see [The dsh web panel](dsh-web-panel.md) |
| Antigravity (`agy`) | `beast-mode install antigravity`. It has no guided install | 1.5.18 and later |
| OpenCode | `beast-mode install opencode`, or the guided install below | 2.4.3 |

The dsh bundle installs with `dsh plugin --profile <name> add github:aaronstatic/beast-mode`.

**The guided OpenCode install.** It detects the stack, asks the model of each agent role, and creates the dev agents. Start `opencode` in the project root and send:

```
Read <plugin root>/opencode/skills/install-beast-mode/SKILL.md and follow it.
```

With a global npm install, `<plugin root>` is the output of `echo "$(npm root -g)/beast-mode"`. Write the real path. Run `opencode reload` after the skill writes agents, if OpenCode was already running.

**Orca.** A tab of any of the four harnesses can take any stage of an Orca run. See [Orca Orchestration](orca-orchestration.md).

**Token reports.** `beast-mode tokens` and `beast-mode transcript` read the sessions of all four harnesses. OpenCode needs Node.js 22.13 or later. On an older Node.js the report says so and still exits 0. Antigravity also needs 22.13 to find every conversation.

---

## The version marker

`.beast-mode/version.json` is the one record of the installed harness set. Beast Mode writes it after every real install and every real upgrade. It carries no manifest entry — a run rebuilds it from the per-harness manifests when it cannot read it.

```json
{
  "schema": 1,
  "beastModeVersion": "6.5.2",
  "generated": "2026-12-22T09:45:44.238Z",
  "harnesses": {
    "claude": { "harnessRoot": ".claude", "version": "6.5.2", "installed": "...", "updated": "..." },
    "dsh":    { "harnessRoot": ".agents", "version": "6.5.1", "installed": "...", "updated": "..." }
  }
}
```

The marker owns the harness list and each harness root. `<harnessRoot>/.beast-mode-version` still owns the version of that one harness — the marker only caches it. See `docs/harness-neutral-source.md` section 3 for the full contract.

---

## Remove a harness

Beast Mode ships no `beast-mode remove <harness>` command yet. To drop a harness from a project by hand:

1. Delete the Beast Mode files under the harness root: each file that `<harnessRoot>/.beast-mode-manifest.json` lists there, then the manifest, `<harnessRoot>/.beast-mode-version`, and for OpenCode the model store `.opencode/.beast-mode-settings.json` (the manifest does not list it). The manifest lists the shared `.beast-mode/` files too. Keep those while another harness remains. Do not delete the whole root unless it holds nothing else: it can hold your own settings, skills, commands, and plugins. The dev agents that a guided install wrote are your own files, and the manifest does not list them, so keep them unless you want them gone.
2. Delete that harness entry from `.beast-mode/version.json`.
3. Run `beast-mode upgrade` to recompose the glossary.

Do step 2 before step 3. An upgrade installs every harness that the marker names, so a stale entry writes the deleted files again. The composed glossary keeps the old section until step 3.

---

## The composed glossary

`.beast-mode/harness.md` maps the seventeen neutral terms of every command to the real tools of each installed harness.

**One harness.** The file equals `templates/harness/<id>.md` byte for byte. No preamble.

**Two or more harnesses.** The file holds a preamble that names every harness, then one section per harness in adapter id sort order:

```markdown
# Harness Glossary - 2 harnesses

**Harnesses:** claude (.claude/), dsh (.agents/)

This project holds a Beast Mode install for more than one harness. One section below
belongs to each harness. Read the section of the harness that you run in. Ignore every
other section. To find your section, look at the directory that holds the skill that you
run now. Use only the tools of your own section.

<!-- beast-mode:harness claude -->

# Harness Glossary - Claude Code
...

<!-- beast-mode:harness dsh -->

# Harness Glossary - DeepSeek Harness
...
```

The full seven format rules live in `docs/harness-neutral-source.md` section 7.

---

## Upgrading every harness at once

```
beast-mode upgrade
```

With no harness argument, the CLI upgrades every harness the marker names, one after another, and prints one roll-up section:

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
📋 UPGRADE SUMMARY (ALL HARNESSES)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

✓ claude (.claude): exit 0
✓ dsh (.agents): exit 0
```

A guard refusal or a broken manifest on one harness never stops the other. The batch exits with the highest per-harness exit code. Run `beast-mode upgrade <harness>` to upgrade one harness only.

---

## `beast-mode status`

```
beast-mode status
```

`status` reports the install state of a project and writes nothing:

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
📊 BEAST MODE STATUS
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Plugin version:  6.5.2
Project:         /home/me/app
Marker:          .beast-mode/version.json

Installed harnesses:
✓ claude   .claude    v6.5.2   up to date
⚠ dsh      .agents    v6.5.1   stale

⚠ 1 harness is behind the plugin version.
ℹ Run `beast-mode upgrade` to upgrade every installed harness.
```

A harness with no version file of its own prints `unknown`, with no `v` prefix, in the version column.

An `install <harness>` or an `upgrade <harness>` run prints a stale warning of its own, naming each other harness that fell behind:

```
⚠ 1 other harness in this project is behind the plugin version:
    dsh (.agents/) holds v6.5.1. The plugin ships v6.5.2.
ℹ Run `beast-mode upgrade` to upgrade every installed harness in this project.
```

---

## Shared project guidance

Put shared project guidance in `AGENTS.md` at the project root. Add one line to `CLAUDE.md`:

```
@AGENTS.md
```

Claude Code expands that import. dsh reads both files and drops a byte-identical duplicate, so the guidance stays in one place and the second file stays one line long. Antigravity reads `AGENTS.md` and `GEMINI.md` from the current directory up to the repository root. OpenCode reads `AGENTS.md`, and reads `CLAUDE.md` only in a folder that holds no `AGENTS.md`. Beast Mode writes none of these files.

## dsh and Antigravity side by side

Antigravity reads workspace skills from `.agent/skills/` and from `.agents/skills/`, the dsh root. On a duplicate name the `.agent/` copy wins (measured on agy 1.5.18), so a project that holds both installs runs the Antigravity copy of each command in `agy` and the dsh copy in dsh. The Antigravity adapter check reports a skill of the same name under `_agent/` or `_agents/`, the two other roots that Antigravity reads, because their precedence is not documented.

## OpenCode beside Claude Code and dsh

- OpenCode searches the project skill roots from the working directory up to the root. The precedence, low to high, is built-in, `.claude/skills`, `.agents/skills`, `~/.config/opencode/skills`, `.opencode/skills`, then an explicit `skills` path of the config. So `.opencode/skills/<name>` wins every name clash inside a project, and a project that holds several installs runs the OpenCode copy of each command in OpenCode.
- OpenCode never reads `.agent/`, so the Antigravity tree is invisible to it. No other harness reads `.opencode/`: Claude Code reads `.claude/`, dsh reads `.agents/` and `.dsh/`, and agy reads `.agent/`, `.agents/`, `_agent/`, and `_agents/`.
- The composed glossary tells a model to find its section by the directory that holds the skill it runs. A skill loaded from `.opencode/skills/` points at the section `opencode (.opencode/)`.
- The OpenCode adapter check reports a flat file `.opencode/skills/<name>.md` beside the skill folder, and a legacy command file `.opencode/command/<name>.md` that answers the same `/<name>`. It reports no copy under `.claude/skills/` or `.agents/skills/`, because those lose to `.opencode/skills/`.
- Measured on OpenCode 2.4.3: OpenCode lists the dsh flat agent files of `.agents/skills/<name>.md` as skills, and it does not read `.claude/agents/`.

### OpenCode agent models

OpenCode V2 has no effort key on an agent. The variant of the model, `<provider>/<model>#<variant>`, is the one effort knob, for example `openai/gpt-6.1-sol#high`. `opencode models` lists the model ids, and it lists no variants. A subagent with no `model` line runs on the model of the session, so a blank answer writes no line.

- **The install skill.** `opencode/skills/install-beast-mode/SKILL.md` asks the model of the architect, the standard dev, and the advanced dev role, with "Inherit the session model" as the first option. It runs the CLI with `--agent-model` for the two shipped agents, and it writes the dev agents at `.opencode/agents/<name>.md` as the user's own files.
- **The flag.** `beast-mode install opencode` and `beast-mode upgrade opencode` take `--agent-model <agent>=<value>` for `solution-architect` and `feature-orchestrator`. Repeat it for each agent, and quote a value that holds `#`, for example `beast-mode upgrade opencode --agent-model 'solution-architect=<provider>/<model>#<variant>'`. An empty value removes the model. Every other command, every other harness, and `upgrade` with no harness refuse the flag.
- **The store.** `.opencode/.beast-mode-settings.json` holds the values. A run that holds a flag writes it, and every OpenCode install and upgrade reads it. No manifest lists it. The `model` line of a shipped agent survives `beast-mode upgrade`, because the upgrade renders the stored value again. A hand edit of that line is a user edit: the upgrade skips the file, and `--force` writes the stored value back with a backup.
- **The inherit rule.** An agent with no stored value inherits the session model. The install checks the shape of a value only. OpenCode loads an unknown provider, model, or variant without a warning, and the agent fails when it starts, with no fallback.
- **A dev agent.** The file belongs to the user. Change its `model` line in the file. No upgrade touches it.

---

## The fixed agent models

`feature-orchestrator` carries `model: opus` and `effort: xhigh` in its frontmatter. The effort presets never change it. `installer/test/conformance.test.js` checks both keys in each render.

- **Claude Code** reads both keys. The orchestrator runs on Opus at the xhigh effort level.
- **OpenCode** drops both keys, because `opus` names no provider in the `provider/model#variant` form. The render of an agent holds `description` and `mode: subagent`, plus `model` when the store holds a value. With no stored model, the orchestrator runs on the model of the session.
- **dsh** keeps both keys in `.agents/skills/feature-orchestrator.md`, but it does not read them. A dsh agent runs on the model of the parent session, unless its body holds a `**Model route:**` line. The dsh install writes no route line into `feature-orchestrator` or `solution-architect`. So on dsh, the orchestrator runs on the parent model.
- **Antigravity** keeps both keys in `.agent/skills/feature-orchestrator.md`, but it does not read them. The glossary leaves `Model` out of the `invoke_subagent` call, so the orchestrator runs on the parent model.

---

## The conformance procedure

Every harness runs the same neutral command body. The conformance procedure proves that two harnesses produce the same document structure.

**The static test**, `installer/test/conformance.test.js`, renders all four harnesses with no project and asserts that the skill set, the agent set, the shared files, and the glossary shape match. It runs in every `node --test installer/test/*.test.js` pass.

**The live script**, `scripts/conformance-live.sh`, builds a fixture project, installs Claude Code and dsh, and prints the steps to run one small feature request on each harness by hand. A harness session needs a human, so the script drives no harness itself. Step A.4 restores `requirements.md` into the fixture after the Claude Code run, so the dsh run starts from the same file set.

**The diff script**, `scripts/conformance-diff.sh <runA> <runB>`, compares the two `docs/features/` outputs by structure:

| Compared | Rule |
| --- | --- |
| The file set | The relative path list of the `.md` files must match exactly |
| The H1 and H2 headings | The heading text list of each file must match exactly |
| `implementation.md`, `context.md`, `tasks.md` | Both runs hold a fixed list of required sections |

The diff never compares body text. Model prose differs between two runs, and a prose diff would fail every time.

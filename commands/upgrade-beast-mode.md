---
description: "Upgrade Beast Mode installation in this project with latest templates, commands, and improvements from the plugin. Usage: /upgrade-beast-mode"
---

Upgrade the Beast Mode installation in this project. Follow the steps in order. Ask each question with `AskUserQuestion`. The installer CLI does the file work: compare no file yourself, and copy no file by hand.

## Step 1: Update the plugin

Run `git -C "${CLAUDE_PLUGIN_ROOT}" pull --ff-only`. When the pull fails, warn the user, and continue with the version on disk.

## Step 2: Confirm the install, and read the versions

- **Layout v5:** `.claude/skills/start-feature/SKILL.md` exists. The shared files live in `.beast-mode/`.
- **Layout v4:** `.claude/commands/start-feature.md` exists. The shared files live in `.claude/`. With both markers, treat the project as layout v4.
- With neither marker, tell the user to run `/install-beast-mode`, and stop.

The installed version is in `.claude/.beast-mode-version`. With no such file, treat it as `1.0.0`. The plugin version is the `version` field of `${CLAUDE_PLUGIN_ROOT}/.claude-plugin/plugin.json`. Show both versions, and every entry of `${CLAUDE_PLUGIN_ROOT}/CHANGELOG.md` that is newer than the installed version.

## Step 3: Run the dry run

```bash
node --version
node ${CLAUDE_PLUGIN_ROOT}/installer/bin/beast-mode.js upgrade claude --dry-run
```

The installer needs Node.js 20 or later. When `node --version` fails, tell the user to install Node.js from https://nodejs.org, and stop.

The dry run compares every shipped file with the project, and it prints the full plan. It changes no file. Show the plan as the CLI printed it. The CLI updates a file whose hash still matches the manifest, and it skips a file that the user edited. On a layout v4 project the plan reports every file as `🆕 Added`, which is expected.

- When every count reads 0 apart from `✓ Up to date`, and the versions match, say that Beast Mode is up to date, and stop.
- On a non-zero exit, the CLI prints three lines: what failed, why it failed, and what to do next. Show the three lines, and stop. Work around no guard.

## Step 4: Ask for confirmation

Ask: "Ready to upgrade Beast Mode?" The options are "Yes, upgrade now", "Show me what changed" (name the changelog entry of each file that the plan marks `✅ Updated`, then ask again), and "Cancel" (stop). Never apply a plan that the user did not see.

## Step 5: Run the migrations

Run a migration only when its condition holds. Each script makes a backup before its first change, and it prints a summary: show it. When a script exits 1, show its error, name the backup path, and stop.

- **v1 to v2,** when the installed version starts with `1.`: tell the user that the script copies `dev/active/` and `dev/completed/` into `docs/features/`, renames each `plan.md` to `implementation.md`, and deletes `/dev` after a backup. Run `bash ${CLAUDE_PLUGIN_ROOT}/scripts/migrate-v1-to-v2.sh`. Then remove the `dev/active/` and `dev/completed/` lines from `.gitignore`.
- **Layout v4 to v5,** when `.claude/commands/start-feature.md` exists: tell the user that the script moves the feature doc templates and the format references from `.claude/` to `.beast-mode/`, and deletes the Beast Mode command files of `.claude/commands/`, which Step 6 installs as skills. It keeps each command file and each skill that the user wrote. Run `bash ${CLAUDE_PLUGIN_ROOT}/scripts/migrate-v4-to-v5.sh ${CLAUDE_PLUGIN_ROOT}`.

## Step 6: Apply the upgrade

```bash
node ${CLAUDE_PLUGIN_ROOT}/installer/bin/beast-mode.js upgrade claude
```

The CLI backs up each file that it replaces, writes the new files, prunes a file that the plugin stopped shipping, and writes the version file and the manifest. Show its summary. A good run ends with the `✅ UPGRADE COMPLETE!` banner. On a non-zero exit, show the three lines of the CLI, name the backup path when the output holds one, and stop.

- **Skipped files.** The CLI lists each file that the user edited under `⏭️ Skipped files`. Show the list, and ask: "Take the plugin version of the skipped files?" The recommended answer keeps the files of the user. For the plugin version, run the same command with `--force`: a backup of each forced file runs first.
- **A name clash.** `⏭️ Skipped (yours)` means that a skill folder of the user holds the name of a shipped command. Tell the user that the skill stays, and that a rename lets both run.
- **A stale warning** names another harness that falls behind. Show it, and name `beast-mode upgrade` with no harness as the fix.

## Step 7: Check the agents

An agent file belongs to the user, so edit one only after the answer to a question. Never change `model` or `effort` in `feature-orchestrator.md`: both are fixed.

1. **The effort preset.** Read the `model` and the `effort` of each agent in `.claude/agents/`, and show them. One preset sets the effort of every agent: `High` is `high` (recommended), `Max` is `xhigh`, and `Medium` is `medium`. The role sets the model: `sonnet` for a standard dev agent, and `opus` for the architect, each `-advanced` agent, and each review agent. Name the preset that the values match, or "custom". Ask: "Which agent effort preset do I apply?" The options are the three presets and "Keep the current values". For a preset, edit only the `model` line and the `effort` line of each agent, and add a missing `effort` line below `model`.
2. **Advanced agents.** For each standard dev agent with no `-advanced` agent, offer to create one: the same body, `name: <name>-advanced`, `model: opus`, the same `effort`, `color`, and `tools`, and a description that names major refactors, integration-heavy phases, and high-risk phases.
3. **Whole-file reads.** For each dev agent whose first step reads all of `implementation.md`, `context.md`, and `tasks.md`, offer to change that step to the phase brief and the project instruction file, and to add a line that names `.beast-mode/tool-rules.md`.

## Step 8: Check the project docs

When `docs/mission-statement.md` or `docs/technical-design.md` is missing, ask whether to create it now. For yes, read the templates in `${CLAUDE_PLUGIN_ROOT}/templates/formats/`, read the project, ask only what the code does not answer, and write the missing file.

## Step 9: Show the summary

Show the old and the new version, the counts of the CLI summary, the backup path, and one line per changelog headline. Add these notes when they apply:

- **Old hooks.** `.claude/hooks/`, `.claude/formats/` (it holds `settings.hooks.json`), `.claude/skill-rules.template.json`, or `.claude/skills/skill-rules.json` is left from an early version. Beast Mode ships no project hook on any harness now, and the check of a finished phase is the gate. The upgrade changed none of them. The user may delete them.
- **Epic grouping.** Two or more plain features share a name prefix, such as `editor-base` and `editor-ux`. Name `/create-epic <prefix> "<what the group covers>"`, which previews every change before it applies one. Do not run it.
- **A restart.** A command skill that this upgrade added is visible after a restart of Claude Code.
- **Rollback.** A backup at `.claude/.beast-mode-backup-<timestamp>/` mirrors the project layout. To roll back, copy each file to the same path under the project root, and delete `.claude/.beast-mode-manifest.json` and `.claude/.beast-mode-version`.

## Step 10: Offer the Orca setup

Run `node ${CLAUDE_PLUGIN_ROOT}/installer/bin/beast-mode.js orca detect`, and read the `offer` key of the JSON object that it prints.

- `"none"`: show nothing, and end.
- `"setup"`: ask "The Orca CLI is installed. Do I set up Orca orchestration now?" For now, read `${CLAUDE_PLUGIN_ROOT}/templates/skills/orca-setup/SKILL.md`, and follow it inline, because a skill that the upgrade just added is not visible before a restart. For later, name `/orca-setup`.

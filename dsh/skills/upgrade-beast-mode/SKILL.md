---
name: upgrade-beast-mode
description: "Upgrade the Beast Mode installation in this project. Usage: /upgrade-beast-mode"
user-invocable: true
---

# Upgrade Beast Mode

Upgrade the Beast Mode installation in this project. Follow the steps in order.

When you copied this file by hand, replace `{{BEAST_MODE_ROOT}}` with the absolute path of the beast-mode package.

Ask each question with the `ask_user_question` tool, with the recommended option first and `(Recommended)` at the end of its label. Write no file outside this project, and never write `settings.yaml`. The CLI does the file work: compare no file yourself, and copy no file by hand.

## Step 0: Update the Beast Mode package

This skill never runs the package update, because the update changes the running profile, and it needs a profile name that this session does not hold. Tell the user to run `dsh plugin --profile <name> update beast-mode` in a terminal, with the profile of this project, and to start a new dsh session after it.

Ask: "Did you update the Beast Mode package?" The options are "I ran it" and "Skip". Continue with either answer: every later step reads the package on disk.

## Step 1: Confirm the install

`.agents/.beast-mode-manifest.json` marks a Beast Mode install for this harness. Without it, `.agents/skills/start-feature/SKILL.md` marks an install that wrote no manifest: continue, and let Step 4 report every file that the CLI cannot prove. With neither, tell the user to run `/install-beast-mode`, and stop.

## Step 2: Read the versions

- The installed version: `.agents/.beast-mode-version`. With no such file, treat the install as `5.2.0`, the first version that ships this harness.
- The package version: the `version` field of `{{BEAST_MODE_ROOT}}/.claude-plugin/plugin.json`.

## Step 3: Show what is new

Read `{{BEAST_MODE_ROOT}}/CHANGELOG.md`, and show every entry that is newer than the installed version, with both versions. When the versions match, skip this step, and continue: a past run can still leave a missing file or a stale file.

## Step 4: Run the dry run

Run the two commands below with the `bash` tool.

```bash
node --version
node {{BEAST_MODE_ROOT}}/installer/bin/beast-mode.js upgrade dsh --dry-run
```

The installer needs Node.js 20 or later. When `node --version` fails, tell the user to install Node.js from https://nodejs.org, and stop.

The dry run compares every shipped template with the project, and it prints the full plan. It changes no file. Show the plan as the CLI printed it. When every count reads 0 apart from `✓ Up to date`, and Step 3 found no newer version, say that Beast Mode is up to date, and stop.

On a non-zero exit, the CLI prints three lines: what failed, why it failed, and what to do next. Show the three lines, and stop. Work around no guard.

## Step 5: Ask for confirmation

Ask: "Do I apply this upgrade now?" The options are "Yes, upgrade now", "Show me what changed" (name the changelog entry of each file that the plan marks `✅ Updated`, then ask again), and "Cancel" (stop). Never apply a plan that the user did not see.

## Step 6: Apply the upgrade

```bash
node {{BEAST_MODE_ROOT}}/installer/bin/beast-mode.js upgrade dsh
```

The CLI backs up each file that it replaces, writes the new files, prunes a file that the package stopped shipping, and writes the manifest last. Show its summary. A good run ends with the `✅ UPGRADE COMPLETE!` banner. On a non-zero exit, show the three lines of the CLI, name the backup path when the output holds one, and stop.

A stale warning after the upgrade names another harness that falls behind. Show it, and name `beast-mode upgrade` with no harness as the fix.

## Step 7: Offer the force pass

The CLI skips each file that the user edited, and it lists them under `⏭️ Skipped files`. When the summary counts a skipped file, show the list, and ask: "Do I take the package version of the skipped files?" The recommended answer keeps the files of the user. For the package version, run the command below: a backup of each forced file runs first.

```bash
node {{BEAST_MODE_ROOT}}/installer/bin/beast-mode.js upgrade dsh --force
```

## Step 8: Confirm the result

- `.agents/.beast-mode-version` holds the package version. Write that file by hand only when the CLI summary showed no version line.
- `.beast-mode/harness.md` holds a section for `dsh`. The CLI composes this file on every upgrade, so an edit of the user does not survive there. When the dsh section is absent, run `beast-mode install dsh`.

Show the old and the new version, the backup path, the count of skipped files, and one line per changelog headline. Tell the user to commit `.beast-mode/` with the project.

When `.claude/hooks/` or `.claude/formats/settings.hooks.json` exists, add one note: the file is left from an early version, Beast Mode ships no project hook on any harness, the check of a finished phase is the gate, and the user may delete it.

## Step 9: Offer the dev agent changes

Edit an agent only after the user answers.

- A dev agent that reads three whole feature files in its first step: offer to change that step to the phase brief and the project instruction file, and to add a line that names `.beast-mode/tool-rules.md`.
- A standard dev agent with no `**Model route:**` line: offer the `subagent-model-selection` setting and a route line, as Step 3 of the install skill states them.

## Step 10: Offer the Orca setup

Run `node {{BEAST_MODE_ROOT}}/installer/bin/beast-mode.js orca detect` with the `bash` tool, and read the `offer` key of the JSON object that it prints.

- `"none"`: show nothing, and end.
- `"setup"`: ask "The Orca CLI is installed. Do I set up Orca orchestration now?" For now, run the `orca-setup` skill. When the catalog lists no such skill yet, read `.agents/skills/orca-setup/SKILL.md`, and follow it inline. For later, name `/orca-setup`.

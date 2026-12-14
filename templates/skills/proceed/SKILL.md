---
name: proceed
description: "Proceed work on the current feature. Usage: /proceed"
user-invocable: true
---

Continue the current feature: build the next phase of `tasks.md`, or fix the next finding of `code-review.md`. Run this command after `/start-feature`, `/continue-feature`, or `/review-feature`. When the current feature is unclear, ask the user to run one of them first.

## Harness

This command runs on any agent harness. Read `.beast-mode/harness.md` first.
It maps the neutral terms in this command to the tools of this harness.
Terms include: ask the user to choose, delegate to an agent, search the web,
and the harness skills directory. Use the mapped tool. Do not use a tool name
from another harness.

## Epic awareness

This command is epic-aware. Before resolving `$ARGUMENTS` to a feature path,
read `.beast-mode/epic-resolution.md` and apply its rules: detect epics by
`epic-overview.md`, resolve `<epic>/<feature>` references, fuzzy-fall-back into
epic folders for bare names, and resolve the current feature's nested `<epic>/<feature>` path when it lives inside an epic.
If no epics exist in `docs/features/`, behave exactly as before.

When the feature lives inside an epic, every `docs/features/<feature-name>/` path below is `docs/features/<epic>/<feature>/`.

## Phase handoff

Before you start a subagent, read `.beast-mode/phase-handoff.md` and apply its rules:
split the phase into task groups, write the phase brief, and put the stop rule and
the tool rules into the prompt. Read `.beast-mode/tool-rules.md` once per run, and
paste its `## Tool rules` section into every subagent prompt. Apply its delegator
rules and its verification brief too.
`.beast-mode/phase-handoff.md` is the single source of truth for the handoff; this
command does not restate those rules.

## Pick the workflow

The implementation workflow is the default. The code review workflow applies only when `/review-feature` was the last feature command of this conversation and `code-review.md` is in context.

## Implementation workflow

You orchestrate, and agents build, so that your context stays free for the loop. Read `docs/features/<feature-name>/tasks.md` and `context.md`, and take the next incomplete phase. Run one phase at a time:

1. Split the phase into task groups, and write one brief for each group, per `.beast-mode/phase-handoff.md`.
2. Pick the agent tier (below), and delegate each task group to one agent.
3. Run the post-phase step of section 10 of `.beast-mode/phase-handoff.md`: the verifier, the docs, and the test prompt. Wait for the answer of the user to the test prompt. Run up to three fix rounds for one fault. When the fault stays, stop, and show the error text.
4. Start the next phase when the post-phase step ends. A large change stops the feature, per section 12 rule 10.

Update `tasks.md` and `context.md` after each phase, when the agent did not.

Apply section 12 rule 3 of `.beast-mode/phase-handoff.md` to each user message of the run, and to the free text of a test prompt answer: write the inbox line, give the answer of rule 3, and keep the agent running.

### Agent tier

A project holds two tiers of dev agent for each domain: standard (such as `frontend-dev`, on `sonnet` at the preset effort) and advanced (such as `frontend-dev-advanced`, on `opus` at the preset effort). The standard agent is the default, because the plan already holds the design decisions.

A phase is a candidate for the advanced agent when the plan flags it `**Agent tier: ADVANCED**`, or when it is a major refactor, crosses many integration points, holds hard concurrency, migration, or state work, or is expensive to undo. The advanced agent costs more tokens, so the user decides: ask the user to choose between the advanced agent (recommended) and the standard agent, and name the reasons. `/proceed-advanced` forces the advanced tier for one phase.

## Code review workflow

1. Read `docs/features/<feature-name>/code-review.md`. Take the first unchecked `- [ ] CR-N` of the Progress section, in the order of the Recommended Fix Order table.
2. Group the findings per section 6 of `.beast-mode/phase-handoff.md`, and write one brief for the group. For each finding, the brief holds the number, the title, the file and the lines, the Problem and the Fix sections with their snippets, and the rule.
3. Delegate to the dev agent of the domain. A finding that needs a redesign follows the agent tier choice above. The agent runs the type-check, and it changes nothing outside the group.
4. When the agent reports no type-check result, delegate the gate to a verifier subagent, per `.beast-mode/phase-handoff.md`. Mark the finding `- [x] CR-N`, and update the Status line.
5. Report the fix, the progress count, and the next finding. After a CRITICAL or a HIGH fix, suggest a test by the user. Go on to the next MEDIUM or LOW finding when the user has said nothing else.

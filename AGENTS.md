# AGENTS.md - Mandatory Work Management Protocol

**Status: MANDATORY. Applies to every agent, contributor, and tool in this
repository, in every directory, without exception.**

This file defines how all work in this repository is tracked. You must follow it
before, during, and after every change. It is not advisory.

## 1. Why this file exists

This repository uses one work tracker: [`WORK.yml`](./WORK.yml). It records
goals, work families, plans, tasks, requirements, research, completed-work
archive, and discovery views in one file. It exists so that:

- every change has a clear reason, owner, and acceptance test;
- past work is kept as an archive and can be researched;
- anyone can find completed, current, and future work in one place;
- plans are checked against requirements and evidence, not memory.

## 2. Required reading and precedence

Read these in order before you start work:

1. `AGENTS.md` (this file): mandatory work process.
2. `WORK.yml`: the single source of truth for work.
3. `doc/work-management.md`: the full operating manual for `WORK.yml`.
4. `CLAUDE.md`: build, test, format, lint, and git workflow.
5. `doc/` and the area's code: architecture and context.

Rules that conflict:

- Follow the stricter rule.
- Record the conflict as a note in the task history or a research entry.
- Do not silently skip a rule. A waiver must be written into the task record.

## 3. Non-negotiable rules (MUST)

1. **MUST** read `WORK.yml` before any work. Use `deno run -A tools/work.ts`
   commands to discover work.
2. **MUST** map every change to exactly one primary task in `WORK.yml`. If no
   task fits, create one **before** editing files. Cite the task ID in the pull
   request body as `Work: T-NNNN` (and in commit bodies when useful). Do not put
   the ID in the PR title; the PR title linter has strict rules.
3. **MUST** check the task's family, plan, dependencies, requirements profile,
   and research links before starting. Do not start a blocked task. Do not start
   a `ready` task whose dependencies are not `done` or archived.
4. **MUST** satisfy the task's requirement profile plus any extra requirements
   listed on the task. See section 6.
5. **MUST** keep the task's acceptance criteria and verification records
   current. Mark `done` only when every acceptance criterion is `met` or
   `waived`, and every verification entry is `passed`.
6. **MUST** run the checks you record. Never mark a check `passed` unless it ran
   and passed. Never claim a result you did not observe. Record what you could
   not check, and why.
7. **MUST** update `WORK.yml` in the same change set as the work. Update
   `status`, `updated`, a `history` event, acceptance criteria, verification
   results, deliverables, and links as needed. Append a `work_log` entry for
   process-level changes.
8. **MUST** keep IDs immutable and unique. Never delete an ID or reuse it. Close
   work by archiving it, not by removing it.
9. **MUST** record findings before large or hard work. If a task is size `L` or
   `XL`, or difficulty `hard`, it needs a research entry in `research_ids`
   before its status may be `ready`, `in_progress`, `in_review`, or `done`.
10. **MUST** archive completed work under the archive policy. Add lessons and
    follow-up tasks. Update discovery snapshots so they match the records.
11. **MUST** keep the single line of effort intact. Every task belongs to one
    family and at least one plan. Every plan names its goals and families. Every
    goal names its families.
12. **MUST** run `deno run -A tools/work.ts validate` before finishing. The
    repository lint tool also runs this validation and fails CI when it fails.
13. **MUST** write a final report that states what changed, what checks ran,
    their outcomes, and what was not checked. Do not open with "Done" or
    "Fixed".
14. **MUST NOT** create a second work tracker or keep task state only in chat, a
    PR description, or an issue. External issues and PRs are linked from the
    task record, not used in place of it.

## 4. Required workflow for every unit of work

### Step 0 - Orient

Read `AGENTS.md`, `WORK.yml`, `CLAUDE.md`, and the relevant files in `doc/`. Run
`deno run -A tools/work.ts summary`.

### Step 1 - Discover

Search before creating anything:

```sh
deno run -A tools/work.ts current
deno run -A tools/work.ts ready
deno run -A tools/work.ts next
deno run -A tools/work.ts future
deno run -A tools/work.ts search <keyword>
deno run -A tools/work.ts trace <goal-or-family-id>
```

If an existing task covers the work, use it. If the work is new, create one.

### Step 2 - Define or claim the task

A new task needs all required fields from `doc/work-management.md`:

- `id` (next free `T-NNNN`), `title`, `family`, `plan_ids`, `status`,
  `priority`, `size`, `difficulty`, `horizon`, `owner`, `created`, `updated`;
- a requirement `profile`, plus `summary`, `scope`, `deliverables`,
  `acceptance_criteria`, `verification`, and `history`.

Optional fields: `requirements` (extra requirement IDs), `research_ids`,
`depends_on`, `blocks`, `blocker`, `risks`, and `links`. Add `research_ids` for
large, hard, or research-backed work. The validator requires every requirement
whose `applies_to` covers the task family to be in the effective set (profile
plus extra `requirements`).

Start with `status: proposed`, then move to `ready` when the definition is
complete. When work starts, set `status: in_progress`, set `owner`, and append a
`started` history event. Update the task's family, plan, and discovery snapshots
in the same edit.

### Step 3 - Plan and prepare

- Confirm dependencies are `done` or archived.
- Confirm required research exists. Add a `research` entry for hard or large
  work, or when a decision is needed.
- Confirm the requirement profile fits. The validator requires every requirement
  whose `applies_to` covers the task family. Add missing IDs to the task
  `requirements` list.
- Write acceptance criteria that are atomic, observable, and testable.

### Step 4 - Execute

Make the smallest change that satisfies the task. Follow `CLAUDE.md` and the
project conventions. Do not make unrelated edits; create a new task instead.

If you discover new work, add a new task in the same family, link it as a
follow-up in your task's history, and keep your change focused.

### Step 5 - Verify

Run the checks required by the task's profile and verification list. Record the
exact command, expected result, status, and a short result for each check. Check
the diff for unintended changes. Do not weaken checks to pass them.

### Step 6 - Record and close

- Set `status: in_review` when a PR is open and checks pass.
- Set `status: done` only after verification passes and acceptance criteria are
  met or waived. Append a `completed` history event.
- Set `updated` to the date of the latest history event.
- If blocked, set `status: blocked`, fill `blocker`, and append a `blocked`
  history event.
- Live tasks do not have a `cancelled` status. To cancel a task, archive it with
  `status: cancelled` and record the reason in `outcome` and history.
- Archive work when the archive policy requires it (next release or 30 days
  after `done`, whichever comes first).

### Step 7 - Report

Tell the user:

- the task ID and what changed;
- the checks that ran and their results;
- what was not checked;
- any follow-up tasks or research created.

## 5. Task lifecycle

Allowed statuses for live tasks:

| Status        | Meaning                    | Entry rule                                                                                                                       | Exit rule                                                                         |
| ------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `proposed`    | Idea or placeholder        | Defined in a family                                                                                                              | Definition is complete, or archive as `cancelled`                                 |
| `ready`       | Defined and ready to start | Plan and family links exist; dependencies are done or archived; research exists if size `L`/`XL` or difficulty `hard`            | Work starts or is blocked                                                         |
| `in_progress` | Actively worked            | `owner` set; a `started` history event; dependencies done or archived                                                            | Moves to `in_review`, `done`, `blocked`, `ready`, or archive as `cancelled`       |
| `blocked`     | Cannot proceed             | `blocker` explains the blocker; a `blocked` history event                                                                        | Blocker is cleared; append `unblocked` and move to `ready` or `in_progress`       |
| `in_review`   | Change is open for review  | Verification recorded; every acceptance criterion is met or waived, or the gap is stated in history                              | Merges to `done`, returns to `in_progress` for fixes, or is archived as cancelled |
| `done`        | Work is complete           | Every acceptance criterion is `met` or `waived`; every verification entry is `passed`; `updated` matches the latest history date | Archived under the archive policy, or reopened to `in_progress` with a reason     |

Transitions:

- `proposed -> ready | archived(cancelled)`
- `ready -> in_progress | blocked | proposed`
- `in_progress -> in_review | done | blocked | ready | archived(cancelled)`
- `blocked -> ready | in_progress | archived(cancelled)`
- `in_review -> done | in_progress | archived(cancelled)`
- `done -> archived(completed) | in_progress` (reopen only with a reason)

Every transition must append a `history` event with an ISO date. The latest
history date must equal the task's `updated` date. The validator requires a
`planned` event for `ready` or later, `started` for `in_progress` or later,
`review` for `in_review`, `completed` after `started` for `done`, and `blocked`
for `blocked`. It also checks that `work.transitions` keeps the canonical
transition set.

## 6. Requirements and evidence

Each task has a `profile` that maps to `requirement_profiles` in `WORK.yml`,
plus optional extra `requirements`. The effective requirement set is the union.
Review the definitions in `WORK.yml`; the short form is:

| Requirement | Rule                                                    | When it applies                                                                                       |
| ----------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `REQ-001`   | MUST                                                    | Every change: map to a task and update `WORK.yml` in the same change                                  |
| `REQ-002`   | MUST                                                    | Run the formatter (`./x fmt` or `deno run -A tools/format.js`)                                        |
| `REQ-003`   | MUST                                                    | Lint the changed area (`./x lint-js` for JS/TS only; `./x lint` or `tools/lint.js` when Rust changed) |
| `REQ-004`   | MUST                                                    | Rust changes: `cargo check` / `./x check` for the affected crate or workspace                         |
| `REQ-005`   | MUST                                                    | Behavior changes: run the focused test that covers the change                                         |
| `REQ-006`   | MUST for CLI-visible work                               | Add or update a spec test in `tests/specs/`                                                           |
| `REQ-007`   | MUST when behavior or process changes                   | Update `doc/`, READMEs, or help text                                                                  |
| `REQ-008`   | MUST                                                    | Record acceptance criteria and verification evidence before `done`                                    |
| `REQ-009`   | MUST                                                    | Check dependencies and blockers; record a blocker when stuck                                          |
| `REQ-010`   | MUST                                                    | Keep lifecycle history and `updated` dates correct                                                    |
| `REQ-011`   | MUST at archive time                                    | Archive with outcome, evidence, commits, lessons, and follow-ups                                      |
| `REQ-012`   | MUST for size `L`/`XL` or difficulty `hard`             | Record a research entry and link it in `research_ids`                                                 |
| `REQ-013`   | MUST when permissions, ops, FFI, or supply chain change | Add boundary tests and a review note                                                                  |
| `REQ-014`   | MUST                                                    | Report honestly: only claimed results that were observed                                              |
| `REQ-015`   | MUST                                                    | Keep IDs immutable and `WORK.yml` the only tracker                                                    |

Verification entry rules:

- Each entry has `check`, `command`, `expected`, `status`, and `result`.
- Valid statuses: `pending`, `passed`, `failed`, `not_run`, `skipped`.
- `passed`, `failed`, `not_run`, and `skipped` need a non-empty `result`.
- A `done` task needs at least one verification entry, and all must be `passed`.
- If a check cannot run, mark it `not_run` with the reason, and keep the task
  out of `done` unless a waiver is recorded in the acceptance criteria.
- To waive a criterion, set its `status` to `waived` and put the reason in
  `evidence`.

## 7. Research, archive, and discovery

- **Research (`RS-NNN`)** records questions, methods, findings, sources,
  decisions, and open questions. Use it for past-work research and before hard
  or large tasks. Link it with `research_ids` on tasks and `research_refs` on
  archive entries, and list the same links in `linked_task_ids` and
  `linked_archive_ids`. The validator checks both directions.
- **Archive (`ARC-NNN`)** records finished, cancelled, or superseded work. It is
  append-only in spirit: do not delete or rewrite history; correct with a new
  note in `work_log`.
- **Discovery** views in `WORK.yml` list `current`, `ready_now`, `next`,
  `future`, `blocked`, `done_pending_archive`, `completed`, and `research_open`.
  Snapshots must match the records. The validator fails when a snapshot is
  stale.

Run `deno run -A tools/work.ts <view>` or `list` to discover work. Use
`trace <ID>` to walk the single line of effort from goal to evidence.

## 8. IDs, validation, and tooling

- ID formats: `G-NNN`, `FAM-NNN`, `PLAN-NNN`, `T-NNNN`, `REQ-NNN`, `RS-NNN`,
  `ARC-NNN`, `LOG-NNN`, `LOE-NNN`.
- Acceptance criteria IDs are `AC-N` inside a task; verification has no ID
  field; plan milestones use `M-N` inside a plan.
- Allocate the next number as the highest existing number plus one. Never reuse
  a retired or archived ID.
- Validation command:

  ```sh
  deno run -A tools/work.ts validate
  ```

  It checks structure, enums, ID patterns, references in both directions,
  requirement applicability, lifecycle history events and transitions, plan and
  family membership, dependency order and cycles, research link reciprocity,
  archive links, acceptance/verification rules, and discovery snapshots.
  `tools/lint.js` runs the same validation, so CI fails when `WORK.yml` is
  invalid.
- Useful queries: `summary`, `current`, `ready`, `next`, `future`, `blocked`,
  `completed`, `research`, `list`, `show <ID>`, `search <text>`,
  `requirements <T-ID>`, `trace <ID>`, `snapshots [--write]`. All accept
  `--json`.
- Do not edit discovery snapshots by hand. Run
  `deno run -A tools/work.ts snapshots` to print the expected lists, or add
  `--write` to update `WORK.yml` in place. The validator still fails on drift
  and prints the expected snapshot list.
- Editors use `tools/work.schema.json` through the first line of `WORK.yml`:
  `# yaml-language-server: $schema=./tools/work.schema.json`. The work tool
  tests fail when schema enums, required fields, or ID patterns drift from the
  validator.
- Write repository paths from the root in backticks, for example
  `cli/tools/serve.rs`, or as relative Markdown links. Follow the file rename
  checklist in `doc/work-management.md` before you move a tracked file, and run
  the work tool tests to confirm that named paths exist.

## 9. PR and review checklist

Every pull request must satisfy this checklist. Reviewers must reject PRs that
do not.

- [ ] The PR body includes `Work: T-NNNN` (one primary task).
- [ ] `WORK.yml` is updated: status, history, acceptance, verification,
      deliverables, and links.
- [ ] The task's requirement profile and extras are satisfied; evidence is
      recorded.
- [ ] Formatting and linting pass for the changed files.
- [ ] Tests for the changed behavior pass, or the reason they were not run is
      recorded.
- [ ] Docs, research, archive, and discovery snapshots are updated as needed.
- [ ] `deno run -A tools/work.ts validate` passes.

## 10. Exceptions and special cases

- **Read-only answer or explanation:** No task is needed when nothing in the
  repository changes. If the answer produces durable findings, add a research
  entry and link it to related tasks.
- **Documentation-only change:** Use a `docs` profile task. The `doc/`-only CI
  fast path still runs lint, which validates `WORK.yml`. Changes to `AGENTS.md`
  or `WORK.yml` are not part of the `doc/` fast path.
- **Urgent fix:** Create a `P0` task in the same change set. Record the
  verification you could run and the checks you could not run.
- **User asks to skip this process:** You may omit work only if the user
  explicitly narrows the request, but you must still record the task, waiver,
  and true status in `WORK.yml`. Never hide or invent work.
- **Task grows too large:** Split it. Keep the original task linked to the new
  tasks and record the split in history.
- **Work no longer needed:** Archive it with `status: cancelled` and a reason.
- **Reopening work:** Move `done` or `in_review` back to `in_progress`, append a
  `reopened` history event with the reason, and set affected verification and
  acceptance entries back to `pending`.

## 11. Quick reference

```sh
# Discover
deno run -A tools/work.ts summary
deno run -A tools/work.ts current
deno run -A tools/work.ts ready
deno run -A tools/work.ts next
deno run -A tools/work.ts future
deno run -A tools/work.ts completed
deno run -A tools/work.ts research

# Inspect
deno run -A tools/work.ts list --family FAM-005
deno run -A tools/work.ts show T-0021
deno run -A tools/work.ts requirements T-0021
deno run -A tools/work.ts trace PLAN-003
deno run -A tools/work.ts search "jsr cli"

# Validate before finishing
deno run -A tools/work.ts validate
```

The full process, field reference, templates, cadence, and archival rules are in
[`doc/work-management.md`](./doc/work-management.md). `CLAUDE.md` remains the
guide for building and testing. When this file and `WORK.yml` disagree,
`WORK.yml` is the record of truth and `tools/work.ts validate` decides.

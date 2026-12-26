# Work management

This repository keeps all work in one file: [`WORK.yml`](../WORK.yml). The file
records goals, work families, plans, tasks, requirements, research, completed
work, discovery views, and a work log. The mandatory rules are in
[`AGENTS.md`](../AGENTS.md). This guide explains the model and how to operate
it.

The validator and query tool is [`tools/work.ts`](../tools/work.ts). The
repository lint tool runs its validation, so CI fails when `WORK.yml` is not
valid.

```sh
deno run -A tools/work.ts validate
```

Run the tool tests with:

```sh
deno test --config=tools/deno.json --allow-read --allow-write --allow-run tools/work_test.ts
```

## 1. The single line of effort

Every piece of work follows one chain:

```text
goal -> family -> plan -> task -> requirements -> acceptance -> verification
  -> evidence -> archive
                 ^                         |
                 +-------- research --------+

discovery views read every section. work_log records process history.
```

The layers have clear jobs:

| Layer    | ID         | Question it answers                            | Main links                            |
| -------- | ---------- | ---------------------------------------------- | ------------------------------------- |
| Goal     | `G-NNN`    | Why does this work exist?                      | families, research                    |
| Family   | `FAM-NNN`  | What area of the code does this work cover?    | goals, tasks                          |
| Plan     | `PLAN-NNN` | How do we reach the goal in an ordered effort? | goals, families, milestones, tasks    |
| Task     | `T-NNNN`   | What concrete change do we make?               | family, plans, requirements, research |
| Research | `RS-NNN`   | What do we know, and what did we decide?       | tasks, archive entries                |
| Archive  | `ARC-NNN`  | What past work is finished or closed, and why? | tasks, family, goals, research        |
| Log      | `LOG-NNN`  | What process-level change happened?            | any record ID                         |

Rules that protect the chain:

- Every change maps to one primary task. Cite the task in the pull request body
  as `Work: T-NNNN`. Put it in commit bodies when useful, not in the PR title.
- A task belongs to exactly one family and at least one plan. Its family lists
  the task, and each plan lists the task.
- Every plan goal must be a goal of at least one family listed in the plan. A
  task's family must be covered by each plan that lists the task.
- A goal lists its families, and each family lists its goals.
- Links work in both directions for goals and families, families and tasks,
  plans and tasks, tasks and research, and archive entries and research. The
  validator checks all of them.
- Every requirement whose `applies_to` scope covers a task family must be in the
  task's effective requirement set. Profiles are presets; extra `requirements`
  fill gaps.
- Large or hard work needs a research record before it can be `ready`.
- Completed work moves to the archive. IDs never change and are never reused.
- Discovery snapshots must match the records. The validator fails on drift.
- `WORK.yml` is the only tracker. Issues, pull requests, and chat threads link
  to it. They do not replace it.

## 2. File layout and editing rules

`WORK.yml` has this top-level order:

1. `work`
2. `goals`
3. `families`
4. `plans`
5. `tasks`
6. `requirements`
7. `requirement_profiles`
8. `research`
9. `archive`
10. `discovery`
11. `work_log`

Editing rules:

- Keep the file valid YAML. Use the repository formatter for style.
- Write dates as single-quoted ISO dates: `'2026-12-22'`.
- Quote commit hashes that contain only digits. YAML reads `235384119` as a
  number, not a string.
- Keep entries in ID order inside each section.
- Add new records. Do not renumber or delete existing records.
- Use `./x fmt` or `deno run -A tools/format.js` to format. For a focused check,
  run `dprint check` on the changed files.
- Run `deno run -A tools/work.ts validate` after every edit to `WORK.yml`.
- An unknown top-level key or an unknown field on a record produces a warning. A
  missing required section or field is an error.

### Editor setup

`tools/work.schema.json` describes `WORK.yml` for editors that support JSON
Schema, such as the VS Code YAML extension, JetBrains IDEs, and Neovim with
`yaml-language-server`. `WORK.yml` starts with this modeline:

```yaml
# yaml-language-server: $schema=./tools/work.schema.json
```

The schema covers every section, required field, enum value, and ID pattern. The
validator in `tools/work.ts` is still the authority: `tools/work_test.ts` fails
when schema enums, required fields, properties, or ID patterns drift from the
validator lists. Keep the modeline as the first line of `WORK.yml`. Unknown
fields are warnings, not errors, so the schema may be stricter than validation
for optional extras.

### Path references in docs

`tools/work_test.ts` checks that repository paths named in `AGENTS.md`,
`CLAUDE.md`, `doc/`, and `tools/README.md` exist. Follow these rules:

- Write repository paths from the repository root in backticks, for example
  `cli/tools/serve.rs`, or as a relative Markdown link from the current file.
- Do not write a partial path such as `src/defs.rs` without its parent. The test
  resolves the legacy `libs/cli_parser` shorthand for `src/defs.rs`,
  `src/convert.rs`, and `src/parse.rs` against `libs/cli_parser/`. Prefer the
  full root path in new text.
- Do not put commands, URLs, branch names, or placeholders in the path position.
  Write placeholders with angle brackets: `feature/<name>`, `T-NNNN`, `<ID>`.
- Bare names with no slash, such as `package.json`, `flags.rs`, or `build/`, are
  names relative to a directory named earlier in the text. The test ignores
  them.
- Rename or delete a named file only after you update every reference. Run the
  work tool tests to confirm.

### Renaming a tracked file

When you rename or move a tracked file, do all of these steps in one change:

1. Rename with `git mv old new` so git history follows the file.
2. Search for the old path with `rg -F "old/path"` and update every reference:
   code imports, config paths, CI workflows, and scripts.
3. Update docs: `doc/`, `AGENTS.md`, `CLAUDE.md`, `tools/README.md`, and any
   comment that names the file.
4. Update lint allowlists and tool defaults that name the path, such as
   `tools/lint.js`, `tools/format.js`, `.dprint.json`, and `deno.json` entries.
5. Update tracker fields in `WORK.yml`: task `scope`, research sources, archive
   evidence, and `links` that name the old path. Record the rename in the task
   history.
6. Update tests and fixtures that read, copy, lint, or assert the path,
   including the path check in `tools/work_test.ts`.
7. Run `deno run -A tools/work.ts validate`, the formatter and lint on changed
   files, and the focused tests for the moved code.
8. Search again with `rg -F "old/path"`. Only historical records (archive,
   research, changelog) may still name the old path, and they must say it was
   renamed.

## 3. Field reference

### 3.1 `work`

The `work` block defines the schema version, rules, and cadence.

| Field                   | Required | Contents                                                         |
| ----------------------- | -------- | ---------------------------------------------------------------- |
| `schema_version`        | yes      | Must be `'1.0.0'`.                                               |
| `tracker`               | yes      | Must be `WORK.yml`.                                              |
| `repository`            | yes      | Repository owner and name.                                       |
| `created`, `updated`    | yes      | ISO dates. `updated` must not be earlier than any work log date. |
| `baseline`              | yes      | `commit`, `release`, and `release_date` of the seed baseline.    |
| `owner`                 | yes      | Group that owns the process.                                     |
| `single_line_of_effort` | yes      | `id` (`LOE-NNN`), `name`, `statement`, `chain`, `rules`.         |
| `id_formats`            | yes      | Map of ID format strings.                                        |
| `states`                | yes      | `tasks`, `archive`, and `research` status definitions.           |
| `transitions`           | yes      | List of `{from, to, requires}` transitions.                      |
| `archive_policy`        | yes      | `trigger` and `requirements` for moving work to the archive.     |
| `review_cadence`        | yes      | `per_change`, `weekly`, `per_release`, `quarterly`.              |

### 3.2 Goals (`G-NNN`)

| Field              | Required | Notes                                                   |
| ------------------ | -------- | ------------------------------------------------------- |
| `id`               | yes      | `G-NNN`.                                                |
| `title`            | yes      | Short outcome name.                                     |
| `statement`        | yes      | What success means for the repository.                  |
| `status`           | yes      | `active`, `planned`, `paused`, `achieved`, `retired`.   |
| `horizon`          | yes      | `current`, `next`, or `future`.                         |
| `owner`            | yes      | Accountable group or role.                              |
| `family_ids`       | yes      | Families that serve this goal. Must match family links. |
| `success_measures` | yes      | Observable measures of success.                         |
| `research_ids`     | no       | Research records that inform the goal.                  |
| `updated`          | yes      | ISO date of the last change.                            |

### 3.3 Families (`FAM-NNN`)

| Field           | Required | Notes                                                       |
| --------------- | -------- | ----------------------------------------------------------- |
| `id`            | yes      | `FAM-NNN`.                                                  |
| `name`          | yes      | Short area name.                                            |
| `summary`       | yes      | What the area covers.                                       |
| `goal_ids`      | yes      | Goals served by this family. Must match goal links.         |
| `status`        | yes      | `active`, `planned`, `paused`, `retired`.                   |
| `scope`         | yes      | Paths, crates, or surfaces in the area.                     |
| `task_ids`      | yes      | Live tasks in this family. Must match task `family` fields. |
| `current_focus` | yes      | Short note on the present focus.                            |
| `risks`         | no       | Known risks for the area.                                   |
| `updated`       | yes      | ISO date of the last change.                                |

### 3.4 Plans (`PLAN-NNN`) and milestones

| Field           | Required | Notes                                                                                           |
| --------------- | -------- | ----------------------------------------------------------------------------------------------- |
| `id`            | yes      | `PLAN-NNN`.                                                                                     |
| `title`         | yes      | Short plan name.                                                                                |
| `objective`     | yes      | What the plan delivers.                                                                         |
| `status`        | yes      | `draft`, `active`, `paused`, `completed`, `cancelled`.                                          |
| `goal_ids`      | yes      | Goals served by the plan. Each must be a goal of a listed family.                               |
| `family_ids`    | yes      | Families covered by the plan. Every plan task must be in one.                                   |
| `milestones`    | yes      | Non-empty list of `{id: M-N, title, status, task_ids}`. Each milestone needs at least one task. |
| `task_ids`      | yes      | Live tasks in the plan. Must match task `plan_ids`.                                             |
| `exit_criteria` | yes      | Conditions for completing the plan.                                                             |
| `risks`         | no       | Plan risks.                                                                                     |
| `research_ids`  | no       | Research that informs the plan.                                                                 |
| `updated`       | yes      | ISO date of the last change.                                                                    |

Milestone status values: `pending`, `in_progress`, `done`, `blocked`. Each
milestone task must also appear in the plan `task_ids`.

### 3.5 Tasks (`T-NNNN`)

Required fields:

`id`, `title`, `family`, `plan_ids`, `status`, `priority`, `size`, `difficulty`,
`horizon`, `owner`, `created`, `updated`, `profile`, `summary`, `scope`,
`deliverables`, `acceptance_criteria`, `verification`, `history`.

Optional fields:

`requirements`, `research_ids`, `depends_on`, `blocks`, `blocker`, `risks`,
`links`.

| Field                 | Values or shape                                                    | Rules                                                                                                         |
| --------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `id`                  | `T-NNNN`                                                           | Unique. Never reused.                                                                                         |
| `family`              | `FAM-NNN`                                                          | One family. Must list this task.                                                                              |
| `plan_ids`            | list of `PLAN-NNN`                                                 | At least one. Each plan must cover the family and list the task.                                              |
| `status`              | `proposed`, `ready`, `in_progress`, `blocked`, `in_review`, `done` | See section 4.                                                                                                |
| `priority`            | `P0`, `P1`, `P2`, `P3`                                             | `P0` is urgent.                                                                                               |
| `size`                | `XS`, `S`, `M`, `L`, `XL`                                          | `L` and `XL` need research before `ready`.                                                                    |
| `difficulty`          | `simple`, `moderate`, `hard`                                       | `hard` needs research before `ready`.                                                                         |
| `horizon`             | `current`, `next`, `future`                                        | Used by discovery views.                                                                                      |
| `owner`               | name or role                                                       | Use `'unassigned'` until claimed. A warning fires if an active task is unassigned.                            |
| `created`             | ISO date                                                           | Set once.                                                                                                     |
| `updated`             | ISO date                                                           | Must equal the last history date. Must not be before `created`.                                               |
| `profile`             | profile in `requirement_profiles`                                  | Required profiles: `default`, `docs`, `cli`, `runtime`, `process`.                                            |
| `requirements`        | list of `REQ-NNN`                                                  | Extra requirements added to the profile set.                                                                  |
| `research_ids`        | list of `RS-NNN`                                                   | Must be non-empty for `ready`/`in_progress`/`in_review`/`done` when size is `L`/`XL` or difficulty is `hard`. |
| `summary`             | text                                                               | What to do and why.                                                                                           |
| `scope`               | list of paths or areas                                             | Non-empty.                                                                                                    |
| `deliverables`        | list of strings                                                    | Non-empty. Observable outputs.                                                                                |
| `acceptance_criteria` | list of objects                                                    | Non-empty. See below.                                                                                         |
| `verification`        | list of objects                                                    | See below.                                                                                                    |
| `depends_on`          | list of task IDs                                                   | Must match the other task's `blocks`. No cycles.                                                              |
| `blocks`              | list of live task IDs                                              | Must match the other task's `depends_on`.                                                                     |
| `blocker`             | text                                                               | Required when `status` is `blocked`. A warning fires if set elsewhere.                                        |
| `risks`               | list of strings                                                    | Optional.                                                                                                     |
| `links`               | list of `{kind, ref, note?}`                                       | Kinds: `pr`, `commit`, `issue`, `doc`, `path`, `url`, `spec`, `other`.                                        |
| `history`             | list of `{date, event, note}`                                      | See section 4.                                                                                                |

Each acceptance criterion has this shape:

```yaml
- id: AC-1
  criterion: 'Short, observable condition.'
  status: pending # pending | met | waived
  evidence: ''
```

Rules for acceptance criteria:

- IDs are `AC-N` and unique inside the task.
- `met` and `waived` need non-empty `evidence`.
- `waived` evidence states why the criterion is not met and who accepted it.
- A `done` task needs every criterion `met` or `waived`.

Each verification entry has this shape:

```yaml
- check: 'Run focused unit tests'
  command: './x test-unit structured_clone'
  expected: 'All matching tests pass'
  status: pending # pending | passed | failed | not_run | skipped
  result: ''
```

Rules for verification:

- `result` is required for `passed`, `failed`, `not_run`, and `skipped`.
- Record what you saw: a short pass count, failure summary, or skip reason.
- A `done` task needs at least one verification entry, and all entries must be
  `passed`.
- Do not mark a check `passed` unless it ran and passed. Record checks you could
  not run as `not_run` with the reason.

Dependency rules:

- `depends_on` and `blocks` are two sides of one relation. Update both tasks.
- Before a task may be `ready`, `in_progress`, `in_review`, or `done`, each
  dependency must be `done` or archived with an archive `task_ref`.
- Self-dependencies, unknown IDs, and cycles fail validation.
- New work does not start on a blocked dependency. Keep the task `proposed` or
  `blocked` until the dependency clears.

### 3.6 Requirements (`REQ-NNN`) and profiles

| Field          | Required | Notes                                                            |
| -------------- | -------- | ---------------------------------------------------------------- |
| `id`           | yes      | `REQ-NNN`.                                                       |
| `title`        | yes      | Short rule name.                                                 |
| `category`     | yes      | `process`, `quality_gate`, `verification`, `delivery`, `safety`. |
| `rule`         | yes      | `MUST`, `SHOULD`, or `MAY`.                                      |
| `statement`    | yes      | The requirement itself.                                          |
| `verification` | yes      | How a reviewer or tool checks it.                                |
| `evidence`     | yes      | What the task or PR must record.                                 |
| `applies_to`   | no       | Scope: `all` or family IDs. Covers which tasks must include it.  |

`requirement_profiles` maps a profile name to a list of requirement IDs. The
effective requirement set for a task is the union of its profile list and its
own `requirements` list. The set must include `REQ-001` and every requirement
whose `applies_to` includes `all` or the task family. The validator checks this
on every task. Unknown scope values fail validation. The validator warns when a
requirement is not used by any profile or task.

### 3.7 Research (`RS-NNN`)

| Field                | Required | Notes                                                                                                         |
| -------------------- | -------- | ------------------------------------------------------------------------------------------------------------- |
| `id`                 | yes      | `RS-NNN`.                                                                                                     |
| `title`              | yes      | Short topic.                                                                                                  |
| `status`             | yes      | `open`, `active`, `concluded`, `superseded`.                                                                  |
| `question`           | yes      | The question the research answers.                                                                            |
| `context`            | yes      | Why the question matters now.                                                                                 |
| `method`             | yes      | What was read, run, or measured.                                                                              |
| `findings`           | yes      | Non-empty list of findings.                                                                                   |
| `sources`            | yes      | Non-empty list of `{kind, ref, note?}`. Kinds: `commit`, `file`, `doc`, `tool`, `review`, `release`, `other`. |
| `decisions`          | yes      | List. May be empty while open.                                                                                |
| `open_questions`     | yes      | List. May be empty when concluded.                                                                            |
| `linked_task_ids`    | yes      | List of task IDs. May be empty.                                                                               |
| `linked_archive_ids` | yes      | List of archive IDs. May be empty.                                                                            |
| `opened`             | yes      | ISO date.                                                                                                     |
| `updated`            | yes      | ISO date, not before `opened`.                                                                                |

Link reciprocity: every task `research_ids` entry must appear in that research
record's `linked_task_ids`, and every task in `linked_task_ids` must list the
record in `research_ids`. The same two-way rule applies to archive
`research_refs` and research `linked_archive_ids`. The validator fails when
either side is missing.

### 3.8 Archive (`ARC-NNN`)

| Field                | Required | Notes                                                        |
| -------------------- | -------- | ------------------------------------------------------------ |
| `id`                 | yes      | `ARC-NNN`.                                                   |
| `title`              | yes      | Short name of the closed work.                               |
| `status`             | yes      | `completed`, `cancelled`, or `superseded`.                   |
| `closed`             | yes      | ISO date when the work closed.                               |
| `family`             | yes      | Family of the work.                                          |
| `goal_ids`           | yes      | Non-empty list. Each must be a goal of the family.           |
| `summary`            | yes      | What the work was.                                           |
| `outcome`            | yes      | What happened and what remains.                              |
| `evidence`           | yes      | Non-empty list of evidence.                                  |
| `commits`            | yes      | List of commit hashes. Quote pure-digit hashes.              |
| `prs`                | no       | List of pull request links or numbers.                       |
| `lessons`            | yes      | Non-empty list of lessons.                                   |
| `follow_up_task_ids` | yes      | Live follow-up tasks. May be empty.                          |
| `research_refs`      | no       | Related research IDs.                                        |
| `task_ref`           | no       | The archived task ID. No live task may hold this ID. Unique. |
| `archived_on`        | yes      | ISO date, not before `closed`.                               |
| `archived_by`        | yes      | Who or what archived the record.                             |

`task_ref` must not match a live task ID, and no two archive entries may share a
`task_ref`. `research_refs` and the research record's `linked_archive_ids` must
match in both directions.

### 3.9 Discovery

`discovery` has three required parts:

- `model`: text that explains how views are computed.
- `views`: non-empty list of views.
- `entry_points`: non-empty list of `{question, view}` or `{question, where}`.

Each view has `id`, `name`, `question`, `section`, optional `selector`, and
`snapshot`.

Allowed selector keys:

| Section    | Selector keys                                                   |
| ---------- | --------------------------------------------------------------- |
| `tasks`    | `status`, `horizon`, `family`, `priority`, `size`, `difficulty` |
| `archive`  | `status`, `family`                                              |
| `research` | `status`                                                        |

Selector values are non-empty lists. A record matches when every selector key
contains the record's value for that field. A view with no selector matches
every record in its section.

Required view IDs: `current`, `ready_now`, `next`, `future`, `blocked`,
`done_pending_archive`, `completed`, `research_open`. The seed file also has
`high_priority`, `security`, and `docs`.

`snapshot` is the sorted list of matching IDs. The validator compares it with
the computed list and prints the expected list when it is stale. Every
`entry_points[].view` must name a real view.

### 3.10 Work log (`LOG-NNN`)

| Field     | Required | Notes                                                                                                                    |
| --------- | -------- | ------------------------------------------------------------------------------------------------------------------------ |
| `id`      | yes      | `LOG-NNN`.                                                                                                               |
| `date`    | yes      | ISO date. Must not be later than `work.updated` (warning).                                                               |
| `actor`   | yes      | Person, role, or agent.                                                                                                  |
| `action`  | yes      | `created`, `updated`, `seed`, `archived`, `researched`, `task_started`, `task_completed`, `review`, `process`, `waiver`. |
| `summary` | yes      | What changed.                                                                                                            |
| `refs`    | yes      | List of known IDs: goals, families, plans, tasks, requirements, research, archive.                                       |

Use `work_log` for process-level changes: adding goals, families, plans, or
requirements; seeding or backfilling research and archive; policy changes;
waivers; and tooling changes to the process. Task status changes belong in the
task `history` list.

## 4. Lifecycle and transitions

Live task statuses:

| Status        | Meaning                    | Entry rule                                                                      | Exit rule                                                             |
| ------------- | -------------------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `proposed`    | Idea or placeholder        | Listed in a family and at least one plan.                                       | Definition complete, or archive as `cancelled`.                       |
| `ready`       | Defined and ready to start | Dependencies are `done` or archived; research exists when required.             | Work starts, or the task becomes blocked.                             |
| `in_progress` | Actively worked            | `owner` set; `started` history event; dependencies are `done` or archived.      | Moves to `in_review`, `done`, `blocked`, `ready`, or archive.         |
| `blocked`     | Cannot proceed             | `blocker` explains why; `blocked` history event.                                | Blocker clears; add `unblocked` and move to `ready` or `in_progress`. |
| `in_review`   | Open for review            | Verification recorded; pending items are warnings, not errors.                  | Moves to `done`, back to `in_progress`, or archive as `cancelled`.    |
| `done`        | Complete and verified      | All criteria `met` or `waived`; all checks `passed`; `updated` matches history. | Moves to the archive, or reopens to `in_progress` with a reason.      |

History events allowed by the validator: `created`, `updated`, `planned`,
`started`, `blocked`, `unblocked`, `review`, `completed`, `archived`,
`reopened`, `cancelled`, `researched`.

History rules:

- The first event must be `created`.
- Events have a `date` and a non-empty `note`.
- Dates must not go backwards.
- The last event date must equal the task `updated` date.
- Append an event for every status change and every material decision.
- The validator derives required events from the status: `planned` for `ready`
  or later, `started` for `in_progress` or later, `review` for `in_review`,
  `completed` after `started` for `done`, and `blocked` for `blocked`.

`work.transitions` is enforced, not just documented. It must contain the
canonical pairs: `proposed -> ready | archived`,
`ready -> in_progress |
blocked | proposed`,
`in_progress -> in_review | done | blocked | ready |
archived`,
`blocked -> ready | in_progress | archived`,
`in_review -> done |
in_progress | archived`, and
`done -> archived | in_progress`. Other pairs fail validation.

Common flows:

- Start: `ready -> in_progress`. Set `owner`, add a `started` event, set
  `updated`, and refresh discovery snapshots.
- Submit: `in_progress -> in_review`. Add a `review` event with the PR link.
  Record verification results. Pending items produce warnings at this stage.
- Complete: `in_review -> done` or `in_progress -> done`. Meet every criterion
  or record a waiver. Pass every check. Add a `completed` event. Refresh
  snapshots. `done_pending_archive` now lists the task.
- Block: set `blocked`, fill `blocker`, add a `blocked` event, refresh views.
- Unblock: clear `blocker`, add an `unblocked` event, set `ready` or
  `in_progress`.
- Reopen: `done -> in_progress`. Add a `reopened` event with the reason. Reset
  affected criteria and verification entries to `pending`.
- Cancel: live task statuses have no `cancelled` state. Create an archive entry
  with `status: cancelled`, set `task_ref`, and remove the task from `tasks`,
  the family `task_ids`, and the plan `task_ids` in the same edit.
- Archive: follow section 7.

## 5. Requirements, acceptance, and verification

The seed requirements cover the full work loop:

| ID        | Rule | Summary                                                                                |
| --------- | ---- | -------------------------------------------------------------------------------------- |
| `REQ-001` | MUST | Map every change to a task and update `WORK.yml` in the same change.                   |
| `REQ-002` | MUST | Format changed files before commit.                                                    |
| `REQ-003` | MUST | Lint the changed area: JS/TS only or full lint for Rust changes.                       |
| `REQ-004` | MUST | Compile-check affected Rust crates with `cargo check` or `./x check`.                  |
| `REQ-005` | MUST | Run the focused test that covers the changed behavior.                                 |
| `REQ-006` | MUST | Add or update a spec test for CLI-visible behavior.                                    |
| `REQ-007` | MUST | Update docs, READMEs, or help text when behavior or process changes.                   |
| `REQ-008` | MUST | Record acceptance criteria and verification results before `done`.                     |
| `REQ-009` | MUST | Respect dependencies; record blockers.                                                 |
| `REQ-010` | MUST | Keep lifecycle history and `updated` dates correct.                                    |
| `REQ-011` | MUST | Archive with outcome, evidence, commits, lessons, and follow-ups.                      |
| `REQ-012` | MUST | Research size `L`/`XL` or `hard` work before `ready`.                                  |
| `REQ-013` | MUST | Add boundary tests and a review note for permission, op, FFI, or supply-chain changes. |
| `REQ-014` | MUST | Report honestly: claim only results you observed.                                      |
| `REQ-015` | MUST | Keep IDs immutable and `WORK.yml` the only tracker.                                    |

Profiles:

| Profile   | Intended for                                       | Change from `default`                 |
| --------- | -------------------------------------------------- | ------------------------------------- |
| `default` | Any change not covered by a narrower profile.      | Base set.                             |
| `docs`    | Documentation and guides.                          | Adds `REQ-007`; drops `REQ-004`.      |
| `cli`     | CLI, tools, flags, and subcommands.                | Adds `REQ-006`, `REQ-007`, `REQ-013`. |
| `runtime` | Runtime, extensions, libraries, and resolver work. | Adds `REQ-007`, `REQ-013`.            |
| `process` | Work process, CI, and repository tooling.          | Adds `REQ-007`; drops `REQ-004`.      |

Use `deno run -A tools/work.ts requirements T-NNNN` to see the effective set for
a task. The validator derives the required set from `applies_to`: every
requirement whose `applies_to` includes `all` or the task family must be in the
effective set. Profiles are presets. Add missing IDs to the task `requirements`
list when a rule applies, for example `REQ-013` on a parser change.

Minimum verification by change type:

| Change type        | Minimum checks                                                                             |
| ------------------ | ------------------------------------------------------------------------------------------ |
| Docs or process    | Work validation, formatter check, link and command check.                                  |
| JS/TS tools        | `deno lint --config=tools/deno.json <files>`, `deno check`, and a run of the tool command. |
| Rust crate or CLI  | `cargo check -p <crate>` and the focused test or spec command.                             |
| CLI-visible change | A spec test under `tests/specs/` plus the focused spec run.                                |
| Security boundary  | Negative tests for deny or malformed input, plus the focused suite.                        |
| Process tooling    | Validator run, lint or format check, and an example command.                               |

A task can record checks that could not run. Use `not_run` and state the reason.
A task cannot become `done` with a `not_run` entry unless the related acceptance
criterion is explicitly waived with evidence. A waiver must name the gap and who
accepted it.

## 6. Research over past work

Research turns questions and past work into recorded facts. Use it when:

- a task is size `L` or `XL`, or difficulty `hard`, before the task is `ready`;
- a decision is needed and the options are not clear;
- you investigate history, an old feature, or repeated failures;
- an archive entry has open lessons that need a plan.

Method:

1. Frame one question in `question`. Put the trigger and constraints in
   `context`.
2. Say what you read or ran in `method`.
3. List each fact as a short `finding`.
4. Link every source in `sources` with a `kind` and a stable `ref`. Use real
   commit hashes, file paths, docs, commands, or the review that produced the
   finding.
5. Record each choice in `decisions`. Record gaps in `open_questions`.
6. Link affected tasks in `linked_task_ids` and past work in
   `linked_archive_ids`. Update each linked task `research_ids` and archive
   `research_refs` too; the validator checks both directions.
7. Set `status` and dates. Use `open` or `active` while work continues, and
   `concluded` when findings and decisions are recorded. A concluded record may
   keep open questions.

To research past work:

- Find archive entries with `completed` or `trace <ARC-ID>`, then follow
  `research_refs`, `follow_up_task_ids`, and `lessons`.
- Search all sections with `search <text>`.
- Read the linked commits and files again before trusting an old finding. Note
  the current state.
- If a conclusion changes, add a new research record and mark the old one
  `superseded` with a link to the new ID. Do not erase the old record.

## 7. Archive policy and backfill

Archive policy from `WORK.yml`:

- Trigger: archive a `done` task at the next release or 30 days after
  completion, whichever comes first. Archive cancelled or superseded work
  immediately.
- Requirements:
  - Copy outcome, evidence, commits, lessons, follow-ups, and research links
    into an `ARC-NNN` record.
  - Set `task_ref` to the archived task ID when the work came from a task.
  - Remove the task from `tasks`, the family `task_ids`, and the plan `task_ids`
    in the same edit.
  - Never delete or reuse the task ID.

Steps to archive a done task:

1. Confirm all acceptance criteria and verification entries are final.
2. Pick the next free `ARC-NNN`.
3. Create the archive entry with the task's family and goals, a summary, the
   outcome, concrete evidence, real commit hashes, lessons, live follow-up
   tasks, research links, `task_ref`, `archived_on`, and `archived_by`.
4. Remove the task entry. Remove its ID from the family and every plan that
   listed it, and from each milestone task list. If removal empties a milestone,
   move or archive the milestone in the same edit so every milestone still lists
   at least one live plan task.
5. Update discovery snapshots: the task leaves `done_pending_archive` (or any
   other task view) and the archive entry joins `completed`. Run the validator
   and copy any expected snapshot it prints.
6. Add a `work_log` entry with action `archived` when the archive changes plan
   or process knowledge.
7. Run `deno run -A tools/work.ts validate`.

To archive cancelled or superseded work:

- Use `status: cancelled` or `status: superseded`.
- Explain the reason in `outcome`. For `superseded`, name the replacement task,
  plan, or research record and link it.
- Set `closed` to the date the decision was made. Set `archived_on` to today.
- Keep the lessons list non-empty, even for cancelled work: say what stopped it
  and what would change the decision.

Backfilling past work:

- Choose coherent changes: a feature, an upgrade, a rollback, or a large
  refactor. Do not create one archive entry per commit.
- Use the commit history, release notes, and file evidence. Verify that each
  commit hash exists.
- Use the current family and goal IDs so the archive joins the line of effort.
- Connect open follow-ups to live tasks instead of adding new hidden work.
- Record the research that came from the review, or create it.
- Add a `work_log` entry with action `archived` or `researched`.

The seed file has 10 archive entries (`ARC-001` through `ARC-010`) and 12
research records (`RS-001` through `RS-012`) from the baseline review.

## 8. Discovery

Discovery makes completed, current, and future work visible from the same
records.

| View ID                | Section    | Selector                                     | Purpose                                          |
| ---------------------- | ---------- | -------------------------------------------- | ------------------------------------------------ |
| `current`              | `tasks`    | status `in_progress`, `in_review`, `blocked` | Work in flight now.                              |
| `ready_now`            | `tasks`    | status `ready`, horizon `current`            | Best tasks to start first.                       |
| `next`                 | `tasks`    | status `ready`, horizon `next`               | Prepared work for the next horizon.              |
| `future`               | `tasks`    | status `proposed`                            | Ideas and future proposals.                      |
| `blocked`              | `tasks`    | status `blocked`                             | Work that cannot move.                           |
| `done_pending_archive` | `tasks`    | status `done`                                | Finished work that still needs an archive entry. |
| `completed`            | `archive`  | no selector                                  | All archived work.                               |
| `research_open`        | `research` | status `open`, `active`                      | Questions that still need answers.               |
| `high_priority`        | `tasks`    | priority `P0`, `P1`                          | Urgent and important work.                       |
| `security`             | `tasks`    | family `FAM-004`                             | Permission and op surface work.                  |
| `docs`                 | `tasks`    | family `FAM-012`                             | Documentation and process work.                  |

Commands:

```sh
# Views
deno run -A tools/work.ts current
deno run -A tools/work.ts ready
deno run -A tools/work.ts next
deno run -A tools/work.ts future
deno run -A tools/work.ts blocked
deno run -A tools/work.ts completed
deno run -A tools/work.ts research

# Lists and records
deno run -A tools/work.ts list --status ready --family FAM-003
deno run -A tools/work.ts list --priority P1 --horizon next
deno run -A tools/work.ts show T-0012
deno run -A tools/work.ts show RS-010

# Search, requirements, and trace
deno run -A tools/work.ts search "structured clone"
deno run -A tools/work.ts requirements T-0015
deno run -A tools/work.ts trace G-002
deno run -A tools/work.ts trace FAM-003
deno run -A tools/work.ts trace PLAN-004
deno run -A tools/work.ts trace T-0015
deno run -A tools/work.ts trace ARC-001
```

Archived task IDs also work with `show`, `requirements`, and `trace`. They
resolve through the archive `task_ref` and print the archive entry.

Every command accepts `--json` and `--file <path>`. Use `--json` for scripts and
agents.

To add a view:

1. Add an entry under `discovery.views` with `id`, `name`, `question`,
   `section`, `selector`, and `snapshot`.
2. Run the validator. It prints the expected snapshot list if yours is wrong.
3. Add an entry point if people should find the view from a common question.

To keep snapshots current:

- Run `deno run -A tools/work.ts snapshots` to print the expected snapshot list
  for every discovery view. Add `--json` for scripts.
- Run `deno run -A tools/work.ts snapshots --write` to update the snapshots in
  `WORK.yml` in place. The command updates only the `snapshot` lists before
  `entry_points`, validates the result, and fails without writing when the text
  cannot be updated safely.
- Run it after any status, horizon, priority, family, or date change that
  affects a selector, then run `deno run -A tools/work.ts validate`.
- Do not edit snapshot lists by hand. The validator still fails on drift and
  prints the expected list.
- Never change a selector just to make a snapshot pass. Change the selector when
  the question changes, and say so in `work_log`.

## 9. Operating loop

Follow this loop for every unit of work.

1. Orient. Read `AGENTS.md`, `WORK.yml`, `CLAUDE.md`, and the area docs. Run
   `deno run -A tools/work.ts summary`.
2. Discover. Run `current`, `ready`, `next`, and `search`. Use an existing task
   when it fits.
3. Claim or create. Find the next free ID. Add the task with complete
   definition, family, plan, profile, research, criteria, and verification. Set
   `status: ready` only when dependencies and research are in place.
4. Start. Set `in_progress`, set `owner`, append a `started` event, set
   `updated`, and refresh snapshots (`current` gains the task, `ready_now` or
   `next` loses it).
5. Execute. Keep the change focused. Add follow-up tasks for unrelated work.
6. Verify. Run each check. Record the exact command, status, and short result.
   Meet each criterion and write evidence. Waive only with a reason.
7. Close. Add a `completed` event, set `status: done`, set `updated`, refresh
   snapshots (`done_pending_archive` gains the task), and validate.
8. Archive. Apply the archive policy. Remove the live task, add the archive
   entry, refresh snapshots, and validate.
9. Report. State the task ID, what changed, checks run and results, checks not
   run, and follow-ups.

Quick recipes:

- Blocked: set `blocked`, fill `blocker`, add a `blocked` event, validate.
- Unblocked: clear `blocker`, add `unblocked`, set `ready` or `in_progress`,
  validate.
- Split a task: create the new task, link both ways with `depends_on` and
  `blocks` if needed, add a note to both histories, and update the family, plan,
  and snapshots.
- Urgent fix: create a `P0` task in the same change set, run the checks you can,
  and record what you could not run.
- Read-only answer: no task is needed when the repository does not change. If
  the answer creates durable findings, add a research record and link it.

## 10. Roles, cadence, and metrics

Roles:

| Role                  | Duties                                                                    |
| --------------------- | ------------------------------------------------------------------------- |
| Task owner            | Keeps the task definition, history, evidence, and status true.            |
| Family and plan owner | Reviews scope, priorities, links, and risks in the area.                  |
| Reviewer              | Checks the PR checklist, the evidence, and the honesty of the record.     |
| Release manager       | Archives done tasks at release, updates milestones, and checks lessons.   |
| Coding agent          | Reads `AGENTS.md`, uses `tools/work.ts`, records evidence, and validates. |

Cadence from `work.review_cadence`:

| When        | Action                                                                            |
| ----------- | --------------------------------------------------------------------------------- |
| Per change  | Update `WORK.yml` and run `deno run -A tools/work.ts validate`.                   |
| Weekly      | Review `current`, `blocked`, and `next`; record stale or stalled work.            |
| Per release | Archive done tasks, update plan milestones, and record release-level lessons.     |
| Quarterly   | Review goals, families, research, and archive coverage; prune or add future work. |

Metrics to watch:

- `summary`: counts by status, horizon, and priority; tasks in flight.
- Ready queue size and age: tasks in `ready_now` and `next`.
- Work in progress: tasks in `current`. Keep one active task per owner unless
  the work is small and independent.
- Blocked count and blocker age.
- Done pending archive: keep at zero at release.
- Research coverage: large or hard tasks without research. The validator blocks
  these at `ready`.
- Waiver count: list waived criteria in the weekly review.
- Schema health: validation errors and warnings. Target zero.

## 11. Enforcement and integration

- `tools/lint.js` imports `assertValidWork` from `tools/work.ts` and runs it on
  every lint invocation. A broken `WORK.yml` fails lint and CI. The validator
  enforces requirement applicability, lifecycle events, canonical transitions,
  and research link reciprocity, not only shape.
- `tools/lint.js` allows `AGENTS.md` and `WORK.yml` as top-level entries.
- `CLAUDE.md`, `doc/README.md`, and `tools/README.md` point to the process.
- The docs-only CI fast path applies to changes under `doc/`. Changes to
  `AGENTS.md` or `WORK.yml` are not docs-only and run the normal pipeline.
- Pull requests must put `Work: T-NNNN` in the body. Reviewers reject PRs that
  do not update the task record.
- A pull request that touches tooling, docs, or code and does not update
  `WORK.yml` fails review even when lint passes.

PR checklist:

- [ ] Body includes `Work: T-NNNN`.
- [ ] Task status, history, criteria, verification, and `updated` are current.
- [ ] Requirement profile and extra requirements are satisfied.
- [ ] Formatting and linting pass for changed files.
- [ ] Focused tests pass, or the gap is recorded.
- [ ] Docs, research, archive, and snapshots are updated.
- [ ] `deno run -A tools/work.ts validate` passes.

## 12. Templates

New task:

```yaml
tasks:
  - id: T-00XX
    title: 'Short action title'
    family: FAM-00N
    plan_ids:
      - PLAN-00N
    status: proposed
    priority: P2
    size: S
    difficulty: simple
    horizon: next
    owner: 'unassigned'
    created: 'YYYY-MM-DD'
    updated: 'YYYY-MM-DD'
    profile: default
    research_ids: []
    summary: 'What to change and why.'
    scope:
      - path/to/area
    deliverables:
      - 'Observable output.'
    acceptance_criteria:
      - id: AC-1
        criterion: 'Observable condition that proves the work.'
        status: pending
        evidence: ''
    verification:
      - check: 'Run focused tests'
        command: 'exact command'
        expected: 'All matching tests pass'
        status: pending
        result: ''
    history:
      - date: 'YYYY-MM-DD'
        event: created
        note: 'Why this task exists and what it covers.'
```

Add the task ID to the family `task_ids`, every plan `task_ids`, and any
milestones. Refresh discovery snapshots.

New research:

```yaml
research:
  - id: RS-0XX
    title: 'Short topic'
    status: active
    question: 'One clear question?'
    context: 'Why this matters and what triggered it.'
    method: 'What was read, run, or measured.'
    findings:
      - 'A fact with a stable source.'
    sources:
      - kind: file
        ref: path/to/file
      - kind: commit
        ref: abc123def
    decisions: []
    open_questions:
      - 'What remains unknown?'
    linked_task_ids: []
    linked_archive_ids: []
    opened: 'YYYY-MM-DD'
    updated: 'YYYY-MM-DD'
```

New archive entry:

```yaml
archive:
  - id: ARC-0XX
    title: 'Name of the closed work'
    status: completed
    closed: 'YYYY-MM-DD'
    family: FAM-00N
    goal_ids:
      - G-00N
    summary: 'What the work was.'
    outcome: 'What shipped and what remains.'
    evidence:
      - 'Observed evidence and where to find it.'
    commits:
      - abc123def
    lessons:
      - 'What to keep or change next time.'
    follow_up_task_ids:
      - T-00XX
    research_refs:
      - RS-0XX
    task_ref: T-00XX
    archived_on: 'YYYY-MM-DD'
    archived_by: 'name or agent'
```

New work log entry:

```yaml
work_log:
  - id: LOG-0XX
    date: 'YYYY-MM-DD'
    actor: 'name or agent'
    action: process
    summary: 'What changed in the work process or records.'
    refs:
      - T-00XX
      - RS-0XX
```

## 13. Worked example: T-0012

T-0012 is the resolver `todo!()` task in `FAM-003` and `PLAN-004`.

1. Discover it with `deno run -A tools/work.ts ready`. It appears under
   `ready_now` because its horizon is `current`.
2. Claim it: set `owner`, set `status: in_progress`, add a `started` history
   event with today's date, and set `updated` to that date. Update snapshots:
   `current` gains T-0012 and `ready_now` loses it. Validate.
3. Do the work: replace the `todo!()` with an error and add a unit test.
4. Verify: run `cargo test -p node_resolver` and `cargo check -p node_resolver`.
   Set each verification entry to `passed` with a short result such as
   `passed (N tests)`. Set each acceptance criterion to `met` with evidence that
   names the file or test.
5. Complete: set `status: done`, add a `completed` history event, and set
   `updated`. Update snapshots: `done_pending_archive` gains T-0012. Validate.
6. Archive at release or after 30 days: create `ARC-011` with a `task_ref` of
   T-0012, the family `FAM-003`, goal `G-002`, evidence, the real commit hash,
   lessons, and follow-ups. Remove T-0012 from `tasks`,
   `families[FAM-003].task_ids`, `plans[PLAN-004].task_ids`, and any milestone.
   Update `completed` and remove T-0012 from `done_pending_archive`. Validate.

## 14. Troubleshooting and FAQ

**The validator says a snapshot is out of date.** Copy the expected list from
the error into the view `snapshot`. Do not guess. Run the validator again after
the edit.

**How do I quit a task?** Archive it with `status: cancelled`. Live tasks have
no `cancelled` status. Record the reason in `outcome` and keep the lessons list
non-empty.

**A check could not run. What do I record?** Set its verification `status` to
`not_run` and put the reason in `result`. Keep the task out of `done` unless the
related acceptance criterion is waived with a clear evidence note.

**Do I need research for a small task?** No. Research is mandatory for size `L`
or `XL`, or difficulty `hard`, before the task is `ready`. Add research for a
small task when a decision or past-work finding matters.

**Can I add an extra requirement?** Yes. Add its `REQ-NNN` ID to the task
`requirements` list. The validator requires every requirement whose `applies_to`
covers the task family; profiles are presets and extras fill gaps. If the rule
applies to many tasks, add a new requirement and profile instead, and record the
change in `work_log`.

**Which IDs do I use?** Pick the next number above the current highest for that
prefix. Never reuse an archived or retired ID. Use `G-`, `FAM-`, `PLAN-`, `T-`,
`REQ-`, `RS-`, `ARC-`, `LOG-`, and `LOE-` formats from `work.id_formats`.

**How do I link an issue or PR?** Add a `links` entry on the task with a `kind`
and `ref`. The task record stays the source of truth. Do not replace the task
with an issue link.

**Can I rename a task title?** Yes. Fix typos and clarify titles. Never change
an ID. Record a real change of scope in the task history.

**The validator warns about an unknown field.** Remove the field or fix the
spelling. Warnings do not fail validation, but keep the file at zero warnings.

**A task no longer fits the plan.** Move it in the same edit: change `plan_ids`,
update both plans' `task_ids`, and confirm the new plan covers the task family
and its goals. Record why in history.

**How do I trace a goal to evidence?** Run
`deno run -A tools/work.ts trace G-NNN`. It lists families, plans, tasks,
research, and archive entries. For one task, run `trace T-NNNN`.

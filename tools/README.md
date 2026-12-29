# Tools

Documentation for various tooling in support of Deno development.

## format.js

This script will format the code (currently using dprint, rustfmt). It is a
prerequisite to run this before code check in.

To run formatting:

```sh
deno run --allow-read --allow-write --allow-run ./tools/format.js
```

## lint.js

This script will lint the code base (currently using deno lint, clippy). It is a
prerequisite to run this before code check in.

To run linting:

```sh
deno run --allow-read --allow-write --allow-run ./tools/lint.js
```

Tip: You can also use cargo to run the current or pending build of the deno
executable

```sh
cargo run -- run --allow-read --allow-write --allow-run ./tools/<script>
```

## work.ts

`work.ts` validates and queries [`WORK.yml`](../WORK.yml), the single work
record for the repository. The rules are in [`AGENTS.md`](../AGENTS.md) and the
guide is in [`doc/work-management.md`](../doc/work-management.md).

Validate the work record (also run by `tools/lint.js`):

```sh
deno run -A tools/work.ts validate
```

Discover and inspect work:

```sh
deno run -A tools/work.ts summary
deno run -A tools/work.ts current
deno run -A tools/work.ts ready
deno run -A tools/work.ts next
deno run -A tools/work.ts future
deno run -A tools/work.ts blocked
deno run -A tools/work.ts completed
deno run -A tools/work.ts research
deno run -A tools/work.ts list --status ready --family FAM-003
deno run -A tools/work.ts show T-0012
deno run -A tools/work.ts search "structured clone"
deno run -A tools/work.ts requirements T-0012
deno run -A tools/work.ts trace T-0012
```

Archived task IDs also work with `show`, `requirements`, and `trace`. They
resolve to the archive entry that names the task in `task_ref`.

Show or update discovery view snapshots:

```sh
deno run -A tools/work.ts snapshots
deno run -A tools/work.ts snapshots --write
```

`snapshots` prints the expected ID list for every discovery view. `--write`
updates the snapshot lists in `WORK.yml` in place and validates the result.

The shape of `WORK.yml` is also described by
[`tools/work.schema.json`](./work.schema.json) for editor autocomplete and
checks. `WORK.yml` starts with
`# yaml-language-server: $schema=./tools/work.schema.json` so editors with YAML
Language Server support use it. The work tool tests fail when the schema and the
validator lists disagree.

The work tool tests also check that repository paths named in `AGENTS.md`,
`CLAUDE.md`, `doc/`, and this file exist. Write root paths in backticks, for
example `cli/tools/serve.rs`, or as relative Markdown links. See
[`doc/work-management.md`](../doc/work-management.md#path-references-in-docs)
for the path rules and the file rename checklist.

Every command accepts `--json` and `--file <path>`.

Run the tool tests:

```sh
deno test --config=tools/deno.json --allow-read --allow-write --allow-run tools/work_test.ts
```

## wgpu_sync.js

`wgpu_sync.js` streamlines updating `deno_webgpu` from
[gfx-rs/wgpu](https://github.com/gfx-rs/wgpu/).

It essentially vendors the `deno_webgpu` tree with a few minor patches applied
on top, somewhat similar to `git subtree`.

1. Update `COMMIT` or `V_WGPU` in `./tools/wgpu_sync.js`
2. Run `./tools/wgpu_sync.js`
3. Double check changes, possibly patch
4. Commit & send a PR with the updates

## copyright_checker.js

`copyright_checker.js` is used to check copyright headers in the codebase.

To run the _copyright checker_:

```sh
deno run --allow-read --allow-run  ./tools/copyright_checker.js
```

Then it will check all code files in the repository and report any files that
are not properly licensed.

## Other tools

- `tools/x.ts` (run as `./x`): task runner for builds, checks, and test suites.
  Run `./x --help` for the command list.
- `tools/work.ts` and `tools/work_test.ts`: work tracker commands and tests (see
  above).
- `tools/work.schema.json`: JSON Schema for `WORK.yml`.
- `tools/check_deno_core_changes.js`: check whether `deno_core` changed for CI.
- `tools/check_docs_only_changes.js`: detect doc-only changes for the CI fast
  path.
- `tools/jsdoc_checker.js`: check JSDoc comments in the codebase.
- `tools/verify_pr_title.js`: check pull request titles.
- `tools/install_jsr_cli.ts`: install the prebuilt jsr CLI binary used by the
  publish and pack tests into `third_party/prebuilt`. The runtime version pin
  and digests are in `cli/tools/jsr_cli.rs` and `cli/jsr_cli_sums.lock`.
- `tools/install_prebuilt.js`: download prebuilt binaries for local builds.
- `tools/ecosystem_compat_tests.ts` and `tools/ecosystem_compat_slack.ts`:
  ecosystem compatibility runner and reporting.
- `tools/update_import_map_for_tests.ts`, `tools/update_node_gyp_for_tests.ts`,
  `tools/update_types_node.ts`, and `tools/update_typescript.md`: update
  generated test and type inputs.
- `tools/upload_wptfyi.js`: upload WPT results.
- `tools/lint_plugins/`: internal lint rules (`prefer_primordials.ts`,
  `no_deno_api_in_polyfills.ts`).
- `tools/release/`: release automation scripts.
- `tools/napi/`: N-API symbol list generation.
- `tools/startup_order/`: startup function order file generation.

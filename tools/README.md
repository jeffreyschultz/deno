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

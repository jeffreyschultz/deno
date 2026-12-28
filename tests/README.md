# Deno Tests

This directory holds the test suites. For what each suite is for and when to
reach for it, see [`doc/testing.md`](../doc/testing.md). This page is the map of
where each suite lives and the command that runs it.

## Suites and commands

| Suite            | Location              | Run with                                               |
| ---------------- | --------------------- | ------------------------------------------------------ |
| Spec tests       | `tests/specs/`        | `./x test-spec <filter>` or `./x test-spec --list`     |
| Unit tests       | `tests/unit/`         | `./x test-unit <filter>` or `./x test-unit --list`     |
| Node unit tests  | `tests/unit_node/`    | `./x test-node <filter>` or `./x test-node --list`     |
| Node compat      | `tests/node_compat/`  | `./x test-compat <filter>` or `./x test-compat --list` |
| Integration      | `tests/integration/`  | `./x test-integration <filter>`                        |
| NAPI             | `tests/napi/`         | `./x test-napi [filter]`                               |
| WPT              | `tests/wpt/`          | `./x test-wpt --all` or `./x test-wpt <filter...>`     |
| Rust crate tests | throughout the crates | `cargo test -p <crate>`, `./x test-core`               |

Run `./x --help` for the full command list, and `./x <command> --help` for
details and examples.

## Spec tests (`tests/specs/`)

The main integration tests. Each test directory contains a `__test__.jsonc`
manifest that describes CLI steps and the expected output (inline or in `.out`
files), using wildcards such as `[WILDCARD]` and `[WILDLINE]`. The name of the
test is the directory name. The manifest schema is
[`tests/specs/schema.json`](specs/schema.json).

To add one, create a directory under `tests/specs/`, add `__test__.jsonc`, add
the input files it needs, and add any expected-output files. Run it with
`./x test-spec <directory-name>`.

## Unit tests (`tests/unit/`, `tests/unit_node/`)

JavaScript/TypeScript tests named `*_test.ts`. `tests/unit/` covers runtime and
web APIs; `tests/unit_node/` covers the `node:*` compatibility layer. Both run
under the cargo test harness, so use `./x test-unit` and `./x test-node` rather
than a bare `deno test`.

## Node compatibility tests (`tests/node_compat/`)

Node.js's own test files, run against Deno to measure compatibility. The runner
and suite live in `tests/node_compat/runner/` (a submodule). Which tests run is
controlled by `tests/node_compat/config.jsonc`; OS-specific skips use per-OS
flags instead of a blanket ignore. Run a subset with `./x test-compat <filter>`.

## Integration tests (`tests/integration/`)

Rust-based end-to-end tests for flows that do not fit the spec format, such as
compile, coverage, LSP, npm, Jupyter, and watcher behavior. Each `*_tests.rs`
file is a module of `#[test]` functions. Run a subset with
`./x test-integration <filter>`.

## Web Platform Tests (`tests/wpt/`)

The upstream Web Platform Tests check standards conformance for web APIs. The
runner is `tests/wpt/wpt.ts`; the suite and manifest live in `tests/wpt/suite/`
and `tests/wpt/runner/`. Run `./tests/wpt/wpt.ts setup` once first (Python 3.11
is required), then run tests with `./x test-wpt --all` or
`./x test-wpt <filter...>`. Flags such as `--release` and `--quiet` pass through
to the runner. See [`tests/wpt/README.md`](wpt/README.md) for details.

## Rust tests

Standard `cargo test`, plus `cargo nextest` for the `deno_core` and related
crates via `./x test-core`. Lower-layer crates under `libs/` are designed to be
testable in isolation; some need a sibling crate co-selected to compile. See
[`CLAUDE.md`](../CLAUDE.md) and
[`doc/local-rust-build.md`](../doc/local-rust-build.md) for details.

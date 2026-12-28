# Package management: `deno add` / `deno install`

This is the map for how Deno adds dependencies to a project: how the CLI flags
are parsed, how the configuration file is rewritten, and how packages are
actually installed into `node_modules` and the lockfile. Read this before
touching `deno add`, `deno install <pkg>`, or the flags that control where a
dependency is written (`--dev`, `--save-optional`, `--no-save`, `--save-exact`,
`--package-json`).

## Flag parsing

Flag parsing lives in one hand-written parser, `libs/cli_parser/`; the old
`clap` parser has been removed.

- `cli/args/flags.rs` is the CLI-side layer: it re-exports the parsed flag types
  (`pub use deno_cli_parser::flags::*`), holds CLI-only helpers, and dispatches
  to the parser.
- `libs/cli_parser/src/defs.rs` declares the command shape (`ADD_SUBCOMMAND`,
  `INSTALL_SUBCOMMAND`, option help, conflicts).
- `libs/cli_parser/src/parse.rs` parses argv against those definitions, and
  `src/convert.rs` turns the parse result into typed flags (`add_parse`, and the
  install branch that produces `InstallFlagsLocal::Add`).
- `AddFlags` itself is defined in `libs/cli_parser/src/flags.rs` and re-exported
  through `crate::args`. When you add a field, update the struct, the command
  definition, the converter, and the test literals in
  `libs/cli_parser/src/tests_full.rs` (the shared case
  `add_or_install_subcommand` loops over both `add` and `install`).

There is a lint (`ensureNoNonPermissionCapitalLetterShortFlags` in
`tools/lint.js`) that forbids capital-letter short flags unless they are on an
explicit allowlist with a documented precedent. `-D` (dev) and `-O`
(save-optional) are on it, both justified by the matching `npm install` short
flags.

## Where a dependency gets written: the config writer

`cli/tools/pm/mod.rs` is the core. The `add()` entry point resolves each
requested package to a concrete version
(`find_package_and_select_version_for_req`) and then decides which config file
to touch.

Two config files can be in play: `deno.json` (writes to `imports`) and
`package.json` (writes to a dependency section). `load_configs()` discovers
them. Its `create_if_missing` argument controls whether a missing config file is
created: `add()` passes `!add_flags.no_save`, so a plain `deno add` creates a
`deno.json` (or `package.json` with `--package-json`) when none exists, because
Deno needs a config to manage `node_modules`, while `--no-save` creates nothing.
`prefer_npm_config` / `--package-json` / `preferPackageJson` decide which one an
npm package lands in when both exist.

The actual rewrite is `ConfigUpdater::add(selected, kind)`. `kind` is a
`DependencyKind` enum (`Normal` / `Dev` / `Optional`):

- `deno.json`: `kind` is ignored — everything goes under `imports`.
- `package.json`: `kind` selects the section (`dependencies`, `devDependencies`,
  `optionalDependencies`). `add()` also removes the package from the other two
  sections so it is never declared twice, and `new_dependency_section_index()`
  inserts a newly created section in a stable order (`dependencies` →
  `devDependencies` → `optionalDependencies`).

`ConfigUpdater::remove()` mirrors this and cleans all three sections.

## How packages actually get installed

After the config is (optionally) rewritten and committed, `add()` calls
`npm_install_after_modification()`, which builds a fresh `CliFactory` (to pick
up the edited config from disk) and calls `cache_deps::cache_top_level_deps()`.

`cache_top_level_deps()` (in `cli/tools/pm/cache_deps.rs`) is the shared install
routine used by `add`, `remove`, `install`, `outdated`, `audit`, `x`, etc. Its
model is: derive the set of graph roots from the project's **import map**
(deno.json imports) and its **package.json dependencies**, build the module
graph with npm resolution, then `cache_packages()` materializes everything into
`node_modules`.

`PackageJsonDeps` in `libs/package_json/lib.rs` exposes `dependencies`,
`dev_dependencies`, and `optional_dependencies`, filled by
`resolve_local_package_json_deps()`. The npm installer
(`libs/npm_installer/package_json.rs`) chains all three into the packages it
materializes. `optionalDependencies` are installed like regular dependencies and
are kept in production mode; only `devDependencies` are skipped when
`production` is set.

Some secondary paths still read only `dependencies` and `dev_dependencies`: the
workspace resolver (`libs/resolver/workspace.rs`), BYONM
(`libs/resolver/npm/byonm.rs`), lockfile dependency collection
(`libs/resolver/lockfile.rs`), the workspace config snapshot
(`libs/config/workspace/mod.rs`), the local installer
(`cli/tools/installer/local.rs`), and `deno pm deps` / `why`
(`cli/tools/pm/deps.rs` has no `Optional` key part, `cli/tools/pm/why.rs`). They
do not yet list `optionalDependencies`; see "Related work" below.

## The flags, end to end

- `--dev` / `-D`: `DependencyKind::Dev`. Writes to `devDependencies`, installs
  normally (dev deps are in the config-derived roots).
- `--save-optional` / `-O`: `DependencyKind::Optional`. Writes to
  `optionalDependencies` in `package.json` (or `imports` in `deno.json`). The
  package is installed through the normal config-derived path; it does not use
  `additional_roots`.
- `--no-save`: resolve and install the package into `node_modules` and the
  lockfile, but do **not** rewrite or commit any config file, and do **not**
  create a config file when none exists. Implemented by skipping the
  `ConfigUpdater::add`/`commit` calls and pushing the package to
  `additional_roots`, with `load_configs(..., create_if_missing = false)`.
- These three are mutually exclusive (enforced with conflicts in the parser
  definitions).

`additional_roots` also flows through `cache_top_level_deps()`: the graph-build
section runs when there is either an import map _or_ additional roots, so
`--no-save` works even in a package.json-only project with no import map. Today
only `--no-save` populates it.

## Tests

- Spec tests live under `tests/specs/add/`. Relevant ones: `dev/`,
  `save_optional/`, `no_save/`, `no_save_without_config/`, `package_json_flag/`,
  `exiting_dev_deps/`. Plain install of a `package.json` that declares
  `optionalDependencies` is covered by
  `tests/specs/install/package_json_optional_deps/`. Run a subset with
  `./x test-spec add::`. A spec test that only needs the config result (not the
  download noise) uses `"output": "[WILDCARD]"` for the `add` step and asserts
  the file contents in a following `eval` step.
- Parser unit tests: `add_or_install_subcommand` in
  `libs/cli_parser/src/tests_full.rs` (run with
  `cargo test -p deno_cli_parser add_or_install`).

## The jsr CLI: pinned version, checksums, and offline use

`deno publish` and `deno pack` type check packages, then run the external jsr
CLI. `cli/tools/jsr_cli.rs` pins the version in `JSR_CLI_VERSION` (currently
`0.16.1`). Deno does not ask the npm registry for the newest compatible version,
and it does not keep a version cache.

- `cli/jsr_cli_sums.lock` is the trust anchor: it holds the SHA-256 digest of
  the release archive for every release target, plus a `# version:` directive.
  The file is compiled into the CLI with `include_str!`. A target without a
  pinned digest fails before any network request. A downloaded archive is hashed
  before it is unpacked or run.
- Archives come from
  `https://github.com/jsr-io/cli/releases/download/v<version>/jsr-<target>.zip`
  and are unpacked to `$DENO_DIR/dl/jsr-cli/<version>/jsr` (`jsr.exe` on
  Windows). When that binary exists, it is reused without a network request.
- Offline use: put the pinned jsr binary at that path (see
  `tests/specs/jsr_cli/setup_offline.ts`), or set `JSR_BIN_PATH` to run a
  specific binary. The publish and pack specs use `JSR_BIN_PATH` to run the test
  copy that `tools/install_jsr_cli.ts` installs.

To upgrade the pin:

1. Bump `JSR_CLI_VERSION` in `cli/tools/jsr_cli.rs`.
2. Update the `# version:` directive and the digests in `cli/jsr_cli_sums.lock`
   from the `<archive>.sha256sum` assets of the pinned release. Verify at least
   one archive out-of-band (download it and hash it yourself) before you commit
   the lock file.
3. Update the version in `tests/specs/jsr_cli/setup_offline.ts`.
4. Run the `jsr_cli` unit tests and `./x test-spec jsr_cli`.

Unit tests in `cli/tools/jsr_cli.rs` fail when the lock file's version directive
disagrees with `JSR_CLI_VERSION` or when a release target has no digest.

## Related work / next steps

- Make the remaining consumers honor `optionalDependencies` from `package.json`:
  the workspace resolver, BYONM, lockfile collection, the workspace config
  snapshot, the local installer, and `deno pm deps` / `why` (which also need an
  `Optional` dependency-kind key part). The npm installer and `deno install`
  already materialize them.

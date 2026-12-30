# Local Rust build setup

This page describes the local Rust toolchain and native build tools used to run
the Rust and spec checks in this repository, including the T-0027 checks. It
covers the small Linux development VM with 2 CPUs, 3-4 GB RAM, no root access,
and a `/tmp` directory that is cleared on restart.

The normal prerequisites are in
[`.github/CONTRIBUTING.md`](../.github/CONTRIBUTING.md#building-from-source).
This page records the local paths that replace the missing system packages and
how to restore the `/tmp` paths after a reset.

## Locations

| Tool            | Version | Location                                                  | Notes                        |
| --------------- | ------- | --------------------------------------------------------- | ---------------------------- |
| rustup and Rust | 1.95.0  | `$HOME/.cargo/bin`, `$HOME/.rustup`                       | Survives `/tmp` resets       |
| CMake           | 4.5.1   | `/tmp/cmakepkg/cmake/data/bin/cmake`                      | Recreate after `/tmp` resets |
| libclang        | 18.1.1  | `/tmp/libclang/libclang-18.1.1.data/platlib/clang/native` | Recreate after `/tmp` resets |
| Deno CLI        | 2.9.10  | `/tmp/deno-bin/deno`                                      | Recreate after `/tmp` resets |

`$HOME` is under `/workspace/homes` in this environment, so the rustup home and
the Cargo shims survive a `/tmp` reset. The `/tmp` tools do not.

`rust-toolchain.toml` pins Rust `1.95.0` with the `rustfmt`, `clippy`,
`rust-src`, and `rust-analyzer` components. Inside the repository, `rustup show`
reports `1.95.0-x86_64-unknown-linux-gnu` as the active toolchain from the
repository override. `~/.profile` sources `$HOME/.cargo/env`, but non-login
shells do not, so put `$HOME/.cargo/bin` on `PATH` explicitly.

## Restore the `/tmp` tools

### CMake

There is no system CMake and no root access. Install the PyPI `cmake` wheel into
`/tmp/cmakepkg`:

```sh
pip install --no-deps --target /tmp/cmakepkg cmake==4.5.1
/tmp/cmakepkg/cmake/data/bin/cmake --version
```

Put `/tmp/cmakepkg/cmake/data/bin` on `PATH`. Do not use the
`/tmp/cmakepkg/bin/cmake` wrapper: it imports the `cmake` Python package, which
is not on the default `sys.path`.

### libclang

`libsqlite3-sys` needs libclang for bindgen, and there is no system libclang.
Download the PyPI `libclang` wheel and unzip it:

```sh
mkdir -p /tmp/clangwheel /tmp/libclang
pip download --no-deps --only-binary=:all: --dest /tmp/clangwheel libclang==18.1.1
unzip -q /tmp/clangwheel/libclang-18.1.1-*.whl -d /tmp/libclang
ls -l /tmp/libclang/libclang-18.1.1.data/platlib/clang/native/libclang.so
```

`LIBCLANG_PATH` must point to the directory that contains `libclang.so`.

### Deno CLI

`./x`, `tools/work.ts`, and the focused format check need `deno` on `PATH`.
Restore the release CLI with:

```sh
mkdir -p /tmp/deno-bin
curl -fsSL -o /tmp/deno-bin/deno.zip \
  https://github.com/denoland/deno/releases/download/v2.9.10/deno-x86_64-unknown-linux-gnu.zip
unzip -oq /tmp/deno-bin/deno.zip -d /tmp/deno-bin
chmod +x /tmp/deno-bin/deno
/tmp/deno-bin/deno --version
```

If `target/debug/deno` already exists, you can add `$PWD/target/debug` to `PATH`
instead of downloading the CLI.

## Environment

Run these exports from the repository root in each new shell:

```sh
export PATH="/tmp/cmakepkg/cmake/data/bin:$HOME/.cargo/bin:/tmp/deno-bin:$PATH"
export LIBCLANG_PATH="/tmp/libclang/libclang-18.1.1.data/platlib/clang/native"
export BINDGEN_EXTRA_CLANG_ARGS="-I/usr/lib/gcc/x86_64-linux-gnu/13/include -I/usr/include -I/usr/include/x86_64-linux-gnu"
export CARGO_TARGET_DIR="$PWD/target"
export CARGO_PROFILE_DEV_DEBUG=0
export CARGO_PROFILE_TEST_DEBUG=0
export CARGO_INCREMENTAL=0
```

- `PATH` adds the `/tmp` CMake binary, the rustup shims, and the Deno CLI.
- `LIBCLANG_PATH` points bindgen at the extracted `libclang.so`.
- `BINDGEN_EXTRA_CLANG_ARGS` adds the GCC 13 include directory so libclang can
  find `stdarg.h`, plus the system include directories. If GCC changes, check
  `ls /usr/lib/gcc/x86_64-linux-gnu/` and update the version in the path.
- `CARGO_TARGET_DIR` keeps all Cargo output in the repository `target/`
  directory, even when a command runs from another directory.
- `CARGO_PROFILE_DEV_DEBUG=0`, `CARGO_PROFILE_TEST_DEBUG=0`, and
  `CARGO_INCREMENTAL=0` keep debug info and incremental state out of the build.
  On this VM a normal debug link (`rust-lld`) produced an 839 MB test binary and
  stalled for more than 44 minutes. With these values, the parser tests and the
  `deno`, `denort`, and `test_server` binaries build in minutes, and
  `target/debug/deno` is 437 MB. On a larger machine these three variables are
  optional.

## Repeat the T-0027 checks

First check the tools and the environment:

```sh
rustc --version
cargo --version
cmake --version
test -f "$LIBCLANG_PATH/libclang.so"
deno --version
```

Then run the T-0027 checks:

```sh
cargo test -p deno_cli_parser --lib --features deno_core/v8
cargo check -p deno -p deno_cli_parser
cargo build -p deno -p denort -p test_server --bin deno --bin denort --bin test_server
./x test-spec flags
deno run -A tools/work.ts validate
```

Expected results:

- `cargo test ...`: 386 tests pass, including `deprecated_unstable_flags`.
- `cargo check ...`: exits 0.
- `cargo build ...`: creates `target/debug/deno`, `target/debug/denort`, and
  `target/debug/test_server`.
- `./x test-spec flags`: 43 spec tests pass.
- `tools/work.ts validate`: reports a valid `WORK.yml`.

The parser crate needs the `v8` feature of `deno_core`. A check of only
`deno_cli_parser` fails because `deno_v8` requires either the `v8` or `quickjs`
feature; check it together with `deno` or pass `--features deno_core/v8`.

## Run the ownership stress harness

The `deno_core` ownership stress harness covers `V8Slice`, `ExternalPointer`,
and `cppgc` ownership. The `deno-core-test` CI job runs it through
`cargo nextest run --tests`. Run it alone with:

```sh
cargo test -p deno_core --test ownership_stress
```

## Restore checklist after a `/tmp` reset

1. Recreate CMake and libclang with the commands above.
2. Restore the Deno CLI, or put an existing `target/debug` on `PATH`.
3. Export the environment block from the repository root.
4. Run the T-0027 checks above.

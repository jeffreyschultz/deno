# Desktop backend release, trust, and ABI policy

This policy covers the Laufey backend binaries that `deno desktop` downloads and
that `libdenort` (`cli/rt_desktop/`) loads through the Laufey C ABI. It defines
who owns the backend, how releases are pinned, how downloads are verified, what
signing is required, and how the pins are updated. See
[`desktop-architecture.md`](./desktop-architecture.md) for how the backend and
the runtime fit together, and `RS-010` in `WORK.yml` for the decision record.

## Current pin

| Item            | Value                                                            | Source of truth                               |
| --------------- | ---------------------------------------------------------------- | --------------------------------------------- |
| Backend crate   | `laufey` 0.7.0                                                   | `cli/rt_desktop/Cargo.toml`, `Cargo.lock`     |
| ABI version     | 34                                                               | `cli/rt_desktop/lib.rs` compile-time assert   |
| Archive digests | SHA-256 for every backend archive at v0.7.0                      | `cli/laufey_sums.lock`                        |
| Download source | `https://github.com/littledivy/laufey/releases/download/v0.7.0/` | `cli/tools/desktop.rs` `laufey_release_url`   |
| Release page    | `https://github.com/littledivy/laufey/releases`                  | Referenced from this policy and the lock file |

## Ownership

- The Laufey project (`github.com/littledivy/laufey`) owns the backend source
  and publishes the prebuilt archives for the `cef`, `webview`, and `raw`
  (`winit` archive name) backends on macOS, Linux, and Windows targets.
- Deno desktop maintainers own everything in this repository: the `laufey` crate
  pin, `cli/laufey_sums.lock`, the version and digest checks in `cli/build.rs`,
  the download and verification code in `cli/tools/desktop.rs`, the ABI assert
  in `cli/rt_desktop/lib.rs`, and this policy.
- Backend binaries are not built in this repository. Building CEF and webview
  shells needs platform toolchains and large binary artifacts that stay with the
  Laufey releases.
- Accepted risk: the archives come from a third-party release account. The
  controls below reduce that risk: a single pinned version, reviewed digests, a
  compile-time ABI check, and digest verification before extraction.

## Release pinning

- `laufey` in the workspace `Cargo.lock` is the only version source.
  `cli/build.rs` reads it and emits `LAUFEY_VERSION` for the `deno` crate.
- `cli/laufey_sums.lock` carries a `# version: vX.Y.Z` directive. `cli/build.rs`
  fails the build when the directive is missing or does not match the `laufey`
  crate version, so a version bump without refreshed digests is a compile error.
- Archive URLs are built from `LAUFEY_VERSION` only:
  `https://github.com/littledivy/laufey/releases/download/v{LAUFEY_VERSION}/laufey-{backend}-{target}.{tar.gz|zip}`.
  The `raw` backend ships as `winit`. There is no runtime "latest" lookup: a
  Deno binary downloads only the version it was built against.
- `LAUFEY_DEV_DIR` points the resolver at a local Laufey checkout and skips
  downloads. It is a development override and is not set in release builds.

## Checksums

- The trust anchor is `cli/laufey_sums.lock`, committed in this repository. It
  has one GNU `sha256sum` line (`<hex>  <filename>`) for each archive published
  for the pinned version.
- `LaufeyBackendResolver::ensure_downloaded` looks up the archive name in the
  lock file before downloading, hashes the downloaded bytes, and extracts only
  when the SHA-256 matches. A missing entry or a mismatch fails the command,
  names the URL, and does not create the cache directory.
- The release's own `SHA256SUMS` file is not fetched at runtime. It is unsigned
  and comes from the same host as the archive, so trusting it would let anyone
  who can replace the archive replace the sum with it.
- Refreshing the lock: on a version bump, copy the digests from the upstream
  `SHA256SUMS` for the pinned release, verify them out-of-band (for example from
  a second network or a second source) before committing, and record that
  verification in the task history or pull request. The lock file diff is the
  review gate.

## Signing

- Upstream does not sign the backend archives today. The reviewed digests in
  `cli/laufey_sums.lock` are the only authenticity check.
- Local macOS signing in `cli/tools/desktop.rs` has two jobs: harmonizing the
  cached `laufey.app` bundle identifier so notifications work, and signing a
  packaged app with the developer's `macos.codesignIdentity`. Neither step
  authenticates the downloaded archives.
- Gate for leaving experimental status: before `deno desktop` is announced as
  stable, Laufey releases must publish a verifiable signature (for example
  sigstore or minisign), and the download path must verify it against a key or
  identity pinned in this repository. Update this policy and the lock format in
  the same change. Until then `deno desktop` keeps its experimental warning.

## Update cadence

- Security or ABI fixes: update the pin as soon as a Laufey release fixes a
  security issue or is needed for a Deno fix. Do not wait for a calendar date.
- Every Deno release: the desktop maintainers check for new Laufey releases and
  either bump the pin or keep the current pin on record.
- One bump changes, together: `laufey` in `cli/rt_desktop/Cargo.toml` and
  `Cargo.lock`, `# version:` and the digests in `cli/laufey_sums.lock`, the ABI
  assert in `cli/rt_desktop/lib.rs` when `LAUFEY_API_VERSION` changes, the
  current pin table in this document, and `doc/desktop-architecture.md` when the
  handshake or archive layout changes.
- If upstream renames or removes an archive, the bump updates the name list and
  this document. A missing pinned digest is a deliberate failure, not a fallback
  to an unverified download.

## Enforcement

- Build time: `cli/build.rs` checks `cli/laufey_sums.lock` against `Cargo.lock`;
  `cli/rt_desktop/lib.rs` asserts `laufey::LAUFEY_API_VERSION == 34`.
- Download time: digest lookup and SHA-256 verification before extraction, with
  the URL in every mismatch or missing-digest error.
- Tests: the `cli/tools/desktop.rs` unit tests cover archive names, the release
  URL prefix, the sum parser, that the lock file pins the compiled
  `LAUFEY_VERSION`, and that a missing digest error names the release URL.

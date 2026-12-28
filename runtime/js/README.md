# Runtime JavaScript code

This directory holds the bootstrap and glue scripts for the `deno_runtime`
crate. They wire the op layer to the `Deno.*` namespace and to the global scope.
They are **not** where the Web APIs live: implementations such as `Blob`,
`fetch`, streams, `EventTarget`, `URL`, `crypto`, `WebSocket`, workers and
`console` are extensions under `ext/` (for example `ext/web`, `ext/fetch`,
`ext/url`, `ext/crypto`, `ext/websocket`, `ext/net`, `ext/fs`, `ext/process`).
The scripts here load and expose those extensions; they do not implement the
APIs themselves.

Each file is loaded into the runtime in numeric order of its prefix. The
extension is assembled in `runtime/shared.rs` (`extension!(runtime, …)`):

- **Eager ES modules** (`esm = [...]`): `90_deno_ns.js`,
  `97_navigator_user_agent_data.js`, `98_global_scope_shared.js`,
  `98_global_scope_window.js`, `98_global_scope_worker.js`.
- **Lazy-loaded scripts** (`lazy_loaded_js = [...]`): `01_errors.js`,
  `01_version.ts`, `06_util.js`, `10_permissions.js`, `11_workers.js`,
  `40_fs_events.js`, `40_tty.js`, `41_prompt.js`. These run when a feature that
  needs them loads its extension script.
- **Snapshot entry point**: `99_main.js` replaces `90_deno_ns.js` as the ESM
  entry point when the `exclude_runtime_main_js` feature is off. It runs during
  snapshot creation and bootstraps the runtime; its source is not duplicated in
  the final binary.

## Files

- `01_errors.js` — error classes shared with ops (`BadResource`, `Interrupted`,
  `NotCapable`).
- `01_version.ts` — the `Deno.version` object (`deno`, `v8`, `typescript`).
- `06_util.js` — internal helpers and the bootstrap log level.
- `10_permissions.js` — the `Permissions` implementation and permission op
  wrappers behind `Deno.permissions`.
- `11_workers.js` — the host side of Web Workers (`op_create_worker`, messaging,
  termination).
- `40_fs_events.js` — `Deno.watchFs` / `FsWatcher` over the fs-events ops.
- `40_tty.js` — `consoleSize` and the legacy `isatty` helper.
- `41_prompt.js` — the synchronous line reader behind `alert`, `confirm`, and
  `prompt`.
- `90_deno_ns.js` — builds the `Deno.*` namespace (`Deno.serve`, `Deno.listen`,
  `Deno.connect`, `Deno.cpuUsage`, etc.).
- `97_navigator_user_agent_data.js` — `NavigatorUAData` for
  `navigator.userAgentData`, shared by window and worker scopes.
- `98_global_scope_shared.js` — globals shared by window and worker scopes
  (`console`, `EventTarget`, `performance`, timers, base64 helpers).
- `98_global_scope_window.js` — window-only globals (`localStorage`,
  `sessionStorage`, `alert`/`confirm`/`prompt`, `window` properties).
- `98_global_scope_worker.js` — worker-only globals and `self`.
- `99_main.js` — snapshot/bootstrap entry point: installs the runtime extension,
  global scope cleanup, `Deno[Deno.internal]` and the op allowlist
  (`INTERNAL_ONLY_OPS` / `USER_VISIBLE_OPS`).

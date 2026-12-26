// Regression test for a sandbox-escape via `op_desktop_send_error_report`.
//
// The op is exposed on `Deno[Deno.internal].core.ops` and survives
// `removeImportedOps()` (it's in NOT_IMPORTED_OPS), so untrusted code can
// call it in a plain `deno run`. It used to accept a caller-supplied `url`
// and, without any permission check, append to that `file://` path (a
// `--allow-write` bypass) or POST to that `https://` URL (a `--allow-net`
// bypass).
//
// It now ignores any caller-supplied destination and only ever targets the
// operator-configured `error_reporting_url`. Outside a desktop build there
// is no `DesktopApi`, and the op returns a clear error naming the desktop
// runtime instead of silently doing nothing.
const target = new URL("pwned.txt", import.meta.url);

const { op_desktop_send_error_report } = Deno[Deno.internal].core.ops;
// Old exploit shape: (attacker file:// url, attacker body).
let rejected = false;
try {
  op_desktop_send_error_report(target.href, "malicious payload");
} catch (e) {
  const message = String(e?.message ?? e);
  if (!message.includes("Desktop APIs are not available")) {
    throw new Error(`unexpected error: ${message}`);
  }
  rejected = true;
}

let existed = true;
try {
  Deno.statSync(target);
} catch (e) {
  if (e instanceof Deno.errors.NotFound) {
    existed = false;
  } else {
    throw e;
  }
}
console.log("pwned file exists:", existed);
console.log("desktop op rejected:", rejected);

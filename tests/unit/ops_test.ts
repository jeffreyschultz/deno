// Copyright 2018-2026 the Deno authors. MIT license.

// The user-visible op allowlist (`USER_VISIBLE_OPS` in `runtime/js/99_main.js`)
// exposes the desktop, deploy, and permission-pledge ops, plus the ops that
// repo specs, tests, and the node:test polyfill read from user code
// (`op_test_snapshot_in_update_mode`, `op_set_exit_code`, `op_napi_open`).
const EXPECTED_OP_COUNT = 24;
// Four fewer than the main scope: the clipboard ops are stripped from workers
// (see WORKER_EXCLUDED_OPS in 99_main.js), and the testing-extension ops
// (permission pledge, restore, snapshot update mode) are not loaded in workers.
const EXPECTED_WORKER_OP_COUNT = 19;

// Ops that survive bootstrap on the internal `core.ops` object (for built-in
// modules) but must never appear in user-visible `Deno[Deno.internal].core.ops`.
const HIDDEN_OPS = [
  "op_base64_encode_from_buffer",
  "op_is_cancelled",
  "op_bench_now",
  "op_register_bench",
  "op_dispatch_bench_event",
  "op_bench_get_origin",
  "op_lint_report",
  "op_lint_get_source",
  "op_lint_create_serialized_ast",
  "op_jupyter_broadcast",
  "op_jupyter_input",
  "op_register_test",
  "op_register_test_step",
  "op_register_test_hook",
  "op_test_event_step_result_ok",
  "op_test_event_step_result_ignored",
  "op_test_event_step_result_failed",
  "op_test_event_step_wait",
  "op_test_get_origin",
  "op_test_event_exit",
  "op_test_isolate_exit",
  "op_test_snapshot_read",
  "op_test_snapshot_write",
  "op_test_event_snapshot_summary",
];

function getExposedOpNames(): string[] {
  // @ts-ignore TS doesn't allow to index with symbol
  const core = Deno[Deno.internal].core;
  return Object.keys(core.ops);
}

Deno.test(function checkExposedOps() {
  const opNames = getExposedOpNames();

  if (opNames.length !== EXPECTED_OP_COUNT) {
    throw new Error(
      `Expected ${EXPECTED_OP_COUNT} ops, but got ${opNames.length}:\n${
        opNames.join("\n")
      }`,
    );
  }

  if (!opNames.includes("op_desktop_verify_ed25519")) {
    throw new Error("Desktop update signature verification op is not exposed");
  }

  for (const hidden of HIDDEN_OPS) {
    if (opNames.includes(hidden)) {
      throw new Error(`${hidden} must not be user-visible`);
    }
  }

  // @ts-ignore TS doesn't allow to index with symbol
  const core = Deno[Deno.internal].core;
  if (!Object.isFrozen(core.ops)) {
    throw new Error("User-visible ops object must be frozen");
  }
});
Deno.test(function internalCoreOnlyHidesExtensionLoaders() {
  // @ts-ignore TS doesn't allow to index with symbol
  const core = Deno[Deno.internal].core;

  for (const name of ["createLazyLoader", "loadExtScript"]) {
    if (name in core) {
      throw new Error(`${name} should not be exposed`);
    }
  }

  for (const name of ["close", "read", "readAll"]) {
    if (typeof core[name] !== "function") {
      throw new Error(`${name} should remain exposed`);
    }
  }
});

Deno.test(async function workerDoesNotExposeImportedOps() {
  const mainOpNames = getExposedOpNames();
  const worker = new Worker(
    `data:application/javascript,${
      encodeURIComponent(`
        // @ts-ignore TS doesn't allow to index with symbol
        const core = Deno[Deno.internal].core;
        postMessage(Object.keys(core.ops));
      `)
    }`,
    { type: "module" },
  );
  let actualOpNames: string[];
  try {
    actualOpNames = await new Promise((resolve, reject) => {
      worker.onmessage = (event) => resolve(event.data);
      worker.onerror = (event) => reject(event.error);
    });
  } finally {
    worker.terminate();
  }
  if (
    actualOpNames.length !== EXPECTED_WORKER_OP_COUNT ||
    actualOpNames.some((opName) => !mainOpNames.includes(opName))
  ) {
    throw new Error(
      `Unexpected worker ops:\n${actualOpNames.join("\n")}`,
    );
  }
  for (const hidden of HIDDEN_OPS) {
    if (actualOpNames.includes(hidden)) {
      throw new Error(`${hidden} must not be visible in workers`);
    }
  }
});

function stringListFromSource(
  source: string,
  name: string,
): string[] {
  const pattern = new RegExp(
    `const ${name} = \\[(.*?)\\n\\];`,
    "s",
  );
  const match = source.match(pattern);
  if (!match) {
    throw new Error(`Could not find ${name} in runtime/js/99_main.js`);
  }
  const entries: string[] = [];
  for (const entry of match[1].matchAll(/"([^"]+)"/g)) {
    entries.push(entry[1]);
  }
  return entries;
}

Deno.test(async function opAllowlistMatchesDeclaredOps() {
  const repoRoot = new URL("../../", import.meta.url);
  const mainJs = await Deno.readTextFile(
    new URL("runtime/js/99_main.js", repoRoot),
  );
  const internalOnly = stringListFromSource(mainJs, "INTERNAL_ONLY_OPS");
  const userVisible = stringListFromSource(mainJs, "USER_VISIBLE_OPS");

  if (internalOnly.length === 0 || userVisible.length === 0) {
    throw new Error("Op allowlists must not be empty");
  }

  // Collect declared `#[op2]` functions and extension object types from the
  // Rust sources so a renamed, removed, or misspelled allowlist entry fails.
  const declaredOps = new Set<string>();
  const declaredObjects = new Set<string>();
  const op2Re =
    /#\[op2[^\]]*\]\s*(?:#\[[^\]]*\]\s*)*(?:pub(?:\([^)]*\))?\s+)?(?:(?:async|unsafe)\s+)*fn\s+(op_[A-Za-z0-9_]+)/g;
  const objectsRe = /objects\s*=\s*\[([^\]]*)\]/g;
  const identRe = /[A-Za-z_][A-Za-z0-9_]*/g;

  async function scanRustFiles(dir: URL) {
    for await (const entry of Deno.readDir(dir)) {
      if (entry.name === "target" || entry.name === ".git") continue;
      const child = new URL(entry.name + (entry.isDirectory ? "/" : ""), dir);
      if (entry.isDirectory) {
        await scanRustFiles(child);
      } else if (entry.name.endsWith(".rs")) {
        const source = await Deno.readTextFile(child);
        for (const match of source.matchAll(op2Re)) {
          declaredOps.add(match[1]);
        }
        for (const match of source.matchAll(objectsRe)) {
          for (const ident of match[1].matchAll(identRe)) {
            declaredObjects.add(ident[0]);
          }
        }
      }
    }
  }

  for (const dir of ["cli", "ext", "libs", "runtime", "tests"]) {
    await scanRustFiles(new URL(dir + "/", repoRoot));
  }

  const seen = new Set<string>();
  const missing: string[] = [];
  for (const name of [...internalOnly, ...userVisible]) {
    if (seen.has(name)) {
      missing.push(`${name} (duplicate)`);
      continue;
    }
    seen.add(name);
    if (name.startsWith("op_")) {
      if (!declaredOps.has(name)) missing.push(name);
    } else if (!declaredObjects.has(name)) {
      missing.push(name);
    }
  }

  if (missing.length > 0) {
    throw new Error(
      `Allowlist entries have no declared op or object in Rust sources:\n${
        missing.join("\n")
      }`,
    );
  }

  for (const name of internalOnly) {
    if (userVisible.includes(name)) {
      throw new Error(`${name} is in both op allowlists`);
    }
  }
});

Deno.test(async function userVisibleOpsCoverUserRealmReads() {
  const repoRoot = new URL("../../", import.meta.url);
  const mainJs = await Deno.readTextFile(
    new URL("runtime/js/99_main.js", repoRoot),
  );
  const userVisible = new Set(
    stringListFromSource(mainJs, "USER_VISIBLE_OPS"),
  );

  const markerRe =
    /Deno\[Deno\.internal\]\.core\.ops|denoInternal\?\.core\?\.ops/;
  const aliasRe =
    /(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:Deno\[Deno\.internal\]\.core\.ops|denoInternal\?\.core\?\.ops)/;
  const opRe = /\b(?:op_[A-Za-z0-9_]+|BrowserWindow|Dock|Tray|Notification)\b/g;
  const jsRe = /\.(?:[cm]?js|ts)$/;
  const missing = new Set<string>();

  async function scanJsFiles(dir: URL) {
    for await (const entry of Deno.readDir(dir)) {
      if (
        entry.name === "node_modules" || entry.name === "target" ||
        entry.name === ".git"
      ) {
        continue;
      }
      const child = new URL(entry.name + (entry.isDirectory ? "/" : ""), dir);
      if (entry.isDirectory) {
        await scanJsFiles(child);
      } else if (jsRe.test(entry.name)) {
        const source = await Deno.readTextFile(child);
        const aliases = new Set<string>();
        const lines = source.split("\n");
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          const trimmed = line.trimStart();
          if (
            trimmed.startsWith("//") || trimmed.startsWith("*") ||
            trimmed.startsWith("/*")
          ) {
            continue;
          }
          const record = (name: string) => {
            if (!userVisible.has(name)) {
              missing.add(`${child.pathname}:${i + 1}: ${name}`);
            }
          };
          if (markerRe.test(line)) {
            const alias = line.match(aliasRe);
            if (alias) aliases.add(alias[1]);
            for (const match of line.matchAll(opRe)) {
              record(match[0]);
            }
          }
          for (const alias of aliases) {
            const aliasReadRe = new RegExp(
              `\\b${alias}\\s*\\??\\.\\s*(op_[A-Za-z0-9_]+)`,
              "g",
            );
            for (const match of line.matchAll(aliasReadRe)) {
              record(match[1]);
            }
          }
        }
      }
    }
  }

  for (
    const dir of [
      "ext",
      "runtime/js",
      "tests/napi",
      "tests/specs",
      "tests/testdata",
    ]
  ) {
    await scanJsFiles(new URL(dir + "/", repoRoot));
  }

  if (missing.size > 0) {
    throw new Error(
      `User-realm code reads ops that USER_VISIBLE_OPS does not expose:\n${
        [...missing].join("\n")
      }`,
    );
  }
});

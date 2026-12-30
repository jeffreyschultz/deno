// Copyright 2018-2026 the Deno authors. MIT license.

import { assert, assertEquals } from "@std/assert";

async function runFixture(
  files: Record<string, string>,
  entry = "main.mjs",
): Promise<{ code: number; stdout: string; stderr: string }> {
  const dir = await Deno.makeTempDir();
  try {
    for (const [name, content] of Object.entries(files)) {
      const path = `${dir}/${name}`;
      const sep = path.lastIndexOf("/");
      if (sep > dir.length) {
        await Deno.mkdir(path.slice(0, sep), { recursive: true });
      }
      await Deno.writeTextFile(path, content);
    }
    const { code, stdout, stderr } = await new Deno.Command(Deno.execPath(), {
      args: ["run", "-A", "--no-lock", "--quiet", `${dir}/${entry}`],
      cwd: dir,
      stdout: "piped",
      stderr: "piped",
    }).output();
    const decoder = new TextDecoder();
    return {
      code,
      stdout: decoder.decode(stdout),
      stderr: decoder.decode(stderr),
    };
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

Deno.test("[node/module register] sync resolve hook and async load hook run in-process", async () => {
  const { code, stdout, stderr } = await runFixture({
    "hooks.mjs": `
let stored;
export function initialize(data) {
  stored = data;
}
export function resolve(specifier, context, nextResolve) {
  if (specifier === "virtual:deno-register-test") {
    return { url: "virtual:deno-register-test-mod", shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
export async function load(url, context, nextLoad) {
  if (url === "virtual:deno-register-test-mod") {
    await Promise.resolve();
    return {
      format: "module",
      shortCircuit: true,
      source: 'export const marker = "async-load"; export const initialized = ' +
        JSON.stringify(stored) + ';',
    };
  }
  return nextLoad(url, context);
}
`,
    "real.mjs": `export const real = "real-value";\n`,
    "main.mjs": `
import { register } from "node:module";
register("./hooks.mjs", import.meta.url, { data: { from: "options" } });
const virtual = await import("virtual:deno-register-test");
const real = await import("./real.mjs");
console.log(JSON.stringify({
  marker: virtual.marker,
  initialized: virtual.initialized,
  real: real.real,
}));
`,
  });
  assertEquals(code, 0, stderr);
  const line = stdout.trim().split("\n").find((l) => l.includes("marker"));
  assert(line, `missing result line in stdout: ${stdout}`);
  assertEquals(JSON.parse(line!), {
    marker: "async-load",
    initialized: { from: "options" },
    real: "real-value",
  });
});

Deno.test("[node/module register] default export object with hooks works", async () => {
  const { code, stdout, stderr } = await runFixture({
    "hooks.mjs": `
export default {
  resolve(specifier, context, nextResolve) {
    if (specifier === "virtual:default-export") {
      return { url: "virtual:default-export-mod", shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  async load(url) {
    if (url === "virtual:default-export-mod") {
      return {
        format: "module",
        shortCircuit: true,
        source: "export const value = 42;",
      };
    }
    throw new Error("unexpected load: " + url);
  },
};
`,
    "main.mjs": `
import { register } from "node:module";
register("./hooks.mjs", import.meta.url);
const { value } = await import("virtual:default-export");
console.log("VALUE=" + value);
`,
  });
  assertEquals(code, 0, stderr);
  assert(stdout.includes("VALUE=42"), stdout);
});

Deno.test("[node/module register] rejecting async resolve hook and async initialize", async () => {
  const resolveFixture = await runFixture({
    "hooks.mjs": `
export async function resolve(specifier, context, nextResolve) {
  return await nextResolve(specifier, context);
}
`,
    "main.mjs": `
import { register } from "node:module";
register("./hooks.mjs", import.meta.url);
try {
  await import("./real.mjs");
  console.log("NO_ERROR");
} catch (error) {
  console.log("ERROR:" + error.message);
}
`,
    "real.mjs": `export const real = true;\n`,
  });
  assertEquals(resolveFixture.code, 0, resolveFixture.stderr);
  assert(
    resolveFixture.stdout.includes(
      "module.register() resolve hooks must complete synchronously",
    ),
    resolveFixture.stdout,
  );

  const initializeFixture = await runFixture({
    "hooks.mjs": `
export async function initialize() {}
export function load() {
  return { format: "module", shortCircuit: true, source: "" };
}
`,
    "main.mjs": `
import { register } from "node:module";
try {
  register("./hooks.mjs", import.meta.url);
  console.log("NO_ERROR");
} catch (error) {
  console.log("ERROR:" + error.message);
}
`,
  });
  assertEquals(initializeFixture.code, 0, initializeFixture.stderr);
  assert(
    initializeFixture.stdout.includes(
      "module.register() initialize() must complete synchronously",
    ),
    initializeFixture.stdout,
  );
});

Deno.test("[node/module register] missing hooks module throws", async () => {
  const { code, stdout, stderr } = await runFixture({
    "main.mjs": `
import { register } from "node:module";
try {
  register("./missing.mjs", import.meta.url);
  console.log("NO_ERROR");
} catch (error) {
  console.log("THREW:" + error.message);
}
`,
  });
  assertEquals(code, 0, stderr);
  assert(stdout.includes("THREW:"), stdout);
});

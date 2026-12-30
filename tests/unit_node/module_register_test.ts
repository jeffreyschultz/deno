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

Deno.test("[node/module register] async resolve hook works and async initialize is rejected", async () => {
  const resolveFixture = await runFixture({
    "hooks.mjs": `
export async function resolve(specifier, context, nextResolve) {
  if (specifier === "virtual:async-resolve") {
    await Promise.resolve();
    return { url: "virtual:async-resolve-mod", shortCircuit: true };
  }
  const result = await nextResolve(specifier, context);
  return result;
}
export async function load(url, context, nextLoad) {
  if (url === "virtual:async-resolve-mod") {
    return {
      format: "module",
      shortCircuit: true,
      source: "export const value = 'async-resolve';",
    };
  }
  return await nextLoad(url, context);
}
`,
    "main.mjs": `
import { register } from "node:module";
register("./hooks.mjs", import.meta.url);
const virtual = await import("virtual:async-resolve");
const real = await import("./real.mjs");
console.log(JSON.stringify({ value: virtual.value, real: real.real }));
`,
    "real.mjs": `export const real = "real-value";\n`,
  });
  assertEquals(resolveFixture.code, 0, resolveFixture.stderr);
  const line = resolveFixture.stdout.trim().split("\n").find((l) =>
    l.includes("async-resolve")
  );
  assert(line, `missing result line in stdout: ${resolveFixture.stdout}`);
  assertEquals(JSON.parse(line!), {
    value: "async-resolve",
    real: "real-value",
  });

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

Deno.test("[node/module register] MessagePort handshake works with async resolve hook", async () => {
  const { code, stdout, stderr } = await runFixture({
    "hooks.mjs": `
export function initialize(data) {
  const port = data.port;
  port.addEventListener("message", (event) => {
    if (event.data.method === "ping") {
      port.postMessage({ ackId: event.data.id, result: "pong" });
    }
  });
}
export async function resolve(specifier, context, nextResolve) {
  const result = await nextResolve(specifier, context);
  return result;
}
export async function load(url, context, nextLoad) {
  return await nextLoad(url, context);
}
`,
    "main.mjs": `
import { register } from "node:module";
import { MessageChannel } from "node:worker_threads";
const { port1, port2 } = new MessageChannel();
register("./hooks.mjs", import.meta.url, {
  data: { port: port2 },
  transferList: [port2],
});
const ack = await new Promise((resolve) => {
  port1.addEventListener("message", (event) => resolve(event.data));
  port1.postMessage({ id: 7, method: "ping" });
});
const real = await import("./real.mjs");
console.log(JSON.stringify({
  ackId: ack.ackId,
  result: ack.result,
  real: real.real,
}));
port1.close();
`,
    "real.mjs": `export const real = "real-value";\n`,
  });
  assertEquals(code, 0, stderr);
  const line = stdout.trim().split("\n").find((l) => l.includes("ackId"));
  assert(line, `missing result line in stdout: ${stdout}`);
  assertEquals(JSON.parse(line!), {
    ackId: 7,
    result: "pong",
    real: "real-value",
  });
});

Deno.test("[node/module register] deferred async resolve handles re-imports, top-level await, and nested imports", async () => {
  const { code, stdout, stderr } = await runFixture({
    "hooks.mjs": `
export async function resolve(specifier, context, nextResolve) {
  if (specifier === "virtual:outer") {
    globalThis.nestedImport = import("virtual:nested");
    await Promise.resolve();
    return { url: "virtual:outer-mod", shortCircuit: true };
  }
  if (specifier === "virtual:nested") {
    return { url: "virtual:nested-mod", shortCircuit: true };
  }
  return await nextResolve(specifier, context);
}
export async function load(url, context, nextLoad) {
  if (url === "virtual:outer-mod") {
    return {
      format: "module",
      shortCircuit: true,
      source: "export const value = 'outer';",
    };
  }
  if (url === "virtual:nested-mod") {
    return {
      format: "module",
      shortCircuit: true,
      source: "export const value = 'nested';",
    };
  }
  return await nextLoad(url, context);
}
`,
    "main.mjs": `
import { register } from "node:module";
register("./hooks.mjs", import.meta.url);
const first = await import("./real.mjs");
const second = await import("./real.mjs");
const [tla1, tla2] = await Promise.all([
  import("./tla.mjs"),
  import("./tla.mjs"),
]);
const outer = await import("virtual:outer");
const nested = await globalThis.nestedImport;
console.log(JSON.stringify({
  sameReal: first === second,
  real: second.value,
  sameTla: tla1 === tla2,
  tla: tla2.value,
  outer: outer.value,
  nested: nested.value,
}));
`,
    "real.mjs": `export const value = "real";\n`,
    "tla.mjs": `
await new Promise((resolve) => setTimeout(resolve, 10));
export const value = "tla";
`,
  });
  assertEquals(code, 0, stderr);
  const line = stdout.trim().split("\n").find((l) => l.includes("sameReal"));
  assert(line, `missing result line in stdout: ${stdout}`);
  assertEquals(JSON.parse(line!), {
    sameReal: true,
    real: "real",
    sameTla: true,
    tla: "tla",
    outer: "outer",
    nested: "nested",
  });
});

Deno.test("[node/module register] async resolve hook rejection and never-settling promise", async () => {
  const { code, stdout, stderr } = await runFixture({
    "hooks.mjs": `
export async function resolve(specifier, context, nextResolve) {
  if (specifier === "virtual:reject") {
    await Promise.resolve();
    throw new Error("resolve rejected");
  }
  if (specifier === "virtual:hang") {
    await new Promise(() => {});
  }
  return await nextResolve(specifier, context);
}
`,
    "real.mjs": `export const value = "real";\n`,
    "main.mjs": `
import { register } from "node:module";
register("./hooks.mjs", import.meta.url);
let rejectMessage = "";
try {
  await import("virtual:reject");
} catch (error) {
  rejectMessage = error.message;
}
let hangMessage = "";
try {
  await import("virtual:hang");
} catch (error) {
  hangMessage = error.message;
}
const real = await import("./real.mjs");
console.log(JSON.stringify({ rejectMessage, hangMessage, real: real.value }));
`,
  });
  assertEquals(code, 0, stderr);
  const line = stdout.trim().split("\n").find((l) =>
    l.includes("rejectMessage")
  );
  assert(line, `missing result line in stdout: ${stdout}`);
  const result = JSON.parse(line!);
  assertEquals(result.real, "real");
  assert(
    result.rejectMessage.includes("resolve rejected"),
    result.rejectMessage,
  );
  assert(
    result.hangMessage.includes(
      "must settle without waiting for event-loop work",
    ),
    result.hangMessage,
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

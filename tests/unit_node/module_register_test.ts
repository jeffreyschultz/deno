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

Deno.test("[node/module register] async resolve hook and async initialize work", async () => {
  const resolveFixture = await runFixture({
    "hooks.mjs": `
let initialized;
export async function initialize(data) {
  await Promise.resolve();
  initialized = data;
}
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
      source: "export const value = 'async-resolve'; export const initialized = " +
        JSON.stringify(initialized) + ";",
    };
  }
  return await nextLoad(url, context);
}
`,
    "main.mjs": `
import { register } from "node:module";
register("./hooks.mjs", import.meta.url, { data: { from: "options" } });
const virtual = await import("virtual:async-resolve");
const real = await import("./real.mjs");
console.log(JSON.stringify({
  value: virtual.value,
  initialized: virtual.initialized,
  real: real.real,
}));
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
    initialized: { from: "options" },
    real: "real-value",
  });
});

Deno.test("[node/module register] async initialize waiting on event loop runs before resolution and loading", async () => {
  const resolveFixture = await runFixture({
    "hooks.mjs": `
import { readFile } from "node:fs/promises";
let setup;
export async function initialize(data) {
  await new Promise((resolve) => setTimeout(resolve, 5));
  setup = (await readFile(new URL("./setup.txt", import.meta.url), "utf8"))
    .trim() + ":" + data.tag;
}
export async function resolve(specifier, context, nextResolve) {
  if (specifier === "virtual:async-init") {
    await Promise.resolve();
    return { url: "virtual:async-init-mod", shortCircuit: true };
  }
  return await nextResolve(specifier, context);
}
export async function load(url, context, nextLoad) {
  if (url === "virtual:async-init-mod") {
    return {
      format: "module",
      shortCircuit: true,
      source: "export const value = " + JSON.stringify(setup) + ";",
    };
  }
  return await nextLoad(url, context);
}
`,
    "setup.txt": "setup-value\n",
    "main.mjs": `
import { register } from "node:module";
register("./hooks.mjs", import.meta.url, { data: { tag: "data" } });
const virtual = await import("virtual:async-init");
const real = await import("./real.mjs");
console.log(JSON.stringify({ value: virtual.value, real: real.real }));
`,
    "real.mjs": `export const real = "real-value";\n`,
  });
  assertEquals(resolveFixture.code, 0, resolveFixture.stderr);
  const resolveLine = resolveFixture.stdout.trim().split("\n").find((l) =>
    l.includes("setup-value")
  );
  assert(
    resolveLine,
    `missing result line in stdout: ${resolveFixture.stdout}`,
  );
  assertEquals(JSON.parse(resolveLine!), {
    value: "setup-value:data",
    real: "real-value",
  });

  const loadFixture = await runFixture({
    "hooks.mjs": `
let setup = "not-ready";
export async function initialize() {
  await new Promise((resolve) => setTimeout(resolve, 5));
  setup = "ready";
}
export async function load(url, context, nextLoad) {
  if (url.endsWith("/real.mjs")) {
    return {
      format: "module",
      shortCircuit: true,
      source: "export const value = " + JSON.stringify(setup) + ";",
    };
  }
  return await nextLoad(url, context);
}
`,
    "main.mjs": `
import { register } from "node:module";
register("./hooks.mjs", import.meta.url);
const real = await import("./real.mjs");
console.log(JSON.stringify({ value: real.value }));
`,
    "real.mjs": `export const value = "original";\n`,
  });
  assertEquals(loadFixture.code, 0, loadFixture.stderr);
  const loadLine = loadFixture.stdout.trim().split("\n").find((l) =>
    l.includes("ready")
  );
  assert(loadLine, `missing result line in stdout: ${loadFixture.stdout}`);
  assertEquals(JSON.parse(loadLine!), { value: "ready" });

  const importFixture = await runFixture({
    "helper.mjs": `export const helperValue = "helper-ok";\n`,
    "hooks.mjs": `
let setup = "not-ready";
export async function initialize() {
  await new Promise((resolve) => setTimeout(resolve, 5));
  const helper = await import("./helper.mjs");
  setup = helper.helperValue;
}
export async function load(url, context, nextLoad) {
  if (url.endsWith("/real.mjs")) {
    return {
      format: "module",
      shortCircuit: true,
      source: "export const value = " + JSON.stringify(setup) + ";",
    };
  }
  return await nextLoad(url, context);
}
`,
    "main.mjs": `
import { register } from "node:module";
register("./hooks.mjs", import.meta.url);
const real = await import("./real.mjs");
console.log(JSON.stringify({ value: real.value }));
`,
    "real.mjs": `export const value = "original";\n`,
  });
  assertEquals(importFixture.code, 0, importFixture.stderr);
  const importLine = importFixture.stdout.trim().split("\n").find((l) =>
    l.includes("helper-ok")
  );
  assert(importLine, `missing result line in stdout: ${importFixture.stdout}`);
  assertEquals(JSON.parse(importLine!), { value: "helper-ok" });

  const sequenceFixture = await runFixture({
    "hooks1.mjs": `
let value = "one";
export async function initialize() {
  await new Promise((resolve) => setTimeout(resolve, 15));
  console.log("init1 done");
}
export async function load(url, context, nextLoad) {
  if (url.endsWith("/real.mjs")) {
    return {
      format: "module",
      shortCircuit: true,
      source: "export const value = " + JSON.stringify(value) + ";",
    };
  }
  return await nextLoad(url, context);
}
`,
    "hooks2.mjs": `
let value = "two";
export async function initialize() {
  await new Promise((resolve) => setTimeout(resolve, 5));
  console.log("init2 done");
}
export async function load(url, context, nextLoad) {
  if (url.endsWith("/real.mjs")) {
    return {
      format: "module",
      shortCircuit: true,
      source: "export const value = " + JSON.stringify(value) + ";",
    };
  }
  return await nextLoad(url, context);
}
`,
    "hooks3.mjs": `
let value = "three";
export function initialize() {
  console.log("init3 done");
}
export async function load(url, context, nextLoad) {
  if (url.endsWith("/real.mjs")) {
    return {
      format: "module",
      shortCircuit: true,
      source: "export const value = " + JSON.stringify(value) + ";",
    };
  }
  return await nextLoad(url, context);
}
`,
    "main.mjs": `
import { register } from "node:module";
register("./hooks1.mjs", import.meta.url);
register("./hooks2.mjs", import.meta.url);
register("./hooks3.mjs", import.meta.url);
const real = await import("./real.mjs");
console.log(JSON.stringify({ value: real.value }));
`,
    "real.mjs": `export const value = "original";\n`,
  });
  assertEquals(sequenceFixture.code, 0, sequenceFixture.stderr);
  assertEquals(
    sequenceFixture.stdout.trim(),
    'init1 done\ninit2 done\ninit3 done\n{"value":"three"}',
  );
});

Deno.test("[node/module register] async initialize rejection and never-settling promise", async () => {
  const syncFixture = await runFixture({
    "reject.mjs": `
export function initialize() {
  return Promise.reject(new Error("init sync reject"));
}
`,
    "never.mjs": `
export function initialize() {
  return new Promise(() => {});
}
`,
    "main.mjs": `
import { register } from "node:module";
let rejectMessage = "";
try {
  register("./reject.mjs", import.meta.url);
} catch (error) {
  rejectMessage = error.message;
}
let neverCode = "";
try {
  register("./never.mjs", import.meta.url);
} catch (error) {
  neverCode = error.code;
}
console.log(JSON.stringify({ rejectMessage, neverCode }));
`,
  });
  assertEquals(syncFixture.code, 0, syncFixture.stderr);
  const syncLine = syncFixture.stdout.trim().split("\n").find((l) =>
    l.includes("rejectMessage")
  );
  assert(syncLine, `missing result line in stdout: ${syncFixture.stdout}`);
  const syncResult = JSON.parse(syncLine!);
  assert(
    syncResult.rejectMessage.includes("init sync reject"),
    syncResult.rejectMessage,
  );
  assertEquals(syncResult.neverCode, "ERR_ASYNC_LOADER_REQUEST_NEVER_SETTLED");

  const asyncFixture = await runFixture({
    "hooks.mjs": `
export async function initialize() {
  await new Promise((resolve) => setTimeout(resolve, 5));
  throw new Error("init async reject");
}
export function resolve(specifier, context, nextResolve) {
  if (specifier === "virtual:init-reject") {
    return { url: "virtual:init-reject-mod", shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
export async function load(url, context, nextLoad) {
  if (url === "virtual:init-reject-mod") {
    return { format: "module", shortCircuit: true, source: "export default 1;" };
  }
  return await nextLoad(url, context);
}
`,
    "main.mjs": `
import { register } from "node:module";
register("./hooks.mjs", import.meta.url);
let message = "";
try {
  await import("virtual:init-reject");
} catch (error) {
  message = String(error?.message ?? error);
}
console.log(JSON.stringify({ message }));
`,
  });
  assertEquals(asyncFixture.code, 0, asyncFixture.stderr);
  const asyncLine = asyncFixture.stdout.trim().split("\n").find((l) =>
    l.includes("message")
  );
  assert(asyncLine, `missing result line in stdout: ${asyncFixture.stdout}`);
  const asyncResult = JSON.parse(asyncLine!);
  assert(
    asyncResult.message.includes("init async reject"),
    asyncResult.message,
  );

  const unobservedFixture = await runFixture({
    "hooks.mjs": `
export async function initialize() {
  await new Promise((resolve) => setTimeout(resolve, 5));
  throw new Error("init unobserved reject");
}
`,
    "main.mjs": `
import { register } from "node:module";
register("./hooks.mjs", import.meta.url);
`,
  });
  assert(
    unobservedFixture.code !== 0,
    `expected non-zero exit, got ${unobservedFixture.code}`,
  );
  assert(
    unobservedFixture.stderr.includes("init unobserved reject"),
    unobservedFixture.stderr,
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

Deno.test("[node/module register] nested and active-hook imports during initialize", async () => {
  const nestedFixture = await runFixture({
    "hooks1.mjs": `
let setup = "not-ready";
export async function initialize() {
  await new Promise((resolve) => setTimeout(resolve, 10));
  const helper = await import("./helper1.mjs");
  setup = helper.helperValue;
  console.log("nested-init1 " + setup);
}
`,
    "helper1.mjs": `
import { innerValue } from "./inner1.mjs";
const direct = await import("./direct1.mjs");
export const helperValue = innerValue + ":" + direct.directValue;
`,
    "inner1.mjs": `
const nested = await import("./nested1.mjs");
export const innerValue = "inner-ok:" + nested.nestedValue;
`,
    "direct1.mjs": `export const directValue = "direct-ok";\n`,
    "nested1.mjs": `export const nestedValue = "nested-ok";\n`,
    "hooks2.mjs": `
let setup = "not-ready";
export async function initialize() {
  await new Promise((resolve) => setTimeout(resolve, 5));
  const helper = await import("./helper2.mjs");
  setup = helper.helperValue;
  console.log("nested-init2 " + setup);
}
export async function load(url, context, nextLoad) {
  if (url.endsWith("/real.mjs")) {
    return {
      format: "module",
      shortCircuit: true,
      source: "export const value = " + JSON.stringify(setup) + ";",
    };
  }
  return await nextLoad(url, context);
}
`,
    "helper2.mjs": `
const nested = await import("./nested2.mjs");
export const helperValue = "helper2-ok:" + nested.nestedValue;
`,
    "nested2.mjs": `export const nestedValue = "nested2-ok";\n`,
    "main.mjs": `
import { register } from "node:module";
register("./hooks1.mjs", import.meta.url);
register("./hooks2.mjs", import.meta.url);
const real = await import("./real.mjs");
console.log(JSON.stringify({ value: real.value }));
`,
    "real.mjs": `export const value = "original";\n`,
  });
  assertEquals(nestedFixture.code, 0, nestedFixture.stderr);
  assertEquals(
    nestedFixture.stdout.trim(),
    'nested-init1 inner-ok:nested-ok:direct-ok\nnested-init2 helper2-ok:nested2-ok\n{"value":"helper2-ok:nested2-ok"}',
  );

  const failedNestedFixture = await runFixture({
    "hooks.mjs": `
export async function initialize() {
  await import("./missing.mjs");
}
`,
    "main.mjs": `
import { register } from "node:module";
register("./hooks.mjs", import.meta.url);
let message = "";
try {
  await import("./real.mjs");
} catch (error) {
  message = String(error?.message ?? error);
}
console.log(JSON.stringify({ message }));
`,
    "real.mjs": `export const value = "original";\n`,
  });
  assertEquals(failedNestedFixture.code, 0, failedNestedFixture.stderr);
  const failedLine = failedNestedFixture.stdout.trim().split("\n").find((l) =>
    l.includes("message")
  );
  assert(
    failedLine,
    `missing result line in stdout: ${failedNestedFixture.stdout}`,
  );
  assert(
    JSON.parse(failedLine!).message.includes("missing.mjs"),
    failedLine!,
  );

  const activeHookFixture = await runFixture({
    "hooks1.mjs": `
export function initialize() {
  console.log("active-init1");
}
export async function load(url, context, nextLoad) {
  if (url.endsWith("/helper.mjs")) {
    const extra = await import("./extra.mjs");
    return {
      format: "module",
      shortCircuit: true,
      source: "export const value = " +
        JSON.stringify("helper:" + extra.extraValue) + ";",
    };
  }
  return await nextLoad(url, context);
}
`,
    "extra.mjs": `export const extraValue = "extra-ok";\n`,
    "hooks2.mjs": `
export async function initialize() {
  await new Promise((resolve) => setTimeout(resolve, 5));
  const helper = await import("./helper.mjs");
  console.log("active-init2 " + helper.value);
}
export async function load(url, context, nextLoad) {
  if (url.endsWith("/real.mjs")) {
    return {
      format: "module",
      shortCircuit: true,
      source: "export const value = 'two';",
    };
  }
  return await nextLoad(url, context);
}
`,
    "main.mjs": `
import { register } from "node:module";
register("./hooks1.mjs", import.meta.url);
register("./hooks2.mjs", import.meta.url);
const real = await import("./real.mjs");
console.log(JSON.stringify({ value: real.value }));
`,
    "real.mjs": `export const value = "original";\n`,
  });
  assertEquals(activeHookFixture.code, 0, activeHookFixture.stderr);
  assertEquals(
    activeHookFixture.stdout.trim(),
    'active-init1\nactive-init2 helper:extra-ok\n{"value":"two"}',
  );
});

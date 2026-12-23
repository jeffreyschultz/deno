// Copyright 2018-2026 the Deno authors. MIT license.

import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { parse } from "@std/yaml/parse";
import {
  buildSummary,
  computeViewIds,
  DEFAULT_WORK_PATH,
  effectiveRequirements,
  validateWork,
  validateWorkObject,
  validateWorkText,
} from "./work.ts";

type Doc = Record<string, unknown>;
type Item = Record<string, unknown>;

function validDoc(): Doc {
  return parse(Deno.readTextFileSync(DEFAULT_WORK_PATH)) as Doc;
}

function items(doc: Doc, key: string): Item[] {
  return doc[key] as Item[];
}

function itemById(doc: Doc, key: string, id: string): Item {
  const found = items(doc, key).find((item) => item.id === id);
  if (!found) throw new Error(`Missing ${key} item ${id}`);
  return found;
}

function errorsFor(mutate: (doc: Doc) => void): string[] {
  const doc = validDoc();
  mutate(doc);
  return validateWorkObject(doc).errors;
}

function runCli(args: string[]) {
  const configPath = new URL("./deno.json", import.meta.url).pathname;
  const toolPath = new URL("./work.ts", import.meta.url).pathname;
  const rootPath = new URL("..", import.meta.url).pathname;
  const command = new Deno.Command(Deno.execPath(), {
    args: ["run", "-A", "--config", configPath, toolPath, ...args],
    cwd: rootPath,
    stdout: "piped",
    stderr: "piped",
  });
  return command.output();
}

function decode(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

Deno.test("current WORK.yml is valid and has a summary", () => {
  const result = validateWork();
  assertEquals(result.errors, []);
  assert(result.valid);
  assert(result.summary !== null);
  assert(result.summary.totals.tasks > 0);
  assertEquals(result.data?.tasks.length, result.summary.totals.tasks);
});

Deno.test("validateWorkText reports YAML parse errors", () => {
  const result = validateWorkText("work: [\n");
  assert(!result.valid);
  assertStringIncludes(result.errors[0], "YAML parse error");
});

Deno.test("validateWorkObject rejects a non-mapping root", () => {
  const result = validateWorkObject([]);
  assert(!result.valid);
  assertStringIncludes(result.errors[0], "root must be a mapping");
});

Deno.test("validateWorkObject rejects duplicate ids", () => {
  const errors = errorsFor((doc) => {
    const tasks = items(doc, "tasks");
    tasks.push(structuredClone(tasks[0]));
  });
  assert(errors.some((error) => error.includes("duplicate id")));
});

Deno.test("validateWorkObject rejects a stale discovery snapshot", () => {
  const errors = errorsFor((doc) => {
    const discovery = doc.discovery as Doc;
    const views = discovery.views as Item[];
    views[0].snapshot = ["T-0001"];
  });
  assert(errors.some((error) => error.includes("snapshot: out of date")));
});

Deno.test("validateWorkObject rejects a done task with pending criteria", () => {
  const errors = errorsFor((doc) => {
    const task = itemById(doc, "tasks", "T-0051");
    const criteria = task.acceptance_criteria as Item[];
    criteria[0].status = "pending";
  });
  assert(
    errors.some((error) =>
      error.includes("done task requires all criteria 'met' or 'waived'")
    ),
  );
});

Deno.test("validateWorkObject enforces requirement applicability", () => {
  const errors = errorsFor((doc) => {
    items(doc, "requirements").push({
      id: "REQ-016",
      title: "Test requirement",
      category: "process",
      rule: "MUST",
      statement: "Test statement.",
      verification: "Test verification.",
      evidence: "Test evidence.",
      applies_to: ["FAM-012"],
    });
  });
  assert(
    errors.some((error) =>
      error.includes("missing applicable requirement 'REQ-016'")
    ),
  );
});

Deno.test("validateWorkObject enforces research link reciprocity", () => {
  const errors = errorsFor((doc) => {
    const task = items(doc, "tasks").find((item) => {
      const ids = item.research_ids;
      return Array.isArray(ids) && ids.length > 0;
    });
    if (!task) throw new Error("No task with research links");
    const researchId = (task.research_ids as string[])[0];
    itemById(doc, "research", researchId).linked_task_ids = [];
  });
  assert(
    errors.some((error) =>
      error.includes("missing task") && error.includes("research_ids")
    ),
  );
});

Deno.test("effectiveRequirements merges the profile and extra requirements", () => {
  const ids = effectiveRequirements(
    { profile: "docs", requirements: ["REQ-014"] },
    { docs: ["REQ-001", "REQ-002"] },
  );
  assertEquals(ids, ["REQ-001", "REQ-002", "REQ-014"]);
  assertEquals(
    effectiveRequirements({ profile: "docs" }, undefined),
    [],
  );
});

Deno.test("computeViewIds filters and sorts entries", () => {
  const tasks = new Map([
    ["T-0002", { id: "T-0002", status: "ready", horizon: "current" }],
    ["T-0001", { id: "T-0001", status: "ready", horizon: "current" }],
    ["T-0003", { id: "T-0003", status: "done", horizon: "current" }],
  ]) as unknown as Parameters<typeof computeViewIds>[1];
  const ids = computeViewIds(
    { section: "tasks", selector: { status: ["ready"] } },
    tasks,
    new Map(),
    new Map(),
  );
  assertEquals(ids, ["T-0001", "T-0002"]);
  assertEquals(
    computeViewIds({ section: "other" }, tasks, new Map(), new Map()),
    null,
  );
});

Deno.test("buildSummary counts tasks and in-flight work", () => {
  const summary = buildSummary({
    tasks: [
      {
        id: "T-0002",
        status: "in_progress",
        priority: "P1",
        horizon: "current",
        family: "FAM-001",
      },
      {
        id: "T-0001",
        status: "done",
        priority: "P2",
        horizon: "next",
        family: "FAM-001",
      },
      { id: "T-0003", status: "unknown" },
    ],
  });
  assertEquals(summary.totals.tasks, 3);
  assertEquals(summary.tasks_by_status.in_progress, 1);
  assertEquals(summary.tasks_by_status.done, 1);
  assertEquals(summary.tasks_by_priority.P1, 1);
  assertEquals(summary.tasks_by_horizon.current, 1);
  assertEquals(summary.tasks_by_family["FAM-001"], 2);
  assertEquals(summary.in_flight, ["T-0002"]);
});

Deno.test("CLI validate exits 0 and reports valid WORK.yml", async () => {
  const output = await runCli(["validate"]);
  assertEquals(output.code, 0);
  assertStringIncludes(decode(output.stdout), "WORK.yml is valid");
});

Deno.test("CLI list --json returns filtered tasks", async () => {
  const output = await runCli([
    "list",
    "--family",
    "FAM-012",
    "--status",
    "done",
    "--json",
  ]);
  assertEquals(output.code, 0);
  const tasks = JSON.parse(decode(output.stdout)) as Item[];
  assert(tasks.length >= 1);
  assert(tasks.every((task) => task.family === "FAM-012"));
  assert(tasks.every((task) => task.status === "done"));
  assert(tasks.some((task) => task.id === "T-0051"));
});

Deno.test("CLI trace --json walks a task and its requirements", async () => {
  const output = await runCli(["trace", "T-0051", "--json"]);
  assertEquals(output.code, 0);
  const trace = JSON.parse(decode(output.stdout)) as Doc;
  assertEquals(trace.kind, "task");
  assert(Array.isArray(trace.requirements));
  assert((trace.requirements as string[]).length > 0);
});

Deno.test("CLI resolves archived task IDs through archive task_ref", async () => {
  const show = await runCli(["show", "T-0001"]);
  assertEquals(show.code, 0);
  const entry = JSON.parse(decode(show.stdout)) as Item;
  assertEquals(entry.id, "ARC-011");
  assertEquals(entry.task_ref, "T-0001");

  const req = await runCli(["requirements", "T-0001"]);
  assertEquals(req.code, 0);
  assertStringIncludes(decode(req.stdout), "archived as ARC-011");
  const reqJson = await runCli(["requirements", "T-0001", "--json"]);
  assertEquals(reqJson.code, 0);
  const reqData = JSON.parse(decode(reqJson.stdout)) as Doc;
  assertEquals(reqData.archived_as, "ARC-011");

  const trace = await runCli(["trace", "T-0001", "--json"]);
  assertEquals(trace.code, 0);
  const traceData = JSON.parse(decode(trace.stdout)) as Doc;
  assertEquals(traceData.kind, "archive");
  assertEquals((traceData.entry as Item).id, "ARC-011");

  const missing = await runCli(["show", "T-9999"]);
  assertEquals(missing.code, 1);
});

Deno.test("CLI returns exit 2 for unknown list options", async () => {
  const output = await runCli(["list", "--bogus", "x"]);
  assertEquals(output.code, 2);
  assertStringIncludes(decode(output.stderr), "Unknown list option");
});

Deno.test("CLI validate --file --json reports invalid YAML", async () => {
  const tempPath = await Deno.makeTempFile({ suffix: ".yml" });
  try {
    await Deno.writeTextFile(tempPath, "work: {}\n");
    const output = await runCli(["validate", "--json", "--file", tempPath]);
    assertEquals(output.code, 1);
    const result = JSON.parse(decode(output.stdout)) as Doc;
    assertEquals(result.valid, false);
    assert(Array.isArray(result.errors));
    assert((result.errors as string[]).length > 0);
  } finally {
    await Deno.remove(tempPath);
  }
});

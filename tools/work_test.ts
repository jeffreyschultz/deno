// Copyright 2018-2026 the Deno authors. MIT license.

import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { parse } from "@std/yaml/parse";
import {
  ARCHIVE_KEYS,
  ARCHIVE_STATUSES,
  buildSummary,
  computeSnapshots,
  computeViewIds,
  CRITERION_STATUSES,
  DEFAULT_WORK_PATH,
  DIFFICULTIES,
  effectiveRequirements,
  FAMILY_KEYS,
  FAMILY_STATUSES,
  GOAL_KEYS,
  GOAL_STATUSES,
  HISTORY_EVENTS,
  HORIZONS,
  ID_PATTERNS,
  LINK_KINDS,
  LOG_ACTIONS,
  LOG_KEYS,
  MILESTONE_STATUSES,
  PLAN_KEYS,
  PLAN_STATUSES,
  PRIORITIES,
  REQUIRED_ARCHIVE_KEYS,
  REQUIRED_ARCHIVE_POLICY_KEYS,
  REQUIRED_BASELINE_KEYS,
  REQUIRED_CADENCE_KEYS,
  REQUIRED_CRITERION_KEYS,
  REQUIRED_DISCOVERY_KEYS,
  REQUIRED_ENTRY_POINT_KEYS,
  REQUIRED_FAMILY_KEYS,
  REQUIRED_GOAL_KEYS,
  REQUIRED_HISTORY_KEYS,
  REQUIRED_LINK_KEYS,
  REQUIRED_LOE_KEYS,
  REQUIRED_LOG_KEYS,
  REQUIRED_MILESTONE_KEYS,
  REQUIRED_PLAN_KEYS,
  REQUIRED_PROFILES,
  REQUIRED_REQUIREMENT_KEYS,
  REQUIRED_RESEARCH_KEYS,
  REQUIRED_SOURCE_KEYS,
  REQUIRED_TASK_KEYS,
  REQUIRED_TRANSITION_KEYS,
  REQUIRED_VERIFICATION_KEYS,
  REQUIRED_VIEW_KEYS,
  REQUIRED_VIEWS,
  REQUIRED_WORK_KEYS,
  REQUIREMENT_CATEGORIES,
  REQUIREMENT_KEYS,
  REQUIREMENT_RULES,
  RESEARCH_KEYS,
  RESEARCH_STATUSES,
  SELECTOR_FIELDS,
  SIZES,
  SOURCE_KINDS,
  TASK_KEYS,
  TASK_STATUSES,
  TOP_LEVEL_KEYS,
  updateSnapshotsText,
  validateWork,
  validateWorkObject,
  validateWorkText,
  VERIFICATION_STATUSES,
  VIEW_SECTIONS,
  WORK_KEYS,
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
    const task = itemById(doc, "tasks", "T-0052");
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
  assert(tasks.some((task) => task.id === "T-0052"));
});

Deno.test("CLI trace --json walks a task and its requirements", async () => {
  const output = await runCli(["trace", "T-0052", "--json"]);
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

const STALE_SNAPSHOT_POINT = "      snapshot: []\n    - id: ready_now";
const STALE_SNAPSHOT_TEXT =
  "      snapshot:\n        - T-0001\n    - id: ready_now";

function staleWorkText(): string {
  const text = Deno.readTextFileSync(DEFAULT_WORK_PATH);
  const stale = text.replace(STALE_SNAPSHOT_POINT, STALE_SNAPSHOT_TEXT);
  assert(
    stale !== text,
    "WORK.yml no longer has the empty current snapshot expected by this test",
  );
  return stale;
}

Deno.test("computeSnapshots matches every view snapshot in WORK.yml", () => {
  const doc = validDoc();
  const snapshots = computeSnapshots(
    doc as unknown as Parameters<typeof computeSnapshots>[0],
  );
  const views = (doc.discovery as Doc).views as Item[];
  assertEquals(snapshots.length, views.length);
  for (const view of views) {
    const found = snapshots.find((entry) => entry.id === view.id);
    assert(found, `No computed snapshot for view ${view.id}`);
    assertEquals(
      found.snapshot,
      [...(view.snapshot as string[])].sort(),
      `computed snapshot differs from WORK.yml for view ${view.id}`,
    );
  }
});

Deno.test("updateSnapshotsText repairs stale snapshots and validates", () => {
  const stale = staleWorkText();
  assert(
    !validateWorkText(stale).valid,
    "stale snapshot fixture must fail validation",
  );
  const data = parse(stale) as unknown as Parameters<
    typeof updateSnapshotsText
  >[1];
  const result = updateSnapshotsText(stale, data);
  assertEquals(result.errors, []);
  assert(result.text !== stale);
  assertEquals(validateWorkText(result.text).errors, []);
  const repaired = parse(result.text) as Doc;
  const views = (repaired.discovery as Doc).views as Item[];
  const current = views.find((view) => view.id === "current");
  assertEquals(current?.snapshot, []);
});

Deno.test("CLI snapshots prints views and --write updates WORK.yml", async () => {
  const json = await runCli(["snapshots", "--json"]);
  assertEquals(json.code, 0);
  const payload = JSON.parse(decode(json.stdout)) as Doc;
  const views = payload.views as Item[];
  assert(views.length > 0);
  assertEquals(payload.changed, false);
  assert(views.some((view) => view.id === "current"));

  const tempPath = await Deno.makeTempFile({ suffix: ".yml" });
  try {
    await Deno.writeTextFile(tempPath, staleWorkText());
    const read = await runCli(["snapshots", "--file", tempPath]);
    assertEquals(read.code, 0);
    assertStringIncludes(decode(read.stdout), "current: []");

    const invalid = await runCli(["validate", "--file", tempPath]);
    assertEquals(invalid.code, 1);

    const write = await runCli(["snapshots", "--write", "--file", tempPath]);
    assertEquals(write.code, 0);
    assertStringIncludes(
      decode(write.stdout),
      "Updated discovery snapshots",
    );

    const valid = await runCli(["validate", "--file", tempPath]);
    assertEquals(valid.code, 0);
    assertStringIncludes(
      decode(valid.stdout),
      "WORK.yml is valid",
    );

    const again = await runCli(["snapshots", "--write", "--file", tempPath]);
    assertEquals(again.code, 0);
    assertStringIncludes(decode(again.stdout), "already up to date");
  } finally {
    await Deno.remove(tempPath);
  }
});

function loadSchema(): Doc {
  return JSON.parse(
    Deno.readTextFileSync(new URL("./work.schema.json", import.meta.url)),
  ) as Doc;
}

function schemaDef(schema: Doc, name: string): Doc {
  const definitions = schema.definitions as Record<string, Doc>;
  const found = definitions[name];
  assert(found, `schema definition ${name} is missing`);
  return found;
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort();
}

function assertEnum(
  schema: Doc,
  defName: string,
  expected: readonly string[],
  label: string,
): void {
  assertEquals(
    uniqueSorted(schemaDef(schema, defName).enum as string[]),
    uniqueSorted(expected),
    `${label}: enum drift`,
  );
}

function assertShape(
  schema: Doc,
  defName: string,
  required: readonly string[],
  properties: readonly string[],
  label: string,
): void {
  const definition = schemaDef(schema, defName);
  if (required.length > 0 || definition.required !== undefined) {
    assertEquals(
      uniqueSorted(definition.required as string[]),
      uniqueSorted(required),
      `${label}: required drift`,
    );
  }
  assertEquals(
    uniqueSorted(Object.keys(definition.properties as Doc)),
    uniqueSorted(properties),
    `${label}: properties drift`,
  );
}

Deno.test("schema required fields and properties match the validator", () => {
  const schema = loadSchema();
  assertEquals(
    uniqueSorted(schema.required as string[]),
    uniqueSorted(TOP_LEVEL_KEYS),
    "root: required drift",
  );
  assertEquals(
    uniqueSorted(Object.keys(schema.properties as Doc)),
    uniqueSorted(TOP_LEVEL_KEYS),
    "root: properties drift",
  );
  assertShape(schema, "work", REQUIRED_WORK_KEYS, WORK_KEYS, "work");
  assertShape(
    schema,
    "goal",
    REQUIRED_GOAL_KEYS,
    GOAL_KEYS,
    "goal",
  );
  assertShape(
    schema,
    "family",
    REQUIRED_FAMILY_KEYS,
    FAMILY_KEYS,
    "family",
  );
  assertShape(schema, "plan", REQUIRED_PLAN_KEYS, PLAN_KEYS, "plan");
  assertShape(
    schema,
    "milestone",
    REQUIRED_MILESTONE_KEYS,
    REQUIRED_MILESTONE_KEYS,
    "milestone",
  );
  assertShape(schema, "task", REQUIRED_TASK_KEYS, TASK_KEYS, "task");
  assertShape(
    schema,
    "criterion",
    REQUIRED_CRITERION_KEYS,
    [...REQUIRED_CRITERION_KEYS, "evidence"],
    "criterion",
  );
  assertShape(
    schema,
    "verification",
    REQUIRED_VERIFICATION_KEYS,
    [...REQUIRED_VERIFICATION_KEYS, "result"],
    "verification",
  );
  assertShape(
    schema,
    "link",
    REQUIRED_LINK_KEYS,
    REQUIRED_LINK_KEYS,
    "link",
  );
  assertShape(
    schema,
    "history",
    REQUIRED_HISTORY_KEYS,
    REQUIRED_HISTORY_KEYS,
    "history",
  );
  assertShape(
    schema,
    "requirement",
    REQUIRED_REQUIREMENT_KEYS,
    REQUIREMENT_KEYS,
    "requirement",
  );
  assertShape(
    schema,
    "research",
    REQUIRED_RESEARCH_KEYS,
    RESEARCH_KEYS,
    "research",
  );
  assertShape(
    schema,
    "source",
    REQUIRED_SOURCE_KEYS,
    [...REQUIRED_SOURCE_KEYS, "note"],
    "source",
  );
  assertShape(
    schema,
    "archive",
    REQUIRED_ARCHIVE_KEYS,
    ARCHIVE_KEYS,
    "archive",
  );
  assertShape(
    schema,
    "log",
    REQUIRED_LOG_KEYS,
    LOG_KEYS,
    "log",
  );
  assertShape(
    schema,
    "discovery",
    REQUIRED_DISCOVERY_KEYS,
    REQUIRED_DISCOVERY_KEYS,
    "discovery",
  );
  assertShape(
    schema,
    "view",
    REQUIRED_VIEW_KEYS,
    [...REQUIRED_VIEW_KEYS, "selector"],
    "view",
  );
  assertShape(
    schema,
    "entryPoint",
    REQUIRED_ENTRY_POINT_KEYS,
    [...REQUIRED_ENTRY_POINT_KEYS, "view", "where"],
    "entryPoint",
  );
  const workProperties = schemaDef(schema, "work").properties as Record<
    string,
    Doc
  >;
  const assertInlineShape = (
    property: string,
    required: readonly string[],
    label: string,
    inline?: Doc,
  ) => {
    const subschema = inline ?? (workProperties[property] as Doc);
    assertEquals(
      uniqueSorted(subschema.required as string[]),
      uniqueSorted(required),
      `${label}: required drift`,
    );
    assertEquals(
      uniqueSorted(Object.keys(subschema.properties as Doc)),
      uniqueSorted(required),
      `${label}: properties drift`,
    );
  };
  assertInlineShape("baseline", REQUIRED_BASELINE_KEYS, "work.baseline");
  assertInlineShape(
    "single_line_of_effort",
    REQUIRED_LOE_KEYS,
    "work.single_line_of_effort",
  );
  assertInlineShape(
    "transitions",
    REQUIRED_TRANSITION_KEYS,
    "work.transitions.items",
    (workProperties.transitions as Doc).items as Doc,
  );
  assertInlineShape(
    "archive_policy",
    REQUIRED_ARCHIVE_POLICY_KEYS,
    "work.archive_policy",
  );
  assertInlineShape(
    "review_cadence",
    REQUIRED_CADENCE_KEYS,
    "work.review_cadence",
  );
  const profiles = schema.properties !== undefined
    ? (schema.properties as Record<string, Doc>).requirement_profiles as Doc
    : {};
  assertEquals(
    uniqueSorted(profiles.required as string[]),
    uniqueSorted(REQUIRED_PROFILES),
    "requirement_profiles: required drift",
  );
  const selectorProps = Object.keys(
    schemaDef(schema, "selector").properties as Doc,
  );
  const selectorFields = uniqueSorted(
    VIEW_SECTIONS.flatMap((section) => [...SELECTOR_FIELDS[section]]),
  );
  assertEquals(
    uniqueSorted(selectorProps),
    selectorFields,
    "selector: property drift",
  );
  const requiredViews = (
    (schemaDef(schema, "discovery").properties as Record<string, Doc>)
      .views as Doc
  ).allOf as Doc[];
  assertEquals(
    uniqueSorted(
      requiredViews.map((entry) =>
        ((entry.contains as Doc).properties as Record<string, Doc>).id
          .const as string
      ),
    ),
    uniqueSorted(REQUIRED_VIEWS),
    "discovery.views: required view drift",
  );
});

Deno.test("schema enums match the validator", () => {
  const schema = loadSchema();
  assertEnum(schema, "taskStatus", TASK_STATUSES, "task status");
  assertEnum(schema, "archiveStatus", ARCHIVE_STATUSES, "archive status");
  assertEnum(schema, "researchStatus", RESEARCH_STATUSES, "research status");
  assertEnum(schema, "horizon", HORIZONS, "horizon");
  assertEnum(schema, "goalStatus", GOAL_STATUSES, "goal status");
  assertEnum(schema, "familyStatus", FAMILY_STATUSES, "family status");
  assertEnum(schema, "planStatus", PLAN_STATUSES, "plan status");
  assertEnum(schema, "milestoneStatus", MILESTONE_STATUSES, "milestone status");
  assertEnum(schema, "criterionStatus", CRITERION_STATUSES, "criterion status");
  assertEnum(
    schema,
    "verificationStatus",
    VERIFICATION_STATUSES,
    "verification status",
  );
  assertEnum(schema, "historyEvent", HISTORY_EVENTS, "history event");
  assertEnum(
    schema,
    "requirementCategory",
    REQUIREMENT_CATEGORIES,
    "requirement category",
  );
  assertEnum(schema, "requirementRule", REQUIREMENT_RULES, "requirement rule");
  assertEnum(schema, "sourceKind", SOURCE_KINDS, "source kind");
  assertEnum(schema, "linkKind", LINK_KINDS, "link kind");
  assertEnum(schema, "logAction", LOG_ACTIONS, "log action");
  assertEnum(schema, "viewSection", VIEW_SECTIONS, "view section");
  const taskProperties = schemaDef(schema, "task").properties as Record<
    string,
    Doc
  >;
  assertEquals(
    uniqueSorted(taskProperties.priority.enum as string[]),
    uniqueSorted(PRIORITIES),
    "task priority: enum drift",
  );
  assertEquals(
    uniqueSorted(taskProperties.size.enum as string[]),
    uniqueSorted(SIZES),
    "task size: enum drift",
  );
  assertEquals(
    uniqueSorted(taskProperties.difficulty.enum as string[]),
    uniqueSorted(DIFFICULTIES),
    "task difficulty: enum drift",
  );
  const selectorProperties = schemaDef(schema, "selector").properties as Record<
    string,
    Doc
  >;
  assertEquals(
    uniqueSorted(
      ((selectorProperties.status as Doc).items as Doc).enum as string[],
    ),
    uniqueSorted([
      ...TASK_STATUSES,
      ...ARCHIVE_STATUSES,
      ...RESEARCH_STATUSES,
    ]),
    "selector status: enum drift",
  );
  assertEquals(
    ((selectorProperties.horizon as Doc).items as Doc).$ref,
    "#/definitions/horizon",
  );
  const rootProperties = schema.properties as Record<string, Doc>;
  const workProperties = schemaDef(schema, "work").properties as Record<
    string,
    Doc
  >;
  assertEquals(
    workProperties.schema_version.const,
    "1.0.0",
    "work.schema_version: const drift",
  );
  assert(rootProperties.tasks !== undefined);
});

Deno.test("schema ID patterns match the validator", () => {
  const schema = loadSchema();
  const entries: [string, keyof typeof ID_PATTERNS][] = [
    ["goalId", "goal"],
    ["familyId", "family"],
    ["planId", "plan"],
    ["taskId", "task"],
    ["requirementId", "requirement"],
    ["researchId", "research"],
    ["archiveId", "archive"],
    ["logId", "log"],
  ];
  for (const [defName, kind] of entries) {
    assertEquals(
      schemaDef(schema, defName).pattern,
      ID_PATTERNS[kind].source,
      `${defName}: pattern drift`,
    );
  }
});

Deno.test("WORK.yml points editors to the work schema", () => {
  const text = Deno.readTextFileSync(DEFAULT_WORK_PATH);
  assert(
    text.startsWith(
      "# yaml-language-server: $schema=./tools/work.schema.json\n",
    ),
    "WORK.yml must start with the schema modeline",
  );
});

const KNOWN_SHORTHAND: Record<string, string> = {
  "src/defs.rs": "libs/cli_parser/src/defs.rs",
  "src/convert.rs": "libs/cli_parser/src/convert.rs",
  "src/parse.rs": "libs/cli_parser/src/parse.rs",
};

function repoRootUrl(): URL {
  return new URL("../", import.meta.url);
}

function urlExists(url: URL): boolean {
  try {
    Deno.statSync(url);
    return true;
  } catch {
    return false;
  }
}

function resolveInRepo(docPath: string, token: string): boolean {
  const root = repoRootUrl();
  const clean = token.replace(/[.,]+$/, "").replace(/\/$/, "");
  if (!clean) return false;
  const shorthand = KNOWN_SHORTHAND[clean];
  if (shorthand) return urlExists(new URL(shorthand, root));
  const fromRoot = new URL(clean.replace(/^\.\//, ""), root);
  if (urlExists(fromRoot)) return true;
  const docUrl = new URL(docPath, root);
  try {
    const fromDoc = new URL(token, docUrl);
    if (fromDoc.href.startsWith(root.href) && urlExists(fromDoc)) return true;
  } catch {
    // Invalid URL; treat as missing.
  }
  return false;
}

function missingDocPaths(files: [string, string][]): string[] {
  const missing: string[] = [];
  for (const [docPath, text] of files) {
    for (const match of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      const target = match[1];
      if (/^(https?:|mailto:|#)/.test(target)) continue;
      const clean = target.split("#")[0];
      if (!clean || /[<>{}*]/.test(clean)) continue;
      const shorthand = KNOWN_SHORTHAND[clean.replace(/^\.\//, "")];
      if (shorthand) {
        if (!urlExists(new URL(shorthand, repoRootUrl()))) {
          missing.push(`${docPath}: link -> ${target}`);
        }
        continue;
      }
      const docUrl = new URL(docPath, repoRootUrl());
      let ok = false;
      try {
        const resolved = new URL(target, docUrl);
        ok = resolved.href.startsWith(repoRootUrl().href) &&
          urlExists(resolved);
      } catch {
        ok = false;
      }
      if (!ok) missing.push(`${docPath}: link -> ${target}`);
    }
    for (const match of text.matchAll(/`([^`\n]+)`/g)) {
      const raw = match[1].trim();
      if (!raw || raw.includes(" ")) continue;
      if (/^(https?:|mailto:|#|\/|~|\$|-)/.test(raw)) continue;
      if (/[<>{}*|()[\]"'`,;:]/.test(raw)) continue;
      const stripped = raw.replace(/[.,]+$/, "").replace(/\/$/, "");
      const token = stripped.startsWith("./") ? stripped.slice(2) : stripped;
      if (!token || !token.includes("/")) continue;
      if (/^(target|node_modules)\//.test(token)) continue;
      if (!resolveInRepo(docPath, token)) {
        missing.push(`${docPath}: \`${raw}\``);
      }
    }
  }
  return missing;
}

function docFilePaths(): string[] {
  const root = repoRootUrl();
  const paths = ["AGENTS.md", "CLAUDE.md", "tools/README.md"];
  const walk = (dir: string) => {
    for (const entry of Deno.readDirSync(new URL(dir, root))) {
      const child = `${dir}${entry.name}`;
      if (entry.isDirectory) {
        walk(`${child}/`);
      } else if (entry.isFile && entry.name.endsWith(".md")) {
        paths.push(child);
      }
    }
  };
  walk("doc/");
  return paths.sort();
}

Deno.test("repository paths named in process docs exist", () => {
  const root = repoRootUrl();
  const files: [string, string][] = docFilePaths().map((path) => [
    path,
    Deno.readTextFileSync(new URL(path, root)),
  ]);
  assert(files.length >= 10, "expected process docs to be found");
  assertEquals(missingDocPaths(files), []);
});

Deno.test("doc path check ignores commands, URLs, placeholders, and bare names", () => {
  const missing = missingDocPaths([[
    "AGENTS.md",
    [
      "Run `deno run -A tools/work.ts validate` and `./x test-unit`.",
      "See https://deno.com/ and `feature/<name>` and `T-NNNN`.",
      "Bare names like `package.json`, `flags.rs`, `build/`, and `.out`.",
      "Missing `cli/tools/not_a_real_file.rs` and [link](doc/not_a_file.md).",
    ].join("\n"),
  ]]);
  assertEquals(missing.length, 2);
  assert(missing.some((entry) => entry.includes("not_a_real_file.rs")));
  assert(missing.some((entry) => entry.includes("doc/not_a_file.md")));
});

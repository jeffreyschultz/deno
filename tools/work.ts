#!/usr/bin/env -S deno run --allow-read --allow-write --allow-net
// Copyright 2018-2026 the Deno authors. MIT license.
// deno-lint-ignore-file no-console

/**
 * Work management tool for WORK.yml.
 *
 * Usage:
 *   deno run -A tools/work.ts validate
 *   deno run -A tools/work.ts summary
 *   deno run -A tools/work.ts current|ready|next|future|blocked|completed|research
 *   deno run -A tools/work.ts list [--status s] [--family f] [--horizon h]
 *   deno run -A tools/work.ts show <ID>
 *   deno run -A tools/work.ts search <text>
 *   deno run -A tools/work.ts requirements <T-ID>
 *   deno run -A tools/work.ts trace <ID>
 *   deno run -A tools/work.ts snapshots [--write]
 *
 * Every command accepts --json and --file <path>.
 */

import { parse } from "@std/yaml/parse";

export type IdKind =
  | "goal"
  | "family"
  | "plan"
  | "task"
  | "requirement"
  | "research"
  | "archive"
  | "log";

export type TaskStatus = (typeof TASK_STATUSES)[number];
export type ArchiveStatus = (typeof ARCHIVE_STATUSES)[number];
export type ResearchStatus = (typeof RESEARCH_STATUSES)[number];
export type Priority = (typeof PRIORITIES)[number];
export type Size = (typeof SIZES)[number];
export type Difficulty = (typeof DIFFICULTIES)[number];
export type Horizon = (typeof HORIZONS)[number];
export type GoalStatus = (typeof GOAL_STATUSES)[number];
export type FamilyStatus = (typeof FAMILY_STATUSES)[number];
export type PlanStatus = (typeof PLAN_STATUSES)[number];
export type MilestoneStatus = (typeof MILESTONE_STATUSES)[number];
export type CriterionStatus = (typeof CRITERION_STATUSES)[number];
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];
export type HistoryEventName = (typeof HISTORY_EVENTS)[number];
export type RequirementCategory = (typeof REQUIREMENT_CATEGORIES)[number];
export type RequirementRule = (typeof REQUIREMENT_RULES)[number];
export type SourceKind = (typeof SOURCE_KINDS)[number];
export type LinkKind = (typeof LINK_KINDS)[number];
export type LogAction = (typeof LOG_ACTIONS)[number];
export type ViewSection = (typeof VIEW_SECTIONS)[number];

export type WorkLink = { kind: LinkKind; ref: string; note?: string };
export type HistoryEntry = {
  date: string;
  event: HistoryEventName;
  note: string;
};
export type AcceptanceCriterion = {
  id: string;
  criterion: string;
  status: CriterionStatus;
  evidence?: string;
};
export type VerificationEntry = {
  check: string;
  command: string;
  expected: string;
  status: VerificationStatus;
  result?: string;
};
export type Transition = {
  from: TaskStatus;
  to: string[];
  requires: string[];
};

export type WorkBlock = {
  "schema_version": string;
  tracker: string;
  repository: string;
  created: string;
  updated: string;
  baseline: { commit: string; release: string; "release_date": string };
  owner: string;
  "single_line_of_effort": {
    id: string;
    name: string;
    statement: string;
    chain: string[];
    rules: string[];
  };
  "id_formats": Record<string, string>;
  states: Record<string, Record<string, string>>;
  transitions: Transition[];
  "archive_policy": { trigger: unknown; requirements: string[] };
  "review_cadence": Record<string, string>;
};

export type Goal = {
  id: string;
  title: string;
  statement: string;
  status: GoalStatus;
  horizon: Horizon;
  owner: string;
  "family_ids": string[];
  "success_measures": string[];
  "research_ids"?: string[];
  updated: string;
};

export type Family = {
  id: string;
  name: string;
  summary: string;
  "goal_ids": string[];
  status: FamilyStatus;
  scope: string[];
  "task_ids": string[];
  "current_focus": string;
  risks?: string[];
  updated: string;
};

export type Milestone = {
  id: string;
  title: string;
  status: MilestoneStatus;
  "task_ids": string[];
};

export type Plan = {
  id: string;
  title: string;
  objective: string;
  status: PlanStatus;
  "goal_ids": string[];
  "family_ids": string[];
  milestones: Milestone[];
  "task_ids": string[];
  "exit_criteria": string[];
  risks?: string[];
  "research_ids"?: string[];
  updated: string;
};

export type Task = {
  id: string;
  title: string;
  family: string;
  "plan_ids": string[];
  status: TaskStatus;
  priority: Priority;
  size: Size;
  difficulty: Difficulty;
  horizon: Horizon;
  owner: string;
  created: string;
  updated: string;
  profile: string;
  requirements?: string[];
  "research_ids"?: string[];
  summary: string;
  scope: string[];
  deliverables: string[];
  "acceptance_criteria": AcceptanceCriterion[];
  verification: VerificationEntry[];
  "depends_on"?: string[];
  blocks?: string[];
  blocker?: string;
  risks?: string[];
  links?: WorkLink[];
  history: HistoryEntry[];
};

export type RequirementProfiles = Record<string, string[]>;

export type Requirement = {
  id: string;
  title: string;
  category: RequirementCategory;
  rule: RequirementRule;
  statement: string;
  verification: string;
  evidence: string;
  "applies_to"?: string[];
};

export type ResearchSource = { kind: SourceKind; ref: string; note?: string };

export type Research = {
  id: string;
  title: string;
  status: ResearchStatus;
  question: string;
  context: string;
  method: string;
  findings: string[];
  sources: ResearchSource[];
  decisions: string[];
  "open_questions": string[];
  "linked_task_ids": string[];
  "linked_archive_ids": string[];
  opened: string;
  updated: string;
};

export type ArchiveEntry = {
  id: string;
  title: string;
  status: ArchiveStatus;
  closed: string;
  family: string;
  "goal_ids": string[];
  summary: string;
  outcome: string;
  evidence: string[];
  commits?: string[];
  prs?: string[];
  lessons: string[];
  "follow_up_task_ids"?: string[];
  "research_refs"?: string[];
  "task_ref"?: string;
  "archived_on": string;
  "archived_by": string;
};

export type LogEntry = {
  id: string;
  date: string;
  actor: string;
  action: LogAction;
  summary: string;
  refs: string[];
};

export type DiscoveryEntryPoint = {
  question: string;
  view?: string;
  where?: string;
};
export type DiscoveryView = {
  id: string;
  name: string;
  question: string;
  section: ViewSection;
  selector?: Record<string, unknown>;
  snapshot?: unknown;
};
export type Discovery = {
  model: string;
  views: DiscoveryView[];
  "entry_points": DiscoveryEntryPoint[];
};

export type WorkDocument = {
  work: WorkBlock;
  goals: Goal[];
  families: Family[];
  plans: Plan[];
  tasks: Task[];
  requirements: Requirement[];
  "requirement_profiles": RequirementProfiles;
  research: Research[];
  archive: ArchiveEntry[];
  discovery: Discovery;
  "work_log": LogEntry[];
};

export type WorkTotals = {
  goals: number;
  families: number;
  plans: number;
  tasks: number;
  requirements: number;
  research: number;
  archive: number;
  "work_log": number;
};

export type Summary = {
  totals: WorkTotals;
  "tasks_by_status": Record<string, number>;
  "tasks_by_priority": Record<string, number>;
  "tasks_by_horizon": Record<string, number>;
  "tasks_by_family": Record<string, number>;
  "in_flight": string[];
};

export type ValidationResult = {
  valid: boolean;
  errors: string[];
  warnings: string[];
  summary: Summary | null;
  data: WorkDocument | null;
};

export type WorkMaps = {
  goals: Map<string, Goal>;
  families: Map<string, Family>;
  plans: Map<string, Plan>;
  tasks: Map<string, Task>;
  requirements: Map<string, Requirement>;
  research: Map<string, Research>;
  archive: Map<string, ArchiveEntry>;
  logs: Map<string, LogEntry>;
};

export type AnyEntry =
  | Goal
  | Family
  | Plan
  | Task
  | Requirement
  | Research
  | ArchiveEntry
  | LogEntry;

export const DEFAULT_WORK_PATH = new URL("../WORK.yml", import.meta.url);

export const TOP_LEVEL_KEYS = [
  "work",
  "goals",
  "families",
  "plans",
  "tasks",
  "requirements",
  "requirement_profiles",
  "research",
  "archive",
  "discovery",
  "work_log",
];

export const TASK_STATUSES = [
  "proposed",
  "ready",
  "in_progress",
  "blocked",
  "in_review",
  "done",
] as const;
export const ARCHIVE_STATUSES = [
  "completed",
  "cancelled",
  "superseded",
] as const;
export const RESEARCH_STATUSES = [
  "open",
  "active",
  "concluded",
  "superseded",
] as const;
export const PRIORITIES = ["P0", "P1", "P2", "P3"] as const;
export const SIZES = ["XS", "S", "M", "L", "XL"] as const;
export const DIFFICULTIES = ["simple", "moderate", "hard"] as const;
export const HORIZONS = ["current", "next", "future"] as const;
export const VIEW_SECTIONS = ["tasks", "archive", "research"] as const;
export const SELECTOR_FIELDS = {
  tasks: ["status", "horizon", "family", "priority", "size", "difficulty"],
  archive: ["status", "family"],
  research: ["status"],
} as const;
const REQUIRED_TRANSITIONS: Record<TaskStatus, readonly string[]> = {
  proposed: ["ready", "archived"],
  ready: ["in_progress", "blocked", "proposed"],
  "in_progress": ["in_review", "done", "blocked", "ready", "archived"],
  blocked: ["ready", "in_progress", "archived"],
  "in_review": ["done", "in_progress", "archived"],
  done: ["archived", "in_progress"],
};
export const GOAL_STATUSES = [
  "active",
  "planned",
  "paused",
  "achieved",
  "retired",
] as const;
export const FAMILY_STATUSES = [
  "active",
  "planned",
  "paused",
  "retired",
] as const;
export const PLAN_STATUSES = [
  "draft",
  "active",
  "paused",
  "completed",
  "cancelled",
] as const;
export const MILESTONE_STATUSES = [
  "pending",
  "in_progress",
  "done",
  "blocked",
] as const;
export const CRITERION_STATUSES = ["pending", "met", "waived"] as const;
export const VERIFICATION_STATUSES = [
  "pending",
  "passed",
  "failed",
  "not_run",
  "skipped",
] as const;
export const HISTORY_EVENTS = [
  "created",
  "updated",
  "planned",
  "started",
  "blocked",
  "unblocked",
  "review",
  "completed",
  "archived",
  "reopened",
  "cancelled",
  "researched",
] as const;
export const REQUIREMENT_CATEGORIES = [
  "process",
  "quality_gate",
  "verification",
  "delivery",
  "safety",
] as const;
export const REQUIREMENT_RULES = ["MUST", "SHOULD", "MAY"] as const;
export const SOURCE_KINDS = [
  "commit",
  "file",
  "doc",
  "tool",
  "review",
  "release",
  "other",
] as const;
export const LINK_KINDS = [
  "pr",
  "commit",
  "issue",
  "doc",
  "path",
  "url",
  "spec",
  "other",
] as const;
export const LOG_ACTIONS = [
  "created",
  "updated",
  "seed",
  "archived",
  "researched",
  "task_started",
  "task_completed",
  "review",
  "process",
  "waiver",
] as const;
export const REQUIRED_PROFILES = [
  "default",
  "docs",
  "cli",
  "runtime",
  "process",
] as const;
export const REQUIRED_VIEWS = [
  "current",
  "ready_now",
  "next",
  "future",
  "blocked",
  "done_pending_archive",
  "completed",
  "research_open",
];
export const ID_PATTERNS = {
  goal: /^G-\d{3}$/,
  family: /^FAM-\d{3}$/,
  plan: /^PLAN-\d{3}$/,
  task: /^T-\d{4}$/,
  requirement: /^REQ-\d{3}$/,
  research: /^RS-\d{3}$/,
  archive: /^ARC-\d{3}$/,
  log: /^LOG-\d{3}$/,
};

export const WORK_KEYS = [
  "schema_version",
  "tracker",
  "repository",
  "created",
  "updated",
  "baseline",
  "owner",
  "single_line_of_effort",
  "id_formats",
  "states",
  "transitions",
  "archive_policy",
  "review_cadence",
];
export const GOAL_KEYS = [
  "id",
  "title",
  "statement",
  "status",
  "horizon",
  "owner",
  "family_ids",
  "success_measures",
  "research_ids",
  "updated",
];
export const FAMILY_KEYS = [
  "id",
  "name",
  "summary",
  "goal_ids",
  "status",
  "scope",
  "task_ids",
  "current_focus",
  "risks",
  "updated",
];
export const PLAN_KEYS = [
  "id",
  "title",
  "objective",
  "status",
  "goal_ids",
  "family_ids",
  "milestones",
  "task_ids",
  "exit_criteria",
  "risks",
  "research_ids",
  "updated",
];
export const TASK_KEYS = [
  "id",
  "title",
  "family",
  "plan_ids",
  "status",
  "priority",
  "size",
  "difficulty",
  "horizon",
  "owner",
  "created",
  "updated",
  "profile",
  "requirements",
  "research_ids",
  "summary",
  "scope",
  "deliverables",
  "acceptance_criteria",
  "verification",
  "depends_on",
  "blocks",
  "blocker",
  "risks",
  "links",
  "history",
];
export const REQUIREMENT_KEYS = [
  "id",
  "title",
  "category",
  "rule",
  "statement",
  "verification",
  "evidence",
  "applies_to",
];
export const RESEARCH_KEYS = [
  "id",
  "title",
  "status",
  "question",
  "context",
  "method",
  "findings",
  "sources",
  "decisions",
  "open_questions",
  "linked_task_ids",
  "linked_archive_ids",
  "opened",
  "updated",
];
export const ARCHIVE_KEYS = [
  "id",
  "title",
  "status",
  "closed",
  "family",
  "goal_ids",
  "summary",
  "outcome",
  "evidence",
  "commits",
  "prs",
  "lessons",
  "follow_up_task_ids",
  "research_refs",
  "task_ref",
  "archived_on",
  "archived_by",
];
export const LOG_KEYS = ["id", "date", "actor", "action", "summary", "refs"];
export const REQUIRED_WORK_KEYS = [
  "schema_version",
  "tracker",
  "repository",
  "created",
  "updated",
  "baseline",
  "owner",
  "single_line_of_effort",
  "id_formats",
  "states",
  "transitions",
  "archive_policy",
  "review_cadence",
];
export const REQUIRED_BASELINE_KEYS = ["commit", "release", "release_date"];
export const REQUIRED_LOE_KEYS = ["id", "name", "statement", "chain", "rules"];
export const REQUIRED_TRANSITION_KEYS = ["from", "to", "requires"];
export const REQUIRED_ARCHIVE_POLICY_KEYS = ["trigger", "requirements"];
export const REQUIRED_CADENCE_KEYS = [
  "per_change",
  "weekly",
  "per_release",
  "quarterly",
];
export const REQUIRED_GOAL_KEYS = [
  "title",
  "statement",
  "status",
  "horizon",
  "owner",
  "family_ids",
  "success_measures",
  "updated",
];
export const REQUIRED_FAMILY_KEYS = [
  "name",
  "summary",
  "goal_ids",
  "status",
  "scope",
  "task_ids",
  "current_focus",
  "updated",
];
export const REQUIRED_PLAN_KEYS = [
  "title",
  "objective",
  "status",
  "goal_ids",
  "family_ids",
  "milestones",
  "task_ids",
  "exit_criteria",
  "updated",
];
export const REQUIRED_MILESTONE_KEYS = ["id", "title", "status", "task_ids"];
export const REQUIRED_TASK_KEYS = [
  "title",
  "family",
  "plan_ids",
  "status",
  "priority",
  "size",
  "difficulty",
  "horizon",
  "owner",
  "created",
  "updated",
  "profile",
  "summary",
  "scope",
  "deliverables",
  "acceptance_criteria",
  "verification",
  "history",
];
export const REQUIRED_CRITERION_KEYS = ["id", "criterion", "status"];
export const REQUIRED_VERIFICATION_KEYS = [
  "check",
  "command",
  "expected",
  "status",
];
export const REQUIRED_LINK_KEYS = ["kind", "ref"];
export const REQUIRED_HISTORY_KEYS = ["date", "event", "note"];
export const REQUIRED_REQUIREMENT_KEYS = [
  "title",
  "category",
  "rule",
  "statement",
  "verification",
  "evidence",
];
export const REQUIRED_RESEARCH_KEYS = [
  "title",
  "status",
  "question",
  "context",
  "method",
  "findings",
  "sources",
  "decisions",
  "open_questions",
  "linked_task_ids",
  "linked_archive_ids",
  "opened",
  "updated",
];
export const REQUIRED_SOURCE_KEYS = ["kind", "ref"];
export const REQUIRED_ARCHIVE_KEYS = [
  "title",
  "status",
  "closed",
  "family",
  "goal_ids",
  "summary",
  "outcome",
  "evidence",
  "commits",
  "lessons",
  "follow_up_task_ids",
  "archived_on",
  "archived_by",
];
export const REQUIRED_DISCOVERY_KEYS = ["model", "views", "entry_points"];
export const REQUIRED_VIEW_KEYS = [
  "id",
  "name",
  "question",
  "section",
  "snapshot",
];
export const REQUIRED_ENTRY_POINT_KEYS = ["question"];
export const REQUIRED_LOG_KEYS = [
  "id",
  "date",
  "actor",
  "action",
  "summary",
  "refs",
];

function isObj(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" &&
    !Array.isArray(value);
}

function arr<T>(value: readonly T[] | null | undefined): T[];
function arr(value: unknown): unknown[];
function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function oneOf<T extends string>(
  values: readonly T[],
  value: unknown,
): value is T {
  return typeof value === "string" && values.some((item) => item === value);
}

function isDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

function isId(value: unknown, kind: IdKind): value is string {
  return typeof value === "string" && ID_PATTERNS[kind].test(value);
}

function sorted(values: readonly string[]): string[] {
  return [...values].sort();
}

function checkUnknownKeys(
  obj: object,
  allowed: readonly string[],
  path: string,
  warnings: string[],
): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      warnings.push(`${path}: unknown field '${key}'`);
    }
  }
}

function checkRequired(
  obj: object,
  keys: readonly string[],
  path: string,
  errors: string[],
): void {
  const record = obj as Record<string, unknown>;
  for (const key of keys) {
    if (
      !(key in record) || record[key] === null || record[key] === undefined
    ) {
      errors.push(`${path}: missing required field '${key}'`);
    }
  }
}

function indexSection<T extends { id: string }>(
  data: Record<string, unknown>,
  section: string,
  kind: IdKind,
  errors: string[],
  warnings: string[],
  allowedKeys: readonly string[],
): { map: Map<string, T>; list: T[] } {
  const map = new Map<string, T>();
  const list: T[] = [];
  const raw = data[section];
  if (!Array.isArray(raw)) {
    errors.push(`${section}: must be a list`);
    return { map, list };
  }
  raw.forEach((rawItem: unknown, index: number) => {
    const path = `${section}[${index}]`;
    if (!isObj(rawItem)) {
      errors.push(`${path}: must be a mapping`);
      return;
    }
    if (!isId(rawItem.id, kind)) {
      errors.push(
        `${path}.id: '${rawItem.id}' does not match ${kind} id pattern`,
      );
      return;
    }
    const id = rawItem.id;
    const item = rawItem as unknown as T;
    if (map.has(id)) {
      errors.push(`${path}.id: duplicate id '${id}'`);
    } else {
      map.set(id, item);
      list.push(item);
    }
    checkUnknownKeys(item, allowedKeys, `${section}[${id}]`, warnings);
  });
  return { map, list };
}

export function loadWork(
  workPath: string | URL = DEFAULT_WORK_PATH,
): WorkDocument {
  const text = Deno.readTextFileSync(workPath);
  return parse(text) as WorkDocument;
}

export function validateRequirements(
  profiles: unknown,
  reqMap: Map<string, Requirement>,
  errors: string[],
): { profiles: Record<string, unknown>; used: Set<string> } {
  const used = new Set<string>();
  if (!isObj(profiles)) {
    errors.push("requirement_profiles: must be a mapping");
    return { profiles: {}, used };
  }
  const profileMap = profiles;
  for (const name of REQUIRED_PROFILES) {
    if (!(name in profileMap)) {
      errors.push(`requirement_profiles: missing required profile '${name}'`);
    }
  }
  for (const [name, reqIds] of Object.entries(profileMap)) {
    if (!nonEmpty(name)) {
      errors.push("requirement_profiles: empty profile name");
    }
    if (!Array.isArray(reqIds) || reqIds.length === 0) {
      errors.push(`requirement_profiles.${name}: must be a non-empty list`);
      continue;
    }
    const seen = new Set<string>();
    for (const reqId of reqIds) {
      if (!isId(reqId, "requirement")) {
        errors.push(
          `requirement_profiles.${name}: '${reqId}' is not a requirement id`,
        );
      } else if (!reqMap.has(reqId)) {
        errors.push(
          `requirement_profiles.${name}: unknown requirement '${reqId}'`,
        );
      }
      if (seen.has(reqId)) {
        errors.push(
          `requirement_profiles.${name}: duplicate requirement '${reqId}'`,
        );
      }
      seen.add(reqId);
      used.add(reqId);
    }
  }
  return { profiles: profileMap, used };
}

export function validateWorkBlock(
  work: unknown,
  errors: string[],
  warnings: string[],
): void {
  if (!isObj(work)) {
    errors.push("work: must be a mapping");
    return;
  }
  checkUnknownKeys(work, WORK_KEYS, "work", warnings);
  checkRequired(work, REQUIRED_WORK_KEYS, "work", errors);
  if (work.schema_version !== "1.0.0") {
    errors.push("work.schema_version: expected '1.0.0'");
  }
  if (work.tracker !== "WORK.yml") {
    errors.push("work.tracker: expected 'WORK.yml'");
  }
  if (!isDate(work.created)) {
    errors.push("work.created: must be an ISO date (YYYY-MM-DD)");
  }
  if (!isDate(work.updated)) {
    errors.push("work.updated: must be an ISO date (YYYY-MM-DD)");
  }
  if (!nonEmpty(work.repository)) {
    errors.push("work.repository: must not be empty");
  }
  if (!nonEmpty(work.owner)) {
    errors.push("work.owner: must not be empty");
  }
  if (isObj(work.baseline)) {
    checkRequired(
      work.baseline,
      REQUIRED_BASELINE_KEYS,
      "work.baseline",
      errors,
    );
    if (!/^[0-9a-f]{7,40}$/.test(String(work.baseline.commit ?? ""))) {
      errors.push("work.baseline.commit: must be a git commit hash");
    }
    if (!isDate(work.baseline.release_date)) {
      errors.push("work.baseline.release_date: must be an ISO date");
    }
  } else {
    errors.push("work.baseline: must be a mapping");
  }
  if (isObj(work.single_line_of_effort)) {
    const loe = work.single_line_of_effort;
    checkRequired(
      loe,
      REQUIRED_LOE_KEYS,
      "work.single_line_of_effort",
      errors,
    );
    if (!/^LOE-\d{3}$/.test(String(loe.id ?? ""))) {
      errors.push("work.single_line_of_effort.id: expected LOE-NNN");
    }
    if (!arr(loe.chain).length) {
      errors.push("work.single_line_of_effort.chain: must not be empty");
    }
    if (!arr(loe.rules).length) {
      errors.push("work.single_line_of_effort.rules: must not be empty");
    }
  } else {
    errors.push("work.single_line_of_effort: must be a mapping");
  }
  if (isObj(work.states)) {
    const stateGroups: [string, readonly string[]][] = [
      ["tasks", TASK_STATUSES],
      ["archive", ARCHIVE_STATUSES],
      ["research", RESEARCH_STATUSES],
    ];
    for (const [name, allowed] of stateGroups) {
      const states = work.states[name];
      if (!isObj(states)) {
        errors.push(`work.states.${name}: must be a mapping`);
        continue;
      }
      for (const state of allowed) {
        if (!nonEmpty(states[state])) {
          errors.push(`work.states.${name}.${state}: missing definition`);
        }
      }
    }
  } else {
    errors.push("work.states: must be a mapping");
  }
  if (!Array.isArray(work.transitions) || work.transitions.length === 0) {
    errors.push("work.transitions: must be a non-empty list");
  } else {
    work.transitions.forEach((transition, index) => {
      const path = `work.transitions[${index}]`;
      if (!isObj(transition)) {
        errors.push(`${path}: must be a mapping`);
        return;
      }
      checkRequired(transition, REQUIRED_TRANSITION_KEYS, path, errors);
      const from = transition.from;
      if (!oneOf(TASK_STATUSES, from)) {
        errors.push(`${path}.from: unknown task status '${from}'`);
      }
      const allowedTo = oneOf(TASK_STATUSES, from)
        ? REQUIRED_TRANSITIONS[from]
        : undefined;
      for (const to of arr(transition.to)) {
        if (!oneOf(TASK_STATUSES, to) && to !== "archived") {
          errors.push(`${path}.to: unknown status '${to}'`);
        } else if (allowedTo && !allowedTo.includes(String(to))) {
          errors.push(
            `${path}.to: transition '${from} -> ${to}' is not allowed`,
          );
        }
      }
      if (!arr(transition.to).length) {
        errors.push(`${path}.to: must not be empty`);
      }
      if (!arr(transition.requires).length) {
        errors.push(`${path}.requires: must not be empty`);
      }
    });
    const declared = new Set<string>();
    for (const transition of work.transitions) {
      if (!isObj(transition)) continue;
      for (const to of arr(transition.to)) {
        declared.add(`${transition.from}->${to}`);
      }
    }
    for (const [from, tos] of Object.entries(REQUIRED_TRANSITIONS)) {
      for (const to of tos) {
        if (!declared.has(`${from}->${to}`)) {
          errors.push(
            `work.transitions: missing required transition '${from} -> ${to}'`,
          );
        }
      }
    }
  }
  if (isObj(work.archive_policy)) {
    checkRequired(
      work.archive_policy,
      REQUIRED_ARCHIVE_POLICY_KEYS,
      "work.archive_policy",
      errors,
    );
    if (!arr(work.archive_policy.requirements).length) {
      errors.push("work.archive_policy.requirements: must not be empty");
    }
  } else {
    errors.push("work.archive_policy: must be a mapping");
  }
  if (isObj(work.review_cadence)) {
    for (const cadence of REQUIRED_CADENCE_KEYS) {
      if (!nonEmpty(work.review_cadence[cadence])) {
        errors.push(`work.review_cadence.${cadence}: must not be empty`);
      }
    }
  } else {
    errors.push("work.review_cadence: must be a mapping");
  }
}

export function validateGoals(
  goals: Map<string, Goal>,
  families: Map<string, Family>,
  research: Map<string, Research>,
  errors: string[],
): void {
  for (const goal of goals.values()) {
    const path = `goals[${goal.id}]`;
    checkRequired(goal, REQUIRED_GOAL_KEYS, path, errors);
    if (!nonEmpty(goal.title)) errors.push(`${path}.title: must not be empty`);
    if (!nonEmpty(goal.statement)) {
      errors.push(`${path}.statement: must not be empty`);
    }
    if (!GOAL_STATUSES.includes(goal.status)) {
      errors.push(`${path}.status: unknown value '${goal.status}'`);
    }
    if (!HORIZONS.includes(goal.horizon)) {
      errors.push(`${path}.horizon: unknown value '${goal.horizon}'`);
    }
    if (!nonEmpty(goal.owner)) errors.push(`${path}.owner: must not be empty`);
    if (!isDate(goal.updated)) {
      errors.push(`${path}.updated: must be an ISO date`);
    }
    const familyIds = arr(goal.family_ids);
    if (!familyIds.length) {
      errors.push(`${path}.family_ids: must not be empty`);
    }
    for (const famId of familyIds) {
      const family = families.get(famId);
      if (!family) {
        errors.push(`${path}.family_ids: unknown family '${famId}'`);
        continue;
      }
      if (!arr(family.goal_ids).includes(goal.id)) {
        errors.push(
          `${path}.family_ids: family '${famId}' does not list goal '${goal.id}' in family.goal_ids`,
        );
      }
    }
    if (!arr(goal.success_measures).length) {
      errors.push(`${path}.success_measures: must not be empty`);
    }
    for (const measure of arr(goal.success_measures)) {
      if (!nonEmpty(measure)) {
        errors.push(`${path}.success_measures: entries must be non-empty`);
      }
    }
    for (const rsId of arr(goal.research_ids)) {
      if (!research.has(rsId)) {
        errors.push(`${path}.research_ids: unknown research '${rsId}'`);
      }
    }
  }
}

export function validateFamilies(
  families: Map<string, Family>,
  goals: Map<string, Goal>,
  tasks: Map<string, Task>,
  errors: string[],
): void {
  for (const family of families.values()) {
    const path = `families[${family.id}]`;
    checkRequired(family, REQUIRED_FAMILY_KEYS, path, errors);
    if (!nonEmpty(family.name)) errors.push(`${path}.name: must not be empty`);
    if (!nonEmpty(family.summary)) {
      errors.push(`${path}.summary: must not be empty`);
    }
    if (!FAMILY_STATUSES.includes(family.status)) {
      errors.push(`${path}.status: unknown value '${family.status}'`);
    }
    if (!isDate(family.updated)) {
      errors.push(`${path}.updated: must be an ISO date`);
    }
    const goalIds = arr(family.goal_ids);
    if (!goalIds.length) errors.push(`${path}.goal_ids: must not be empty`);
    for (const goalId of goalIds) {
      const goal = goals.get(goalId);
      if (!goal) {
        errors.push(`${path}.goal_ids: unknown goal '${goalId}'`);
        continue;
      }
      if (!arr(goal.family_ids).includes(family.id)) {
        errors.push(
          `${path}.goal_ids: goal '${goalId}' does not list family '${family.id}' in goal.family_ids`,
        );
      }
    }
    if (!arr(family.scope).length) {
      errors.push(`${path}.scope: must not be empty`);
    }
    for (const entry of arr(family.scope)) {
      if (!nonEmpty(entry)) {
        errors.push(`${path}.scope: entries must be non-empty`);
      }
    }
    if (!nonEmpty(family.current_focus)) {
      errors.push(`${path}.current_focus: must not be empty`);
    }
    const seenTasks = new Set();
    for (const taskId of arr(family.task_ids)) {
      if (seenTasks.has(taskId)) {
        errors.push(`${path}.task_ids: duplicate task '${taskId}'`);
      }
      seenTasks.add(taskId);
      const task = tasks.get(taskId);
      if (!task) {
        errors.push(`${path}.task_ids: unknown task '${taskId}'`);
      } else if (task.family !== family.id) {
        errors.push(
          `${path}.task_ids: task '${taskId}' belongs to family '${task.family}'`,
        );
      }
    }
    for (const risk of arr(family.risks)) {
      if (!nonEmpty(risk)) {
        errors.push(`${path}.risks: entries must be non-empty`);
      }
    }
  }
  for (const task of tasks.values()) {
    const family = families.get(task.family);
    if (family && !arr(family.task_ids).includes(task.id)) {
      errors.push(
        `tasks[${task.id}].family: task is not listed in families[${family.id}].task_ids`,
      );
    }
  }
}

export function validatePlans(
  plans: Map<string, Plan>,
  goals: Map<string, Goal>,
  families: Map<string, Family>,
  tasks: Map<string, Task>,
  research: Map<string, Research>,
  errors: string[],
): void {
  for (const plan of plans.values()) {
    const path = `plans[${plan.id}]`;
    checkRequired(plan, REQUIRED_PLAN_KEYS, path, errors);
    if (!nonEmpty(plan.title)) errors.push(`${path}.title: must not be empty`);
    if (!nonEmpty(plan.objective)) {
      errors.push(`${path}.objective: must not be empty`);
    }
    if (!PLAN_STATUSES.includes(plan.status)) {
      errors.push(`${path}.status: unknown value '${plan.status}'`);
    }
    if (!isDate(plan.updated)) {
      errors.push(`${path}.updated: must be an ISO date`);
    }
    const goalIds = arr(plan.goal_ids);
    const familyIds = arr(plan.family_ids);
    if (!goalIds.length) errors.push(`${path}.goal_ids: must not be empty`);
    if (!familyIds.length) {
      errors.push(`${path}.family_ids: must not be empty`);
    }
    const familyGoals = new Set();
    for (const goalId of goalIds) {
      if (!goals.has(goalId)) {
        errors.push(`${path}.goal_ids: unknown goal '${goalId}'`);
      }
    }
    for (const famId of familyIds) {
      const family = families.get(famId);
      if (!family) {
        errors.push(`${path}.family_ids: unknown family '${famId}'`);
        continue;
      }
      for (const goalId of arr(family.goal_ids)) familyGoals.add(goalId);
    }
    for (const goalId of goalIds) {
      if (goals.has(goalId) && !familyGoals.has(goalId)) {
        errors.push(
          `${path}.goal_ids: goal '${goalId}' is not a goal of any plan family`,
        );
      }
    }
    const planTaskIds = arr(plan.task_ids);
    const seenTasks = new Set();
    for (const taskId of planTaskIds) {
      if (seenTasks.has(taskId)) {
        errors.push(`${path}.task_ids: duplicate task '${taskId}'`);
      }
      seenTasks.add(taskId);
      const task = tasks.get(taskId);
      if (!task) {
        errors.push(`${path}.task_ids: unknown task '${taskId}'`);
      } else {
        if (!arr(task.plan_ids).includes(plan.id)) {
          errors.push(
            `${path}.task_ids: task '${taskId}' does not list plan '${plan.id}' in task.plan_ids`,
          );
        }
        if (!familyIds.includes(task.family)) {
          errors.push(
            `${path}.task_ids: task '${taskId}' family '${task.family}' is not covered by plan.family_ids`,
          );
        }
      }
    }
    if (!Array.isArray(plan.milestones) || plan.milestones.length === 0) {
      errors.push(`${path}.milestones: must be a non-empty list`);
    } else {
      const seenMilestones = new Set();
      plan.milestones.forEach((milestone, index) => {
        const mp = `${path}.milestones[${index}]`;
        if (!isObj(milestone)) {
          errors.push(`${mp}: must be a mapping`);
          return;
        }
        checkRequired(milestone, REQUIRED_MILESTONE_KEYS, mp, errors);
        if (!/^M-\d+$/.test(String(milestone.id ?? ""))) {
          errors.push(`${mp}.id: expected M-N`);
        } else if (seenMilestones.has(milestone.id)) {
          errors.push(`${mp}.id: duplicate milestone '${milestone.id}'`);
        } else {
          seenMilestones.add(milestone.id);
        }
        if (!nonEmpty(milestone.title)) {
          errors.push(`${mp}.title: must not be empty`);
        }
        if (!MILESTONE_STATUSES.includes(milestone.status)) {
          errors.push(`${mp}.status: unknown value '${milestone.status}'`);
        }
        const taskIds = arr(milestone.task_ids);
        if (!taskIds.length) {
          errors.push(`${mp}.task_ids: must not be empty`);
        }
        for (const taskId of taskIds) {
          if (!planTaskIds.includes(taskId)) {
            errors.push(
              `${mp}.task_ids: task '${taskId}' is not in plan.task_ids`,
            );
          }
        }
      });
    }
    if (!arr(plan.exit_criteria).length) {
      errors.push(`${path}.exit_criteria: must not be empty`);
    }
    for (const criterion of arr(plan.exit_criteria)) {
      if (!nonEmpty(criterion)) {
        errors.push(`${path}.exit_criteria: entries must be non-empty`);
      }
    }
    for (const rsId of arr(plan.research_ids)) {
      if (!research.has(rsId)) {
        errors.push(`${path}.research_ids: unknown research '${rsId}'`);
      }
    }
    for (const risk of arr(plan.risks)) {
      if (!nonEmpty(risk)) {
        errors.push(`${path}.risks: entries must be non-empty`);
      }
    }
  }
  for (const task of tasks.values()) {
    for (const planId of arr(task.plan_ids)) {
      const plan = plans.get(planId);
      if (!plan) continue;
      if (!arr(plan.task_ids).includes(task.id)) {
        errors.push(
          `tasks[${task.id}].plan_ids: task is not listed in plans[${planId}].task_ids`,
        );
      }
      if (!arr(plan.family_ids).includes(task.family)) {
        errors.push(
          `tasks[${task.id}].plan_ids: plan '${planId}' does not cover family '${task.family}'`,
        );
      }
    }
  }
}

export function effectiveRequirements(
  task: Pick<Task, "profile" | "requirements">,
  profiles: Record<string, unknown> | undefined,
): string[] {
  const ids = new Set<string>();
  for (const id of arr(profiles?.[task.profile])) {
    if (typeof id === "string") ids.add(id);
  }
  for (const id of arr(task.requirements)) ids.add(id);
  return [...ids];
}

export function validateTasks(
  tasks: Map<string, Task>,
  families: Map<string, Family>,
  plans: Map<string, Plan>,
  requirements: Map<string, Requirement>,
  research: Map<string, Research>,
  archive: Map<string, ArchiveEntry>,
  profiles: unknown,
  errors: string[],
  warnings: string[],
): void {
  const profileMap = isObj(profiles) ? profiles : {};
  const archivedByTaskRef = new Map<string, ArchiveEntry>();
  for (const entry of archive.values()) {
    if (nonEmpty(entry.task_ref)) archivedByTaskRef.set(entry.task_ref, entry);
  }
  for (const task of tasks.values()) {
    const path = `tasks[${task.id}]`;
    checkRequired(task, REQUIRED_TASK_KEYS, path, errors);
    if (!nonEmpty(task.title)) errors.push(`${path}.title: must not be empty`);
    if (!TASK_STATUSES.includes(task.status)) {
      errors.push(`${path}.status: unknown value '${task.status}'`);
    }
    if (!PRIORITIES.includes(task.priority)) {
      errors.push(`${path}.priority: unknown value '${task.priority}'`);
    }
    if (!SIZES.includes(task.size)) {
      errors.push(`${path}.size: unknown value '${task.size}'`);
    }
    if (!DIFFICULTIES.includes(task.difficulty)) {
      errors.push(`${path}.difficulty: unknown value '${task.difficulty}'`);
    }
    if (!HORIZONS.includes(task.horizon)) {
      errors.push(`${path}.horizon: unknown value '${task.horizon}'`);
    }
    if (!nonEmpty(task.owner)) errors.push(`${path}.owner: must not be empty`);
    if (
      task.owner === "unassigned" &&
      ["in_progress", "in_review"].includes(task.status)
    ) {
      warnings.push(`${path}.owner: task is ${task.status} but unassigned`);
    }
    if (!isDate(task.created)) {
      errors.push(`${path}.created: must be an ISO date`);
    }
    if (!isDate(task.updated)) {
      errors.push(`${path}.updated: must be an ISO date`);
    }
    if (
      isDate(task.created) && isDate(task.updated) &&
      task.updated < task.created
    ) {
      errors.push(`${path}.updated: must not be earlier than created`);
    }
    const family = families.get(task.family);
    if (!family) {
      errors.push(`${path}.family: unknown family '${task.family}'`);
    } else if (!arr(family.task_ids).includes(task.id)) {
      errors.push(
        `${path}.family: task is not listed in families[${family.id}].task_ids`,
      );
    }
    const planIds = arr(task.plan_ids);
    if (!planIds.length) {
      errors.push(`${path}.plan_ids: must not be empty`);
    }
    for (const planId of planIds) {
      const plan = plans.get(planId);
      if (!plan) {
        errors.push(`${path}.plan_ids: unknown plan '${planId}'`);
        continue;
      }
      if (!arr(plan.task_ids).includes(task.id)) {
        errors.push(
          `${path}.plan_ids: task is not listed in plans[${planId}].task_ids`,
        );
      }
      if (!arr(plan.family_ids).includes(task.family)) {
        errors.push(
          `${path}.plan_ids: plan '${planId}' does not cover family '${task.family}'`,
        );
      }
    }
    if (!nonEmpty(task.profile)) {
      errors.push(`${path}.profile: must not be empty`);
    } else if (!(task.profile in profileMap)) {
      errors.push(`${path}.profile: unknown profile '${task.profile}'`);
    }
    for (const reqId of arr(task.requirements)) {
      if (!requirements.has(reqId)) {
        errors.push(`${path}.requirements: unknown requirement '${reqId}'`);
      }
    }
    if (task.profile in profileMap) {
      const effective = effectiveRequirements(task, profileMap);
      if (!effective.length) {
        errors.push(`${path}: effective requirement set is empty`);
      }
      if (!effective.includes("REQ-001")) {
        errors.push(`${path}: effective requirements must include REQ-001`);
      }
      for (const req of requirements.values()) {
        const scope = arr(req.applies_to);
        if (
          (scope.includes("all") || scope.includes(task.family)) &&
          !effective.includes(req.id)
        ) {
          errors.push(
            `${path}.requirements: missing applicable requirement '${req.id}' for family '${task.family}'`,
          );
        }
      }
    }
    const researchIds = arr(task.research_ids);
    for (const rsId of researchIds) {
      if (!research.has(rsId)) {
        errors.push(`${path}.research_ids: unknown research '${rsId}'`);
      }
    }
    if (
      ["ready", "in_progress", "in_review", "done"].includes(task.status) &&
      (["L", "XL"].includes(task.size) || task.difficulty === "hard") &&
      researchIds.length === 0
    ) {
      errors.push(
        `${path}.research_ids: size ${task.size}/difficulty ${task.difficulty} requires research before status '${task.status}'`,
      );
    }
    if (!nonEmpty(task.summary)) {
      errors.push(`${path}.summary: must not be empty`);
    }
    if (!arr(task.scope).length) {
      errors.push(`${path}.scope: must not be empty`);
    }
    for (const entry of arr(task.scope)) {
      if (!nonEmpty(entry)) {
        errors.push(`${path}.scope: entries must be non-empty`);
      }
    }
    if (!arr(task.deliverables).length) {
      errors.push(`${path}.deliverables: must not be empty`);
    }
    for (const entry of arr(task.deliverables)) {
      if (!nonEmpty(entry)) {
        errors.push(`${path}.deliverables: entries must be non-empty`);
      }
    }
    const criteria = arr(task.acceptance_criteria);
    if (!Array.isArray(task.acceptance_criteria) || criteria.length === 0) {
      errors.push(`${path}.acceptance_criteria: must be a non-empty list`);
    } else {
      const seenCriteria = new Set();
      criteria.forEach((criterion, index) => {
        const cp = `${path}.acceptance_criteria[${index}]`;
        if (!isObj(criterion)) {
          errors.push(`${cp}: must be a mapping`);
          return;
        }
        checkRequired(criterion, REQUIRED_CRITERION_KEYS, cp, errors);
        if (!/^AC-\d+$/.test(String(criterion.id ?? ""))) {
          errors.push(`${cp}.id: expected AC-N`);
        } else if (seenCriteria.has(criterion.id)) {
          errors.push(`${cp}.id: duplicate '${criterion.id}'`);
        } else {
          seenCriteria.add(criterion.id);
        }
        if (!nonEmpty(criterion.criterion)) {
          errors.push(`${cp}.criterion: must not be empty`);
        }
        if (!CRITERION_STATUSES.includes(criterion.status)) {
          errors.push(`${cp}.status: unknown value '${criterion.status}'`);
        }
        if (
          ["met", "waived"].includes(criterion.status) &&
          !nonEmpty(criterion.evidence)
        ) {
          errors.push(
            `${cp}.evidence: required when status is '${criterion.status}'`,
          );
        }
        if (
          criterion.status === "pending" &&
          criterion.evidence !== undefined &&
          typeof criterion.evidence !== "string"
        ) {
          errors.push(`${cp}.evidence: must be a string`);
        }
      });
    }
    const verifications = arr(task.verification);
    if (!Array.isArray(task.verification)) {
      errors.push(`${path}.verification: must be a list`);
    } else {
      verifications.forEach((entry, index) => {
        const vp = `${path}.verification[${index}]`;
        if (!isObj(entry)) {
          errors.push(`${vp}: must be a mapping`);
          return;
        }
        checkRequired(entry, REQUIRED_VERIFICATION_KEYS, vp, errors);
        for (const key of ["check", "command", "expected", "status"] as const) {
          if (!nonEmpty(entry[key])) {
            errors.push(`${vp}.${key}: must not be empty`);
          }
        }
        if (!VERIFICATION_STATUSES.includes(entry.status)) {
          errors.push(`${vp}.status: unknown value '${entry.status}'`);
        }
        const needsResult = ["passed", "failed", "not_run", "skipped"].includes(
          entry.status,
        );
        if (needsResult && !nonEmpty(entry.result)) {
          errors.push(
            `${vp}.result: required when status is '${entry.status}'`,
          );
        }
        if (entry.result !== undefined && typeof entry.result !== "string") {
          errors.push(`${vp}.result: must be a string`);
        }
      });
    }
    if (task.status === "done") {
      if (verifications.length === 0) {
        errors.push(`${path}.verification: done task needs at least one entry`);
      }
      for (const entry of verifications) {
        if (isObj(entry) && entry.status !== "passed") {
          errors.push(
            `${path}.verification: done task requires all checks 'passed' (found '${entry.status}')`,
          );
        }
      }
      for (const criterion of criteria) {
        if (isObj(criterion) && !["met", "waived"].includes(criterion.status)) {
          errors.push(
            `${path}.acceptance_criteria: done task requires all criteria 'met' or 'waived'`,
          );
        }
      }
    }
    if (task.status === "in_review") {
      if (
        verifications.some((entry) => isObj(entry) && entry.status !== "passed")
      ) {
        warnings.push(
          `${path}.verification: in_review task has checks that are not passed`,
        );
      }
      if (
        criteria.some((c) => isObj(c) && !["met", "waived"].includes(c.status))
      ) {
        warnings.push(
          `${path}.acceptance_criteria: in_review task has pending criteria`,
        );
      }
    }
    if (task.status === "blocked" && !nonEmpty(task.blocker)) {
      errors.push(`${path}.blocker: required when status is 'blocked'`);
    }
    if (task.status !== "blocked" && nonEmpty(task.blocker)) {
      warnings.push(`${path}.blocker: set but status is '${task.status}'`);
    }
    const dependsOn = arr(task.depends_on);
    const blocks = arr(task.blocks);
    for (const depId of dependsOn) {
      if (depId === task.id) {
        errors.push(`${path}.depends_on: task cannot depend on itself`);
        continue;
      }
      const dep = tasks.get(depId);
      if (dep) {
        if (!arr(dep.blocks).includes(task.id)) {
          errors.push(
            `${path}.depends_on: task '${depId}' does not list '${task.id}' in blocks`,
          );
        }
        if (
          ["ready", "in_progress", "in_review", "done"].includes(task.status) &&
          dep.status !== "done"
        ) {
          errors.push(
            `${path}.depends_on: dependency '${depId}' is '${dep.status}', must be 'done' or archived`,
          );
        }
      } else if (!archivedByTaskRef.has(depId)) {
        errors.push(`${path}.depends_on: unknown task '${depId}'`);
      }
    }
    for (const blockedId of blocks) {
      if (blockedId === task.id) {
        errors.push(`${path}.blocks: task cannot block itself`);
        continue;
      }
      const target = tasks.get(blockedId);
      if (!target) {
        errors.push(`${path}.blocks: unknown live task '${blockedId}'`);
      } else if (!arr(target.depends_on).includes(task.id)) {
        errors.push(
          `${path}.blocks: task '${blockedId}' does not list '${task.id}' in depends_on`,
        );
      }
    }
    for (const [index, link] of arr(task.links).entries()) {
      if (!isObj(link)) {
        errors.push(`${path}.links: entries must be mappings`);
        continue;
      }
      checkRequired(
        link,
        REQUIRED_LINK_KEYS,
        `${path}.links[${index}]`,
        errors,
      );
      if (!LINK_KINDS.includes(link.kind)) {
        errors.push(`${path}.links: unknown kind '${link.kind}'`);
      }
      if (!nonEmpty(link.ref)) {
        errors.push(`${path}.links: ref must not be empty`);
      }
    }
    for (const risk of arr(task.risks)) {
      if (!nonEmpty(risk)) {
        errors.push(`${path}.risks: entries must be non-empty`);
      }
    }
    const history = arr(task.history);
    if (!Array.isArray(task.history) || history.length === 0) {
      errors.push(`${path}.history: must be a non-empty list`);
    } else {
      let previousDate = "";
      history.forEach((event, index) => {
        const hp = `${path}.history[${index}]`;
        if (!isObj(event)) {
          errors.push(`${hp}: must be a mapping`);
          return;
        }
        checkRequired(event, REQUIRED_HISTORY_KEYS, hp, errors);
        if (!isDate(event.date)) errors.push(`${hp}.date: must be an ISO date`);
        if (!HISTORY_EVENTS.includes(event.event)) {
          errors.push(`${hp}.event: unknown value '${event.event}'`);
        }
        if (!nonEmpty(event.note)) errors.push(`${hp}.note: must not be empty`);
        if (index === 0 && event.event !== "created") {
          errors.push(`${hp}.event: first history event must be 'created'`);
        }
        if (isDate(event.date)) {
          if (previousDate && event.date < previousDate) {
            errors.push(`${hp}.date: history dates must not go backwards`);
          }
          previousDate = event.date;
        }
        if (
          index === history.length - 1 && isDate(task.updated) &&
          isDate(event.date) && event.date !== task.updated
        ) {
          errors.push(
            `${path}.updated: '${task.updated}' must equal the last history date '${event.date}'`,
          );
        }
      });
      const events = history.filter(isObj);
      const names = events.map((event) => event.event);
      const lastIndex = (wanted: readonly string[]): number => {
        let found = -1;
        events.forEach((event, index) => {
          if (wanted.includes(event.event)) found = index;
        });
        return found;
      };
      const requireEvent = (name: HistoryEventName): number => {
        const index = names.indexOf(name);
        if (index === -1) {
          errors.push(
            `${path}.history: status '${task.status}' requires a '${name}' event`,
          );
        }
        return index;
      };
      if (["ready", "in_progress", "in_review", "done"].includes(task.status)) {
        requireEvent("planned");
      }
      if (["in_progress", "in_review", "done"].includes(task.status)) {
        const startedIndex = requireEvent("started");
        if (task.status === "done") {
          const completedIndex = requireEvent("completed");
          if (
            startedIndex !== -1 && completedIndex !== -1 &&
            completedIndex < startedIndex
          ) {
            errors.push(
              `${path}.history: 'completed' event must come after 'started'`,
            );
          }
          const final = lastIndex(["completed", "reopened", "cancelled"]);
          if (final !== -1 && names[final] !== "completed") {
            errors.push(
              `${path}.history: status 'done' must end with a 'completed' event, found '${
                names[final]
              }'`,
            );
          }
        }
        if (task.status === "in_review") {
          requireEvent("review");
          const final = lastIndex(["review", "completed", "reopened"]);
          if (final !== -1 && names[final] !== "review") {
            errors.push(
              `${path}.history: status 'in_review' must end with a 'review' event, found '${
                names[final]
              }'`,
            );
          }
        }
        if (task.status === "in_progress") {
          const final = lastIndex([
            "started",
            "completed",
            "blocked",
            "reopened",
            "unblocked",
          ]);
          if (
            final !== -1 &&
            !["started", "reopened", "unblocked"].includes(names[final])
          ) {
            errors.push(
              `${path}.history: status 'in_progress' conflicts with last state event '${
                names[final]
              }'`,
            );
          }
        }
      }
      if (task.status === "blocked") {
        requireEvent("blocked");
        const final = lastIndex(["blocked", "unblocked"]);
        if (final !== -1 && names[final] !== "blocked") {
          errors.push(
            `${path}.history: status 'blocked' conflicts with last blocker event '${
              names[final]
            }'`,
          );
        }
      }
    }
  }
  const visiting = new Set();
  const visited = new Set();
  const visit = (id: string, stack: string[]): void => {
    if (visited.has(id) || visiting.has(id)) {
      if (visiting.has(id)) {
        errors.push(`tasks: dependency cycle: ${[...stack, id].join(" -> ")}`);
      }
      return;
    }
    visiting.add(id);
    const task = tasks.get(id);
    if (task) {
      for (const dep of arr(task.depends_on)) {
        if (tasks.has(dep)) visit(dep, [...stack, id]);
      }
    }
    visiting.delete(id);
    visited.add(id);
  };
  for (const id of tasks.keys()) visit(id, []);
}

export function validateRequirementItems(
  requirements: Map<string, Requirement>,
  families: Map<string, Family>,
  errors: string[],
): void {
  for (const req of requirements.values()) {
    const path = `requirements[${req.id}]`;
    checkRequired(req, REQUIRED_REQUIREMENT_KEYS, path, errors);
    if (!nonEmpty(req.title)) errors.push(`${path}.title: must not be empty`);
    if (!REQUIREMENT_CATEGORIES.includes(req.category)) {
      errors.push(`${path}.category: unknown value '${req.category}'`);
    }
    if (!REQUIREMENT_RULES.includes(req.rule)) {
      errors.push(`${path}.rule: unknown value '${req.rule}'`);
    }
    for (const key of ["statement", "verification", "evidence"] as const) {
      if (!nonEmpty(req[key])) errors.push(`${path}.${key}: must not be empty`);
    }
    if ("applies_to" in req) {
      if (!Array.isArray(req.applies_to) || req.applies_to.length === 0) {
        errors.push(`${path}.applies_to: must be a non-empty list`);
      } else {
        for (const target of req.applies_to) {
          if (target !== "all" && !families.has(target)) {
            errors.push(`${path}.applies_to: unknown family '${target}'`);
          }
        }
      }
    }
  }
}

export function validateResearch(
  research: Map<string, Research>,
  tasks: Map<string, Task>,
  archive: Map<string, ArchiveEntry>,
  errors: string[],
): void {
  for (const entry of research.values()) {
    const path = `research[${entry.id}]`;
    checkRequired(entry, REQUIRED_RESEARCH_KEYS, path, errors);
    if (!nonEmpty(entry.title)) errors.push(`${path}.title: must not be empty`);
    if (!RESEARCH_STATUSES.includes(entry.status)) {
      errors.push(`${path}.status: unknown value '${entry.status}'`);
    }
    for (const key of ["question", "context", "method"] as const) {
      if (!nonEmpty(entry[key])) {
        errors.push(`${path}.${key}: must not be empty`);
      }
    }
    if (!isDate(entry.opened)) {
      errors.push(`${path}.opened: must be an ISO date`);
    }
    if (!isDate(entry.updated)) {
      errors.push(`${path}.updated: must be an ISO date`);
    }
    if (
      isDate(entry.opened) && isDate(entry.updated) &&
      entry.updated < entry.opened
    ) {
      errors.push(`${path}.updated: must not be earlier than opened`);
    }
    if (!arr(entry.findings).length) {
      errors.push(`${path}.findings: must not be empty`);
    }
    for (const finding of arr(entry.findings)) {
      if (!nonEmpty(finding)) {
        errors.push(`${path}.findings: entries must be non-empty`);
      }
    }
    if (!arr(entry.sources).length) {
      errors.push(`${path}.sources: must not be empty`);
    }
    arr(entry.sources).forEach((source, index) => {
      const sp = `${path}.sources[${index}]`;
      if (!isObj(source)) {
        errors.push(`${sp}: must be a mapping`);
        return;
      }
      checkRequired(source, REQUIRED_SOURCE_KEYS, sp, errors);
      if (!SOURCE_KINDS.includes(source.kind)) {
        errors.push(`${sp}.kind: unknown value '${source.kind}'`);
      }
      if (!nonEmpty(source.ref)) errors.push(`${sp}.ref: must not be empty`);
    });
    for (const key of ["decisions", "open_questions"] as const) {
      if (!Array.isArray(entry[key])) {
        errors.push(`${path}.${key}: must be a list`);
      } else {
        for (const value of entry[key]) {
          if (!nonEmpty(value)) {
            errors.push(`${path}.${key}: entries must be non-empty`);
          }
        }
      }
    }
    for (const taskId of arr(entry.linked_task_ids)) {
      const task = tasks.get(taskId);
      if (!task) {
        errors.push(`${path}.linked_task_ids: unknown task '${taskId}'`);
      } else if (!arr(task.research_ids).includes(entry.id)) {
        errors.push(
          `${path}.linked_task_ids: task '${taskId}' does not list '${entry.id}' in research_ids`,
        );
      }
    }
    for (const archiveId of arr(entry.linked_archive_ids)) {
      const archived = archive.get(archiveId);
      if (!archived) {
        errors.push(
          `${path}.linked_archive_ids: unknown archive '${archiveId}'`,
        );
      } else if (!arr(archived.research_refs).includes(entry.id)) {
        errors.push(
          `${path}.linked_archive_ids: archive '${archiveId}' does not list '${entry.id}' in research_refs`,
        );
      }
    }
    for (const task of tasks.values()) {
      if (
        arr(task.research_ids).includes(entry.id) &&
        !arr(entry.linked_task_ids).includes(task.id)
      ) {
        errors.push(
          `${path}.linked_task_ids: missing task '${task.id}' that lists '${entry.id}' in research_ids`,
        );
      }
    }
    for (const archived of archive.values()) {
      if (
        arr(archived.research_refs).includes(entry.id) &&
        !arr(entry.linked_archive_ids).includes(archived.id)
      ) {
        errors.push(
          `${path}.linked_archive_ids: missing archive '${archived.id}' that lists '${entry.id}' in research_refs`,
        );
      }
    }
  }
}

export function validateArchive(
  archive: Map<string, ArchiveEntry>,
  families: Map<string, Family>,
  tasks: Map<string, Task>,
  research: Map<string, Research>,
  errors: string[],
): void {
  const seenTaskRefs = new Set();
  for (const entry of archive.values()) {
    const path = `archive[${entry.id}]`;
    checkRequired(entry, REQUIRED_ARCHIVE_KEYS, path, errors);
    if (!nonEmpty(entry.title)) errors.push(`${path}.title: must not be empty`);
    if (!ARCHIVE_STATUSES.includes(entry.status)) {
      errors.push(`${path}.status: unknown value '${entry.status}'`);
    }
    if (!isDate(entry.closed)) {
      errors.push(`${path}.closed: must be an ISO date`);
    }
    if (!isDate(entry.archived_on)) {
      errors.push(`${path}.archived_on: must be an ISO date`);
    }
    if (
      isDate(entry.closed) && isDate(entry.archived_on) &&
      entry.archived_on < entry.closed
    ) {
      errors.push(`${path}.archived_on: must not be earlier than closed`);
    }
    const family = families.get(entry.family);
    if (!family) {
      errors.push(`${path}.family: unknown family '${entry.family}'`);
    } else {
      if (!arr(entry.goal_ids).length) {
        errors.push(`${path}.goal_ids: must not be empty`);
      }
      for (const goalId of arr(entry.goal_ids)) {
        if (!arr(family.goal_ids).includes(goalId)) {
          errors.push(
            `${path}.goal_ids: goal '${goalId}' is not a goal of family '${entry.family}'`,
          );
        }
      }
    }
    for (const key of ["summary", "outcome"] as const) {
      if (!nonEmpty(entry[key])) {
        errors.push(`${path}.${key}: must not be empty`);
      }
    }
    if (!arr(entry.evidence).length) {
      errors.push(`${path}.evidence: must not be empty`);
    }
    for (const value of arr(entry.evidence)) {
      if (!nonEmpty(value)) {
        errors.push(`${path}.evidence: entries must be non-empty`);
      }
    }
    for (const commit of arr(entry.commits)) {
      if (!nonEmpty(commit)) {
        errors.push(`${path}.commits: entries must be non-empty`);
      }
    }
    if (!arr(entry.lessons).length) {
      errors.push(`${path}.lessons: must not be empty`);
    }
    for (const lesson of arr(entry.lessons)) {
      if (!nonEmpty(lesson)) {
        errors.push(`${path}.lessons: entries must be non-empty`);
      }
    }
    for (const taskId of arr(entry.follow_up_task_ids)) {
      if (!tasks.has(taskId)) {
        errors.push(`${path}.follow_up_task_ids: unknown task '${taskId}'`);
      }
    }
    for (const rsId of arr(entry.research_refs)) {
      if (!research.has(rsId)) {
        errors.push(`${path}.research_refs: unknown research '${rsId}'`);
      }
    }
    if (entry.task_ref !== undefined && entry.task_ref !== null) {
      if (!/^T-\d{4}$/.test(String(entry.task_ref))) {
        errors.push(`${path}.task_ref: expected T-NNNN`);
      } else if (seenTaskRefs.has(entry.task_ref)) {
        errors.push(
          `${path}.task_ref: duplicate archived task '${entry.task_ref}'`,
        );
      } else {
        seenTaskRefs.add(entry.task_ref);
        if (tasks.has(entry.task_ref)) {
          errors.push(
            `${path}.task_ref: '${entry.task_ref}' is still a live task in tasks`,
          );
        }
      }
    }
    if (!nonEmpty(entry.archived_by)) {
      errors.push(`${path}.archived_by: must not be empty`);
    }
  }
}

export function computeViewIds(
  view: { section?: unknown; selector?: unknown },
  tasks: Map<string, Task>,
  archive: Map<string, ArchiveEntry>,
  research: Map<string, Research>,
): string[] | null {
  const selector = isObj(view.selector) ? view.selector : {};
  const matches = (item: Task | ArchiveEntry | Research): boolean =>
    Object.entries(selector).every(([key, values]) =>
      arr(values).includes((item as Record<string, unknown>)[key])
    );
  if (view.section === "tasks") {
    return sorted([...tasks.values()].filter(matches).map((t) => t.id));
  }
  if (view.section === "archive") {
    return sorted([...archive.values()].filter(matches).map((a) => a.id));
  }
  if (view.section === "research") {
    return sorted([...research.values()].filter(matches).map((r) => r.id));
  }
  return null;
}

export function validateDiscovery(
  discovery: unknown,
  tasks: Map<string, Task>,
  archive: Map<string, ArchiveEntry>,
  research: Map<string, Research>,
  errors: string[],
): void {
  if (!isObj(discovery)) {
    errors.push("discovery: must be a mapping");
    return;
  }
  checkRequired(discovery, REQUIRED_DISCOVERY_KEYS, "discovery", errors);
  if (!nonEmpty(discovery.model)) {
    errors.push("discovery.model: must not be empty");
  }
  const views = arr(discovery.views);
  if (!Array.isArray(discovery.views) || views.length === 0) {
    errors.push("discovery.views: must be a non-empty list");
  }
  const viewIds = new Set();
  views.forEach((view, index) => {
    const path = `discovery.views[${index}]`;
    if (!isObj(view)) {
      errors.push(`${path}: must be a mapping`);
      return;
    }
    checkRequired(view, REQUIRED_VIEW_KEYS, path, errors);
    if (!nonEmpty(view.id)) {
      errors.push(`${path}.id: must not be empty`);
      return;
    }
    const vp = `discovery.views[${view.id}]`;
    if (viewIds.has(view.id)) errors.push(`${vp}: duplicate view id`);
    viewIds.add(view.id);
    if (!nonEmpty(view.name)) errors.push(`${vp}.name: must not be empty`);
    if (!nonEmpty(view.question)) {
      errors.push(`${vp}.question: must not be empty`);
    }
    const section = view.section;
    if (!oneOf(VIEW_SECTIONS, section)) {
      errors.push(`${vp}.section: must be tasks, archive, or research`);
      return;
    }
    const selector = isObj(view.selector) ? view.selector : {};
    const allowed: readonly string[] = SELECTOR_FIELDS[section];
    for (const key of Object.keys(selector)) {
      if (!allowed.includes(key)) {
        errors.push(
          `${vp}.selector: key '${key}' is not allowed for ${view.section}`,
        );
      }
      const values = selector[key];
      if (!Array.isArray(values) || values.length === 0) {
        errors.push(`${vp}.selector.${key}: must be a non-empty list`);
        continue;
      }
      for (const value of values) {
        if (key === "status") {
          const valid: readonly string[] = section === "tasks"
            ? TASK_STATUSES
            : section === "archive"
            ? ARCHIVE_STATUSES
            : RESEARCH_STATUSES;
          if (typeof value !== "string" || !valid.includes(value)) {
            errors.push(`${vp}.selector.status: unknown value '${value}'`);
          }
        } else if (key === "priority" && !oneOf(PRIORITIES, value)) {
          errors.push(`${vp}.selector.priority: unknown value '${value}'`);
        } else if (key === "size" && !oneOf(SIZES, value)) {
          errors.push(`${vp}.selector.size: unknown value '${value}'`);
        } else if (key === "difficulty" && !oneOf(DIFFICULTIES, value)) {
          errors.push(`${vp}.selector.difficulty: unknown value '${value}'`);
        } else if (key === "horizon" && !oneOf(HORIZONS, value)) {
          errors.push(`${vp}.selector.horizon: unknown value '${value}'`);
        }
      }
    }
    const expected = computeViewIds(view, tasks, archive, research);
    const snapshot = view.snapshot;
    if (!Array.isArray(snapshot)) {
      errors.push(`${vp}.snapshot: must be a list`);
    } else if (expected) {
      const actualSorted = sorted(snapshot.map((value) => String(value)));
      if (new Set(snapshot).size !== snapshot.length) {
        errors.push(`${vp}.snapshot: contains duplicate ids`);
      }
      if (JSON.stringify(actualSorted) !== JSON.stringify(expected)) {
        errors.push(
          `${vp}.snapshot: out of date; expected ${JSON.stringify(expected)}`,
        );
      }
    }
  });
  for (const required of REQUIRED_VIEWS) {
    if (!viewIds.has(required)) {
      errors.push(`discovery.views: missing required view '${required}'`);
    }
  }
  const entryPoints = arr(discovery.entry_points);
  if (!Array.isArray(discovery.entry_points) || entryPoints.length === 0) {
    errors.push("discovery.entry_points: must be a non-empty list");
  }
  entryPoints.forEach((entry, index) => {
    const path = `discovery.entry_points[${index}]`;
    if (!isObj(entry)) {
      errors.push(`${path}: must be a mapping`);
      return;
    }
    checkRequired(entry, REQUIRED_ENTRY_POINT_KEYS, path, errors);
    if (!nonEmpty(entry.question)) {
      errors.push(`${path}.question: must not be empty`);
    }
    if (!nonEmpty(entry.view) && !nonEmpty(entry.where)) {
      errors.push(`${path}: needs a view or where field`);
    }
    if (nonEmpty(entry.view) && !viewIds.has(entry.view)) {
      errors.push(`${path}.view: unknown view '${entry.view}'`);
    }
  });
}

export type SnapshotUpdate = {
  id: string;
  section: ViewSection;
  snapshot: string[];
};

export function computeSnapshots(data: WorkDocument): SnapshotUpdate[] {
  const m = maps(data);
  const updates: SnapshotUpdate[] = [];
  for (const view of arr(data.discovery?.views)) {
    if (typeof view.id !== "string" || view.id.length === 0) continue;
    if (!oneOf(VIEW_SECTIONS, view.section)) continue;
    const ids = computeViewIds(view, m.tasks, m.archive, m.research);
    if (ids === null) continue;
    updates.push({ id: view.id, section: view.section, snapshot: ids });
  }
  return updates;
}

const DISCOVERY_SECTION_RE = /^discovery:\s*(?:#.*)?$/;
const TOP_LEVEL_KEY_RE = /^[A-Za-z0-9_]+:\s*(?:#.*)?$/;
const VIEW_START_RE = /^ {4}- id:\s*['"]?([A-Za-z0-9_-]+)['"]?\s*(?:#.*)?$/;
const VIEW_END_RE = /^ {0,2}\S/;
const SNAPSHOT_LINE_RE = /^( {6,})snapshot:(?:\s.*)?$/;

export function updateSnapshotsText(
  text: string,
  data: WorkDocument,
): { text: string; errors: string[]; updates: SnapshotUpdate[] } {
  const updates = computeSnapshots(data);
  const errors: string[] = [];
  const byId = new Map(updates.map((update) => [update.id, update.snapshot]));
  const lines = text.split("\n");
  const discoveryStart = lines.findIndex((line) =>
    DISCOVERY_SECTION_RE.test(line)
  );
  if (discoveryStart === -1) {
    return { text, errors: ["discovery: section not found"], updates };
  }
  let discoveryEnd = lines.length;
  for (let i = discoveryStart + 1; i < lines.length; i++) {
    if (TOP_LEVEL_KEY_RE.test(lines[i])) {
      discoveryEnd = i;
      break;
    }
  }
  let viewsStart = -1;
  for (let i = discoveryStart + 1; i < discoveryEnd; i++) {
    if (/^ {2}views:\s*(?:#.*)?$/.test(lines[i])) {
      viewsStart = i;
      break;
    }
  }
  if (viewsStart === -1) {
    return { text, errors: ["discovery.views: section not found"], updates };
  }
  let viewsEnd = discoveryEnd;
  for (let i = viewsStart + 1; i < discoveryEnd; i++) {
    if (VIEW_END_RE.test(lines[i])) {
      viewsEnd = i;
      break;
    }
  }
  const viewStarts: { id: string; line: number }[] = [];
  for (let i = viewsStart + 1; i < viewsEnd; i++) {
    const match = VIEW_START_RE.exec(lines[i]);
    if (match) viewStarts.push({ id: match[1], line: i });
  }
  const seen = new Set<string>();
  const replacements: { start: number; end: number; lines: string[] }[] = [];
  for (let index = 0; index < viewStarts.length; index++) {
    const { id, line } = viewStarts[index];
    const expected = byId.get(id);
    if (!expected) continue;
    const viewEnd = index + 1 < viewStarts.length
      ? viewStarts[index + 1].line
      : viewsEnd;
    let snapshotLine = -1;
    let indent = "";
    for (let i = line + 1; i < viewEnd; i++) {
      const match = SNAPSHOT_LINE_RE.exec(lines[i]);
      if (match) {
        snapshotLine = i;
        indent = match[1];
        break;
      }
    }
    if (snapshotLine === -1) {
      errors.push(`discovery.views[${id}]: snapshot field not found`);
      continue;
    }
    seen.add(id);
    let valueEnd = snapshotLine + 1;
    while (valueEnd < viewEnd) {
      const next = lines[valueEnd];
      if (next.trim().length === 0) break;
      const nextIndent = next.length - next.trimStart().length;
      if (nextIndent <= indent.length) break;
      valueEnd++;
    }
    const newLines = expected.length === 0 ? [`${indent}snapshot: []`] : [
      `${indent}snapshot:`,
      ...expected.map((snapshotId) => `${indent}  - ${snapshotId}`),
    ];
    replacements.push({ start: snapshotLine, end: valueEnd, lines: newLines });
  }
  for (const update of updates) {
    if (!seen.has(update.id)) {
      errors.push(`discovery.views[${update.id}]: view not found in text`);
    }
  }
  if (errors.length > 0) return { text, errors, updates };
  const updatedLines = [...lines];
  for (const replacement of replacements.sort((a, b) => b.start - a.start)) {
    updatedLines.splice(
      replacement.start,
      replacement.end - replacement.start,
      ...replacement.lines,
    );
  }
  const updatedText = updatedLines.join("\n");
  const validation = validateWorkText(updatedText);
  if (!validation.valid) {
    return { text, errors: validation.errors, updates };
  }
  return { text: updatedText, errors: [], updates };
}

export function validateWorkLog(
  logs: Map<string, LogEntry>,
  knownIds: Set<string>,
  errors: string[],
): void {
  for (const entry of logs.values()) {
    const path = `work_log[${entry.id}]`;
    checkRequired(entry, REQUIRED_LOG_KEYS, path, errors);
    if (!isDate(entry.date)) errors.push(`${path}.date: must be an ISO date`);
    if (!nonEmpty(entry.actor)) errors.push(`${path}.actor: must not be empty`);
    if (!LOG_ACTIONS.includes(entry.action)) {
      errors.push(`${path}.action: unknown value '${entry.action}'`);
    }
    if (!nonEmpty(entry.summary)) {
      errors.push(`${path}.summary: must not be empty`);
    }
    if (!Array.isArray(entry.refs)) {
      errors.push(`${path}.refs: must be a list`);
    } else {
      for (const ref of entry.refs) {
        if (!knownIds.has(ref)) {
          errors.push(`${path}.refs: unknown id '${ref}'`);
        }
      }
    }
  }
}

export function buildSummary(data: unknown): Summary {
  const root = isObj(data) ? data : {};
  const goals = arr(root.goals);
  const families = arr(root.families);
  const plans = arr(root.plans);
  const tasks = arr(root.tasks);
  const requirements = arr(root.requirements);
  const research = arr(root.research);
  const archive = arr(root.archive);
  const byStatus: Record<string, number> = Object.fromEntries(
    TASK_STATUSES.map((status) => [status, 0]),
  );
  const byPriority: Record<string, number> = Object.fromEntries(
    PRIORITIES.map((value) => [value, 0]),
  );
  const byHorizon: Record<string, number> = Object.fromEntries(
    HORIZONS.map((value) => [value, 0]),
  );
  const byFamily: Record<string, number> = {};
  const inFlight: string[] = [];
  for (const task of tasks) {
    if (!isObj(task)) continue;
    if (oneOf(TASK_STATUSES, task.status)) {
      byStatus[task.status]++;
      if (["in_progress", "blocked", "in_review"].includes(task.status)) {
        inFlight.push(String(task.id));
      }
    }
    if (oneOf(PRIORITIES, task.priority)) {
      byPriority[task.priority]++;
    }
    if (oneOf(HORIZONS, task.horizon)) {
      byHorizon[task.horizon]++;
    }
    if (typeof task.family === "string") {
      byFamily[task.family] = (byFamily[task.family] ?? 0) + 1;
    }
  }
  inFlight.sort();
  return {
    totals: {
      goals: goals.length,
      families: families.length,
      plans: plans.length,
      tasks: tasks.length,
      requirements: requirements.length,
      research: research.length,
      archive: archive.length,
      work_log: arr(root.work_log).length,
    },
    tasks_by_status: byStatus,
    tasks_by_priority: byPriority,
    tasks_by_horizon: byHorizon,
    tasks_by_family: byFamily,
    in_flight: inFlight,
  };
}

export function validateWorkObject(data: unknown): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isObj(data)) {
    return {
      valid: false,
      errors: ["WORK.yml: root must be a mapping"],
      warnings,
      summary: null,
      data: null,
    };
  }
  for (const key of Object.keys(data)) {
    if (!TOP_LEVEL_KEYS.includes(key)) {
      warnings.push(`WORK.yml: unknown top-level key '${key}'`);
    }
  }
  for (const key of TOP_LEVEL_KEYS) {
    if (!(key in data)) {
      errors.push(`WORK.yml: missing required top-level section '${key}'`);
    }
  }
  const goals = indexSection<Goal>(
    data,
    "goals",
    "goal",
    errors,
    warnings,
    GOAL_KEYS,
  );
  const families = indexSection<Family>(
    data,
    "families",
    "family",
    errors,
    warnings,
    FAMILY_KEYS,
  );
  const plans = indexSection<Plan>(
    data,
    "plans",
    "plan",
    errors,
    warnings,
    PLAN_KEYS,
  );
  const tasks = indexSection<Task>(
    data,
    "tasks",
    "task",
    errors,
    warnings,
    TASK_KEYS,
  );
  const requirements = indexSection<Requirement>(
    data,
    "requirements",
    "requirement",
    errors,
    warnings,
    REQUIREMENT_KEYS,
  );
  const research = indexSection<Research>(
    data,
    "research",
    "research",
    errors,
    warnings,
    RESEARCH_KEYS,
  );
  const archive = indexSection<ArchiveEntry>(
    data,
    "archive",
    "archive",
    errors,
    warnings,
    ARCHIVE_KEYS,
  );
  const logs = indexSection<LogEntry>(
    data,
    "work_log",
    "log",
    errors,
    warnings,
    LOG_KEYS,
  );

  validateWorkBlock(data.work, errors, warnings);
  validateRequirementItems(requirements.map, families.map, errors);
  const reqInfo = validateRequirements(
    data.requirement_profiles,
    requirements.map,
    errors,
  );
  validateGoals(goals.map, families.map, research.map, errors);
  validateFamilies(families.map, goals.map, tasks.map, errors);
  validatePlans(
    plans.map,
    goals.map,
    families.map,
    tasks.map,
    research.map,
    errors,
  );
  validateTasks(
    tasks.map,
    families.map,
    plans.map,
    requirements.map,
    research.map,
    archive.map,
    reqInfo.profiles,
    errors,
    warnings,
  );
  validateResearch(research.map, tasks.map, archive.map, errors);
  validateArchive(archive.map, families.map, tasks.map, research.map, errors);
  validateDiscovery(
    data.discovery,
    tasks.map,
    archive.map,
    research.map,
    errors,
  );

  const knownIds = new Set([
    ...goals.map.keys(),
    ...families.map.keys(),
    ...plans.map.keys(),
    ...tasks.map.keys(),
    ...requirements.map.keys(),
    ...research.map.keys(),
    ...archive.map.keys(),
  ]);
  validateWorkLog(logs.map, knownIds, errors);

  const usedRequirements = new Set(reqInfo.used);
  for (const task of tasks.map.values()) {
    for (const reqId of arr(task.requirements)) usedRequirements.add(reqId);
  }
  for (const id of requirements.map.keys()) {
    if (!usedRequirements.has(id)) {
      warnings.push(`requirements[${id}]: not used by any profile or task`);
    }
  }
  if (isObj(data.work)) {
    const workUpdated = data.work.updated;
    if (isDate(workUpdated)) {
      for (const entry of logs.map.values()) {
        if (isDate(entry.date) && entry.date > workUpdated) {
          warnings.push(
            `work.updated: '${workUpdated}' is earlier than work_log[${entry.id}] date '${entry.date}'`,
          );
        }
      }
    }
  }
  return {
    valid: errors.length === 0,
    errors,
    warnings,
    summary: buildSummary(data),
    data: data as unknown as WorkDocument,
  };
}

export function validateWorkText(text: string): ValidationResult {
  let data: unknown;
  try {
    data = parse(text);
  } catch (error) {
    return {
      valid: false,
      errors: [
        `YAML parse error: ${
          error instanceof Error ? error.message : String(error)
        }`,
      ],
      warnings: [],
      summary: null,
      data: null,
    };
  }
  return validateWorkObject(data);
}

export function validateWork(
  workPath: string | URL = DEFAULT_WORK_PATH,
): ValidationResult {
  let text: string;
  try {
    text = Deno.readTextFileSync(workPath);
  } catch (error) {
    return {
      valid: false,
      errors: [
        `Cannot read ${workPath}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      ],
      warnings: [],
      summary: null,
      data: null,
    };
  }
  return validateWorkText(text);
}

export function assertValidWork(
  workPath: string | URL = DEFAULT_WORK_PATH,
): ValidationResult {
  const result = validateWork(workPath);
  if (!result.valid) {
    throw new Error(
      `WORK.yml validation failed with ${result.errors.length} error(s):\n` +
        result.errors.map((error) => `  - ${error}`).join("\n"),
    );
  }
  return result;
}

function printHelp(): void {
  console.log(
    `Manage and inspect WORK.yml.

Usage:
  deno run -A tools/work.ts <command> [options]

Commands:
  validate              Validate WORK.yml (default)
  summary               Show totals and in-flight work
  current               View: in_progress, in_review, blocked tasks
  ready                 View: ready tasks for the current horizon
  next                  View: ready tasks for the next horizon
  future                View: proposed tasks
  blocked               View: blocked tasks
  completed             View: archived work
  research              View: open or active research
  list [options]        List tasks (--status --family --horizon --priority
                        --size --difficulty --owner)
  show <ID>             Print one entry by id
  search <text>         Search titles and bodies
  requirements <T-ID>   Show effective requirements and evidence for a task
  trace <ID>            Walk the line of effort for an id
  snapshots [--write]   Show expected discovery snapshots; --write updates
                        WORK.yml in place

Options:
  --json                Machine-readable JSON output
  --file <path>         Path to WORK.yml (default: repository root)
  --write               Update WORK.yml in place (snapshots command)
  --help                Show this help`,
  );
}

function resolvePath(value: string): string | URL {
  if (value.length === 0) return DEFAULT_WORK_PATH;
  if (value.startsWith("/") || /^[A-Za-z]:[\\/]/.test(value)) return value;
  return `${Deno.cwd()}/${value}`;
}

function taskLine(task: Task): string {
  return `${task.id}  ${task.status.padEnd(11)} ${task.priority} ${
    task.size.padEnd(2)
  } ${task.difficulty.padEnd(8)} ${
    task.horizon.padEnd(7)
  } ${task.family}  ${task.title}`;
}

function maps(data: WorkDocument): WorkMaps {
  const byId = <T extends { id: string }>(
    items: readonly T[] | undefined,
  ): Map<string, T> =>
    new Map<string, T>(
      arr(items).map((item): [string, T] => [item.id, item]),
    );
  return {
    goals: byId(data.goals),
    families: byId(data.families),
    plans: byId(data.plans),
    tasks: byId(data.tasks),
    requirements: byId(data.requirements),
    research: byId(data.research),
    archive: byId(data.archive),
    logs: byId(data.work_log),
  };
}

function viewsFor(data: WorkDocument, id: string): string[] {
  const m = maps(data);
  return arr(data.discovery?.views)
    .filter((view) =>
      (computeViewIds(view, m.tasks, m.archive, m.research) ?? []).includes(id)
    )
    .map((view) => view.id);
}

function viewData(
  data: WorkDocument,
  viewId: string,
): { view: DiscoveryView; ids: string[]; maps: WorkMaps } | null {
  const view = arr(data.discovery?.views).find((item) => item.id === viewId);
  if (!view) return null;
  const m = maps(data);
  const ids = computeViewIds(view, m.tasks, m.archive, m.research) ?? [];
  return { view, ids, maps: m };
}

function commandView(
  command: string,
  data: WorkDocument,
  json: boolean,
): number {
  const viewIds: Record<string, string> = {
    current: "current",
    ready: "ready_now",
    next: "next",
    future: "future",
    blocked: "blocked",
    completed: "completed",
    research: "research_open",
  };
  const result = viewData(data, viewIds[command]);
  if (!result) {
    console.error(`View for '${command}' is missing from WORK.yml`);
    return 1;
  }
  const entries = result.ids.map((id) =>
    result.maps.tasks.get(id) ?? result.maps.archive.get(id) ??
      result.maps.research.get(id)
  ).filter((entry): entry is Task | ArchiveEntry | Research =>
    entry !== undefined
  );
  if (json) {
    console.log(JSON.stringify({ view: result.view, entries }, null, 2));
    return 0;
  }
  console.log(
    `${result.view.name} (${entries.length}) - ${result.view.question}`,
  );
  if (entries.length === 0) {
    console.log("  (none)");
    return 0;
  }
  for (const entry of entries) {
    if ("priority" in entry) {
      console.log(`  ${taskLine(entry)}`);
    } else if ("closed" in entry) {
      console.log(
        `  ${entry.id}  ${
          String(entry.status).padEnd(10)
        } ${entry.closed}  ${entry.family}  ${entry.title}`,
      );
    } else {
      console.log(
        `  ${entry.id}  ${String(entry.status).padEnd(10)} ${entry.title}`,
      );
    }
  }
  return 0;
}

function commandSnapshots(
  data: WorkDocument,
  filePath: string | URL,
  json: boolean,
  write: boolean,
): number {
  const updates = computeSnapshots(data);
  let changed = false;
  if (write) {
    let text: string;
    try {
      text = Deno.readTextFileSync(filePath);
    } catch (error) {
      console.error(
        `ERROR: ${error instanceof Error ? error.message : String(error)}`,
      );
      return 1;
    }
    const result = updateSnapshotsText(text, data);
    if (result.errors.length > 0) {
      for (const error of result.errors) console.error(`ERROR: ${error}`);
      return 1;
    }
    if (result.text !== text) {
      try {
        Deno.writeTextFileSync(filePath, result.text);
      } catch (error) {
        console.error(
          `ERROR: ${error instanceof Error ? error.message : String(error)}`,
        );
        return 1;
      }
      changed = true;
    }
  }
  if (json) {
    console.log(JSON.stringify({ views: updates, changed }, null, 2));
    return 0;
  }
  for (const update of updates) {
    console.log(`${update.id}: ${JSON.stringify(update.snapshot)}`);
  }
  if (write) {
    console.log(
      changed
        ? `Updated discovery snapshots in ${filePath}.`
        : "Discovery snapshots are already up to date.",
    );
  }
  return 0;
}

const LIST_FIELDS = [
  "status",
  "family",
  "horizon",
  "priority",
  "size",
  "difficulty",
  "owner",
] as const;

function commandList(
  data: WorkDocument,
  flags: Record<string, string>,
  json: boolean,
): number {
  const unknown = Object.keys(flags).filter((key) =>
    !LIST_FIELDS.some((field) => field === key)
  );
  if (unknown.length) {
    console.error(`Unknown list option '--${unknown[0]}'`);
    return 2;
  }
  const tasks = arr(data.tasks).filter((task) =>
    LIST_FIELDS.every((key) => {
      const value = flags[key];
      if (!value) return true;
      return value.split(",").includes(task[key]);
    })
  ).sort((a, b) => a.id.localeCompare(b.id));
  if (json) {
    console.log(JSON.stringify(tasks, null, 2));
    return 0;
  }
  if (tasks.length === 0) {
    console.log("No matching tasks.");
    return 0;
  }
  for (const task of tasks) console.log(taskLine(task));
  return 0;
}

function archivedTaskEntry(
  data: WorkDocument,
  taskId: string,
): ArchiveEntry | undefined {
  return arr(data.archive).find((entry) => entry.task_ref === taskId);
}

function commandShow(data: WorkDocument, id: string): number {
  const m = maps(data);
  const entry = [
    ...m.goals.values(),
    ...m.families.values(),
    ...m.plans.values(),
    ...m.tasks.values(),
    ...m.requirements.values(),
    ...m.research.values(),
    ...m.archive.values(),
    ...m.logs.values(),
  ].find((item) => item.id === id) ?? archivedTaskEntry(data, id);
  if (!entry) {
    console.error(`Unknown id '${id}'`);
    return 1;
  }
  console.log(JSON.stringify(entry, null, 2));
  return 0;
}

function commandSearch(
  data: WorkDocument,
  query: string,
  json: boolean,
): number {
  const needle = query.toLowerCase();
  const sections: [string, unknown[]][] = [
    ["goal", arr(data.goals)],
    ["family", arr(data.families)],
    ["plan", arr(data.plans)],
    ["task", arr(data.tasks)],
    ["requirement", arr(data.requirements)],
    ["research", arr(data.research)],
    ["archive", arr(data.archive)],
  ];
  const matches: { id: string; kind: string; title: string }[] = [];
  for (const [kind, items] of sections) {
    for (const item of items) {
      if (!JSON.stringify(item).toLowerCase().includes(needle)) continue;
      if (!isObj(item)) continue;
      matches.push({
        id: String(item.id),
        kind,
        title: String(item.title ?? item.name ?? item.summary ?? ""),
      });
    }
  }
  matches.sort((a, b) => a.id.localeCompare(b.id));
  if (json) {
    console.log(JSON.stringify(matches, null, 2));
    return 0;
  }
  if (matches.length === 0) {
    console.log("No matches.");
    return 0;
  }
  for (const match of matches) {
    console.log(
      `${match.id.padEnd(8)} ${match.kind.padEnd(11)} ${match.title}`,
    );
  }
  return 0;
}

function commandRequirements(
  data: WorkDocument,
  taskId: string,
  json: boolean,
): number {
  const task = arr(data.tasks).find((item) => item.id === taskId);
  if (!task) {
    const archived = archivedTaskEntry(data, taskId);
    if (!archived) {
      console.error(`Unknown task '${taskId}'`);
      return 1;
    }
    if (json) {
      console.log(
        JSON.stringify(
          { task_id: taskId, archived_as: archived.id, archive: archived },
          null,
          2,
        ),
      );
    } else {
      console.log(
        `${taskId} is archived as ${archived.id}. Requirements are recorded on the archive entry.`,
      );
    }
    return 0;
  }
  const reqMap = new Map<string, Requirement>(
    arr(data.requirements).map((req): [string, Requirement] => [req.id, req]),
  );
  const ids = effectiveRequirements(task, data.requirement_profiles ?? {});
  const reqs = ids.map((id) => reqMap.get(id)).filter((
    req,
  ): req is Requirement => req !== undefined);
  if (json) {
    console.log(
      JSON.stringify(
        { task, profile: task.profile, requirements: reqs },
        null,
        2,
      ),
    );
    return 0;
  }
  console.log(`${task.id}  ${task.title}`);
  const extras = arr(task.requirements);
  console.log(
    `profile: ${task.profile}${extras.length ? ` + ${extras.join(", ")}` : ""}`,
  );
  console.log("requirements:");
  for (const req of reqs) {
    console.log(`  ${req.id} [${req.rule}] ${req.title}: ${req.statement}`);
  }
  console.log("acceptance:");
  for (const criterion of arr(task.acceptance_criteria)) {
    const note = criterion.evidence ? ` | ${criterion.evidence}` : "";
    console.log(
      `  ${criterion.id} [${criterion.status}] ${criterion.criterion}${note}`,
    );
  }
  console.log("verification:");
  if (!arr(task.verification).length) console.log("  (none)");
  for (const entry of arr(task.verification)) {
    const note = entry.result ? ` (${entry.result})` : "";
    console.log(
      `  [${entry.status}] ${entry.check}: ${entry.command} -> ${entry.expected}${note}`,
    );
  }
  return 0;
}

type NamedEntry = { id: string; title?: string; name?: string };

function entryTitle(item: NamedEntry): string {
  return item.title ?? item.name ?? "";
}

function commandTrace(
  data: WorkDocument,
  targetId: string,
  json: boolean,
): number {
  const m = maps(data);
  const profiles = data.requirement_profiles ?? {};
  const reqFor = (task: Task): Requirement[] =>
    effectiveRequirements(task, profiles).map((id) => m.requirements.get(id))
      .filter((req): req is Requirement => req !== undefined);
  const names = (items: (NamedEntry | undefined)[]): string[] =>
    items
      .filter((item): item is NamedEntry => item !== undefined)
      .map((item) => `${item.id} ${entryTitle(item)}`);
  const traceTasks = (items: (Task | undefined)[]): string[] =>
    items.filter((task): task is Task => task !== undefined).map(taskLine);
  type Trace = { kind: string; entry: AnyEntry; [key: string]: unknown };
  let trace: Trace | null = null;
  const goal = m.goals.get(targetId);
  const family = m.families.get(targetId);
  const plan = m.plans.get(targetId);
  const task = m.tasks.get(targetId);
  const research = m.research.get(targetId);
  const archived = m.archive.get(targetId) ??
    archivedTaskEntry(data, targetId);
  const requirement = m.requirements.get(targetId);
  if (goal) {
    const familyIds = arr(goal.family_ids);
    trace = {
      kind: "goal",
      entry: goal,
      families: names(familyIds.map((id) => m.families.get(id))),
      plans: names(
        [...m.plans.values()].filter((item) =>
          arr(item.family_ids).some((id) => familyIds.includes(id))
        ),
      ),
      tasks: [...m.tasks.values()]
        .filter((item) => familyIds.includes(item.family))
        .map(taskLine),
      research: names(
        arr(goal.research_ids).map((id) => m.research.get(id)),
      ),
      archive: names(
        [...m.archive.values()].filter((entry) =>
          arr(entry.goal_ids).includes(goal.id)
        ),
      ),
    };
  } else if (family) {
    trace = {
      kind: "family",
      entry: family,
      goals: names(arr(family.goal_ids).map((id) => m.goals.get(id))),
      plans: names(
        [...m.plans.values()].filter((item) =>
          arr(item.family_ids).includes(family.id)
        ),
      ),
      tasks: traceTasks(
        arr(family.task_ids).map((id) => m.tasks.get(id)),
      ),
      archive: names(
        [...m.archive.values()].filter((entry) => entry.family === family.id),
      ),
    };
  } else if (plan) {
    trace = {
      kind: "plan",
      entry: plan,
      goals: names(arr(plan.goal_ids).map((id) => m.goals.get(id))),
      families: names(arr(plan.family_ids).map((id) => m.families.get(id))),
      tasks: traceTasks(arr(plan.task_ids).map((id) => m.tasks.get(id))),
      research: names(
        arr(plan.research_ids).map((id) => m.research.get(id)),
      ),
    };
  } else if (task) {
    const taskFamily = m.families.get(task.family);
    trace = {
      kind: "task",
      entry: task,
      family: taskFamily ? `${taskFamily.id} ${taskFamily.name}` : null,
      goals: names(
        arr(taskFamily?.goal_ids).map((id) => m.goals.get(id)),
      ),
      plans: names(arr(task.plan_ids).map((id) => m.plans.get(id))),
      requirements: reqFor(task).map((req) => `${req.id} ${req.title}`),
      research: names(
        arr(task.research_ids).map((id) => m.research.get(id)),
      ),
      discovery: viewsFor(data, task.id),
      depends_on: arr(task.depends_on),
      blocks: arr(task.blocks),
    };
  } else if (research) {
    trace = {
      kind: "research",
      entry: research,
      tasks: names(
        arr(research.linked_task_ids).map((id) => m.tasks.get(id)),
      ),
      archive: names(
        arr(research.linked_archive_ids).map((id) => m.archive.get(id)),
      ),
    };
  } else if (archived) {
    const archiveFamily = m.families.get(archived.family);
    trace = {
      kind: "archive",
      entry: archived,
      family: archiveFamily
        ? `${archived.family} ${archiveFamily.name}`
        : archived.family,
      goals: names(arr(archived.goal_ids).map((id) => m.goals.get(id))),
      follow_ups: names(
        arr(archived.follow_up_task_ids).map((id) => m.tasks.get(id)),
      ),
      research: names(
        arr(archived.research_refs).map((id) => m.research.get(id)),
      ),
    };
  } else if (requirement) {
    trace = {
      kind: "requirement",
      entry: requirement,
      profiles: Object.entries(profiles).filter(([, ids]) =>
        arr(ids).includes(requirement.id)
      )
        .map(([name]) => name),
    };
  }
  if (!trace) {
    console.error(`Unknown id '${targetId}'`);
    return 1;
  }
  if (json) {
    console.log(JSON.stringify(trace, null, 2));
    return 0;
  }
  console.log(`${trace.kind} ${targetId}: ${entryTitle(trace.entry)}`);
  for (const [key, value] of Object.entries(trace)) {
    if (key === "kind" || key === "entry") continue;
    if (Array.isArray(value)) {
      console.log(`${key}:${value.length ? "" : " (none)"}`);
      for (const line of value) console.log(`  - ${line}`);
    } else if (value) {
      console.log(`${key}: ${value}`);
    }
  }
  return 0;
}

function main(): number {
  const rawArgs = Deno.args.slice();
  let json = false;
  let write = false;
  let filePath: string | URL = DEFAULT_WORK_PATH;
  const flags: Record<string, string> = {};
  const positional: string[] = [];
  for (let i = 0; i < rawArgs.length; i++) {
    const arg = rawArgs[i];
    if (arg === "--json") {
      json = true;
    } else if (arg === "--write") {
      write = true;
    } else if (arg === "--help" || arg === "-h") {
      printHelp();
      return 0;
    } else if (arg === "--file") {
      const value = rawArgs[++i];
      if (value === undefined) {
        console.error("Missing value for --file");
        return 2;
      }
      filePath = resolvePath(value);
    } else if (arg.startsWith("--")) {
      const value = rawArgs[++i];
      if (value === undefined || value.startsWith("--")) {
        console.error(`Missing value for ${arg}`);
        return 2;
      }
      flags[arg.slice(2)] = value;
    } else {
      positional.push(arg);
    }
  }
  const command = positional.shift() ?? "validate";
  if (command === "help") {
    printHelp();
    return 0;
  }
  const result = validateWork(filePath);
  if (command === "validate") {
    if (json) {
      console.log(
        JSON.stringify(
          {
            valid: result.valid,
            errors: result.errors,
            warnings: result.warnings,
            summary: result.summary,
          },
          null,
          2,
        ),
      );
    } else {
      for (const error of result.errors) console.error(`ERROR: ${error}`);
      for (const warning of result.warnings) {
        console.error(`WARN: ${warning}`);
      }
      const totals = result.summary?.totals;
      const detail = totals
        ? ` (${totals.tasks} tasks, ${totals.families} families, ${totals.research} research, ${totals.archive} archive)`
        : "";
      console.log(
        result.valid
          ? `WORK.yml is valid${detail}.`
          : `WORK.yml is invalid: ${result.errors.length} error(s).`,
      );
    }
    return result.valid ? 0 : 1;
  }
  if (command === "snapshots") {
    if (!result.data) {
      for (const error of result.errors) console.error(`ERROR: ${error}`);
      return 1;
    }
    return commandSnapshots(result.data, filePath, json, write);
  }
  if (!result.valid || !result.data) {
    for (const error of result.errors) console.error(`ERROR: ${error}`);
    console.error("Fix WORK.yml validation errors before running queries.");
    return 1;
  }
  const data = result.data;
  if (
    ["current", "ready", "next", "future", "blocked", "completed", "research"]
      .includes(command)
  ) {
    return commandView(command, data, json);
  }
  if (command === "summary") {
    if (json) {
      console.log(JSON.stringify(result.summary, null, 2));
      return 0;
    }
    const s = result.summary;
    if (!s) {
      console.error("WORK.yml summary is unavailable.");
      return 1;
    }
    console.log(`goals: ${s.totals.goals}`);
    console.log(`families: ${s.totals.families}`);
    console.log(`plans: ${s.totals.plans}`);
    console.log(`tasks: ${s.totals.tasks}`);
    console.log(
      `  by status: ${
        Object.entries(s.tasks_by_status).map(([k, v]) => `${k}=${v}`).join(
          ", ",
        )
      }`,
    );
    console.log(
      `  by horizon: ${
        Object.entries(s.tasks_by_horizon).map(([k, v]) => `${k}=${v}`).join(
          ", ",
        )
      }`,
    );
    console.log(
      `  by priority: ${
        Object.entries(s.tasks_by_priority).map(([k, v]) => `${k}=${v}`).join(
          ", ",
        )
      }`,
    );
    console.log(
      `  in flight: ${s.in_flight.length ? s.in_flight.join(", ") : "(none)"}`,
    );
    console.log(`research: ${s.totals.research}`);
    console.log(`archive: ${s.totals.archive}`);
    console.log(`requirements: ${s.totals.requirements}`);
    console.log(`work log: ${s.totals.work_log}`);
    return 0;
  }
  if (command === "list") return commandList(data, flags, json);
  if (command === "show") {
    if (!positional[0]) {
      console.error("Usage: tools/work.ts show <ID>");
      return 2;
    }
    return commandShow(data, positional[0]);
  }
  if (command === "search") {
    if (!positional.length) {
      console.error("Usage: tools/work.ts search <text>");
      return 2;
    }
    return commandSearch(data, positional.join(" "), json);
  }
  if (command === "requirements") {
    if (!positional[0]) {
      console.error("Usage: tools/work.ts requirements <T-ID>");
      return 2;
    }
    return commandRequirements(data, positional[0], json);
  }
  if (command === "trace") {
    if (!positional[0]) {
      console.error("Usage: tools/work.ts trace <ID>");
      return 2;
    }
    return commandTrace(data, positional[0], json);
  }
  console.error(`Unknown command '${command}'. Run with --help for usage.`);
  return 2;
}

if (import.meta.main) {
  Deno.exit(main());
}

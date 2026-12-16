// Memory v2 tag schemas, unified Schedule routines, and A/B telemetry contracts shared across sidecar and frontend.
import type { PermissionMode } from "./models";

export type TagDimensionFormat = "text" | "slug" | "date" | "fuzzy_date" | "enum" | "path";

export interface TagDimensionSchema {
  name: string;
  format: TagDimensionFormat;
  description: string;
  official?: boolean;
  values?: string[];
  multi?: boolean;
}

export interface TagVocabularyEntry {
  dimension: string;
  format: TagDimensionFormat;
  description: string;
  official?: boolean;
  values: { value: string; count: number }[];
}

export interface MemoryStats {
  memoryId: string;
  impressions: number;
  opens: number;
  lastExposedAt: number;
  lastOpenedAt: number;
}

export interface MemoryGovernanceEvent {
  id: number;
  memoryId: string;
  locator: string;
  action: "updated" | "merged" | "split" | "deleted" | "journal_updated";
  targetId: string | null;
  summary: string;
  createdAt: number;
}

export type RoutineKind = "journal" | "governance" | "custom";

export type RoutineSchedule =
  | { mode: "interval"; everyMinutes: number }
  | { mode: "daily"; hour: number; minute: number }
  | { mode: "weekly"; days: number[]; hour: number; minute: number }
  | { mode: "monthly"; day: number; hour: number; minute: number }
  | { mode: "once"; at: number }
  | { mode: "cron"; expr: string };

export type RoutinePausedReason = "consecutive_failures" | "target_session_deleted" | "completed_once" | "missed_once";

export interface RoutineInfo {
  id: string;
  name: string;
  kind: RoutineKind;
  system: boolean;
  enabled: boolean;
  sessionId: string;
  targetSessionId: string | null;
  prompt: string;
  cwd: string;
  model: string;
  permissionMode: PermissionMode;
  notify: boolean;
  schedule: RoutineSchedule;
  state: Record<string, unknown>;
  consecutiveFailures: number;
  pausedReason: RoutinePausedReason | null;
  unread: boolean;
  lastRunAt: number | null;
  nextRunAt: number | null;
  lastRun?: RoutineRunInfo | null;
  running?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface CreateRoutineInput {
  name: string;
  prompt: string;
  schedule: RoutineSchedule;
  notify?: boolean;
  cwd?: string;
  model?: string;
  permissionMode?: PermissionMode;
  targetSessionId?: string | null;
  enabled?: boolean;
}

export interface UpdateRoutinePatch {
  name?: string;
  prompt?: string;
  schedule?: RoutineSchedule;
  notify?: boolean;
  cwd?: string;
  model?: string;
  permissionMode?: PermissionMode;
  targetSessionId?: string | null;
  enabled?: boolean;
}

export interface RoutineRunInfo {
  id: string;
  routineId: string;
  sessionId: string | null;
  trigger: "scheduled" | "manual" | "chat";
  status: "running" | "succeeded" | "skipped" | "failed";
  skippedReason: string | null;
  startedAt: number;
  finishedAt: number | null;
  durationMs: number | null;
  inputSummary: string | null;
  outputSummary: string | null;
  stats: Record<string, unknown>;
  usageInput: number;
  usageOutput: number;
  usageCacheRead: number;
  usageCost: number;
  error: string | null;
  unread: boolean;
}

export interface MemoryMetricsSummary {
  days: number;
  turns: {
    total: number;
    withRecall: number;
    adoptionRate: number;
    avgRecallMs: number;
    avgToolCalls: number;
    avgCost: number;
    cacheReadRatio: number;
  };
  recallChannels: {
    channel: string;
    impressions: number;
    opens: number;
    ctr: number;
  }[];
  search: {
    memorySearches: number;
    sessionSearches: number;
    avgMemorySearchMs: number;
    avgSessionSearchMs: number;
    fallbackCount: number;
  };
  writes: {
    total: number;
    byCaller: Record<string, number>;
    validationErrors: number;
    topErrors: { reason: string; count: number }[];
  };
  routines: {
    totalRuns: number;
    succeeded: number;
    skipped: number;
    failed: number;
    totalCost: number;
  };
  corpus: {
    total: number;
    byKind: Record<string, number>;
    dormantCount: number;
    avgContentChars: number;
  };
}

// Memory v2 tag schemas, routines, and A/B telemetry contracts shared across sidecar and frontend.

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

export type RoutineKind = "journal" | "governance";

export interface RoutineInfo {
  id: string;
  name: string;
  kind: RoutineKind;
  enabled: boolean;
  sessionId: string;
  schedule: Record<string, unknown>;
  state: Record<string, unknown>;
  lastRunAt: number | null;
  nextRunAt: number | null;
  lastRun?: RoutineRunInfo | null;
  running?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface RoutineRunInfo {
  id: string;
  routineId: string;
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

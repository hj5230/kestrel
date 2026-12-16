// Typed extensions operation contracts at the sidecar boundary.
import type {
  AppSettings,
  CreateRoutineInput,
  McpServerConfig,
  McpServerStatus,
  MemoryEntry,
  MemoryMetricsSummary,
  MemoryStatus,
  MemorySummary,
  RoutineInfo,
  RoutineRunInfo,
  SkillInfo,
  SlashCommandInfo,
  TagDimensionSchema,
  TagVocabularyEntry,
  UpdateRoutinePatch,
} from "@shared/protocol"
import { wire, empty } from "./wire"

type Id = { id: string }
type MemoryInput = Pick<MemoryEntry, "name" | "kind" | "description" | "content"> & {
  topic?: string
  title?: string
  type?: MemoryEntry["kind"]
  tags?: string[]
  when?: string
  aliases?: string[]
}

export const extensionsQueries = {
  "skills.list": wire<{ cwd: string }, SkillInfo[]>("skills.list"),
  "commands.list": wire<{ cwd: string }, SlashCommandInfo[]>("commands.list"),
  "memory.status": empty<MemoryStatus>("memory.status"),
  "memory.list": empty<MemorySummary[]>("memory.list"),
  "memory.get": wire<Id, MemoryEntry>("memory.get"),
  "memory.metrics": wire<{ days?: number }, MemoryMetricsSummary>("memory.metrics"),
  "memory.tags": empty<{ schema: TagDimensionSchema[]; vocabulary: TagVocabularyEntry[] }>("memory.tags"),
  "routines.list": empty<RoutineInfo[]>("routines.list"),
  "routines.runs": wire<{ id: string; limit?: number }, RoutineRunInfo[]>("routines.runs"),
  "mcp.list": empty<{ configs: McpServerConfig[]; statuses: McpServerStatus[] }>("mcp.list"),
}

export const extensionsCommands = {
  "mcp.upsert": wire<McpServerConfig, McpServerConfig>("mcp.upsert"),
  "mcp.delete": wire<Id, true>("mcp.delete"),
  "mcp.restart": wire<Id, true>("mcp.restart"),
  "mcp.import": wire<{ json: string }, number>("mcp.import"),
  "memory.test": wire<{ embedding: AppSettings["memoryEmbedding"]; reranker: AppSettings["memoryReranker"] }, true>("memory.test"),
  "memory.rebuild": empty<MemoryStatus>("memory.rebuild"),
  "memory.retry": empty<true>("memory.retry"),
  "memory.save": wire<{ input: MemoryInput; from?: string; revision?: string }, MemoryEntry>("memory.save"),
  "memory.delete": wire<Id, true>("memory.delete"),
  "routines.create": wire<CreateRoutineInput, RoutineInfo>("routines.create"),
  "routines.update": wire<{ id: string; patch: UpdateRoutinePatch }, RoutineInfo>("routines.update"),
  "routines.delete": wire<Id, true>("routines.delete"),
  "routines.markRead": wire<{ id?: string }, true>("routines.markRead"),
  "routines.runNow": wire<Id, true>("routines.runNow"),
}

// Application topics carry transport notifications and UI intents, not durable UI state.
import type { SequencedServerEvent } from "@shared/protocol"
import { logger } from "../log"
import { createBus } from "./bus"
import type { OperationEvent } from "./registry"

export interface AppTopics {
  "sidebar.toggleRequested": undefined
  "operation.lifecycle": OperationEvent
  "backend.event": SequencedServerEvent
  "backend.connected": boolean
  "backend.revoked": undefined
}

export const appEvents = createBus<AppTopics>(topic => logger("events").warn("application subscriber failed", { topic }))

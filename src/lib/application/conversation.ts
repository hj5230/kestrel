// Typed conversation operation contracts at the sidecar boundary.
import type { ApprovalDecision, CancelledQueuedMessage, ContextBreakdown, ImageBlock, FileAttachment, FilePreview, MergeJob, QuestionAnswer, SearchHit, SessionDetail, SessionInfo } from "@shared/protocol"
import { wire, empty } from "./wire"

type Id = { id: string }
type SessionId = { sessionId: string }
type MessageInput = { text: string; images?: ImageBlock[]; files?: FileAttachment[] }

export const conversationQueries = {
  "sessions.list": wire<{ archived?: boolean }, SessionInfo[]>("sessions.list"),
  "sessions.get": wire<Id, SessionDetail>("sessions.get"),
  "sessions.mergeJobs": empty<MergeJob[]>("sessions.mergeJobs"),
  "sessions.export": wire<Id, string>("sessions.export"),
  "sessions.jsonl": wire<Id, string>("sessions.jsonl"),
  "sessions.contextBreakdown": wire<Id, ContextBreakdown>("sessions.contextBreakdown"),
  "sessions.search": wire<{ query: string; limit?: number }, SearchHit[]>("sessions.search"),
  "sessions.file": wire<{ id: string; seq?: number; index?: number; name?: string }, FilePreview | null>("sessions.file"),
}

export const conversationCommands = {
  "sessions.create": wire<Partial<SessionInfo>, SessionInfo>("sessions.create"),
  "sessions.update": wire<Id & { patch: Partial<SessionInfo> }, SessionInfo>("sessions.update"),
  "sessions.delete": wire<Id, true>("sessions.delete"),
  "sessions.fork": wire<Id & { seq?: number }, SessionInfo>("sessions.fork"),
  "sessions.detach": wire<Id, SessionInfo>("sessions.detach"),
  "sessions.merge": wire<Id & { into: string; instructions?: string }, MergeJob>("sessions.merge"),
  "chat.send": wire<SessionId & MessageInput & { mode?: "auto" | "steer" | "followUp"; clientMsgId?: string }, true>("chat.send"),
  "chat.edit": wire<SessionId & MessageInput & { seq: number }, true>("chat.edit"),
  "chat.abort": wire<SessionId, true>("chat.abort"),
  "chat.retry": wire<SessionId, true>("chat.retry"),
  "chat.compact": wire<SessionId & { instructions?: string }, true>("chat.compact"),
  "chat.sendQueued": wire<SessionId & Id, boolean>("chat.sendQueued"),
  "chat.promoteQueued": wire<SessionId & Id, boolean>("chat.promoteQueued"),
  "chat.interruptQueued": wire<SessionId & Id, boolean>("chat.interruptQueued"),
  "chat.cancelQueued": wire<SessionId & Id, CancelledQueuedMessage | null>("chat.cancelQueued"),
  "approvals.respond": wire<Id & { decision: ApprovalDecision; reason?: string; pattern?: string }, true>("approvals.respond"),
  "questions.respond": wire<Id & { answers: QuestionAnswer[] | null }, true>("questions.respond"),
}

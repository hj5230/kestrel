// Submit a draft and mutate session properties with 0ms optimistic UI feedback and clean rollback on failure.
import type { FileAttachment, SessionInfo, StoredMessage } from "@shared/protocol"
import { stageAttachments, type StagedFile } from "../api"
import { details, draftKeyForHost, openSession, patchDetail, persistCurrentMacCache, route, seedDetail, sessions, upsertSession } from "../store"
import { conversationCommands as actions } from "./conversation"

type Draft = { text: string; images: { data: string; mimeType: string }[]; files: StagedFile[] }

let nextOptimisticSeq = -1

function buildOptimisticPrompt(tempSeq: number, { text, images, files }: Draft): StoredMessage {
  const blocks = images.length
    ? [{ type: "text" as const, text }, ...images.map(({ data, mimeType }) => ({ type: "image" as const, data, mimeType }))]
    : text
  const staged: FileAttachment[] = files.map(
    (f) => f.stored ?? { name: f.name, path: f.path ?? f.name, mimeType: f.file?.type || "application/octet-stream", size: f.size ?? f.file?.size ?? 0 },
  )
  return {
    seq: tempSeq,
    message: {
      role: "user",
      content: blocks,
      timestamp: Date.now(),
      ...(staged.length ? { files: staged } : {}),
    },
  }
}

export async function sendDraft({ sessionId, text, images, files, seq, mode }: Draft & { sessionId: string; seq?: number; mode?: "steer" | "followUp" }) {
  const cur = details.get(sessionId)?.peek()
  const isIdlePrompt =
    seq === undefined &&
    !mode &&
    !!cur &&
    cur.session.status !== "running" &&
    cur.session.status !== "waiting" &&
    !cur.compacting

  let tempSeq: number | null = null
  const prevSession = cur?.session
  const prevPhase = cur?.phase ?? null

  if (isIdlePrompt && cur) {
    tempSeq = nextOptimisticSeq--
    const now = Date.now()
    const optimistic = buildOptimisticPrompt(tempSeq, { text, images, files })
    const runningSession: SessionInfo = { ...cur.session, status: "running", updatedAt: now, lastUserAt: now, suggestions: [] }
    upsertSession(runningSession)
    patchDetail(sessionId, (d) => ({
      ...d,
      session: runningSession,
      phase: d.phase ?? "preparing",
      suggestions: [],
      messages: [...d.messages, optimistic],
    }))
  }

  try {
    const input = {
      sessionId,
      text,
      images: images.map(({ data, mimeType }) => ({ type: "image" as const, data, mimeType })),
      files: await stageAttachments(sessionId, files),
    }
    return await (seq === undefined
      ? actions["chat.send"]({ ...input, mode, clientMsgId: crypto.randomUUID() })
      : actions["chat.edit"]({ ...input, seq }))
  } catch (e) {
    if (tempSeq !== null) {
      if (prevSession) upsertSession(prevSession)
      patchDetail(sessionId, (d) => {
        const remaining = d.messages.filter((m) => m.seq !== tempSeq)
        const stillIdle = remaining.length === (cur?.messages.length ?? 0)
        return {
          ...d,
          session: stillIdle && prevSession ? prevSession : d.session,
          phase: stillIdle ? prevPhase : d.phase,
          messages: remaining,
        }
      })
    }
    throw e
  }
}

export async function startSession(input: Partial<SessionInfo>, draft: Draft) {
  const session = await actions["sessions.create"](input)
  upsertSession(session)
  seedDetail(session)
  const sending = sendDraft({ ...draft, sessionId: session.id })
  // Navigate right after sendDraft synchronously seeds the optimistic prompt, before attachment upload / chat.send RTT.
  openSession(session.id)
  try {
    await sending
  } catch (e) {
    if (draft.text) {
      try {
        localStorage.setItem(`kestrel-draft:${draftKeyForHost("home")}`, draft.text)
      } catch {}
    }
    details.delete(session.id)
    sessions.value = sessions.value.filter((s) => s.id !== session.id)
    if (route.value.name === "chat" && route.value.sessionId === session.id) {
      route.value = { name: "home" }
    }
    void actions["sessions.delete"]({ id: session.id }).catch(() => {})
    throw e
  }
}

export async function updateSessionOptimistic({ id, patch }: { id: string; patch: Partial<SessionInfo> }) {
  // Server expands & validates `cwd`; every other field can be applied in 0ms and rolled back on error.
  if ("cwd" in patch) {
    const updated = await actions["sessions.update"]({ id, patch })
    upsertSession(updated)
    patchDetail(id, (d) => ({ ...d, session: updated }))
    return updated
  }
  const prevListSession = sessions.value.find((s) => s.id === id)
  const prevDetailSession = details.get(id)?.peek()?.session
  const base = prevDetailSession ?? prevListSession
  if (base) {
    const optimistic: SessionInfo = { ...base, ...patch, updatedAt: "pinned" in patch || "archived" in patch ? base.updatedAt : Date.now() }
    upsertSession(optimistic)
    patchDetail(id, (d) => ({ ...d, session: optimistic }))
  }
  try {
    const updated = await actions["sessions.update"]({ id, patch })
    upsertSession(updated)
    patchDetail(id, (d) => ({ ...d, session: updated }))
    persistCurrentMacCache()
    return updated
  } catch (e) {
    if (prevListSession) upsertSession(prevListSession)
    else if (patch.archived === false) sessions.value = sessions.value.filter((s) => s.id !== id)
    if (prevDetailSession) patchDetail(id, (d) => ({ ...d, session: prevDetailSession }))
    throw e
  }
}

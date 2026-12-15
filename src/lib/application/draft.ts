// Submit a draft as one application operation, leaving editor state and recovery to the composer.
import type { SessionInfo } from "@shared/protocol"
import { stageAttachments, type StagedFile } from "../api"
import { details, openSession, seedDetail } from "../store"
import { conversationCommands as actions } from "./conversation"

type Draft = { text: string; images: { data: string; mimeType: string }[]; files: StagedFile[] }

export async function sendDraft({ sessionId, text, images, files, seq, mode }: Draft & { sessionId: string; seq?: number; mode?: "followUp" }) {
  const input = {
    sessionId, text,
    images: images.map(({ data, mimeType }) => ({ type: "image" as const, data, mimeType })),
    files: await stageAttachments(sessionId, files),
  }
  return seq === undefined
    ? actions["chat.send"]({ ...input, mode, clientMsgId: crypto.randomUUID() })
    : actions["chat.edit"]({ ...input, seq })
}

export async function startSession(input: Partial<SessionInfo>, draft: Draft) {
  const session = await actions["sessions.create"](input)
  seedDetail(session)
  try {
    await sendDraft({ ...draft, sessionId: session.id })
  } catch (e) {
    details.delete(session.id)
    await actions["sessions.delete"]({ id: session.id }).catch(() => {})
    throw e
  }
  openSession(session.id)
}

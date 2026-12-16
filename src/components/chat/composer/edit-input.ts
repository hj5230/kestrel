// Editing starts with the stored payload, not the rendered Markdown or a second file upload.
import type { UserMsg } from "../../../../shared/protocol"

export type EditInput = ReturnType<typeof editInput>

export function editInput(seq: number, text: string, msg: UserMsg, imageLabel: string, nonce: number) {
  const images = typeof msg.content === "string" ? [] : msg.content.flatMap(block =>
    block.type === "image" && block.data ? [{ data: block.data, mimeType: block.mimeType, name: imageLabel }] : [])
  const files = (msg.files ?? []).map(stored => ({ name: stored.name, size: stored.size, stored }))
  return { seq, nonce, text, images, files }
}

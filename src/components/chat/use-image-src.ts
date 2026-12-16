// The source of a stored picture: inline when the message carries it, otherwise fetched from the Mac when shown.
import { createContext } from "preact"
import { useContext, useEffect, useState } from "preact/hooks"
import { Events, invoke } from "@/lib/application"

/** The session whose transcript is being drawn, so a picture can be fetched from it. */
export const ImageSessionContext = createContext<string | null>(null)

type Block = { data?: string; mimeType: string; omitted?: boolean }

export function useImageSrc(block: Block | undefined, ref: { seq?: number; toolCallId?: string; index: number }): string | null {
  const sessionId = useContext(ImageSessionContext)
  const inline = block?.data ? `data:${block.mimeType};base64,${block.data}` : null
  const [fetched, setFetched] = useState<string | null>(null)
  const wanted = !inline && !!block?.omitted && !!sessionId
  useEffect(() => {
    if (!wanted) return
    let alive = true
    invoke(Events["sessions.image"], { sessionId: sessionId!, seq: ref.seq, toolCallId: ref.toolCallId, index: ref.index })
      .then((img) => alive && img?.data && setFetched(`data:${img.mimeType};base64,${img.data}`))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [wanted, sessionId, ref.seq, ref.toolCallId, ref.index])
  return inline ?? fetched
}

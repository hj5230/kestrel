// Content that opens and closes by height, like the ai-elements Trace. It is in the DOM only while open (and for
// the closing animation): a long transcript has hundreds of folded steps and the sidebar hundreds of sessions in
// folded groups, and keeping them all mounted made every style recalculation, and so scrolling, slower.
import type { ComponentChildren } from "preact"
import { useEffect, useState } from "preact/hooks"

/** A little longer than the .fold transition in motion.css. */
const CLOSE_MS = 240

export function Fold({ open, children, className }: { open: boolean; children: ComponentChildren; className?: string }) {
  const [mounted, setMounted] = useState(open)
  // Open from the start: no animation. Opened later: mount at 0fr, then expand on the next frame.
  const [expanded, setExpanded] = useState(open)
  useEffect(() => {
    if (open) {
      setMounted(true)
      const id = requestAnimationFrame(() => requestAnimationFrame(() => setExpanded(true)))
      return () => cancelAnimationFrame(id)
    }
    setExpanded(false)
    const id = setTimeout(() => setMounted(false), CLOSE_MS)
    return () => clearTimeout(id)
  }, [open])
  if (!mounted) return null
  return (
    <div className="fold" data-closed={expanded ? undefined : ""} inert={!open}>
      <div className={className}>{children}</div>
    </div>
  )
}

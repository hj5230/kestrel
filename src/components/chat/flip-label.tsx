// Rolling vertical flip-up transition for single-line status labels (process group & standalone phase).
import { useEffect, useState } from "preact/hooks"
import { cn } from "@/lib/utils"

export function FlipLabel({ text, className }: { text: string; className?: string }) {
  const [state, setState] = useState<{ curr: string; prev: string | null; rev: number }>({ curr: text, prev: null, rev: 0 })

  useEffect(() => {
    if (text === state.curr) return
    setState((s) => ({ curr: text, prev: s.curr, rev: s.rev + 1 }))
  }, [text])

  useEffect(() => {
    if (state.prev === null) return
    const timer = setTimeout(() => setState((s) => (s.prev !== null ? { ...s, prev: null } : s)), 260)
    return () => clearTimeout(timer)
  }, [state.rev])

  return (
    <span className="relative min-w-0 overflow-hidden">
      {state.prev !== null && (
        <span
          key={`out-${state.rev}`}
          aria-hidden="true"
          className={cn("flip-up-out pointer-events-none absolute inset-x-0 top-0 block truncate", className)}
        >
          {state.prev}
        </span>
      )}
      <span
        key={`in-${state.rev}`}
        className={cn("block truncate", state.rev > 0 && "flip-up-in", className)}
      >
        {state.curr}
      </span>
    </span>
  )
}

// Settings > Shortcuts: every action in the shortcut table with its keys. Click one and press new keys to change it;
// Esc cancels, Delete or Backspace turns it off. Only changed shortcuts are saved, in settings.shortcuts.
import { useEffect, useState } from "preact/hooks"
import { RotateCcwIcon } from "lucide-react"
import type { AppSettings } from "@shared/protocol"
import { Button } from "@/components/ui/button"
import { Panel, Row, Section } from "@/components/settings/layout"
import { t } from "@/lib/i18n"
import { isDesktopApp } from "@/lib/platform"
import { bindable, formatKeys, keysFor, keysOf, SHORTCUTS } from "@/lib/shortcuts"
import { cn } from "@/lib/utils"
import { save } from "./fields"

export function Shortcuts({ s }: { s: AppSettings }) {
  const [recording, setRecording] = useState<string | null>(null)
  const [error, setError] = useState<{ id: string; text: string } | null>(null)
  const shown = SHORTCUTS.filter((x) => isDesktopApp || !x.desktopOnly)

  const set = (id: string, keys: string | null) => {
    const next = { ...s.shortcuts }
    const fallback = SHORTCUTS.find((x) => x.id === id)!.keys
    if (keys === null || keys === fallback) delete next[id]
    else next[id] = keys
    save({ shortcuts: next })
  }

  useEffect(() => {
    if (!recording) return
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === "Escape") return setRecording(null)
      if (e.key === "Backspace" || e.key === "Delete") {
        set(recording, "")
        return setRecording(null)
      }
      const keys = keysOf(e)
      if (!keys) return
      if (!bindable(keys)) return setError({ id: recording, text: t("shortcuts.needsModifier") })
      const taken = shown.find((x) => x.id !== recording && keysFor(x.id, s) === keys)
      if (taken) return setError({ id: recording, text: t("shortcuts.conflict", { action: t(taken.label) }) })
      set(recording, keys)
      setRecording(null)
    }
    // Capture, so the shortcut being recorded doesn't also run.
    window.addEventListener("keydown", onKey, true)
    return () => window.removeEventListener("keydown", onKey, true)
  }, [recording, s.shortcuts])

  useEffect(() => setError(null), [recording])

  return (
    <Section
      title={t("shortcuts.title")}
      desc={t("shortcuts.desc")}
      action={
        Object.keys(s.shortcuts).length > 0 && (
          <Button variant="outline" size="sm" onClick={() => save({ shortcuts: {} })}>
            <RotateCcwIcon />
            {t("shortcuts.resetAll")}
          </Button>
        )
      }
    >
      <Panel>
        {shown.map((x) => {
          const keys = keysFor(x.id, s)
          const changed = x.id in s.shortcuts
          const active = recording === x.id
          return (
            <Row key={x.id} label={t(x.label)} desc={error?.id === x.id ? <span className="text-destructive">{error.text}</span> : undefined}>
              {changed && (
                <Button variant="ghost" size="icon-sm" aria-label={t("shortcuts.reset")} title={t("shortcuts.reset")} onClick={() => set(x.id, null)}>
                  <RotateCcwIcon />
                </Button>
              )}
              <button
                type="button"
                aria-pressed={active}
                onClick={() => setRecording(active ? null : x.id)}
                onBlur={() => active && setRecording(null)}
                className={cn(
                  "min-w-28 rounded-md border px-2.5 py-1 text-center font-mono text-xs transition-colors",
                  active ? "border-ring bg-muted text-foreground ring-2 ring-ring/30" : "bg-card hover:bg-muted",
                  !keys && !active && "text-muted-foreground",
                )}
              >
                {active ? t("shortcuts.record") : keys ? formatKeys(keys) : t("shortcuts.none")}
              </button>
            </Row>
          )
        })}
      </Panel>
    </Section>
  )
}

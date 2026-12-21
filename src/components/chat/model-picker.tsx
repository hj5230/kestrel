// Choosing the model and its reasoning effort: the searchable model list, and the toolbar control that shows both.
import { Events, invoke } from "@/lib/application"
import { useLayoutEffect, useRef, useState } from "preact/hooks"
import { Settings2Icon } from "lucide-react"
import { TriggerChevron, triggerClass } from "./picker-trigger"
import { PREFERRED_EFFORTS, resolveThinking } from "@shared/effort"
import type { ThinkingLevel } from "@shared/protocol"
import { Button } from "@/components/ui/button"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from "@/components/ui/command"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { ModelMeta } from "@/components/model-meta"
import { enabledModels, findModel, providers } from "@/lib/application/state"
import { cn } from "@/lib/utils"
import { t, type MessageKey } from "@/lib/i18n"
import { Panel, blurOnScroll } from "./pickers"

const modelItemValue = (providerName: string, providerId: string, modelName: string, modelId: string) =>
  `${providerName} ${modelName} ${modelId} ${providerId}`.trim()

function ensureModelVisible(listEl: HTMLElement | null) {
  if (!listEl) return
  const checked = listEl.querySelector<HTMLElement>('[data-checked="true"]')
  if (!checked) return
  const lr = listEl.getBoundingClientRect()
  const ir = checked.getBoundingClientRect()
  if (lr.height <= 0) return
  if (ir.top < lr.top + 6 || ir.bottom > lr.bottom - 6) {
    listEl.scrollTop += ir.top + ir.height / 2 - (lr.top + lr.height / 2)
  }
}

function ensureEffortVisible(stripEl: HTMLElement | null, smooth = false) {
  if (!stripEl) return
  const active = stripEl.querySelector<HTMLElement>('[data-effort-selected="true"]')
  if (!active) return
  const sr = stripEl.getBoundingClientRect()
  const ar = active.getBoundingClientRect()
  if (sr.width <= 0) return
  if (ar.left < sr.left + 12 || ar.right > sr.right - 12) {
    const target = stripEl.scrollLeft + (ar.left + ar.width / 2) - (sr.left + sr.width / 2)
    if (smooth && typeof stripEl.scrollTo === "function") stripEl.scrollTo({ left: target, behavior: "smooth" })
    else stripEl.scrollLeft = target
  }
}

/** `onChange("", "")` means "manage providers & models"; `manage={false}` leaves that row to the caller. */
export function ModelList({
  providerId,
  modelId,
  onChange,
  manage = true,
}: {
  providerId: string
  modelId: string
  onChange: (providerId: string, modelId: string) => void
  manage?: boolean
}) {
  const listRef = useRef<HTMLDivElement>(null)
  const groups = providers.value
    .filter((p) => p.enabled)
    .map((p) => ({ p, models: enabledModels.value.filter((m) => m.providerId === p.id) }))
    .filter((g) => g.models.length)

  let checkedValue: string | undefined
  for (const { p, models } of groups) {
    for (const m of models) {
      if (m.providerId === providerId && m.id === modelId) {
        checkedValue = modelItemValue(p.name, p.id, m.name, m.id)
      }
    }
  }

  useLayoutEffect(() => {
    ensureModelVisible(listRef.current)
    const raf = requestAnimationFrame(() => ensureModelVisible(listRef.current))
    return () => cancelAnimationFrame(raf)
  }, [])

  return (
    <Command defaultValue={checkedValue}>
      <CommandInput placeholder={t("picker.searchModels")} />
      <CommandList ref={listRef} className="max-h-80" onTouchMove={blurOnScroll}>
        <CommandEmpty>{t("picker.noModels")}</CommandEmpty>
        {groups.map(({ p, models }) => (
          <CommandGroup key={p.id} heading={p.name}>
            {models.map((m) => (
              // The kit draws the check (right edge, centred) from data-checked; the id stays searchable.
              <CommandItem
                key={m.id}
                value={modelItemValue(p.name, p.id, m.name, m.id)}
                data-checked={m.providerId === providerId && m.id === modelId}
                onSelect={() => onChange(m.providerId, m.id)}
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate">{m.name}</div>
                  <ModelMeta m={m} />
                </div>
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
        {manage && (
          <>
            <CommandSeparator />
            <CommandGroup>
              <CommandItem onSelect={() => onChange("", "")}>
                <Settings2Icon />
                {t("picker.manage")}
              </CommandItem>
            </CommandGroup>
          </>
        )}
      </CommandList>
    </Command>
  )
}

export function ModelPicker({
  providerId,
  modelId,
  onChange,
  field,
}: {
  providerId: string
  modelId: string
  onChange: (providerId: string, modelId: string) => void
  /** Draw the trigger as a bordered field (settings rows) rather than a toolbar chip. */
  field?: boolean
}) {
  const [open, setOpen] = useState(false)
  const current = findModel(providerId, modelId)
  return (
    <Panel
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button variant="ghost" size="sm" className={triggerClass(field, "max-w-56")}>
          <span className="truncate">{current?.name ?? (modelId || t("picker.selectModel"))}</span>
          <TriggerChevron field={field} chip />
        </Button>
      }
    >
      <ModelList
        providerId={providerId}
        modelId={modelId}
        onChange={(p, m) => {
          setOpen(false)
          if (!p) invoke(Events["navigation.go"], { name: "settings", tab: "providers" })
          else onChange(p, m)
        }}
      />
    </Panel>
  )
}

export const KNOWN_EFFORTS = new Set(["off", "none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"])

export function effortLabel(v: string) {
  return KNOWN_EFFORTS.has(v) ? t(`thinking.${v}` as MessageKey) : v
}

/** The model and its reasoning effort as one button. The choices are that model's own list. */
export function ModelControl({
  providerId,
  modelId,
  onChange,
  thinking,
  onThinking,
}: {
  providerId: string
  modelId: string
  onChange: (providerId: string, modelId: string) => void
  thinking: ThinkingLevel | null
  onThinking: (v: ThinkingLevel) => void
}) {
  const [open, setOpen] = useState(false)
  const effortStripRef = useRef<HTMLDivElement>(null)
  const wasOpenRef = useRef(false)
  const current = findModel(providerId, modelId)
  const choices = current?.reasoning && current.efforts?.length ? current.efforts : null
  const selected = choices ? resolveThinking(thinking, choices, current?.effortDefault) : null

  useLayoutEffect(() => {
    if (!open) {
      wasOpenRef.current = false
      return
    }
    const justOpened = !wasOpenRef.current
    wasOpenRef.current = true
    ensureEffortVisible(effortStripRef.current, !justOpened)
    const raf = requestAnimationFrame(() => ensureEffortVisible(effortStripRef.current, !justOpened))
    return () => cancelAnimationFrame(raf)
  }, [open, providerId, modelId, selected])

  return (
    <Panel
      open={open}
      onOpenChange={setOpen}
      align="end"
      trigger={
        <Button variant="ghost" size="sm" className="min-w-0 shrink gap-1 px-2 text-muted-foreground hover:text-foreground pointer-coarse:min-h-10">
          <span className="truncate">{current?.name ?? (modelId || t("picker.selectModel"))}</span>
          {/* The effort stays whole on narrow screens; the model name gives up its width first. */}
          {choices && <span className="shrink-0">· {selected ? effortLabel(selected) : t("picker.effortDefault")}</span>}
        </Button>
      }
    >
      <ModelList providerId={providerId} modelId={modelId} manage={false} onChange={onChange} />
      {/* One line, always: effort choices scroll sideways (fading at the edges, a wheel scrolls them too) and the
          way to the provider settings sits at the end, the same size as the choices. */}
      <div className="flex items-center gap-1 border-t py-2 pr-2">
        <div
          ref={effortStripRef}
          className="min-w-0 flex-1 overflow-x-auto [mask-image:linear-gradient(to_right,transparent,black_10px,black_calc(100%-10px),transparent)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          onWheel={(e) => {
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY
          }}
        >
          <div className="flex w-max gap-1 px-2.5" role="group" aria-label={t("picker.thinking")}>
            {choices?.map((v) => (
              <button
                key={v}
                type="button"
                data-effort-selected={v === selected || undefined}
                onClick={() => onThinking(v)}
                className={cn(
                  "h-7 shrink-0 rounded-md px-2.5 text-xs whitespace-nowrap pointer-coarse:h-10",
                  v === selected ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:text-foreground",
                )}
              >
                {effortLabel(v)}
              </button>
            ))}
          </div>
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="shrink-0 text-muted-foreground pointer-coarse:size-10"
              aria-label={t("picker.manage")}
              onClick={() => {
                setOpen(false)
                invoke(Events["navigation.go"], { name: "settings", tab: "providers" })
              }}
            >
              <Settings2Icon />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{t("picker.manage")}</TooltipContent>
        </Tooltip>
      </div>
    </Panel>
  )
}

export function ThinkingPicker({ value, choices = PREFERRED_EFFORTS, onChange, field }: { value: ThinkingLevel; choices?: string[]; onChange: (v: ThinkingLevel) => void; field?: boolean }) {
  const normalized = value === "off" && choices.includes("none") ? "none" : value
  const active = normalized && choices.includes(normalized) ? normalized : ""
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className={triggerClass(field)} title={t("picker.thinking")}>
          <span>{active ? effortLabel(active) : t("picker.effortDefault")}</span>
          <TriggerChevron field={field} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-44">
        <DropdownMenuLabel>{t("picker.thinking")}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={active || "__default"} onValueChange={(v) => onChange(v === "__default" ? "" : v)}>
          {["", ...choices].map((v) => (
            <DropdownMenuRadioItem key={v} value={v || "__default"}>
              {v ? effortLabel(v) : t("picker.effortDefault")}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

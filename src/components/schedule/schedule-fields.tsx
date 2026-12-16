// Visual schedule picker: Once / Interval / Daily / Weekly / Monthly / Cron.
import type { RoutineSchedule } from "@shared/protocol"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Field, FieldLabel } from "@/components/ui/field"
import { cn } from "@/lib/utils"
import { t, type MessageKey } from "@/lib/i18n"
import { fromLocalDatetimeInput, toLocalDatetimeInput, weekdayLabels } from "./format"

const MODES: RoutineSchedule["mode"][] = ["daily", "weekly", "monthly", "interval", "once", "cron"]

function defaultForMode(mode: RoutineSchedule["mode"]): RoutineSchedule {
  switch (mode) {
    case "interval": return { mode: "interval", everyMinutes: 240 }
    case "daily": return { mode: "daily", hour: 9, minute: 0 }
    case "weekly": return { mode: "weekly", days: [1, 3, 5], hour: 9, minute: 0 }
    case "monthly": return { mode: "monthly", day: 1, hour: 9, minute: 0 }
    case "once": return { mode: "once", at: Date.now() + 3_600_000 }
    case "cron": return { mode: "cron", expr: "0 9 * * 1-5" }
  }
}

const timeValue = (h: number, m: number) => `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`

function parseTime(v: string): { hour: number; minute: number } {
  const [h, m] = v.split(":").map((x) => Number.parseInt(x, 10))
  return {
    hour: Number.isFinite(h) ? Math.min(23, Math.max(0, h)) : 9,
    minute: Number.isFinite(m) ? Math.min(59, Math.max(0, m)) : 0,
  }
}

export function ScheduleFields({
  value,
  onChange,
}: {
  value: RoutineSchedule
  onChange: (next: RoutineSchedule) => void
}) {
  const names = weekdayLabels()
  const toggleDay = (d: number) => {
    if (value.mode !== "weekly") return
    const set = new Set(value.days)
    if (set.has(d) && set.size > 1) set.delete(d)
    else set.add(d)
    onChange({ ...value, days: [...set].sort((a, b) => a - b) })
  }

  return (
    <div className="grid gap-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field>
          <FieldLabel>{t("schedule.frequency")}</FieldLabel>
          <Select value={value.mode} onValueChange={(m) => onChange(defaultForMode(m as RoutineSchedule["mode"]))}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {MODES.map((m) => (
                <SelectItem key={m} value={m}>
                  {t(`schedule.mode.${m}` as MessageKey)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        {(value.mode === "daily" || value.mode === "weekly" || value.mode === "monthly") && (
          <Field>
            <FieldLabel>{t("schedule.time")}</FieldLabel>
            <Input
              type="time"
              value={timeValue(value.hour, value.minute)}
              onInput={(e) => onChange({ ...value, ...parseTime((e.target as HTMLInputElement).value) })}
            />
          </Field>
        )}

        {value.mode === "interval" && (
          <Field>
            <FieldLabel>{t("schedule.everyMinutes")}</FieldLabel>
            <Input
              type="number"
              min={5}
              max={43200}
              value={value.everyMinutes}
              onInput={(e) => onChange({ mode: "interval", everyMinutes: Math.max(5, Number((e.target as HTMLInputElement).value) || 60) })}
            />
          </Field>
        )}

        {value.mode === "once" && (
          <Field>
            <FieldLabel>{t("schedule.runAt")}</FieldLabel>
            <Input
              type="datetime-local"
              value={toLocalDatetimeInput(value.at)}
              onInput={(e) => onChange({ mode: "once", at: fromLocalDatetimeInput((e.target as HTMLInputElement).value) })}
            />
          </Field>
        )}

        {value.mode === "cron" && (
          <Field>
            <FieldLabel>{t("schedule.cronExpr")}</FieldLabel>
            <Input
              value={value.expr}
              placeholder="0 9 * * 1-5"
              className="font-mono"
              onInput={(e) => onChange({ mode: "cron", expr: (e.target as HTMLInputElement).value })}
            />
          </Field>
        )}
      </div>

      {value.mode === "weekly" && (
        <div className="flex flex-wrap gap-1.5">
          {[1, 2, 3, 4, 5, 6, 0].map((d) => {
            const active = value.days.includes(d)
            return (
              <button
                key={d}
                type="button"
                onClick={() => toggleDay(d)}
                className={cn(
                  "rounded-md border px-2.5 py-1 text-xs transition-colors",
                  active ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground hover:bg-muted",
                )}
              >
                {names[d]}
              </button>
            )
          })}
        </div>
      )}

      {value.mode === "monthly" && (
        <Field>
          <FieldLabel>{t("schedule.dayOfMonth")}</FieldLabel>
          <Input
            type="number"
            min={1}
            max={31}
            value={value.day}
            onInput={(e) => onChange({ ...value, day: Math.min(31, Math.max(1, Number((e.target as HTMLInputElement).value) || 1)) })}
          />
        </Field>
      )}
    </div>
  )
}

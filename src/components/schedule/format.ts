// Human-readable formatting for RoutineSchedule, next-run times, and paused reasons.
import type { RoutinePausedReason, RoutineSchedule } from "@shared/protocol"
import { lang, t, type MessageKey } from "@/lib/i18n"

const pad = (n: number) => String(n).padStart(2, "0")

const WEEKDAYS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
const WEEKDAYS_ZH = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"]

export function weekdayLabels(): string[] {
  return lang.value === "zh-CN" ? WEEKDAYS_ZH : WEEKDAYS_EN
}

export function formatSchedule(s: RoutineSchedule): string {
  const zh = lang.value === "zh-CN"
  switch (s.mode) {
    case "interval": {
      if (s.everyMinutes % 60 === 0) {
        const hrs = s.everyMinutes / 60
        return zh ? `每 ${hrs} 小时` : hrs === 1 ? "Every hour" : `Every ${hrs} hours`
      }
      return zh ? `每 ${s.everyMinutes} 分钟` : `Every ${s.everyMinutes} min`
    }
    case "daily":
      return zh ? `每天 ${pad(s.hour)}:${pad(s.minute)}` : `Daily ${pad(s.hour)}:${pad(s.minute)}`
    case "weekly": {
      const names = weekdayLabels()
      const days = s.days.map((d) => names[d] ?? "").filter(Boolean).join(zh ? "、" : ", ")
      return zh ? `每${days} ${pad(s.hour)}:${pad(s.minute)}` : `Weekly ${days} ${pad(s.hour)}:${pad(s.minute)}`
    }
    case "monthly":
      return zh ? `每月 ${s.day} 日 ${pad(s.hour)}:${pad(s.minute)}` : `Monthly day ${s.day} ${pad(s.hour)}:${pad(s.minute)}`
    case "once": {
      const d = new Date(s.at)
      const label = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
      return zh ? `一次性 · ${label}` : `Once · ${label}`
    }
    case "cron":
      return `Cron · ${s.expr}`
  }
}

export function formatNextRun(nextRunAt: number | null): string {
  if (!nextRunAt) return ""
  const d = new Date(nextRunAt)
  const now = new Date()
  const zh = lang.value === "zh-CN"
  const hhmm = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  const sameDay = d.toDateString() === now.toDateString()
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toDateString() === d.toDateString()
  if (sameDay) return zh ? `今天 ${hhmm}` : `Today ${hhmm}`
  if (tomorrow) return zh ? `明天 ${hhmm}` : `Tomorrow ${hhmm}`
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hhmm}`
}

export function pausedLabel(reason: RoutinePausedReason | null): string {
  if (!reason) return ""
  return t(`schedule.paused.${reason}` as MessageKey)
}

export function toLocalDatetimeInput(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function fromLocalDatetimeInput(v: string): number {
  const parsed = Date.parse(v)
  return Number.isFinite(parsed) ? parsed : Date.now() + 3_600_000
}

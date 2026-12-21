import { locale, t } from "./i18n"

export function formatTokens(n: number): string {
  if (!n) return "0"
  if (n < 1000) return String(Math.round(n))
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`
  return `${(n / 1_000_000).toFixed(n < 10_000_000 ? 2 : 1)}M`
}

export function formatCost(n: number): string {
  if (!n) return "$0"
  if (n < 0.01) return `$${n.toFixed(4)}`
  if (n < 1) return `$${n.toFixed(3)}`
  return `$${n.toFixed(2)}`
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`
  const s = ms / 1000
  if (s < 60) return `${s.toFixed(s < 10 ? 1 : 0)}s`
  const m = Math.floor(s / 60)
  return `${m}m${Math.round(s % 60)}s`
}

export function relativeTime(ts: number): string {
  const diff = Date.now() - ts
  if (diff < 60_000) return t("time.justNow")
  if (diff < 3600_000) return t("time.minutesAgo", { n: Math.floor(diff / 60_000) })
  if (diff < 86400_000) return t("time.hoursAgo", { n: Math.floor(diff / 3600_000) })
  if (diff < 7 * 86400_000) return t("time.daysAgo", { n: Math.floor(diff / 86400_000) })
  return new Date(ts).toLocaleDateString(locale(), { month: "short", day: "numeric" })
}

export function clockTime(ts: number): string {
  return new Date(ts).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" })
}

const trimTrailingSep = (p: string) => p.replace(/^(.*?)[\\/]+$/, (_, head: string) => (head && !/^[A-Za-z]:$/.test(head) ? head : p))

export function shortPath(p: string, home?: string): string {
  if (!home) return p
  const h = home.replace(/[\\/]+$/, "")
  if (!h) return p
  const win = p.includes("\\") || h.includes("\\")
  const match = win ? p.toLowerCase().startsWith(h.toLowerCase()) : p.startsWith(h)
  if (!match) return p
  const rest = p.slice(h.length)
  if (!rest || rest.startsWith("/") || rest.startsWith("\\")) return "~" + rest
  return p
}

/** A working folder as shown before it is expanded: its last segment, with `~` and the home folder shown as the
 *  home folder's own name ("zhaoshangqi", not "~"). The full path goes in a tooltip or the expanded view. */
export function folderName(p: string, home?: string): string {
  const trimmed = trimTrailingSep(p)
  const trimmedHome = home ? trimTrailingSep(home) : ""
  const isHome =
    !trimmed ||
    trimmed === "~" ||
    (trimmedHome && ((trimmed.includes("\\") || trimmedHome.includes("\\"))
      ? trimmed.toLowerCase() === trimmedHome.toLowerCase()
      : trimmed === trimmedHome))
  if (isHome) return home ? basename(home) : "~"
  return basename(trimmed)
}

export function basename(p: string): string {
  const trimmed = trimTrailingSep(p)
  const parts = trimmed.split(/[\\/]/)
  return parts[parts.length - 1] || trimmed || p
}

export type DayBucketId = "today" | "yesterday" | "last7" | "last30" | "older"

/** Stable across language changes, so a collapsed time group stays collapsed after switching locale. */
export function dayBucketId(ts: number): DayBucketId {
  const day = new Date(ts)
  day.setHours(0, 0, 0, 0)
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const diff = (today.getTime() - day.getTime()) / 86400_000
  if (diff <= 0) return "today"
  if (diff <= 1) return "yesterday"
  if (diff <= 7) return "last7"
  if (diff <= 30) return "last30"
  return "older"
}

const DAY_BUCKET_KEY = {
  today: "time.today",
  yesterday: "time.yesterday",
  last7: "time.last7",
  last30: "time.last30",
  older: "time.older",
} as const

export function dayBucket(ts: number): string {
  return t(DAY_BUCKET_KEY[dayBucketId(ts)])
}

// Subtle mobile-only connection pill shown only after the 2.5s grace period passes.
// Brief drops and silent LAN <-> Tailscale <-> Relay switches stay completely invisible.
import { Events, invoke } from "@/lib/application"
import { connectionPhase, networkOnline, reprobing, visibleDisconnected } from "@/lib/application/state"
import { Spinner } from "@/components/ui/spinner"
import { isMobileApp } from "@/lib/platform"
import { t } from "@/lib/i18n"
import { cn } from "@/lib/utils"

export function ConnectionPill() {
  if (!isMobileApp || !visibleDisconnected.value) return null
  const offline = !networkOnline.value || connectionPhase.value === "offline"
  const busy = reprobing.value || (!offline && connectionPhase.value === "reconnecting")
  return (
    <button
      type="button"
      onClick={() => void invoke(Events["connection.reprobe"])}
      className={cn(
        "ml-1 inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border px-2 text-[11px] font-medium transition-colors active:opacity-75",
        offline
          ? "border-destructive/30 bg-destructive/10 text-destructive"
          : "border-border bg-muted/80 text-muted-foreground",
      )}
    >
      {busy ? (
        <Spinner className="size-3 shrink-0" />
      ) : (
        <span className={cn("size-1.5 shrink-0 rounded-full", offline ? "bg-destructive" : "bg-warning")} />
      )}
      <span className="truncate">
        {!networkOnline.value
          ? t("connection.offline")
          : busy
            ? t("connection.reconnecting")
            : t("connection.retryShort")}
      </span>
    </button>
  )
}

import { Events, invoke } from "@/lib/application"
import { useEffect, useRef } from "preact/hooks"
import { LaptopIcon, RefreshCwIcon, TriangleAlertIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Spinner } from "@/components/ui/spinner"
import { t } from "@/lib/i18n"
import { describePairingError, pairingErrorDetail } from "@/lib/pairing"
import { isDesktopApp, isMobileApp } from "@/lib/platform"
import { pairedMac } from "@/lib/application/state"

export function BootScreen({ error }: { error: string | null }) {
  const mac = isMobileApp ? pairedMac.value : null
  const attempt = useRef(0)

  // Automatically retry in the background when cold-boot fails on mobile, and immediately on foreground/online.
  useEffect(() => {
    if (!error || !mac) {
      attempt.current = 0
      return
    }
    const delays = [2000, 4000, 8000, 15000]
    const delay = delays[Math.min(attempt.current++, delays.length - 1)]
    let timer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      timer = null
      if (document.visibilityState === "visible") void invoke(Events["app.boot"])
    }, delay)
    const wake = () => {
      if (document.visibilityState !== "visible") return
      if (timer) { clearTimeout(timer); timer = null }
      attempt.current = 0
      void invoke(Events["app.boot"])
    }
    document.addEventListener("visibilitychange", wake)
    window.addEventListener("online", wake)
    return () => {
      if (timer) clearTimeout(timer)
      document.removeEventListener("visibilitychange", wake)
      window.removeEventListener("online", wake)
    }
  }, [error, mac?.deviceId])
  return (
    <div data-tauri-drag-region={isDesktopApp || undefined} className="flex h-full items-center justify-center bg-background px-6">
      {error ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">{mac ? <LaptopIcon /> : <TriangleAlertIcon />}</EmptyMedia>
            <EmptyTitle>{mac ? t("boot.macUnreachable", { name: mac.serverName }) : t("boot.failed")}</EmptyTitle>
            <EmptyDescription className="text-xs select-text">
              {mac ? (
                <ul className="mt-1 grid list-disc gap-1 pl-4 text-left">
                  <li>{t("boot.hintRunning")}</li>
                  <li>{t("boot.hintNetwork")}</li>
                  <li>{t("boot.hintRemote")}</li>
                </ul>
              ) : (
                <span className="font-mono">{error}</span>
              )}
            </EmptyDescription>
            {mac && <p className="font-mono text-[11px] break-all text-muted-foreground/70 select-text">{pairingErrorDetail(error) || describePairingError(error)}</p>}
          </EmptyHeader>
          <EmptyContent>
            {mac ? (
              <div className="flex flex-col items-center gap-2">
                <Button onClick={() => { attempt.current = 0; void invoke(Events["app.boot"]) }}>
                  <RefreshCwIcon />
                  {t("common.retry")}
                </Button>
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Spinner className="size-3" />
                  {t("boot.autoRetrying")}
                </p>
                <Button variant="ghost" className="text-muted-foreground" onClick={() => (invoke(Events["pairing.setAddingMac"], true))}>
                  {t("boot.switchMac")}
                </Button>
              </div>
            ) : (
              <Button variant="outline" onClick={() => location.reload()}>
                <RefreshCwIcon />
                {t("boot.reload")}
              </Button>
            )}
          </EmptyContent>
        </Empty>
      ) : (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner />
          {mac ? t("boot.connectingTo", { name: mac.serverName }) : t("boot.starting")}
        </div>
      )}
    </div>
  )
}

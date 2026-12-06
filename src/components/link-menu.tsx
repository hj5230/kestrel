// The right-click menu for links. The webview's own link menu offers Open Link, Open in New Window and Download
// Linked File, none of which work inside the app, so web links get this one instead: open in the browser, copy the
// link, copy its text. Everything else keeps the system menu (copy a selection, look up, spelling).
import { useEffect, useState } from "preact/hooks"
import { CopyIcon, ExternalLinkIcon, LinkIcon } from "lucide-react"
import { toast } from "sonner"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Events, invoke } from "@/lib/application"
import { t } from "@/lib/i18n"

const WEB = /^(https?:|mailto:)/i

interface Target {
  href: string
  text: string
  x: number
  y: number
}

const copy = (text: string, done: string) =>
  navigator.clipboard.writeText(text).then(() => toast.success(done)).catch((e) => toast.error(e instanceof Error ? e.message : String(e)))

export function LinkMenu() {
  const [target, setTarget] = useState<Target | null>(null)
  useEffect(() => {
    const onMenu = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null
      const href = a?.getAttribute("href") ?? ""
      if (!a || !WEB.test(href)) return
      e.preventDefault()
      setTarget({ href, text: a.textContent?.trim() || href, x: e.clientX, y: e.clientY })
    }
    document.addEventListener("contextmenu", onMenu)
    return () => document.removeEventListener("contextmenu", onMenu)
  }, [])
  if (!target) return null
  return (
    <DropdownMenu open onOpenChange={(open) => !open && setTarget(null)} modal={false}>
      {/* A point at the cursor for the menu to hang from. */}
      <DropdownMenuTrigger asChild>
        <span aria-hidden className="pointer-events-none fixed size-0" style={{ left: target.x, top: target.y }} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="bottom" sideOffset={2} className="min-w-48">
        <DropdownMenuItem onSelect={() => invoke(Events["links.open"], target.href).catch(() => toast.error(t("link.openFailed")))}>
          <ExternalLinkIcon />
          {t("link.open")}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => copy(target.href.replace(/^mailto:/i, ""), t("link.copied"))}>
          <LinkIcon />
          {t("link.copy")}
        </DropdownMenuItem>
        {target.text !== target.href && (
          <DropdownMenuItem onSelect={() => copy(target.text, t("common.copied"))}>
            <CopyIcon />
            {t("link.copyText")}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

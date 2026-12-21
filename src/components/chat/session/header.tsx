// The conversation's header: title (click to rename), working folder menu (tucked into "…" on mobile), context meter and "…".
import { FolderIcon, MoreHorizontalIcon, PencilIcon } from "lucide-react"
import type { ModelConfig, SessionInfo } from "@shared/protocol"
import { ActionMenu, type MenuNode } from "@/components/action-menu"
import { PageHeader } from "@/components/page-header"
import { Button } from "@/components/ui/button"
import { useIsMobile } from "@/hooks/use-mobile"
import { folderName, shortPath } from "@/lib/format"
import { appInfo } from "@/lib/application/state"
import { isPhoneShell, isTouch } from "@/lib/platform"
import { cn } from "@/lib/utils"
import { t } from "@/lib/i18n"
import { ContextMeter } from "../context-meter"

export function ChatHeader({
  s,
  model,
  compacting,
  onCompact,
  onRename,
  folderMenu,
  sessionMenu,
}: {
  s: SessionInfo
  model?: ModelConfig
  compacting: boolean
  onCompact: () => void
  onRename: () => void
  folderMenu: MenuNode[]
  sessionMenu: MenuNode[]
}) {
  const mobile = isTouch || isPhoneShell || useIsMobile()
  const name = folderName(s.cwd, appInfo.value?.home)
  const moreNodes: MenuNode[] =
    mobile && folderMenu.length
      ? [
          ...sessionMenu.slice(0, 1),
          { kind: "sub", label: t("chat.folder"), icon: FolderIcon, hint: name, children: folderMenu },
          ...sessionMenu.slice(1),
        ]
      : sessionMenu

  return (
    <PageHeader>
      <button
        type="button"
        onClick={onRename}
        className={cn(
          "group/title flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 hover:bg-muted pointer-coarse:min-h-10",
          mobile ? "shrink" : "max-w-[55%] shrink-0",
        )}
      >
        <span className={cn("truncate text-sm font-medium", !s.title && "text-muted-foreground")}>{s.title || t("common.untitled")}</span>
        <PencilIcon className="size-3 shrink-0 text-muted-foreground opacity-0 group-hover/title:opacity-100" />
      </button>
      {!mobile && (
        <ActionMenu
          title={t("chat.folder")}
          align="start"
          anchorClassName="min-w-0 shrink"
          nodes={folderMenu}
          trigger={
            <button
              type="button"
              aria-label={t("chat.folder")}
              title={shortPath(s.cwd, appInfo.value?.home)}
              className="flex min-w-0 shrink items-center gap-1 rounded-md px-1.5 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground aria-expanded:bg-muted pointer-coarse:min-h-10"
            >
              <FolderIcon className="size-3.5 shrink-0" />
              <span className="truncate">{name}</span>
            </button>
          }
        />
      )}
      <div className="ml-auto flex shrink-0 items-center gap-1">
        <ContextMeter session={s} model={model} onCompact={onCompact} compacting={compacting} />
        <ActionMenu
          title={t("common.moreActions")}
          nodes={moreNodes}
          trigger={
            <Button variant="ghost" size="icon-sm" aria-label={t("common.moreActions")}>
              <MoreHorizontalIcon />
            </Button>
          }
        />
      </div>
    </PageHeader>
  )
}

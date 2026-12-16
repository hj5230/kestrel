// Unified Schedule page: asynchronous inbox for unread runs + management for custom and built-in memory routines.
import { Events, invoke } from "@/lib/application"
import { useEffect, useState } from "preact/hooks"
import { CalendarClockIcon, CheckCheckIcon, PlusIcon } from "lucide-react"
import type { RoutineInfo } from "@shared/protocol"
import { PageHeader } from "@/components/page-header"
import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { RoutineDialog } from "@/components/schedule/routine-dialog"
import { RoutineRow } from "@/components/schedule/routine-row"
import { routinesRev } from "@/lib/application/state"
import { t } from "@/lib/i18n"

export function SchedulePage() {
  const [routines, setRoutines] = useState<RoutineInfo[] | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<RoutineInfo | null>(null)

  useEffect(() => {
    invoke(Events["routines.list"])
      .then(setRoutines)
      .catch(() => setRoutines([]))
  }, [routinesRev.value])

  const openNew = () => {
    setEditing(null)
    setDialogOpen(true)
  }

  const openEdit = (r: RoutineInfo) => {
    setEditing(r)
    setDialogOpen(true)
  }

  const markAllRead = () => void invoke(Events["routines.markRead"], {}).catch(() => {})

  const custom = (routines ?? []).filter((r) => !r.system)
  const system = (routines ?? []).filter((r) => r.system)
  const unreadCount = (routines ?? []).filter((r) => r.unread).length

  return (
    <div className="flex h-full flex-col">
      <PageHeader>
        <span className="text-sm font-medium">{t("schedule.title")}</span>
        <div className="ml-auto flex items-center gap-1.5">
          {unreadCount > 0 && (
            <Button size="sm" variant="ghost" onClick={markAllRead}>
              <CheckCheckIcon className="size-3.5" />
              <span className="max-sm:hidden">{t("schedule.markAllRead")}</span>
            </Button>
          )}
          <Button size="sm" onClick={openNew}>
            <PlusIcon className="size-3.5" />
            {t("schedule.new")}
          </Button>
        </div>
      </PageHeader>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto grid max-w-4xl gap-6 p-4 pb-[max(1.5rem,var(--safe-bottom))] md:p-6">
          {!routines ? (
            <div className="grid gap-3">
              <Skeleton className="h-20 rounded-xl" />
              <Skeleton className="h-20 rounded-xl" />
            </div>
          ) : (
            <>
              <section className="grid gap-2.5">
                <div className="flex items-baseline justify-between px-0.5">
                  <h2 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{t("schedule.customSection")}</h2>
                  {unreadCount > 0 && (
                    <span className="text-xs text-primary">{t("schedule.unreadCount", { n: String(unreadCount) })}</span>
                  )}
                </div>
                {custom.length === 0 ? (
                  <div className="rounded-xl border border-dashed bg-card/40 py-8">
                    <Empty>
                      <EmptyHeader>
                        <EmptyMedia variant="icon">
                          <CalendarClockIcon />
                        </EmptyMedia>
                        <EmptyTitle>{t("schedule.emptyTitle")}</EmptyTitle>
                        <EmptyDescription>{t("schedule.emptyDesc")}</EmptyDescription>
                      </EmptyHeader>
                      <EmptyContent>
                        <Button size="sm" variant="outline" onClick={openNew}>
                          <PlusIcon className="size-3.5" />
                          {t("schedule.new")}
                        </Button>
                      </EmptyContent>
                    </Empty>
                  </div>
                ) : (
                  <div className="divide-y overflow-hidden rounded-xl border bg-card">
                    {custom.map((r) => (
                      <RoutineRow key={r.id} routine={r} onEdit={openEdit} />
                    ))}
                  </div>
                )}
              </section>

              {system.length > 0 && (
                <section className="grid gap-2.5">
                  <div className="px-0.5">
                    <h2 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{t("schedule.systemSection")}</h2>
                    <p className="mt-0.5 text-xs text-muted-foreground">{t("schedule.systemSectionDesc")}</p>
                  </div>
                  <div className="divide-y overflow-hidden rounded-xl border bg-card">
                    {system.map((r) => (
                      <RoutineRow key={r.id} routine={r} onEdit={openEdit} />
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </div>

      <RoutineDialog open={dialogOpen} routine={editing} onClose={() => setDialogOpen(false)} />
    </div>
  )
}

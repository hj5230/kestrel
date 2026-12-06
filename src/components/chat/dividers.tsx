// Lines across the transcript where its history changed: a compaction, or another session merged in.
import { useState } from "preact/hooks"
import { GitMergeIcon, ShrinkIcon } from "lucide-react"
import type { CompactionInfo, UserMsg } from "@shared/protocol"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Markdown } from "./markdown"
import { formatTokens } from "@/lib/format"
import { t } from "@/lib/i18n"

/** The ai-elements Checkpoint (a separator Marker): a hairline on each side, the label in the middle, and a small
 *  outline button for what can be done with it (here, reading the summary the model got). */
function Checkpoint({ icon: Icon, label, onClick }: { icon: typeof GitMergeIcon; label: string; onClick: () => void }) {
  return (
    <div className="flex items-center gap-2 py-1.5 text-xs text-muted-foreground">
      <div className="h-px min-w-6 flex-1 bg-border" />
      <span className="flex min-w-0 items-center gap-1.5">
        <Icon className="size-3.5 shrink-0" />
        <span className="truncate">{label}</span>
      </span>
      <Button variant="outline" size="xs" className="shrink-0 pointer-coarse:min-h-10" onClick={onClick}>
        {t("msg.viewSummary")}
      </Button>
      <div className="h-px min-w-6 flex-1 bg-border" />
    </div>
  )
}

/** A session merged into this one: one quiet line in the transcript, the summary the model received on click. */
export function MergeNote({ merge }: { merge: NonNullable<UserMsg["merge"]> }) {
  const [open, setOpen] = useState(false)
  return (
    <div>
      <Checkpoint icon={GitMergeIcon} label={t("msg.merged", { title: merge.title, n: merge.messages })} onClick={() => setOpen(true)} />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t("msg.mergedTitle", { title: merge.title })}</DialogTitle>
          </DialogHeader>
          <div className="max-h-[65vh] overflow-y-auto pr-2">
            <Markdown text={merge.summary} />
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

export function CompactionDivider({ c }: { c: CompactionInfo }) {
  const [open, setOpen] = useState(false)
  return (
    <div>
      <Checkpoint
        icon={ShrinkIcon}
        label={`${c.auto ? t("msg.autoCompacted") : t("msg.compacted")} · ${t("msg.compactedFrom", { n: formatTokens(c.tokensBefore) })}`}
        onClick={() => setOpen(true)}
      />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t("msg.summary")}</DialogTitle>
          </DialogHeader>
          <div className="max-h-[65vh] overflow-y-auto pr-2">
            <Markdown text={c.summary} />
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

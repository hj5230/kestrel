// Desktop full-height Markdown formatting toolbar. Runs native CM6 StateCommands without stealing focus.
import type { RefObject } from "preact"
import type { StateCommand } from "@codemirror/state"
import type { EditorView } from "@codemirror/view"
import {
  BoldIcon,
  CodeIcon,
  HeadingIcon,
  ImagePlusIcon,
  ItalicIcon,
  Link2Icon,
  ListIcon,
  ListOrderedIcon,
  ListTodoIcon,
  QuoteIcon,
  SquareCodeIcon,
  StrikethroughIcon,
  TableIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { t, type MessageKey } from "@/lib/i18n"
import {
  insertCodeBlock,
  insertLink,
  insertTable,
  toggleBold,
  toggleBulletList,
  toggleHeading,
  toggleInlineCode,
  toggleItalic,
  toggleOrderedList,
  toggleQuote,
  toggleStrike,
  toggleTaskList,
} from "./md-commands"

interface ToolItem {
  label: MessageKey
  kbd?: string
  icon: typeof BoldIcon
  cmd: StateCommand
}

const GROUPS: ToolItem[][] = [
  [
    { label: "composer.md.bold", kbd: "⌘B", icon: BoldIcon, cmd: toggleBold },
    { label: "composer.md.italic", kbd: "⌘I", icon: ItalicIcon, cmd: toggleItalic },
    { label: "composer.md.strike", kbd: "⇧⌘X", icon: StrikethroughIcon, cmd: toggleStrike },
    { label: "composer.md.code", kbd: "⌘E", icon: CodeIcon, cmd: toggleInlineCode },
  ],
  [
    { label: "composer.md.heading", icon: HeadingIcon, cmd: toggleHeading },
    { label: "composer.md.bulletList", icon: ListIcon, cmd: toggleBulletList },
    { label: "composer.md.orderedList", icon: ListOrderedIcon, cmd: toggleOrderedList },
    { label: "composer.md.taskList", icon: ListTodoIcon, cmd: toggleTaskList },
    { label: "composer.md.quote", icon: QuoteIcon, cmd: toggleQuote },
    { label: "composer.md.codeBlock", icon: SquareCodeIcon, cmd: insertCodeBlock },
  ],
  [
    { label: "composer.md.link", kbd: "⌘K", icon: Link2Icon, cmd: insertLink },
    { label: "composer.md.table", icon: TableIcon, cmd: insertTable },
  ],
]

export function MdToolbar({
  editor,
  vision,
  onPickImage,
}: {
  editor: RefObject<EditorView | null>
  vision: boolean
  onPickImage: () => void
}) {
  const exec = (cmd: StateCommand) => {
    const view = editor.current
    if (!view) return
    cmd(view)
    view.focus()
  }

  return (
    <div data-slot="composer-md-toolbar" className="flex shrink-0 items-center gap-0.5 border-b px-2.5 py-1.5">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-0.5">
        {GROUPS.map((group, gi) => (
          <div key={gi} className="flex items-center gap-0.5">
            {gi > 0 && <span aria-hidden="true" className="mx-1 h-4 w-px bg-border" />}
            {group.map((item) => {
              const Icon = item.icon
              return (
                <Tooltip key={item.label}>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={t(item.label)}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => exec(item.cmd)}
                      className="text-muted-foreground hover:text-foreground"
                    >
                      <Icon className="size-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>
                    {t(item.label)} {item.kbd && <Kbd>{item.kbd}</Kbd>}
                  </TooltipContent>
                </Tooltip>
              )
            })}
          </div>
        ))}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              disabled={!vision}
              aria-label={t("composer.md.image")}
              onMouseDown={(e) => e.preventDefault()}
              onClick={onPickImage}
              className="text-muted-foreground hover:text-foreground"
            >
              <ImagePlusIcon className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{vision ? t("composer.md.image") : t("composer.noVision")}</TooltipContent>
        </Tooltip>
      </div>
    </div>
  )
}

// Web search results as the ai-elements Sources draws them: Trace lines, one per page, its title and an
// outward arrow. Links open through the shared link handler (left click: the default browser).
import { ArrowUpRightIcon, GlobeIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { stepRow } from "./step-row"

interface Result {
  url: string
  title?: string
}

const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "")
  } catch {
    return url
  }
}

export function Sources({ results }: { results: Result[] }) {
  // The same page twice is one source.
  const unique = results.filter((r, i) => results.findIndex((o) => o.url === r.url) === i)
  return (
    <ul className="grid gap-0.5 px-3 py-2">
      {unique.map((r) => (
        <li key={r.url}>
          <a href={r.url} target="_blank" rel="noreferrer" className={cn(stepRow, "w-auto text-muted-foreground hover:text-foreground")}>
            <GlobeIcon className="size-3.5 shrink-0" />
            <span className="min-w-0 truncate">{r.title || host(r.url)}</span>
            <ArrowUpRightIcon className="size-3.5 shrink-0 opacity-60" />
          </a>
        </li>
      ))}
    </ul>
  )
}

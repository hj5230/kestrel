// Computes balanced, fixed column widths for rendered GFM tables so narrow mobile viewports
// never crush CJK prose columns into 2-3 character vertical towers or let long headers dominate.

const CJK_RE = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f\uac00-\ud7af]/
const ENTITY_MAP: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " " }

function plainText(cellHtml: string): string {
  return cellHtml
    .replace(/<[^>]+>/g, "")
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m) => ENTITY_MAP[m] ?? m)
    .replace(/\s+/g, " ")
    .trim()
}

function measureTextPx(text: string, hasCode: boolean): number {
  let px = 0
  for (const ch of text) px += CJK_RE.test(ch) ? 14.5 : 8.2
  return px + (hasCode ? 14 : 0)
}

function percentile(values: number[], p: number): number {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))
  return sorted[idx]
}

const MIN_COL_PX = 64
const MAX_HEADER_FLOOR_PX = 152
const MAX_COL_PX = 240
const CELL_PAD_PX = 28

function enhanceTable(tableHtml: string): string {
  if (/\b(?:colspan|rowspan)\s*=/i.test(tableHtml) || /<colgroup\b/i.test(tableHtml)) {
    return `<div class="md-table-wrap">${tableHtml}</div>`
  }

  const rowMatches = [...tableHtml.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)]
  if (!rowMatches.length) return `<div class="md-table-wrap">${tableHtml}</div>`

  const rows = rowMatches.map((m) =>
    [...m[1].matchAll(/<(t[hd])\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((c) => ({
      tag: c[1].toLowerCase(),
      raw: c[2],
    })),
  )

  const colCount = rows[0]?.length ?? 0
  if (colCount === 0 || rows.some((r) => r.length !== colCount)) {
    return `<div class="md-table-wrap">${tableHtml}</div>`
  }

  const hasHeader = rows[0].every((c) => c.tag === "th")
  const headerRow = hasHeader ? rows[0] : null
  const bodyRows = hasHeader ? rows.slice(1) : rows

  const widths: number[] = []
  for (let col = 0; col < colCount; col++) {
    const headerRawPx = headerRow
      ? measureTextPx(plainText(headerRow[col].raw), headerRow[col].raw.includes("<code")) + CELL_PAD_PX
      : 0
    // Normal CJK/English headers stay on one line up to MAX_HEADER_FLOOR_PX; very long headers wrap cleanly.
    const headerFloor = Math.min(headerRawPx, MAX_HEADER_FLOOR_PX)

    const cellWidths = bodyRows.map((r) => {
      const cell = r[col]
      return measureTextPx(plainText(cell.raw), cell.raw.includes("<code")) + CELL_PAD_PX
    })
    // Use 85th percentile for tables with 4+ rows so one outlier doesn't bloat a narrow column.
    const bodyTarget = cellWidths.length >= 4 ? percentile(cellWidths, 0.85) : Math.max(0, ...cellWidths)
    const width = Math.round(Math.min(MAX_COL_PX, Math.max(MIN_COL_PX, headerFloor, bodyTarget)))
    widths.push(width)
  }

  const totalPx = widths.reduce((sum, w) => sum + w, 0)
  const cols = widths
    .map((w) => {
      const pct = ((w / totalPx) * 100).toFixed(2)
      return `<col style="width:${pct}%">`
    })
    .join("")

  const sized = tableHtml.replace(
    /^<table\b([^>]*)>/i,
    (_, attrs: string) => `<table${attrs} class="md-table-sized" style="min-width:${totalPx}px"><colgroup>${cols}</colgroup>`,
  )
  return `<div class="md-table-wrap">${sized}</div>`
}

/** Wraps rendered tables in a scroll container with balanced fixed column widths. */
export function wrapTables(html: string): string {
  if (!html.includes("<table")) return html
  return html.replace(/<table\b[\s\S]*?<\/table>/gi, enhanceTable)
}

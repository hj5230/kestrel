// The transcript as rows: messages flattened into items, then grouped per view (process steps folded together
// in compact view), with the per-turn totals a reply's details show.
import type { AssistantMsg, CompactionInfo, StoredMessage, ThinkingBlock, ToolCallBlock, ToolResultMsg, TranscriptView } from "@shared/protocol"
import { type ReplyMeta, type TurnStats } from "./messages"
import { type ToolState } from "./tool-call"
import { t, type MessageKey } from "@/lib/i18n"
import type { DetailState } from "@/lib/application/state"

export interface Runtime {
  results: Map<string, ToolResultMsg>
  running: DetailState["runningTools"]
  runActive: boolean
}

export type Step =
  | { k: "thinking"; key: string; block: ThinkingBlock; streaming: boolean }
  | { k: "tool"; key: string; block: ToolCallBlock; msg: AssistantMsg; streaming: boolean }

/** Questions to the user are part of the conversation, not process: they stay in place in every view. */
export type Ask = { k: "ask"; key: string; block: ToolCallBlock }
/** Inline visualizations are part of the reply and stay visible in every view. */
export type Visual = { k: "visual"; key: string; block: ToolCallBlock; streaming: boolean }

export type Item =
  | { k: "user"; key: string; stored: StoredMessage }
  | { k: "compaction"; key: string; c: CompactionInfo }
  /** `pace` names the block across streamed and stored (same message timestamp), for the reveal pacing. */
  | { k: "text"; key: string; text: string; streaming: boolean; pace: string }
  | { k: "meta"; key: string; meta: ReplyMeta }
  | { k: "aborted"; key: string }
  | Ask
  | Visual
  | { k: "plan"; key: string; block: ToolCallBlock }
  | Step

export type Row =
  | Exclude<Item, Step | { k: "text" } | Ask | Visual>
  | (Ask & { meta?: ReplyMeta })
  | (Visual & { meta?: ReplyMeta })
  | { k: "text"; key: string; text: string; streaming: boolean; pace: string; meta?: ReplyMeta }
  | { k: "group"; key: string; steps: Step[]; last: boolean; meta?: ReplyMeta }

// Stop markers carry plan state but never contribute a rendered row or scrolling space.
export function isDisplayRow(row: Row): row is Exclude<Row, { k: "aborted" }> {
  return row.k !== "aborted"
}

export function toolState(step: Extract<Step, { k: "tool" }>, rt: Runtime): ToolState {
  const id = step.block.id
  const r = rt.results.get(id)
  if (r) {
    const text = r.content.map((c) => (c.type === "text" ? c.text : "")).join("")
    if (r.isError && /^The user denied|^Operation aborted/.test(text)) return "denied"
    return r.isError ? "error" : "done"
  }
  if (rt.running[id]) return "running"
  if (step.streaming) return "pending"
  if (rt.runActive && step.msg.stopReason === "toolUse") return "pending"
  return "interrupted"
}

export const freshTurn = (): TurnStats => ({ calls: 0, tools: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 })

export function assistantItems(msg: AssistantMsg, keyBase: string, streaming: boolean, seq = -1, turn: TurnStats = freshTurn()): Item[] {
  const out: Item[] = []
  let lastText = -1
  const lastIdx = msg.content.length - 1
  msg.content.forEach((c, i) => {
    const key = `${keyBase}:${i}`
    const live = streaming && i === lastIdx
    if (c.type === "thinking") {
      if (c.thinking.trim()) out.push({ k: "thinking", key, block: c, streaming: live })
    } else if (c.type === "text") {
      if (c.text.trim()) {
        lastText = out.length
        out.push({ k: "text", key, text: c.text, streaming: live, pace: `${msg.timestamp}:${i}` })
      }
    } else if (c.type === "toolCall") {
      if (c.name === "ask_user") out.push({ k: "ask", key: c.id || key, block: c })
      else if (c.name === "render_visual") out.push({ k: "visual", key: c.id || key, block: c, streaming })
      else if (c.name === "todo_write") out.push({ k: "plan", key: c.id || key, block: c })
      else out.push({ k: "tool", key: c.id || key, block: c, msg, streaming })
    }
  })
  if (streaming) return out
  if (msg.stopReason !== "toolUse" && lastText !== -1) {
    const meta: Item = { k: "meta", key: `${keyBase}:meta`, meta: { msg, seq, turn: { ...turn } } }
    // Keep the partial reply's actions with its text, not in a separate row after the stop.
    if (msg.stopReason === "aborted") out.splice(lastText + 1, 0, meta)
    else out.push(meta)
  }
  if (msg.stopReason === "aborted") out.push({ k: "aborted", key: `${keyBase}:aborted` })
  return out
}

export function buildItems(d: DetailState): Item[] {
  const items: Item[] = []
  const byCut = new Map<number, CompactionInfo[]>()
  for (const c of d.compactions) byCut.set(c.cutSeq, [...(byCut.get(c.cutSeq) ?? []), c])
  let maxSeq = -1
  let turn = freshTurn()
  let stopIndex = -1
  let lastAssistant: AssistantMsg | null = null
  let lastTurnSeq = -1
  let turnHasContent = false
  let turnHasMeta = false
  let turnTexts: string[] = []
  const resetTurn = () => {
    turn = freshTurn()
    stopIndex = -1
    lastAssistant = null
    lastTurnSeq = -1
    turnHasContent = false
    turnHasMeta = false
    turnTexts = []
  }
  const flushTurnMeta = () => {
    if (!turnHasContent || turnHasMeta || !lastAssistant || lastTurnSeq < 0) return
    const copyText = turnTexts.join("\n\n")
    items.push({
      k: "meta",
      key: `a${lastTurnSeq}:turn-meta`,
      meta: { msg: lastAssistant, seq: lastTurnSeq, turn: { ...turn }, ...(copyText ? { copyText } : {}) },
    })
    turnHasMeta = true
  }
  for (const s of d.messages) {
    maxSeq = s.seq
    for (const c of byCut.get(s.seq) ?? []) items.push({ k: "compaction", key: `c${c.id}`, c })
    const m = s.message
    if (m.role === "user") {
      if (!m.merge) {
        flushTurnMeta()
        resetTurn()
      }
      items.push({ k: "user", key: `u${s.seq}`, stored: s })
    } else if (m.role === "toolResult") {
      if (lastAssistant) lastTurnSeq = s.seq
    } else if (m.role === "assistant") {
      const u = m.usage
      turn = {
        calls: turn.calls + 1,
        tools: turn.tools + m.content.filter((c) => c.type === "toolCall").length,
        input: turn.input + u.input,
        output: turn.output + u.output,
        cacheRead: turn.cacheRead + u.cacheRead,
        cacheWrite: turn.cacheWrite + u.cacheWrite,
        cost: turn.cost + u.cost.total,
      }
      lastAssistant = m
      lastTurnSeq = s.seq
      for (const c of m.content) if (c.type === "text" && c.text.trim()) turnTexts.push(c.text)
      const reply = assistantItems(m, `a${s.seq}`, false, s.seq, turn)
      if (reply.some((it) => it.k !== "aborted" && it.k !== "meta")) turnHasContent = true
      if (reply.some((it) => it.k === "meta")) turnHasMeta = true
      if (m.stopReason === "aborted") {
        // Retain all partial content if history contains both a partial abort and a stop marker.
        if (stopIndex !== -1) items.splice(stopIndex, 1)
        stopIndex = items.length + reply.length - 1
      }
      items.push(...reply)
    }
  }
  const active = d.session?.status === "running" || d.session?.status === "waiting" || !!d.streaming
  if (!active) flushTurnMeta()
  for (const c of d.compactions) if (c.cutSeq > maxSeq) items.push({ k: "compaction", key: `c${c.id}`, c })
  if (d.streaming) items.push(...assistantItems(d.streaming, "stream", true))
  return items
}

const canCarryMeta = (row: Row): row is Extract<Row, { k: "text" | "group" | "visual" | "ask" }> =>
  row.k === "text" || row.k === "group" || row.k === "visual" || row.k === "ask"

export function attachMeta(rows: Row[]): Row[] {
  const out: Row[] = []
  for (const row of rows) {
    if (row.k === "meta") {
      let targetIdx = out.length - 1
      while (targetIdx >= 0 && out[targetIdx].k === "aborted") targetIdx--
      const prev = targetIdx >= 0 ? out[targetIdx] : undefined
      if (prev && canCarryMeta(prev) && !prev.meta) {
        prev.meta = row.meta
        continue
      }
    }
    out.push(canCarryMeta(row) ? { ...row } : row)
  }
  return out
}

export function toRows(items: Item[], view: TranscriptView): Row[] {
  if (view === "detailed" || view === "verbose") {
    return attachMeta(items.map((it) => (it.k === "thinking" || it.k === "tool" ? { k: "group", key: it.key, steps: [it], last: false } : it)))
  }
  const rows: Row[] = []
  let current: Step[] = []
  const flush = () => {
    if (current.length) rows.push({ k: "group", key: `g:${current[0].key}`, steps: current, last: false })
    current = []
  }
  for (const it of items) {
    if (it.k === "thinking" || it.k === "tool") current.push(it)
    else if (it.k === "meta") {
      flush()
      rows.push(it)
    } else {
      flush()
      rows.push(it)
    }
  }
  flush()
  rows.splice(0, rows.length, ...attachMeta(rows))
  const lastGroup = rows.length && rows[rows.length - 1].k === "group" ? (rows[rows.length - 1] as Extract<Row, { k: "group" }>) : null
  if (lastGroup) lastGroup.last = true
  return rows
}

export const CATEGORY: Record<string, string> = {
  bash: "commands",
  bash_output: "commands",
  kill_shell: "commands",
  read: "reads",
  ls: "searches",
  glob: "searches",
  grep: "searches",
  search_sessions: "searches",
  read_session: "reads",
  edit: "edits",
  write: "edits",
  web_fetch: "web",
  web_search: "web",
  task: "subagents",
  memory_search: "memory",
  memory_read: "memory",
  memory_write: "memory",
  memory_delete: "memory",
  todo_write: "plan",
  ask_user: "questions",
}

export const ORDER = ["commands", "reads", "searches", "edits", "web", "subagents", "memory", "questions", "mcp", "other", "plan"]

export function plural(base: string, n: number) {
  return t(`group.${base}.${n === 1 ? "one" : "other"}` as MessageKey, { n })
}

export function describeGroup(steps: Step[]): string {
  const counts = new Map<string, number>()
  const editPaths = new Set<string>()
  for (const s of steps) {
    if (s.k !== "tool") continue
    const name = s.block.name
    const cat = name.startsWith("mcp__") ? "mcp" : (CATEGORY[name] ?? "other")
    if (cat === "edits") {
      editPaths.add(String(s.block.arguments?.path ?? s.key))
      counts.set("edits", editPaths.size)
    } else counts.set(cat, (counts.get(cat) ?? 0) + 1)
  }
  if (!counts.size) return t("group.thought")
  const parts = ORDER.filter((c) => counts.has(c)).map((c) => (c === "plan" ? t("group.plan") : plural(c, counts.get(c)!)))
  const text = parts.join(", ")
  return text.charAt(0).toUpperCase() + text.slice(1)
}

import { describe, expect, test } from "bun:test"
import { COMPOSITION_SETTLE_MS, composerGutter, createCompositionSync } from "./composition-sync"

function harness(initial = "") {
  let composing = false
  let compositionStarted = false
  let doc = initial
  let head = initial.length
  const frozen: boolean[] = []
  const texts: Array<[string, number]> = []
  const carets: number[] = []
  let nextId = 1
  const timers = new Map<number, { fn: () => void; ms: number }>()

  const sync = createCompositionSync(
    {
      get composing() { return composing },
      get compositionStarted() { return compositionStarted },
      get doc() { return doc },
      get head() { return head },
      setComposing: (active) => frozen.push(active),
      onText: (t, pos) => texts.push([t, pos]),
      onCaret: (pos) => carets.push(pos),
    },
    initial,
    (fn, ms) => {
      const id = nextId++
      timers.set(id, { fn, ms })
      return id as unknown as ReturnType<typeof setTimeout>
    },
    (id) => {
      timers.delete(id as unknown as number)
    },
  )

  return {
    sync,
    frozen,
    texts,
    carets,
    timers,
    setState(next: { composing?: boolean; compositionStarted?: boolean; doc?: string; head?: number }) {
      if (next.composing !== undefined) composing = next.composing
      if (next.compositionStarted !== undefined) compositionStarted = next.compositionStarted
      if (next.doc !== undefined) doc = next.doc
      if (next.head !== undefined) head = next.head
    },
    runTimers() {
      for (const [id, t] of [...timers]) {
        timers.delete(id)
        t.fn()
      }
    },
  }
}

describe("composer IME composition sync", () => {
  test("suppresses transient pinyin updates while composing and flushes committed Hanzi on end", async () => {
    const h = harness("")
    h.setState({ compositionStarted: true, composing: false })
    h.sync.onStart()
    expect(h.frozen).toEqual([true])

    for (const pinyin of ["w", "wo", "wo m", "wo men", "wo men dou"]) {
      h.setState({ composing: true, doc: pinyin, head: pinyin.length })
      h.sync.onUpdate(true, true, false)
    }
    expect(h.texts).toEqual([])
    expect(h.carets).toEqual([])

    // iOS replaces pinyin with candidate and fires compositionend before CM6's settle window closes.
    h.setState({ compositionStarted: false, composing: false, doc: "我们都", head: 3 })
    h.sync.onEnd()

    // Text flushes on microtask for instant Send-button activation without dispatching into CM6 yet.
    await Promise.resolve()
    expect(h.texts).toEqual([["我们都", 3]])
    expect(h.frozen).toEqual([true])
    expect([...h.timers.values()].map((t) => t.ms)).toEqual([COMPOSITION_SETTLE_MS])

    // Only after the settle window does live-preview unfreeze.
    h.runTimers()
    expect(h.frozen).toEqual([true, false])
    expect(h.texts).toEqual([["我们都", 3]])
  })

  test("handles delayed post-compositionend WebKit candidate flush without clobbering Hanzi", async () => {
    const h = harness("")
    h.setState({ compositionStarted: true })
    h.sync.onStart()
    h.setState({ composing: true, doc: "ni hao", head: 6 })
    h.sync.onUpdate(true, true, false)

    // compositionend fires while DOM still holds pinyin; WebKit flushes Hanzi moments later.
    h.setState({ compositionStarted: false, composing: false })
    h.sync.onEnd()
    expect(h.frozen).toEqual([true])

    // Delayed DOM mutation arrives before the 80ms settle timer.
    h.setState({ doc: "你好", head: 2 })
    h.sync.onUpdate(true, true, false)
    await Promise.resolve()
    expect(h.texts).toEqual([["你好", 2]])

    h.runTimers()
    expect(h.frozen).toEqual([true, false])
    expect(h.texts).toEqual([["你好", 2]])
  })

  test("cancels pending end timer when partial iOS candidate selection immediately starts a new composition", async () => {
    const h = harness("")
    h.setState({ compositionStarted: true })
    h.sync.onStart()
    h.setState({ composing: true, doc: "wo men yi qi", head: 12 })
    h.sync.onUpdate(true, true, false)

    // User picks "我们" while "yi qi" stays composing: compositionend immediately followed by compositionstart.
    h.setState({ compositionStarted: false, composing: false, doc: "我们yi qi", head: 7 })
    h.sync.onEnd()
    h.setState({ compositionStarted: true, composing: false })
    h.sync.onStart()

    await Promise.resolve()
    expect(h.timers.size).toBe(0)
    expect(h.frozen).toEqual([true])
    expect(h.texts).toEqual([])

    // Final candidate commits.
    h.setState({ compositionStarted: false, composing: false, doc: "我们一起", head: 4 })
    h.sync.onEnd()
    await Promise.resolve()
    h.runTimers()
    expect(h.frozen).toEqual([true, false])
    expect(h.texts).toEqual([["我们一起", 4]])
  })

  test("external replacements sync lastReported and dispose cancels pending timers", () => {
    const h = harness("draft")
    h.setState({ doc: "", head: 0 })
    h.sync.onUpdate(true, true, true)
    expect(h.texts).toEqual([])

    h.setState({ compositionStarted: true })
    h.sync.onStart()
    h.setState({ compositionStarted: false })
    h.sync.onEnd()
    expect(h.timers.size).toBe(1)

    h.sync.dispose()
    expect(h.timers.size).toBe(0)
    expect(h.frozen).toEqual([true])
  })
})

describe("composer right gutter", () => {
  test("keeps constant 1-button-column width across line wrap and expand/collapse", () => {
    for (const touch of [false, true]) {
      const a = composerGutter({ expanded: false, touch, multiline: false, running: false, canSend: true })
      const b = composerGutter({ expanded: false, touch, multiline: true, running: false, canSend: true })
      const c = composerGutter({ expanded: true, touch, multiline: true, running: false, canSend: true })
      expect(a.showExpand).toBe(false)
      expect(b.showExpand).toBe(true)
      expect(c.showExpand).toBe(true)
      expect(a.padRight).toBe(b.padRight)
      expect(b.padRight).toBe(c.padRight)
    }
  })
})

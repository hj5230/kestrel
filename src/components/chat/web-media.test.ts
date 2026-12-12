import { describe, expect, test } from "bun:test"
import type { StoredMessage } from "@shared/protocol"
import { collectAllowedImageUrls, collectTurnMedia } from "./web-media"
import { extractHtmlImages } from "../../../sidecar/tools/web"

function toolResult(seq: number, toolName: string, details: any): StoredMessage {
  return {
    seq,
    message: {
      role: "toolResult",
      toolCallId: `tc_${seq}`,
      toolName,
      content: [{ type: "text", text: "ok" }],
      isError: false,
      details,
      timestamp: seq,
    },
  }
}

function user(seq: number, text: string): StoredMessage {
  return { seq, message: { role: "user", content: text, timestamp: seq } }
}

function assistant(seq: number, text: string, stopReason: "stop" | "toolUse" = "stop"): StoredMessage {
  return {
    seq,
    message: {
      role: "assistant",
      content: [{ type: "text", text }],
      api: "openai",
      provider: "p",
      model: "m",
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      stopReason,
      timestamp: seq,
    },
  }
}

describe("web media extraction & whitelist", () => {
  test("collects normalized allowed image URLs and per-turn deduplicated sources", () => {
    const msgs: StoredMessage[] = [
      user(0, "tell me about kyoto"),
      assistant(1, "", "toolUse"),
      toolResult(2, "web_search", {
        results: [
          { title: "Kyoto Guide", url: "https://example.com/kyoto" },
          { title: "Duplicate", url: "https://example.com/kyoto" },
        ],
        images: [{ url: "https://img.example.com/a.jpg", description: "Torii" }],
      }),
      toolResult(3, "web_fetch", {
        url: "https://example.com/article",
        title: "Article",
        images: [
          { url: "https://img.example.com/a.jpg", description: "dup" },
          { url: "https://img.example.com/b.jpg", description: "Shrine" },
        ],
      }),
      assistant(4, "Here is Kyoto"),
      user(5, "now write a sort function"),
      assistant(6, "function sort() {}"),
    ]

    const allowed = collectAllowedImageUrls(msgs)
    expect([...allowed]).toEqual(["https://img.example.com/a.jpg", "https://img.example.com/b.jpg"])

    const bySeq = collectTurnMedia(msgs)
    expect(bySeq.get(4)).toEqual({
      sources: [
        { url: "https://example.com/kyoto", title: "Kyoto Guide" },
        { url: "https://example.com/article", title: "Article" },
      ],
      images: [
        { url: "https://img.example.com/a.jpg", description: "Torii" },
        { url: "https://img.example.com/b.jpg", description: "Shrine" },
      ],
    })
    expect(bySeq.get(6)).toBeUndefined()
  })

  test("extractHtmlImages captures og:image and main article images while filtering icons", () => {
    const html = `
      <html><head>
        <meta property="og:image" content="/hero.jpg" />
        <meta property="og:image:alt" content="Hero photo" />
      </head><body>
        <main>
          <img src="/logo.svg" alt="logo" />
          <img src="/tiny.png" width="24" height="24" alt="tiny" />
          <img src="https://cdn.example.com/photo.jpg" alt="Main photo" width="800" height="600" />
          <img src="data:image/png;base64,AAA" alt="inline" />
        </main>
      </body></html>`
    expect(extractHtmlImages(html, "https://site.example.com/post/1")).toEqual([
      { url: "https://site.example.com/hero.jpg", description: "Hero photo" },
      { url: "https://cdn.example.com/photo.jpg", description: "Main photo" },
    ])
  })
})

import { describe, expect, test } from "bun:test"
import { buildVisualSrcDoc, extractHtmlParts, readHostTheme } from "./visual-runtime"

describe("visual-runtime", () => {
  test("extractHtmlParts strips external CDN scripts/links and preserves inline styles & body", () => {
    const full = `<!DOCTYPE html><html><head>
      <script src="https://cdn.jsdelivr.net/npm/echarts/dist/echarts.min.js"></script>
      <link rel="stylesheet" href="https://cdn.example.com/app.css" />
      <style>.box { color: var(--fg); }</style>
    </head><body><div class="box">Hi</div><script>console.log(1)</script></body></html>`
    const parts = extractHtmlParts(full)
    expect(parts.headStyles).toContain(".box { color: var(--fg); }")
    expect(parts.body).toBe('<div class="box">Hi</div><script>console.log(1)</script>')
    expect(parts.headStyles + parts.body).not.toContain("cdn.jsdelivr.net")
    expect(parts.headStyles + parts.body).not.toContain("cdn.example.com")
  })

  test("buildVisualSrcDoc enforces offline CSP, escapes </script>, and injects requested libs", () => {
    const theme = readHostTheme()
    const doc = buildVisualSrcDoc({
      id: "vis-1",
      html: "<div>Chart</div>",
      libs: ["tailwind", "echarts"],
      scripts: { tailwind: "/*tw*/", echarts: "var x='</script><script>alert(1)'" },
      theme,
    })
    expect(doc).toContain("default-src 'none'")
    expect(doc).toContain("/*tw*/")
    expect(doc).toContain("<\\/script>")
    expect(doc).not.toContain("var x='</script><script>alert(1)'")
    expect(doc).toContain("kestrel-visual-height")
    expect(doc).toContain("--chart-1:#")
  })
})

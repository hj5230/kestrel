import { describe, expect, test } from "bun:test"
import { wrapTables } from "./markdown-table"

function parseSized(html: string) {
  const minMatch = html.match(/min-width:(\d+)px/)
  const cols = [...html.matchAll(/<col style="width:([\d.]+)%">/g)].map((m) => Number(m[1]))
  return {
    minWidth: minMatch ? Number(minMatch[1]) : null,
    colPcts: cols,
  }
}

describe("wrapTables", () => {
  test("prevents CJK description columns from collapsing beside long code headers", () => {
    const table = `<table>
      <thead><tr><th>相似度</th><th>文件（相对 <code>D:\\Legacy_phones\\Camera\\</code>）</th><th>内容</th></tr></thead>
      <tbody>
        <tr><td>0.533</td><td><code>norge\\20240502_134204.heic</code></td><td>2024-05-02 挪威，加油站屏幕反光里的你</td></tr>
        <tr><td>0.531</td><td><code>20190212_181725.jpg</code></td><td>2019-02-12 合照，右侧红蓝卫衣的是你</td></tr>
        <tr><td>0.520 / 0.500 / 0.490</td><td><code>20200906_100535.jpg</code>、<code>20200906_100408.jpg</code></td><td>2020-09-06 蓝底证件照风格三连拍</td></tr>
        <tr><td>0.459</td><td><code>P80401-131526.jpg</code></td><td>与家人的户外自拍（左二，深蓝红卫衣）</td></tr>
      </tbody>
    </table>`

    const out = wrapTables(table)
    expect(out).toContain('class="md-table-wrap"')
    expect(out).toContain('class="md-table-sized"')
    const { minWidth, colPcts } = parseSized(out)
    expect(minWidth).not.toBeNull()
    expect(colPcts.length).toBe(3)

    // Effective pixel widths at min-width:
    const colPx = colPcts.map((p) => (p / 100) * minWidth!)
    // First column stays compact (not bloated by one outlier row), third CJK column gets generous readable width (>= 200px)
    expect(colPx[0]).toBeGreaterThanOrEqual(70)
    expect(colPx[0]).toBeLessThanOrEqual(110)
    expect(colPx[1]).toBeGreaterThanOrEqual(200)
    expect(colPx[2]).toBeGreaterThanOrEqual(200)
  })

  test("keeps medium CJK headers wide enough to avoid 1-char vertical stacking", () => {
    const table = `<table>
      <thead><tr><th>模型</th><th>Index</th><th>每任务成本中位数</th><th>每任务耗时中位数</th></tr></thead>
      <tbody>
        <tr><td>DeepSeek-V3.2-Flash-1214 (Max) (开源 #3)</td><td>1,152</td><td>$0.15</td><td>5.9 min</td></tr>
        <tr><td>Kimi K3.1 Pro (Max) (开源 #2)</td><td>1,155</td><td>$1.51</td><td>9.0 min</td></tr>
      </tbody>
    </table>`

    const out = wrapTables(table)
    const { minWidth, colPcts } = parseSized(out)
    expect(minWidth).not.toBeNull()
    const colPx = colPcts.map((p) => (p / 100) * minWidth!)
    expect(colPx[0]).toBeGreaterThanOrEqual(200)
    expect(colPx[1]).toBeGreaterThanOrEqual(64)
    expect(colPx[2]).toBeGreaterThanOrEqual(140)
    expect(colPx[3]).toBeGreaterThanOrEqual(140)
  })

  test("keeps compact 2-column tables under mobile width so they fit without scrolling", () => {
    const table = `<table>
      <thead><tr><th>参数</th><th>说明</th></tr></thead>
      <tbody>
        <tr><td><code>timeout</code></td><td>超时时间（秒）</td></tr>
      </tbody>
    </table>`

    const out = wrapTables(table)
    const { minWidth, colPcts } = parseSized(out)
    expect(minWidth).not.toBeNull()
    expect(minWidth!).toBeLessThan(340)
    expect(colPcts.length).toBe(2)
  })

  test("falls back cleanly without fixed sizing when colspan/rowspan is present", () => {
    const table = `<table><tr><th colspan="2">Merged</th></tr><tr><td>A</td><td>B</td></tr></table>`
    const out = wrapTables(table)
    expect(out).toBe(`<div class="md-table-wrap">${table}</div>`)
  })
})

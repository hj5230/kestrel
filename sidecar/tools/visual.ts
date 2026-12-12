// Interactive inline HTML visualization tool: renders self-contained charts, diagrams and widgets in a
// sandboxed offline iframe with pre-bundled libraries (Tailwind CSS, ECharts, Mermaid).
import { Type } from "typebox";
import type { VisualDetails, VisualLib } from "../../shared/protocol";
import { defineTool, text, type KestrelTool } from "./types";

const MAX_HTML_CHARS = 160_000;
const KNOWN_LIBS = new Set<VisualLib>(["tailwind", "echarts", "mermaid"]);

export function normalizeVisualLibs(requested: unknown, html: string): VisualLib[] {
  const libs = new Set<VisualLib>(["tailwind"]);
  if (Array.isArray(requested)) {
    for (const item of requested) {
      if (typeof item === "string" && KNOWN_LIBS.has(item as VisualLib)) libs.add(item as VisualLib);
    }
  }
  if (/\becharts\b/.test(html)) libs.add("echarts");
  if (/\bmermaid\b/.test(html)) libs.add("mermaid");
  return [...libs];
}

export function createRenderVisualTool(): KestrelTool {
  return defineTool({
    name: "render_visual",
    label: "Render visual",
    category: "meta",
    description:
      "Render a self-contained static/interactive HTML visualization inline in the conversation inside an isolated offline iframe. " +
      "USE ONLY when a visual genuinely communicates better than text or Markdown alone: multi-point numeric charts/trends/distributions, " +
      "architecture/sequence/flow/state diagrams, or interactive calculators/simulators/visual explainers where seeing or tweaking values helps. " +
      "DO NOT use for simple Q&A, casual chat, short lists, code explanations, or simple 2–4 row Markdown tables; usually render at most 1 visual per reply unless asked.\n\n" +
      "Preloaded offline dependencies (NEVER add external CDN <script>/<link> tags, remote images, or fetch() calls — the sandbox CSP blocks all network access):\n" +
      "- tailwind (always preloaded): Tailwind CSS v4 utility classes.\n" +
      "- echarts (pass libs: [\"echarts\"], global `window.echarts`): Apache ECharts 6 for all data charts (bar, line, area, pie/donut, scatter, radar, heatmap, sankey, treemap, gauge, funnel, candlestick, graph). Always set `backgroundColor: 'transparent'`, `grid: { containLabel: true, ... }`, use `xAxis.type: 'category'` with `xAxis.data` for 1D series arrays (or `[x, y]` tuples for `type: 'value'`), and read colors from `window.kestrelTheme`.\n" +
      "- mermaid (pass libs: [\"mermaid\"], global `window.mermaid`): for flowcharts, sequence, state, ER, class, Gantt and mindmap diagrams. Put diagram syntax inside `<pre class=\"mermaid\">...</pre>` — the host auto-renders and auto-themes it (no manual `mermaid.initialize()` needed).\n" +
      "- Native HTML, CSS, inline SVG, <canvas>, and vanilla JS are built in.\n\n" +
      "Layout & theming rules:\n" +
      "- Use semantic CSS variables (`var(--bg)`, `var(--surface)`, `var(--border)`, `var(--fg)`, `var(--muted)`, `var(--accent)`, `var(--success)`, `var(--warning)`, `var(--danger)`, `var(--chart-1)`..`var(--chart-6)`) and `window.kestrelTheme` (`{ dark, fg, muted, border, surface, bg, accent, colors }`) instead of hardcoded light/dark colors like `bg-white`, `text-black`, or `bg-slate-900`.\n" +
      "- Give chart containers an explicit pixel height (e.g. `style=\"height: 300px\"`); NEVER use `h-screen` or `100vh` (breaks auto-sizing). Keep widgets compact (target 240–480px tall) and responsive down to 340px mobile width.\n" +
      "- ECharts instances created via `echarts.init(...)` auto-resize; on `window.addEventListener('themechange', ...)`, update chart options in place (never call `location.reload()`).",
    parameters: Type.Object({
      title: Type.String({ description: "Short clear title for the visualization (2–8 words)." }),
      html: Type.String({
        description:
          "Self-contained HTML body fragment (or full HTML document) with optional inline <style> and <script>. No external URLs or CDNs.",
      }),
      libs: Type.Optional(
        Type.Array(Type.Union([Type.Literal("tailwind"), Type.Literal("echarts"), Type.Literal("mermaid")]), {
          description: "Preloaded offline libraries to include. `tailwind` is always preloaded; add `echarts` for charts and/or `mermaid` for diagrams.",
        }),
      ),
      height: Type.Optional(
        Type.Integer({
          minimum: 160,
          maximum: 720,
          description: "Optional initial height hint in pixels (auto-sizes to content by default).",
        }),
      ),
    }),
    async execute(_id, params) {
      const html = params.html.trim();
      if (!html) throw new Error("Visualization HTML cannot be empty.");
      if (html.length > MAX_HTML_CHARS) throw new Error(`Visualization HTML is too large (max ${MAX_HTML_CHARS} chars).`);
      const title = params.title.trim() || "Visual";
      const libs = normalizeVisualLibs(params.libs, html);
      const details: VisualDetails = { title, html, libs, ...(params.height ? { height: params.height } : {}) };
      return {
        content: text(
          "Visual rendered inline for the user. Briefly highlight key takeaways in prose without repeating raw HTML or duplicating the full data table.",
        ),
        details,
      };
    },
  });
}

import DOMPurify from "dompurify"
import hljs from "highlight.js/lib/common"
import { Marked, type MarkedExtension } from "marked"
import { lang, t, t as t_ } from "./i18n"

// Replies follow Markdown's own line rules; what the user typed keeps every line break they made.
const marked = new Marked({ gfm: true, breaks: false })
const typed = new Marked({ gfm: true, breaks: true })

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)
}

/** lucide external-link, drawn in the text colour. */
const LINK_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>'

const extension: MarkedExtension = {
  renderer: {
    code({ text, lang }) {
      const language = (lang ?? "").trim().split(/\s+/)[0]
      let html: string
      try {
        html = language && hljs.getLanguage(language) ? hljs.highlight(text, { language }).value : escapeHtml(text)
      } catch {
        html = escapeHtml(text)
      }
      const label = escapeHtml(language || "text")
      return `<pre><div class="code-head"><span>${label}</span><button type="button" class="copy-code" data-copy>${t("common.copy")}</button></div><code class="hljs">${html}</code></pre>`
    },
    link({ href, title, tokens }) {
      const text = this.parser.parseInline(tokens)
      const t = title ? ` title="${escapeHtml(title)}"` : ""
      const link = `<a href="${escapeHtml(href)}"${t} target="_blank" rel="noreferrer">${text}</a>`
      // Web links get an icon after them that opens the page in the browser (handled in links.ts).
      if (!/^(https?:|mailto:)/i.test(href)) return link
      const label = escapeHtml(t_("link.open"))
      // An inline icon, not a CSS mask: WebKit paints every masked element on its own, which slowed scrolling
      // through replies with many links.
      return `${link}<button type="button" class="link-open" data-open-link="${escapeHtml(href)}" aria-label="${label}" title="${label}">${LINK_ICON}</button>`
    },
  },
}
marked.use(extension)
typed.use(extension)
// A pasted snippet of HTML is something the user is showing, not markup to render.
typed.use({ renderer: { html: ({ text }) => escapeHtml(text) } })

const cache = new Map<string, string>()

export function renderMarkdown(src: string, opts: { breaks?: boolean; partial?: boolean } = {}): string {
  const key = lang.value + (opts.breaks ? "\u0001" : "\u0000") + src
  const hit = cache.get(key)
  if (hit) return hit
  const raw = (opts.breaks ? typed : marked).parse(src, { async: false }) as string
  const html = DOMPurify.sanitize(raw, { ADD_ATTR: ["target", "data-copy", "data-open-link"] })
  // Text still being revealed changes every frame; caching it would only push finished replies out.
  if (opts.partial) return html
  if (cache.size > 400) cache.clear()
  cache.set(key, html)
  return html
}

export function highlight(code: string, language?: string): string {
  try {
    if (language && hljs.getLanguage(language)) return hljs.highlight(code, { language }).value
    return escapeHtml(code)
  } catch {
    return escapeHtml(code)
  }
}

export function languageFromPath(p: string): string | undefined {
  const ext = p.split(".").pop()?.toLowerCase() ?? ""
  const map: Record<string, string> = {
    ts: "typescript", tsx: "typescript", js: "javascript", jsx: "javascript", mjs: "javascript", cjs: "javascript",
    py: "python", rs: "rust", go: "go", java: "java", kt: "kotlin", swift: "swift", rb: "ruby", php: "php",
    c: "c", h: "c", cpp: "cpp", hpp: "cpp", cs: "csharp", css: "css", scss: "scss", html: "xml", xml: "xml", vue: "xml",
    json: "json", md: "markdown", yml: "yaml", yaml: "yaml", toml: "ini", ini: "ini", sh: "bash", zsh: "bash", bash: "bash",
    sql: "sql", lua: "lua", r: "r", diff: "diff",
  }
  return map[ext]
}

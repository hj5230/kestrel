import DOMPurify from "dompurify"
import hljs from "highlight.js/lib/common"
import { Marked, type MarkedExtension } from "marked"
import { lang, t, t as t_ } from "./i18n"
import { wrapTables } from "./markdown-table"

// Replies follow Markdown's own line rules; what the user typed keeps every line break they made.
const marked = new Marked({ gfm: true, breaks: false })
const typed = new Marked({ gfm: true, breaks: true })

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)
}

function normalizeHttpUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim())
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null
  } catch {
    return null
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "")
  } catch {
    return url
  }
}

/** lucide external-link, drawn in the text colour. */
const LINK_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>'

/** Scoped during synchronous marked.parse: only URLs in this set render as live <img> elements. */
let activeAllowedImages: ReadonlySet<string> | undefined

function renderWebLink(href: string, innerHtml: string, title?: string | null) {
  const tAttr = title ? ` title="${escapeHtml(title)}"` : ""
  const link = `<a href="${escapeHtml(href)}"${tAttr} target="_blank" rel="noreferrer">${innerHtml}</a>`
  if (!/^(https?:|mailto:)/i.test(href)) return link
  const label = escapeHtml(t_("link.open"))
  // An inline icon, not a CSS mask: WebKit paints every masked element on its own, which slowed scrolling
  // through replies with many links.
  return `${link}<button type="button" class="link-open" data-open-link="${escapeHtml(href)}" aria-label="${label}" title="${label}">${LINK_ICON}</button>`
}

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
      return renderWebLink(href, this.parser.parseInline(tokens), title)
    },
    image({ href, title, text }) {
      const normalized = normalizeHttpUrl(href)
      const alt = (text || title || "").trim()
      if (!normalized) return escapeHtml(alt)
      if (!activeAllowedImages?.has(normalized)) {
        return renderWebLink(normalized, escapeHtml(alt || hostOf(normalized)), title)
      }
      const escUrl = escapeHtml(normalized)
      const escAlt = escapeHtml(alt)
      const caption = alt ? `<figcaption>${escAlt}</figcaption>` : ""
      return `<figure class="md-figure"><button type="button" class="md-img-btn" data-img-src="${escUrl}" data-img-alt="${escAlt}"><img src="${escUrl}" alt="${escAlt}" decoding="async" referrerpolicy="no-referrer" /></button>${caption}</figure>`
    },
  },
}
marked.use(extension)
typed.use(extension)
// A pasted snippet of HTML is something the user is showing, not markup to render.
typed.use({ renderer: { html: ({ text }) => escapeHtml(text) } })

const FIGURE_ONLY_P = /<p>((?:\s*(?:<figure class="md-figure">[\s\S]*?<\/figure>)\s*(?:<br\s*\/?>)?\s*)+)<\/p>/g
const ADJACENT_FIGURES = /(?:<figure class="md-figure">[\s\S]*?<\/figure>(?:\s*<br\s*\/?>\s*|\s+)){1,}<figure class="md-figure">[\s\S]*?<\/figure>/g

/** Unwraps image-only paragraphs and groups consecutive figures into a horizontal gallery. */
function groupFigures(html: string): string {
  if (!html.includes('class="md-figure"')) return html
  const unwrapped = html.replace(FIGURE_ONLY_P, (_, inner: string) => inner.replace(/<br\s*\/?>/g, ""))
  return unwrapped.replace(ADJACENT_FIGURES, (run) => `<div class="md-gallery">${run.replace(/<br\s*\/?>/g, "")}</div>`)
}

const cache = new Map<string, string>()

export function renderMarkdown(
  src: string,
  opts: { breaks?: boolean; partial?: boolean; allowedImages?: ReadonlySet<string> } = {},
): string {
  const hasImageSyntax = src.includes("![")
  const canCache = !opts.partial && (!hasImageSyntax || !opts.allowedImages?.size)
  const key = lang.value + (opts.breaks ? "\u0001" : "\u0000") + src
  if (canCache) {
    const hit = cache.get(key)
    if (hit) return hit
  }
  activeAllowedImages = opts.allowedImages
  let raw: string
  try {
    raw = (opts.breaks ? typed : marked).parse(src, { async: false }) as string
  } finally {
    activeAllowedImages = undefined
  }
  const clean = DOMPurify.sanitize(raw, {
    ADD_ATTR: ["target", "data-copy", "data-open-link", "data-img-src", "data-img-alt", "referrerpolicy", "loading", "decoding"],
  })
  const html = wrapTables(groupFigures(clean))
  // Text still being revealed changes every frame; caching it would only push finished replies out.
  if (!canCache) return html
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
  const base = (p.split(/[\\/]/).pop() ?? p).toLowerCase()
  if (base === "dockerfile" || base.startsWith("dockerfile.")) return "dockerfile"
  if (base === "makefile" || base === "gnumakefile") return "makefile"
  const dot = base.lastIndexOf(".")
  const ext = dot > 0 ? base.slice(dot + 1) : ""
  const map: Record<string, string> = {
    ts: "typescript", tsx: "typescript", mts: "typescript", cts: "typescript",
    js: "javascript", jsx: "javascript", mjs: "javascript", cjs: "javascript",
    py: "python", rs: "rust", go: "go", java: "java", kt: "kotlin", kts: "kotlin", swift: "swift", rb: "ruby", php: "php",
    c: "c", h: "c", cpp: "cpp", cc: "cpp", cxx: "cpp", hpp: "cpp", cs: "csharp",
    css: "css", scss: "scss", less: "less", html: "xml", htm: "xml", xml: "xml", svg: "xml", vue: "xml", svelte: "xml",
    json: "json", jsonl: "json", jsonc: "json", md: "markdown", markdown: "markdown", mdx: "markdown",
    yml: "yaml", yaml: "yaml", toml: "ini", ini: "ini", cfg: "ini", conf: "ini", env: "ini", properties: "ini",
    sh: "bash", zsh: "bash", bash: "bash", ps1: "powershell", bat: "dos", cmd: "dos",
    sql: "sql", lua: "lua", r: "r", diff: "diff", patch: "diff", graphql: "graphql", gql: "graphql",
  }
  return map[ext]
}

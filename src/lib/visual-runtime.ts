// Offline sandboxed HTML visualization runtime: lazily loads bundled libraries (Tailwind CSS, ECharts, Mermaid)
// as raw JS text and builds a strict-CSP srcDoc with live theme sync, auto-resize, and error reporting.
import type { VisualLib } from "@shared/protocol"

export interface VisualTheme {
  dark: boolean
  bg: string
  surface: string
  border: string
  fg: string
  muted: string
  accent: string
  success: string
  warning: string
  danger: string
  colors: string[]
  fontSans: string
  fontMono: string
}

const LIB_URLS: Record<VisualLib, () => Promise<string>> = {
  tailwind: () => import("@tailwindcss/browser?url").then((m) => m.default),
  echarts: () => import("echarts/dist/echarts.min.js?url").then((m) => m.default),
  mermaid: () => import("mermaid/dist/mermaid.min.js?url").then((m) => m.default),
}

const libCache = new Map<VisualLib, Promise<string>>()

/** Fetch a bundled visual library once from Kestrel's own origin and cache its source in memory. */
export async function loadVisualLibs(libs: VisualLib[]): Promise<Partial<Record<VisualLib, string>>> {
  const unique = [...new Set(libs)]
  const entries = await Promise.all(
    unique.map(async (lib) => {
      let pending = libCache.get(lib)
      if (!pending) {
        pending = LIB_URLS[lib]().then(async (url) => {
          const res = await fetch(url)
          if (!res.ok) throw new Error(`Failed to load ${lib} (${res.status})`)
          return res.text()
        })
        libCache.set(lib, pending)
      }
      try {
        return [lib, await pending] as const
      } catch (err) {
        libCache.delete(lib)
        throw err
      }
    }),
  )
  return Object.fromEntries(entries)
}

/** Exact hex/rgba tokens matching Kestrel's light/dark palette (safe for ECharts zrender & Mermaid). */
export function readHostTheme(): VisualTheme {
  const dark = typeof document !== "undefined" && document.documentElement.classList.contains("dark")
  const cs = typeof document !== "undefined" ? getComputedStyle(document.documentElement) : null
  const fontSans = cs?.getPropertyValue("--app-font-sans").trim() || "system-ui, -apple-system, sans-serif"
  const fontMono = cs?.getPropertyValue("--app-font-mono").trim() || "ui-monospace, SFMono-Regular, Menlo, monospace"
  if (dark) {
    return {
      dark: true,
      bg: "#141414",
      surface: "#1c1c1c",
      border: "rgba(255, 255, 255, 0.11)",
      fg: "#f4f4f5",
      muted: "#a1a1aa",
      accent: "#3987e5",
      success: "#3fb984",
      warning: "#e0a938",
      danger: "#e05a4f",
      colors: ["#3987e5", "#199e70", "#e0a938", "#a875f5", "#e06c50", "#d55181"],
      fontSans,
      fontMono,
    }
  }
  return {
    dark: false,
    bg: "#ffffff",
    surface: "#f7f7f8",
    border: "#e4e4e7",
    fg: "#18181b",
    muted: "#71717a",
    accent: "#2a78d6",
    success: "#1f9d68",
    warning: "#c98500",
    danger: "#d1433a",
    colors: ["#2a78d6", "#1baf7a", "#eda100", "#8b5cf6", "#eb6834", "#e87ba4"],
    fontSans,
    fontMono,
  }
}

const EXT_SCRIPT = /<script\b[^>]*\bsrc\s*=\s*["'][^"']+["'][^>]*>[\s\S]*?<\/script>/gi
const EXT_LINK = /<link\b[^>]*\bhref\s*=\s*["']https?:\/\/[^"']+["'][^>]*\/?>/gi

/** Accepts either an HTML fragment or full document; strips external CDN tags and extracts head styles. */
export function extractHtmlParts(raw: string): { headStyles: string; body: string } {
  const cleaned = raw.replace(EXT_SCRIPT, "").replace(EXT_LINK, "")
  const headMatch = /<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(cleaned)
  const headStyles = headMatch ? (headMatch[1].match(/<style\b[^>]*>[\s\S]*?<\/style>/gi) ?? []).join("\n") : ""
  const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(cleaned)
  if (bodyMatch) return { headStyles, body: bodyMatch[1].trim() }
  const stripped = cleaned
    .replace(/<!doctype[^>]*>/gi, "")
    .replace(/<head\b[^>]*>[\s\S]*?<\/head>/gi, "")
    .replace(/<\/?(?:html|body)\b[^>]*>/gi, "")
    .trim()
  return { headStyles, body: stripped }
}

const escapeInlineScript = (code: string) => code.replace(/<\/script/gi, "<\\/script")

function themeCssVars(t: VisualTheme): string {
  return [
    `--bg:${t.bg}`, `--background:${t.bg}`, `--surface:${t.surface}`, `--card:${t.surface}`,
    `--border:${t.border}`, `--card-border:${t.border}`, `--fg:${t.fg}`, `--foreground:${t.fg}`,
    `--muted:${t.muted}`, `--muted-foreground:${t.muted}`, `--accent:${t.accent}`, `--primary:${t.accent}`,
    `--success:${t.success}`, `--warning:${t.warning}`, `--danger:${t.danger}`, `--destructive:${t.danger}`,
    ...t.colors.map((c, i) => `--chart-${i + 1}:${c}`),
    `--font-sans:${t.fontSans}`, `--font-mono:${t.fontMono}`,
  ].join(";")
}

function hostBridgeScript(id: string, theme: VisualTheme): string {
  return `(function(){
var ID=${JSON.stringify(id)};
function applyTheme(t){
  window.kestrelTheme=t;
  var r=document.documentElement;
  r.classList.toggle("dark",!!t.dark);
  r.classList.toggle("light",!t.dark);
  var pairs=[["--bg",t.bg],["--background",t.bg],["--surface",t.surface],["--card",t.surface],["--border",t.border],["--card-border",t.border],["--fg",t.fg],["--foreground",t.fg],["--muted",t.muted],["--muted-foreground",t.muted],["--accent",t.accent],["--primary",t.accent],["--success",t.success],["--warning",t.warning],["--danger",t.danger],["--destructive",t.danger]];
  for(var i=0;i<t.colors.length;i++)pairs.push(["--chart-"+(i+1),t.colors[i]]);
  for(var j=0;j<pairs.length;j++)r.style.setProperty(pairs[j][0],pairs[j][1]);
}
applyTheme(${JSON.stringify(theme)});
var charts=[];
if(window.echarts&&typeof window.echarts.init==="function"){
  var origInit=window.echarts.init.bind(window.echarts);
  window.echarts.init=function(dom,th,opts){
    var inst=origInit(dom,th,opts);
    if(inst&&dom&&typeof ResizeObserver!=="undefined"){
      var ro=new ResizeObserver(function(){try{if(!inst.isDisposed())inst.resize();}catch(e){}});
      ro.observe(dom);
      charts.push(inst);
    }
    return inst;
  };
}
function renderMermaid(){
  if(!window.mermaid)return;
  var nodes=document.querySelectorAll("pre.mermaid,div.mermaid");
  if(!nodes.length)return;
  var t=window.kestrelTheme;
  try{
    window.mermaid.initialize({
      startOnLoad:false,
      securityLevel:"strict",
      theme:t.dark?"dark":"default",
      themeVariables:{background:"transparent",primaryColor:t.surface,primaryTextColor:t.fg,primaryBorderColor:t.accent,lineColor:t.muted,secondaryColor:t.surface,tertiaryColor:t.bg,fontFamily:t.fontSans}
    });
    for(var i=0;i<nodes.length;i++){
      var el=nodes[i];
      if(!el.dataset.mermaidSrc)el.dataset.mermaidSrc=el.textContent||"";
      el.removeAttribute("data-processed");
      el.textContent=el.dataset.mermaidSrc;
    }
    var p=window.mermaid.run({nodes:nodes});
    if(p&&p.then)p.then(postHeight).catch(function(err){postErr(err);});
  }catch(err){postErr(err);}
}
var lastH=0;
function postHeight(){
  var body=document.body,doc=document.documentElement;
  if(!body||!doc)return;
  var h=Math.ceil(Math.max(body.scrollHeight,body.offsetHeight,doc.scrollHeight));
  if(h>0&&Math.abs(h-lastH)>1){lastH=h;window.parent.postMessage({type:"kestrel-visual-height",id:ID,height:h},"*");}
}
function postErr(e){
  var msg=e&&(e.message||e.reason&&e.reason.message||String(e.reason||e))||"Script error";
  window.parent.postMessage({type:"kestrel-visual-error",id:ID,message:String(msg).slice(0,400)},"*");
}
window.addEventListener("error",function(e){postErr(e.error||e.message);});
window.addEventListener("unhandledrejection",function(e){postErr(e.reason);});
window.addEventListener("message",function(e){
  if(!e.data||e.data.id!==ID)return;
  if(e.data.type==="kestrel-theme"&&e.data.theme){
    applyTheme(e.data.theme);
    renderMermaid();
    window.dispatchEvent(new CustomEvent("themechange",{detail:window.kestrelTheme}));
    for(var i=0;i<charts.length;i++){try{if(!charts[i].isDisposed())charts[i].resize();}catch(err){}}
    setTimeout(postHeight,40);
  }
});
document.addEventListener("DOMContentLoaded",function(){
  renderMermaid();
  postHeight();
  setTimeout(postHeight,120);
  setTimeout(postHeight,450);
  if(typeof ResizeObserver!=="undefined"&&document.body){new ResizeObserver(postHeight).observe(document.body);}
  if(typeof MutationObserver!=="undefined"&&document.body){new MutationObserver(postHeight).observe(document.body,{childList:true,subtree:true,attributes:true});}
});
})();`
}

export function buildVisualSrcDoc(opts: {
  id: string
  html: string
  libs: VisualLib[]
  scripts: Partial<Record<VisualLib, string>>
  theme: VisualTheme
}): string {
  const { headStyles, body } = extractHtmlParts(opts.html)
  const libTags = opts.libs
    .map((lib) => opts.scripts[lib])
    .filter((code): code is string => !!code)
    .map((code) => `<script>${escapeInlineScript(code)}</script>`)
    .join("\n")
  const cls = opts.theme.dark ? "dark" : "light"
  return `<!DOCTYPE html>
<html class="${cls}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:;" />
<style>
:root{${themeCssVars(opts.theme)}}
*,*::before,*::after{box-sizing:border-box}
html,body{margin:0;padding:0;background:transparent;color:var(--fg);font-family:var(--font-sans);font-size:14px;line-height:1.5;-webkit-font-smoothing:antialiased}
body{padding:14px 16px;overflow-x:auto}
pre.mermaid,div.mermaid{display:flex;justify-content:center;background:transparent;margin:0;overflow-x:auto}
pre.mermaid svg,div.mermaid svg{max-width:100%;height:auto}
input[type="range"]{accent-color:var(--accent)}
button{cursor:pointer}
</style>
${libTags}
<script>${escapeInlineScript(hostBridgeScript(opts.id, opts.theme))}</script>
${headStyles}
</head>
<body>${body}</body>
</html>`
}

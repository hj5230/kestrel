// Fixed visual-area sizing, background dimension probing, and skeleton-to-image morphing for Markdown images.

export const TARGET_VISUAL_AREA = 92_160
export const GALLERY_VISUAL_AREA = 38_400
export const DEFAULT_SKELETON_RATIO = 1.6

const MIN_RATIO = 0.42
const MAX_RATIO = 2.6

interface CachedDim {
  w: number
  h: number
  broken?: boolean
}

const dimCache = new Map<string, CachedDim>()
const probing = new Set<string>()

/** Computes width & height with constant perceptual area regardless of source image pixel resolution. */
export function computeImageBox(
  ratio: number,
  containerWidth: number,
  gallery = false,
): { width: number; height: number } {
  const validRatio = Number.isFinite(ratio) && ratio > 0 ? ratio : DEFAULT_SKELETON_RATIO
  const r = Math.min(MAX_RATIO, Math.max(MIN_RATIO, validRatio))
  const avail = Math.max(180, containerWidth > 0 ? containerWidth : 520)
  const area = gallery
    ? Math.min(GALLERY_VISUAL_AREA, 0.34 * avail * avail)
    : Math.min(TARGET_VISUAL_AREA, 0.55 * avail * avail)
  let width = Math.round(Math.sqrt(area * r))
  if (width > avail) width = Math.floor(avail)
  const height = Math.max(84, Math.round(width / r))
  return { width, height }
}

/** Proactively probes image headers from allowed tool URLs so dimensions are often ready before ![alt](url) streams. */
export function preloadAllowedImages(urls?: ReadonlySet<string>) {
  if (!urls?.size || typeof Image === "undefined") return
  for (const url of urls) {
    if (dimCache.has(url) || probing.has(url)) continue
    probing.add(url)
    const probe = new Image()
    probe.referrerPolicy = "no-referrer"
    probe.decoding = "async"
    let timer = 0
    const done = () => {
      if (timer) clearInterval(timer)
      probing.delete(url)
    }
    const capture = () => {
      if (probe.naturalWidth > 0 && probe.naturalHeight > 0) {
        dimCache.set(url, { w: probe.naturalWidth, h: probe.naturalHeight })
        done()
        return true
      }
      return false
    }
    probe.onload = () => {
      capture()
      done()
    }
    probe.onerror = done
    probe.src = url
    if (!capture()) {
      let ticks = 0
      timer = window.setInterval(() => {
        if (capture() || ++ticks > 80) done()
      }, 50)
    }
  }
}

function applyFigureSize(figure: HTMLElement, btn: HTMLElement, containerWidth: number, dim: CachedDim | undefined) {
  const inGallery = !!figure.closest(".md-gallery")
  const hasReal = !!(dim && dim.w > 0 && dim.h > 0)
  const ratio = hasReal ? dim!.w / dim!.h : DEFAULT_SKELETON_RATIO
  const { width, height } = computeImageBox(ratio, containerWidth, inGallery)
  btn.style.width = `${width}px`
  btn.style.height = `${height}px`
  figure.style.width = `${width}px`
  btn.dataset.hasRealSize = hasReal ? "true" : "false"
}

export function syncMarkdownImages(root: HTMLElement, animateAppear: boolean) {
  const revealLoaded = (btn: HTMLElement) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        btn.dataset.state = "loaded"
      })
    })
  }

  const cw = root.clientWidth || root.getBoundingClientRect().width || 520
  root.querySelectorAll<HTMLElement>(".md-figure").forEach((figure) => {
    if (figure.dataset.broken === "true") return
    const btn = figure.querySelector<HTMLElement>(".md-img-btn")
    const img = btn?.querySelector<HTMLImageElement>("img")
    if (!btn || !img) return
    const src = btn.dataset.imgSrc || img.currentSrc || img.src
    const cached = src ? dimCache.get(src) : undefined
    if (cached?.broken) {
      figure.dataset.broken = "true"
      return
    }
    if (img.naturalWidth > 0 && img.naturalHeight > 0 && src) {
      dimCache.set(src, { w: img.naturalWidth, h: img.naturalHeight })
    }
    applyFigureSize(figure, btn, cw, src ? dimCache.get(src) : undefined)
    if (!btn.dataset.state) {
      if (img.complete && img.naturalWidth > 0 && !animateAppear) {
        btn.dataset.instant = "true"
        btn.dataset.state = "loaded"
      } else {
        btn.dataset.state = "loading"
        if (img.complete && img.naturalWidth > 0) revealLoaded(btn)
      }
    } else if (btn.dataset.state === "loading" && img.complete && img.naturalWidth > 0) {
      revealLoaded(btn)
    }
  })
}

export function observeMarkdownImages(root: HTMLElement): () => void {
  const measureWidth = () => root.clientWidth || root.getBoundingClientRect().width || 520

  const onLoad = (e: Event) => {
    const img = e.target as HTMLImageElement | null
    if (img?.tagName !== "IMG") return
    const figure = img.closest<HTMLElement>(".md-figure")
    const btn = img.closest<HTMLElement>(".md-img-btn")
    if (!figure || !btn) return
    const src = btn.dataset.imgSrc || img.currentSrc || img.src
    if (img.naturalWidth > 0 && img.naturalHeight > 0 && src) {
      dimCache.set(src, { w: img.naturalWidth, h: img.naturalHeight })
    }
    applyFigureSize(figure, btn, measureWidth(), src ? dimCache.get(src) : undefined)
    requestAnimationFrame(() => {
      btn.dataset.state = "loaded"
    })
  }

  const onError = (e: Event) => {
    const img = e.target as HTMLImageElement | null
    if (img?.tagName !== "IMG") return
    const figure = img.closest<HTMLElement>(".md-figure")
    const btn = img.closest<HTMLElement>(".md-img-btn")
    const src = btn?.dataset.imgSrc || img.src
    if (src) dimCache.set(src, { w: 0, h: 0, broken: true })
    if (figure) figure.dataset.broken = "true"
    else img.style.display = "none"
  }

  // Poll pending images for early header dimensions so the skeleton morphs before full download finishes.
  const poll = window.setInterval(() => {
    const pending = root.querySelectorAll<HTMLElement>('.md-img-btn[data-state="loading"]')
    if (!pending.length) return
    const cw = measureWidth()
    pending.forEach((btn) => {
      const img = btn.querySelector("img")
      const figure = btn.closest<HTMLElement>(".md-figure")
      if (!img || !figure) return
      const src = btn.dataset.imgSrc || img.src
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        if (src) dimCache.set(src, { w: img.naturalWidth, h: img.naturalHeight })
        if (btn.dataset.hasRealSize !== "true") {
          applyFigureSize(figure, btn, cw, src ? dimCache.get(src) : undefined)
        }
        if (img.complete) btn.dataset.state = "loaded"
      }
    })
  }, 60)

  let lastWidth = Math.round(measureWidth())
  let resizeFrame = 0
  const ro = new ResizeObserver(() => {
    const cw = Math.round(measureWidth())
    if (cw <= 0 || Math.abs(cw - lastWidth) < 2) return
    lastWidth = cw
    root.dataset.resizing = "true"
    root.querySelectorAll<HTMLElement>(".md-figure").forEach((figure) => {
      if (figure.dataset.broken === "true") return
      const btn = figure.querySelector<HTMLElement>(".md-img-btn")
      if (!btn) return
      const src = btn.dataset.imgSrc ?? ""
      applyFigureSize(figure, btn, cw, src ? dimCache.get(src) : undefined)
    })
    cancelAnimationFrame(resizeFrame)
    resizeFrame = requestAnimationFrame(() => {
      delete root.dataset.resizing
    })
  })
  ro.observe(root)

  root.addEventListener("load", onLoad, true)
  root.addEventListener("error", onError, true)
  return () => {
    clearInterval(poll)
    cancelAnimationFrame(resizeFrame)
    ro.disconnect()
    root.removeEventListener("load", onLoad, true)
    root.removeEventListener("error", onError, true)
  }
}

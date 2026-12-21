// Reconciles rendered Markdown HTML in place so live .md-figure nodes stay attached across streaming repaints.

function figureSrc(fig: Element): string {
  return (fig.querySelector("[data-img-src]") as HTMLElement | null)?.dataset.imgSrc ?? ""
}

function syncCaption(liveFig: HTMLElement, nextFig: HTMLElement) {
  const liveBtn = liveFig.querySelector<HTMLElement>("[data-img-src]")
  const nextBtn = nextFig.querySelector<HTMLElement>("[data-img-src]")
  if (liveBtn && nextBtn && liveBtn.dataset.imgAlt !== nextBtn.dataset.imgAlt) {
    liveBtn.dataset.imgAlt = nextBtn.dataset.imgAlt ?? ""
    const img = liveBtn.querySelector("img")
    if (img) img.alt = nextBtn.dataset.imgAlt ?? ""
  }
  const liveCap = liveFig.querySelector("figcaption")
  const nextCap = nextFig.querySelector("figcaption")
  if (nextCap && liveCap) {
    if (liveCap.textContent !== nextCap.textContent) liveCap.textContent = nextCap.textContent
  } else if (nextCap && !liveCap) {
    liveFig.appendChild(nextCap)
  } else if (!nextCap && liveCap) {
    liveCap.remove()
  }
}

function syncChildren(parent: HTMLElement, desired: ChildNode[], kept: ReadonlySet<Node>) {
  let cursor: ChildNode | null = parent.firstChild
  for (const target of desired) {
    while (cursor && cursor !== target && !kept.has(cursor)) {
      const doomed = cursor
      cursor = cursor.nextSibling
      doomed.remove()
    }
    if (cursor === target) {
      cursor = cursor.nextSibling
    } else {
      parent.insertBefore(target, cursor)
    }
  }
  while (cursor) {
    const doomed = cursor
    cursor = cursor.nextSibling
    doomed.remove()
  }
}

/** Updates rendered Markdown HTML while keeping live .md-figure nodes attached so skeleton/fade transitions never reset mid-stream. */
export function reconcileMarkdownHtml(root: HTMLElement, html: string) {
  if (!root.querySelector(".md-figure")) {
    root.innerHTML = html
    return
  }
  const tpl = document.createElement("template")
  tpl.innerHTML = html
  const figurePool = new Map<string, HTMLElement[]>()
  root.querySelectorAll<HTMLElement>(".md-figure").forEach((fig) => {
    const src = figureSrc(fig)
    if (!src) return
    const list = figurePool.get(src)
    if (list) list.push(fig)
    else figurePool.set(src, [fig])
  })
  const galleryPool = Array.from(root.querySelectorAll<HTMLElement>(":scope > .md-gallery"))

  const claimFigure = (nextFig: HTMLElement): { node: HTMLElement; reused: boolean } => {
    const src = figureSrc(nextFig)
    const queue = src ? figurePool.get(src) : undefined
    const live = queue?.shift()
    if (!live) return { node: nextFig, reused: false }
    syncCaption(live, nextFig)
    return { node: live, reused: true }
  }

  const keptTop = new Set<Node>()
  const desiredTop: ChildNode[] = []
  for (const child of Array.from(tpl.content.childNodes)) {
    if (child.nodeType === Node.ELEMENT_NODE) {
      const el = child as HTMLElement
      if (el.classList.contains("md-figure")) {
        const { node, reused } = claimFigure(el)
        if (reused) keptTop.add(node)
        desiredTop.push(node)
        continue
      }
      if (el.classList.contains("md-gallery")) {
        const liveGallery = galleryPool.shift()
        const keptInner = new Set<Node>()
        const desiredInner: ChildNode[] = []
        for (const inner of Array.from(el.children)) {
          if (inner.classList.contains("md-figure")) {
            const { node, reused } = claimFigure(inner as HTMLElement)
            if (reused && liveGallery && node.parentElement === liveGallery) keptInner.add(node)
            desiredInner.push(node)
          }
        }
        if (liveGallery) {
          syncChildren(liveGallery, desiredInner, keptInner)
          keptTop.add(liveGallery)
          desiredTop.push(liveGallery)
        } else {
          el.replaceChildren(...desiredInner)
          desiredTop.push(el)
        }
        continue
      }
    }
    desiredTop.push(child)
  }
  syncChildren(root, desiredTop, keptTop)
}

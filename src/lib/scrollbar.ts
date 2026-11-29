// The width a classic scrollbar takes, as --scrollbar-w on the root. The transcript reserves it on both sides
// (scrollbar-gutter: stable both-edges) so its column stays centred; the dock below adds the same inset so the
// composer lines up with the text. Overlay scrollbars (iOS, macOS by default) measure 0.
export function trackScrollbarWidth() {
  const measure = () => {
    const probe = document.createElement("div")
    probe.style.cssText = "position:absolute;visibility:hidden;width:100px;height:100px;overflow:scroll;top:-200px"
    document.body.appendChild(probe)
    const width = probe.offsetWidth - probe.clientWidth
    probe.remove()
    document.documentElement.style.setProperty("--scrollbar-w", `${width}px`)
  }
  measure()
  // The system setting can change while the app runs; a resize is a cheap moment to check again.
  window.addEventListener("resize", measure)
}

// Tiny non-interactive replacements for inactive list/task syntax. No HTML rendering, image loading or
// focusable controls inside the editing surface; entering the item reveals its editable Markdown again.
import { WidgetType } from "@codemirror/view"

export class MarkerWidget extends WidgetType {
  constructor(readonly kind: "bullet" | "task", readonly checked = false) { super() }
  eq(other: MarkerWidget) { return other.kind === this.kind && other.checked === this.checked }
  toDOM() {
    const span = document.createElement("span")
    span.className = this.kind === "bullet" ? "cm-md-bullet" : `cm-md-task${this.checked ? " cm-md-task-checked" : ""}`
    span.textContent = this.kind === "bullet" ? "•" : this.checked ? "☑" : "☐"
    span.setAttribute("aria-label", this.kind === "bullet" ? "•" : this.checked ? "[x]" : "[ ]")
    return span
  }
}

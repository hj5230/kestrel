// Shared bindings for native menu items and keyboard shortcuts; operations live in the registry.
import { Events, invoke } from "./application"
import { settings } from "./application/state"
import { UI_SCALES } from "./appearance"

/** One step up or down the interface scale; 0 goes back to 100%. */
function zoom(dir: 1 | -1 | 0) {
  const now = settings.value?.uiScale ?? 1
  const i = UI_SCALES.findIndex((z) => z >= now - 0.001)
  const next = dir === 0 ? 1 : UI_SCALES[Math.min(UI_SCALES.length - 1, Math.max(0, (i < 0 ? UI_SCALES.length - 1 : i) + dir))]
  return invoke(Events["settings.update"], { uiScale: next })
}

export const appActions = {
  newSession: () => invoke(Events["navigation.go"], { name: "home" }),
  search: () => invoke(Events["palette.toggle"]),
  settings: () => invoke(Events["navigation.go"], { name: "settings" }),
  closeSettings: () => invoke(Events["navigation.closeSettings"]),
  about: () => invoke(Events["navigation.go"], { name: "settings", tab: "about" }),
  toggleSidebar: () => invoke(Events["sidebar.toggle"]),
  zoom,
}

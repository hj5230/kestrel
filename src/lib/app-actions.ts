// What the app menu and the keyboard shortcuts both do, so the two never drift apart. The sidebar's state lives
// in its React context, so it is asked to toggle through a counter it watches.
import { signal } from "@preact/signals"
import { backRoute, paletteOpen, route } from "./store"

export const sidebarToggleRequests = signal(0)

export const appActions = {
  newSession: () => (route.value = { name: "home" }),
  search: () => (paletteOpen.value = !paletteOpen.value),
  settings: () => (route.value = { name: "settings" }),
  closeSettings: () => (route.value = backRoute.value),
  about: () => (route.value = { name: "settings", tab: "about" }),
  toggleSidebar: () => sidebarToggleRequests.value++,
}

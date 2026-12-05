// Shared bindings for native menu items and keyboard shortcuts; operations live in the registry.
import { Events, invoke } from "./application"

export const appActions = {
  newSession: () => invoke(Events["navigation.go"], { name: "home" }),
  search: () => invoke(Events["palette.toggle"]),
  settings: () => invoke(Events["navigation.go"], { name: "settings" }),
  closeSettings: () => invoke(Events["navigation.closeSettings"]),
  about: () => invoke(Events["navigation.go"], { name: "settings", tab: "about" }),
  toggleSidebar: () => invoke(Events["sidebar.toggle"]),
}

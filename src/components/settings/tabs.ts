// The settings sections in sidebar order: one row per section, its icon, and which platform shows it. Pairing phones
// is managed on the Mac (Connectivity there); the phone's Connectivity shows which Mac it drives.
import { BrainIcon, CableIcon, InfoIcon, KeyboardIcon, PuzzleIcon, ServerIcon, ShieldCheckIcon, SlidersHorizontalIcon, SparklesIcon, UserRoundPenIcon } from "lucide-react"
import { isMobileApp } from "@/lib/platform"

export type SettingsTab =
  | "general" | "providers" | "permissions" | "personalization" | "capabilities"
  | "plugins" | "memory" | "connectivity" | "shortcuts" | "about"

export const SETTINGS_TABS: { key: SettingsTab; icon: typeof InfoIcon }[] = [
  { key: "general", icon: SlidersHorizontalIcon },
  { key: "providers", icon: ServerIcon },
  { key: "permissions", icon: ShieldCheckIcon },
  { key: "personalization", icon: UserRoundPenIcon },
  { key: "capabilities", icon: SparklesIcon },
  { key: "plugins", icon: PuzzleIcon },
  { key: "memory", icon: BrainIcon },
  { key: "connectivity", icon: CableIcon },
  // A phone has no keyboard shortcuts to change.
  ...(!isMobileApp ? [{ key: "shortcuts" as const, icon: KeyboardIcon }] : []),
  { key: "about", icon: InfoIcon },
]

/** Old section names, so links and saved routes from earlier versions still land in the right place. */
const MOVED: Record<string, SettingsTab> = {
  models: "providers", automation: "general", instructions: "personalization", skills: "capabilities", mcp: "capabilities",
  execution: "plugins", history: "memory", mobile: "connectivity", connection: "connectivity",
}

export function settingsTab(tab: string | undefined): SettingsTab {
  if (!tab) return "general"
  if (SETTINGS_TABS.some((t) => t.key === tab)) return tab as SettingsTab
  return MOVED[tab] ?? "general"
}

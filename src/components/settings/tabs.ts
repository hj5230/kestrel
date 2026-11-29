// The settings sections in sidebar order. Pairing phones is managed on the Mac; the phone shows which Mac it drives.
import { BookTextIcon, BoxesIcon, BrainIcon, HistoryIcon, InfoIcon, LaptopIcon, PaletteIcon, PlugIcon, ShieldCheckIcon, ShrinkIcon, SmartphoneIcon, SparklesIcon, TerminalSquareIcon } from "lucide-react"
import { isMobileApp } from "@/lib/platform"

export const SETTINGS_TABS = [
  { key: "general", icon: PaletteIcon },
  { key: "execution", icon: TerminalSquareIcon },
  { key: "automation", icon: ShrinkIcon },
  { key: "models", icon: BoxesIcon },
  { key: "mcp", icon: PlugIcon },
  { key: "skills", icon: SparklesIcon },
  { key: "instructions", icon: BookTextIcon },
  { key: "memory", icon: BrainIcon },
  { key: "history", icon: HistoryIcon },
  { key: "permissions", icon: ShieldCheckIcon },
  ...(!isMobileApp ? [{ key: "mobile", icon: SmartphoneIcon }] : []),
  ...(isMobileApp ? [{ key: "connection", icon: LaptopIcon }] : []),
  { key: "about", icon: InfoIcon },
]

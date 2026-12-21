import { useEffect } from "preact/hooks"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { AppSidebar } from "@/components/app-sidebar"
import { CommandPalette } from "@/components/command-palette"
import { LinkMenu } from "@/components/link-menu"
import { MediaPreview } from "@/components/media-preview"
import { BootScreen } from "@/components/boot-screen"
import { PairScreen } from "@/components/pair-screen"
import { ErrorBoundary } from "@/components/error-boundary"
import { ChatView } from "@/components/chat/chat-view"
import { HomeView } from "@/pages/home"
import { SchedulePage } from "@/pages/schedule"
import { UsagePage } from "@/pages/usage"
import { SettingsPage } from "@/pages/settings"
import { isMacDesktop, isMobileApp, isPhoneShell } from "@/lib/platform"
import { shortcutFor } from "@/lib/shortcuts"
import { addingMac, backRoute, bootError, deviceRevoked, pairedMac, paletteOpen, route, settings } from "@/lib/application/state"

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // The macOS menu bar owns these keys there; this handles Windows/Linux, the browser and the phone's hardware keyboard.
      if (isMacDesktop || e.defaultPrevented) return
      const action = shortcutFor(e, settings.peek())
      if (!action) return
      e.preventDefault()
      action()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])
}

function Main() {
  // Under Settings, the page it was opened from stays as it was.
  const r = route.value.name === "settings" ? backRoute.value : route.value
  if (r.name === "chat") return <ChatView key={r.sessionId} sessionId={r.sessionId} />
  if (r.name === "usage") return <UsagePage />
  if (r.name === "schedule") return <SchedulePage />
  return <HomeView />
}

export default function App() {
  useShortcuts()
  const s = settings.value
  const dark = typeof document !== "undefined" && document.documentElement.classList.contains("dark")
  if (isMobileApp && (pairedMac.value === null || deviceRevoked.value || addingMac.value)) return <PairScreen />
  if (!s || bootError.value) return <BootScreen error={bootError.value} />
  return (
    <TooltipProvider delayDuration={400}>
      <SidebarProvider style={{ "--sidebar-width": "17rem" } as any} className="relative h-full min-h-0">
        <AppSidebar />
        <SidebarInset className="min-h-0 min-w-0 overflow-hidden">
          <ErrorBoundary resetKey={JSON.stringify(route.value.name === "settings" ? backRoute.value : route.value)}>
            <Main />
          </ErrorBoundary>
        </SidebarInset>
        {route.value.name === "settings" && (
          <ErrorBoundary resetKey={route.value.tab ?? ""}>
            <SettingsPage tab={route.value.tab} />
          </ErrorBoundary>
        )}
      </SidebarProvider>
      <ErrorBoundary compact resetKey={paletteOpen.value}>
        <CommandPalette />
        <LinkMenu />
        <MediaPreview />
      </ErrorBoundary>
      {/* Sonner's top offset ignores the notch and Dynamic Island; start below the safe area on the phone. */}
      <Toaster
        theme={dark ? "dark" : "light"}
        position={isPhoneShell ? "top-center" : "bottom-right"}
        mobileOffset={isPhoneShell ? { top: "calc(var(--inset-top) + 8px)" } : undefined}
        offset={isPhoneShell ? { top: "calc(var(--inset-top) + 8px)" } : undefined}
      />
    </TooltipProvider>
  )
}

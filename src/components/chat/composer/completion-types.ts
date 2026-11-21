// Shared completion contract, independent of Preact and the RPC-driven menu.
export interface MenuItem {
  key: string
  label: string
  detail?: string
  kind: "builtin" | "prompt" | "skill" | "file"
  insert: string
}

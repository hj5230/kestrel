// Typed catalog operation contracts at the sidecar boundary.
import type { ModelConfig, ProviderConfig, ProviderKind, RemoteModel } from "@shared/protocol"
import { wire, empty } from "./wire"

export type ProviderPresets = Record<ProviderKind, { name: string; baseUrl: string; needsKey: boolean }>
type ModelId = Pick<ModelConfig, "providerId" | "id">

export const catalogQueries = {
  "providers.presets": empty<ProviderPresets>("providers.presets"),
  "providers.list": empty<ProviderConfig[]>("providers.list"),
  "providers.remoteModels": wire<{ id: string }, RemoteModel[]>("providers.remoteModels"),
  "models.list": empty<ModelConfig[]>("models.list"),
  "models.defaults": wire<ModelId & Partial<Pick<ModelConfig, "name" | "contextWindow" | "metadataSource">>, ModelConfig>("models.defaults"),
}

export const catalogCommands = {
  "providers.upsert": wire<Omit<ProviderConfig, "id"> & { id?: string }, ProviderConfig>("providers.upsert"),
  "providers.delete": wire<{ id: string }, void>("providers.delete"),
  "providers.test": wire<{ providerId: string; modelId: string }, { ok: boolean; text: string; ms: number }>("providers.test"),
  "models.upsert": wire<ModelConfig & { resetAutomatic?: boolean }, void>("models.upsert"),
  "models.addMany": wire<{ providerId: string; models: (Partial<RemoteModel> & { id: string })[] }, ModelConfig[]>("models.addMany"),
  "models.delete": wire<ModelId, void>("models.delete"),
}

// Model providers and their models, backed by the unified settings.json config store.
import type { ModelConfig, ProviderConfig } from "../../shared/protocol";
import { planBackfill, type CatalogFacts } from "../catalog";
import { normalizeProviderRecord, withVision } from "./config-sections";
import { getConfigModels, getConfigProviders, setConfigProvidersAndModels } from "./settings";

export { withVision };

const cloneProvider = (p: ProviderConfig): ProviderConfig => ({ ...p, headers: { ...p.headers } });
const cloneModel = (m: ModelConfig): ModelConfig => ({
  ...m,
  cost: { ...m.cost },
  ...(m.modalities ? { modalities: { input: [...m.modalities.input], output: [...m.modalities.output] } } : {}),
  ...(m.efforts ? { efforts: [...m.efforts] } : {}),
  ...(m.locked ? { locked: [...m.locked] } : {}),
});

export function listProviders(): ProviderConfig[] {
  return [...getConfigProviders()].sort((a, b) => a.createdAt - b.createdAt).map(cloneProvider);
}

export function getProvider(id: string): ProviderConfig | null {
  const found = getConfigProviders().find((p) => p.id === id);
  return found ? cloneProvider(found) : null;
}

export function upsertProvider(p: ProviderConfig) {
  const next = normalizeProviderRecord(p);
  const list = getConfigProviders();
  const idx = list.findIndex((x) => x.id === next.id);
  const nextProviders = idx >= 0 ? list.map((x, i) => (i === idx ? next : x)) : [...list, next];
  setConfigProvidersAndModels(nextProviders, getConfigModels());
}

export function deleteProvider(id: string) {
  const nextProviders = getConfigProviders().filter((p) => p.id !== id);
  const nextModels = getConfigModels().filter((m) => m.providerId !== id);
  setConfigProvidersAndModels(nextProviders, nextModels);
}

export function listModels(providerId?: string): ModelConfig[] {
  const models = getConfigModels();
  if (providerId) {
    return models.filter((m) => m.providerId === providerId).map(cloneModel);
  }
  const order = new Map(listProviders().map((p, i) => [p.id, i]));
  return models
    .filter((m) => order.has(m.providerId))
    .sort((a, b) => (order.get(a.providerId)! - order.get(b.providerId)!) || a.id.localeCompare(b.id))
    .map(cloneModel);
}

export function getModel(providerId: string, id: string): ModelConfig | null {
  const found = getConfigModels().find((m) => m.providerId === providerId && m.id === id);
  return found ? cloneModel(found) : null;
}

export function upsertModel(model: ModelConfig) {
  const m = withVision(model);
  const list = getConfigModels();
  const idx = list.findIndex((x) => x.providerId === m.providerId && x.id === m.id);
  const nextModels = idx >= 0 ? list.map((x, i) => (i === idx ? m : x)) : [...list, m];
  setConfigProvidersAndModels(getConfigProviders(), nextModels);
}

/** Fills catalog fields that are still at the generic default. Returns how many models changed. */
export function backfillModels(factsFor: (m: ModelConfig) => CatalogFacts | null): number {
  let changed = 0;
  const nextModels = getConfigModels().map((model) => {
    const next = planBackfill(model, factsFor(model));
    if (!next) return model;
    changed++;
    return withVision(next);
  });
  if (changed > 0) setConfigProvidersAndModels(getConfigProviders(), nextModels);
  return changed;
}

export function deleteModel(providerId: string, id: string) {
  const nextModels = getConfigModels().filter((m) => !(m.providerId === providerId && m.id === id));
  setConfigProvidersAndModels(getConfigProviders(), nextModels);
}

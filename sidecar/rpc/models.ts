// Model providers and their models: presets, discovery, defaults from the catalog, and a test call.
import type { ModelConfig, ProviderConfig, RemoteModel } from "../../shared/protocol";
import * as store from "../db";
import { emit } from "../hub";
import { st } from "../i18n";
import { sortEfforts } from "../../shared/effort";
import { locksFor, lookupFacts } from "../catalog";
import { fetchRemoteModels, modelDefaults, PROVIDER_PRESETS } from "../providers";
import { newId, reassignSessionsToDefault } from "../sessions";
import { complete } from "../model/inference";
import type { Handler } from "./types";

export const modelHandlers: Record<string, Handler> = {
  "providers.presets": () => PROVIDER_PRESETS,
  "providers.list": () => store.listProviders(),
  "providers.upsert": (p: ProviderConfig) => {
    const next = { ...p, id: p.id || newId("p_"), createdAt: p.createdAt || Date.now() };
    store.upsertProvider(next);
    reassignSessionsToDefault();
    emit({ type: "models_updated" });
    return store.getProvider(next.id);
  },
  "providers.delete": ({ id }) => {
    store.deleteProvider(id);
    if (store.getSettings().defaultProviderId === id) {
      store.saveSettings({ defaultProviderId: "", defaultModelId: "" });
      emit({ type: "settings_changed" });
    }
    reassignSessionsToDefault((s) => s.providerId === id);
    emit({ type: "models_updated" });
  },
  "providers.remoteModels": async ({ id, draft }: { id?: string; draft?: ProviderConfig }) => {
    const p = draft ?? store.getProvider(id!);
    if (!p) throw new Error(st("providerNotFound", { id: id ?? "" }));
    return fetchRemoteModels(p);
  },
  "providers.test": async ({ providerId, modelId }) => {
    const started = Date.now();
    const r = await complete("probe", { providerId, modelId }, "Reply with exactly: ok");
    return { ok: true, text: r.text.slice(0, 200), ms: Date.now() - started };
  },
  "models.list": ({ providerId } = {}) => store.listModels(providerId),
  "models.defaults": async ({ providerId, id, name, contextWindow, metadataSource }) => {
    const p = store.getProvider(providerId);
    if (p?.kind === "amazon-q") {
      const remote = (await fetchRemoteModels(p)).find((m) => m.id === id);
      if (!remote) throw new Error(`Amazon Q model is unavailable for this API key: ${id}`);
      return { providerId, ...modelDefaults(p.kind, id, name || remote.name, contextWindow ?? remote.contextWindow, remote) };
    }
    return { providerId, ...modelDefaults(p?.kind ?? "openai-compatible", id, name, contextWindow, { baseUrl: p?.baseUrl, metadataSource }) };
  },
  "models.upsert": (m: ModelConfig & { resetAutomatic?: boolean }) => {
    const p = store.getProvider(m.providerId);
    const facts = p ? lookupFacts(p.kind, p.baseUrl, m.id, m.metadataSource === "codex" ? "codex" : undefined) : null;
    const efforts = m.efforts == null ? null : sortEfforts(m.efforts);
    const effortDefault = m.effortDefault && efforts?.includes(m.effortDefault) ? m.effortDefault : null;
    const next = { ...m, efforts, effortDefault };
    store.upsertModel({ ...next, locked: m.resetAutomatic ? locksFor(next, facts) : locksFor(next, facts, store.getModel(m.providerId, m.id)) });
    reassignSessionsToDefault();
    emit({ type: "models_updated" });
  },
  "models.addMany": async ({ providerId, models }: { providerId: string; models: (Partial<RemoteModel> & { id: string })[] }) => {
    const p = store.getProvider(providerId);
    if (!p) throw new Error(st("providerNotFound", { id: providerId }));
    let incoming = models;
    if (p.kind === "amazon-q") {
      const discovered = new Map((await fetchRemoteModels(p)).map((m) => [m.id, m]));
      incoming = models.map((m) => {
        const remote = discovered.get(m.id);
        if (!remote) throw new Error(`Amazon Q model is unavailable for this API key: ${m.id}`);
        return remote;
      });
    }
    let added = 0;
    for (const m of incoming) {
      if (store.getModel(providerId, m.id)) continue;
      const d = modelDefaults(p.kind, m.id, m.name, m.contextWindow, { ...m, baseUrl: p.baseUrl });
      store.upsertModel({ providerId, ...d });
      added++;
    }
    if (added > 0) {
      reassignSessionsToDefault();
      emit({ type: "models_updated" });
    }
    return store.listModels(providerId);
  },
  "models.delete": ({ providerId, id }) => {
    store.deleteModel(providerId, id);
    const cur = store.getSettings();
    if (cur.defaultProviderId === providerId && cur.defaultModelId === id) {
      store.saveSettings({ defaultProviderId: "", defaultModelId: "" });
      emit({ type: "settings_changed" });
    }
    reassignSessionsToDefault((s) => s.providerId === providerId && s.modelId === id);
    emit({ type: "models_updated" });
  },
};

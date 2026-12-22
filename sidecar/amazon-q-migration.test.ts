// Provider renaming must preserve credentials and every foreign-key reference in existing databases.
import { expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ProviderConfig } from "../shared/protocol";
import * as store from "./db";
import { modelDefaults, PROVIDER_PRESETS } from "./providers";
import { createSession } from "./sessions";
import { MIGRATIONS } from "./db/migrations";

test("legacy provider migration preserves IDs, credentials, model settings and session references", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kestrel-amazon-q-migration-"));
  store.openDb(dir, true);
  const provider: ProviderConfig = { id: "legacy-q", name: "Kiro", kind: "amazon-q", apiKey: "ksk_existing", baseUrl: "https://q.us-east-1.amazonaws.com/", headers: { "x-custom": "preserved" }, enabled: true, createdAt: 1234 };
  store.upsertProvider(provider);
  store.upsertProvider({ ...provider, id: "custom-q", name: "My inference service" });
  store.upsertModel({ providerId: provider.id, ...modelDefaults("amazon-q", "test-model", "Original model", 321000, { maxTokens: 12345 }) });
  const session = createSession({ cwd: dir, providerId: provider.id, modelId: "test-model", title: "Original session" });
  store.saveSettings({ defaultProviderId: provider.id, defaultModelId: "test-model" });
  // Recreate the pre-settings.json SQLite state immediately before the kiro -> amazon-q migration was introduced.
  store.db.run(
    `INSERT INTO providers (id, kind, name, base_url, api_key, headers, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [provider.id, "kiro", "Kiro", provider.baseUrl, provider.apiKey, JSON.stringify(provider.headers), 1, provider.createdAt],
  );
  store.db.run(
    `INSERT INTO providers (id, kind, name, base_url, api_key, headers, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ["custom-q", "kiro", "My inference service", provider.baseUrl, provider.apiKey, JSON.stringify(provider.headers), 1, provider.createdAt],
  );
  store.db.run(
    `INSERT INTO models (provider_id, id, name, context_window, max_tokens, reasoning, vision, cost_input, cost_output, cost_cache_read, cost_cache_write, enabled) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [provider.id, "test-model", "Original model", 321000, 12345, 0, 0, 0, 0, 0, 0, 1],
  );
  fs.rmSync(path.join(dir, "settings-dev.json"), { force: true });
  store.db.run("INSERT INTO meta (key, value) VALUES ('settings', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [
    JSON.stringify({ defaultProviderId: provider.id, defaultModelId: "test-model" }),
  ]);
  // Roll back the later migrations too (model metadata, fork and merge links), rather than assuming the rename is last.
  store.db.run("ALTER TABLE models DROP COLUMN metadata_source");
  store.db.run("ALTER TABLE models DROP COLUMN metadata");
  store.db.run("ALTER TABLE models DROP COLUMN modalities");
  for (const column of ["fork_of", "fork_seq", "merged_into", "unread", "suggestions"]) store.db.run(`ALTER TABLE sessions DROP COLUMN ${column}`);
  store.db.run("DROP TABLE pending_questions");
  store.db.run("DROP TABLE merge_jobs");
  store.db.run("DROP TABLE IF EXISTS routine_runs");
  store.db.run("DROP TABLE IF EXISTS routines");
  const rename = MIGRATIONS.findIndex((sql) => sql.includes("UPDATE providers SET kind")) + 1;
  store.db.run("DELETE FROM _migrations WHERE version >= ?", [rename]);
  store.db.close();
  store.openDb(dir, true);
  expect(store.getProvider(provider.id)).toEqual({ ...provider, kind: "amazon-q", name: "Amazon Q" });
  expect(store.getProvider("custom-q")?.name).toBe("My inference service");
  expect(store.getModel(provider.id, "test-model")?.maxTokens).toBe(12345);
  expect(store.getModel(provider.id, "test-model")?.contextWindow).toBe(321000);
  expect(store.getSession(session.id)?.providerId).toBe(provider.id);
  expect(store.getSession(session.id)?.modelId).toBe("test-model");
  expect(store.getSettings().defaultProviderId).toBe(provider.id);
  expect(PROVIDER_PRESETS["amazon-q"].name).toBe("Amazon Q");
  expect("kiro" in PROVIDER_PRESETS).toBe(false);
  // A stale paired client must not reintroduce the old type after migration.
  store.upsertProvider({ ...provider, kind: "kiro" } as unknown as ProviderConfig);
  expect(store.getProvider(provider.id)?.kind).toBe("amazon-q");
});

// settings.json is the single source of truth for all Kestrel configuration: every AppSettings key (including
// defaults and API keys), providers with their models, MCP servers, and any extra user keys. Legacy SQLite rows
// migrate into settings.json once, UI changes write immediately, and external edits hot-reload live.
import { expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as store from "./db";
import { closeSettingsFile } from "./db/settings-file";

const fresh = () => fs.mkdtempSync(path.join(os.tmpdir(), "kestrel-settings-"));
const file = (dir: string) => path.join(dir, "settings-dev.json");
const read = (dir: string) => JSON.parse(fs.readFileSync(file(dir), "utf8"));

test("first start migrates legacy SQLite settings, secrets, providers, models, and MCP servers into settings.json", () => {
  const dir = fresh();
  store.openDb(dir, true);
  closeSettingsFile();
  store.db.run("INSERT INTO meta (key, value) VALUES ('settings', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [
    JSON.stringify({ language: "zh-CN", webMediaBeta: false }),
  ]);
  store.db.run("INSERT INTO meta (key, value) VALUES ('settings_secrets', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [
    JSON.stringify({ tavilyApiKey: "tvly-secret", memoryRerankerApiKey: "rk-secret" }),
  ]);
  store.db.run(
    `INSERT INTO providers (id, kind, name, base_url, api_key, headers, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ["p_1", "openai", "OpenAI", "https://api.openai.com/v1", "sk-test", "{}", 1, 1000],
  );
  store.db.run(
    `INSERT INTO models (provider_id, id, name, context_window, max_tokens, reasoning, vision, cost_input, cost_output, cost_cache_read, cost_cache_write, enabled) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ["p_1", "gpt-5", "GPT 5", 200000, 16384, 1, 1, 0, 0, 0, 0, 1],
  );
  store.db.run(
    `INSERT INTO mcp_servers (id, name, transport, command, args, env, url, headers, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ["m_1", "demo", "stdio", "echo", '["hi"]', "{}", "", "{}", 1, 1000],
  );
  fs.rmSync(file(dir), { force: true });
  store.db.close();

  store.openDb(dir, true);
  const s = store.getSettings();
  expect(s.language).toBe("zh-CN");
  expect(s.richWebMedia).toBe(false);
  expect(s.tavilyApiKey).toBe("tvly-secret");
  expect(s.memoryReranker.apiKey).toBe("rk-secret");
  expect(store.listProviders().map((p) => p.id)).toEqual(["p_1"]);
  expect(store.listModels("p_1").map((m) => m.id)).toEqual(["gpt-5"]);
  expect(store.listMcpServers().map((m) => m.id)).toEqual(["m_1"]);

  const disk = read(dir);
  for (const key of Object.keys(store.DEFAULT_SETTINGS)) expect(key in disk).toBe(true);
  expect(disk.tavilyApiKey).toBe("tvly-secret");
  expect(disk.memoryReranker.apiKey).toBe("rk-secret");
  expect(disk.providers).toHaveLength(1);
  expect(disk.providers[0].models[0].id).toBe("gpt-5");
  expect(disk.mcpServers[0].name).toBe("demo");
  expect("webMediaBeta" in disk).toBe(false);
  if (process.platform !== "win32") expect((fs.statSync(file(dir)).mode & 0o777).toString(8)).toBe("600");
  closeSettingsFile();
  store.db.close();
});

test("writes full settings, persists providers/MCP live, rejects invalid values, and preserves superset keys", () => {
  const dir = fresh();
  store.openDb(dir, true);
  store.saveSettings({ theme: "dark", uiScale: 1.25, tavilyApiKey: "tvly-live", soundEnabled: false });
  store.upsertProvider({
    id: "p_a",
    kind: "anthropic",
    name: "Anthropic",
    baseUrl: "https://api.anthropic.com",
    apiKey: "sk-ant",
    headers: {},
    enabled: true,
    createdAt: 2000,
  });
  store.upsertModel({
    providerId: "p_a",
    id: "claude-sonnet",
    name: "Claude Sonnet",
    contextWindow: 200000,
    maxTokens: 8192,
    reasoning: true,
    vision: true,
    cost: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
    enabled: true,
  });
  store.upsertMcpServer({
    id: "m_a",
    name: "fs",
    transport: "stdio",
    command: "npx",
    args: ["-y", "demo"],
    env: {},
    url: "",
    headers: {},
    enabled: true,
  });

  const written = read(dir);
  expect(written.theme).toBe("dark");
  expect(written.uiScale).toBe(1.25);
  expect(written.tavilyApiKey).toBe("tvly-live");
  expect(written.soundEnabled).toBe(false);
  expect(written.richWebMedia).toBe(true);
  expect(written.providers[0].apiKey).toBe("sk-ant");
  expect(written.providers[0].models[0].id).toBe("claude-sonnet");
  expect(written.mcpServers[0].id).toBe("m_a");

  expect(() => store.saveSettings({ uiScale: 9 })).toThrow("Invalid setting");
  expect(() => store.saveSettings({ font: "comic" as any })).toThrow("Invalid setting");
  closeSettingsFile();
  store.db.close();

  fs.writeFileSync(
    file(dir),
    JSON.stringify({
      theme: "purple",
      transcriptWidth: "full",
      tavilyApiKey: "typed-by-hand",
      customSupersetKey: { enabled: true },
      providers: written.providers,
      mcpServers: written.mcpServers,
    }),
  );
  store.openDb(dir, true);
  const s = store.getSettings();
  expect(s.theme).toBe("system");
  expect(s.transcriptWidth).toBe("full");
  expect(s.tavilyApiKey).toBe("typed-by-hand");
  expect("customSupersetKey" in s).toBe(false);
  expect(read(dir).customSupersetKey).toEqual({ enabled: true });
  store.saveSettings({ theme: "light" });
  expect(read(dir).customSupersetKey).toEqual({ enabled: true });
  closeSettingsFile();
  store.db.close();
});

test("a malformed file leaves defaults in effect without overwriting it", () => {
  const dir = fresh();
  fs.writeFileSync(file(dir), "{ not json");
  store.openDb(dir, true);
  expect(store.getSettings().theme).toBe("system");
  expect(fs.readFileSync(file(dir), "utf8")).toBe("{ not json");
  closeSettingsFile();
  store.db.close();
});

test("editing settings.json while running applies settings, providers, and MCP changes and notifies listeners", async () => {
  const dir = fresh();
  store.openDb(dir, true);
  const seen = new Promise<store.ConfigChange>((resolve) => {
    const off = store.onConfigChanged((change) => {
      off();
      resolve(change);
    });
  });
  const next = {
    ...read(dir),
    transcriptWidth: "narrow",
    providers: [{ id: "p_hot", kind: "openai", name: "Hot", baseUrl: "", apiKey: "sk-hot", headers: {}, enabled: true, createdAt: 1, models: [] }],
    mcpServers: [{ id: "m_hot", name: "hot-mcp", transport: "http", command: "", args: [], env: {}, url: "https://example.com/mcp", headers: {}, enabled: true }],
  };
  fs.writeFileSync(file(dir), JSON.stringify(next, null, 2));
  const change = await Promise.race([seen, new Promise<store.ConfigChange>((_, r) => setTimeout(() => r(new Error("no change seen")), 3000))]);
  expect(change.next.transcriptWidth).toBe("narrow");
  expect(change.providersChanged).toBe(true);
  expect(change.mcpChanged).toBe(true);
  expect(store.getProvider("p_hot")?.apiKey).toBe("sk-hot");
  expect(store.listMcpServers()[0]?.url).toBe("https://example.com/mcp");
  closeSettingsFile();
  store.db.close();
});

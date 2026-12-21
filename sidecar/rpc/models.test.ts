// Provider and model mutations broadcast models_updated so all connected clients stay in sync.
import { afterAll, beforeAll, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as store from "../db";
import { subscribe } from "../hub";
import { createSession } from "../sessions";
import { modelHandlers } from "./models";

let dir: string;
const caller = { remote: true, deviceId: "phone-1" };

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "kestrel-models-rpc-"));
  store.openDb(dir, true);
});

afterAll(() => {
  store.closeDb();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("provider and model CRUD handlers emit models_updated for cross-client sync", async () => {
  const events: string[] = [];
  const off = subscribe((e) => events.push(e.type));
  try {
    const p = await modelHandlers["providers.upsert"]({
      kind: "openai-compatible",
      name: "Remote Test",
      baseUrl: "http://127.0.0.1:1/v1",
      apiKey: "test-key",
      headers: {},
      enabled: true,
    }, caller);
    expect(events).toEqual(["models_updated"]);

    events.length = 0;
    await modelHandlers["models.addMany"]({ providerId: p.id, models: [{ id: "m-1", name: "Model 1" }] }, caller);
    expect(events).toEqual(["models_updated"]);

    // Adding an already-present model is a no-op and does not spam events.
    events.length = 0;
    await modelHandlers["models.addMany"]({ providerId: p.id, models: [{ id: "m-1", name: "Model 1" }] }, caller);
    expect(events).toEqual([]);

    events.length = 0;
    const saved = store.getModel(p.id, "m-1")!;
    await modelHandlers["models.upsert"]({ ...saved, enabled: false }, caller);
    expect(events).toEqual(["models_updated"]);

    events.length = 0;
    await modelHandlers["models.delete"]({ providerId: p.id, id: "m-1" }, caller);
    expect(events).toEqual(["models_updated"]);

    events.length = 0;
    await modelHandlers["providers.upsert"]({ ...p, enabled: false }, caller);
    expect(events).toEqual(["models_updated"]);

    events.length = 0;
    await modelHandlers["providers.delete"]({ id: p.id }, caller);
    expect(events).toEqual(["models_updated"]);
  } finally {
    off();
  }
});

test("disabling or deleting a provider switches affected sessions to new session default model and effort", async () => {
  const provA = await modelHandlers["providers.upsert"]({
    kind: "openai-compatible",
    name: "Provider A",
    baseUrl: "http://127.0.0.1:1/v1",
    apiKey: "k-a",
    headers: {},
    enabled: true,
  }, caller);
  const provB = await modelHandlers["providers.upsert"]({
    kind: "openai-compatible",
    name: "Provider B",
    baseUrl: "http://127.0.0.1:2/v1",
    apiKey: "k-b",
    headers: {},
    enabled: true,
  }, caller);
  await modelHandlers["models.addMany"]({ providerId: provA.id, models: [{ id: "a-model", name: "A Model" }] }, caller);
  await modelHandlers["models.addMany"]({ providerId: provB.id, models: [{ id: "b-default", name: "B Default" }] }, caller);

  store.saveSettings({
    defaultProviderId: provB.id,
    defaultModelId: "b-default",
    defaultThinking: "high",
  });

  const session = createSession({
    cwd: dir,
    providerId: provA.id,
    modelId: "a-model",
    thinking: "low",
  });
  store.appendMessage(session.id, { role: "user", content: "hello", timestamp: Date.now() });

  const updatedIds: string[] = [];
  const off = subscribe((e) => {
    if (e.type === "session_updated") updatedIds.push(e.session.id);
  });
  try {
    // Disabling Provider A switches the session to New Session Default (provB / b-default / high)
    await modelHandlers["providers.upsert"]({ ...provA, enabled: false }, caller);
    const afterDisable = store.getSession(session.id)!;
    expect(afterDisable.providerId).toBe(provB.id);
    expect(afterDisable.modelId).toBe("b-default");
    expect(afterDisable.thinking).toBe("high");
    expect(updatedIds).toContain(session.id);

    // Re-enable Provider A (now fallback when B is deleted), set defaultThinking to xhigh, and delete Provider B
    await modelHandlers["providers.upsert"]({ ...provA, enabled: true }, caller);
    store.saveSettings({ defaultThinking: "xhigh" });
    updatedIds.length = 0;

    await modelHandlers["providers.delete"]({ id: provB.id }, caller);
    const afterDelete = store.getSession(session.id)!;
    expect(afterDelete.providerId).toBe(provA.id);
    expect(afterDelete.modelId).toBe("a-model");
    expect(afterDelete.thinking).toBe("xhigh");
    expect(updatedIds).toContain(session.id);
  } finally {
    off();
    store.deleteSession(session.id);
    await modelHandlers["providers.delete"]({ id: provA.id }, caller);
  }
});

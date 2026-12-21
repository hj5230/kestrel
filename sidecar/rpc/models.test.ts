// Provider and model mutations broadcast models_updated so all connected clients stay in sync.
import { afterAll, beforeAll, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as store from "../db";
import { subscribe } from "../hub";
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

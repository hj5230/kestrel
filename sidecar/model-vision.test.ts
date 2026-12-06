// The image button follows a model's modalities once they are known, not the separately filled vision flag.
import { expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as store from "./db";
import { modelDefaults } from "./providers";

test("modalities that list image input turn vision on, and the old flag stays for rows without them", () => {
  store.openDb(fs.mkdtempSync(path.join(os.tmpdir(), "kestrel-vision-")), true);
  store.upsertProvider({ id: "p", name: "P", kind: "openai-compatible", apiKey: "", baseUrl: "http://127.0.0.1:1/v1", headers: {}, enabled: true, createdAt: 1 });
  const base = modelDefaults("openai-compatible", "flash", "Flash", 1_000_000);
  store.upsertModel({ providerId: "p", ...base, vision: false, modalities: { input: ["text", "image"], output: ["text"] } });
  expect(store.getModel("p", "flash")?.vision).toBe(true);
  store.upsertModel({ providerId: "p", ...base, id: "pro", vision: true, modalities: { input: ["text"], output: ["text"] } });
  expect(store.getModel("p", "pro")?.vision).toBe(false);
  store.upsertModel({ providerId: "p", ...base, id: "old", vision: true, modalities: null });
  expect(store.getModel("p", "old")?.vision).toBe(true);
  // A row written before the fix, with the two out of step, reads consistently.
  store.db.run("UPDATE models SET vision = 0 WHERE id = 'flash'");
  expect(store.getModel("p", "flash")?.vision).toBe(true);
});

// Settings move from the database into settings.json once, the file holds only changed values and no API keys,
// bad values fall back to defaults, and an edit of the file reaches the running app.
import { expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as store from "./db";
import { closeSettingsFile } from "./db/settings-file";

const fresh = () => fs.mkdtempSync(path.join(os.tmpdir(), "kestrel-settings-"));
const file = (dir: string) => path.join(dir, "settings-dev.json");
const read = (dir: string) => JSON.parse(fs.readFileSync(file(dir), "utf8"));

test("first start moves the database settings into the file, keeping API keys in the database", () => {
  const dir = fresh();
  store.openDb(dir, true);
  closeSettingsFile();
  store.db.run("INSERT INTO meta (key, value) VALUES ('settings', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [
    JSON.stringify({ language: "zh-CN", tavilyApiKey: "tvly-secret", memoryReranker: { url: "http://r", model: "m", apiKey: "rk-secret" } }),
  ]);
  fs.rmSync(file(dir), { force: true });
  store.db.close();
  store.openDb(dir, true);
  const s = store.getSettings();
  expect(s.language).toBe("zh-CN");
  expect(s.tavilyApiKey).toBe("tvly-secret");
  expect(s.memoryReranker.apiKey).toBe("rk-secret");
  const text = fs.readFileSync(file(dir), "utf8");
  expect(text).not.toContain("secret");
  expect(read(dir).language).toBe("zh-CN");
  expect(read(dir).memoryReranker).toEqual({ url: "http://r", model: "m" });
  expect((fs.statSync(file(dir)).mode & 0o777).toString(8)).toBe("600");
  closeSettingsFile();
  store.db.close();
});

test("only changed values are written; invalid values are rejected or ignored", () => {
  const dir = fresh();
  store.openDb(dir, true);
  store.saveSettings({ theme: "dark", uiScale: 1.25 });
  expect(read(dir)).toEqual({ theme: "dark", uiScale: 1.25 });
  store.saveSettings({ theme: "system" });
  expect(read(dir)).toEqual({ uiScale: 1.25 });
  expect(() => store.saveSettings({ uiScale: 9 })).toThrow("Invalid setting");
  expect(() => store.saveSettings({ font: "comic" as any })).toThrow("Invalid setting");
  closeSettingsFile();
  store.db.close();
  fs.writeFileSync(file(dir), JSON.stringify({ theme: "purple", transcriptWidth: "full", bogus: 1, tavilyApiKey: "typed-by-hand" }));
  store.openDb(dir, true);
  const s = store.getSettings();
  expect(s.theme).toBe("system");
  expect(s.transcriptWidth).toBe("full");
  expect(s.tavilyApiKey).toBe("");
  expect("bogus" in s).toBe(false);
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

test("editing the file while running applies the change and notifies listeners", async () => {
  const dir = fresh();
  store.openDb(dir, true);
  const seen = new Promise<string>((resolve) => {
    const off = store.onSettingsChanged((_prev, next) => {
      off();
      resolve(next.transcriptWidth);
    });
  });
  fs.writeFileSync(file(dir), JSON.stringify({ transcriptWidth: "narrow" }, null, 2));
  expect(await Promise.race([seen, new Promise<string>((_, r) => setTimeout(() => r(new Error("no change seen")), 3000))])).toBe("narrow");
  expect(store.getSettings().transcriptWidth).toBe("narrow");
  closeSettingsFile();
  store.db.close();
});

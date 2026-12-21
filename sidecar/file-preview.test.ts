import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as store from "./db";
import { inspectLocalFile, PREVIEW_TEXT_MAX_BYTES, sessionFilePreview } from "./file-preview";
import { createSession } from "./sessions";
import { storeUpload } from "./uploads";

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "kestrel-file-preview-"));

beforeAll(() => {
  store.openDb(tmpRoot, true);
});

afterAll(async () => {
  store.closeDb();
  await fs.promises.rm(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }).catch(() => {});
});

describe("inspectLocalFile", () => {
  test("reads Markdown and source code files as text", () => {
    const mdPath = path.join(tmpRoot, "notes.md");
    fs.writeFileSync(mdPath, "# Title\n\nHello **Kestrel**!\n");
    const md = inspectLocalFile(mdPath);
    expect(md.kind).toBe("text");
    expect(md.mimeType).toBe("text/markdown");
    expect(md.text).toContain("# Title");
    expect(md.truncated).toBe(false);
    expect(typeof md.mtimeMs).toBe("number");
  });

  test("truncates >256 KB multi-byte UTF-8 text cleanly without misclassifying as binary", () => {
    const bigPath = path.join(tmpRoot, "huge-cjk.txt");
    // 3-byte UTF-8 characters crossing the 262,144-byte boundary (262144 % 3 === 1)
    const content = "塔".repeat(100_000);
    fs.writeFileSync(bigPath, content, "utf8");
    const preview = inspectLocalFile(bigPath);
    expect(preview.kind).toBe("text");
    expect(preview.truncated).toBe(true);
    expect(preview.size).toBe(300_000);
    expect(Buffer.byteLength(preview.text ?? "", "utf8")).toBeLessThanOrEqual(PREVIEW_TEXT_MAX_BYTES);
    expect(preview.text?.startsWith("塔塔塔")).toBe(true);
  });

  test("decodes UTF-16 LE with BOM as text", () => {
    const utf16Path = path.join(tmpRoot, "win-log.log");
    const bom = Buffer.from([0xff, 0xfe]);
    const body = Buffer.from("Hello UTF-16 日志", "utf16le");
    fs.writeFileSync(utf16Path, Buffer.concat([bom, body]));
    const preview = inspectLocalFile(utf16Path);
    expect(preview.kind).toBe("text");
    expect(preview.text).toBe("Hello UTF-16 日志");
  });

  test("detects binary files by extension and NUL bytes", () => {
    const binPath = path.join(tmpRoot, "payload.custom");
    fs.writeFileSync(binPath, Buffer.from([0x89, 0x50, 0x00, 0x11, 0x22, 0x00, 0xff]));
    const bin = inspectLocalFile(binPath);
    expect(bin.kind).toBe("binary");
    expect(bin.size).toBe(7);
    expect(bin.text).toBeUndefined();

    const pdfPath = path.join(tmpRoot, "doc.pdf");
    fs.writeFileSync(pdfPath, "%PDF-1.7 fake content");
    const pdf = inspectLocalFile(pdfPath);
    expect(pdf.kind).toBe("binary");
    expect(pdf.mimeType).toBe("application/pdf");
  });

  test("identifies directories", () => {
    const sub = path.join(tmpRoot, "subdir");
    fs.mkdirSync(sub, { recursive: true });
    const res = inspectLocalFile(sub);
    expect(res.kind).toBe("directory");
  });
});

describe("sessionFilePreview", () => {
  test("previews uploaded session files and strips host paths for remote callers", async () => {
    const session = createSession({ title: "preview test", cwd: tmpRoot });
    try {
      const bytes = new TextEncoder().encode("export const x = 42;\n");
      const stream = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(bytes);
          c.close();
        },
      });
      const att = await storeUpload({
        dataDir: tmpRoot,
        sessionId: session.id,
        fileName: "sample.ts",
        stream,
      });
      const stored = store.appendMessage(session.id, {
        role: "user",
        content: "check file",
        files: [att],
        timestamp: Date.now(),
      });

      const local = sessionFilePreview(tmpRoot, { id: session.id, seq: stored.seq, index: 0, remote: false });
      expect(local?.kind).toBe("text");
      expect(local?.text).toBe("export const x = 42;\n");
      expect(local?.path).toBeTruthy();

      const remote = sessionFilePreview(tmpRoot, { id: session.id, seq: stored.seq, index: 0, remote: true });
      expect(remote?.kind).toBe("text");
      expect(remote?.path).toBeUndefined();

      const byName = sessionFilePreview(tmpRoot, { id: session.id, name: "sample.ts", remote: true });
      expect(byName?.kind).toBe("text");
      expect(byName?.name).toBe("sample.ts");

      const secret = path.join(tmpRoot, "secret.txt");
      fs.writeFileSync(secret, "top-secret");
      const escaped = sessionFilePreview(tmpRoot, { id: session.id, name: "../secret.txt", remote: true });
      expect(escaped).toBeNull();
    } finally {
      store.deleteSession(session.id);
    }
  });
});

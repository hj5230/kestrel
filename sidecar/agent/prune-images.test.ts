// Tests for hysteresis toolResult image pruning: preserves user images, keeps recent tool images, stable watermark.
import { describe, expect, test } from "bun:test";
import type { AgentMessage } from "@mariozechner/pi-agent-core";
import { pruneToolImages } from "./prune-images";

const userImg = (size = 1000): AgentMessage =>
  ({ role: "user", content: [{ type: "text", text: "look" }, { type: "image", data: "u".repeat(size), mimeType: "image/png" }], timestamp: 1 }) as any;

const toolImg = (name: string, size = 1000): AgentMessage =>
  ({
    role: "toolResult",
    toolCallId: `c_${name}`,
    toolName: "read",
    content: [{ type: "text", text: `Image /tmp/${name}.png (${size} bytes)` }, { type: "image", data: "x".repeat(size), mimeType: "image/png" }],
    isError: false,
    timestamp: 2,
  }) as any;

const hasImage = (m: any) => Array.isArray(m.content) && m.content.some((b: any) => b.type === "image");

describe("pruneToolImages", () => {
  test("does nothing when under both count and byte ceilings", () => {
    const msgs = [userImg(), toolImg("a"), toolImg("b"), toolImg("c")];
    const r = pruneToolImages(msgs, 0, 0);
    expect(r.omittedCount).toBe(0);
    expect(r.nextPrunedBefore).toBe(0);
    expect(r.messages.every(hasImage)).toBe(true);
  });

  test("prunes older toolResult images to keepImages while preserving user images and holding watermark steady", () => {
    // 1 user image + 9 tool images -> triggers pruning (> 8), keeps newest 4 (indices 6..9)
    const msgs: AgentMessage[] = [userImg()];
    for (let i = 1; i <= 9; i++) msgs.push(toolImg(`t${i}`));
    const r1 = pruneToolImages(msgs, 0, 0);
    expect(r1.omittedCount).toBe(5);
    expect(r1.nextPrunedBefore).toBe(6);
    expect(hasImage(r1.messages[0])).toBe(true); // user image untouched
    expect(hasImage(r1.messages[5])).toBe(false);
    expect((r1.messages[5] as any).content[1].text).toContain("/tmp/t5.png");
    expect(hasImage(r1.messages[6])).toBe(true);
    expect(hasImage(r1.messages[9])).toBe(true);

    // Adding 3 more tool images stays <= 8 active -> watermark does NOT shift (cache prefix preserved!)
    const next = [...msgs, toolImg("t10"), toolImg("t11"), toolImg("t12")];
    const r2 = pruneToolImages(next, 0, r1.nextPrunedBefore);
    expect(r2.nextPrunedBefore).toBe(6);
    expect(r2.omittedCount).toBe(5);
    expect(hasImage(r2.messages[6])).toBe(true);
    expect(hasImage(r2.messages[12])).toBe(true);
  });

  test("prunes by byte ceiling and always retains the newest 1 toolResult image", () => {
    const big = 3 * 1024 * 1024;
    const msgs = [toolImg("old1", big), toolImg("old2", big), toolImg("newest", 5 * 1024 * 1024)];
    const r = pruneToolImages(msgs, 0, 0, { maxImages: 8, keepImages: 4, maxBytes: 6 * 1024 * 1024, keepBytes: 4 * 1024 * 1024 });
    expect(r.omittedCount).toBe(2);
    expect(hasImage(r.messages[0])).toBe(false);
    expect(hasImage(r.messages[1])).toBe(false);
    expect(hasImage(r.messages[2])).toBe(true);
  });
});

import { describe, expect, test } from "bun:test";
import { currentSeq, emit, instanceId, replaySince, resetHubForTest } from "./hub";

describe("sidecar event hub replay buffer", () => {
  test("replays missed events in order and coalesces high-frequency stream frames", () => {
    resetHubForTest("inst-1");
    emit({ type: "memory_changed" });
    const after = currentSeq();

    for (let i = 0; i < 20; i++) {
      emit({ type: "stream", sessionId: "s1", message: { role: "assistant", content: [{ type: "text", text: `chunk-${i}` }], timestamp: 1 } as any });
    }
    emit({ type: "models_updated" });

    const res = replaySince("inst-1", after);
    expect(res.mode).toBe("resumed");
    if (res.mode === "resumed") {
      expect(res.events.length).toBe(2);
      expect(res.events[0].event.type).toBe("stream");
      expect((res.events[0].event as any).message.content[0].text).toBe("chunk-19");
      expect(res.events[1].event.type).toBe("models_updated");
      expect(res.events[1].seq).toBe(currentSeq());
    }
  });

  test("requires resync on instance mismatch, zero cursor, or ring buffer overflow", () => {
    resetHubForTest("inst-2");
    emit({ type: "settings_changed" });
    expect(replaySince("other-inst", 1).mode).toBe("resync_required");
    expect(replaySince(instanceId, 0).mode).toBe("resync_required");

    const oldCursor = currentSeq();
    for (let i = 0; i < 600; i++) {
      emit({ type: "notice", level: "info", text: `n-${i}` });
    }
    expect(replaySince("inst-2", oldCursor).mode).toBe("resync_required");
    expect(replaySince("inst-2", currentSeq() - 5).mode).toBe("resumed");
  });
});

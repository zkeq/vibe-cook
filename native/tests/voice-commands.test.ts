import { describe, expect, it, vi } from "vitest";
import { createVoiceDecoder, keywordConfig } from "../../src/lib/voice-commands";

function fixture() {
  let label = "";
  const streams: { samples: number[]; free: ReturnType<typeof vi.fn> }[] = [];
  const decoder = createVoiceDecoder({
    createStream() {
      const stream = {
        samples: [] as number[],
        acceptWaveform(rate: number, samples: Float32Array) {
          expect(rate).toBe(16000);
          stream.samples.push(...samples);
        },
        free: vi.fn(),
      };
      streams.push(stream);
      return stream;
    },
    isReady: () => !!label,
    decode: () => {},
    getResult: () => ({ keyword: label }),
    reset: () => { label = ""; },
  });
  return {
    decoder, streams,
    hear(word: string, spoken = "") {
      label = word;
      return decoder.push(new Float32Array(160).fill(0.1), spoken)[0];
    },
  };
}

const frames = (count: number, level = 0) => new Float32Array(count * 160).fill(level);

describe("kitchen voice decoder", () => {
  it("gives both directions the same score for each tone of 一", () => {
    const lines = keywordConfig().keywordsBuf.split("\n");
    const weights = (label: string) => lines.filter(line => line.endsWith("@" + label))
      .map(line => line.slice(line.indexOf(" y "), line.indexOf(" @")));
    expect(weights("上一步")).toHaveLength(3);
    expect(weights("上一步")).toEqual(weights("下一步"));
  });

  it("keeps the beginning in order across callbacks and resets only after a pause", () => {
    const { decoder, streams } = fixture();
    const input = new Float32Array([...frames(59, 0.001), ...frames(1, 0.002), ...frames(2, 0.15)]);
    for (let i = 0; i < input.length; i += 1365) decoder.push(input.subarray(i, i + 1365));
    expect(streams).toHaveLength(2);
    expect(streams[0].free).toHaveBeenCalledOnce();
    const kept = streams[1].samples;
    expect(kept.length).toBeGreaterThanOrEqual(160 * 12);
    expect(kept).toEqual(Array.from(input.slice(-kept.length)));
    decoder.push(frames(20));
    decoder.push(frames(5, 0.15));
    expect(streams).toHaveLength(2);
    decoder.push(frames(65));
    decoder.push(frames(2, 0.15));
    expect(streams).toHaveLength(3);
    decoder.free();
    for (const stream of streams) expect(stream.free).toHaveBeenCalledOnce();
  });

  it("keeps cooldown across stream changes and avoids self-triggering narration", () => {
    const { decoder, hear } = fixture();
    expect(hear("上一步")).toMatchObject({ command: "prev", reason: "trigger" });
    decoder.push(frames(65));
    expect(hear("下一步").reason).toBe("cooldown");
    decoder.push(frames(60));
    expect(hear("配料", "把配料放在一旁").reason).toBe("speech");
    expect(hear("备料", "把配料放在一旁").reason).toBe("speech");
    expect(hear("配料", "开始备料").reason).toBe("speech");
    expect(hear("配料")).toMatchObject({ command: "ingredients", reason: "trigger" });
    decoder.push(frames(125));
    expect(hear("下一步")).toMatchObject({ command: "next", reason: "trigger" });
    decoder.free();
  });

  it("rejects metallic chatter without blocking a voiced command afterwards", () => {
    const { decoder, hear } = fixture();
    decoder.push(frames(110).map((_, i) => i % 2 ? 0.06 : -0.06));
    expect(hear("继续").reason).toBe("ignored");
    decoder.push(frames(12, 0.04));
    expect(hear("继续")).toMatchObject({ command: "resume", reason: "trigger" });
    decoder.free();
  });
});

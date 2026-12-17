import { describe, expect, it, vi } from "vitest";
import { VoiceSegmenter, encodePCM, trialRequest, type VoiceHit } from "../../src/lib/voice-trial";

const next: VoiceHit = { heard: "下一步", command: "next", reason: "trigger" };

function setup() {
  const submit = vi.fn();
  const segmenter = new VoiceSegmenter(submit);
  const feed = (frames: number, level: number, hits: VoiceHit[] = [], speaking = false) =>
    segmenter.push(new Float32Array(320 * frames).fill(level), hits, speaking);
  return { submit, segmenter, feed };
}

describe("kitchen samples", () => {
  it("preserves a missed first utterance separately from a successful retry", () => {
    const { feed, submit } = setup();
    feed(50, 0.009);
    feed(27, 0.06);
    feed(40, 0.009);
    feed(22, 0.05);
    feed(16, 0.009, [next]);
    feed(30, 0.009);
    const [first, retry] = submit.mock.calls;
    expect(submit).toHaveBeenCalledTimes(2);
    expect(first[0]).toMatchObject({ source: "activity", hits: [], sequence: 1 });
    expect(retry[0]).toMatchObject({ source: "keyword", sequence: 2, session: first[0].session });
    expect(retry[0].hits[0]).toMatchObject(next);
    expect(atob(first[1]).length).toBeLessThanOrEqual(160000);
  });

  it("keeps filtered results distinct from executed commands", () => {
    const { feed, submit } = setup();
    feed(50, 0);
    feed(25, 0.05, [{ ...next, reason: "speech" }], true);
    feed(20, 0);
    expect(submit.mock.calls[0][0]).toMatchObject({ speaking: true, hits: [{ reason: "speech" }] });
  });

  it("does not periodically upload silence or sustained noise", () => {
    const { feed, segmenter, submit } = setup();
    feed(50, 0);
    feed(800, 0.3);
    feed(60, 0);
    segmenter.stop();
    expect(submit).not.toHaveBeenCalled();
  });

  it("can rescue a quiet phrase from the last four seconds", () => {
    const { feed, segmenter, submit } = setup();
    feed(300, 0.0005);
    expect(submit).not.toHaveBeenCalled();
    segmenter.manual();
    segmenter.stop();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0][0].source).toBe("manual");
    expect(atob(submit.mock.calls[0][1]).length).toBe(128000);
  });

  it("encodes clipped little-endian signed audio", () => {
    expect(atob(encodePCM([new Float32Array([-2, 0, 2])]))).toBe("\x01\x80\x00\x00\xff\x7f");
  });

  it("does not send an unverified empty code", async () => {
    await expect(trialRequest("", "GET")).rejects.toThrow("采集码");
  });
});

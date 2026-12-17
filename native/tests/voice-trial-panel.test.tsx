import { act, createElement, createRef } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { appFetch } from "@/lib/http";
import { VoiceTrialPanel, type TrialHandle } from "@/components/cook/voice-trial-panel";

vi.mock("@/lib/http", () => ({ appFetch: vi.fn() }));

it("requires consent after code verification and stops uploading when the page is hidden", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const fetcher = vi.mocked(appFetch);
  fetcher.mockImplementation(async (url, init) => {
    if (init?.method === "PUT") return Response.json({ id: String(url).split("/").pop() });
    return Response.json({ limit: 500, clips: [], expires: Math.floor(Date.now() / 1000) + 1000 });
  });
  const root = createRoot(document.createElement("div"));
  const ref = createRef<TrialHandle>();
  const stopListening = vi.fn(() => ref.current?.stop());
  const say = () => {
    for (const rms of [0.005, 0.1, 0.005, 0.005]) ref.current?.push(new Float32Array(8000).fill(rms), [], false);
  };
  const click = async (text: string) => act(async () => {
    [...document.querySelectorAll("button")].find(b => b.textContent === text)!.click();
  });
  try {
    await act(async () => root.render(createElement(VoiceTrialPanel, { ref, listening: true, stopListening })));
    say();
    expect(fetcher).not.toHaveBeenCalled();
    await act(async () => ref.current?.open());
    const input = document.querySelector("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "a".repeat(32));
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("验证采集码");
    say();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][1]?.method).toBe("GET");
    await click("同意并开启本次采集");
    await act(async () => say());
    const uploads = () => fetcher.mock.calls.filter(([, init]) => init?.method === "PUT");
    expect(uploads()).toHaveLength(1);
    expect(JSON.parse(String(uploads()[0][1]?.body))).toMatchObject({ source: "activity", hits: [] });
    expect(String(uploads()[0][0])).not.toContain("a".repeat(32));
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(stopListening).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
    say();
    expect(uploads()).toHaveLength(1);
  } finally {
    vi.restoreAllMocks();
    await act(async () => root.unmount());
  }
});

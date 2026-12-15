import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AppUpdateCard } from "../web/app-updater";

const mocks = vi.hoisted(() => ({
  check: vi.fn(), download: vi.fn(), install: vi.fn(), listen: vi.fn(),
  platform: vi.fn(), desktop: vi.fn(), call: vi.fn(),
}));
vi.mock("@capacitor/core", () => ({
  Capacitor: { getPlatform: mocks.platform },
  registerPlugin: () => ({ ...mocks, addListener: async () => ({ remove: vi.fn() }) }),
}));
vi.mock("@capacitor/app", () => ({ App: { addListener: mocks.listen } }));
vi.mock("mygo-runtime", () => ({ isMyGo: mocks.desktop, call: mocks.call }));

let root: Root;
const mount = () => act(async () => root.render(createElement(AppUpdateCard)));
const online = () => window.dispatchEvent(new Event("online"));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  vi.resetAllMocks();
  mocks.platform.mockReturnValue("android");
  mocks.check.mockResolvedValue({});
  mocks.listen.mockResolvedValue({ remove: vi.fn() });
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("retries a failed check on reconnect, then throttles checks until visible and due", async () => {
  mocks.check.mockRejectedValueOnce(new Error("offline"));
  await mount();
  await act(async () => { online(); online(); });
  expect(mocks.check).toHaveBeenCalledTimes(2);
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  await act(async () => vi.advanceTimersByTimeAsync(6 * 3600000));
  expect(mocks.check).toHaveBeenCalledTimes(2);
  hidden.mockReturnValue(false);
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(mocks.check).toHaveBeenCalledTimes(3);
});

it("checks again on a long desktop session without an app restart", async () => {
  mocks.desktop.mockReturnValue(true);
  mocks.call.mockResolvedValue("");
  await mount();
  await act(async () => vi.advanceTimersByTimeAsync(6 * 3600000));
  expect(mocks.call).toHaveBeenCalledTimes(2);
  expect(mocks.call).toHaveBeenCalledWith("Updates.Check");
});

it("does not reopen Android settings or download twice after permission denial", async () => {
  mocks.check.mockResolvedValue({ version: "1.0.0", url: "app.apk" });
  mocks.install.mockResolvedValue({ needsPermission: true });
  await mount();
  expect(mocks.install).toHaveBeenCalledWith({ requestPermission: true });
  await act(async () => { mocks.listen.mock.calls[0][1]({ isActive: true }); online(); });
  expect(mocks.install).toHaveBeenLastCalledWith({ requestPermission: false });
  expect(mocks.download).toHaveBeenCalledTimes(1);
  expect(mocks.check).toHaveBeenCalledTimes(1);
});

it("leaves iOS updates to TestFlight", async () => {
  mocks.platform.mockReturnValue("ios");
  await mount();
  expect(mocks.check).not.toHaveBeenCalled();
  expect(mocks.call).not.toHaveBeenCalled();
});

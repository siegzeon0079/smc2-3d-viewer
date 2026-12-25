import { describe, expect, it, vi } from "vitest";
import { attachEmbedBridge, isAllowedEmbedOrigin } from "../src/embed_bridge.js";

function mockTargetWindow() {
  const listeners = new Map();
  const parent = { postMessage: vi.fn() };
  const targetWindow = {
    parent,
    addEventListener: vi.fn((type, listener) => listeners.set(type, listener)),
    removeEventListener: vi.fn((type) => listeners.delete(type)),
  };
  parent.parent = parent;
  targetWindow.parent = parent;
  return { targetWindow, parent, dispatch: listeners };
}

describe("embed bridge origin validation", () => {
  it("allows supported embed origins", () => {
    expect(isAllowedEmbedOrigin("https://siegzeon0079.github.io")).toBe(true);
    expect(isAllowedEmbedOrigin("http://localhost:4173")).toBe(true);
    expect(isAllowedEmbedOrigin("http://127.0.0.1:4173")).toBe(true);
    expect(isAllowedEmbedOrigin("null")).toBe(true);
  });

  it("rejects untrusted origins", () => {
    expect(isAllowedEmbedOrigin("https://evil.example.com")).toBe(false);
  });
});

describe("embed bridge messages", () => {
  it("emits smc2ViewerReady when embedded", () => {
    const { targetWindow, parent } = mockTargetWindow();
    attachEmbedBridge({
      targetWindow,
      onLoadBuffer: vi.fn(),
      onFocusAxis: vi.fn(),
    });

    expect(parent.postMessage).toHaveBeenCalledWith({ type: "smc2ViewerReady" }, "*");
  });

  it("loads ArrayBuffer and Uint8Array buffers and replies", async () => {
    const { targetWindow, dispatch } = mockTargetWindow();
    const onLoadBuffer = vi.fn().mockResolvedValue(undefined);
    const source = { postMessage: vi.fn() };
    attachEmbedBridge({ targetWindow, onLoadBuffer, onFocusAxis: vi.fn() });
    const listener = dispatch.get("message");

    await listener({
      origin: "https://siegzeon0079.github.io",
      source,
      data: { type: "loadSmc2Buffer", buffer: new ArrayBuffer(8), filename: "one.smc2" },
    });
    await listener({
      origin: "http://localhost:4173",
      source,
      data: { type: "loadSmc2Buffer", buffer: new Uint8Array([1, 2, 3]) },
    });

    expect(onLoadBuffer).toHaveBeenCalledTimes(2);
    expect(onLoadBuffer.mock.calls[1][1]).toBe("embedded.smc2");
    expect(source.postMessage).toHaveBeenCalledWith(
      { type: "smc2Loaded", ok: true, filename: "one.smc2" },
      "https://siegzeon0079.github.io"
    );
  });

  it("reports focus axis found and not found", async () => {
    const { targetWindow, dispatch } = mockTargetWindow();
    const source = { postMessage: vi.fn() };
    const onFocusAxis = vi.fn((axisName) => axisName === "AxisA");
    attachEmbedBridge({ targetWindow, onLoadBuffer: vi.fn(), onFocusAxis });
    const listener = dispatch.get("message");

    await listener({
      origin: "https://siegzeon0079.github.io",
      source,
      data: { type: "focusAxis", axisName: "AxisA" },
    });
    await listener({
      origin: "https://siegzeon0079.github.io",
      source,
      data: { type: "focusAxis", axisName: "Missing" },
    });

    expect(source.postMessage).toHaveBeenCalledWith(
      { type: "axisFocused", axisName: "AxisA", found: true },
      "https://siegzeon0079.github.io"
    );
    expect(source.postMessage).toHaveBeenCalledWith(
      { type: "axisFocused", axisName: "Missing", found: false },
      "https://siegzeon0079.github.io"
    );
  });

  it("rejects untrusted origins", async () => {
    const { targetWindow, dispatch } = mockTargetWindow();
    const onLoadBuffer = vi.fn();
    const source = { postMessage: vi.fn() };
    attachEmbedBridge({ targetWindow, onLoadBuffer, onFocusAxis: vi.fn() });

    await dispatch.get("message")({
      origin: "https://evil.example.com",
      source,
      data: { type: "loadSmc2Buffer", buffer: new ArrayBuffer(1) },
    });

    expect(onLoadBuffer).not.toHaveBeenCalled();
  });

  it("detaches its message listener", () => {
    const { targetWindow } = mockTargetWindow();
    const bridge = attachEmbedBridge({
      targetWindow,
      onLoadBuffer: vi.fn(),
      onFocusAxis: vi.fn(),
    });

    bridge.detach();
    expect(targetWindow.removeEventListener).toHaveBeenCalled();
  });
});

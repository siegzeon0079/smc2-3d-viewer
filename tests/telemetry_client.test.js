import { describe, expect, it, vi } from "vitest";
import {
  createTelemetryClient,
  parseTelemetryMessage,
  validateLocalWsUrl
} from "../src/telemetry_client.js";

describe("validateLocalWsUrl", () => {
  it("allows localhost, loopback IPv4, and IPv6 loopback", () => {
    expect(validateLocalWsUrl("ws://localhost:8765")).toBe(true);
    expect(validateLocalWsUrl("ws://127.0.0.1:8765/path")).toBe(true);
    expect(validateLocalWsUrl("ws://[::1]:8765/path")).toBe(true);
  });

  it("rejects remote, insecure, and malformed URLs", () => {
    expect(() => validateLocalWsUrl("ws://example.com")).toThrow(/localhost|127\.0\.0\.1|\[::1\]/i);
    expect(() => validateLocalWsUrl("http://localhost")).toThrow(/ws:\/\//i);
    expect(() => validateLocalWsUrl("not a url")).toThrow(/invalid/i);
  });
});

describe("parseTelemetryMessage", () => {
  it("parses wrapped values and timeMs", () => {
    expect(parseTelemetryMessage({ timeMs: 125, values: { Axis1: 12.5, Axis2: "8" } }))
      .toEqual({ values: { Axis1: 12.5, Axis2: 8 }, timeMs: 125 });
  });

  it("parses flat objects and ignores metadata", () => {
    expect(parseTelemetryMessage(JSON.stringify({ Axis1: 3, Axis2: 4.25, timeMs: 99, type: "frame", seq: 2 })))
      .toEqual({ values: { Axis1: 3, Axis2: 4.25 }, timeMs: 99 });
  });

  it("returns null for malformed JSON and empty payloads", () => {
    expect(parseTelemetryMessage("{not json")).toBeNull();
    expect(parseTelemetryMessage({ type: "frame", timeMs: 1 })).toBeNull();
  });
});

describe("createTelemetryClient", () => {
  it("tracks connect, message, disconnect, and error lifecycle", () => {
    class MockWebSocket {
      constructor(url) {
        this.url = url;
        MockWebSocket.instances.push(this);
      }
      close() {
        if (typeof this.onclose === "function") this.onclose();
      }
    }
    MockWebSocket.instances = [];
    const statuses = [];
    const frames = [];
    const client = createTelemetryClient({
      url: "ws://localhost:8765",
      onStatus: (status, detail) => statuses.push([status, detail]),
      onFrame: (frame) => frames.push(frame),
      WebSocketImpl: MockWebSocket
    });

    client.connect();
    expect(statuses[0][0]).toBe("connecting");
    const socket = MockWebSocket.instances[0];
    socket.onopen();
    socket.onmessage({ data: JSON.stringify({ Axis1: 42 }) });
    expect(statuses.at(-1)[0]).toBe("connected");
    expect(frames).toEqual([{ values: { Axis1: 42 }, timeMs: null }]);

    socket.onerror();
    expect(statuses.at(-1)[0]).toBe("error");
    client.disconnect();
    expect(statuses.at(-1)[0]).toBe("disconnected");

    const errored = createTelemetryClient({
      url: "ws://example.com",
      onStatus: (status) => statuses.push([status, ""]),
      WebSocketImpl: MockWebSocket
    });
    errored.connect();
    expect(statuses.at(-1)[0]).toBe("error");
  });

  it("reports constructor failures", () => {
    const onStatus = vi.fn();
    class FailingWebSocket {
      constructor() {
        throw new Error("mock failure");
      }
    }
    const client = createTelemetryClient({
      url: "ws://127.0.0.1:8765",
      onStatus,
      WebSocketImpl: FailingWebSocket
    });
    client.connect();
    expect(onStatus).toHaveBeenCalledWith("error", "mock failure");
  });
});

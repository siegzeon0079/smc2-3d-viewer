import { describe, expect, it } from "vitest";
import {
  mapTraceChannelsToMechanisms,
  parseMotionTrace,
  sampleTraceAt
} from "../src/motion_trace.js";

describe("parseMotionTrace CSV", () => {
  it("parses time_ms with comments, blank lines, whitespace, and CRLF", () => {
    const trace = parseMotionTrace("# comment\r\n\r\n time_ms , Axis1 , X \r\n 0 , 1 , 2\r\n100,3,4\r\n");
    expect(trace.channels).toEqual(["Axis1", "X"]);
    expect(trace.frames).toEqual([
      { timeMs: 0, values: { Axis1: 1, X: 2 } },
      { timeMs: 100, values: { Axis1: 3, X: 4 } }
    ]);
    expect(trace).toMatchObject({ durationMs: 100, startMs: 0, endMs: 100 });
  });

  it("converts time_s to milliseconds", () => {
    const trace = parseMotionTrace("time_s,Axis1\n0.0,10\n1.5,25\n");
    expect(trace.frames.map((frame) => frame.timeMs)).toEqual([0, 1500]);
  });

  it("supports fractional time with the generic time column and explicit unit", () => {
    expect(parseMotionTrace("time,Axis1\n0.1,1\n0.2,2\n").frames.map((frame) => frame.timeMs)).toEqual([100, 200]);
    expect(parseMotionTrace("time,Axis1\n100,1\n200,2\n", { timeUnit: "ms" }).frames.map((frame) => frame.timeMs)).toEqual([100, 200]);
  });
});

describe("parseMotionTrace JSON", () => {
  it("parses wrapped frames and seconds timestamps", () => {
    const trace = parseMotionTrace({
      frames: [
        { time_s: 1, values: { Axis1: 10 } },
        { timeMs: 500, values: { Axis1: 5 } }
      ]
    });
    expect(trace.frames.map((frame) => frame.timeMs)).toEqual([500, 1000]);
  });

  it("parses flat array frame objects", () => {
    const trace = parseMotionTrace(JSON.stringify([
      { time_ms: 200, Axis1: 20, Axis2: 30 },
      { t: 100, Axis1: 10, Axis2: 15 }
    ]));
    expect(trace.frames.map((frame) => frame.timeMs)).toEqual([100, 200]);
    expect(trace.channels).toEqual(["Axis1", "Axis2"]);
  });

  it("sorts out-of-order frames and exposes span fields", () => {
    const trace = parseMotionTrace([
      { timeMs: 300, Axis1: 30 },
      { timeMs: 100, Axis1: 10 }
    ]);
    expect(trace.frames.map((frame) => frame.timeMs)).toEqual([100, 300]);
    expect(trace).toMatchObject({ startMs: 100, endMs: 300, durationMs: 200 });
  });

  it("handles a single-frame trace", () => {
    const trace = parseMotionTrace([{ timeMs: 50, Axis1: 7 }]);
    expect(trace.durationMs).toBe(0);
    expect(sampleTraceAt(trace, 500)).toEqual({ Axis1: 7 });
  });
});

describe("sampleTraceAt", () => {
  const trace = parseMotionTrace([
    { timeMs: 100, Axis1: 10, Axis2: 20 },
    { timeMs: 300, Axis1: 30, Axis2: 40 }
  ]);

  it("returns exact and interpolated values", () => {
    expect(sampleTraceAt(trace, 300)).toEqual({ Axis1: 30, Axis2: 40 });
    expect(sampleTraceAt(trace, 200)).toEqual({ Axis1: 20, Axis2: 30 });
  });

  it("clamps before start and after end", () => {
    expect(sampleTraceAt(trace, 0)).toEqual({ Axis1: 10, Axis2: 20 });
    expect(sampleTraceAt(trace, 999)).toEqual({ Axis1: 30, Axis2: 40 });
  });
});

describe("motion trace errors", () => {
  it("rejects empty input", () => {
    expect(() => parseMotionTrace("")).toThrow(/empty/i);
  });

  it("rejects CSV without a time column", () => {
    expect(() => parseMotionTrace("Axis1,X\n1,2\n")).toThrow(/time column/i);
  });

  it("rejects invalid timestamps and invalid JSON", () => {
    expect(() => parseMotionTrace("time_ms,Axis1\nnope,1\n")).toThrow(/timestamp.*numeric/i);
    expect(() => parseMotionTrace("[not json")).toThrow(/invalid json/i);
  });

  it("rejects traces with no channels", () => {
    expect(() => parseMotionTrace("time_ms\n0\n")).toThrow(/no channels/i);
  });
});

describe("mapTraceChannelsToMechanisms", () => {
  it("maps exact and case-insensitive names", () => {
    expect(mapTraceChannelsToMechanisms(["Axis1", "Gripper"], ["Axis1", "gripper"]))
      .toEqual({ Axis1: "Axis1", Gripper: "gripper" });
  });

  it("matches normalized token names and does not collide partials", () => {
    expect(mapTraceChannelsToMechanisms(["Axis 1", "Axis10"], ["Axis1", "Axis 10"]))
      .toEqual({ "Axis 1": "Axis1", Axis10: "Axis 10" });
    expect(mapTraceChannelsToMechanisms(["X"], ["XLong", "PrefixX"])).toEqual({});
  });
});

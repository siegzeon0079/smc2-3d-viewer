import { describe, expect, it } from "vitest";
import { parseMotionTrace } from "../src/motion_trace.js";
import { MultiAxisKinematicSimulator } from "../src/kinematic_simulator.js";
import { SimTraceRecorder } from "../src/sim_trace_recorder.js";

describe("SimTraceRecorder lifecycle", () => {
  it("starts, stops, and clears recording state", () => {
    const recorder = new SimTraceRecorder();
    expect(recorder.isRecording).toBe(false);
    expect(recorder.frameCount).toBe(0);
    expect(recorder.durationSec).toBe(0);
    expect(recorder.recordFrame(0, { Axis1: 1 })).toBe(false);

    recorder.start();
    expect(recorder.isRecording).toBe(true);
    expect(recorder.recordFrame(0, { Axis1: 1 })).toBe(true);
    expect(recorder.frameCount).toBe(1);
    expect(recorder.durationSec).toBe(0);
    expect(recorder.recordFrame(0.1, { Axis1: 2 })).toBe(true);
    expect(recorder.frameCount).toBe(2);
    expect(recorder.durationSec).toBeCloseTo(0.1, 9);

    recorder.stop();
    expect(recorder.isRecording).toBe(false);
    expect(recorder.recordFrame(0.2, { Axis1: 3 })).toBe(false);
    expect(recorder.frameCount).toBe(2);

    recorder.clear();
    expect(recorder.isRecording).toBe(false);
    expect(recorder.frameCount).toBe(0);
    expect(recorder.durationSec).toBe(0);
    expect(recorder.toCsv()).toBe("");
    expect(recorder.toJson()).toBe("");
  });

  it("ignores non-finite timestamps and supports simulator snapshot objects", () => {
    const recorder = new SimTraceRecorder({ minSampleIntervalSec: 0 });
    recorder.start();
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, "0.1", null]) {
      expect(recorder.recordFrame(bad, { Axis1: 1 })).toBe(false);
    }
    expect(recorder.frameCount).toBe(0);

    expect(recorder.recordFrame(0, {
      Axis1: { pos: 4.5, vel: 2 },
      Axis2: 7
    })).toBe(true);
    expect(recorder.getFrames()).toEqual([
      { timeSec: 0, values: { Axis1: 4.5, Axis2: 7 } }
    ]);
  });
});

describe("SimTraceRecorder sampling and caps", () => {
  it("always records the first frame and throttles to the minimum sampling interval", () => {
    const recorder = new SimTraceRecorder({ minSampleIntervalSec: 0.02 });
    recorder.start();
    expect(recorder.recordFrame(0, { Axis1: 0 })).toBe(true);
    expect(recorder.recordFrame(0.01, { Axis1: 1 })).toBe(false);
    expect(recorder.recordFrame(0.019, { Axis1: 2 })).toBe(false);
    expect(recorder.recordFrame(0.02, { Axis1: 3 })).toBe(true);
    expect(recorder.recordFrame(0.03, { Axis1: 4 })).toBe(false);
    expect(recorder.recordFrame(0.04, { Axis1: 5 })).toBe(true);
    expect(recorder.frameCount).toBe(3);
    expect(recorder.durationSec).toBeCloseTo(0.04, 9);
  });

  it("honors custom and millisecond sampling interval aliases", () => {
    const slow = new SimTraceRecorder({ minSampleInterval: 0.5 });
    slow.start();
    expect(slow.recordFrame(1, { Axis1: 1 })).toBe(true);
    expect(slow.recordFrame(1.4, { Axis1: 2 })).toBe(false);
    expect(slow.recordFrame(1.5, { Axis1: 3 })).toBe(true);

    const millis = new SimTraceRecorder({ minSampleIntervalMs: 100 });
    millis.start();
    expect(millis.recordFrame(0, { Axis1: 1 })).toBe(true);
    expect(millis.recordFrame(0.05, { Axis1: 2 })).toBe(false);
    expect(millis.recordFrame(0.1, { Axis1: 3 })).toBe(true);
  });

  it("captures forced frames outside the sampling interval", () => {
    const recorder = new SimTraceRecorder({ minSampleIntervalSec: 1 });
    recorder.start();
    expect(recorder.recordFrame(0, { Axis1: 0 })).toBe(true);
    expect(recorder.recordFrame(0.001, { Axis1: 1 })).toBe(false);
    expect(recorder.recordFrame(0.001, { Axis1: 1 }, { force: true })).toBe(true);
    expect(recorder.recordFrame(0.002, { Axis1: 2 }, { force: true })).toBe(true);
    expect(recorder.frameCount).toBe(3);
  });

  it("stops recording cleanly when the max-frame cap is reached", () => {
    const recorder = new SimTraceRecorder({ maxFrames: 3, minSampleIntervalSec: 0 });
    recorder.start();
    expect(recorder.recordFrame(0, { Axis1: 0 })).toBe(true);
    expect(recorder.recordFrame(0.1, { Axis1: 1 })).toBe(true);
    expect(recorder.recordFrame(0.2, { Axis1: 2 })).toBe(true);
    expect(recorder.frameCount).toBe(3);
    expect(recorder.isRecording).toBe(false);
    expect(recorder.recordFrame(0.3, { Axis1: 3 }, { force: true })).toBe(false);
    expect(recorder.frameCount).toBe(3);
    expect(recorder.durationSec).toBeCloseTo(0.2, 9);
  });
});

describe("SimTraceRecorder CSV/JSON formatting", () => {
  it("handles empty state and single-frame exports without throwing", () => {
    const recorder = new SimTraceRecorder();
    expect(recorder.toCsv()).toBe("");
    expect(recorder.toJson()).toBe("");

    recorder.start();
    recorder.recordFrame(0.25, { Axis1: 5 });
    const csv = recorder.toCsv();
    const json = recorder.toJson();
    expect(csv).toBe("time_ms,Axis1\n250,5\n");

    const parsedCsv = parseMotionTrace(csv);
    expect(parsedCsv.frames).toEqual([{ timeMs: 250, values: { Axis1: 5 } }]);
    const parsedJson = parseMotionTrace(json);
    expect(parsedJson.frames).toEqual([{ timeMs: 250, values: { Axis1: 5 } }]);
    expect(JSON.parse(json)).toMatchObject({
      format: "smc2-sim-trace",
      version: 1,
      timeUnit: "ms",
      durationMs: 0,
      channels: ["Axis1"]
    });
  });

  it("orders columns deterministically and escapes CSV headers", () => {
    const recorder = new SimTraceRecorder({
      axisIds: ['Axis,"A"', "Axis B"],
      minSampleIntervalSec: 0
    });
    recorder.start();
    recorder.recordFrame(0.5, {
      "Axis B": -2.25,
      'Axis,"A"': 1.5
    });
    const csv = recorder.toCsv();
    const lines = csv.trimEnd().split("\n");
    expect(lines[0]).toBe('time_ms,"Axis,""A""",Axis B');
    expect(lines[1]).toBe("500,1.5,-2.25");

    const parsed = parseMotionTrace(csv);
    expect(parsed.channels).toEqual(['Axis,"A"', "Axis B"]);
    expect(parsed.frames[0].values).toEqual({
      'Axis,"A"': 1.5,
      "Axis B": -2.25
    });

    const sorted = new SimTraceRecorder({ minSampleIntervalSec: 0 });
    sorted.start();
    sorted.recordFrame(0, { Z: 3, A: 1, M: 2 });
    expect(sorted.toCsv().split("\n")[0]).toBe("time_ms,A,M,Z");
    expect(JSON.parse(sorted.toJson()).channels).toEqual(["A", "M", "Z"]);
  });

  it("ignores prototype-polluting keys in recorded snapshots", () => {
    const recorder = new SimTraceRecorder({ minSampleIntervalSec: 0 });
    recorder.start();
    const frame = JSON.parse('{"Axis1":3,"__proto__":99,"constructor":1,"prototype":2}');
    expect(recorder.recordFrame(0, frame)).toBe(true);
    expect(recorder.getFrames()[0].values).toEqual({ Axis1: 3 });
    expect({}.Axis1).toBeUndefined();
  });
});

describe("SimTraceRecorder Motion Replay round-trip", () => {
  it("records a multi-axis simulator trajectory and round-trips through CSV and JSON parsers", () => {
    const configs = [
      {
        id: "MC_AxisX",
        minPos: -100,
        maxPos: 100,
        maxVel: 120,
        accel: 500,
        decel: 350,
        homePos: 0,
        initialPos: 0
      },
      {
        id: "MC_AxisZ",
        minPos: 0,
        maxPos: 100,
        maxVel: 80,
        accel: 400,
        decel: 300,
        homePos: 0,
        initialPos: 20
      }
    ];
    const sim = new MultiAxisKinematicSimulator(configs);
    const recorder = new SimTraceRecorder({
      minSampleIntervalSec: 0.02,
      maxFrames: 10000,
      precision: 6,
      axisIds: configs.map((cfg) => cfg.id),
      axisUnits: { MC_AxisX: "mm", MC_AxisZ: "mm" }
    });

    recorder.start();
    let timeSec = 0;
    expect(recorder.recordFrame(timeSec, sim.snapshot(), { force: true })).toBe(true);
    sim.moveAbsolute("MC_AxisX", 85);
    sim.moveAbsolute("MC_AxisZ", 65);

    const dt = 0.02;
    for (let i = 0; i < 10000; i++) {
      const snap = sim.step(dt);
      timeSec += dt;
      recorder.recordFrame(timeSec, snap);
      if (!snap.MC_AxisX.busy && !snap.MC_AxisZ.busy) break;
    }
    recorder.stop();

    const recorded = recorder.getFrames();
    expect(recorded.length).toBeGreaterThan(20);
    expect(recorder.frameCount).toBe(recorded.length);
    expect(recorder.durationSec).toBeCloseTo(timeSec, 9);
    const finalSnap = sim.snapshot();
    expect(finalSnap.MC_AxisX.pos).toBeCloseTo(85, 6);
    expect(finalSnap.MC_AxisZ.pos).toBeCloseTo(65, 6);

    const csv = recorder.toCsv();
    const json = recorder.toJson();
    const parsedJsonRaw = JSON.parse(json);
    expect(parsedJsonRaw).toMatchObject({
      format: "smc2-sim-trace",
      version: 1,
      timeUnit: "ms",
      channels: ["MC_AxisX", "MC_AxisZ"],
      units: { MC_AxisX: "mm", MC_AxisZ: "mm" }
    });
    expect(parsedJsonRaw.durationMs).toBeCloseTo(recorder.durationSec * 1000, 4);

    for (const parsed of [parseMotionTrace(csv), parseMotionTrace(json)]) {
      expect(parsed.channels).toEqual(["MC_AxisX", "MC_AxisZ"]);
      expect(parsed.frames).toHaveLength(recorded.length);
      expect(parsed.durationMs).toBeCloseTo(recorder.durationSec * 1000, 4);
      recorded.forEach((frame, index) => {
        expect(parsed.frames[index].timeMs).toBeCloseTo(frame.timeSec * 1000, 4);
        expect(parsed.frames[index].values.MC_AxisX).toBeCloseTo(frame.values.MC_AxisX, 5);
        expect(parsed.frames[index].values.MC_AxisZ).toBeCloseTo(frame.values.MC_AxisZ, 5);
      });
    }
  });
});

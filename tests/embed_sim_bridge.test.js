import { describe, expect, it, vi } from "vitest";
import {
  SIM_FEEDBACK_TOLERANCE,
  attachEmbedBridge,
  buildSimFeedback,
  sanitizeSimFrameAxes
} from "../src/embed_bridge.js";
import { createSimHudController } from "../src/sim_hud_controller.js";

const SAMPLE_CONTROLS = [
  { id: "demo_x", label: "MC_AxisX", type: "linear", unit: "mm", min: -140, max: 140, value: 0 },
  { id: "demo_z", label: "MC_AxisZ", type: "linear", unit: "mm", min: 0, max: 75, value: 10 },
  { id: "demo_r", label: "MC_AxisR", type: "rotate", unit: "deg", min: -180, max: 180, value: 0 }
];

function mockTargetWindow() {
  const listeners = new Map();
  const parent = { postMessage: vi.fn() };
  const targetWindow = {
    parent,
    addEventListener: vi.fn((type, listener) => listeners.set(type, listener)),
    removeEventListener: vi.fn((type) => listeners.delete(type))
  };
  parent.parent = parent;
  return { targetWindow, parent, dispatch: listeners };
}

function createHarness({ hits = [] } = {}) {
  const { targetWindow, parent, dispatch } = mockTargetWindow();
  const controller = createSimHudController({ initialMode: "simulate" });
  controller.loadControls(SAMPLE_CONTROLS);
  const source = { postMessage: vi.fn() };
  let collisions = hits;
  const onSimFrame = vi.fn((frame) => {
    controller.applyExternalFrame(frame.axes, { stop: frame.stop });
    return {
      axes: controller.getFeedbackAxes(),
      collisions,
      collided: collisions.length > 0
    };
  });
  const onFocusAxis = vi.fn(() => false);
  const onLoadBuffer = vi.fn();
  const bridge = attachEmbedBridge({ targetWindow, onLoadBuffer, onFocusAxis, onSimFrame });
  const listener = dispatch.get("message");
  const dispatchMessage = (data, origin = "http://localhost:4173", eventSource = source) =>
    listener({ origin, source: eventSource, data });
  return {
    targetWindow,
    parent,
    dispatch,
    listener,
    source,
    bridge,
    controller,
    onSimFrame,
    onLoadBuffer,
    onFocusAxis,
    setCollisions(next) {
      collisions = next;
    },
    dispatchMessage
  };
}

describe("sim_frame origin validation and sanitization", () => {
  it("sanitizes finite numeric axes while stripping non-finite and prototype-polluting keys", () => {
    const axes = JSON.parse(
      '{"demo_x":12.5,"demo_z":-4,"bad":"9","nan":null,"__proto__":99,"constructor":88,"prototype":77}'
    );
    expect(sanitizeSimFrameAxes(axes)).toEqual({ demo_x: 12.5, demo_z: -4 });
    expect(sanitizeSimFrameAxes(null)).toBeNull();
    expect(sanitizeSimFrameAxes([])).toBeNull();
    expect(sanitizeSimFrameAxes({ demo_x: Number.NaN })).toBeNull();
    expect(sanitizeSimFrameAxes({ demo_x: Number.POSITIVE_INFINITY })).toBeNull();
  });

  it("strictly rejects sim_frame messages from untrusted or mismatched origins", async () => {
    const harness = createHarness();
    harness.controller.toggleDemoCycle(true);
    const badOrigins = [
      "https://evil.example.com",
      "http://localhost.evil.com",
      "https://siegzeon0079.github.io.evil.com",
      "https://siegzeon0079.github.io:444",
      "http://localhost:4173.evil.com"
    ];

    for (const origin of badOrigins) {
      await harness.dispatchMessage(
        { type: "sim_frame", seq: 1, axes: { demo_x: 80 } },
        origin
      );
    }

    expect(harness.onSimFrame).not.toHaveBeenCalled();
    expect(harness.source.postMessage).not.toHaveBeenCalled();
    expect(harness.controller.getState().axes.demo_x.pos).toBe(0);
    expect(harness.controller.getState().demoActive).toBe(true);
    expect(harness.bridge.emitSimFeedback({ axes: harness.controller.getFeedbackAxes() })).toBe(false);
    expect(harness.source.postMessage).not.toHaveBeenCalled();
  });

  it("preserves the existing opaque-null origin rule with explicit wildcard target", async () => {
    const harness = createHarness();
    await harness.dispatchMessage(
      { type: "sim_frame", seq: 9, axes: { demo_x: 20 } },
      "null"
    );

    expect(harness.controller.getState().axes.demo_x.pos).toBe(20);
    expect(harness.source.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: "sim_feedback", seq: 9 }),
      "*"
    );
  });
});

describe("sim_frame application and sim_feedback emission", () => {
  it("clamps axis values, computes limit/home flags, and echoes seq with BVH collisions", async () => {
    const harness = createHarness({
      hits: [{ idA: "body_a", idB: "body_b", labelA: "Arm A", labelB: "Box B" }]
    });
    const before = Date.now();
    await harness.dispatchMessage({
      type: "sim_frame",
      seq: 42,
      axes: {
        demo_x: 500,
        demo_z: -20,
        demo_r: 0.002,
        unknown_axis: 123
      }
    });

    const state = harness.controller.getState();
    expect(state.axes.demo_x.pos).toBe(140);
    expect(state.axes.demo_z.pos).toBe(0);
    expect(state.axes.demo_r.pos).toBeCloseTo(0.002, 9);
    expect(state.axes.demo_x.target).toBe(140);
    expect(state.axes.demo_x.busy).toBe(false);

    expect(harness.source.postMessage).toHaveBeenCalledTimes(1);
    const [feedback, targetOrigin] = harness.source.postMessage.mock.calls[0];
    expect(targetOrigin).toBe("http://localhost:4173");
    expect(feedback).toMatchObject({
      type: "sim_feedback",
      seq: 42,
      collided: true,
      collisions: [{ a: "Arm A", b: "Box B" }],
      axes: {
        demo_x: { pos: 140, atMinLimit: false, atMaxLimit: true, atHome: false },
        demo_z: { pos: 0, atMinLimit: true, atMaxLimit: false, atHome: true },
        demo_r: { pos: 0.002, atMinLimit: false, atMaxLimit: false, atHome: false }
      }
    });
    expect(feedback.timestamp).toBeGreaterThanOrEqual(before);
    expect(feedback.timestamp).toBeLessThanOrEqual(Date.now());

    harness.setCollisions([]);
    await harness.dispatchMessage({
      type: "sim_frame",
      seq: 43,
      axes: { demo_r: 0.0005 }
    });
    const [secondFeedback, secondOrigin] = harness.source.postMessage.mock.calls[1];
    expect(secondOrigin).toBe("http://localhost:4173");
    expect(secondFeedback).toMatchObject({
      type: "sim_feedback",
      seq: 43,
      collided: false,
      collisions: [],
      axes: {
        demo_r: { atMinLimit: false, atMaxLimit: false, atHome: true }
      }
    });
  });

  it("safely ignores malformed payloads, invalid values, unknown axes, and prototype keys", async () => {
    const harness = createHarness();
    const malformed = [
      null,
      "not-an-object",
      42,
      [],
      { type: "sim_frame" },
      { type: "sim_frame", axes: null },
      { type: "sim_frame", axes: [] },
      { type: "sim_frame", axes: { demo_x: Number.NaN, demo_z: Number.POSITIVE_INFINITY } },
      { type: "sim_frame", axes: { demo_x: "50" } },
      JSON.parse('{"type":"sim_frame","seq":1,"axes":{"__proto__":90,"constructor":80,"prototype":70}}')
    ];

    for (const payload of malformed) {
      await expect(harness.dispatchMessage(payload)).resolves.toBeUndefined();
    }
    expect(harness.onSimFrame).not.toHaveBeenCalled();
    expect(harness.source.postMessage).not.toHaveBeenCalled();
    expect(harness.controller.getState().axes.demo_x.pos).toBe(0);

    const throwingAxes = {};
    Object.defineProperty(throwingAxes, "demo_x", {
      enumerable: true,
      get() {
        throw new Error("boom");
      }
    });
    await expect(harness.dispatchMessage({ type: "sim_frame", axes: throwingAxes }))
      .resolves.toBeUndefined();
    expect(harness.onSimFrame).not.toHaveBeenCalled();

    await expect(harness.dispatchMessage({
      type: "sim_frame",
      seq: 5,
      axes: { ghost_axis: 99 }
    })).resolves.toBeUndefined();
    expect(harness.controller.getState().axes.demo_x.pos).toBe(0);
    expect(harness.source.postMessage).toHaveBeenCalledTimes(1);
    expect(harness.source.postMessage.mock.calls[0][0].seq).toBe(5);

    const mixed = JSON.parse(
      '{"type":"sim_frame","seq":6,"axes":{"demo_x":25,"__proto__":90,"constructor":80,"prototype":70,"ghost":7}}'
    );
    await expect(harness.dispatchMessage(mixed)).resolves.toBeUndefined();
    expect(harness.controller.getState().axes.demo_x.pos).toBe(25);
    expect({}.demo_x).toBeUndefined();
    expect(Object.prototype.polluted).toBeUndefined();
    const [feedback] = harness.source.postMessage.mock.calls.at(-1);
    expect(feedback.seq).toBe(6);
    expect(feedback.axes.demo_x.pos).toBe(25);
  });
});

describe("driver-conflict handoff", () => {
  it("stops Auto Demo Cycle and local sim stepping when sim_frame takes over", async () => {
    const harness = createHarness();
    const controller = harness.controller;
    expect(controller.toggleDemoCycle(true)).toBe(true);
    expect(controller.getState().demoActive).toBe(true);
    for (let i = 0; i < 5; i++) controller.step(0.02);
    expect(controller.getState().axes.demo_x.busy).toBe(true);

    await harness.dispatchMessage({
      type: "sim_frame",
      seq: 10,
      axes: { demo_x: 40, demo_r: -25 }
    });

    const afterFrame = controller.getState();
    expect(afterFrame.demoActive).toBe(false);
    expect(afterFrame.axes.demo_x).toMatchObject({ pos: 40, vel: 0, busy: false, target: 40 });
    expect(afterFrame.axes.demo_r).toMatchObject({ pos: -25, vel: 0, busy: false, target: -25 });
    for (const axis of Object.values(afterFrame.axes)) {
      expect(axis.vel).toBe(0);
      expect(axis.busy).toBe(false);
    }

    const frozen = {
      x: afterFrame.axes.demo_x.pos,
      z: afterFrame.axes.demo_z.pos,
      r: afterFrame.axes.demo_r.pos
    };
    for (let i = 0; i < 30; i++) controller.step(0.05);
    const settled = controller.getState();
    expect(settled.axes.demo_x.pos).toBeCloseTo(frozen.x, 9);
    expect(settled.axes.demo_z.pos).toBeCloseTo(frozen.z, 9);
    expect(settled.axes.demo_r.pos).toBeCloseTo(frozen.r, 9);
  });

  it("cancels an in-flight local move instead of fighting the external frame", async () => {
    const harness = createHarness();
    const controller = harness.controller;
    expect(controller.moveAbsolute("demo_x", 130)).toBe(true);
    for (let i = 0; i < 5; i++) controller.step(0.02);
    expect(controller.getState().axes.demo_x.busy).toBe(true);

    await harness.dispatchMessage({
      type: "sim_frame",
      seq: 11,
      axes: { demo_x: -30 }
    });

    expect(controller.getState().axes.demo_x).toMatchObject({
      pos: -30,
      target: -30,
      vel: 0,
      busy: false
    });
    for (let i = 0; i < 20; i++) controller.step(0.05);
    expect(controller.getState().axes.demo_x.pos).toBeCloseTo(-30, 9);
  });

  it("passes stop through and still yields local simulation drivers", async () => {
    const harness = createHarness();
    const controller = harness.controller;
    controller.moveAbsolute("demo_x", 100);
    controller.step(0.04);
    await harness.dispatchMessage({
      type: "sim_frame",
      seq: 12,
      stop: true,
      axes: { demo_x: 12 }
    });
    expect(harness.onSimFrame).toHaveBeenCalledWith({
      seq: 12,
      axes: { demo_x: 12 },
      stop: true
    });
    expect(controller.getState().axes.demo_x).toMatchObject({
      pos: 12,
      target: 12,
      vel: 0,
      busy: false
    });
  });
});

describe("local feedback helper and envelope builder", () => {
  it("emitSimFeedback posts local Simulate/BVH state back to the validated origin", async () => {
    const hits = [{ labelA: "Arm", labelB: "Fixture" }];
    const harness = createHarness({ hits });
    await harness.dispatchMessage({ type: "sim_frame", seq: 1, axes: { demo_x: 10 } });
    harness.source.postMessage.mockClear();

    const emitted = harness.bridge.emitSimFeedback({
      seq: 77,
      axes: harness.controller.getFeedbackAxes(),
      collisions: hits,
      collided: true
    });
    expect(emitted).toBe(true);
    expect(harness.source.postMessage).toHaveBeenCalledTimes(1);
    const [feedback, origin] = harness.source.postMessage.mock.calls[0];
    expect(origin).toBe("http://localhost:4173");
    expect(feedback).toMatchObject({
      type: "sim_feedback",
      seq: 77,
      collided: true,
      collisions: [{ a: "Arm", b: "Fixture" }],
      axes: {
        demo_x: { pos: 10, atMinLimit: false, atMaxLimit: false, atHome: false }
      }
    });
    expect(typeof feedback.timestamp).toBe("number");
  });

  it("buildSimFeedback derives tolerance flags and normalizes collisions", () => {
    const tolerance = SIM_FEEDBACK_TOLERANCE;
    const feedback = buildSimFeedback({
      seq: Number.NaN,
      timestamp: 1234,
      collisions: [
        { a: "A", b: "B" },
        { idA: "id1", idB: "id2", labelA: "L1", labelB: "L2" },
        { a: "missing-b" },
        "bad"
      ],
      axes: {
        atMin: { pos: 0.0005, minPos: 0, maxPos: 10, homePos: 5 },
        almostMax: { pos: 10 - tolerance * 0.5, minPos: 0, maxPos: 10, homePos: 5 },
        justOffHome: { pos: 5 + tolerance * 2, minPos: 0, maxPos: 10, homePos: 5 },
        atHome: { pos: 5 - tolerance * 0.5, minPos: 0, maxPos: 10, homePos: 5 },
        precomputed: { pos: 3, atMinLimit: false, atMaxLimit: false, atHome: true },
        invalid: { pos: Number.NaN }
      }
    });

    expect(feedback).toEqual({
      type: "sim_feedback",
      seq: null,
      timestamp: 1234,
      collided: true,
      collisions: [
        { a: "A", b: "B" },
        { a: "L1", b: "L2" }
      ],
      axes: {
        atMin: { pos: 0.0005, atMinLimit: true, atMaxLimit: false, atHome: false },
        almostMax: { pos: 10 - tolerance * 0.5, atMinLimit: false, atMaxLimit: true, atHome: false },
        justOffHome: { pos: 5 + tolerance * 2, atMinLimit: false, atMaxLimit: false, atHome: false },
        atHome: { pos: 5 - tolerance * 0.5, atMinLimit: false, atMaxLimit: false, atHome: true },
        precomputed: { pos: 3, atMinLimit: false, atMaxLimit: false, atHome: true }
      }
    });
  });
});

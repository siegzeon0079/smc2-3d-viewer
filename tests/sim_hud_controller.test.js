import { describe, expect, it, vi } from "vitest";
import { buildSimAxisConfigs, createSimHudController } from "../src/sim_hud_controller.js";

const SAMPLE_CONTROLS = [
  { id: "demo_x", label: "MC_AxisX", type: "linear", unit: "mm", min: -140, max: 140, value: 0 },
  { id: "demo_z", label: "MC_AxisZ", type: "linear", unit: "mm", min: 0, max: 75, value: 10 },
  { id: "demo_r", label: "MC_AxisR", type: "rotate", unit: "deg", min: -180, max: 180, value: 0 }
];

describe("buildSimAxisConfigs", () => {
  it("converts viewer controls into valid simulator configs with clamped defaults", () => {
    const configs = buildSimAxisConfigs(SAMPLE_CONTROLS);
    expect(configs).toHaveLength(3);
    expect(configs[0]).toMatchObject({
      id: "demo_x",
      unit: "mm",
      minPos: -140,
      maxPos: 140,
      homePos: 0,
      initialPos: 0
    });
    expect(configs[0].maxVel).toBeGreaterThan(0);
    expect(configs[0].accel).toBeGreaterThan(0);
    expect(configs[0].decel).toBeGreaterThan(0);
    expect(configs[1].initialPos).toBe(10);
    expect(configs[2].unit).toBe("deg");
  });

  it("skips malformed or duplicate controls safely", () => {
    const configs = buildSimAxisConfigs([
      null,
      { id: "", min: 0, max: 10 },
      { id: "bad_bounds", min: 50, max: 50 },
      { id: "nan_bounds", min: Number.NaN, max: 100 },
      { id: "ok", type: "bool_stroke", min: 0, max: 80, value: 999 },
      { id: "ok", type: "linear", min: 0, max: 100 }
    ]);
    expect(configs).toHaveLength(1);
    expect(configs[0]).toMatchObject({ id: "ok", minPos: 0, maxPos: 80, initialPos: 80 });
  });
});

describe("createSimHudController mode switching", () => {
  it("switches cleanly between Simulate, Replay, and Live and stops active simulation on exit", () => {
    const onModeChange = vi.fn();
    const ctrl = createSimHudController({ initialMode: "replay", onModeChange });
    ctrl.loadControls(SAMPLE_CONTROLS);

    expect(ctrl.getMode()).toBe("replay");
    expect(ctrl.moveAbsolute("demo_x", 50)).toBe(false);

    ctrl.setMode("simulate");
    expect(onModeChange).toHaveBeenLastCalledWith("simulate", "replay");
    expect(ctrl.moveAbsolute("demo_x", 100)).toBe(true);
    ctrl.step(0.05);
    expect(ctrl.getState().axes.demo_x.busy).toBe(true);

    ctrl.setMode("live");
    expect(onModeChange).toHaveBeenLastCalledWith("live", "simulate");
    expect(ctrl.getState().demoActive).toBe(false);
    expect(ctrl.getState().axes.demo_x.mode).toBeUndefined();
    expect(ctrl.getSimulator().getAxis("demo_x").mode).toBe("stopping");
    expect(ctrl.step(0.05)).toBeNull();

    ctrl.setMode("replay");
    expect(onModeChange).toHaveBeenLastCalledWith("replay", "live");
  });

  it("rejects unknown mode names", () => {
    const ctrl = createSimHudController();
    expect(() => ctrl.setMode("invalid")).toThrow(/Unsupported mode/);
  });
});

describe("Simulate mode motion, STOP ALL, and Demo Cycle", () => {
  it("moves, jogs, homes, and decelerates cleanly on stopAll", () => {
    const applied = [];
    const ctrl = createSimHudController({
      initialMode: "simulate",
      onApplySnapshot: (snap) => applied.push(snap)
    });
    ctrl.loadControls(SAMPLE_CONTROLS);

    expect(ctrl.jog("demo_x", 1)).toBe(true);
    for (let i = 0; i < 10; i++) ctrl.step(0.02);
    expect(ctrl.getState().axes.demo_x.pos).toBeGreaterThan(0);

    ctrl.stopAll();
    expect(ctrl.getState().demoActive).toBe(false);
    for (let i = 0; i < 500; i++) {
      const snap = ctrl.step(0.02);
      if (!snap.demo_x.busy) break;
    }
    expect(ctrl.getState().axes.demo_x.vel).toBe(0);
    expect(ctrl.getState().axes.demo_x.busy).toBe(false);

    ctrl.home("demo_x");
    for (let i = 0; i < 1000; i++) {
      const snap = ctrl.step(0.02);
      if (!snap.demo_x.busy) break;
    }
    expect(ctrl.getState().axes.demo_x.pos).toBeCloseTo(0, 6);
    expect(ctrl.getState().axes.demo_x.homed).toBe(true);
    expect(applied.length).toBeGreaterThan(0);
  });

  it("advances through createDemoCycle waypoints automatically when axes settle", () => {
    const ctrl = createSimHudController({ initialMode: "simulate" });
    ctrl.loadControls([
      { id: "ax", label: "AX", type: "linear", unit: "mm", min: 0, max: 100, value: 50 }
    ]);

    expect(ctrl.toggleDemoCycle(true)).toBe(true);
    expect(ctrl.getState().demoActive).toBe(true);

    // First waypoint is 10% (10 mm)
    expect(ctrl.getState().axes.ax.target).toBeCloseTo(10, 6);
    let sawSecondWaypoint = false;
    for (let i = 0; i < 1000; i++) {
      const snap = ctrl.step(0.05);
      if (Math.abs(snap.ax.target - 90) < 1e-6) {
        sawSecondWaypoint = true;
        break;
      }
    }
    expect(sawSecondWaypoint).toBe(true);

    expect(ctrl.toggleDemoCycle(false)).toBe(false);
    expect(ctrl.getState().demoActive).toBe(false);
  });
});

describe("BVH collision halt interlock", () => {
  it("halts all axes on collision, blocks motion, and clears on reset", () => {
    const onCollisionHalt = vi.fn();
    const ctrl = createSimHudController({
      initialMode: "simulate",
      onCollisionHalt
    });
    ctrl.loadControls(SAMPLE_CONTROLS);

    ctrl.moveAbsolute("demo_x", 120);
    ctrl.moveAbsolute("demo_r", 90);
    for (let i = 0; i < 5; i++) ctrl.step(0.02);

    const hits = [{ labelA: "Demo · Z", labelB: "Box: Workpiece_0" }];
    expect(ctrl.handleCollisionHits(hits)).toBe(true);
    expect(onCollisionHalt).toHaveBeenCalledTimes(1);

    const halted = ctrl.getState();
    expect(halted.collided).toBe(true);
    expect(halted.collisionSummary).toContain("Demo · Z");
    expect(halted.axes.demo_x.collided).toBe(true);
    expect(halted.axes.demo_r.collided).toBe(true);
    expect(halted.axes.demo_x.vel).toBe(0);
    expect(halted.axes.demo_r.vel).toBe(0);

    // Motion commands blocked while collided
    expect(ctrl.moveAbsolute("demo_x", 50)).toBe(false);
    expect(ctrl.jog("demo_x", 1)).toBe(false);
    expect(ctrl.home("demo_x")).toBe(false);
    expect(ctrl.toggleDemoCycle(true)).toBe(false);

    // Clear and reset restores motion
    ctrl.clearCollisionAndReset({ resetPositions: true });
    const resetState = ctrl.getState();
    expect(resetState.collided).toBe(false);
    expect(resetState.axes.demo_x.collided).toBe(false);
    expect(resetState.axes.demo_x.pos).toBe(0);
    expect(ctrl.moveAbsolute("demo_x", 30)).toBe(true);
  });

  it("does not halt when Stop on BVH Collision is disabled or outside Simulate mode", () => {
    const onCollisionHalt = vi.fn();
    const ctrl = createSimHudController({ initialMode: "simulate", onCollisionHalt });
    ctrl.loadControls(SAMPLE_CONTROLS);

    ctrl.setStopOnCollision(false);
    expect(ctrl.handleCollisionHits([{ labelA: "A", labelB: "B" }])).toBe(false);
    expect(ctrl.getState().collided).toBe(false);

    ctrl.setStopOnCollision(true);
    ctrl.setMode("replay");
    expect(ctrl.handleCollisionHits([{ labelA: "A", labelB: "B" }])).toBe(false);
    expect(onCollisionHalt).not.toHaveBeenCalled();
  });
});

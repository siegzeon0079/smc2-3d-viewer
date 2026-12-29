import { describe, expect, it } from "vitest";
import {
  KinematicAxisSimulator,
  MultiAxisKinematicSimulator,
  createDemoCycle
} from "../src/kinematic_simulator.js";

function axisConfig(overrides = {}) {
  return {
    id: "Axis1",
    minPos: -200,
    maxPos: 200,
    maxVel: 300,
    accel: 600,
    decel: 400,
    ...overrides
  };
}

function stepUntilIdle(sim, dt, id = sim.id, maxSteps = 20000) {
  let previousVel = sim.snapshot().vel;
  const maxDelta = Math.max(sim.accel, sim.decel) * dt + 1e-6;
  for (let i = 0; i < maxSteps; i++) {
    const snapshot = sim.step(dt)[id];
    const deltaVel = Math.abs(snapshot.vel - previousVel);
    expect(deltaVel).toBeLessThanOrEqual(maxDelta);
    previousVel = snapshot.vel;
    if (!snapshot.busy) return { snapshot, steps: i + 1 };
  }
  throw new Error("Simulator did not settle");
}

describe("KinematicAxisSimulator configuration", () => {
  it("applies defaults and clamps initial and home positions to soft limits", () => {
    const sim = new KinematicAxisSimulator(axisConfig({ minPos: 10, maxPos: 110 }));
    expect(sim.pos).toBe(10);
    expect(sim.homePos).toBe(10);
    expect(sim.snapshot()).toEqual({
      pos: 10,
      vel: 0,
      target: 10,
      busy: false,
      homed: false,
      atMinLimit: true,
      atMaxLimit: false,
      collided: false
    });

    const custom = new KinematicAxisSimulator(axisConfig({
      minPos: -50,
      maxPos: 50,
      homePos: 30,
      initialPos: 90
    }));
    expect(custom.pos).toBe(50);
    expect(custom.homePos).toBe(30);
  });

  it("rejects malformed axis configs", () => {
    expect(() => new KinematicAxisSimulator({ ...axisConfig(), id: "" })).toThrow(/id/);
    expect(() => new KinematicAxisSimulator(axisConfig({ minPos: 10, maxPos: 10 }))).toThrow(/maxPos > minPos/);
    expect(() => new KinematicAxisSimulator(axisConfig({ maxVel: 0 }))).toThrow(/maxVel/);
    expect(() => new KinematicAxisSimulator(axisConfig({ accel: -1 }))).toThrow(/accel/);
    expect(() => new KinematicAxisSimulator(axisConfig({ decel: Number.NaN }))).toThrow(/decel/);
  });

  it("ignores non-positive, NaN, and non-finite step deltas", () => {
    const sim = new KinematicAxisSimulator(axisConfig());
    sim.moveAbsolute(80);
    const before = sim.snapshot();
    for (const dt of [0, -0.05, Number.NaN, Number.POSITIVE_INFINITY, "0.1"]) {
      const snap = sim.step(dt);
      expect(snap.Axis1).toEqual(before);
    }
  });
});

describe("moveAbsolute and home motion ramps", () => {
  const dtValues = [0.01, 0.016, 0.05, 0.1];
  const decelValues = [100, 400, 1200];

  for (const dt of dtValues) {
    for (const decel of decelValues) {
      it(`settles positive, negative, and home moves without velocity snaps (dt=${dt}, decel=${decel})`, () => {
        const sim = new KinematicAxisSimulator(axisConfig({
          decel,
          accel: 900,
          maxVel: 350,
          homePos: -35
        }));

        sim.moveAbsolute(175);
        const positive = stepUntilIdle(sim, dt);
        expect(positive.snapshot.pos).toBeCloseTo(175, 9);
        expect(positive.snapshot.vel).toBe(0);
        expect(positive.snapshot.busy).toBe(false);
        expect(positive.snapshot.homed).toBe(false);

        sim.moveAbsolute(-140);
        const negative = stepUntilIdle(sim, dt);
        expect(negative.snapshot.pos).toBeCloseTo(-140, 9);
        expect(negative.snapshot.vel).toBe(0);
        expect(negative.snapshot.busy).toBe(false);

        sim.home();
        const homed = stepUntilIdle(sim, dt);
        expect(homed.snapshot.pos).toBeCloseTo(-35, 9);
        expect(homed.snapshot.vel).toBe(0);
        expect(homed.snapshot.busy).toBe(false);
        expect(homed.snapshot.homed).toBe(true);
        expect(homed.snapshot.target).toBe(-35);
      });
    }
  }

  it("marks an already-at-home axis homed immediately when home is requested", () => {
    const sim = new KinematicAxisSimulator(axisConfig({ homePos: 25, initialPos: 25 }));
    sim.home();
    expect(sim.snapshot()).toMatchObject({
      pos: 25,
      vel: 0,
      target: 25,
      busy: false,
      homed: true
    });
  });

  it("keeps homing state inactive when home is cancelled before arrival", () => {
    const sim = new KinematicAxisSimulator(axisConfig({ homePos: -80, initialPos: 60 }));
    sim.home();
    sim.step(0.05);
    sim.moveAbsolute(20);
    const { snapshot } = stepUntilIdle(sim, 0.05);
    expect(snapshot.pos).toBeCloseTo(20, 9);
    expect(snapshot.homed).toBe(false);
  });
});

describe("high-speed overshoot and mid-move retarget", () => {
  it("allows overshoot and returns smoothly without snapping when retargeted while fast", () => {
    const dt = 0.05;
    const sim = new KinematicAxisSimulator(axisConfig({
      minPos: -1000,
      maxPos: 1000,
      maxVel: 500,
      accel: 2000,
      decel: 100,
      initialPos: 0
    }));

    sim.moveAbsolute(100);
    let previousVel = 0;
    const maxDelta = Math.max(sim.accel, sim.decel) * dt + 1e-6;
    for (let i = 0; i < 200 && sim.pos < 45; i++) {
      const snap = sim.step(dt).Axis1;
      expect(Math.abs(snap.vel - previousVel)).toBeLessThanOrEqual(maxDelta);
      previousVel = snap.vel;
    }
    expect(sim.vel).toBeGreaterThan(20);

    sim.moveAbsolute(5);
    let maxPosition = sim.pos;
    previousVel = sim.vel;
    let settled = null;
    for (let i = 0; i < 20000; i++) {
      const snap = sim.step(dt).Axis1;
      expect(Math.abs(snap.vel - previousVel)).toBeLessThanOrEqual(maxDelta);
      previousVel = snap.vel;
      maxPosition = Math.max(maxPosition, snap.pos);
      if (!snap.busy) {
        settled = snap;
        break;
      }
    }

    expect(settled).not.toBeNull();
    expect(maxPosition).toBeGreaterThan(5);
    expect(settled.pos).toBeCloseTo(5, 9);
    expect(settled.vel).toBe(0);
    expect(settled.busy).toBe(false);
  });

  it("does not snap velocity to zero on arrival from high speed near the target", () => {
    const dt = 0.1;
    const sim = new KinematicAxisSimulator(axisConfig({
      minPos: -500,
      maxPos: 500,
      maxVel: 400,
      accel: 4000,
      decel: 80,
      initialPos: 0
    }));
    const maxDelta = Math.max(sim.accel, sim.decel) * dt + 1e-6;

    sim.moveAbsolute(60);
    for (let i = 0; i < 5; i++) sim.step(dt);
    sim.moveAbsolute(58);
    let previousVel = sim.vel;
    for (let i = 0; i < 20000; i++) {
      const snap = sim.step(dt).Axis1;
      expect(Math.abs(snap.vel - previousVel)).toBeLessThanOrEqual(maxDelta);
      previousVel = snap.vel;
      if (!snap.busy) {
        expect(snap.pos).toBeCloseTo(58, 9);
        expect(snap.vel).toBe(0);
        break;
      }
    }
    expect(sim.busy).toBe(false);
    expect(sim.pos).toBeCloseTo(58, 9);
  });
});

describe("soft-limit behavior", () => {
  it("clamps moveAbsolute targets and reports limit flags", () => {
    const sim = new KinematicAxisSimulator(axisConfig({ minPos: -10, maxPos: 30 }));
    sim.moveAbsolute(999);
    expect(sim.target).toBe(30);
    let result = stepUntilIdle(sim, 0.02);
    expect(result.snapshot.pos).toBe(30);
    expect(result.snapshot.atMaxLimit).toBe(true);
    expect(result.snapshot.atMinLimit).toBe(false);

    sim.moveAbsolute(-999);
    expect(sim.target).toBe(-10);
    result = stepUntilIdle(sim, 0.02);
    expect(result.snapshot.pos).toBe(-10);
    expect(result.snapshot.atMinLimit).toBe(true);
    expect(result.snapshot.atMaxLimit).toBe(false);
  });

  it("respects soft limits during jog and releases smoothly on jog(0)", () => {
    const sim = new KinematicAxisSimulator(axisConfig({
      minPos: 0,
      maxPos: 25,
      maxVel: 60,
      accel: 300,
      decel: 150,
      initialPos: 0
    }));

    sim.jog(-1);
    expect(sim.snapshot()).toMatchObject({
      pos: 0,
      vel: 0,
      busy: false,
      atMinLimit: true
    });
    sim.step(0.05);
    expect(sim.pos).toBe(0);
    expect(sim.isAtMinLimit()).toBe(true);

    sim.jog(1);
    const dt = 0.02;
    let previousVel = 0;
    const maxDelta = Math.max(sim.accel, sim.decel) * dt + 1e-6;
    let reachedLimit = false;
    for (let i = 0; i < 2000; i++) {
      const snap = sim.step(dt).Axis1;
      expect(snap.pos).toBeLessThanOrEqual(25);
      expect(snap.pos).toBeGreaterThanOrEqual(0);
      expect(Math.abs(snap.vel - previousVel)).toBeLessThanOrEqual(maxDelta);
      previousVel = snap.vel;
      if (snap.pos >= 25 - 1e-6 && !snap.busy) {
        reachedLimit = true;
        break;
      }
    }
    expect(reachedLimit).toBe(true);
    expect(sim.pos).toBe(25);
    expect(sim.vel).toBe(0);
    expect(sim.snapshot().atMaxLimit).toBe(true);

    sim.jog(-1);
    for (let i = 0; i < 10; i++) {
      const snap = sim.step(0.02).Axis1;
      expect(snap.pos).toBeLessThan(25);
    }
    expect(Math.abs(sim.vel)).toBeGreaterThan(0);
    sim.jog(0);
    let stopPreviousVel = sim.vel;
    let settled = null;
    for (let i = 0; i < 2000; i++) {
      const snap = sim.step(0.02).Axis1;
      expect(Math.abs(snap.vel - stopPreviousVel)).toBeLessThanOrEqual(150 * 0.02 + 1e-6);
      stopPreviousVel = snap.vel;
      if (!snap.busy) {
        settled = snap;
        break;
      }
    }
    expect(settled).not.toBeNull();
    expect(settled.vel).toBe(0);
    expect(settled.pos).toBeGreaterThanOrEqual(0);
  });

  it("rejects invalid jog directions", () => {
    const sim = new KinematicAxisSimulator(axisConfig());
    expect(() => sim.jog(2)).toThrow(/jog direction/);
    expect(() => sim.jog(NaN)).toThrow(/jog direction/);
  });
});

describe("stop, stopAll, collision interlock, and reset", () => {
  it("stop decelerates to zero and cancels active move", () => {
    const dt = 0.02;
    const sim = new KinematicAxisSimulator(axisConfig({
      minPos: -500,
      maxPos: 500,
      maxVel: 200,
      accel: 1000,
      decel: 200
    }));
    sim.moveAbsolute(400);
    for (let i = 0; i < 10; i++) sim.step(dt);
    expect(sim.vel).toBeGreaterThan(20);

    sim.stop();
    expect(sim.busy).toBe(true);
    let previousVel = sim.vel;
    const maxDelta = Math.max(sim.accel, sim.decel) * dt + 1e-6;
    const stoppedAt = sim.pos;
    let settled = null;
    for (let i = 0; i < 5000; i++) {
      const snap = sim.step(dt).Axis1;
      expect(Math.abs(snap.vel - previousVel)).toBeLessThanOrEqual(maxDelta);
      previousVel = snap.vel;
      if (!snap.busy) {
        settled = snap;
        break;
      }
    }
    expect(settled).not.toBeNull();
    expect(settled.vel).toBe(0);
    expect(settled.pos).toBeGreaterThan(stoppedAt);
    expect(settled.pos).toBeLessThan(400);
    expect(settled.target).toBeCloseTo(settled.pos, 9);

    const restingPos = settled.pos;
    for (let i = 0; i < 10; i++) sim.step(dt);
    expect(sim.pos).toBeCloseTo(restingPos, 9);
    expect(sim.vel).toBe(0);
  });

  it("halts immediately on collision and blocks all motion until cleared", () => {
    const sim = new KinematicAxisSimulator(axisConfig());
    sim.moveAbsolute(120);
    for (let i = 0; i < 5; i++) sim.step(0.02);
    expect(Math.abs(sim.vel)).toBeGreaterThan(0);

    sim.haltOnCollision();
    const frozen = sim.snapshot();
    expect(frozen).toMatchObject({
      vel: 0,
      busy: false,
      collided: true
    });
    const frozenPos = frozen.pos;
    const frozenTarget = frozen.target;

    sim.moveAbsolute(150);
    sim.jog(1);
    sim.home();
    sim.stop();
    for (let i = 0; i < 20; i++) {
      const snap = sim.step(0.05).Axis1;
      expect(snap.pos).toBe(frozenPos);
      expect(snap.vel).toBe(0);
      expect(snap.collided).toBe(true);
      expect(snap.busy).toBe(false);
      expect(snap.target).toBe(frozenTarget);
    }

    sim.clearCollision();
    expect(sim.snapshot().collided).toBe(false);
    sim.moveAbsolute(10);
    const result = stepUntilIdle(sim, 0.02);
    expect(result.snapshot.pos).toBeCloseTo(10, 9);
    expect(result.snapshot.collided).toBe(false);
  });

  it("reset clears collision and restores initial state after a halt", () => {
    const sim = new KinematicAxisSimulator(axisConfig({
      initialPos: 15,
      homePos: 5
    }));
    sim.home();
    stepUntilIdle(sim, 0.02);
    expect(sim.snapshot().homed).toBe(true);
    sim.moveAbsolute(100);
    sim.step(0.02);
    sim.haltOnCollision();

    sim.reset();
    expect(sim.snapshot()).toMatchObject({
      pos: 15,
      vel: 0,
      target: 15,
      busy: false,
      homed: false,
      collided: false
    });
    sim.moveAbsolute(40);
    const result = stepUntilIdle(sim, 0.02);
    expect(result.snapshot.pos).toBeCloseTo(40, 9);
  });
});

describe("MultiAxisKinematicSimulator", () => {
  const configs = [
    axisConfig({ id: "MC_AxisX", minPos: -140, maxPos: 140, maxVel: 120, accel: 500, decel: 300 }),
    axisConfig({ id: "MC_AxisR", minPos: -180, maxPos: 180, maxVel: 90, accel: 400, decel: 200, homePos: 0 })
  ];

  it("steps axes independently and returns a plain telemetry snapshot map", () => {
    const multi = new MultiAxisKinematicSimulator(configs);
    expect(multi.getAxisIds()).toEqual(["MC_AxisX", "MC_AxisR"]);

    multi.moveAbsolute("MC_AxisX", 100);
    multi.home("MC_AxisR");
    multi.moveAbsolute("MC_AxisR", -60);

    const snap1 = multi.step(0.02);
    expect(snap1).toEqual({
      MC_AxisX: {
        pos: expect.any(Number),
        vel: expect.any(Number),
        target: 100,
        busy: true,
        homed: false,
        atMinLimit: false,
        atMaxLimit: false,
        collided: false
      },
      MC_AxisR: {
        pos: expect.any(Number),
        vel: expect.any(Number),
        target: -60,
        busy: true,
        homed: true,
        atMinLimit: false,
        atMaxLimit: false,
        collided: false
      }
    });
    expect(snap1.MC_AxisX.pos).toBeGreaterThan(0);
    expect(snap1.MC_AxisR.pos).toBeLessThan(0);

    multi.stop("MC_AxisR");
    let settledR = null;
    let settledX = null;
    for (let i = 0; i < 20000 && (!settledR || !settledX); i++) {
      const snap = multi.step(0.02);
      if (!settledR && !snap.MC_AxisR.busy) settledR = snap.MC_AxisR;
      if (!settledX && !snap.MC_AxisX.busy) settledX = snap.MC_AxisX;
    }
    expect(settledR).not.toBeNull();
    expect(settledR.vel).toBe(0);
    expect(settledR.pos).toBeGreaterThan(-60);
    expect(settledX).not.toBeNull();
    expect(settledX.pos).toBeCloseTo(100, 9);
    expect(settledX.vel).toBe(0);
  });

  it("stopAll stops every axis and freezes their positions after settling", () => {
    const multi = new MultiAxisKinematicSimulator(configs);
    multi.moveAbsolute("MC_AxisX", 120);
    multi.moveAbsolute("MC_AxisR", 120);
    for (let i = 0; i < 8; i++) multi.step(0.02);
    multi.stopAll();
    const snap = multi.snapshot();
    expect(snap.MC_AxisX.busy).toBe(true);
    expect(snap.MC_AxisR.busy).toBe(true);

    for (let i = 0; i < 5000; i++) {
      const current = multi.step(0.02);
      if (!current.MC_AxisX.busy && !current.MC_AxisR.busy) break;
    }
    const stopped = multi.snapshot();
    expect(stopped.MC_AxisX.vel).toBe(0);
    expect(stopped.MC_AxisR.vel).toBe(0);
    expect(stopped.MC_AxisX.busy).toBe(false);
    expect(stopped.MC_AxisR.busy).toBe(false);
    const frozenX = stopped.MC_AxisX.pos;
    const frozenR = stopped.MC_AxisR.pos;
    multi.step(0.05);
    expect(multi.snapshot().MC_AxisX.pos).toBeCloseTo(frozenX, 9);
    expect(multi.snapshot().MC_AxisR.pos).toBeCloseTo(frozenR, 9);
  });

  it("supports per-axis collision interlocks and resets", () => {
    const multi = new MultiAxisKinematicSimulator(configs);
    multi.moveAbsolute("MC_AxisX", 90);
    multi.moveAbsolute("MC_AxisR", 40);
    multi.step(0.05);
    multi.haltOnCollision("MC_AxisX");
    const xFrozen = multi.snapshot().MC_AxisX.pos;
    for (let i = 0; i < 10; i++) multi.step(0.02);
    const current = multi.snapshot();
    expect(current.MC_AxisX.pos).toBe(xFrozen);
    expect(current.MC_AxisX.collided).toBe(true);
    expect(current.MC_AxisR.pos).not.toBe(0);
    expect(current.MC_AxisR.collided).toBe(false);

    multi.clearCollision("MC_AxisX");
    multi.moveAbsolute("MC_AxisX", 5);
    for (let i = 0; i < 10000; i++) {
      if (!multi.step(0.02).MC_AxisX.busy) break;
    }
    expect(multi.snapshot().MC_AxisX.pos).toBeCloseTo(5, 9);

    multi.reset();
    expect(multi.snapshot().MC_AxisX.pos).toBe(0);
    expect(multi.snapshot().MC_AxisR.pos).toBe(0);
  });

  it("validates duplicate and unknown axis ids and guards internal step deltas", () => {
    expect(() => new MultiAxisKinematicSimulator([configs[0], { ...configs[0] }]))
      .toThrow(/Duplicate axis id/);
    const multi = new MultiAxisKinematicSimulator(configs);
    expect(() => multi.getAxis("missing")).toThrow(/Unknown axis id/);
    multi.moveAbsolute("MC_AxisX", 50);
    const before = multi.snapshot();
    expect(multi.step(0)).toEqual(before);
    expect(multi.step(-1)).toEqual(before);
    expect(multi.step(Number.NaN)).toEqual(before);
  });
});

describe("createDemoCycle", () => {
  const configs = [
    axisConfig({ id: "MC_AxisX", minPos: -140, maxPos: 140 }),
    axisConfig({ id: "MC_AxisZ", minPos: 0, maxPos: 75 }),
    axisConfig({ id: "MC_AxisR", minPos: -180, maxPos: 180 })
  ];

  it("creates a deterministic waypoint loop strictly within 10%-90% travel", () => {
    const cycle = createDemoCycle(configs);
    expect(cycle).toHaveLength(3);
    expect(createDemoCycle(configs)).toEqual(cycle);

    for (const frame of cycle) {
      expect(Object.keys(frame)).toEqual(["MC_AxisX", "MC_AxisZ", "MC_AxisR"]);
      for (const config of configs) {
        const span = config.maxPos - config.minPos;
        const low = config.minPos + span * 0.1;
        const high = config.minPos + span * 0.9;
        const value = frame[config.id];
        expect(Number.isFinite(value)).toBe(true);
        expect(value).toBeGreaterThanOrEqual(low - 1e-12);
        expect(value).toBeLessThanOrEqual(high + 1e-12);
        expect(value).toBeGreaterThan(config.minPos);
        expect(value).toBeLessThan(config.maxPos);
      }
    }

    expect(cycle[0].MC_AxisX).toBeCloseTo(-112, 9);
    expect(cycle[1].MC_AxisX).toBeCloseTo(112, 9);
    expect(cycle[2].MC_AxisZ).toBeCloseTo(37.5, 9);
  });

  it("returns an empty loop for no axes", () => {
    expect(createDemoCycle([])).toEqual([]);
  });
});

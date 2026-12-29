import { MultiAxisKinematicSimulator, createDemoCycle } from "./kinematic_simulator.js";

export const SIM_MODES = Object.freeze(["simulate", "replay", "live"]);

const BLOCKED_AXIS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function cancelAxisMotion(axis) {
  axis.vel = 0;
  axis.target = axis.pos;
  axis.busy = false;
  axis.mode = "idle";
  axis.jogDirection = 0;
}

/**
 * Converts viewer kinematic control descriptors into MultiAxisKinematicSimulator configs.
 * Units are preserved 1:1 with each control (`mm` for linear/bool_stroke, `deg` for rotate).
 */
export function buildSimAxisConfigs(controls) {
  if (!Array.isArray(controls)) return [];
  const configs = [];
  const seen = new Set();

  for (const ctrl of controls) {
    if (!ctrl || typeof ctrl !== "object") continue;
    const id = String(ctrl.id ?? "").trim();
    if (!id || seen.has(id)) continue;
    const minPos = Number(ctrl.min);
    const maxPos = Number(ctrl.max);
    if (!Number.isFinite(minPos) || !Number.isFinite(maxPos) || !(maxPos > minPos)) continue;

    const span = maxPos - minPos;
    const isRotate = ctrl.type === "rotate";
    const maxVel = isRotate
      ? clamp(span * 0.5, 30, 180)
      : clamp(span * 0.5, 25, 300);
    const accel = maxVel * 2.5;
    const decel = maxVel * 3;
    const homePos = clamp(0, minPos, maxPos);
    const initialVal = Number(ctrl.value);
    const initialPos = Number.isFinite(initialVal) ? clamp(initialVal, minPos, maxPos) : homePos;

    seen.add(id);
    configs.push({
      id,
      label: String(ctrl.label || id),
      unit: String(ctrl.unit || (isRotate ? "deg" : "mm")),
      type: String(ctrl.type || "linear"),
      minPos,
      maxPos,
      maxVel,
      accel,
      decel,
      homePos,
      initialPos
    });
  }

  return configs;
}

/**
 * Coordinates the offline Simulate mode state machine alongside Replay and Live modes.
 * Pure JS (no DOM/WebGL imports) so it can be unit-tested directly under Vitest.
 */
export function createSimHudController({
  initialMode = "replay",
  onModeChange = () => {},
  onCollisionHalt = () => {},
  onApplySnapshot = () => {}
} = {}) {
  let mode = SIM_MODES.includes(initialMode) ? initialMode : "replay";
  let axisConfigs = [];
  let sim = null;
  let demoWaypoints = [];
  let demoWaypointIdx = 0;
  let demoActive = false;
  let stopOnCollision = true;
  let collided = false;
  let collisionSummary = "";

  function emitSnapshot() {
    if (!sim) return {};
    const snap = sim.snapshot();
    onApplySnapshot(snap);
    return snap;
  }

  function applyWaypoint(index) {
    if (!sim || !demoWaypoints.length) return;
    const frame = demoWaypoints[index % demoWaypoints.length];
    for (const [id, target] of Object.entries(frame)) {
      sim.moveAbsolute(id, target);
    }
  }

  function haltAllAxes() {
    if (!sim) return;
    for (const id of sim.getAxisIds()) {
      sim.haltOnCollision(id);
    }
  }

  function clearAllCollisions() {
    if (!sim) return;
    for (const id of sim.getAxisIds()) {
      sim.clearCollision(id);
    }
  }

  return {
    getMode() {
      return mode;
    },

    getAxisConfigs() {
      return axisConfigs.map((cfg) => ({ ...cfg }));
    },

    getSimulator() {
      return sim;
    },

    loadControls(controls) {
      axisConfigs = buildSimAxisConfigs(controls);
      sim = axisConfigs.length > 0 ? new MultiAxisKinematicSimulator(axisConfigs) : null;
      demoWaypoints = createDemoCycle(axisConfigs);
      demoWaypointIdx = 0;
      demoActive = false;
      collided = false;
      collisionSummary = "";
      return this.getState();
    },

    setMode(nextMode) {
      if (!SIM_MODES.includes(nextMode)) {
        throw new Error(`Unsupported mode: ${nextMode}`);
      }
      const prevMode = mode;
      if (nextMode === prevMode) return mode;

      if (prevMode === "simulate") {
        demoActive = false;
        if (sim) sim.stopAll();
      }

      mode = nextMode;

      if (nextMode === "simulate" && sim) {
        emitSnapshot();
      }

      onModeChange(nextMode, prevMode);
      return mode;
    },

    syncControlValue(id, value) {
      if (!sim || !sim.axes.has(id)) return false;
      const numeric = Number(value);
      if (!Number.isFinite(numeric)) return false;
      const axis = sim.getAxis(id);
      const clamped = clamp(numeric, axis.minPos, axis.maxPos);
      axis.pos = clamped;
      axis.target = clamped;
      cancelAxisMotion(axis);
      return true;
    },

    applyExternalFrame(axes, { stop = false } = {}) {
      demoActive = false;
      if (!sim) return { applied: {}, axes: {} };

      for (const id of sim.getAxisIds()) {
        cancelAxisMotion(sim.getAxis(id));
      }

      const applied = {};
      if (axes && typeof axes === "object" && !Array.isArray(axes)) {
        for (const id of Object.keys(axes)) {
          if (BLOCKED_AXIS_KEYS.has(id)) continue;
          if (!sim.axes.has(id)) continue;
          let raw;
          try {
            raw = axes[id];
          } catch {
            continue;
          }
          if (typeof raw !== "number" || !Number.isFinite(raw)) continue;
          const axis = sim.getAxis(id);
          const clamped = clamp(raw, axis.minPos, axis.maxPos);
          axis.pos = clamped;
          axis.target = clamped;
          cancelAxisMotion(axis);
          applied[id] = clamped;
        }
      }

      if (stop) {
        for (const id of sim.getAxisIds()) {
          cancelAxisMotion(sim.getAxis(id));
        }
      }

      const snapshot = emitSnapshot();
      return { applied, axes: snapshot };
    },

    getFeedbackAxes() {
      const result = {};
      if (!sim) return result;
      for (const cfg of axisConfigs) {
        const axis = sim.getAxis(cfg.id);
        result[cfg.id] = {
          pos: axis.pos,
          minPos: cfg.minPos,
          maxPos: cfg.maxPos,
          homePos: cfg.homePos
        };
      }
      return result;
    },

    moveAbsolute(id, targetPos) {
      if (mode !== "simulate" || !sim || collided) return false;
      if (!sim.axes.has(id)) return false;
      demoActive = false;
      sim.moveAbsolute(id, Number(targetPos));
      return true;
    },

    jog(id, direction) {
      if (!sim || !sim.axes.has(id)) return false;
      if (direction === 0) {
        sim.jog(id, 0);
        return true;
      }
      if (mode !== "simulate" || collided) return false;
      demoActive = false;
      sim.jog(id, direction);
      return true;
    },

    home(id) {
      if (mode !== "simulate" || !sim || collided) return false;
      if (!sim.axes.has(id)) return false;
      demoActive = false;
      sim.home(id);
      return true;
    },

    stopAll() {
      demoActive = false;
      if (sim) {
        sim.stopAll();
        emitSnapshot();
      }
      return true;
    },

    toggleDemoCycle(forceState) {
      if (mode !== "simulate" || !sim || !demoWaypoints.length) {
        demoActive = false;
        return false;
      }
      const next = typeof forceState === "boolean" ? forceState : !demoActive;
      if (next && collided) {
        demoActive = false;
        return false;
      }
      demoActive = next;
      if (demoActive) {
        applyWaypoint(demoWaypointIdx);
      } else {
        sim.stopAll();
      }
      return demoActive;
    },

    setStopOnCollision(enabled) {
      stopOnCollision = Boolean(enabled);
      return stopOnCollision;
    },

    isStopOnCollision() {
      return stopOnCollision;
    },

    handleCollisionHits(hits) {
      if (mode !== "simulate" || !stopOnCollision || !sim) return false;
      if (!Array.isArray(hits) || hits.length === 0) return false;

      haltAllAxes();
      demoActive = false;
      collided = true;
      const first = hits[0];
      const pair = first && first.labelA && first.labelB
        ? `${first.labelA} ↔ ${first.labelB}`
        : "Mesh interference detected";
      collisionSummary = hits.length === 1 ? pair : `${pair} (+${hits.length - 1} more)`;
      emitSnapshot();
      onCollisionHalt(hits, collisionSummary);
      return true;
    },

    clearCollisionAndReset({ resetPositions = true } = {}) {
      demoActive = false;
      collided = false;
      collisionSummary = "";
      if (sim) {
        if (resetPositions) {
          sim.reset();
        } else {
          clearAllCollisions();
        }
        emitSnapshot();
      }
      return this.getState();
    },

    step(dt) {
      if (mode !== "simulate" || !sim) return null;
      if (typeof dt !== "number" || !Number.isFinite(dt) || dt <= 0) {
        return sim.snapshot();
      }

      const snap = sim.step(dt);

      if (demoActive && !collided && demoWaypoints.length > 0) {
        const allIdle = Object.values(snap).every((axisSnap) => !axisSnap.busy);
        if (allIdle) {
          demoWaypointIdx = (demoWaypointIdx + 1) % demoWaypoints.length;
          applyWaypoint(demoWaypointIdx);
        }
      }

      onApplySnapshot(snap);
      return snap;
    },

    getState() {
      return {
        mode,
        demoActive,
        stopOnCollision,
        collided,
        collisionSummary,
        axisConfigs: axisConfigs.map((cfg) => ({ ...cfg })),
        axes: sim ? sim.snapshot() : {}
      };
    }
  };
}

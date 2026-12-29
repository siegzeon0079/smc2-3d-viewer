const EPSILON = 1e-9;
const LIMIT_TOLERANCE = 1e-6;
const ARRIVAL_TOLERANCE = 1e-3;

function requireFiniteNumber(value, label) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${label} must be a finite number`);
  }
  return value;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function normalizeAxisConfig(config) {
  if (!config || typeof config !== "object") {
    throw new Error("Axis config must be an object");
  }
  const id = String(config.id ?? "").trim();
  if (!id) throw new Error("Axis config requires a non-empty id");
  const minPos = requireFiniteNumber(config.minPos, `Axis "${id}" minPos`);
  const maxPos = requireFiniteNumber(config.maxPos, `Axis "${id}" maxPos`);
  if (!(maxPos > minPos)) {
    throw new Error(`Axis "${id}" requires maxPos > minPos`);
  }
  const maxVel = requireFiniteNumber(config.maxVel, `Axis "${id}" maxVel`);
  const accel = requireFiniteNumber(config.accel, `Axis "${id}" accel`);
  const decel = requireFiniteNumber(config.decel, `Axis "${id}" decel`);
  if (maxVel <= 0) throw new Error(`Axis "${id}" maxVel must be positive`);
  if (accel <= 0) throw new Error(`Axis "${id}" accel must be positive`);
  if (decel <= 0) throw new Error(`Axis "${id}" decel must be positive`);
  const homePos = clamp(
    config.homePos === undefined ? 0 : requireFiniteNumber(config.homePos, `Axis "${id}" homePos`),
    minPos,
    maxPos
  );
  const initialPos = clamp(
    config.initialPos === undefined ? 0 : requireFiniteNumber(config.initialPos, `Axis "${id}" initialPos`),
    minPos,
    maxPos
  );
  return { id, minPos, maxPos, maxVel, accel, decel, homePos, initialPos };
}

function normalizeAxes(axisConfigs) {
  if (axisConfigs === undefined || axisConfigs === null) return [];
  if (!Array.isArray(axisConfigs)) {
    throw new Error("axisConfigs must be an array");
  }
  const seen = new Set();
  return axisConfigs.map((config) => {
    const normalized = normalizeAxisConfig(config);
    if (seen.has(normalized.id)) {
      throw new Error(`Duplicate axis id: ${normalized.id}`);
    }
    seen.add(normalized.id);
    return normalized;
  });
}

function approachVelocity(current, desired, dt, accel, decel) {
  if (!Number.isFinite(desired)) return current;
  const diff = desired - current;
  if (diff === 0) return current;
  if (Math.abs(current) <= EPSILON) {
    const maxDelta = accel * dt;
    return clamp(diff, -maxDelta, maxDelta);
  }
  if (current * desired < 0 || Math.abs(desired) <= EPSILON) {
    const maxDelta = decel * dt;
    const magnitude = Math.abs(current);
    const nextMagnitude = Math.max(0, magnitude - maxDelta);
    return Math.sign(current) * nextMagnitude;
  }
  const increasing = Math.abs(desired) > Math.abs(current);
  const maxDelta = (increasing ? accel : decel) * dt;
  return current + clamp(diff, -maxDelta, maxDelta);
}

function rampSpeedForDistance(distance, maxVel, decel, dt) {
  const absDist = Math.abs(distance);
  const halfDv = 0.5 * decel * dt;
  return Math.min(
    maxVel,
    -halfDv + Math.sqrt(halfDv * halfDv + 2 * decel * absDist)
  );
}

export class KinematicAxisSimulator {
  constructor(config) {
    const normalized = normalizeAxisConfig(config);
    this.id = normalized.id;
    this.minPos = normalized.minPos;
    this.maxPos = normalized.maxPos;
    this.maxVel = normalized.maxVel;
    this.accel = normalized.accel;
    this.decel = normalized.decel;
    this.homePos = normalized.homePos;
    this.initialPos = normalized.initialPos;
    this.pos = normalized.initialPos;
    this.vel = 0;
    this.target = normalized.initialPos;
    this.busy = false;
    this.homed = false;
    this.collided = false;
    this.mode = "idle";
    this.jogDirection = 0;
  }

  isAtMinLimit() {
    return this.pos <= this.minPos + LIMIT_TOLERANCE;
  }

  isAtMaxLimit() {
    return this.pos >= this.maxPos - LIMIT_TOLERANCE;
  }

  snapshot() {
    return {
      pos: this.pos,
      vel: this.vel,
      target: this.target,
      busy: this.busy,
      homed: this.homed,
      atMinLimit: this.isAtMinLimit(),
      atMaxLimit: this.isAtMaxLimit(),
      collided: this.collided
    };
  }

  moveAbsolute(targetPos) {
    if (this.collided) return this;
    const requested = requireFiniteNumber(targetPos, `Axis "${this.id}" targetPos`);
    const clampedTarget = clamp(requested, this.minPos, this.maxPos);
    this.target = clampedTarget;
    this.mode = "move";
    this.jogDirection = 0;
    const needsMotion =
      Math.abs(clampedTarget - this.pos) > ARRIVAL_TOLERANCE ||
      Math.abs(this.vel) > EPSILON;
    if (!needsMotion) {
      this.pos = clampedTarget;
      this.vel = 0;
      this.busy = false;
      this.mode = "idle";
    } else {
      this.busy = true;
    }
    return this;
  }

  jog(direction) {
    if (direction !== 1 && direction !== -1 && direction !== 0) {
      throw new Error(`Axis "${this.id}" jog direction must be 1, -1, or 0`);
    }
    if (this.collided) return this;
    if (direction === 0) {
      return this.stop();
    }
    this.mode = "jog";
    this.jogDirection = direction;
    this.target = direction > 0 ? this.maxPos : this.minPos;
    const atBlockingLimit = direction > 0 ? this.isAtMaxLimit() : this.isAtMinLimit();
    this.busy = !(atBlockingLimit && Math.abs(this.vel) <= EPSILON);
    if (!this.busy) {
      this.vel = 0;
      this.target = this.pos;
    }
    return this;
  }

  home() {
    if (this.collided) return this;
    this.mode = "home";
    this.jogDirection = 0;
    this.target = this.homePos;
    const needsMotion =
      Math.abs(this.homePos - this.pos) > ARRIVAL_TOLERANCE ||
      Math.abs(this.vel) > EPSILON;
    if (!needsMotion) {
      this.pos = this.homePos;
      this.vel = 0;
      this.busy = false;
      this.homed = true;
      this.mode = "idle";
    } else {
      this.busy = true;
    }
    return this;
  }

  stop() {
    if (this.collided) return this;
    this.jogDirection = 0;
    if (Math.abs(this.vel) <= EPSILON) {
      this.vel = 0;
      this.mode = "idle";
      this.target = this.pos;
      this.busy = false;
    } else {
      this.mode = "stopping";
      this.busy = true;
      this.target = this.pos;
    }
    return this;
  }

  haltOnCollision() {
    this.vel = 0;
    this.mode = "idle";
    this.jogDirection = 0;
    this.target = this.pos;
    this.busy = false;
    this.collided = true;
    return this;
  }

  clearCollision() {
    this.collided = false;
    return this;
  }

  reset() {
    this.pos = this.initialPos;
    this.vel = 0;
    this.target = this.initialPos;
    this.busy = false;
    this.homed = false;
    this.collided = false;
    this.mode = "idle";
    this.jogDirection = 0;
    return this;
  }

  _stepMove(dt) {
    const velBefore = this.vel;
    const dist = this.target - this.pos;
    const absDist = Math.abs(dist);
    const decelStep = this.decel * dt;
    const rampSpeed = rampSpeedForDistance(absDist, this.maxVel, this.decel, dt);
    const direction = Math.sign(dist);
    const desiredVel = direction * rampSpeed;
    const newVel = approachVelocity(velBefore, desiredVel, dt, this.accel, this.decel);
    const stepDelta = newVel * dt;
    const movingToward =
      direction !== 0 &&
      ((direction > 0 && stepDelta >= 0) || (direction < 0 && stepDelta <= 0));
    const stepReachesOrCrossesTarget = movingToward && Math.abs(stepDelta) >= absDist;

    if (
      (absDist <= ARRIVAL_TOLERANCE || stepReachesOrCrossesTarget) &&
      Math.abs(velBefore) <= decelStep
    ) {
      this.pos = this.target;
      this.vel = 0;
      this.busy = false;
      if (this.mode === "home" && Math.abs(this.pos - this.homePos) <= ARRIVAL_TOLERANCE) {
        this.homed = true;
      }
      this.mode = "idle";
      return;
    }

    this.pos = clamp(this.pos + stepDelta, this.minPos, this.maxPos);
    this.vel = newVel;
    this.busy = true;
  }

  _stepJog(dt) {
    const velBefore = this.vel;
    const direction = this.jogDirection;
    if (direction === 0) {
      this.mode = "idle";
      this.busy = false;
      this.target = this.pos;
      return;
    }
    const limit = direction > 0 ? this.maxPos : this.minPos;
    const distanceToLimit = direction > 0
      ? Math.max(0, this.maxPos - this.pos)
      : Math.max(0, this.pos - this.minPos);
    const decelStep = this.decel * dt;
    const rampSpeed = rampSpeedForDistance(distanceToLimit, this.maxVel, this.decel, dt);
    const desiredVel = direction * rampSpeed;
    const newVel = approachVelocity(velBefore, desiredVel, dt, this.accel, this.decel);
    const stepDelta = newVel * dt;
    const movingTowardLimit =
      direction > 0 ? stepDelta >= 0 : stepDelta <= 0;
    const stepReachesLimit = movingTowardLimit && Math.abs(stepDelta) >= distanceToLimit;

    if (
      (distanceToLimit <= ARRIVAL_TOLERANCE || stepReachesLimit) &&
      Math.abs(velBefore) <= decelStep
    ) {
      this.pos = limit;
      this.vel = 0;
      this.target = this.pos;
      this.busy = false;
      return;
    }

    this.pos = clamp(this.pos + stepDelta, this.minPos, this.maxPos);
    this.vel = newVel;
    this.target = limit;
    this.busy = Math.abs(this.vel) > EPSILON;
    if (!this.busy) {
      this.target = this.pos;
    }
  }

  _stepStopping(dt) {
    const decelStep = this.decel * dt;
    if (Math.abs(this.vel) <= decelStep) {
      if (Math.abs(this.vel) > EPSILON) {
        this.pos = clamp(this.pos + this.vel * dt, this.minPos, this.maxPos);
      }
      this.vel = 0;
      this.busy = false;
      this.mode = "idle";
      this.target = this.pos;
      return;
    }
    this.vel -= Math.sign(this.vel) * decelStep;
    this.pos = clamp(this.pos + this.vel * dt, this.minPos, this.maxPos);
    this.busy = true;
    this.target = this.pos;
  }

  step(dt) {
    if (typeof dt !== "number" || !Number.isFinite(dt)) {
      return { [this.id]: this.snapshot() };
    }
    if (dt <= 0) {
      return { [this.id]: this.snapshot() };
    }
    if (this.collided) {
      this.vel = 0;
      this.busy = false;
      this.target = this.pos;
      this.mode = "idle";
      return { [this.id]: this.snapshot() };
    }
    if (this.mode === "move" || this.mode === "home") {
      this._stepMove(dt);
    } else if (this.mode === "jog") {
      this._stepJog(dt);
    } else if (this.mode === "stopping") {
      this._stepStopping(dt);
    }
    return { [this.id]: this.snapshot() };
  }
}

export class MultiAxisKinematicSimulator {
  constructor(axisConfigs = []) {
    this.axes = new Map();
    for (const config of normalizeAxes(axisConfigs)) {
      this.axes.set(config.id, new KinematicAxisSimulator(config));
    }
  }

  getAxisIds() {
    return [...this.axes.keys()];
  }

  getAxis(id) {
    const axis = this.axes.get(id);
    if (!axis) throw new Error(`Unknown axis id: ${id}`);
    return axis;
  }

  snapshot() {
    const result = {};
    for (const [id, axis] of this.axes) {
      result[id] = axis.snapshot();
    }
    return result;
  }

  moveAbsolute(id, targetPos) {
    this.getAxis(id).moveAbsolute(targetPos);
    return this;
  }

  jog(id, direction) {
    this.getAxis(id).jog(direction);
    return this;
  }

  home(id) {
    this.getAxis(id).home();
    return this;
  }

  stop(id) {
    this.getAxis(id).stop();
    return this;
  }

  stopAll() {
    for (const axis of this.axes.values()) axis.stop();
    return this;
  }

  haltOnCollision(id) {
    this.getAxis(id).haltOnCollision();
    return this;
  }

  clearCollision(id) {
    this.getAxis(id).clearCollision();
    return this;
  }

  reset(id) {
    if (id === undefined) {
      for (const axis of this.axes.values()) axis.reset();
    } else {
      this.getAxis(id).reset();
    }
    return this;
  }

  step(dt) {
    if (typeof dt !== "number" || !Number.isFinite(dt) || dt <= 0) {
      return this.snapshot();
    }
    const result = {};
    for (const [id, axis] of this.axes) {
      result[id] = axis.step(dt)[id];
    }
    return result;
  }
}

/**
 * Deterministic multi-axis waypoint loop using 10%, 90%, and 50% travel
 * positions so every generated target stays strictly inside the axis limits.
 */
export function createDemoCycle(axisConfigs) {
  const configs = normalizeAxes(axisConfigs);
  if (!configs.length) return [];
  const fractions = [0.1, 0.9, 0.5];
  return fractions.map((fraction) => {
    const frame = {};
    for (const config of configs) {
      const span = config.maxPos - config.minPos;
      frame[config.id] = config.minPos + span * fraction;
    }
    return frame;
  });
}

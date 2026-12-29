const GITHUB_PAGES_ORIGIN = "https://siegzeon0079.github.io";
const BLOCKED_SIM_AXIS_KEYS = new Set(["__proto__", "constructor", "prototype"]);
export const SIM_FEEDBACK_TOLERANCE = 1e-3;

export function isAllowedEmbedOrigin(origin) {
  if (origin === "null") return true;

  let url;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }

  if (origin === GITHUB_PAGES_ORIGIN) {
    return url.protocol === "https:" && url.host === "siegzeon0079.github.io";
  }

  return (
    url.protocol === "http:" &&
    (url.hostname === "localhost" || url.hostname === "127.0.0.1")
  );
}

function isArrayBuffer(value) {
  return Object.prototype.toString.call(value) === "[object ArrayBuffer]";
}

function isUint8Array(value) {
  return ArrayBuffer.isView(value) && Object.prototype.toString.call(value) === "[object Uint8Array]";
}

function replyTarget(event) {
  if (event.source && typeof event.source.postMessage === "function") return event.source;
  return event.targetWindowParent || null;
}

function targetOriginFor(eventOrigin) {
  return eventOrigin === "null" ? "*" : eventOrigin;
}

function isPlainRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function safeEntryValue(record, key) {
  try {
    return record[key];
  } catch {
    return undefined;
  }
}

/**
 * Filters an inbound sim_frame axes map to safe, finite numeric entries.
 * Returns null when the map is missing/malformed or contains no usable values.
 */
export function sanitizeSimFrameAxes(axes) {
  if (!isPlainRecord(axes)) return null;
  const sanitized = {};
  let count = 0;
  for (const key of Object.keys(axes)) {
    if (BLOCKED_SIM_AXIS_KEYS.has(key)) continue;
    const value = safeEntryValue(axes, key);
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    sanitized[key] = value;
    count += 1;
  }
  return count > 0 ? sanitized : null;
}

function normalizeCollisionPairs(collisions) {
  if (!Array.isArray(collisions)) return [];
  const pairs = [];
  for (const hit of collisions) {
    if (!hit || typeof hit !== "object") continue;
    const a = hit.a ?? hit.labelA ?? hit.idA;
    const b = hit.b ?? hit.labelB ?? hit.idB;
    if (a === undefined || b === undefined || a === null || b === null) continue;
    pairs.push({ a: String(a), b: String(b) });
  }
  return pairs;
}

function finiteOrNull(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function normalizeFeedbackAxis(entry) {
  if (!isPlainRecord(entry)) return null;
  const pos = finiteOrNull(entry.pos);
  if (pos === null) return null;

  const minPos = finiteOrNull(entry.minPos ?? entry.min);
  const maxPos = finiteOrNull(entry.maxPos ?? entry.max);
  const homePos = finiteOrNull(entry.homePos ?? entry.home);
  const atMinLimit = minPos !== null
    ? Math.abs(pos - minPos) <= SIM_FEEDBACK_TOLERANCE
    : Boolean(entry.atMinLimit);
  const atMaxLimit = maxPos !== null
    ? Math.abs(pos - maxPos) <= SIM_FEEDBACK_TOLERANCE
    : Boolean(entry.atMaxLimit);
  const atHome = homePos !== null
    ? Math.abs(pos - homePos) <= SIM_FEEDBACK_TOLERANCE
    : Boolean(entry.atHome);

  return { pos, atMinLimit, atMaxLimit, atHome };
}

/**
 * Builds the canonical sim_feedback envelope from simulator/BVH state.
 * Axis entries may carry pos plus minPos/maxPos/homePos limits, or precomputed flags.
 */
export function buildSimFeedback({
  seq = null,
  timestamp = Date.now(),
  collisions = [],
  collided,
  axes = {}
} = {}) {
  const normalizedCollisions = normalizeCollisionPairs(collisions);
  const normalizedAxes = {};
  if (isPlainRecord(axes)) {
    for (const key of Object.keys(axes)) {
      if (BLOCKED_SIM_AXIS_KEYS.has(key)) continue;
      const axis = normalizeFeedbackAxis(safeEntryValue(axes, key));
      if (axis) normalizedAxes[key] = axis;
    }
  }
  const now = finiteOrNull(timestamp);
  return {
    type: "sim_feedback",
    seq: finiteOrNull(seq),
    timestamp: now === null ? Date.now() : now,
    collided: Boolean(collided) || normalizedCollisions.length > 0,
    collisions: normalizedCollisions,
    axes: normalizedAxes
  };
}

export function attachEmbedBridge({
  targetWindow,
  onLoadBuffer,
  onFocusAxis,
  onSimFrame,
  getSimFeedbackState,
  getSimState
}) {
  if (!targetWindow || typeof targetWindow.addEventListener !== "function") {
    throw new TypeError("targetWindow must support addEventListener()");
  }

  let parentWindow = null;
  try {
    parentWindow = targetWindow.parent;
  } catch {
    parentWindow = null;
  }
  if (parentWindow && parentWindow !== targetWindow && typeof parentWindow.postMessage === "function") {
    parentWindow.postMessage({ type: "smc2ViewerReady" }, "*");
  }

  let validatedSource = null;
  let validatedOrigin = null;

  const onMessage = async (event) => {
    if (!isAllowedEmbedOrigin(event.origin)) return;

    const payload = event.data;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return;

    const source = replyTarget(event);
    if (!source) return;

    validatedSource = source;
    validatedOrigin = event.origin;

    if (payload.type === "loadSmc2Buffer") {
      const buffer = payload.buffer;
      const filename = payload.filename || "embedded.smc2";
      if (!isArrayBuffer(buffer) && !isUint8Array(buffer)) return;

      try {
        await onLoadBuffer(buffer, filename);
        source.postMessage({ type: "smc2Loaded", ok: true, filename }, targetOriginFor(event.origin));
      } catch (error) {
        source.postMessage(
          {
            type: "smc2Loaded",
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          },
          targetOriginFor(event.origin)
        );
      }
      return;
    }

    if (payload.type === "focusAxis") {
      try {
        const found = Boolean(await onFocusAxis(payload.axisName));
        source.postMessage(
          { type: "axisFocused", axisName: payload.axisName, found },
          targetOriginFor(event.origin)
        );
      } catch (error) {
        source.postMessage(
          { type: "axisFocused", axisName: payload.axisName, found: false, error: error instanceof Error ? error.message : String(error) },
          targetOriginFor(event.origin)
        );
      }
      return;
    }

    if (payload.type === "sim_frame") {
      const axes = sanitizeSimFrameAxes(payload.axes);
      if (!axes) return;
      const seq = finiteOrNull(payload.seq);
      const frame = { seq, axes, stop: payload.stop === true };

      let feedbackState = null;
      try {
        if (typeof onSimFrame === "function") {
          feedbackState = await onSimFrame(frame);
        }
        if (!isPlainRecord(feedbackState)) {
          const stateProvider = typeof getSimFeedbackState === "function"
            ? getSimFeedbackState
            : getSimState;
          if (typeof stateProvider === "function") {
            feedbackState = await stateProvider(frame);
          }
        }
      } catch {
        feedbackState = null;
      }

      const state = isPlainRecord(feedbackState) ? feedbackState : {};
      const feedback = buildSimFeedback({
        seq,
        timestamp: state.timestamp,
        collisions: state.collisions,
        collided: state.collided,
        axes: state.axes
      });
      source.postMessage(feedback, targetOriginFor(event.origin));
    }
  };

  targetWindow.addEventListener("message", onMessage);
  return {
    detach() {
      if (typeof targetWindow.removeEventListener === "function") {
        targetWindow.removeEventListener("message", onMessage);
      }
    },
    emitSimFeedback(state = {}) {
      if (!validatedSource || validatedOrigin === null) return false;
      const feedback = buildSimFeedback(state);
      validatedSource.postMessage(feedback, targetOriginFor(validatedOrigin));
      return true;
    }
  };
}

const BLOCKED_AXIS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function normalizeInterval(options) {
  let raw = options.minSampleIntervalSec
    ?? options.minSampleInterval
    ?? options.minIntervalSec
    ?? options.sampleIntervalSec;
  if (raw === undefined && options.minSampleIntervalMs !== undefined) {
    raw = Number(options.minSampleIntervalMs) / 1000;
  }
  if (raw === undefined) return 0.02;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : 0.02;
}

function normalizeMaxFrames(options) {
  const raw = options.maxFrames ?? options.maxFrameCount;
  if (raw === undefined) return 10000;
  const value = Math.floor(Number(raw));
  return Number.isFinite(value) && value > 0 ? value : 10000;
}

function normalizePrecision(options) {
  if (options.precision === undefined) return 6;
  const value = Math.floor(Number(options.precision));
  return Number.isFinite(value) && value >= 0 && value <= 12 ? value : 6;
}

function normalizeAxisIds(options) {
  const raw = options.axisIds ?? options.axisOrder;
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const ids = [];
  const seen = new Set();
  for (const item of raw) {
    const id = String(item ?? "").trim();
    if (!id || seen.has(id) || BLOCKED_AXIS_KEYS.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids.length > 0 ? ids : null;
}

function normalizeAxisUnits(options) {
  const raw = options.axisUnits ?? options.units;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const units = {};
  for (const key of Object.keys(raw)) {
    if (BLOCKED_AXIS_KEYS.has(key)) continue;
    const value = raw[key];
    if (typeof value === "string" && value.trim() !== "") units[key] = value.trim();
  }
  return Object.keys(units).length > 0 ? units : null;
}

function safeValue(record, key) {
  try {
    return record[key];
  } catch {
    return undefined;
  }
}

function extractAxisValues(axesSnapshot) {
  if (!axesSnapshot || typeof axesSnapshot !== "object" || Array.isArray(axesSnapshot)) {
    return null;
  }
  const values = {};
  let count = 0;
  for (const key of Object.keys(axesSnapshot)) {
    if (BLOCKED_AXIS_KEYS.has(key)) continue;
    let value = safeValue(axesSnapshot, key);
    if (value && typeof value === "object") value = safeValue(value, "pos");
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    values[key] = value;
    count += 1;
  }
  return count > 0 ? values : null;
}

function roundNumber(value, precision) {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  const rounded = Number(value.toFixed(precision));
  return Object.is(rounded, -0) ? 0 : rounded;
}

function formatNumber(value, precision) {
  return String(roundNumber(value, precision));
}

function csvEscape(value) {
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * Framework-free recorder that captures simulated axis snapshots and exports
 * Motion Replay HUD compatible CSV/JSON traces.
 */
export class SimTraceRecorder {
  constructor(options = {}) {
    this.minSampleIntervalSec = normalizeInterval(options);
    this.maxFrames = normalizeMaxFrames(options);
    this.precision = normalizePrecision(options);
    this.axisIds = normalizeAxisIds(options);
    this.axisUnits = normalizeAxisUnits(options);
    this.frames = [];
    this.channels = null;
    this.lastRecordedTimeSec = null;
    this.lastValues = {};
    this.recording = false;
  }

  get isRecording() {
    return this.recording;
  }

  get frameCount() {
    return this.frames.length;
  }

  get durationSec() {
    if (this.frames.length < 2) return 0;
    return this.frames[this.frames.length - 1].timeSec - this.frames[0].timeSec;
  }

  start() {
    this.recording = true;
    return this;
  }

  stop() {
    this.recording = false;
    return this;
  }

  clear() {
    this.frames = [];
    this.channels = null;
    this.lastRecordedTimeSec = null;
    this.lastValues = {};
    this.recording = false;
    return this;
  }

  getFrames() {
    return this.frames.map((frame) => ({
      timeSec: frame.timeSec,
      values: { ...frame.values }
    }));
  }

  recordFrame(timeSec, axesSnapshot, options = {}) {
    if (!this.recording) return false;
    if (typeof timeSec !== "number" || !Number.isFinite(timeSec)) return false;
    if (this.frames.length >= this.maxFrames) {
      this.recording = false;
      return false;
    }

    const force = options && options.force === true;
    if (
      !force &&
      this.lastRecordedTimeSec !== null &&
      timeSec - this.lastRecordedTimeSec < this.minSampleIntervalSec - 1e-9
    ) {
      return false;
    }

    const extracted = extractAxisValues(axesSnapshot);
    if (!extracted) return false;

    if (!this.channels) {
      if (this.axisIds) {
        this.channels = [...this.axisIds];
      } else {
        this.channels = Object.keys(extracted).sort();
      }
    }

    const values = {};
    let matched = false;
    for (const channel of this.channels) {
      if (Object.prototype.hasOwnProperty.call(extracted, channel)) {
        const value = extracted[channel];
        this.lastValues[channel] = value;
        values[channel] = value;
        matched = true;
      } else {
        values[channel] = this.lastValues[channel] ?? 0;
      }
    }
    if (!matched) return false;

    this.frames.push({ timeSec, values });
    this.lastRecordedTimeSec = timeSec;
    if (this.frames.length >= this.maxFrames) {
      this.recording = false;
    }
    return true;
  }

  toCsv() {
    if (this.frames.length === 0 || !this.channels || this.channels.length === 0) {
      return "";
    }
    const header = ["time_ms", ...this.channels.map(csvEscape)].join(",");
    const rows = this.frames.map((frame) => {
      const columns = [formatNumber(frame.timeSec * 1000, this.precision)];
      for (const channel of this.channels) {
        columns.push(formatNumber(frame.values[channel], this.precision));
      }
      return columns.join(",");
    });
    return `${header}\n${rows.join("\n")}\n`;
  }

  toJson() {
    if (this.frames.length === 0 || !this.channels || this.channels.length === 0) {
      return "";
    }
    const payload = {
      format: "smc2-sim-trace",
      version: 1,
      timeUnit: "ms",
      durationMs: roundNumber(this.durationSec * 1000, this.precision),
      channels: [...this.channels],
      frames: this.frames.map((frame) => {
        const values = {};
        for (const channel of this.channels) {
          values[channel] = roundNumber(frame.values[channel], this.precision);
        }
        return {
          time_ms: roundNumber(frame.timeSec * 1000, this.precision),
          values
        };
      })
    };
    if (this.axisUnits) payload.units = { ...this.axisUnits };
    return JSON.stringify(payload, null, 2);
  }
}

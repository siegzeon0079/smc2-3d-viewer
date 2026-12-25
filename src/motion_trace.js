function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function toFiniteNumber(value, label) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  throw new Error(`${label} must be numeric`);
}

function normalizeUnit(options) {
  const unit = options?.timeUnit ?? options?.unit;
  if (unit === undefined) return undefined;
  const normalized = String(unit).toLowerCase();
  if (normalized === "s" || normalized === "sec" || normalized === "second" || normalized === "seconds") return "s";
  if (normalized === "ms" || normalized === "millisecond" || normalized === "milliseconds") return "ms";
  throw new Error(`Unknown time unit: ${unit}`);
}

function normalizeTrace(frames) {
  if (!frames.length) throw new Error("Motion trace contains no frames");
  const channels = Object.keys(frames[0].values).filter((channel) =>
    frames.every((frame) => frame.values[channel] !== undefined)
  );
  if (!channels.length) throw new Error("Motion trace contains no channels");

  const normalizedFrames = frames
    .map((frame) => ({
      timeMs: frame.timeMs,
      values: Object.fromEntries(channels.map((channel) => [channel, frame.values[channel]]))
    }))
    .sort((a, b) => a.timeMs - b.timeMs);

  if (!normalizedFrames.length) throw new Error("Motion trace contains no valid frames");
  for (const frame of normalizedFrames) {
    for (const channel of channels) {
      frame.values[channel] = toFiniteNumber(frame.values[channel], `Channel "${channel}"`);
    }
  }
  const startMs = normalizedFrames[0].timeMs;
  const endMs = normalizedFrames[normalizedFrames.length - 1].timeMs;
  return { durationMs: endMs - startMs, startMs, endMs, channels, frames: normalizedFrames };
}

function splitCsvLine(line) {
  const fields = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === "\"") {
      if (quoted && line[i + 1] === "\"") {
        field += "\"";
        i += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === "," && !quoted) {
      fields.push(field.trim());
      field = "";
    } else {
      field += char;
    }
  }
  fields.push(field.trim());
  return fields;
}

function parseCsv(input, options) {
  const lines = input.replace(/\r\n?/g, "\n").split("\n")
    .filter((line) => line.trim() !== "" && !line.trim().startsWith("#"));
  if (!lines.length) throw new Error("Motion trace input is empty");

  const headers = splitCsvLine(lines[0]).map((header) => header.trim());
  const timeNames = new Set(["time_ms", "time_s", "t_ms", "t_s", "time"]);
  const timeIndex = headers.findIndex((header) => timeNames.has(header.toLowerCase()));
  if (timeIndex < 0) throw new Error("CSV is missing a supported time column");

  const timeHeader = headers[timeIndex].toLowerCase();
  const channelIndexes = headers
    .map((header, index) => ({ header: header.trim(), index }))
    .filter(({ header, index }) => index !== timeIndex && header !== "");
  if (!channelIndexes.length) throw new Error("Motion trace contains no channels");

  const rawRows = lines.slice(1).map((line) => splitCsvLine(line));
  const timestampValues = rawRows.map((row) => toFiniteNumber(row[timeIndex]?.trim(), "Timestamp"));
  const explicitUnit = normalizeUnit(options);
  const secondsUnit = explicitUnit === "s" || timeHeader.endsWith("_s") || timeHeader === "t_s";
  const genericFractionalSeconds = timeHeader === "time" &&
    explicitUnit !== "ms" &&
    timestampValues.some((value) => !Number.isInteger(value)) &&
    timestampValues.every((value) => Math.abs(value) <= 1000);

  const frames = rawRows.map((row, rowIndex) => {
    const values = {};
    for (const { header, index } of channelIndexes) {
      const raw = row[index]?.trim();
      if (raw === undefined || raw === "") continue;
      values[header] = toFiniteNumber(raw, `Channel "${header}"`);
    }
    if (!Object.keys(values).length) return null;
    const timeMs = (secondsUnit || genericFractionalSeconds) ? timestampValues[rowIndex] * 1000 : timestampValues[rowIndex];
    return { timeMs, values };
  }).filter(Boolean);

  if (!frames.length) throw new Error("Motion trace contains no valid channels");
  if (!frames.some((frame) => Object.keys(frame.values).length)) throw new Error("Motion trace contains no channels");
  return normalizeTrace(frames);
}

function frameTimeMs(frame, explicitUnit) {
  if (frame.time_s !== undefined) return toFiniteNumber(frame.time_s, "Timestamp") * 1000;
  if (frame.timeMs !== undefined) return toFiniteNumber(frame.timeMs, "Timestamp");
  if (frame.time_ms !== undefined) return toFiniteNumber(frame.time_ms, "Timestamp");
  if (frame.t !== undefined) {
    const value = toFiniteNumber(frame.t, "Timestamp");
    return explicitUnit === "s" ? value * 1000 : value;
  }
  throw new Error("Frame is missing a supported time field");
}

function parseJson(input, options) {
  let data;
  try {
    data = typeof input === "string" ? JSON.parse(input) : input;
  } catch (error) {
    throw new Error(`Invalid JSON motion trace: ${error.message}`);
  }
  if (typeof data !== "object" || data === null) throw new Error("Invalid JSON motion trace");

  const rows = Array.isArray(data) ? data : data.frames;
  if (!Array.isArray(rows)) throw new Error("JSON motion trace must contain a frames array or be an array");

  const explicitUnit = normalizeUnit(options);
  const frames = rows.map((row) => {
    if (!isObject(row)) throw new Error("JSON frame must be an object");
    const timeMs = frameTimeMs(row, explicitUnit);
    const values = {};
    if (isObject(row.values)) {
      for (const [channel, value] of Object.entries(row.values)) {
        if (typeof value === "number" || (typeof value === "string" && value.trim() !== "")) {
          values[channel] = toFiniteNumber(value, `Channel "${channel}"`);
        }
      }
    } else {
      for (const [key, value] of Object.entries(row)) {
        if (["timeMs", "time_ms", "time_s", "t", "values"].includes(key)) continue;
        if (typeof value === "number" || (typeof value === "string" && value.trim() !== "")) {
          values[key] = toFiniteNumber(value, `Channel "${key}"`);
        }
      }
    }
    return { timeMs, values };
  });
  return normalizeTrace(frames);
}

export function parseMotionTrace(input, options = {}) {
  if (input === null || input === undefined ||
      (typeof input === "string" && input.trim() === "") ||
      (typeof input !== "string" && !Array.isArray(input) && !isObject(input))) {
    throw new Error("Motion trace input is empty");
  }

  if (typeof input === "string") {
    const trimmed = input.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) return parseJson(trimmed, options);
    return parseCsv(input, options);
  }
  return parseJson(input, options);
}

export function sampleTraceAt(trace, timeMs) {
  const query = toFiniteNumber(timeMs, "timeMs");
  const frames = trace.frames;
  if (!frames.length) return {};
  if (frames.length === 1) return { ...frames[0].values };
  if (query <= frames[0].timeMs) return { ...frames[0].values };
  if (query >= frames[frames.length - 1].timeMs) return { ...frames[frames.length - 1].values };

  let low = 0;
  let high = frames.length - 1;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    if (frames[mid].timeMs < query) low = mid + 1;
    else high = mid - 1;
  }
  const rightIndex = low;
  const left = frames[rightIndex - 1];
  const right = frames[rightIndex];
  if (right.timeMs === left.timeMs) return { ...right.values };
  const ratio = (query - left.timeMs) / (right.timeMs - left.timeMs);
  const values = {};
  for (const channel of trace.channels) {
    const leftValue = left.values[channel];
    const rightValue = right.values[channel];
    values[channel] = leftValue + (rightValue - leftValue) * ratio;
  }
  return values;
}

function normalizedTokens(value) {
  return String(value).toLowerCase().match(/[a-z0-9]+/g)?.join(" ").trim() ?? "";
}

export function mapTraceChannelsToMechanisms(channels, mechanismNames) {
  const mechanisms = mechanismNames.map((name) => ({ name, tokens: normalizedTokens(name), compact: normalizedTokens(name).replace(/\s/g, "") }));
  const mappings = {};
  for (const channel of channels) {
    const channelTokens = normalizedTokens(channel);
    const channelCompact = channelTokens.replace(/\s/g, "");
    const exact = mechanisms.find((mechanism) => mechanism.tokens === channelTokens || mechanism.compact === channelCompact);
    if (exact) mappings[channel] = exact.name;
  }
  return mappings;
}

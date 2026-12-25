const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function validateLocalWsUrl(url) {
  if (typeof url !== "string" || url.trim() === "") {
    throw new Error("Telemetry URL is required");
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`Invalid telemetry WebSocket URL: ${url}`);
  }
  if (parsed.protocol !== "ws:") {
    throw new Error("Only ws:// localhost telemetry URLs are allowed");
  }
  if (!LOCAL_HOSTS.has(parsed.hostname)) {
    throw new Error("Telemetry WebSocket URL must use localhost, 127.0.0.1, or [::1]");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Telemetry WebSocket URLs cannot include credentials");
  }
  return true;
}

function finiteNumber(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }
  return null;
}

export function parseTelemetryMessage(raw) {
  let payload;
  if (typeof raw === "string") {
    if (raw.trim() === "") return null;
    try {
      payload = JSON.parse(raw);
    } catch {
      return null;
    }
  } else {
    payload = raw;
  }
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) return null;

  const source = payload.values && typeof payload.values === "object" && !Array.isArray(payload.values)
    ? payload.values
    : payload;
  const metadata = new Set(["timeMs", "time_ms", "time_s", "t", "type", "seq", "values"]);
  const values = {};
  for (const [key, value] of Object.entries(source)) {
    if (metadata.has(key)) continue;
    const number = finiteNumber(value);
    if (number !== null) values[key] = number;
  }
  if (!Object.keys(values).length) return null;

  let timeMs = null;
  if (payload.timeMs !== undefined) timeMs = finiteNumber(payload.timeMs);
  else if (payload.time_ms !== undefined) timeMs = finiteNumber(payload.time_ms);
  else if (payload.time_s !== undefined) timeMs = (finiteNumber(payload.time_s) ?? null);
  else if (payload.t !== undefined) timeMs = finiteNumber(payload.t);
  if (timeMs !== null && payload.time_s !== undefined) timeMs = timeMs * 1000;
  return { values, timeMs: timeMs === null ? null : timeMs };
}

export function createTelemetryClient({ url, onFrame = () => {}, onStatus = () => {}, WebSocketImpl }) {
  let socket = null;
  let status = "disconnected";
  const emitStatus = (nextStatus, detail = "") => {
    status = nextStatus;
    onStatus(nextStatus, detail);
  };

  return {
    connect() {
      try {
        validateLocalWsUrl(url);
      } catch (error) {
        emitStatus("error", error.message);
        return;
      }
      if (socket) return;
      emitStatus("connecting");
      const Impl = WebSocketImpl || globalThis.WebSocket;
      if (typeof Impl !== "function") {
        emitStatus("error", "WebSocket is not available");
        return;
      }
      try {
        socket = new Impl(url);
        socket.onopen = () => emitStatus("connected");
        socket.onmessage = (event) => {
          const frame = parseTelemetryMessage(event.data);
          if (frame) onFrame(frame);
        };
        socket.onerror = () => emitStatus("error", "Telemetry WebSocket error");
        socket.onclose = () => {
          socket = null;
          emitStatus("disconnected");
        };
      } catch (error) {
        socket = null;
        emitStatus("error", error instanceof Error ? error.message : String(error));
      }
    },
    disconnect() {
      if (!socket) {
        emitStatus("disconnected");
        return;
      }
      const current = socket;
      socket = null;
      current.onclose = null;
      current.onopen = null;
      current.onmessage = null;
      current.onerror = null;
      if (typeof current.close === "function") current.close();
      emitStatus("disconnected");
    },
    getStatus() {
      return status;
    }
  };
}

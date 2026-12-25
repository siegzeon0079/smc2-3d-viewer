const GITHUB_PAGES_ORIGIN = "https://siegzeon0079.github.io";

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

export function attachEmbedBridge({ targetWindow, onLoadBuffer, onFocusAxis }) {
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

  const onMessage = async (event) => {
    if (!isAllowedEmbedOrigin(event.origin)) return;

    const payload = event.data;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return;

    const source = replyTarget(event);
    if (!source) return;

    if (payload.type === "loadSmc2Buffer") {
      const buffer = payload.buffer;
      const filename = payload.filename || "embedded.smc2";
      if (!isArrayBuffer(buffer) && !isUint8Array(buffer)) return;

      try {
        await onLoadBuffer(buffer, filename);
        source.postMessage({ type: "smc2Loaded", ok: true, filename }, event.origin === "null" ? "*" : event.origin);
      } catch (error) {
        source.postMessage(
          {
            type: "smc2Loaded",
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          },
          event.origin === "null" ? "*" : event.origin
        );
      }
      return;
    }

    if (payload.type === "focusAxis") {
      try {
        const found = Boolean(await onFocusAxis(payload.axisName));
        source.postMessage(
          { type: "axisFocused", axisName: payload.axisName, found },
          event.origin === "null" ? "*" : event.origin
        );
      } catch (error) {
        source.postMessage(
          { type: "axisFocused", axisName: payload.axisName, found: false, error: error instanceof Error ? error.message : String(error) },
          event.origin === "null" ? "*" : event.origin
        );
      }
    }
  };

  targetWindow.addEventListener("message", onMessage);
  return {
    detach() {
      if (typeof targetWindow.removeEventListener === "function") {
        targetWindow.removeEventListener("message", onMessage);
      }
    },
  };
}

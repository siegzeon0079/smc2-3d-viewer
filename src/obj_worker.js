import { buildObjGroupFromScan, scanObjBytes } from "./obj_scanner.js";

const DEFAULT_WORKER_THRESHOLD_BYTES = 256 * 1024;

let pooledWorker = null;
let pooledWorkerUrl = null;
let nextJobId = 1;
const pendingJobs = new Map();

function canUseBlobWorker() {
  return (
    typeof Worker !== "undefined" &&
    typeof Blob !== "undefined" &&
    typeof URL !== "undefined" &&
    typeof URL.createObjectURL === "function"
  );
}

function getOrCreateWorker() {
  if (pooledWorker) return pooledWorker;
  if (!canUseBlobWorker()) return null;

  try {
    const workerCode = `
const scanObjBytes = ${scanObjBytes.toString()};
self.onmessage = function (ev) {
  const { id, bytes } = ev.data;
  try {
    const res = scanObjBytes(bytes);
    const groupsList = [];
    const transferables = [];
    for (const [name, g] of res.groups.entries()) {
      groupsList.push({ name, pos: g.pos, norm: g.norm });
      transferables.push(g.pos.buffer);
      if (g.norm) transferables.push(g.norm.buffer);
    }
    self.postMessage(
      { id, ok: true, groupsList, triCount: res.triCount, vertCount: res.vertCount },
      transferables
    );
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      error: err && err.message ? err.message : String(err)
    });
  }
};
`;
    const blob = new Blob([workerCode], { type: "application/javascript" });
    pooledWorkerUrl = URL.createObjectURL(blob);
    pooledWorker = new Worker(pooledWorkerUrl);
    pooledWorker.onmessage = (ev) => {
      const data = ev.data;
      const job = pendingJobs.get(data.id);
      if (!job) return;
      pendingJobs.delete(data.id);
      if (data.ok) {
        const groups = new Map();
        for (let i = 0; i < data.groupsList.length; i++) {
          const item = data.groupsList[i];
          groups.set(item.name, { pos: item.pos, norm: item.norm });
        }
        job.resolve({
          groups,
          triCount: data.triCount,
          vertCount: data.vertCount,
          usedWorker: true
        });
      } else {
        job.reject(new Error(data.error || "Web Worker OBJ scan failed"));
      }
    };
    pooledWorker.onerror = (err) => {
      const message = err && err.message ? err.message : "Web Worker runtime error";
      for (const job of pendingJobs.values()) {
        job.reject(new Error(message));
      }
      pendingJobs.clear();
      terminateObjWorker();
    };
    return pooledWorker;
  } catch {
    terminateObjWorker();
    return null;
  }
}

/**
 * Parses ASCII Wavefront `.obj` bytes off the main thread using a pooled inline
 * Blob Web Worker (compatible with vite-plugin-singlefile `file://` builds).
 * Falls back cleanly to synchronous `scanObjBytes` in Node/Vitest or for small files.
 * @param {Uint8Array} bytes
 * @param {{ workerThresholdBytes?: number, forceWorker?: boolean }} [options]
 * @returns {Promise<{ groups: Map<string, { pos: Float32Array, norm: Float32Array | null }>, triCount: number, vertCount: number, usedWorker: boolean }>}
 */
export async function scanObjBytesAsync(bytes, options = {}) {
  const threshold =
    typeof options.workerThresholdBytes === "number"
      ? options.workerThresholdBytes
      : DEFAULT_WORKER_THRESHOLD_BYTES;

  const shouldUseWorker =
    canUseBlobWorker() &&
    (options.forceWorker === true || (bytes && bytes.byteLength >= threshold));

  if (!shouldUseWorker) {
    const syncRes = scanObjBytes(bytes);
    return { ...syncRes, usedWorker: false };
  }

  const worker = getOrCreateWorker();
  if (!worker) {
    const syncRes = scanObjBytes(bytes);
    return { ...syncRes, usedWorker: false };
  }

  const id = nextJobId++;
  return new Promise((resolve, reject) => {
    pendingJobs.set(id, { resolve, reject });
    worker.postMessage({ id, bytes });
  });
}

/**
 * Terminates the pooled OBJ Web Worker and revokes its Blob URL.
 */
export function terminateObjWorker() {
  if (pooledWorker) {
    pooledWorker.terminate();
    pooledWorker = null;
  }
  if (pooledWorkerUrl && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
    URL.revokeObjectURL(pooledWorkerUrl);
    pooledWorkerUrl = null;
  }
  pendingJobs.clear();
}

/**
 * Off-thread `.obj` scan + main-thread Three.js BufferGeometry/Group assembly.
 * @param {Uint8Array} bytes
 * @param {object | null} mtlMap
 * @param {number} [fallbackColorHex=0x94a3b8]
 * @param {{ workerThresholdBytes?: number, forceWorker?: boolean }} [options]
 */
export async function buildObjGroupAsync(bytes, mtlMap, fallbackColorHex = 0x94a3b8, options = {}) {
  const scanRes = await scanObjBytesAsync(bytes, options);
  const built = buildObjGroupFromScan(scanRes, mtlMap, fallbackColorHex);
  return { ...built, usedWorker: scanRes.usedWorker };
}

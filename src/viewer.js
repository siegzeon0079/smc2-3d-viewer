import "./style.css";
import * as THREE from "three";
import {
  applyControlValue,
  applyPoseToObject,
  applyTransform3DToObject,
  computeAxisBounds,
  getRotateSign,
  matchesPartName,
  parsePoseValue,
  parseStrokeProperty,
  solveFourBarLinkage,
  zyzEulerDegToQuaternion
} from "./kinematics.js";
import { parseMtlBytes } from "./obj_scanner.js";
import { buildObjGroupAsync } from "./obj_worker.js";
import { buildHulobjGroup } from "./hulobj_parser.js";
import { inspectOuterZip, parseSmc2Entries, unzipBytes } from "./smc2_parser.js";
import { CollisionManager } from "./collision.js";
import { mapTraceChannelsToMechanisms, parseMotionTrace, sampleTraceAt } from "./motion_trace.js";
import { createTelemetryClient } from "./telemetry_client.js";
import { attachEmbedBridge } from "./embed_bridge.js";
import { createSimHudController } from "./sim_hud_controller.js";
import { SimTraceRecorder } from "./sim_trace_recorder.js";

const viewportEl = document.getElementById("viewport");
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b1120);

const camera = new THREE.PerspectiveCamera(40, 1, 1, 50000);
camera.up.set(0, 0, 1);

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
viewportEl.appendChild(renderer.domElement);

const hemiLight = new THREE.HemisphereLight(0xe2e8f0, 0x1e293b, 0.75);
hemiLight.position.set(0, 0, 1000);
scene.add(hemiLight);

const keyLight = new THREE.DirectionalLight(0xffffff, 0.9);
keyLight.position.set(600, -800, 1200);
scene.add(keyLight);

const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.45);
fillLight.position.set(-700, 600, 400);
scene.add(fillLight);

const rimLight = new THREE.DirectionalLight(0xf8fafc, 0.3);
rimLight.position.set(0, 900, -300);
scene.add(rimLight);

const gridHelper = new THREE.GridHelper(1200, 24, 0x334155, 0x1e293b);
gridHelper.rotation.x = Math.PI / 2;
scene.add(gridHelper);

const worldAxes = new THREE.AxesHelper(220);
scene.add(worldAxes);

const contentRoot = new THREE.Group();
scene.add(contentRoot);

const orbit = {
  target: new THREE.Vector3(0, 0, 120),
  radius: 950,
  theta: -Math.PI * 0.28,
  phi: Math.PI * 0.34,
  dragging: false,
  mode: "orbit",
  lastX: 0,
  lastY: 0
};

function updateCamera() {
  const sinPhi = Math.sin(orbit.phi);
  camera.position.set(
    orbit.target.x + orbit.radius * sinPhi * Math.cos(orbit.theta),
    orbit.target.y + orbit.radius * sinPhi * Math.sin(orbit.theta),
    orbit.target.z + orbit.radius * Math.cos(orbit.phi)
  );
  camera.up.set(0, 0, 1);
  camera.lookAt(orbit.target);
}

function fitCameraToObject(obj) {
  const box = new THREE.Box3().setFromObject(obj);
  if (box.isEmpty()) {
    orbit.target.set(0, 0, 100);
    orbit.radius = 900;
    updateCamera();
    return;
  }
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();
  box.getCenter(center);
  box.getSize(size);
  const maxDim = Math.max(size.x, size.y, size.z, 80);
  orbit.target.copy(center);
  orbit.radius = maxDim * 1.9;
  camera.near = Math.max(0.5, maxDim * 0.002);
  camera.far = Math.max(25000, maxDim * 40);
  camera.updateProjectionMatrix();

  const gridScale = Math.max(0.4, Math.min(8, maxDim / 500));
  gridHelper.scale.set(gridScale, gridScale, gridScale);
  worldAxes.scale.setScalar(Math.max(0.3, Math.min(4, maxDim / 350)));
  updateCamera();
}

function panCamera(dx, dy) {
  const forward = new THREE.Vector3().subVectors(orbit.target, camera.position).normalize();
  const right = new THREE.Vector3().crossVectors(forward, camera.up).normalize();
  const up = new THREE.Vector3().crossVectors(right, forward).normalize();
  const scale = orbit.radius * 0.0014;
  orbit.target.addScaledVector(right, -dx * scale);
  orbit.target.addScaledVector(up, dy * scale);
  updateCamera();
}

viewportEl.addEventListener("contextmenu", (e) => e.preventDefault());
viewportEl.addEventListener("pointerdown", (e) => {
  orbit.dragging = true;
  orbit.mode = e.button === 2 || e.button === 1 || e.shiftKey ? "pan" : "orbit";
  orbit.lastX = e.clientX;
  orbit.lastY = e.clientY;
  try {
    viewportEl.setPointerCapture(e.pointerId);
  } catch {
    // Pointer capture may fail if pointer is already released
  }
});
viewportEl.addEventListener("pointermove", (e) => {
  if (!orbit.dragging) return;
  const dx = e.clientX - orbit.lastX;
  const dy = e.clientY - orbit.lastY;
  orbit.lastX = e.clientX;
  orbit.lastY = e.clientY;
  if (orbit.mode === "pan") {
    panCamera(dx, dy);
  } else {
    orbit.theta -= dx * 0.0065;
    orbit.phi = Math.max(0.04, Math.min(Math.PI - 0.04, orbit.phi - dy * 0.0065));
    updateCamera();
  }
});
viewportEl.addEventListener("pointerup", () => { orbit.dragging = false; });
viewportEl.addEventListener("pointercancel", () => { orbit.dragging = false; });
viewportEl.addEventListener("wheel", (e) => {
  e.preventDefault();
  const factor = e.deltaY > 0 ? 1.12 : 0.89;
  orbit.radius = Math.max(15, Math.min(30000, orbit.radius * factor));
  updateCamera();
}, { passive: false });

function resizeRenderer() {
  const w = viewportEl.clientWidth || 1;
  const h = viewportEl.clientHeight || 1;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
}
window.addEventListener("resize", resizeRenderer);

const state = {
  projectName: "",
  models: [],
  primitives: [],
  controls: [],
  totalTris: 0,
  totalVerts: 0,
  cadCount: 0,
  hasHulobj: false,
  shapeScripts: 0,
  selectedModelIdx: 0,
  sweepActive: false,
  sweepTime: 0,
  wireframe: false,
  collisionEnabled: true,
  stopOnCollision: true,
  ignoreAdjacent: true,
  ignoreSameModel: false,
  useHullProxy: true,
  showHulls: false,
  hullCount: 0,
  collisionDirty: false,
  lastCollisions: [],
  motionTrace: null,
  motionMappings: {},
  motionCurrentMs: 0,
  motionPlaying: false,
  motionSpeed: 1,
  telemetryClient: null,
  telemetryMappings: {}
};

const collisionManager = new CollisionManager();
const simRecorder = new SimTraceRecorder({
  minSampleIntervalSec: 0.02,
  maxFrames: 10000
});
let simRecordTimeSec = 0;
let activeJogAxisId = null;
let embedBridge = null;
let applyingExternalSimFrame = false;

function releaseActiveJog() {
  if (!activeJogAxisId) return;
  const id = activeJogAxisId;
  activeJogAxisId = null;
  simHud.jog(id, 0);
}

function updateMotionModeUI() {
  const mode = simHud.getMode();
  const modeMap = [
    { id: "btnModeSimulate", pane: "modePaneSimulate", key: "simulate" },
    { id: "btnModeReplay", pane: "modePaneReplay", key: "replay" },
    { id: "btnModeLive", pane: "modePaneLive", key: "live" }
  ];
  for (const entry of modeMap) {
    const active = entry.key === mode;
    const btn = document.getElementById(entry.id);
    const pane = document.getElementById(entry.pane);
    if (btn) {
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    }
    if (pane) pane.classList.toggle("hidden", !active);
  }
}

function updateSimCollisionUI() {
  const banner = document.getElementById("simCollisionBanner");
  const text = document.getElementById("simCollisionText");
  const demoBtn = document.getElementById("btnSimDemoCycle");
  const simState = simHud.getState();
  if (banner) banner.classList.toggle("hidden", !simState.collided);
  if (text && simState.collided) {
    text.textContent = simState.collisionSummary
      ? `COLLIDED: ${simState.collisionSummary}`
      : "Collision detected — motion halted";
  }
  if (demoBtn) {
    demoBtn.textContent = simState.demoActive ? "Pause Demo" : "Demo Cycle";
  }
}

function applySimSnapshotToScene(snapshot) {
  let moved = false;
  for (const [id, axisSnap] of Object.entries(snapshot)) {
    const ctrl = state.controls.find((c) => c.id === id);
    if (!ctrl) continue;
    const prevValue = ctrl.value;
    if (Math.abs(axisSnap.pos - prevValue) > 1e-6 || axisSnap.busy) {
      applyControlValue(ctrl, axisSnap.pos);
      if (ctrl.type === "bool_stroke") ctrl.targetValue = axisSnap.pos;
      moved = true;
    }
    const rng = document.getElementById(`rng_${ctrl.id}`);
    if (rng) rng.value = String(axisSnap.pos);
    const lbl = document.getElementById(`val_${ctrl.id}`);
    if (lbl) lbl.textContent = `${axisSnap.pos.toFixed(1)} ${ctrl.unit}`;

    const simPos = document.getElementById(`sim_pos_${ctrl.id}`);
    if (simPos) simPos.textContent = `${axisSnap.pos.toFixed(1)} ${ctrl.unit}`;
    const simStateEl = document.getElementById(`sim_state_${ctrl.id}`);
    const simCard = document.getElementById(`sim_card_${ctrl.id}`);
    if (simStateEl) {
      let label = "IDLE";
      let cls = "sim-axis-state mono";
      if (axisSnap.collided) {
        label = "HALT";
        cls += " collided";
      } else if (axisSnap.busy) {
        label = "RUN";
        cls += " moving";
      } else if (axisSnap.atMaxLimit) {
        label = "MAX";
        cls += " limit";
      } else if (axisSnap.atMinLimit) {
        label = "MIN";
        cls += " limit";
      }
      simStateEl.textContent = label;
      simStateEl.className = cls;
    }
    if (simCard) simCard.classList.toggle("collided", Boolean(axisSnap.collided));
  }
  if (moved) state.collisionDirty = true;
}

function updateSimRecordUI() {
  const btn = document.getElementById("btnSimRecord");
  const badge = document.getElementById("simRecBadge");
  const csvBtn = document.getElementById("btnSimExportCsv");
  const jsonBtn = document.getElementById("btnSimExportJson");
  const count = simRecorder.frameCount;
  const duration = simRecorder.durationSec;
  const recording = simRecorder.isRecording;
  if (btn) {
    btn.textContent = recording ? "Stop Rec" : "Record";
    btn.classList.toggle("recording", recording);
  }
  if (badge) {
    const status = recording ? "REC" : "IDLE";
    const frameLabel = count === 1 ? "frame" : "frames";
    badge.textContent = `${status} · ${count} ${frameLabel} · ${duration.toFixed(1)}s`;
    badge.classList.toggle("recording", recording);
  }
  const empty = count === 0;
  if (csvBtn) csvBtn.disabled = empty;
  if (jsonBtn) jsonBtn.disabled = empty;
}

function stopSimRecording({ captureFinal = true } = {}) {
  if (!simRecorder.isRecording) return;
  if (captureFinal) {
    simRecorder.recordFrame(simRecordTimeSec, simHud.getState().axes, { force: true });
  }
  simRecorder.stop();
  updateSimRecordUI();
}

function downloadSimTraceFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

const simHud = createSimHudController({
  initialMode: "replay",
  onModeChange: (nextMode, prevMode) => {
    if (prevMode === "simulate" && nextMode !== "simulate" && simRecorder.isRecording) {
      stopSimRecording();
    }
    releaseActiveJog();
    if (state.sweepActive) {
      state.sweepActive = false;
      const sweepBtn = document.getElementById("btnDemoSweep");
      if (sweepBtn) sweepBtn.textContent = "Play Sweep";
    }
    if (prevMode === "replay" || nextMode !== "replay") {
      state.motionPlaying = false;
      setMotionPlayButton();
    }
    if (prevMode === "live" && nextMode !== "live" && state.telemetryClient) {
      state.telemetryClient.disconnect();
      updateTelemetryStatus("disconnected");
    }
    if (nextMode === "simulate") {
      for (const ctrl of state.controls) {
        simHud.syncControlValue(ctrl.id, ctrl.value);
      }
    }
    updateMotionModeUI();
    updateSimCollisionUI();
  },
  onApplySnapshot: (snapshot) => {
    applySimSnapshotToScene(snapshot);
  },
  onCollisionHalt: (_hits, summary) => {
    releaseActiveJog();
    if (simRecorder.isRecording) {
      simRecorder.recordFrame(simRecordTimeSec, simHud.getState().axes, { force: true });
      updateSimRecordUI();
    }
    updateSimCollisionUI();
    showToast(`Simulate halted on BVH collision: ${summary}`, "warn");
  }
});

function renderSimAxesUI() {
  const listEl = document.getElementById("simAxesList");
  if (!listEl) return;
  listEl.innerHTML = "";
  const configs = simHud.getAxisConfigs();
  if (configs.length === 0) {
    listEl.innerHTML = `<div class="motion-status">No movable kinematic axes discovered.</div>`;
    return;
  }

  for (const cfg of configs) {
    const card = document.createElement("div");
    card.className = "sim-axis-card";
    card.id = `sim_card_${cfg.id}`;
    const step = cfg.type === "rotate" ? "1" : "0.5";
    const midVal = Math.max(cfg.minPos, Math.min(cfg.maxPos, cfg.initialPos));
    card.innerHTML = `
      <div class="sim-axis-head">
        <span class="truncate" title="${cfg.label}">${cfg.label}</span>
        <div style="display:flex;align-items:center;gap:4px;flex-shrink:0;">
          <span id="sim_state_${cfg.id}" class="sim-axis-state mono">IDLE</span>
          <span id="sim_pos_${cfg.id}" class="sim-axis-pos mono">${cfg.initialPos.toFixed(1)} ${cfg.unit}</span>
        </div>
      </div>
      <div class="sim-target-row">
        <input id="sim_tgt_${cfg.id}" type="range" min="${cfg.minPos}" max="${cfg.maxPos}" step="${step}" value="${midVal}" aria-label="${cfg.label} target" />
        <button type="button" data-sim-action="move" class="btn btn-sm">Move</button>
      </div>
      <div class="sim-jog-row">
        <button type="button" data-sim-jog="-1" class="btn btn-sm sim-jog-btn">Jog −</button>
        <button type="button" data-sim-jog="1" class="btn btn-sm sim-jog-btn">Jog +</button>
        <button type="button" data-sim-action="home" class="btn btn-sm">Home</button>
      </div>
    `;

    const tgtInput = card.querySelector(`#sim_tgt_${cfg.id}`);
    card.querySelector('[data-sim-action="move"]').addEventListener("click", () => {
      const target = parseFloat(tgtInput.value);
      if (Number.isFinite(target)) {
        simHud.moveAbsolute(cfg.id, target);
        updateSimCollisionUI();
      }
    });
    card.querySelector('[data-sim-action="home"]').addEventListener("click", () => {
      simHud.home(cfg.id);
      updateSimCollisionUI();
    });

    card.querySelectorAll("[data-sim-jog]").forEach((btn) => {
      const dir = parseInt(btn.dataset.simJog, 10);
      const startJog = (e) => {
        e.preventDefault();
        if (activeJogAxisId && activeJogAxisId !== cfg.id) releaseActiveJog();
        activeJogAxisId = cfg.id;
        simHud.jog(cfg.id, dir);
        updateSimCollisionUI();
        try {
          btn.setPointerCapture(e.pointerId);
        } catch {
          // Ignore pointer capture errors
        }
      };
      const stopJog = () => {
        if (activeJogAxisId === cfg.id) {
          releaseActiveJog();
        } else {
          simHud.jog(cfg.id, 0);
        }
      };
      btn.addEventListener("pointerdown", startJog);
      btn.addEventListener("pointerup", stopJog);
      btn.addEventListener("pointercancel", stopJog);
      btn.addEventListener("lostpointercapture", stopJog);
    });

    listEl.appendChild(card);
  }
  updateSimCollisionUI();
}

function clearCurrentScene() {
  state.sweepActive = false;
  state.sweepTime = 0;
  state.lastCollisions = [];
  state.collisionDirty = false;
  collisionManager.reset();
  document.getElementById("btnDemoSweep").textContent = "Play Sweep";
  while (contentRoot.children.length > 0) {
    const child = contentRoot.children[0];
    contentRoot.remove(child);
    child.traverse((n) => {
      if (n.geometry) {
        n.geometry.boundsTree = null;
        n.geometry.dispose();
      }
      if (n.material) {
        if (Array.isArray(n.material)) n.material.forEach((m) => m.dispose());
        else n.material.dispose();
      }
    });
  }
  state.models = [];
  state.primitives = [];
  state.controls = [];
  state.totalTris = 0;
  state.totalVerts = 0;
  state.cadCount = 0;
  state.hasHulobj = false;
  state.hullCount = 0;
  state.shapeScripts = 0;
  state.selectedModelIdx = 0;
  if (state.telemetryClient) state.telemetryClient.disconnect();
  state.telemetryMappings = {};
  releaseActiveJog();
  simRecorder.clear();
  simRecordTimeSec = 0;
  updateSimRecordUI();
  simHud.loadControls([]);
  renderSimAxesUI();
  resetMotionTrace();
}

function controlAliases(control) {
  return [control.label, control.startIoName, control.positionIoName, control.cleanName, control.id]
    .filter((value) => typeof value === "string" && value.trim() !== "");
}

function findControlForMechanism(mechanismName) {
  return state.controls.find((control) => controlAliases(control).includes(mechanismName));
}

function setMotionPlayButton() {
  const button = document.getElementById("btnTracePlay");
  if (!button) return;
  button.textContent = state.motionPlaying ? "Pause" : "Play";
}

function updateMotionReadout() {
  const trace = state.motionTrace;
  const timeline = document.getElementById("traceTimeline");
  const readout = document.getElementById("traceTimeReadout");
  if (!trace) {
    if (timeline) {
      timeline.value = "0";
      timeline.disabled = true;
    }
    if (readout) readout.textContent = "0.00s / 0.00s";
    return;
  }
  const currentRelativeMs = Math.max(0, Math.min(trace.durationMs, state.motionCurrentMs - trace.startMs));
  if (timeline) {
    timeline.disabled = false;
    timeline.max = String(Math.max(0, trace.durationMs));
    timeline.value = String(Math.round(currentRelativeMs));
  }
  if (readout) {
    readout.textContent = `${(currentRelativeMs / 1000).toFixed(2)}s / ${(trace.durationMs / 1000).toFixed(2)}s`;
  }
}

function resetMotionTrace() {
  state.motionTrace = null;
  state.motionMappings = {};
  state.motionCurrentMs = 0;
  state.motionPlaying = false;
  state.motionSpeed = 1;
  const fileInput = document.getElementById("traceFileInput");
  if (fileInput) fileInput.value = "";
  const speedSelect = document.getElementById("traceSpeed");
  if (speedSelect) speedSelect.value = "1";
  const status = document.getElementById("traceStatus");
  if (status) {
    status.textContent = "No trace loaded.";
    status.classList.remove("error");
  }
  ["btnTracePlay", "btnTraceReset", "traceTimeline"].forEach((id) => {
    const element = document.getElementById(id);
    if (element) element.disabled = true;
  });
  setMotionPlayButton();
  updateMotionReadout();
}

function applyMotionFrame(timeMs) {
  const trace = state.motionTrace;
  if (!trace) return;
  state.motionCurrentMs = timeMs;
  const values = sampleTraceAt(trace, timeMs);
  for (const [channel, mechanismName] of Object.entries(state.motionMappings)) {
    const control = findControlForMechanism(mechanismName);
    if (!control || !Object.prototype.hasOwnProperty.call(values, channel)) continue;
    const rawValue = values[channel];
    const value = Math.max(control.min, Math.min(control.max, rawValue));
    applyControlValue(control, value);
    const range = document.getElementById(`rng_${control.id}`);
    if (range) range.value = String(value);
    const label = document.getElementById(`val_${control.id}`);
    if (label) label.textContent = `${value.toFixed(1)} ${control.unit}`;
  }
  state.collisionDirty = true;
  updateMotionReadout();
}

function seekMotionTrace(relativeMs) {
  if (!state.motionTrace) return;
  state.motionPlaying = false;
  setMotionPlayButton();
  applyMotionFrame(state.motionTrace.startMs + Math.max(0, Math.min(state.motionTrace.durationMs, relativeMs)));
}

function updateTelemetryStatus(status, detail = "") {
  const pill = document.getElementById("telemetryStatus");
  const button = document.getElementById("btnTelemetryConnect");
  if (!pill || !button) return;
  pill.dataset.state = status;
  const labels = {
    disconnected: "Disconnected",
    connecting: "Connecting...",
    connected: "Connected",
    error: detail ? `Error: ${detail}` : "Error"
  };
  pill.textContent = labels[status] || status;
  pill.className = `telemetry-status ${status === "connected" ? "connected" : status === "error" ? "error" : "disconnected"}`;
  button.textContent = status === "connected" || status === "connecting" ? "Disconnect" : "Connect";
}

function applyLiveTelemetryFrame(frame) {
  state.motionPlaying = false;
  setMotionPlayButton();
  const mechanismNames = [...new Set(state.controls.flatMap(controlAliases))];
  const mappings = mapTraceChannelsToMechanisms(Object.keys(frame.values), mechanismNames);
  state.telemetryMappings = Object.fromEntries(
    Object.entries(mappings).filter(([, mechanismName]) => findControlForMechanism(mechanismName))
  );
  for (const [channel, mechanismName] of Object.entries(state.telemetryMappings)) {
    const control = findControlForMechanism(mechanismName);
    if (!control || frame.values[channel] === undefined) continue;
    const value = Math.max(control.min, Math.min(control.max, frame.values[channel]));
    applyControlValue(control, value);
    const range = document.getElementById(`rng_${control.id}`);
    if (range) range.value = String(value);
    const label = document.getElementById(`val_${control.id}`);
    if (label) label.textContent = `${value.toFixed(1)} ${control.unit}`;
  }
  state.collisionDirty = true;
}

function addPivotMarker(parentGroup, pivotVec) {
  const marker = new THREE.Group();
  marker.position.copy(pivotVec);
  const axes = new THREE.AxesHelper(45);
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(14, 18, 28),
    new THREE.MeshBasicMaterial({ color: 0xf59e0b, side: THREE.DoubleSide })
  );
  marker.add(axes, ring);
  marker.userData.isPivotHelper = true;
  ring.userData.isPivotHelper = true;
  axes.userData.isPivotHelper = true;
  marker.visible = document.getElementById("chkPivots").checked;
  parentGroup.add(marker);
}

/**
 * Detects a planar 4-bar hinge loop around a driven crank part and, if found,
 * re-parents the passive rocker and coupler into pivot groups. Returns an
 * updater(val) that re-solves the linkage for the crank's signed angle (deg),
 * or null if no closed loop of Hinge joints exists for this crank.
 * The crank's own RotationAxis is used as the linkage-plane axis.
 */
function buildFourBarUpdater(hingeJoints, crankSpec, partMap, attached, modelRoot) {
  if (
    !Array.isArray(hingeJoints) ||
    hingeJoints.length < 3 ||
    !crankSpec.partName ||
    !crankSpec.pivot
  ) {
    return null;
  }
  const key = (n) => String(n || "").toLowerCase();
  const findHinge = (a, b) =>
    hingeJoints.find(
      (h) =>
        (key(h.target1) === key(a) && key(h.target2) === key(b)) ||
        (key(h.target1) === key(b) && key(h.target2) === key(a))
    ) || null;
  const neighbors = (name) => {
    const out = new Set();
    for (const h of hingeJoints) {
      if (key(h.target1) === key(name) && h.target2) out.add(h.target2);
      if (key(h.target2) === key(name) && h.target1) out.add(h.target1);
    }
    return [...out];
  };

  const K = crankSpec.partName;
  const drivenNames = new Set([key(K)]);
  if (Array.isArray(crankSpec.drivenNames)) {
    for (const dn of crankSpec.drivenNames) drivenNames.add(key(dn));
  }

  // Match driven crank K with a 3-hinge chain: K <-> X (coupler) <-> R (rocker) <-> B (fixed base).
  // No passive K <-> B hinge is required because K is driven by its RotationAxis.
  let loop = null;
  for (const X of neighbors(K)) {
    if (drivenNames.has(key(X))) continue;
    const couplerPart = partMap.get(key(X));
    if (!couplerPart || attached.has(couplerPart.name)) continue;

    for (const R of neighbors(X)) {
      if (key(R) === key(K) || drivenNames.has(key(R))) continue;
      const rockerPart = partMap.get(key(R));
      if (!rockerPart || attached.has(rockerPart.name)) continue;

      for (const B of neighbors(R)) {
        if (key(B) === key(K) || key(B) === key(X) || key(B) === key(R)) continue;
        if (drivenNames.has(key(B))) continue;
        const basePart = partMap.get(key(B));
        if (!basePart) continue;
        if (!findHinge(K, X) || !findHinge(X, R) || !findHinge(R, B)) continue;
        loop = { X, R, B, rockerPart, couplerPart };
        break;
      }
      if (loop) break;
    }
    if (loop) break;
  }
  if (!loop) return null;

  const { X, R, B, rockerPart, couplerPart } = loop;
  const crankPivot = [...crankSpec.pivot];
  const rockerPivot = findHinge(R, B).point;
  const crankPin0 = findHinge(K, X).point;
  const rockerPin0 = findHinge(X, R).point;
  const axis = crankSpec.rotAxis || [0, 0, 1];
  const axisVec = new THREE.Vector3(axis[0], axis[1], axis[2]).normalize();

  const wrap = (part, pivotArr) => {
    const pivotGroup = new THREE.Group();
    const inner = new THREE.Group();
    const pv = new THREE.Vector3(pivotArr[0], pivotArr[1], pivotArr[2]);
    pivotGroup.position.copy(pv);
    inner.position.copy(pv).negate();
    inner.add(part.obj);
    pivotGroup.add(inner);
    modelRoot.add(pivotGroup);
    attached.add(part.name);
    return pivotGroup;
  };
  const rockerGroup = wrap(rockerPart, rockerPivot);
  const couplerGroup = wrap(couplerPart, crankPin0);
  rockerPart.parentName = B;
  couplerPart.parentName = K;

  let prevRockerPin = null;
  return (val) => {
    const angle = val * (crankSpec.rotSign || 1);
    if (Math.abs(val) < 1e-9) prevRockerPin = null;
    const res = solveFourBarLinkage({
      crankPivot,
      rockerPivot,
      crankPin0,
      rockerPin0,
      axis,
      crankAngleDeg: angle,
      previousRockerPin: prevRockerPin
    });
    if (!res) return;
    prevRockerPin = res.rockerPin;
    rockerGroup.quaternion.setFromAxisAngle(axisVec, (res.rockerAngleDeg * Math.PI) / 180);
    couplerGroup.position.set(
      crankPin0[0] + res.couplerTranslation[0],
      crankPin0[1] + res.couplerTranslation[1],
      crankPin0[2] + res.couplerTranslation[2]
    );
    couplerGroup.quaternion.setFromAxisAngle(axisVec, (res.couplerAngleDeg * Math.PI) / 180);
  };
}

function applyWireframe(enabled) {
  state.wireframe = enabled;
  contentRoot.traverse((n) => {
    if (n.isMesh && n.material && !n.userData.isPivotHelper && !n.userData.isHullHelper) {
      if (Array.isArray(n.material)) {
        n.material.forEach((m) => { m.wireframe = enabled; });
      } else {
        n.material.wireframe = enabled;
      }
    }
  });
  collisionManager.setWireframe(enabled);
}

function renderCollisionUI(hits) {
  const hud = document.getElementById("collisionHud");
  const hudText = document.getElementById("collisionHudText");
  const badge = document.getElementById("collisionStatusBadge");
  const listEl = document.getElementById("collisionList");
  if (!hud || !hudText || !badge || !listEl) return;

  if (!state.collisionEnabled) {
    hud.className = "collision-hud off";
    hudText.textContent = "Collision: Off";
    badge.className = "mono collision-badge off";
    badge.textContent = "Off";
    listEl.classList.add("hidden");
    listEl.innerHTML = "";
    return;
  }

  if (hits.length === 0) {
    hud.className = "collision-hud clear";
    hudText.textContent = "Collision: Clear";
    badge.className = "mono collision-badge clear";
    badge.textContent = "Clear";
    listEl.classList.add("hidden");
    listEl.innerHTML = "";
    return;
  }

  const firstPair = `${hits[0].labelA} ↔ ${hits[0].labelB}`;
  hud.className = "collision-hud hit";
  hudText.textContent = hits.length === 1
    ? `COLLISION: ${firstPair}`
    : `COLLISION (${hits.length}): ${firstPair}`;
  badge.className = "mono collision-badge hit";
  badge.textContent = `${hits.length} Hit${hits.length > 1 ? "s" : ""}`;
  listEl.classList.remove("hidden");
  listEl.innerHTML = "";
  hits.forEach((h) => {
    const row = document.createElement("div");
    row.className = "collision-item mono";
    row.textContent = `${h.labelA} ↔ ${h.labelB}`;
    listEl.appendChild(row);
  });
}

function rebuildCollisionBodies() {
  const descriptors = [];
  state.models.forEach((m) => {
    const partIdByName = new Map();
    m.parts.forEach((p, idx) => {
      partIdByName.set(p.name, `${m.id}:part_${idx}_${p.name}`);
    });
    m.parts.forEach((p) => {
      const id = partIdByName.get(p.name);
      const parentBodyId = p.parentName && partIdByName.has(p.parentName)
        ? partIdByName.get(p.parentName)
        : null;
      descriptors.push({
        id,
        label: `${m.name} · ${p.name}`,
        groupId: m.id,
        parentBodyId,
        obj: p.obj,
        collisionMeshes: state.useHullProxy && p.hullMeshes && p.hullMeshes.length > 0
          ? p.hullMeshes
          : undefined
      });
    });
  });

  state.primitives.forEach((pr, idx) => {
    descriptors.push({
      id: `prim:${pr.id || idx}`,
      label: pr.name,
      groupId: "primitives",
      parentBodyId: null,
      obj: pr.obj
    });
  });

  collisionManager.setBodies(descriptors);
  collisionManager.setWireframe(state.wireframe);
  state.collisionDirty = true;
}

function publishSimFeedback({ collisions = state.lastCollisions, collided } = {}) {
  if (!embedBridge || applyingExternalSimFrame) return false;
  const hits = Array.isArray(collisions) ? collisions : [];
  return embedBridge.emitSimFeedback({
    axes: simHud.getFeedbackAxes(),
    collisions: hits,
    collided: collided === undefined ? hits.length > 0 : Boolean(collided)
  });
}

function yieldLocalDriversForSimFrame() {
  releaseActiveJog();
  if (state.motionPlaying) {
    state.motionPlaying = false;
    setMotionPlayButton();
  }
  if (state.sweepActive) {
    state.sweepActive = false;
    const sweepBtn = document.getElementById("btnDemoSweep");
    if (sweepBtn) sweepBtn.textContent = "Play Sweep";
  }
  if (state.telemetryClient) {
    state.telemetryClient.disconnect();
    state.telemetryClient = null;
    updateTelemetryStatus("disconnected");
  }
}

function applyEmbeddedSimFrame(frame) {
  yieldLocalDriversForSimFrame();
  applyingExternalSimFrame = true;
  try {
    simHud.applyExternalFrame(frame.axes, { stop: Boolean(frame.stop) });
    state.collisionDirty = true;
    const hits = runCollisionCheck();
    return {
      axes: simHud.getFeedbackAxes(),
      collisions: hits,
      collided: hits.length > 0
    };
  } finally {
    applyingExternalSimFrame = false;
  }
}

function runCollisionCheck() {
  state.collisionDirty = false;
  if (!state.collisionEnabled) {
    collisionManager.clearHighlights();
    state.lastCollisions = [];
    renderCollisionUI([]);
    publishSimFeedback({ collisions: [], collided: false });
    return [];
  }

  const prevCount = state.lastCollisions.length;
  const hits = collisionManager.detectCollisions({
    ignoreAdjacent: state.ignoreAdjacent,
    ignoreSameModel: state.ignoreSameModel,
    updateWorldMatrices: true
  });
  collisionManager.applyHighlights(hits);
  state.lastCollisions = hits;
  renderCollisionUI(hits);

  if (state.sweepActive && state.stopOnCollision && hits.length > 0 && prevCount === 0) {
    state.sweepActive = false;
    document.getElementById("btnDemoSweep").textContent = "Play Sweep";
    showToast(`Sweep stopped: ${hits[0].labelA} ↔ ${hits[0].labelB}`, "warn");
  }
  if (
    simHud.getMode() === "simulate" &&
    simHud.isStopOnCollision() &&
    hits.length > 0 &&
    !simHud.getState().collided
  ) {
    simHud.handleCollisionHits(hits);
  }
  publishSimFeedback({ collisions: hits, collided: hits.length > 0 });
  return hits;
}

function showLoading(title, detail, pct) {
  document.getElementById("loadingOverlay").classList.remove("hidden");
  document.getElementById("loadingTitle").textContent = title;
  document.getElementById("loadingDetail").textContent = detail;
  document.getElementById("loadingBar").style.width = `${pct}%`;
}

function hideLoading() {
  document.getElementById("loadingOverlay").classList.add("hidden");
}

let toastTimer = null;
function showToast(msg, kind = "ok") {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.className = `toast ${kind}`;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 4500);
}

function pickSmc2FromZip(zipName, smc2Names, entries) {
  return new Promise((resolve) => {
    const modal = document.getElementById("zipPickerModal");
    const listEl = document.getElementById("zipPickerList");
    const subEl = document.getElementById("zipPickerSubtitle");
    const cancelBtn = document.getElementById("btnZipPickerCancel");
    subEl.textContent = `${zipName} (${smc2Names.length} .smc2 files)`;
    listEl.innerHTML = "";
    modal.classList.remove("hidden");

    const finish = (val) => {
      modal.classList.add("hidden");
      cancelBtn.onclick = null;
      resolve(val);
    };
    cancelBtn.onclick = () => finish(null);

    smc2Names.forEach((rawPath, idx) => {
      const baseName = rawPath.replace(/\\/g, "/").split("/").pop();
      const mb = ((entries[rawPath] ? entries[rawPath].length : 0) / (1024 * 1024)).toFixed(2);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "zip-item";
      btn.innerHTML = `<span class="truncate"><span class="mono" style="color:#94a3b8;margin-right:6px;">${idx + 1}.</span>${baseName}</span><span class="mono" style="color:#7dd3fc;flex-shrink:0;">${mb} MB</span>`;
      btn.addEventListener("click", () => finish(rawPath));
      listEl.appendChild(btn);
    });
  });
}

function loadSyntheticDemo() {
  clearCurrentScene();
  state.projectName = "Synthetic Demo (W618-E1-10 Reference)";
  state.cadCount = 5;
  state.shapeScripts = 1;

  const metalDark = () => new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.45, roughness: 0.45 });
  const metalLight = () => new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.5, roughness: 0.35 });
  const accentBlue = () => new THREE.MeshStandardMaterial({ color: 0x0ea5e9, metalness: 0.25, roughness: 0.4 });
  const accentAmber = () => new THREE.MeshStandardMaterial({ color: 0xf59e0b, metalness: 0.3, roughness: 0.4 });
  const accentEmerald = () => new THREE.MeshStandardMaterial({ color: 0x10b981, metalness: 0.2, roughness: 0.5 });

  function makeBox(w, d, h, mat, x, y, zBottom) {
    const g = new THREE.BoxGeometry(w, d, h);
    g.translate(0, 0, h / 2);
    const m = new THREE.Mesh(g, mat);
    m.position.set(x, y, zBottom);
    return m;
  }

  function makeCyl(r, h, mat, x, y, zBottom) {
    const g = new THREE.CylinderGeometry(r, r, h, 32);
    g.rotateX(Math.PI / 2);
    g.translate(0, 0, h / 2);
    const m = new THREE.Mesh(g, mat);
    m.position.set(x, y, zBottom);
    return m;
  }

  const modelRoot = new THREE.Group();
  const basePose = { X: 0, Y: 0, Z: 0, Yaw: 0, Pitch: 0, Roll: 0 };
  applyPoseToObject(modelRoot, basePose);
  contentRoot.add(modelRoot);

  const baseGroup = new THREE.Group();
  baseGroup.add(
    makeBox(420, 320, 22, metalDark(), 0, 0, 0),
    makeBox(400, 24, 20, metalLight(), 0, -110, 22),
    makeBox(400, 24, 20, metalLight(), 0, 110, 22)
  );
  modelRoot.add(baseGroup);

  const xGroup = new THREE.Group();
  xGroup.add(
    makeBox(64, 270, 24, accentBlue(), 0, 0, 42),
    makeBox(26, 260, 18, metalLight(), 0, 0, 66)
  );
  modelRoot.add(xGroup);

  const yGroup = new THREE.Group();
  yGroup.add(
    makeBox(56, 66, 175, metalDark(), 0, 0, 84),
    makeBox(18, 22, 165, metalLight(), 32, 0, 90)
  );
  xGroup.add(yGroup);

  const zGroup = new THREE.Group();
  zGroup.add(
    makeBox(54, 48, 36, accentBlue(), 54, 0, 200),
    makeCyl(16, 48, metalLight(), 76, 0, 152)
  );
  yGroup.add(zGroup);

  const pivotPos = new THREE.Vector3(76, 0, 152);
  const thetaPivot = new THREE.Group();
  thetaPivot.position.copy(pivotPos);
  const thetaInner = new THREE.Group();
  thetaInner.position.copy(pivotPos).negate();
  thetaInner.add(
    makeCyl(22, 14, accentAmber(), 76, 0, 138),
    makeBox(52, 14, 10, accentAmber(), 76, 0, 128),
    makeBox(10, 10, 28, metalLight(), 55, 0, 100),
    makeBox(10, 10, 28, metalLight(), 97, 0, 100)
  );
  thetaPivot.add(thetaInner);
  addPivotMarker(thetaPivot, new THREE.Vector3(0, 0, 0));
  zGroup.add(thetaPivot);

  const primWorkpiece = makeBox(60, 60, 24, accentEmerald(), 76, 0, 22.5);
  const primCylinder = makeCyl(
    18,
    36,
    new THREE.MeshStandardMaterial({ color: 0xa855f7, metalness: 0.2, roughness: 0.45 }),
    -110,
    75,
    22.5
  );
  contentRoot.add(primWorkpiece, primCylinder);

  state.primitives.push(
    { id: "prim_box", name: "Box: Workpiece_0 (bottom-face +Z)", type: "Box", obj: primWorkpiece },
    { id: "prim_cyl", name: "Cylinder: Post_0 (bottom-face +Z)", type: "Cylinder", obj: primCylinder }
  );

  const controls = [
    { id: "demo_x", label: "MC_AxisX", type: "linear", unit: "mm", min: -140, max: 140, value: 0, dir: [1, 0, 0], target: xGroup },
    { id: "demo_y", label: "MC_AxisY", type: "linear", unit: "mm", min: -95, max: 95, value: 0, dir: [0, 1, 0], target: yGroup },
    { id: "demo_z", label: "MC_AxisZ (Arrow -Z)", type: "linear", unit: "mm", min: 0, max: 75, value: 0, dir: [0, 0, -1], target: zGroup },
    { id: "demo_r", label: "MC_AxisR (Theta)", type: "rotate", unit: "deg", min: -180, max: 180, value: 0, rotSign: 1, target: thetaPivot }
  ];

  state.models.push({
    id: "demo_xyzr",
    name: "XYZUpwardRotation_Demo",
    mechaType: "XYZUpwardRotation",
    rootGroup: modelRoot,
    basePose: { ...basePose },
    currentPose: { ...basePose },
    parts: [
      { name: "Base", obj: baseGroup, tris: 36, parentName: null },
      { name: "X", obj: xGroup, tris: 24, parentName: "Base" },
      { name: "Y", obj: yGroup, tris: 24, parentName: "X" },
      { name: "Z", obj: zGroup, tris: 76, parentName: "Y" },
      { name: "Theta", obj: thetaPivot, tris: 112, parentName: "Z" }
    ],
    controls
  });
  state.controls = controls;
  state.totalTris = 316;
  state.totalVerts = 632;

  document.getElementById("projectSubtitle").textContent = "Synthetic Demo · XYZUpwardRotation (Z-Up, mm)";
  rebuildCollisionBodies();
  refreshUI();
  runCollisionCheck();
  fitCameraToObject(contentRoot);
}

async function loadSmc2File(file) {
  showLoading("Reading " + file.name + "...", "Unzipping archive in browser...", 12);
  try {
    const u8 = new Uint8Array(await file.arrayBuffer());
    let entries = await unzipBytes(u8);
    let displayName = file.name;

    const outer = inspectOuterZip(entries);
    if (outer.kind === "zip_single" || outer.kind === "zip_multi") {
      let chosen = outer.smc2Names[0];
      if (outer.kind === "zip_multi") {
        hideLoading();
        chosen = await pickSmc2FromZip(file.name, outer.smc2Names, entries);
        if (!chosen) return;
      }
      displayName = chosen.replace(/\\/g, "/").split("/").pop();
      showLoading("Unwrapping " + displayName + "...", "Extracting inner .smc2 from ZIP bundle...", 22);
      entries = await unzipBytes(entries[chosen]);
    }

    showLoading("Parsing 3D metadata...", displayName, 32);
    const parsedArchive = parseSmc2Entries(entries, displayName);
    if (
      parsedArchive.models.length === 0 &&
      parsedArchive.primitives.length === 0 &&
      parsedArchive.cadObjCount === 0
    ) {
      hideLoading();
      showToast("No embedded 3D simulation data found in " + displayName, "warn");
      return;
    }

    clearCurrentScene();
    state.projectName = displayName;
    state.cadCount = parsedArchive.cadCount;
    state.hasHulobj = parsedArchive.hasHulobj;
    state.shapeScripts = parsedArchive.shapeScripts;

    const partColors = [0x94a3b8, 0x38bdf8, 0x60a5fa, 0x818cf8, 0xf59e0b, 0x34d399];
    const totalModels = Math.max(parsedArchive.models.length, 1);

    for (let mi = 0; mi < parsedArchive.models.length; mi++) {
      const pm = parsedArchive.models[mi];
      const modelRoot = new THREE.Group();
      const basePose = pm.offsetTransform
        ? {
            x: pm.offsetTransform.offset[0],
            y: pm.offsetTransform.offset[1],
            z: pm.offsetTransform.offset[2],
            yaw: 0,
            pitch: 0,
            roll: 0
          }
        : parsePoseValue(pm.md.local_position || pm.md.world_position);
      if (pm.offsetTransform) {
        applyTransform3DToObject(modelRoot, pm.offsetTransform);
      } else {
        applyPoseToObject(modelRoot, basePose);
      }
      if (pm.visible === false) modelRoot.visible = false;
      contentRoot.add(modelRoot);

      const partMap = new Map();
      const partList = [];

      for (let oi = 0; oi < pm.cadObjs.length; oi++) {
        const objEntry = pm.cadObjs[oi];
        const fileName = objEntry.norm.split("/").pop();
        const stem = fileName.replace(/\.obj$/i, "");
        const displayName =
          (pm.partNamesByFile && pm.partNamesByFile.get(fileName.toLowerCase())) || stem;
        const pct = 35 + Math.round(((mi + (oi + 1) / Math.max(pm.cadObjs.length, 1)) / totalModels) * 55);
        showLoading(`Parsing meshes (${oi + 1}/${pm.cadObjs.length})`, `${pm.name} → ${displayName}`, pct);
        await new Promise((r) => setTimeout(r, 0));

        const mtlKey = objEntry.lower.replace(/\.obj$/i, ".mtl");
        const mtlBytes = parsedArchive.cadMtlFiles.get(mtlKey);
        const mtlMap = mtlBytes ? parseMtlBytes(mtlBytes) : null;
        const parsed = await buildObjGroupAsync(
          entries[objEntry.rawName],
          mtlMap,
          partColors[oi % partColors.length]
        );
        state.totalTris += parsed.triCount;
        state.totalVerts += parsed.vertCount;

        const holder = new THREE.Group();
        holder.add(parsed.group);
        const partOffset = pm.partOffsetsByFile && pm.partOffsetsByFile.get(fileName.toLowerCase());
        if (partOffset) {
          applyTransform3DToObject(holder, partOffset);
        }

        let hullMeshes = [];
        const hulKey = objEntry.lower.replace(/\.obj$/i, ".hulobj");
        const hulBytes = parsedArchive.cadHulobjFiles && parsedArchive.cadHulobjFiles.get(hulKey);
        if (hulBytes) {
          const hullBuilt = buildHulobjGroup(hulBytes, 0x22d3ee);
          if (hullBuilt.hullCount > 0) {
            hullBuilt.group.visible = state.showHulls;
            holder.add(hullBuilt.group);
            hullMeshes = hullBuilt.meshes;
            state.hullCount += hullBuilt.hullCount;
          }
        }

        const partRec = {
          name: displayName,
          obj: holder,
          tris: parsed.triCount,
          parentName: null,
          hullMeshes
        };
        partMap.set(displayName.toLowerCase(), partRec);
        partList.push(partRec);
      }

      const mecha = (pm.md.mecha_type || "").toLowerCase();
      const modelControls = [];
      const findPart = (candidates) => {
        for (const c of candidates) {
          if (partMap.has(c)) return partMap.get(c);
        }
        for (const [k, v] of partMap.entries()) {
          for (const c of candidates) {
            if (matchesPartName(k, c)) return v;
          }
        }
        return null;
      };

      const pBase = findPart(["base"]);
      const pTable = findPart(["table", "slider", "work", "rod", "moving"]);
      const pX = findPart(["x", "xaxis", "x_axis"]);
      const pY = findPart(["y", "yaxis", "y_axis"]);
      const pZ = findPart(["z", "zaxis", "z_axis"]);
      const pTheta = findPart(["theta", "rot", "r", "spindle"]);

      const attached = new Set();
      const attach = (parent, part, parentPartName = null) => {
        if (!part || attached.has(part.name)) return null;
        parent.add(part.obj);
        attached.add(part.name);
        part.parentName = parentPartName;
        return part.obj;
      };

      if (pBase) attach(modelRoot, pBase);

      const getDir = (idx, keyHint, fallback) => {
        const dirs = pm.md.move_directions || [];
        if (keyHint) {
          const found = dirs.find((d) => (d.key || "").toLowerCase().includes(keyHint));
          if (found) return found.direction;
        }
        if (dirs[idx]) return dirs[idx].direction;
        return fallback;
      };

      const getVarName = (idx, fallback) => {
        const v = (pm.md.variables || [])[idx];
        return v && v.name ? v.name : fallback;
      };

      const getAxisLimit = (varName) => {
        if (!varName || !parsedArchive.axisLimits) return null;
        return parsedArchive.axisLimits[String(varName).toLowerCase()] || null;
      };

      if (Array.isArray(pm.customMotionAxes) && pm.customMotionAxes.length > 0) {
        const baseName = pBase ? pBase.name : null;
        const groupedMap = new Map();
        const groupedOrder = [];
        const partContainerMap = new Map();

        for (let ai = 0; ai < pm.customMotionAxes.length; ai++) {
          const axis = pm.customMotionAxes[ai];
          const key = (axis.cleanName || "").toLowerCase();
          let part = partMap.get(key) || null;
          if (!part && key) {
            for (const [pk, pv] of partMap.entries()) {
              if (pk.includes(key) || key.includes(pk)) {
                part = pv;
                break;
              }
            }
          }
          if (!part || attached.has(part.name)) continue;

          let min = axis.min;
          let max = axis.max;
          let targetSpec = null;

          if (axis.type === "rotate") {
            const pivotArr = axis.pivot || [0, 0, 0];
            const pivot = new THREE.Vector3(pivotArr[0], pivotArr[1], pivotArr[2]);
            if (axis.pivotRelativeToBboxCenter) {
              part.obj.updateMatrixWorld(true);
              const meshRoot = part.obj.children[0] || part.obj;
              const bbox = new THREE.Box3().setFromObject(meshRoot);
              if (!bbox.isEmpty()) pivot.add(bbox.getCenter(new THREE.Vector3()));
            }
            const pivotGroup = new THREE.Group();
            pivotGroup.position.copy(pivot);
            part.obj.position.sub(pivot);
            pivotGroup.add(part.obj);
            part.parentName = baseName;
            attached.add(part.name);
            addPivotMarker(pivotGroup, new THREE.Vector3(0, 0, 0));
            modelRoot.add(pivotGroup);
            partContainerMap.set(part.name.toLowerCase(), { container: pivotGroup, pivot });

            if (min === null || max === null || max <= min) {
              min = -90;
              max = 90;
            }
            targetSpec = {
              target: pivotGroup,
              type: "rotate",
              dir: null,
              rotAxis: axis.rotAxis || [0, 0, 1],
              rotSign: 1,
              pivot: [pivot.x, pivot.y, pivot.z],
              partName: part.name
            };
          } else {
            const dir = axis.dir || [0, 0, 1];
            if (min === null || max === null || max <= min) {
              const bounds = computeAxisBounds(pBase ? pBase.obj : modelRoot, part.obj, dir, 200);
              min = bounds.min;
              max = bounds.max;
            }
            const g = attach(modelRoot, part, baseName);
            if (g) partContainerMap.set(part.name.toLowerCase(), { container: g, pivot: null });
            targetSpec = {
              target: g,
              type: "linear",
              dir,
              rotAxis: null,
              rotSign: 1
            };
          }

          const canGroup = Boolean(axis.startIoName);
          const groupKey = canGroup
            ? `${axis.startIoName}\0${axis.type}\0${min}\0${max}`
            : `__single_${ai}`;

          if (!groupedMap.has(groupKey)) {
            const rec = {
              id: `${pm.entity_id}_cm_${groupedOrder.length}`,
              startIoName: axis.startIoName || "",
              positionIoName: axis.positionIoName || "",
              cleanName: axis.cleanName || part.name,
              type: axis.type,
              unit: axis.unit || (axis.type === "rotate" ? "deg" : "mm"),
              min,
              max,
              targets: [targetSpec]
            };
            groupedMap.set(groupKey, rec);
            groupedOrder.push(rec);
          } else {
            groupedMap.get(groupKey).targets.push(targetSpec);
          }
        }

        for (const rec of groupedOrder) {
          const isMulti = rec.targets.length > 1;
          const label = isMulti
            ? `${rec.startIoName} (${rec.targets.length} parts)`
            : rec.positionIoName || rec.cleanName;
          const first = rec.targets[0];
          const fourBarUpdaters = [];
          const drivenNames = rec.targets.map((t) => t.partName).filter(Boolean);
          for (const tSpec of rec.targets) {
            if (tSpec.type !== "rotate") continue;
            const upd = buildFourBarUpdater(
              pm.hingeJoints,
              { ...tSpec, drivenNames },
              partMap,
              attached,
              modelRoot
            );
            if (upd) fourBarUpdaters.push(upd);
          }
          const onApply = fourBarUpdaters.length
            ? (v) => fourBarUpdaters.forEach((fn) => fn(v))
            : undefined;
          modelControls.push({
            id: rec.id,
            label,
            type: rec.type,
            unit: rec.unit,
            min: rec.min,
            max: rec.max,
            value: 0,
            dir: first.dir,
            rotAxis: first.rotAxis,
            rotSign: first.rotSign,
            target: first.target,
            targets: rec.targets,
            onApply
          });
        }

        for (const pc of pm.parentChildJoints || []) {
          const parentKey = (pc.parent || "").toLowerCase();
          const childKey = (pc.child || "").toLowerCase();
          const childRec = partMap.get(childKey);
          const parentInfo = partContainerMap.get(parentKey);
          if (!childRec || attached.has(childRec.name) || !parentInfo) continue;
          if (parentInfo.pivot) {
            childRec.obj.position.sub(parentInfo.pivot);
          }
          parentInfo.container.add(childRec.obj);
          attached.add(childRec.name);
          const parentRec = partMap.get(parentKey);
          childRec.parentName = parentRec ? parentRec.name : pc.parent;
          partContainerMap.set(childKey, { container: childRec.obj, pivot: null });
        }
      } else if (mecha.includes("aircylinder")) {
        const mover = attach(modelRoot, pTable || partList.find((p) => !attached.has(p.name)), pBase ? pBase.name : null);
        const stroke = parseStrokeProperty(pm.md.properties, 100);
        const dir = getDir(0, "", [0, 0, 1]);
        if (mover) {
          modelControls.push({
            id: `${pm.entity_id}_cyl`,
            label: `${pm.name} (Push / Pull)`,
            type: "bool_stroke",
            unit: "mm",
            min: 0,
            max: stroke,
            value: 0,
            targetValue: 0,
            dir,
            target: mover
          });
        }
      } else if (mecha.includes("robottool")) {
        const fingers = partList.filter((p) => !attached.has(p.name));
        const stroke = parseStrokeProperty(pm.md.properties, 60);
        const halfStroke = stroke / 2;
        const fallbackDirs = [[1, 0, 0], [-1, 0, 0]];
        const targets = [];
        for (let fi = 0; fi < fingers.length; fi++) {
          const g = attach(modelRoot, fingers[fi], pBase ? pBase.name : null);
          if (!g) continue;
          const dir = getDir(fi, "", fallbackDirs[fi % fallbackDirs.length]);
          targets.push({ target: g, type: "linear", dir });
        }
        if (targets.length > 0) {
          modelControls.push({
            id: `${pm.entity_id}_grip`,
            label: getVarName(0, `${pm.name} (Grip)`),
            type: "linear",
            unit: "mm",
            min: -halfStroke,
            max: halfStroke,
            value: 0,
            dir: targets[0].dir,
            target: targets[0].target,
            targets
          });
        }
      } else if (pX || pY || pZ || pTheta) {
        let parent = modelRoot;
        let parentPartName = pBase ? pBase.name : null;
        let varIdx = 0;

        if (pX) {
          const lblX = getVarName(varIdx++, `${pm.name}.X`);
          const dirX = getDir(0, "x", [1, 0, 0]);
          const bX = getAxisLimit(lblX) || computeAxisBounds(pBase ? pBase.obj : parent, pX.obj, dirX, 200);
          const g = attach(parent, pX, parentPartName);
          parent = g;
          parentPartName = pX.name;
          modelControls.push({
            id: `${pm.entity_id}_x`,
            label: lblX,
            type: "linear",
            unit: "mm",
            min: bX.min,
            max: bX.max,
            value: 0,
            dir: dirX,
            target: g
          });
        }
        if (pY) {
          const lblY = getVarName(varIdx++, `${pm.name}.Y`);
          const dirY = getDir(1, "y", [0, 1, 0]);
          const bY = getAxisLimit(lblY) || computeAxisBounds(pX ? pX.obj : (pBase ? pBase.obj : parent), pY.obj, dirY, 200);
          const g = attach(parent, pY, parentPartName);
          parent = g;
          parentPartName = pY.name;
          modelControls.push({
            id: `${pm.entity_id}_y`,
            label: lblY,
            type: "linear",
            unit: "mm",
            min: bY.min,
            max: bY.max,
            value: 0,
            dir: dirY,
            target: g
          });
        }
        if (pZ) {
          const lblZ = getVarName(varIdx++, `${pm.name}.Z`);
          const dirZ = getDir(2, "z", [0, 0, -1]);
          const bZ = getAxisLimit(lblZ) || computeAxisBounds(pY ? pY.obj : (pX ? pX.obj : parent), pZ.obj, dirZ, 120);
          const g = attach(parent, pZ, parentPartName);
          parent = g;
          parentPartName = pZ.name;
          modelControls.push({
            id: `${pm.entity_id}_z`,
            label: lblZ,
            type: "linear",
            unit: "mm",
            min: bZ.min,
            max: bZ.max,
            value: 0,
            dir: dirZ,
            target: g
          });
        }
        if (pTheta) {
          const rotAxis = (pm.md.rotate_axes || [])[0];
          const pivot = new THREE.Vector3(
            rotAxis ? Number(rotAxis.X) || 0 : 0,
            rotAxis ? Number(rotAxis.Y) || 0 : 0,
            rotAxis ? Number(rotAxis.Z) || 0 : 0
          );
          const pivotGroup = new THREE.Group();
          pivotGroup.position.copy(pivot);
          pTheta.obj.position.copy(pivot).negate();
          pivotGroup.add(pTheta.obj);
          pTheta.parentName = parentPartName;
          attached.add(pTheta.name);
          addPivotMarker(pivotGroup, new THREE.Vector3(0, 0, 0));
          parent.add(pivotGroup);

          const rotVar = (pm.md.variables || []).find((v) => v.is_rotate);
          const rotSign = getRotateSign(pm.md.properties);
          const dirTag = rotSign < 0 ? " [CW]" : " [CCW]";
          modelControls.push({
            id: `${pm.entity_id}_r`,
            label: ((rotVar && rotVar.name) || getVarName(varIdx++, `${pm.name}.Theta`)) + dirTag,
            type: "rotate",
            unit: "deg",
            min: -180,
            max: 180,
            value: 0,
            rotSign,
            target: pivotGroup
          });
        }
      } else if (pTable) {
        const lbl0 = getVarName(0, `${pm.name}.Axis`);
        const dir0 = getDir(0, "", [0, 1, 0]);
        const b0 = getAxisLimit(lbl0) || computeAxisBounds(pBase ? pBase.obj : modelRoot, pTable.obj, dir0, 250);
        const g = attach(modelRoot, pTable, pBase ? pBase.name : null);
        modelControls.push({
          id: `${pm.entity_id}_axis0`,
          label: lbl0,
          type: "linear",
          unit: "mm",
          min: b0.min,
          max: b0.max,
          value: 0,
          dir: dir0,
          target: g
        });
      }

      for (const part of partList) {
        if (!attached.has(part.name)) {
          modelRoot.add(part.obj);
          attached.add(part.name);
        }
      }

      state.models.push({
        id: pm.entity_id || `model_${mi}`,
        name: pm.name,
        mechaType: pm.md.mecha_type || "Unknown",
        rootGroup: modelRoot,
        basePose: { ...basePose },
        currentPose: { ...basePose },
        parts: partList,
        controls: modelControls
      });
      state.controls.push(...modelControls);
    }

    for (let pi = 0; pi < parsedArchive.primitives.length; pi++) {
      const prim = parsedArchive.primitives[pi];
      const gInfo = prim.geom || { width: 30, depth: 30, height: 30, radius: 12, visible: true };
      if (prim.type.toLowerCase() === "caddata" && gInfo.objBytes) {
        showLoading(`Parsing CadData (${pi + 1}/${parsedArchive.primitives.length})`, prim.name, 93);
        await new Promise((r) => setTimeout(r, 0));
        const mtlMap = gInfo.mtlBytes ? parseMtlBytes(gInfo.mtlBytes) : null;
        const parsed = await buildObjGroupAsync(gInfo.objBytes, mtlMap, 0x94a3b8);
        state.totalTris += parsed.triCount;
        state.totalVerts += parsed.vertCount;

        const outerGroup = new THREE.Group();
        const drawGroup = new THREE.Group();
        drawGroup.add(parsed.group);
        if (gInfo.drawTransform) applyTransform3DToObject(drawGroup, gInfo.drawTransform);
        outerGroup.add(drawGroup);
        if (gInfo.offsetTransform) applyTransform3DToObject(outerGroup, gInfo.offsetTransform);
        else if (gInfo.local_position) applyPoseToObject(outerGroup, gInfo.local_position);
        outerGroup.visible = gInfo.visible !== false;
        contentRoot.add(outerGroup);
        state.primitives.push({
          id: prim.entity_id,
          name: `CadData: ${prim.name} (${parsed.triCount.toLocaleString()} △)`,
          type: prim.type,
          obj: outerGroup
        });
        continue;
      }

      let geo;
      if (prim.type.toLowerCase().includes("cylinder")) {
        const h = gInfo.height || 20;
        geo = new THREE.CylinderGeometry(gInfo.radius || 12, gInfo.radius || 12, h, 28);
        geo.rotateX(Math.PI / 2);
        geo.translate(0, 0, h / 2);
      } else {
        const h = gInfo.height || 30;
        geo = new THREE.BoxGeometry(gInfo.width || 30, gInfo.depth || 30, h);
        geo.translate(0, 0, h / 2);
      }
      const matColor = gInfo.argb
        ? new THREE.Color(gInfo.argb.r, gInfo.argb.g, gInfo.argb.b)
        : new THREE.Color(0x10b981);
      const matOpacity = gInfo.argb ? gInfo.argb.opacity : 1.0;
      const mesh = new THREE.Mesh(
        geo,
        new THREE.MeshStandardMaterial({
          color: matColor,
          metalness: 0.18,
          roughness: 0.48,
          transparent: matOpacity < 0.99,
          opacity: matOpacity
        })
      );
      if (gInfo.offsetTransform) applyTransform3DToObject(mesh, gInfo.offsetTransform);
      else if (gInfo.local_position) applyPoseToObject(mesh, gInfo.local_position);
      mesh.visible = gInfo.visible !== false;
      contentRoot.add(mesh);
      state.primitives.push({
        id: prim.entity_id,
        name: `${prim.type}: ${prim.name}`,
        type: prim.type,
        obj: mesh
      });
    }

    applyWireframe(state.wireframe);
    document.getElementById("projectSubtitle").textContent =
      `${displayName} · ${state.models.length} model(s), ${state.controls.length} control(s)`;
    rebuildCollisionBodies();
    refreshUI();
    runCollisionCheck();
    fitCameraToObject(contentRoot);
    hideLoading();
    showToast(`Loaded ${displayName} (${state.totalTris.toLocaleString()} tris)`, "ok");
  } catch (err) {
    hideLoading();
    showToast("Failed to load archive: " + (err && err.message ? err.message : String(err)), "err");
  }
}

function refreshUI() {
  document.getElementById("statsBadge").textContent = `${state.totalTris.toLocaleString()} tris`;

  const controlsEl = document.getElementById("controlsList");
  controlsEl.innerHTML = "";
  if (state.controls.length === 0) {
    controlsEl.innerHTML = `<div class="card" style="font-size:12px;color:#94a3b8;">No movable axes or I/O variables detected in this archive.</div>`;
  } else {
    state.controls.forEach((ctrl) => {
      const card = document.createElement("div");
      card.className = "card";
      if (ctrl.type === "bool_stroke") {
        card.innerHTML = `
          <div class="section-row" style="font-size:12px;">
            <span class="truncate">${ctrl.label}</span>
            <span id="val_${ctrl.id}" class="mono" style="color:#7dd3fc;">${ctrl.value.toFixed(1)} mm</span>
          </div>
          <div class="grid-2">
            <button type="button" data-action="retract" class="btn btn-sm">Pull (0 mm)</button>
            <button type="button" data-action="extend" class="btn btn-sm btn-primary">Push (${ctrl.max} mm)</button>
          </div>
        `;
        card.querySelector('[data-action="retract"]').addEventListener("click", () => {
          state.motionPlaying = false;
          setMotionPlayButton();
          ctrl.targetValue = 0;
        });
        card.querySelector('[data-action="extend"]').addEventListener("click", () => {
          state.motionPlaying = false;
          setMotionPlayButton();
          ctrl.targetValue = ctrl.max;
        });
      } else {
        const badge = ctrl.type === "rotate"
          ? `<span class="badge-rot mono">ROT</span>`
          : `<span class="badge-lin mono">LIN</span>`;
        card.innerHTML = `
          <div class="section-row" style="font-size:12px;">
            <div style="display:flex;align-items:center;gap:6px;min-width:0;">${badge}<span class="truncate">${ctrl.label}</span></div>
            <span id="val_${ctrl.id}" class="mono" style="color:#7dd3fc;flex-shrink:0;">${ctrl.value.toFixed(1)} ${ctrl.unit}</span>
          </div>
          <input id="rng_${ctrl.id}" type="range" min="${ctrl.min}" max="${ctrl.max}" step="0.5" value="${ctrl.value}" />
          <div class="range-scale mono">
            <span>${ctrl.min}</span><span>${Math.round((ctrl.min + ctrl.max) / 2)}</span><span>${ctrl.max} ${ctrl.unit}</span>
          </div>
        `;
        const rng = card.querySelector("input");
        rng.addEventListener("input", () => {
          state.motionPlaying = false;
          setMotionPlayButton();
          const v = parseFloat(rng.value) || 0;
          applyControlValue(ctrl, v);
          state.collisionDirty = true;
          const lbl = document.getElementById("val_" + ctrl.id);
          if (lbl) lbl.textContent = `${v.toFixed(1)} ${ctrl.unit}`;
        });
      }
      controlsEl.appendChild(card);
    });
  }

  document.getElementById("metaSummary").innerHTML = `
    <div>File: <span style="color:#f1f5f9;">${state.projectName}</span></div>
    <div>Models: <span style="color:#7dd3fc;">${state.models.length}</span> · Primitives: <span style="color:#6ee7b7;">${state.primitives.length}</span></div>
    <div>CAD entries: ${state.cadCount} · .hulobj: ${state.hasHulobj ? `yes (${state.hullCount})` : "no"}</div>
    <div>ShapeScripts: ${state.shapeScripts} · Tris: ${state.totalTris.toLocaleString()}</div>
  `;

  const treeEl = document.getElementById("sceneTree");
  treeEl.innerHTML = "";
  state.models.forEach((m) => {
    const box = document.createElement("div");
    box.className = "card";
    const hdr = document.createElement("label");
    hdr.className = "section-row";
    hdr.style.fontSize = "12px";
    hdr.style.cursor = "pointer";
    hdr.innerHTML = `<span style="display:flex;align-items:center;gap:6px;min-width:0;"><input type="checkbox" checked /><strong class="truncate">${m.name}</strong></span><span class="mono" style="font-size:10px;color:#38bdf8;">${m.mechaType}</span>`;
    hdr.querySelector("input").addEventListener("change", (e) => { m.rootGroup.visible = e.target.checked; state.collisionDirty = true; });
    box.appendChild(hdr);

    m.parts.forEach((p) => {
      const row = document.createElement("label");
      row.className = "section-row";
      row.style.paddingLeft = "14px";
      row.style.fontSize = "11px";
      row.style.color = "#cbd5e1";
      row.style.cursor = "pointer";
      row.innerHTML = `<span style="display:flex;align-items:center;gap:6px;" class="truncate"><input type="checkbox" checked />${p.name}</span><span class="mono" style="font-size:10px;color:#64748b;">${p.tris.toLocaleString()} △</span>`;
      row.querySelector("input").addEventListener("change", (e) => { p.obj.visible = e.target.checked; state.collisionDirty = true; });
      box.appendChild(row);
    });
    treeEl.appendChild(box);
  });

  if (state.primitives.length > 0) {
    const pBox = document.createElement("div");
    pBox.className = "card";
    pBox.innerHTML = `<div style="font-size:11px;font-weight:600;color:#6ee7b7;">AppMgr3D Primitives / CadData</div>`;
    state.primitives.forEach((pr) => {
      const row = document.createElement("label");
      row.style.display = "flex";
      row.style.alignItems = "center";
      row.style.gap = "6px";
      row.style.fontSize = "11px";
      row.style.cursor = "pointer";
      row.innerHTML = `<input type="checkbox" checked /> <span class="truncate">${pr.name}</span>`;
      row.querySelector("input").addEventListener("change", (e) => { pr.obj.visible = e.target.checked; state.collisionDirty = true; });
      pBox.appendChild(row);
    });
    treeEl.appendChild(pBox);
  }

  const sel = document.getElementById("eulerModelSelect");
  sel.innerHTML = "";
  state.models.forEach((m, idx) => {
    const opt = document.createElement("option");
    opt.value = String(idx);
    opt.textContent = `${m.name} (${m.mechaType})`;
    sel.appendChild(opt);
  });
  state.selectedModelIdx = 0;
  simHud.loadControls(state.controls);
  renderSimAxesUI();
  updateMotionModeUI();
  renderEulerLab();
}

function updateEulerReadout(m) {
  const q = zyzEulerDegToQuaternion(m.currentPose.Yaw, m.currentPose.Pitch, m.currentPose.Roll);
  document.getElementById("quatReadout").textContent =
    `${q.x.toFixed(4)}, ${q.y.toFixed(4)}, ${q.z.toFixed(4)}, ${q.w.toFixed(4)}`;
  const vx = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
  const vy = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
  const vz = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
  const fmt = (v) => `(${v.x.toFixed(2)}, ${v.y.toFixed(2)}, ${v.z.toFixed(2)})`;
  document.getElementById("basisReadout").textContent =
    `+X' → ${fmt(vx)}\n+Y' → ${fmt(vy)}\n+Z' → ${fmt(vz)}`;
}

function renderEulerLab() {
  const m = state.models[state.selectedModelIdx];
  const container = document.getElementById("eulerSliders");
  container.innerHTML = "";
  if (!m) {
    document.getElementById("quatReadout").textContent = "No model loaded";
    document.getElementById("basisReadout").textContent = "";
    return;
  }

  const fields = [
    { key: "X", min: -1000, max: 1000, unit: "mm" },
    { key: "Y", min: -1000, max: 1000, unit: "mm" },
    { key: "Z", min: -500, max: 500, unit: "mm" },
    { key: "Yaw", min: -180, max: 180, unit: "°" },
    { key: "Pitch", min: 0, max: 180, unit: "°" },
    { key: "Roll", min: -180, max: 180, unit: "°" }
  ];

  fields.forEach((f) => {
    const val = m.currentPose[f.key] || 0;
    const row = document.createElement("div");
    row.innerHTML = `
      <div class="section-row" style="font-size:11px;">
        <span>${f.key}</span>
        <span id="eul_val_${f.key}" class="mono" style="color:#7dd3fc;">${val.toFixed(1)}${f.unit}</span>
      </div>
      <input id="eul_rng_${f.key}" type="range" min="${f.min}" max="${f.max}" step="1" value="${Math.max(f.min, Math.min(f.max, val))}" />
    `;
    const rng = row.querySelector("input");
    rng.addEventListener("input", () => {
      m.currentPose[f.key] = parseFloat(rng.value) || 0;
      applyPoseToObject(m.rootGroup, m.currentPose);
      state.collisionDirty = true;
      document.getElementById("eul_val_" + f.key).textContent = `${m.currentPose[f.key].toFixed(1)}${f.unit}`;
      updateEulerReadout(m);
    });
    container.appendChild(row);
  });
  updateEulerReadout(m);
}

// Event bindings
document.getElementById("fileInput").addEventListener("change", (e) => {
  const file = e.target.files && e.target.files[0];
  if (file) loadSmc2File(file);
  e.target.value = "";
});

document.getElementById("traceFileInput").addEventListener("change", async (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  const status = document.getElementById("traceStatus");
  try {
    const text = await file.text();
    const trace = parseMotionTrace(text);
    const mechanismNames = [...new Set(state.controls.flatMap(controlAliases))];
    const mappings = mapTraceChannelsToMechanisms(trace.channels, mechanismNames);
    const matchedMappings = Object.fromEntries(
      Object.entries(mappings).filter(([, mechanismName]) => findControlForMechanism(mechanismName))
    );
    state.motionTrace = trace;
    state.motionMappings = matchedMappings;
    state.motionPlaying = false;
    state.motionCurrentMs = trace.startMs;
    ["btnTracePlay", "btnTraceReset", "traceTimeline"].forEach((id) => {
      document.getElementById(id).disabled = false;
    });
    const timeline = document.getElementById("traceTimeline");
    timeline.min = "0";
    timeline.max = String(Math.max(0, trace.durationMs));
    timeline.value = "0";
    status.textContent = `${file.name} · ${(trace.durationMs / 1000).toFixed(2)} s · ${Object.keys(matchedMappings).length}/${trace.channels.length} channels matched`;
    status.classList.remove("error");
    setMotionPlayButton();
    applyMotionFrame(trace.startMs);
  } catch (error) {
    resetMotionTrace();
    status.textContent = error instanceof Error ? error.message : String(error);
    status.classList.add("error");
  } finally {
    e.target.value = "";
  }
});

document.getElementById("btnTracePlay").addEventListener("click", () => {
  if (!state.motionTrace) return;
  simHud.setMode("replay");
  if (state.motionCurrentMs >= state.motionTrace.endMs && !document.getElementById("chkTraceLoop").checked) {
    state.motionCurrentMs = state.motionTrace.startMs;
  }
  state.motionPlaying = !state.motionPlaying;
  setMotionPlayButton();
});

document.getElementById("btnTraceReset").addEventListener("click", () => {
  if (!state.motionTrace) return;
  seekMotionTrace(0);
  updateMotionReadout();
});

document.getElementById("chkTraceLoop").addEventListener("change", () => {});
document.getElementById("traceSpeed").addEventListener("change", (e) => {
  state.motionSpeed = Number(e.target.value) || 1;
});
document.getElementById("traceTimeline").addEventListener("input", (e) => {
  seekMotionTrace(Number(e.target.value) || 0);
});

document.getElementById("btnTelemetryConnect").addEventListener("click", () => {
  const status = document.getElementById("telemetryStatus");
  if (state.telemetryClient && ["connected", "connecting"].includes(status.dataset.state)) {
    state.telemetryClient.disconnect();
    status.dataset.state = "disconnected";
    updateTelemetryStatus("disconnected");
    return;
  }
  simHud.setMode("live");
  const url = document.getElementById("telemetryUrl").value;
  state.telemetryClient = createTelemetryClient({
    url,
    onFrame: applyLiveTelemetryFrame,
    onStatus: (nextStatus, detail) => {
      status.dataset.state = nextStatus;
      updateTelemetryStatus(nextStatus, detail);
    }
  });
  state.telemetryClient.connect();
});

// Motion HUD mode switchers and Simulate mode controls
document.getElementById("btnModeSimulate").addEventListener("click", () => simHud.setMode("simulate"));
document.getElementById("btnModeReplay").addEventListener("click", () => simHud.setMode("replay"));
document.getElementById("btnModeLive").addEventListener("click", () => simHud.setMode("live"));

document.getElementById("btnSimRecord").addEventListener("click", () => {
  if (simRecorder.isRecording) {
    stopSimRecording();
    return;
  }
  if (simHud.getMode() !== "simulate") simHud.setMode("simulate");
  simRecorder.clear();
  simRecordTimeSec = 0;
  simRecorder.start();
  simRecorder.recordFrame(0, simHud.getState().axes, { force: true });
  updateSimRecordUI();
});

document.getElementById("btnSimExportCsv").addEventListener("click", () => {
  if (simRecorder.frameCount === 0) return;
  downloadSimTraceFile("smc2_sim_trace.csv", simRecorder.toCsv(), "text/csv;charset=utf-8");
});

document.getElementById("btnSimExportJson").addEventListener("click", () => {
  if (simRecorder.frameCount === 0) return;
  downloadSimTraceFile("smc2_sim_trace.json", simRecorder.toJson(), "application/json;charset=utf-8");
});

document.getElementById("btnSimStopAll").addEventListener("click", () => {
  releaseActiveJog();
  simHud.stopAll();
  updateSimCollisionUI();
});

document.getElementById("btnSimDemoCycle").addEventListener("click", () => {
  if (simHud.getMode() !== "simulate") simHud.setMode("simulate");
  const started = simHud.toggleDemoCycle();
  if (!started && simHud.getState().collided) {
    showToast("Clear collision before starting Demo Cycle", "warn");
  }
  updateSimCollisionUI();
});

document.getElementById("btnSimReset").addEventListener("click", () => {
  releaseActiveJog();
  simHud.clearCollisionAndReset({ resetPositions: true });
  state.collisionDirty = true;
  updateSimCollisionUI();
});

document.getElementById("btnSimClearCollision").addEventListener("click", () => {
  releaseActiveJog();
  simHud.clearCollisionAndReset({ resetPositions: true });
  collisionManager.clearHighlights();
  state.lastCollisions = [];
  state.collisionDirty = true;
  renderCollisionUI([]);
  updateSimCollisionUI();
});

document.getElementById("chkSimStopOnCollision").addEventListener("change", (e) => {
  simHud.setStopOnCollision(e.target.checked);
});

window.addEventListener("blur", releaseActiveJog);
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && simHud.getMode() === "simulate") {
    releaseActiveJog();
    simHud.stopAll();
    updateSimCollisionUI();
  }
});

const dropZone = document.getElementById("dropZone");
dropZone.addEventListener("dragover", (e) => { e.preventDefault(); dropZone.classList.add("drop-active"); });
dropZone.addEventListener("dragleave", () => dropZone.classList.remove("drop-active"));
dropZone.addEventListener("drop", (e) => {
  e.preventDefault();
  dropZone.classList.remove("drop-active");
  const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
  if (file) loadSmc2File(file);
});

document.getElementById("btnLoadDemo").addEventListener("click", loadSyntheticDemo);
const setCam = (theta, phi) => { orbit.theta = theta; orbit.phi = phi; updateCamera(); };
document.getElementById("camIso").addEventListener("click", () => setCam(-Math.PI * 0.28, Math.PI * 0.34));
document.getElementById("camTop").addEventListener("click", () => setCam(-Math.PI / 2, 0.04));
document.getElementById("camFront").addEventListener("click", () => setCam(-Math.PI / 2, Math.PI / 2));
document.getElementById("camSide").addEventListener("click", () => setCam(0, Math.PI / 2));
document.getElementById("camFit").addEventListener("click", () => fitCameraToObject(contentRoot));
document.getElementById("btnTogglePanel").addEventListener("click", () => {
  document.getElementById("inspectorPanel").classList.toggle("hidden");
  setTimeout(resizeRenderer, 20);
});

const tabs = [
  { btn: "tabControls", pane: "paneControls" },
  { btn: "tabScene", pane: "paneScene" },
  { btn: "tabEuler", pane: "paneEuler" }
];
tabs.forEach((t) => {
  document.getElementById(t.btn).addEventListener("click", () => {
    tabs.forEach((o) => {
      const active = o.btn === t.btn;
      document.getElementById(o.btn).classList.toggle("active", active);
      document.getElementById(o.pane).classList.toggle("hidden", !active);
    });
  });
});

document.getElementById("btnResetAxes").addEventListener("click", () => {
  state.sweepActive = false;
  state.sweepTime = 0;
  document.getElementById("btnDemoSweep").textContent = "Play Sweep";
  state.controls.forEach((c) => {
    if (c.type === "bool_stroke") c.targetValue = 0;
    applyControlValue(c, 0);
    const rng = document.getElementById("rng_" + c.id);
    if (rng) rng.value = "0";
    const lbl = document.getElementById("val_" + c.id);
    if (lbl) lbl.textContent = `0.0 ${c.unit}`;
  });
  state.collisionDirty = true;
});

document.getElementById("btnDemoSweep").addEventListener("click", () => {
  state.sweepActive = !state.sweepActive;
  if (state.sweepActive) state.sweepTime = 0;
  document.getElementById("btnDemoSweep").textContent = state.sweepActive ? "Stop Sweep" : "Play Sweep";
});

document.getElementById("chkGrid").addEventListener("change", (e) => { gridHelper.visible = e.target.checked; });
document.getElementById("chkAxes").addEventListener("change", (e) => { worldAxes.visible = e.target.checked; });
document.getElementById("chkPivots").addEventListener("change", (e) => {
  contentRoot.traverse((n) => { if (n.userData && n.userData.isPivotHelper) n.visible = e.target.checked; });
});
document.getElementById("chkWireframe").addEventListener("change", (e) => applyWireframe(e.target.checked));
document.getElementById("chkCollision").addEventListener("change", (e) => {
  state.collisionEnabled = e.target.checked;
  state.collisionDirty = true;
});
document.getElementById("chkStopOnCollision").addEventListener("change", (e) => {
  state.stopOnCollision = e.target.checked;
});
document.getElementById("chkIgnoreAdjacent").addEventListener("change", (e) => {
  state.ignoreAdjacent = e.target.checked;
  state.collisionDirty = true;
});
document.getElementById("chkIgnoreSameModel").addEventListener("change", (e) => {
  state.ignoreSameModel = e.target.checked;
  state.collisionDirty = true;
});
document.getElementById("chkUseHulls").addEventListener("change", (e) => {
  state.useHullProxy = e.target.checked;
  rebuildCollisionBodies();
});
document.getElementById("chkHulls").addEventListener("change", (e) => {
  state.showHulls = e.target.checked;
  contentRoot.traverse((n) => {
    if (n.userData && n.userData.isHullHelper) n.visible = state.showHulls;
  });
});

document.getElementById("eulerModelSelect").addEventListener("change", (e) => {
  state.selectedModelIdx = parseInt(e.target.value, 10) || 0;
  renderEulerLab();
});

const setEulerPreset = (yaw, pitch, roll) => {
  const m = state.models[state.selectedModelIdx];
  if (!m) return;
  m.currentPose.Yaw = yaw;
  m.currentPose.Pitch = pitch;
  m.currentPose.Roll = roll;
  applyPoseToObject(m.rootGroup, m.currentPose);
  state.collisionDirty = true;
  renderEulerLab();
};
document.getElementById("presetZero").addEventListener("click", () => setEulerPreset(0, 0, 0));
document.getElementById("presetCkd").addEventListener("click", () => setEulerPreset(-90, 90, 90));
document.getElementById("presetRotZ").addEventListener("click", () => setEulerPreset(90, 0, 0));
document.getElementById("presetRestorePose").addEventListener("click", () => {
  const m = state.models[state.selectedModelIdx];
  if (!m) return;
  m.currentPose = { ...m.basePose };
  applyPoseToObject(m.rootGroup, m.currentPose);
  state.collisionDirty = true;
  renderEulerLab();
});

let lastTs = performance.now();
function animate(ts) {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, (ts - lastTs) / 1000);
  lastTs = ts;

  if (simHud.getMode() === "simulate") {
    const simSnapshot = simHud.step(dt);
    if (simRecorder.isRecording && simSnapshot) {
      simRecordTimeSec += dt;
      const recorded = simRecorder.recordFrame(simRecordTimeSec, simSnapshot);
      if (recorded || !simRecorder.isRecording) updateSimRecordUI();
      if (!simRecorder.isRecording) {
        showToast(`Simulation recording stopped at ${simRecorder.maxFrames} frame cap`, "warn");
      }
    }
  } else {
    for (const c of state.controls) {
      if (c.type === "bool_stroke" && typeof c.targetValue === "number") {
        const diff = c.targetValue - c.value;
        if (Math.abs(diff) > 0.1) {
          const next = c.value + Math.sign(diff) * Math.min(Math.abs(diff), c.max * 2.2 * dt);
          applyControlValue(c, next);
          state.collisionDirty = true;
          const lbl = document.getElementById("val_" + c.id);
          if (lbl) lbl.textContent = `${next.toFixed(1)} ${c.unit}`;
        }
      }
    }
  }

  if (state.sweepActive && state.controls.length > 0) {
    state.sweepTime += dt;
    state.controls.forEach((c, idx) => {
      const speed = 0.8 + idx * 0.22;
      if (c.type === "bool_stroke") {
        c.targetValue = Math.sin(state.sweepTime * 1.2) > 0 ? c.max : 0;
        return;
      }
      let val = 0;
      if (c.min >= 0) {
        val = c.max * 0.85 * 0.5 * (1 - Math.cos(state.sweepTime * speed));
      } else if (c.max <= 0) {
        val = c.min * 0.85 * 0.5 * (1 - Math.cos(state.sweepTime * speed));
      } else {
        const s = Math.sin(state.sweepTime * speed);
        val = s >= 0 ? s * c.max * 0.85 : s * -c.min * 0.85;
      }
      applyControlValue(c, val);
      const rng = document.getElementById("rng_" + c.id);
      if (rng) rng.value = String(val);
      const lbl = document.getElementById("val_" + c.id);
      if (lbl) lbl.textContent = `${val.toFixed(1)} ${c.unit}`;
    });
    state.collisionDirty = true;
  }

  if (state.motionPlaying && state.motionTrace) {
    const trace = state.motionTrace;
    const nextMs = state.motionCurrentMs + dt * 1000 * state.motionSpeed;
    if (nextMs >= trace.endMs) {
      if (document.getElementById("chkTraceLoop").checked) {
        const span = trace.durationMs;
        const wrapped = span > 0 ? ((nextMs - trace.startMs) % span) : 0;
        applyMotionFrame(trace.startMs + wrapped);
      } else {
        applyMotionFrame(trace.endMs);
        state.motionPlaying = false;
        setMotionPlayButton();
      }
    } else {
      applyMotionFrame(nextMs);
    }
  }

  if (state.collisionDirty) {
    runCollisionCheck();
  }

  renderer.render(scene, camera);
}

resizeRenderer();
loadSyntheticDemo();
requestAnimationFrame(animate);

function normalizedAxisName(name) {
  return String(name || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function axisNameMatches(candidate, axisName) {
  const candidateText = String(candidate || "");
  const expected = String(axisName || "");
  return (
    candidateText.toLowerCase() === expected.toLowerCase() ||
    normalizedAxisName(candidateText) === normalizedAxisName(expected)
  );
}

function focusEmbeddedAxis(axisName) {
  for (const control of state.controls) {
    if (controlAliases(control).some((candidate) => axisNameMatches(candidate, axisName))) {
      if (control.target) fitCameraToObject(control.target);
      return true;
    }
  }

  for (let modelIndex = 0; modelIndex < state.models.length; modelIndex++) {
    const model = state.models[modelIndex];
    for (const part of model.parts || []) {
      if (axisNameMatches(part.name, axisName) && part.obj) {
        fitCameraToObject(part.obj);
        state.selectedModelIdx = modelIndex;
        return true;
      }
    }
    if (axisNameMatches(model.name, axisName) && model.rootGroup) {
      fitCameraToObject(model.rootGroup);
      state.selectedModelIdx = modelIndex;
      return true;
    }
  }

  return false;
}

embedBridge = attachEmbedBridge({
  targetWindow: window,
  onLoadBuffer: async (buffer, filename) => {
    const bytes = buffer instanceof Uint8Array ? buffer.slice() : new Uint8Array(buffer);
    let embeddedFile;
    if (typeof File !== "undefined") {
      embeddedFile = new File([bytes], filename, { type: "application/octet-stream" });
    } else {
      const copiedBytes = bytes.slice();
      embeddedFile = {
        name: filename,
        arrayBuffer: async () => copiedBytes.buffer.slice(
          copiedBytes.byteOffset,
          copiedBytes.byteOffset + copiedBytes.byteLength
        )
      };
    }
    await loadSmc2File(embeddedFile);
  },
  onFocusAxis: (axisName) => focusEmbeddedAxis(axisName),
  onSimFrame: (frame) => applyEmbeddedSimFrame(frame)
});

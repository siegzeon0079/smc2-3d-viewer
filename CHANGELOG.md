# Changelog

All notable changes to `smc2-3d-viewer` are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added
- **Simulated Trace Recording & Export (V5.3):** Added `src/sim_trace_recorder.js` (`SimTraceRecorder`) and wired Record / Stop / Export CSV / Export JSON controls into the Simulate HUD with interval throttling, forced boundary/collision-halt capture, max-frame cap, Blob URL revocation, and Motion Replay (`parseMotionTrace`) round-trip compatibility.
- **Bi-Directional `postMessage` Simulation Bridge (V5.2):** Extended `src/embed_bridge.js`, `src/sim_hud_controller.js`, and `src/viewer.js` with origin-validated `sim_frame` input (finite numeric sanitization, prototype-key blocking, axis `[min, max]` clamping, and automatic driver handoff from Replay/Demo/Simulate/Live WS) and `sim_feedback` output carrying BVH collision hits plus tolerance-based `atMinLimit`/`atMaxLimit`/`atHome` flags.
- **Offline Kinematic Simulate Mode (V5.1):** Added a built-in offline **Simulate** mode in the Motion HUD powered by `src/kinematic_simulator.js` and `src/sim_hud_controller.js`, featuring discrete-time braking ramps, per-axis target/jog/home controls, `STOP ALL` / `Escape` hotkey, Auto Demo Cycle, and a BVH collision-halt interlock with Clear Collision / Reset.

### Documentation
- **ISA-101.01 `design_guidelines.md` & Bilingual Parity:** Synced `docs/design_guidelines.md` across all 17 post-`v0.4.2` updates (Compact layout + 3-way parity, typography/toggle/KPI specs, Block Explorer, Viewer Pane Header Bar, Text Code Visualizer, SFC 1:1 scale & `Copy PNG`, Section 3e Data Tables & badges, Section 3f export panels, Section 3g Hardware Inventory, and `v0.10.0` outer shell dropdowns), added `README.es.md`, and documented the SemVer 2.0.0 versioning policy.

## [0.4.2] - 2026-12-25

### Added
- **Iframe / `open-smc2` Embed Bridge (V4.6):** Added origin-validated `postMessage` support in `src/embed_bridge.js` for `smc2ViewerReady`, `loadSmc2Buffer`, and `focusAxis`, plus integration in `src/viewer.js` for buffer loading and axis/mesh camera focus.
- **Embed Bridge Tests:** Added 7 Vitest tests covering origin allowlisting, embedded ready emission, `ArrayBuffer`/`Uint8Array` loading, axis focus replies, untrusted-origin rejection, and listener cleanup.

## [0.4.1] - 2026-12-24

### Fixed
- Reset the Motion Replay playback-speed select with the replay HUD state and clear the trace file input after loading or errors so the same CSV/JSON filename can be re-selected after editing.

## [0.4.0] - 2026-12-24

### Added
- **Opt-In Local WebSocket Telemetry (V4.3):** Added a pure, testable localhost-only `ws://` telemetry client with explicit connect/disconnect controls and live mechanism-frame application, while preserving offline/no-network behavior by default.
- **Motion Replay HUD & Trace Loader (V4.2):** Added a collapsible viewer Motion Replay panel for CSV/JSON trace loading, channel/mechanism matching, play/pause/reset, looping, playback speed, timeline scrubbing, and animation-frame replay synchronized with existing mechanism controls.
- **CSV/JSON Motion Trace Parser & Interpolation Engine (V4.1):** Added `src/motion_trace.js`, a pure zero-DOM/zero-Three.js motion trace parser for CSV and JSON traces with normalized millisecond timelines, linear interpolation/clamping, and token-safe channel-to-mechanism mapping for the Wave 4 playback HUD and SoftHMI telemetry bridge.

## [0.3.0] - 2026-12-22

### Added
- **Passive 4-Bar `Hinge` Linkage Solver (`src/smc2_parser.js`, `src/kinematics.js`, `src/viewer.js`):** Parsed passive `MechanicsJointItem` (`JointType: Hinge`) constraints and added `solveFourBarLinkage()` with rest-pose 2D cross-product assembly branch locking so parallel-jaw grippers translate fingers cleanly across `[-42°, +42°]` without crossed-branch flips.
- **`Ignore Same-Model` Collision Filter (`index.html`, `src/collision.js`, `src/viewer.js`):** Added an `Ignore Same-Model` toggle in the Collision panel to suppress intra-model bolted/hinged part hits while keeping model-vs-model and workpiece collisions active.

### Fixed
- **`CustomMechanics` `RotationAxis` Pivots & Axes (`src/smc2_parser.js`, `src/viewer.js`):** Resolved `RotationAxis` pivots as `partBBoxCenter + RotateCenterPosition.Offset` and used `RotateCenterPosition`'s `ZAxis = XAxis × YAxis` so opposing symmetric arms close in-plane around their hub pins.
- **Pivot-Ring Wireframe Isolation (`src/viewer.js`):** Tagged child `RingGeometry` helper meshes with `userData.isPivotHelper` so Wireframe mode no longer wireframes pivot rings.

### Added
- **GitHub Pages Auto-Deploy (`.github/workflows/pages.yml`, `README.md`):** Added a GitHub Actions workflow to lint, test, build `dist/index.html`, and deploy to GitHub Pages on pushes to `main` (plus `workflow_dispatch`), and linked the live demo in `README.md`.
- **`CustomMechanics` Motion Axes & `<PartsOffset>` (`src/smc2_parser.js`, `src/kinematics.js`, `src/viewer.js`):** Extended `parseCustomMechanicsXml()` to parse per-part `<PartsOffset>`, `MechanicsMovableDirectionModel` (`LinearAxis` / `RotationAxis`, `DirectionVector`, `RotateCenterPosition`), `MovableMotionPart*` I/O names and waypoint ranges, and `MechanicsJointItemCount`.
- **Synchronized Multi-Target Controls (`src/kinematics.js`, `src/viewer.js`):** Extended `applyControlValue()` to support synchronized `targets[]` arrays and arbitrary `rotAxis` quaternion rotations; viewer groups `CustomMechanics` axes sharing a `StartIoName`, type, and `[min, max]` range into a single synchronized slider (e.g., dual-jaw grippers).
- **`.hulobj` Convex-Hull Decoder (`src/hulobj_parser.js`):** Clean-room binary Protocol Buffers parser decoding `f1 -> f1 -> f10 -> repeated f1 (HullMesh)` with proto3 default-zero omission, plus `buildHulobjGroup()` for wireframe hull visualization.
- **Hull Proxy Collision (`src/collision.js`, `src/viewer.js`, `index.html`):** Support for toggling `.hulobj` convex-hull wireframe visibility and running pairwise BVH collision checks against decoded hull proxies when available.
- **Inline Blob Web Worker `.obj` Parser (`src/obj_worker.js`):** Off-main-thread Wavefront `.obj` scanning using a pooled inline Blob Web Worker (compatible with single-file `file://` builds) with transferable `Float32Array` buffers and clean synchronous fallback in Node/Vitest or for small payloads.
- **`CustomMechanics` & `.FileDetails/` Support (`src/smc2_parser.js`, `src/viewer.js`):** Added `parseCustomMechanicsXml()` and `.FileDetails/` CAD asset discovery so `CustomMechanics` `.smc2` packages load their `.obj`/`.mtl`/`.hulobj` meshes, apply SOAP `<Offset>` transforms, and display clean `<ItemKey>` part names.
- **Pairwise BVH Collision Detection (`src/collision.js`):** Broadphase world-space `Box3` overlap pruning followed by lazy `MeshBVH` triangle-level geometric interference detection across scene bodies.
- **Collision Highlighting & Controls (`index.html`, `src/viewer.js`, `src/style.css`):** Non-destructive red emissive highlighting on colliding meshes, HUD alert pill, ignore-adjacent-links filter, and Stop Sweep on Collision toggle.
- **Batch Smoke-Test CLI & Synthetic Unit Tests (`scripts/batch_smoke_test.mjs`, `tests/`):** Read-only directory runner printing a Markdown summary table (`Models`, `Prims`, `Controls`, `OBJs`, `Tris`, `Hulls`, `Time`, `Status`), plus synthetic Vitest suites for `collision`, `hulobj_parser`, `obj_worker`, `CustomMechanics`, and multi-target `kinematics`.

### Fixed
- **Rising-Edge `Stop Sweep` (`src/viewer.js`, `d61005d`):** Triggered auto-stop only on rising-edge collision transitions (`hits.length > 0 && prevCount === 0`) so grippers starting closed at `0.0 mm` sweep open cleanly without pausing on frame 1.

## [0.1.0] - 2026-12-22

### Added
- **Kinematics & Coordinate Frame (`src/kinematics.js`):** Right-handed Z-up (mm) frame matching `W618` conventions, intrinsic `Z-Y-Z` Euler transforms (`Rz(yaw) * Ry(pitch) * Rz(roll)`), `SelectedArrowType` (`0..5`) axis vector mapping, `Cw` / `Ccw` rotation sign resolution, and bottom-face `+Z` origin helpers for primitive shapes.
- **Zero-Allocation `.obj` / `.mtl` Scanner (`src/obj_scanner.js`):** `Uint8Array`-based parser producing `Float32Array` position and normal buffers grouped by material without intermediate string allocations.
- **Client-Side `.smc2` / `.zip` Parser (`src/smc2_parser.js`):** In-browser `fflate` decompression supporting direct `.smc2` archives and single/multi-`.smc2` `.zip` bundles, `.oem` entity graph resolution, nested `<ModelData>` (`<DependingData>` / `<MechanicalData>`), `AppMgr3D` SOAP XML (`Box`, `Cylinder`, `CadData`, `<Transform3D>`, `.NET` ARGB colors), English-first property lookup with Japanese fallback, and orphaned `CAD/<guid>/` filtering.
- **Three.js Z-Up Viewport & Portable Build (`index.html`, `src/viewer.js`, `src/style.css`, `vite.config.js`):** Interactive CAD orbit/pan/zoom viewport, Scene tree, Axes & I/O sliders with geometry-aware travel bounds, Z-Y-Z Euler Lab, synthetic default demo scene, and offline single-file `dist/index.html` bundling via `vite-plugin-singlefile`.
- **Synthetic Test Suite (`tests/`):** 100% synthetic Vitest unit tests (`kinematics.test.js`, `obj_scanner.test.js`, `smc2_parser.test.js`) with zero vendor assets.
- **CI & Documentation:** Added GitHub Actions workflow (`.github/workflows/ci.yml`) and clean-room format reference (`docs/FORMAT_NOTES.md`).

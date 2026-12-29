# `smc2-3d-viewer` TODO

## V5 — Offline Kinematic Simulation

- [x] **V5.1 — Offline Kinematic Simulate Mode (`src/kinematic_simulator.js`, `src/sim_hud_controller.js`):** Add discrete-time kinematic axis simulator (`afa32a1`) and wire offline Simulate mode into the Motion HUD with per-axis target/jog/home controls, `STOP ALL` / `Escape` hotkey, Auto Demo Cycle, and BVH collision-halt interlock (`840c7c5`).
- [x] **V5.2 — Bi-Directional `postMessage` Simulation Bridge (`src/embed_bridge.js`, `src/sim_hud_controller.js`, `src/viewer.js`):** Add origin-validated `sim_frame` / `sim_feedback` support with defensive sanitization, limit clamping, driver handoff, and BVH collision + limit/home feedback (`e239ce5`).
- [x] **V5.3 — Simulated Trace Recording & Export (`src/sim_trace_recorder.js`, `src/viewer.js`):** Record simulated axis motion with throttling, forced capture on start/stop/collision-halt, max-frame cap, and CSV/JSON export compatible with Motion Replay (`c3d4606`).

## V4 — Motion Replay & Telemetry

- [x] **V4.1 — CSV/JSON Motion Trace Parser & Interpolation Engine (`src/motion_trace.js`):** Add zero-DOM, zero-Three.js CSV/JSON motion trace normalization, linear time interpolation, channel/mechanism mapping, and synthetic Vitest coverage for the Wave 4 playback HUD and SoftHMI telemetry bridge.
- [x] **V4.2 — Motion Replay HUD:** Load CSV/JSON traces in the viewer, map trace channels to mechanisms, and drive playback controls and timeline.
- [x] **V4.3 — Local Telemetry Bridge:** Add an opt-in localhost-only WebSocket telemetry client for live mechanism frames, with local/offline defaults preserved.
- [x] **V4.4 — Wave 4 Release:** Synchronize clean-room docs, release `v0.4.0`, and merge the motion replay and telemetry work to `main`.
- [x] **V4.5 — Motion Replay HUD DOM Reset Polish (`v0.4.1`):** Clear `traceFileInput.value` after loading so re-selecting an edited trace file re-triggers load, and reset `<select id="traceSpeed">` back to `"1"` in `resetMotionTrace()`.
- [x] **V4.6 — Embed Bridge:** Added origin-validated `postMessage` loading and axis-focus support for embedding the viewer in an iframe.

## V1 — Standalone `.smc2` 3D Viewer MVP (Clean-Room)

- [x] **V1a — Repo bootstrap & clean-room hygiene:** Initialized `smc2-3d-viewer` on `main` with MIT `LICENSE`, `README.md`, `THIRD_PARTY_NOTICES.md`, `.gitignore`, `package.json`, `eslint.config.js`, `src/`, `tests/`, and `TODO.md`.
- [x] **V1b.1 — Parser, `.obj`/`.mtl` scanner & kinematics (`src/smc2_parser.js`, `src/obj_scanner.js`, `src/kinematics.js`):**
  - `.smc2` + 1-level `.zip` unwrapping via `fflate`, `.oem` / `<ModelData>` / `AppMgr3D` (`Box`, `Cylinder`, `CadData`, `<Transform3D>`) XML parsing, English-first keys (`Stage:Length`, `Rotate Direction`) with Japanese fallback.
  - Zero-string-allocation `Uint8Array` `.obj`/`.mtl` scanner returning `Float32Array` position/normal buffers per material group.
  - `W618` right-handed Z-up (mm), intrinsic `Z-Y-Z` Euler (`Rz(yaw)*Ry(pitch)*Rz(roll)`), `SelectedArrowType` (`0..5`), `Cw`/`Ccw` rotation sign, bottom-face `+Z` origin helpers, and geometry-aware travel bounds.
- [x] **V1b.2 — Three.js Z-up viewport & single-file build (`index.html`, `src/viewer.js`, `vite.config.js`):**
  - Three.js Z-up viewport, CAD orbit/pan/zoom controller, multi-`.smc2` ZIP picker, Axes & I/O sliders, Scene tree, Z-Y-Z Euler Lab, synthetic default demo scene, and `vite-plugin-singlefile` portable `dist/index.html` build.
- [x] **V1c — Synthetic unit tests (`tests/`):**
  - 100% synthetic Vitest suites (`kinematics.test.js`, `obj_scanner.test.js`, `smc2_parser.test.js`) with zero vendor files.
- [x] **V1d.1 — CI, `CHANGELOG.md`, and `docs/FORMAT_NOTES.md`:** Added `.github/workflows/ci.yml`, Keep a Changelog `CHANGELOG.md`, and clean-room `docs/FORMAT_NOTES.md`.
- [x] **V1d.2 — Local smoke check on `dist/index.html`:** Open `dist/index.html` / `npm run preview` locally with representative `.smc2` / `.zip` samples and confirm orientation, `Cw` rotation sign, slider ranges, and zero console errors.
- [x] **V1d.3 — GitHub remote, PR #1, green CI & merge:** Push branch, open PR #1 into `main`, confirm green CI, and merge.

## V2 — Post-MVP Enhancements

- [x] **V2a — Pairwise BVH geometric collision detection:** Pairwise `Box3` broadphase + lazy `MeshBVH` interference detection (`src/collision.js`), non-destructive red collision highlighting, HUD alert pill, ignore-adjacent-links filter, Stop Sweep on Collision wiring, synthetic unit tests (`tests/collision.test.js`), and documentation updates.
- [x] **V2b — Optional `.hulobj` convex-hull decoding & Web Worker `.obj` parsing:** Binary protobuf `.hulobj` decoder (`src/hulobj_parser.js`), hull wireframe & proxy collision integration (`src/collision.js`, `src/viewer.js`, `index.html`), pooled inline Blob Web Worker `.obj` scanner (`src/obj_worker.js`), synthetic tests (`tests/hulobj_parser.test.js`, `tests/obj_worker.test.js`), batch smoke-test CLI (`scripts/batch_smoke_test.mjs`), and documentation updates.
- [x] **V2c — `CustomMechanics` motion axes, `<PartsOffset>`, & synchronized gripper sliders:** Parsed `MechanicsMovableDirectionModel`, `MovableMotionPart*` waypoints, `RotateCenterPosition` basis transforms, and `<PartsOffset>` (`src/smc2_parser.js`); added multi-target synchronized linear controls and arbitrary `rotAxis` rotation (`src/kinematics.js`, `src/viewer.js`); added synthetic tests, `Controls` batch smoke column, and docs updates.
- [x] **V2d — GitHub Pages auto-deploy (`.github/workflows/pages.yml`):** Automated `lint` → `test` → `build` → `deploy-pages` workflow on pushes to `main`, plus Live Demo link in `README.md`.

## V3a — `v0.3.0` Polish

- [x] **`CustomMechanics` `RotationAxis` pivot origin:** Treated `RotateCenterPosition.Offset` as relative to `partBBoxCenter` (`partBBoxCenter + RotateCenterPosition.Offset`) so rotary arms pivot on their hub pin instead of detaching.
- [x] **`CustomMechanics` `RotationAxis` axis vector:** Used `RotateCenterPosition`'s `ZAxis = XAxis × YAxis` (instead of `DirectionVector`) for `RotationAxis` joints so opposing symmetric arms (e.g., `+Z` / `-Z`) close in-plane.
- [x] **Passive `MechanicsJointItem` (`Hinge`) 4-bar linkage solver:** Parsed and solved closed-loop passive hinge constraints (`Target1_SelectedParts` / `Target2_SelectedParts`, `JointPoint`, angle limits) in `solveFourBarLinkage` with rest-pose 2D cross-product branch locking so parallel-jaw grippers translate fingers cleanly across `[-42°, +42°]`.
- [x] **`Ignore Same-Model` collision toggle:** Added UI toggle (`Ignore Same-Model`) to suppress intra-model bolted/hinged part hits while keeping model-vs-model and workpiece collisions active.
- [x] **Pivot-ring wireframe leak fix:** Tagged child `RingGeometry` meshes (not only the parent helper `Group`) with `isPivotHelper` so Wireframe mode does not wireframe pivot rings.

## V3b — Kinematics & Bounds Polish

- [x] **Exact/token matching for single-letter axis hints (`matchesPartName`):** Prevented `"r"`/`"x"`/`"y"`/`"z"` substring collisions (e.g., `finger1` falsely matching `pTheta` and rotating around `(0, 0, 0)`).
- [x] **`RobotTool` 2-finger parallel gripper handler:** Added synchronized opposing-direction linear `Chuck`/`Grip` control for `RobotTool2_SingleSolenoidType` and `RobotTool2_DoubleSolenoidType` using `±stroke / 2` from rest pose.
- [x] **Bilingual `[mm]` stroke/length property parser (`parseStrokeProperty`):** Parsed English and Japanese stroke/length fields (`Cylinder length[mm]`, `開閉ストローク幅[mm]`, `Stroke`, `Travel`, excluding `Time`/`時間`) for `AirCylinder` and `RobotTool` models.
- [x] **`CustomMechanics` `ParentChild` / `Fixed` joint parenting:** Parsed `MechanicsJointItem` `ParentChild` and `Fixed` joints and re-parented child attachments under their parent's moving group so bolted attachments ride with driven jaws.
- [x] **PLC `AxisSettingEntity` software limits (`parseAxisLimitsXml`):** Parsed enabled `NexAxisNegativeSoftwareLimit` / `NexAxisPositiveSoftwareLimit` from axis XML files to clamp servo stage sliders to their configured travel limits instead of raw bounding-box overlap.

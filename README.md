# `smc2-3d-viewer`

[English](README.md) | [Spanish / Español](README.es.md)

Clean-room, 100% client-side in-browser 3D viewer for Sysmac Studio `.smc2` (and `.zip`-wrapped) archives.

## Live Demo

- **Web App:** https://siegzeon0079.github.io/smc2-3d-viewer/
- **Privacy:** 100% local in-browser processing — `.smc2` / `.zip` files are decompressed and rendered client-side and never leave your browser.

![SMC2 3D Viewer — Built-in procedural demo scene with kinematic controls and BVH collision detection](docs/screenshot-demo.png)

## Features

- **Motion Replay (V4.1–V4.2):** Load local `.csv` or `.json` motion traces in the collapsible Motion Replay panel. Play/Pause, Reset, Loop, playback Speed (`0.25x`–`2x`), timeline scrubbing, and interpolated trace channels drive loaded mechanism controls in the 3D viewport.
- **Opt-in Local Live Telemetry (V4.3):** Explicitly connect from the Motion Replay panel to a local WebSocket such as `ws://localhost:8765`. Live frames can drive mapped mechanism sliders, but the viewer never auto-connects and remains 100% offline/client-side by default; local-only validation accepts only localhost loopback endpoints.
- **Right-handed Z-up coordinate frame (mm)** matching `W618` conventions and intrinsic **`Z-Y-Z` Euler** transforms (`Rz(yaw) * Ry(pitch) * Rz(roll)`).
- **100% local in-browser parsing:** Decompresses `.smc2` / `.zip` archives locally via `fflate` and renders meshes with Three.js — no files leave the browser and no backend server is required.
- **Pairwise BVH Collision Detection (V2a):** Broadphase `Box3` + lazy `three-mesh-bvh` narrowphase interference detection with non-destructive red highlighting, HUD alert pill, `Ignore Adjacent` and `Ignore Same-Model` link filtering, and rising-edge `Stop Sweep` on collision.
- **`.hulobj` Convex Hulls & Off-Thread `.obj` Worker (V2b):** Decodes binary Protocol Buffers `.hulobj` hulls for wireframe overlay and fast proxy collision, parses Wavefront `.obj` payloads (`>= 256 KB`) in a pooled inline Blob Web Worker, and discovers `CustomMechanics` / `.FileDetails/` assets.
- **`CustomMechanics` Motion, 4-Bar Hinge Linkages & Synchronized Grippers (V2c / V3a):** Applies per-part `<PartsOffset>` transforms, builds linear and rotary (`RotateCenterPosition` `ZAxis = XAxis × YAxis` around `partBBoxCenter + Offset`) controls from `MechanicsMovableDirectionModel` / `MovableMotionPart*`, solves closed-loop planar 4-bar `Hinge` linkages (`MechanicsJointItem`) with rest-pose branch locking, and groups shared `StartIoName` jaws into synchronized multi-target sliders.
- **Portable single-file build:** Bundles into a standalone `dist/index.html` via `vite-plugin-singlefile`.

## Iframe / `open-smc2` Embed Bridge

The viewer can be embedded in an iframe and controlled through `postMessage`. It emits `smc2ViewerReady` to its parent when embedded, accepts `loadSmc2Buffer` with an `ArrayBuffer` or `Uint8Array` plus optional `filename`, and accepts `focusAxis` with an axis name. Replies are `smc2Loaded` and `axisFocused`, respectively.

Messages are accepted only from `https://siegzeon0079.github.io`, loopback HTTP origins (`http://localhost:*` and `http://127.0.0.1:*`), or origin `"null"` (for local offline `file://` dossiers). Other origins are rejected.

```js
viewerFrame.contentWindow.postMessage({
  type: "loadSmc2Buffer",
  buffer: smc2ArrayBuffer,
  filename: "embedded.smc2"
}, "https://siegzeon0079.github.io");

viewerFrame.contentWindow.postMessage(
  { type: "focusAxis", axisName: "AxisA" },
  "https://siegzeon0079.github.io"
);
```

## Commands

```bash
npm install
npm run dev      # local Vite dev server
npm run lint     # eslint src tests
npm test         # vitest run
npm run build    # portable single-file dist/index.html
node scripts/batch_smoke_test.mjs <path-to-samples-dir>  # read-only batch archive check
```

**Status:** `v0.4.2` — embed bridge and 65 passing Vitest tests (as of this release).

## Notices & Disclaimers

### Trademarks & Non-Affiliation
OMRON and Sysmac Studio are registered trademarks of OMRON Corporation. Third-party automation brands (including CKD, Festo, IAI, OnRobot, Oriental Motor, and SCHUNK) are trademarks of their respective owners. This project is an independent open-source tool and is not affiliated with, endorsed by, or supported by OMRON Corporation or any hardware vendor.

### Copyright & Clean-Room Policy
Source code in this repository is licensed under the [MIT License](LICENSE); third-party open-source runtime dependencies are documented in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). No proprietary vendor `.smc2` archives, CAD meshes, manuals, or ShapeScripts are included or distributed in this repository; the built-in demo scene is 100% procedurally generated from primitive boxes and cylinders.

### AI-Assisted Development
AI-assisted software engineering tools were used during design, implementation, testing, and documentation of this project. All code, tests, and releases are reviewed and verified by the repository maintainer.

### Visual / Educational Tooling Only (Non-Safety-Rated)
Kinematic visualization and geometric BVH collision checks are provided for educational and offline visualization purposes only and are not safety-rated; never rely on this viewer for machine safety, physical clearance certification, or PLC commissioning without real-world verification.

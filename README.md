# `smc2-3d-viewer`

Clean-room, 100% client-side in-browser 3D viewer for Sysmac Studio `.smc2` (and `.zip`-wrapped) archives.

## Live Demo

- **Web App:** https://siegzeon0079.github.io/smc2-3d-viewer/
- **Privacy:** 100% local in-browser processing — `.smc2` / `.zip` files are decompressed and rendered client-side and never leave your browser.

## Features

- **Right-handed Z-up coordinate frame (mm)** matching `W618` conventions and intrinsic **`Z-Y-Z` Euler** transforms (`Rz(yaw) * Ry(pitch) * Rz(roll)`).
- **100% local in-browser parsing:** Decompresses `.smc2` / `.zip` archives locally via `fflate` and renders meshes with Three.js — no files leave the browser and no backend server is required.
- **Pairwise BVH Collision Detection (V2a):** Broadphase `Box3` + lazy `three-mesh-bvh` narrowphase interference detection with non-destructive red highlighting, HUD alert pill, `Ignore Adjacent` link filtering, and rising-edge `Stop Sweep` on collision.
- **`.hulobj` Convex Hulls & Off-Thread `.obj` Worker (V2b):** Decodes binary Protocol Buffers `.hulobj` hulls for wireframe overlay and fast proxy collision, parses Wavefront `.obj` payloads (`>= 256 KB`) in a pooled inline Blob Web Worker, and discovers `CustomMechanics` / `.FileDetails/` assets.
- **`CustomMechanics` Motion & Synchronized Grippers (V2c):** Applies per-part `<PartsOffset>` transforms, builds linear and rotary (`RotateCenterPosition`) controls from `MechanicsMovableDirectionModel` / `MovableMotionPart*`, and groups shared `StartIoName` jaws into synchronized multi-target sliders.
- **Portable single-file build:** Bundles into a standalone `dist/index.html` via `vite-plugin-singlefile`.

## Commands

```bash
npm install
npm run dev      # local Vite dev server
npm run lint     # eslint src tests
npm test         # vitest run
npm run build    # portable single-file dist/index.html
node scripts/batch_smoke_test.mjs <path-to-samples-dir>  # read-only batch archive check
```

## Disclaimer

This tool is provided for **visual and educational inspection only**. It is **not safety-rated**, does not perform certified collision checking or controller code compilation, and must not be relied upon for machine commissioning or physical safety decisions.

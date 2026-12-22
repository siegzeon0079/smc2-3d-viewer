# `smc2-3d-viewer` TODO

## V1 — Standalone `.smc2` 3D Viewer MVP (Clean-Room)

- [x] **V1a — Repo bootstrap & clean-room hygiene:** Initialized `smc2-3d-viewer` on `main` with MIT `LICENSE`, `README.md`, `THIRD_PARTY_NOTICES.md`, `.gitignore`, `package.json`, `eslint.config.js`, `src/`, `tests/`, and `TODO.md`.
- [ ] **V1b.1 — Parser, `.obj`/`.mtl` scanner & kinematics (`src/smc2_parser.js`, `src/obj_scanner.js`, `src/kinematics.js`):**
  - `.smc2` + 1-level `.zip` unwrapping via `fflate`, `.oem` / `<ModelData>` / `AppMgr3D` (`Box`, `Cylinder`, `CadData`, `<Transform3D>`) XML parsing, English-first keys (`Stage:Length`, `Rotate Direction`) with Japanese fallback.
  - Zero-string-allocation `Uint8Array` `.obj`/`.mtl` scanner returning `Float32Array` position/normal buffers per material group.
  - `W618` right-handed Z-up (mm), intrinsic `Z-Y-Z` Euler (`Rz(yaw)*Ry(pitch)*Rz(roll)`), `SelectedArrowType` (`0..5`), `Cw`/`Ccw` rotation sign, bottom-face `+Z` origin helpers, and geometry-aware travel bounds.
- [ ] **V1b.2 — Three.js Z-up viewport & single-file build (`index.html`, `src/viewer.js`, `vite.config.js`):**
  - Three.js Z-up viewport, CAD orbit/pan/zoom controller, multi-`.smc2` ZIP picker, Axes & I/O sliders, Scene tree, Z-Y-Z Euler Lab, synthetic default demo scene, and `vite-plugin-singlefile` portable `dist/index.html` build.
- [ ] **V1c — Synthetic unit tests (`tests/`):**
  - 100% synthetic Vitest suites (`kinematics.test.js`, `obj_scanner.test.js`, `smc2_parser.test.js`) with zero vendor files.
- [ ] **V1d — Local smoke check & PR verification:**
  - Verify local browser preview/single-file build with representative samples, confirm zero console errors and zero tracked vendor files, and open PR.

## V2 — Post-MVP Enhancements

- [ ] **V2a — Pairwise BVH geometric collision detection**
- [ ] **V2b — Optional `.hulobj` convex-hull decoding**

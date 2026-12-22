# Changelog

All notable changes to `smc2-3d-viewer` are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased] - V2a

### Added
- **Pairwise BVH Collision Detection (`src/collision.js`):** Broadphase world-space `Box3` overlap pruning followed by lazy `MeshBVH` triangle-level geometric interference detection across scene bodies.
- **Collision Highlighting & Controls (`index.html`, `src/viewer.js`, `src/style.css`):** Non-destructive red emissive highlighting on colliding meshes, HUD alert pill, ignore-adjacent-links filter, and Stop Sweep on Collision toggle.
- **Collision Unit Tests (`tests/collision.test.js`):** Synthetic Vitest coverage for broadphase/narrowphase BVH interference, adjacency filtering, and non-destructive highlight restoration.

## [0.1.0] - 2026-12-22

### Added
- **Kinematics & Coordinate Frame (`src/kinematics.js`):** Right-handed Z-up (mm) frame matching `W618` conventions, intrinsic `Z-Y-Z` Euler transforms (`Rz(yaw) * Ry(pitch) * Rz(roll)`), `SelectedArrowType` (`0..5`) axis vector mapping, `Cw` / `Ccw` rotation sign resolution, and bottom-face `+Z` origin helpers for primitive shapes.
- **Zero-Allocation `.obj` / `.mtl` Scanner (`src/obj_scanner.js`):** `Uint8Array`-based parser producing `Float32Array` position and normal buffers grouped by material without intermediate string allocations.
- **Client-Side `.smc2` / `.zip` Parser (`src/smc2_parser.js`):** In-browser `fflate` decompression supporting direct `.smc2` archives and single/multi-`.smc2` `.zip` bundles, `.oem` entity graph resolution, nested `<ModelData>` (`<DependingData>` / `<MechanicalData>`), `AppMgr3D` SOAP XML (`Box`, `Cylinder`, `CadData`, `<Transform3D>`, `.NET` ARGB colors), English-first property lookup with Japanese fallback, and orphaned `CAD/<guid>/` filtering.
- **Three.js Z-Up Viewport & Portable Build (`index.html`, `src/viewer.js`, `src/style.css`, `vite.config.js`):** Interactive CAD orbit/pan/zoom viewport, Scene tree, Axes & I/O sliders with geometry-aware travel bounds, Z-Y-Z Euler Lab, synthetic default demo scene, and offline single-file `dist/index.html` bundling via `vite-plugin-singlefile`.
- **Synthetic Test Suite (`tests/`):** 100% synthetic Vitest unit tests (`kinematics.test.js`, `obj_scanner.test.js`, `smc2_parser.test.js`) with zero vendor assets.
- **CI & Documentation:** Added GitHub Actions workflow (`.github/workflows/ci.yml`) and clean-room format reference (`docs/FORMAT_NOTES.md`).

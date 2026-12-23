# Changelog

All notable changes to `smc2-3d-viewer` are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added
- **GitHub Pages Auto-Deploy (`.github/workflows/pages.yml`, `README.md`):** Added a GitHub Actions workflow to lint, test, build `dist/index.html`, and deploy to GitHub Pages on pushes to `main` (plus `workflow_dispatch`), and linked the live demo in `README.md`.

## [Unreleased] - V2c

### Added
- **`CustomMechanics` Motion Axes & `<PartsOffset>` (`src/smc2_parser.js`, `src/kinematics.js`, `src/viewer.js`):** Extended `parseCustomMechanicsXml()` to parse per-part `<PartsOffset>`, `MechanicsMovableDirectionModel` (`LinearAxis` / `RotationAxis`, `DirectionVector`, `RotateCenterPosition`), `MovableMotionPart*` I/O names and waypoint ranges, and `MechanicsJointItemCount`.
- **Synchronized Multi-Target Controls (`src/kinematics.js`, `src/viewer.js`):** Extended `applyControlValue()` to support synchronized `targets[]` arrays and arbitrary `rotAxis` quaternion rotations; viewer groups `CustomMechanics` axes sharing a `StartIoName`, type, and `[min, max]` range into a single synchronized slider (e.g., dual-jaw grippers).
- **V2c Tests & Smoke Reporting (`tests/smc2_parser.test.js`, `tests/kinematics.test.js`, `scripts/batch_smoke_test.mjs`):** Added synthetic unit tests for `CustomMechanics` motion parsing and multi-target/axis-angle kinematics, plus a `Controls` column in the batch smoke-test table.

## [Unreleased] - V2b

### Added
- **`.hulobj` Convex-Hull Decoder (`src/hulobj_parser.js`):** Clean-room binary Protocol Buffers parser decoding `f1 -> f1 -> f10 -> repeated f1 (HullMesh)` with proto3 default-zero omission, plus `buildHulobjGroup()` for wireframe hull visualization.
- **Hull Proxy Collision (`src/collision.js`, `src/viewer.js`, `index.html`):** Support for toggling `.hulobj` convex-hull wireframe visibility and running pairwise BVH collision checks against decoded hull proxies when available.
- **Inline Blob Web Worker `.obj` Parser (`src/obj_worker.js`):** Off-main-thread Wavefront `.obj` scanning using a pooled inline Blob Web Worker (compatible with single-file `file://` builds) with transferable `Float32Array` buffers and clean synchronous fallback in Node/Vitest or for small payloads.
- **V2b Synthetic Unit Tests (`tests/hulobj_parser.test.js`, `tests/obj_worker.test.js`):** Synthetic Vitest suites covering protobuf `.hulobj` decoding and async `.obj` worker fallback.
- **Batch Smoke-Test CLI (`scripts/batch_smoke_test.mjs`):** Read-only directory runner that unzips `.smc2`/`.zip` archives, parses models, primitives, `.obj`, `.mtl`, and `.hulobj` assets, and prints a Markdown summary table.
- **`CustomMechanics` & `.FileDetails/` Support (`src/smc2_parser.js`, `src/viewer.js`):** Added `parseCustomMechanicsXml()` and `.FileDetails/` CAD asset discovery so `CustomMechanics` `.smc2` packages load their `.obj`/`.mtl`/`.hulobj` meshes, apply SOAP `<Offset>` transforms, and display clean `<ItemKey>` part names.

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

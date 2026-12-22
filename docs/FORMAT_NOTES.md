# `.smc2` 3D Simulation Format Notes (Clean-Room Reference)

This document summarizes the clean-room coordinate, kinematic, and XML/mesh conventions implemented in `smc2-3d-viewer`.

## 1. Coordinate Frame & Intrinsic `Z-Y-Z` Euler (`W618`)

- **World coordinate system:** Right-handed **Z-up** in millimeters (`mm`).
- **Pose vector:** `[X, Y, Z, Yaw, Pitch, Roll]` (translation in `mm`, angles in degrees).
- **Intrinsic `Z-Y-Z` Euler rotation:**
  $$R = R_z(\text{yaw}) \cdot R_y(\text{pitch}) \cdot R_z(\text{roll})$$
  For example, `(Yaw, Pitch, Roll) = (-90°, 90°, 90°)` rotates `+Z` onto `+X` (equivalent to `+90°` around `X`).

## 2. Motion Axes, `SelectedArrowType`, & Rotation Direction

- **`<MoveDirection>` / `SelectedArrowType` (`0..5`):**
  - `0`: `+X` (`[1, 0, 0]`)
  - `1`: `-X` (`[-1, 0, 0]`)
  - `2`: `+Y` (`[0, 1, 0]`)
  - `3`: `-Y` (`[0, -1, 0]`)
  - `4`: `+Z` (`[0, 0, 1]`)
  - `5`: `-Z` (`[0, 0, -1]`)
- **`<RotateAxis>/<Axis>/<Value>`:** Supplies the local pivot `[X, Y, Z, Yaw, Pitch, Roll]` for rotary variables (`<IsRotate>true</IsRotate>`).
- **Rotation direction (`Rotate Direction`):** Resolved with **English-first** property lookup and Japanese fallback only when the English key is absent:
  - `Cw`: `-angle` around local `+Z`
  - `Ccw`: `+angle` around local `+Z`

## 3. Geometry-Aware Travel Bounds

- When explicit travel limits are not encoded in `<ModelData>`, slider travel ranges are estimated by projecting the parent/mover `THREE.Box3` bounding extents along the normalized `MoveDirection` unit vector.

## 4. `AppMgr3D` SOAP XML Schemas

- **`Box` & `Cylinder` primitives:**
  - Dimensions are read from `<DX>`, `<DY>`, and `<DZ>` (in `mm`).
  - Primitives use a **bottom-face `+Z` origin** (base resting at `Z = 0`, extending to `Z = +DZ`).
  - Colors use `.NET` 32-bit unsigned ARGB integers in `<Color><value>` (`0xAARRGGBB`).
  - Placement transforms are resolved from `<Transform3D>` references.
- **`CadData` primitives:**
  - Inline mesh and material payloads are stored in `<WavefrontData>` (`.obj`) and `<MaterialData>` (`.mtl`).
  - Placement separates `<Offset>` and `<DrawTransform>` (`Transform3D` references).

## 5. Archive Structure, Orphan Filtering, & `.zip` Wrappers

- **Orphaned `CAD/<guid>/` filtering:** Only `CAD/<entity_id>/` folders referenced by an active `.oem` `PhrEquipmentObject` / `PhrEquipmentObjectCad` entity are loaded; unreferenced `CAD/<guid>/` directories are ignored.
- **`CustomMechanics` & `.FileDetails/` assets:** Partner and custom mechanism `.smc2` archives store `.obj`, `.mtl`, and `.hulobj` meshes under `<solution-guid>/<entity-guid>.FileDetails/<id>.*` referenced by `<Entity type="CustomMechanics" ...>`. The matching `<entity-guid>.xml` SOAP payload supplies:
  - Root `<Offset>` (`Transform3D`) and `<Visible>` flag.
  - Per-part `<CustomMechanicsItem>` mappings (`<WavefrontFileName>` → `<ItemKey>`) plus optional `<PartsOffset>` (`Transform3D`).
  - Motion definitions from `<MechanicsMovableDirectionModel>` (`MechanicsType`: `LinearAxis` / `RotationAxis`, `DirectionVector`, and `RotateCenterPosition` basis transform) joined with `<MovableMotionPart*>` (`StartIoName`, `CurrentLinearPositionIoName` / `CurrentRotatePositionIoName`) and `MovableMotionPart{i}_Item{j}` position waypoints (`LinearPosition` / `RotationPosition`).
  - Optional `<MechanicsJointItemCount>` metadata for articulated assemblies.
- **Outer `.zip` wrappers:** `inspectOuterZip` / `unwrapOuterZip` handle direct `.smc2` files as well as `.zip` bundles containing one or more `.smc2` archives.

## 6. Convex-Hull `.hulobj` Binary Schema (Protocol Buffers)

- `.hulobj` files encode precomputed convex-hull proxy meshes as binary Protocol Buffers under the nested envelope `f1 -> f1 -> f10 -> repeated f1 (HullMesh)`.
- Each `HullMesh` contains:
  - `repeated f1 = Vec3 { f1: float32 x=0, f2: float32 y=0, f3: float32 z=0 }`
  - `repeated f2 = Tri  { f1: uint32 i0=0, f2: uint32 i1=0, f3: uint32 i2=0 }`
- Proto3 default-zero omission is honored when `x`/`y`/`z` or `i0`/`i1`/`i2` are omitted from the wire encoding.
- Decoded hull meshes can be rendered as semi-transparent wireframe helpers (`buildHulobjGroup`) and used as fast proxy geometry for pairwise collision detection.

## Disclaimer

`smc2-3d-viewer` is **visual and educational tooling only**. It is **not safety-rated** and must not be used for machine commissioning, certified collision checking, or physical safety decisions.

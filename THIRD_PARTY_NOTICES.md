# Third-Party Notices

`smc2-3d-viewer` is licensed under the **MIT License** (see [LICENSE](LICENSE)).

## Runtime & Build Dependencies

| Package | License | Purpose |
|---|---|---|
| `three` | **MIT** | WebGL 3D viewport, scene graph, and geometry rendering |
| `three-mesh-bvh` | **MIT** | Triangle-level BVH acceleration for geometric collision detection (copyright Garrett Johnson / gkjohnson, https://github.com/gkjohnson/three-mesh-bvh) |
| `fflate` | **MIT** | Pure-JS client-side ZIP decompression for `.smc2` / `.zip` archives |
| `vite` | **MIT** | Development server and production bundler |
| `vite-plugin-singlefile` | **MIT** | Single-file portable `dist/index.html` bundling |

## Clean-Room Exclusion Notice

No vendor `.smc2` project archives, `.zip` wrappers, 3D CAD meshes (`.step`, `.stp`, `.obj`, `.mtl`, `.extobj`, `.hulobj`), vendor manuals (`.pdf`), or C# ShapeScripts are bundled with or tracked in this repository. All excluded vendor formats are blocked via `.gitignore`.

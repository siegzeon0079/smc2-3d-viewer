# `smc2-3d-viewer`

Clean-room, 100% client-side in-browser 3D viewer for Sysmac Studio `.smc2` (and `.zip`-wrapped) archives.

## Live Demo

- **Web App:** https://siegzeon0079.github.io/smc2-3d-viewer/
- **Privacy:** 100% local in-browser processing — `.smc2` / `.zip` files are decompressed and rendered client-side and never leave your browser.

## Features

- **Right-handed Z-up coordinate frame (mm)** matching `W618` conventions and intrinsic **`Z-Y-Z` Euler** transforms (`Rz(yaw) * Ry(pitch) * Rz(roll)`).
- **100% local in-browser parsing:** Decompresses `.smc2` / `.zip` archives locally via `fflate` and renders meshes with Three.js — no files leave the browser and no backend server is required.
- **Portable single-file build:** Bundles into a standalone `dist/index.html` via `vite-plugin-singlefile`.

## Commands

```bash
npm install
npm run dev      # local Vite dev server
npm run lint     # eslint src tests
npm test         # vitest run
npm run build    # portable single-file dist/index.html
```

## Disclaimer

This tool is provided for **visual and educational inspection only**. It is **not safety-rated**, does not perform certified collision checking or controller code compilation, and must not be relied upon for machine commissioning or physical safety decisions.

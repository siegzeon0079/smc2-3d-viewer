import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { scanObjBytes } from "../src/obj_scanner.js";
import { buildObjGroupAsync, scanObjBytesAsync, terminateObjWorker } from "../src/obj_worker.js";
import { CollisionManager } from "../src/collision.js";

const SAMPLE_OBJ = `
# Synthetic cube face
v 0 0 0
v 10 0 0
v 10 10 0
v 0 10 0
usemtl Steel
f 1 2 3 4
`;

describe("obj_worker (off-thread OBJ scanner + fallback)", () => {
  it("scanObjBytesAsync matches synchronous scanObjBytes identically", async () => {
    const bytes = new TextEncoder().encode(SAMPLE_OBJ);
    const syncRes = scanObjBytes(bytes);
    const asyncRes = await scanObjBytesAsync(bytes);

    expect(asyncRes.triCount).toBe(syncRes.triCount);
    expect(asyncRes.vertCount).toBe(syncRes.vertCount);
    expect(asyncRes.usedWorker).toBe(false); // Node/Vitest fallback
    expect(Array.from(asyncRes.groups.get("Steel").pos)).toEqual(
      Array.from(syncRes.groups.get("Steel").pos)
    );

    const built = await buildObjGroupAsync(bytes, { Steel: { color: [0.5, 0.6, 0.7], opacity: 1 } });
    expect(built.triCount).toBe(2);
    expect(built.vertCount).toBe(4);
    expect(built.group.children).toHaveLength(1);

    terminateObjWorker();
  });

  it("CollisionManager uses hidden proxy collisionMeshes while highlighting visible CAD meshes", () => {
    const scene = new THREE.Scene();
    const cadGroupA = new THREE.Group();
    const cadMeshA = new THREE.Mesh(
      new THREE.BoxGeometry(10, 10, 10),
      new THREE.MeshStandardMaterial({ color: 0x38bdf8 })
    );
    const hullGroupA = new THREE.Group();
    hullGroupA.visible = false; // Hidden wireframe hull overlay
    const hullMeshA = new THREE.Mesh(
      new THREE.BoxGeometry(24, 24, 24),
      new THREE.MeshBasicMaterial({ color: 0x22d3ee, wireframe: true })
    );
    hullMeshA.userData.isHullHelper = true;
    hullGroupA.add(hullMeshA);
    cadGroupA.add(cadMeshA, hullGroupA);

    const cadMeshB = new THREE.Mesh(
      new THREE.BoxGeometry(10, 10, 10),
      new THREE.MeshStandardMaterial({ color: 0x10b981 })
    );
    cadMeshB.position.set(14, 0, 0); // Outside 10mm CAD boxA, INSIDE 24mm proxy hullA!
    scene.add(cadGroupA, cadMeshB);

    const origMatA = cadMeshA.material;
    const mgr = new CollisionManager();
    mgr.setBodies([
      {
        id: "a",
        label: "Part A",
        obj: cadGroupA,
        collisionMeshes: [hullMeshA]
      },
      {
        id: "b",
        label: "Part B",
        obj: cadMeshB
      }
    ]);

    const hits = mgr.detectCollisions();
    expect(hits).toHaveLength(1);
    mgr.applyHighlights(hits);
    // Visible CAD mesh A gets highlighted red, even though proxy hullA triggered the hit
    expect(cadMeshA.material).not.toBe(origMatA);
    expect(cadMeshA.material.emissive.getHex()).toBe(0xef4444);

    mgr.reset();
  });
});

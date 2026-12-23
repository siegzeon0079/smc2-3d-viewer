import { describe, expect, it } from "vitest";
import * as THREE from "three";
import {
  CollisionManager,
  collectOwnMeshes,
  ensureBoundsTree,
  meshesIntersect
} from "../src/collision.js";

function makeBoxMesh(w, d, h, x = 0, y = 0, z = 0, indexed = true) {
  let geo = new THREE.BoxGeometry(w, d, h);
  if (!indexed) {
    geo = geo.toNonIndexed();
  }
  const mat = new THREE.MeshStandardMaterial({ color: 0x38bdf8 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, y, z);
  return mesh;
}

describe("collision (V2a pairwise BVH interference)", () => {
  it("reports no collision for disjoint boxes and detects overlapping boxes", () => {
    const scene = new THREE.Scene();
    const boxA = makeBoxMesh(20, 20, 20, 0, 0, 0);
    const boxB = makeBoxMesh(20, 20, 20, 50, 0, 0);
    scene.add(boxA, boxB);

    const mgr = new CollisionManager();
    mgr.setBodies([
      { id: "a", label: "Part A", obj: boxA },
      { id: "b", label: "Part B", obj: boxB }
    ]);

    expect(mgr.detectCollisions()).toHaveLength(0);

    // Move boxB into overlap with boxA
    boxB.position.set(10, 0, 0);
    const hits = mgr.detectCollisions();
    expect(hits).toHaveLength(1);
    expect(hits[0].idA).toBe("a");
    expect(hits[0].idB).toBe("b");
    expect(hits[0].labelA).toBe("Part A");
    expect(hits[0].labelB).toBe("Part B");

    mgr.reset();
  });

  it("skips direct parent-child kinematic links when ignoreAdjacent is true", () => {
    const scene = new THREE.Scene();
    const baseGroup = new THREE.Group();
    const xGroup = new THREE.Group();
    baseGroup.add(makeBoxMesh(40, 40, 20, 0, 0, 0));
    xGroup.add(makeBoxMesh(20, 20, 20, 0, 0, 5)); // overlaps baseGroup
    baseGroup.add(xGroup);
    scene.add(baseGroup);

    const mgr = new CollisionManager();
    mgr.setBodies([
      { id: "m:Base", label: "Base", parentBodyId: null, obj: baseGroup },
      { id: "m:X", label: "X", parentBodyId: "m:Base", obj: xGroup }
    ]);

    expect(mgr.detectCollisions({ ignoreAdjacent: true })).toHaveLength(0);
    expect(mgr.detectCollisions({ ignoreAdjacent: false })).toHaveLength(1);

    mgr.reset();
  });

  it("isolates own meshes in nested kinematic hierarchies", () => {
    const parentGroup = new THREE.Group();
    const childGroup = new THREE.Group();
    const parentMesh = makeBoxMesh(10, 10, 10);
    const childMesh = makeBoxMesh(10, 10, 10);
    parentGroup.add(parentMesh, childGroup);
    childGroup.add(childMesh);

    const excluded = new Set([parentGroup, childGroup]);
    expect(collectOwnMeshes(parentGroup, excluded)).toEqual([parentMesh]);
    expect(collectOwnMeshes(childGroup, excluded)).toEqual([childMesh]);
  });

  it("ignores hidden bodies and hidden ancestor groups", () => {
    const scene = new THREE.Scene();
    const parent = new THREE.Group();
    const boxA = makeBoxMesh(20, 20, 20, 0, 0, 0);
    const boxB = makeBoxMesh(20, 20, 20, 5, 0, 0);
    parent.add(boxB);
    scene.add(boxA, parent);

    const mgr = new CollisionManager();
    mgr.setBodies([
      { id: "a", label: "A", obj: boxA },
      { id: "b", label: "B", obj: boxB }
    ]);

    expect(mgr.detectCollisions()).toHaveLength(1);
    parent.visible = false;
    expect(mgr.detectCollisions()).toHaveLength(0);
    parent.visible = true;
    boxB.visible = false;
    expect(mgr.detectCollisions()).toHaveLength(0);

    mgr.reset();
  });

  it("handles non-indexed BufferGeometry and caches lazy MeshBVH trees", () => {
    const meshA = makeBoxMesh(20, 20, 20, 0, 0, 0, false);
    const meshB = makeBoxMesh(20, 20, 20, 12, 0, 0, false);
    meshA.updateWorldMatrix(true, false);
    meshB.updateWorldMatrix(true, false);

    expect(meshA.geometry.boundsTree).toBeUndefined();
    expect(meshB.geometry.boundsTree).toBeUndefined();

    expect(meshesIntersect(meshA, meshB)).toBe(true);
    expect(meshA.geometry.boundsTree).toBeDefined();
    expect(meshB.geometry.boundsTree).toBeDefined();
    expect(ensureBoundsTree(meshA.geometry)).toBe(meshA.geometry.boundsTree);
  });

  it("applies non-destructive red highlight and restores exact original material on clear", () => {
    const scene = new THREE.Scene();
    const boxA = makeBoxMesh(20, 20, 20, 0, 0, 0);
    const boxB = makeBoxMesh(20, 20, 20, 8, 0, 0);
    const origMatA = boxA.material;
    const origMatB = boxB.material;
    scene.add(boxA, boxB);

    const mgr = new CollisionManager();
    mgr.setBodies([
      { id: "a", label: "A", obj: boxA },
      { id: "b", label: "B", obj: boxB }
    ]);

    const hits = mgr.detectCollisions();
    expect(hits).toHaveLength(1);
    mgr.applyHighlights(hits);

    expect(boxA.material).not.toBe(origMatA);
    expect(boxB.material).not.toBe(origMatB);
    expect(boxA.material.emissive.getHex()).toBe(0xef4444);

    // Separate boxes and verify original material references are restored
    boxB.position.set(100, 0, 0);
    const cleared = mgr.detectCollisions();
    expect(cleared).toHaveLength(0);
    mgr.applyHighlights(cleared);

    expect(boxA.material).toBe(origMatA);
    expect(boxB.material).toBe(origMatB);

    mgr.reset();
  });

  it("skips intra-model pairs when ignoreSameModel is true while still flagging cross-model hits", () => {
    const scene = new THREE.Scene();
    const partA1 = makeBoxMesh(20, 20, 20, 0, 0, 0);
    const partA2 = makeBoxMesh(20, 20, 20, 5, 0, 0); // overlaps partA1 (same groupId)
    const partB1 = makeBoxMesh(20, 20, 20, 6, 0, 0); // overlaps A1 & A2 (different groupId)
    scene.add(partA1, partA2, partB1);

    const mgr = new CollisionManager();
    mgr.setBodies([
      { id: "m1:a1", label: "M1 A1", groupId: "m1", obj: partA1 },
      { id: "m1:a2", label: "M1 A2", groupId: "m1", obj: partA2 },
      { id: "m2:b1", label: "M2 B1", groupId: "m2", obj: partB1 }
    ]);

    const hitsAll = mgr.detectCollisions({ ignoreAdjacent: true, ignoreSameModel: false });
    expect(hitsAll.some((h) => h.idA === "m1:a1" && h.idB === "m1:a2")).toBe(true);
    expect(hitsAll.length).toBe(3);

    const hitsFiltered = mgr.detectCollisions({ ignoreAdjacent: true, ignoreSameModel: true });
    expect(hitsFiltered.some((h) => h.idA === "m1:a1" && h.idB === "m1:a2")).toBe(false);
    expect(hitsFiltered).toHaveLength(2);
    expect(hitsFiltered.every((h) => h.bodyA.groupId !== h.bodyB.groupId)).toBe(true);

    mgr.reset();
  });
});

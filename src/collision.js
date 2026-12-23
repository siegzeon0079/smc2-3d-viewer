import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";

const _matInvA = new THREE.Matrix4();
const _matBToA = new THREE.Matrix4();
const _meshBoxA = new THREE.Box3();
const _meshBoxB = new THREE.Box3();
const _highlightTint = new THREE.Color(0xff4444);
const _highlightEmissive = new THREE.Color(0xef4444);

/**
 * Checks whether an Object3D and all of its ancestors are visible.
 * @param {THREE.Object3D} obj
 * @returns {boolean}
 */
export function isObjectVisible(obj) {
  let cur = obj;
  while (cur) {
    if (!cur.visible) return false;
    cur = cur.parent;
  }
  return true;
}

/**
 * Collects renderable meshes owned directly by `rootObj`, stopping traversal
 * whenever another registered body's root Object3D is encountered.
 * @param {THREE.Object3D} rootObj
 * @param {Set<THREE.Object3D>} excludedRoots
 * @returns {THREE.Mesh[]}
 */
export function collectOwnMeshes(rootObj, excludedRoots) {
  const meshes = [];
  if (!rootObj) return meshes;

  function walk(node) {
    if (node !== rootObj && excludedRoots && excludedRoots.has(node)) {
      return;
    }
    if (node.userData && (node.userData.isPivotHelper || node.userData.isHullHelper)) {
      return;
    }
    if (node.isMesh && node.geometry && node.geometry.attributes && node.geometry.attributes.position) {
      meshes.push(node);
    }
    const children = node.children || [];
    for (let i = 0; i < children.length; i++) {
      walk(children[i]);
    }
  }

  walk(rootObj);
  return meshes;
}

/**
 * Lazily builds and caches a MeshBVH on a BufferGeometry.
 * @param {THREE.BufferGeometry} geometry
 * @returns {MeshBVH | null}
 */
export function ensureBoundsTree(geometry) {
  if (!geometry || !geometry.attributes || !geometry.attributes.position) {
    return null;
  }
  if (geometry.attributes.position.count < 3) {
    return null;
  }
  if (!geometry.boundsTree) {
    geometry.boundsTree = new MeshBVH(geometry);
  }
  return geometry.boundsTree;
}

/**
 * Computes the union world-space AABB for a body's own meshes.
 * @param {THREE.Mesh[]} meshes
 * @param {THREE.Box3} targetBox
 * @returns {boolean} True if non-empty
 */
function computeBodyWorldBox(meshes, targetBox, ignoreMeshVisibility = false) {
  targetBox.makeEmpty();
  for (let i = 0; i < meshes.length; i++) {
    const m = meshes[i];
    if (!ignoreMeshVisibility && !isObjectVisible(m)) continue;
    if (!m.geometry.boundingBox) {
      m.geometry.computeBoundingBox();
    }
    if (!m.geometry.boundingBox || m.geometry.boundingBox.isEmpty()) continue;
    _meshBoxA.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld);
    targetBox.union(_meshBoxA);
  }
  return !targetBox.isEmpty();
}

/**
 * Exact narrow-phase triangle intersection test between two meshes using MeshBVH.
 * Assumes `matrixWorld` is up to date on both meshes.
 * @param {THREE.Mesh} meshA
 * @param {THREE.Mesh} meshB
 * @returns {boolean}
 */
export function meshesIntersect(meshA, meshB, ignoreVisA = false, ignoreVisB = false) {
  if ((!ignoreVisA && !isObjectVisible(meshA)) || (!ignoreVisB && !isObjectVisible(meshB))) return false;

  const geoA = meshA.geometry;
  const geoB = meshB.geometry;
  if (!geoA || !geoB) return false;

  if (!geoA.boundingBox) geoA.computeBoundingBox();
  if (!geoB.boundingBox) geoB.computeBoundingBox();
  if (!geoA.boundingBox || !geoB.boundingBox) return false;

  _meshBoxA.copy(geoA.boundingBox).applyMatrix4(meshA.matrixWorld);
  _meshBoxB.copy(geoB.boundingBox).applyMatrix4(meshB.matrixWorld);
  if (!_meshBoxA.intersectsBox(_meshBoxB)) return false;

  if (Math.abs(meshA.matrixWorld.determinant()) < 1e-12) return false;

  const bvhA = ensureBoundsTree(geoA);
  const bvhB = ensureBoundsTree(geoB);
  if (!bvhA || !bvhB) return false;

  _matInvA.copy(meshA.matrixWorld).invert();
  _matBToA.multiplyMatrices(_matInvA, meshB.matrixWorld);
  return bvhA.intersectsGeometry(geoB, _matBToA);
}

/**
 * Determines whether two registered bodies should be tested for collision.
 * @param {object} bodyA
 * @param {object} bodyB
 * @param {{ ignoreAdjacent?: boolean }} [options]
 * @returns {boolean}
 */
export function shouldCheckPair(bodyA, bodyB, options = {}) {
  if (!bodyA || !bodyB || bodyA.id === bodyB.id) return false;
  if (bodyA.collisionMeshes.length === 0 || bodyB.collisionMeshes.length === 0) return false;
  if (!isObjectVisible(bodyA.obj) || !isObjectVisible(bodyB.obj)) return false;

  const ignoreAdjacent = options.ignoreAdjacent !== false;
  if (ignoreAdjacent) {
    if (bodyA.parentBodyId && bodyA.parentBodyId === bodyB.id) return false;
    if (bodyB.parentBodyId && bodyB.parentBodyId === bodyA.id) return false;
  }
  if (options.ignoreSameModel === true && bodyA.groupId && bodyA.groupId === bodyB.groupId) {
    return false;
  }
  return true;
}

/**
 * Creates a cloned red-highlighted variant of a material (or material array)
 * without mutating the original material.
 * @param {THREE.Material | THREE.Material[]} material
 * @returns {THREE.Material | THREE.Material[]}
 */
function cloneAsHighlightMaterial(material) {
  const tintOne = (mat) => {
    const cloned = mat.clone();
    if (cloned.color && typeof cloned.color.lerp === "function") {
      cloned.color.lerp(_highlightTint, 0.4);
    }
    if (cloned.emissive && typeof cloned.emissive.copy === "function") {
      cloned.emissive.copy(_highlightEmissive);
      cloned.emissiveIntensity = 0.65;
    }
    return cloned;
  };
  return Array.isArray(material) ? material.map(tintOne) : tintOne(material);
}

/**
 * Disposes a cloned material or array of cloned materials.
 * @param {THREE.Material | THREE.Material[]} material
 */
function disposeMaterial(material) {
  if (!material) return;
  if (Array.isArray(material)) {
    material.forEach((m) => m && m.dispose());
  } else {
    material.dispose();
  }
}

/**
 * Syncs wireframe flag on a material or array of materials.
 * @param {THREE.Material | THREE.Material[]} material
 * @param {boolean} wireframe
 */
function setMaterialWireframe(material, wireframe) {
  if (!material) return;
  if (Array.isArray(material)) {
    material.forEach((m) => {
      if (m && "wireframe" in m) m.wireframe = wireframe;
    });
  } else if ("wireframe" in material) {
    material.wireframe = wireframe;
  }
}

/**
 * Manages pairwise two-phase (Box3 broad-phase + lazy MeshBVH narrow-phase)
 * geometric interference detection and non-destructive red collision highlighting.
 */
export class CollisionManager {
  constructor() {
    /** @type {Array<{ id: string, label: string, groupId: string, parentBodyId: string | null, obj: THREE.Object3D, meshes: THREE.Mesh[], box: THREE.Box3 }>} */
    this.bodies = [];
    /** @type {Map<THREE.Mesh, { original: THREE.Material | THREE.Material[], highlight: THREE.Material | THREE.Material[] }>} */
    this._materialCache = new Map();
    /** @type {Set<THREE.Mesh>} */
    this._highlightedMeshes = new Set();
    /** @type {boolean} */
    this._wireframe = false;
  }

  /**
   * Registers scene bodies and isolates each body's own meshes so nested
   * kinematic children are never claimed by parent bodies.
   * @param {Array<{ id: string, label: string, groupId?: string, parentBodyId?: string | null, obj: THREE.Object3D }>} descriptors
   */
  setBodies(descriptors) {
    this.clearHighlights();
    this.disposeCache();
    const list = Array.isArray(descriptors) ? descriptors : [];
    const excludedRoots = new Set(list.map((d) => d.obj).filter(Boolean));

    this.bodies = list
      .filter((d) => d && d.obj)
      .map((d) => {
        const visualMeshes = collectOwnMeshes(d.obj, excludedRoots);
        const hasCustomProxy = Array.isArray(d.collisionMeshes) && d.collisionMeshes.length > 0;
        return {
          id: d.id,
          label: d.label || d.id,
          groupId: d.groupId || "scene",
          parentBodyId: d.parentBodyId || null,
          obj: d.obj,
          meshes: visualMeshes,
          collisionMeshes: hasCustomProxy ? d.collisionMeshes : visualMeshes,
          hasCustomProxy,
          box: new THREE.Box3()
        };
      });
  }

  /**
   * Keeps wireframe state synchronized across both original and highlighted materials.
   * @param {boolean} enabled
   */
  setWireframe(enabled) {
    this._wireframe = Boolean(enabled);
    for (const entry of this._materialCache.values()) {
      setMaterialWireframe(entry.original, this._wireframe);
      setMaterialWireframe(entry.highlight, this._wireframe);
    }
  }

  /**
   * Runs broad-phase Box3 + narrow-phase lazy MeshBVH intersection checks across
   * all eligible body pairs.
   * @param {{ ignoreAdjacent?: boolean, updateWorldMatrices?: boolean }} [options]
   * @returns {Array<{ bodyA: object, bodyB: object, idA: string, idB: string, labelA: string, labelB: string }>}
   */
  detectCollisions(options = {}) {
    const updateMatrices = options.updateWorldMatrices !== false;
    const valid = [];

    for (let i = 0; i < this.bodies.length; i++) {
      const body = this.bodies[i];
      if (body.collisionMeshes.length === 0 || !isObjectVisible(body.obj)) continue;
      if (updateMatrices) {
        body.obj.updateWorldMatrix(true, true);
      }
      if (computeBodyWorldBox(body.collisionMeshes, body.box, body.hasCustomProxy)) {
        valid.push(body);
      }
    }

    const hits = [];
    for (let i = 0; i < valid.length; i++) {
      const a = valid[i];
      for (let j = i + 1; j < valid.length; j++) {
        const b = valid[j];
        if (!shouldCheckPair(a, b, options)) continue;
        if (!a.box.intersectsBox(b.box)) continue;

        let collided = false;
        for (let ma = 0; ma < a.collisionMeshes.length && !collided; ma++) {
          for (let mb = 0; mb < b.collisionMeshes.length && !collided; mb++) {
            if (
              meshesIntersect(
                a.collisionMeshes[ma],
                b.collisionMeshes[mb],
                a.hasCustomProxy,
                b.hasCustomProxy
              )
            ) {
              collided = true;
            }
          }
        }

        if (collided) {
          hits.push({
            bodyA: a,
            bodyB: b,
            idA: a.id,
            idB: b.id,
            labelA: a.label,
            labelB: b.label
          });
        }
      }
    }

    return hits;
  }

  /**
   * Applies non-destructive red emissive highlighting to all meshes belonging
   * to colliding bodies, and restores any previously highlighted meshes that
   * are no longer colliding.
   * @param {Array<{ bodyA: object, bodyB: object }>} collisions
   */
  applyHighlights(collisions) {
    const nextHighlighted = new Set();
    for (let i = 0; i < collisions.length; i++) {
      const hit = collisions[i];
      if (hit.bodyA && hit.bodyA.meshes) {
        hit.bodyA.meshes.forEach((m) => nextHighlighted.add(m));
      }
      if (hit.bodyB && hit.bodyB.meshes) {
        hit.bodyB.meshes.forEach((m) => nextHighlighted.add(m));
      }
    }

    // Restore meshes that cleared collision
    for (const mesh of this._highlightedMeshes) {
      if (!nextHighlighted.has(mesh)) {
        const entry = this._materialCache.get(mesh);
        if (entry) {
          setMaterialWireframe(entry.original, this._wireframe);
          mesh.material = entry.original;
        }
      }
    }

    // Highlight newly colliding meshes
    for (const mesh of nextHighlighted) {
      if (!this._highlightedMeshes.has(mesh) && mesh.material) {
        let entry = this._materialCache.get(mesh);
        if (!entry) {
          entry = {
            original: mesh.material,
            highlight: cloneAsHighlightMaterial(mesh.material)
          };
          this._materialCache.set(mesh, entry);
        }
        setMaterialWireframe(entry.highlight, this._wireframe);
        mesh.material = entry.highlight;
      }
    }

    this._highlightedMeshes = nextHighlighted;
  }

  /**
   * Restores all currently highlighted meshes to their original materials.
   */
  clearHighlights() {
    for (const mesh of this._highlightedMeshes) {
      const entry = this._materialCache.get(mesh);
      if (entry) {
        setMaterialWireframe(entry.original, this._wireframe);
        mesh.material = entry.original;
      }
    }
    this._highlightedMeshes.clear();
  }

  /**
   * Disposes all cloned highlight materials held by the manager.
   */
  disposeCache() {
    for (const entry of this._materialCache.values()) {
      disposeMaterial(entry.highlight);
    }
    this._materialCache.clear();
    this._highlightedMeshes.clear();
  }

  /**
   * Clears bodies, restores highlights, and disposes cached highlight materials.
   */
  reset() {
    this.clearHighlights();
    this.disposeCache();
    this.bodies = [];
  }
}

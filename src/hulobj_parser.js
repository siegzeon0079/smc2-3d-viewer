import * as THREE from "three";

/**
 * Reads an unsigned base-128 protobuf varint.
 * @param {Uint8Array} buf
 * @param {number} pos
 * @param {number} end
 * @returns {{ value: number, pos: number }}
 */
function readVarint(buf, pos, end) {
  let value = 0;
  let shift = 0;
  while (pos < end) {
    const b = buf[pos++];
    value += (b & 0x7f) * Math.pow(2, shift);
    if ((b & 0x80) === 0) {
      return { value, pos };
    }
    shift += 7;
    if (shift > 56) break;
  }
  return { value, pos: end };
}

/**
 * Iterates top-level fields of a protobuf message slice [start, end).
 * @param {Uint8Array} buf
 * @param {number} start
 * @param {number} end
 * @param {(fn: number, wt: number, valStart: number, valEnd: number, varintVal: number) => void} cb
 */
function forEachField(buf, start, end, cb) {
  let pos = start;
  while (pos < end) {
    const tagRes = readVarint(buf, pos, end);
    pos = tagRes.pos;
    const tag = tagRes.value;
    const fn = Math.floor(tag / 8);
    const wt = tag & 7;
    if (fn === 0) break;

    if (wt === 0) {
      const vRes = readVarint(buf, pos, end);
      pos = vRes.pos;
      cb(fn, wt, pos, pos, vRes.value);
    } else if (wt === 1) {
      const next = Math.min(end, pos + 8);
      cb(fn, wt, pos, next, 0);
      pos = next;
    } else if (wt === 2) {
      const lenRes = readVarint(buf, pos, end);
      pos = lenRes.pos;
      const len = Math.max(0, lenRes.value);
      const next = Math.min(end, pos + len);
      cb(fn, wt, pos, next, len);
      pos = next;
    } else if (wt === 5) {
      const next = Math.min(end, pos + 4);
      cb(fn, wt, pos, next, 0);
      pos = next;
    } else {
      break;
    }
  }
}

/**
 * Decodes a single convex-hull sub-mesh message:
 *   repeated f1 = Vec3 { f1: float32 x=0, f2: float32 y=0, f3: float32 z=0 }
 *   repeated f2 = Tri  { f1: uint32 i0=0, f2: uint32 i1=0, f3: uint32 i2=0 }
 * Honors proto3 default-zero omission when x/y/z or i0/i1/i2 are 0.
 * @param {Uint8Array} buf
 * @param {DataView} dv
 * @param {number} start
 * @param {number} end
 */
function decodeHullMesh(buf, dv, start, end) {
  const verts = [];
  const tris = [];

  forEachField(buf, start, end, (fn, wt, vs, ve) => {
    if (fn === 1 && wt === 2) {
      let x = 0;
      let y = 0;
      let z = 0;
      forEachField(buf, vs, ve, (vfn, vwt, fStart, fEnd) => {
        if (vwt === 5 && fEnd - fStart === 4) {
          const f = dv.getFloat32(fStart, true);
          if (vfn === 1) x = f;
          else if (vfn === 2) y = f;
          else if (vfn === 3) z = f;
        }
      });
      verts.push(x, y, z);
    } else if (fn === 2 && wt === 2) {
      let i0 = 0;
      let i1 = 0;
      let i2 = 0;
      forEachField(buf, vs, ve, (tfn, twt, _s, _e, val) => {
        if (twt === 0) {
          if (tfn === 1) i0 = val >>> 0;
          else if (tfn === 2) i1 = val >>> 0;
          else if (tfn === 3) i2 = val >>> 0;
        }
      });
      tris.push(i0, i1, i2);
    }
  });

  const vertCount = verts.length / 3;
  if (vertCount < 3 || tris.length < 3) return null;

  const validIndices = [];
  for (let i = 0; i + 2 < tris.length; i += 3) {
    const a = tris[i];
    const b = tris[i + 1];
    const c = tris[i + 2];
    if (a < vertCount && b < vertCount && c < vertCount) {
      validIndices.push(a, b, c);
    }
  }
  if (validIndices.length === 0) return null;

  return {
    positions: new Float32Array(verts),
    indices: new Uint32Array(validIndices),
    vertCount,
    triCount: validIndices.length / 3
  };
}

/**
 * Decodes a binary Sysmac 3D Simulation `.hulobj` Protocol Buffers convex-hull file.
 * Expected nested envelope: f1 -> f1 -> f10 -> repeated f1 (HullMesh).
 * @param {Uint8Array} bytes
 * @returns {{ hulls: Array<{ positions: Float32Array, indices: Uint32Array, vertCount: number, triCount: number }>, totalTris: number, totalVerts: number }}
 */
export function parseHulobjBytes(bytes) {
  if (!bytes || bytes.byteLength === 0) {
    return { hulls: [], totalTris: 0, totalVerts: 0 };
  }
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const hulls = [];

  forEachField(u8, 0, u8.byteLength, (fn0, wt0, s0, e0) => {
    if (fn0 !== 1 || wt0 !== 2) return;
    forEachField(u8, s0, e0, (fn1, wt1, s1, e1) => {
      if (fn1 !== 1 || wt1 !== 2) return;
      forEachField(u8, s1, e1, (fn2, wt2, s2, e2) => {
        if (fn2 !== 10 || wt2 !== 2) return;
        forEachField(u8, s2, e2, (fn3, wt3, s3, e3) => {
          if (fn3 !== 1 || wt3 !== 2) return;
          const hull = decodeHullMesh(u8, dv, s3, e3);
          if (hull) hulls.push(hull);
        });
      });
    });
  });

  let totalTris = 0;
  let totalVerts = 0;
  for (let i = 0; i < hulls.length; i++) {
    totalTris += hulls[i].triCount;
    totalVerts += hulls[i].vertCount;
  }
  return { hulls, totalTris, totalVerts };
}

/**
 * Builds a Three.js Group containing semi-transparent wireframe meshes for
 * all decoded convex hulls in a `.hulobj` buffer.
 * @param {Uint8Array} bytes
 * @param {number} [colorHex=0x22d3ee]
 * @returns {{ group: THREE.Group, meshes: THREE.Mesh[], hullCount: number, triCount: number, vertCount: number }}
 */
export function buildHulobjGroup(bytes, colorHex = 0x22d3ee) {
  const { hulls, totalTris, totalVerts } = parseHulobjBytes(bytes);
  const group = new THREE.Group();
  group.userData.isHullHelper = true;

  const meshes = [];
  for (let i = 0; i < hulls.length; i++) {
    const h = hulls[i];
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(h.positions, 3));
    geo.setIndex(new THREE.BufferAttribute(h.indices, 1));
    geo.computeVertexNormals();
    geo.computeBoundingBox();

    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      wireframe: true,
      transparent: true,
      opacity: 0.55,
      depthWrite: false
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.userData.isHullHelper = true;
    group.add(mesh);
    meshes.push(mesh);
  }

  return {
    group,
    meshes,
    hullCount: hulls.length,
    triCount: totalTris,
    vertCount: totalVerts
  };
}

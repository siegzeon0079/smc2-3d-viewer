import { describe, expect, it } from "vitest";
import { buildHulobjGroup, parseHulobjBytes } from "../src/hulobj_parser.js";

function encodeVarint(val) {
  const out = [];
  let v = val >>> 0;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  out.push(v);
  return out;
}

function encodeFieldBytes(fn, payload) {
  return [...encodeVarint((fn << 3) | 2), ...encodeVarint(payload.length), ...payload];
}

function encodeFloat32Field(fn, num) {
  if (num === 0) return []; // Simulate proto3 default-zero omission
  const buf = new ArrayBuffer(4);
  new DataView(buf).setFloat32(0, num, true);
  return [...encodeVarint((fn << 3) | 5), ...new Uint8Array(buf)];
}

function encodeUint32Field(fn, num) {
  if (num === 0) return []; // Simulate proto3 default-zero omission
  return [...encodeVarint((fn << 3) | 0), ...encodeVarint(num)];
}

function encodeSyntheticHulobj(hullDefs) {
  const hullMsgs = [];
  for (const hull of hullDefs) {
    const body = [];
    for (const [x, y, z] of hull.verts) {
      const vec = [
        ...encodeFloat32Field(1, x),
        ...encodeFloat32Field(2, y),
        ...encodeFloat32Field(3, z)
      ];
      body.push(...encodeFieldBytes(1, vec));
    }
    for (const [a, b, c] of hull.tris) {
      const tri = [
        ...encodeUint32Field(1, a),
        ...encodeUint32Field(2, b),
        ...encodeUint32Field(3, c)
      ];
      body.push(...encodeFieldBytes(2, tri));
    }
    hullMsgs.push(...encodeFieldBytes(1, body));
  }
  const f10 = encodeFieldBytes(10, hullMsgs);
  const f1Inner = encodeFieldBytes(1, f10);
  const f1Outer = encodeFieldBytes(1, f1Inner);
  return new Uint8Array(f1Outer);
}

describe("hulobj_parser (V2b Protocol Buffers convex hulls)", () => {
  it("decodes a synthetic tetrahedron .hulobj including proto3 default-zero omitted fields", () => {
    const bytes = encodeSyntheticHulobj([
      {
        verts: [
          [0, 0, 0],
          [10, 0, 0],
          [0, 10, 0],
          [0, 0, 10]
        ],
        tris: [
          [0, 1, 2],
          [0, 1, 3],
          [1, 2, 3],
          [2, 0, 3]
        ]
      }
    ]);

    const res = parseHulobjBytes(bytes);
    expect(res.hulls).toHaveLength(1);
    expect(res.totalVerts).toBe(4);
    expect(res.totalTris).toBe(4);
    expect(Array.from(res.hulls[0].positions)).toEqual([
      0, 0, 0,
      10, 0, 0,
      0, 10, 0,
      0, 0, 10
    ]);
    expect(Array.from(res.hulls[0].indices)).toEqual([
      0, 1, 2,
      0, 1, 3,
      1, 2, 3,
      2, 0, 3
    ]);
  });

  it("supports multiple convex-hull sub-meshes and drops out-of-range triangle indices", () => {
    const bytes = encodeSyntheticHulobj([
      {
        verts: [[0, 0, 0], [5, 0, 0], [0, 5, 0]],
        tris: [[0, 1, 2], [0, 1, 99]] // second triangle out-of-range
      },
      {
        verts: [[10, 0, 0], [15, 0, 0], [10, 5, 0]],
        tris: [[0, 1, 2]]
      }
    ]);

    const res = parseHulobjBytes(bytes);
    expect(res.hulls).toHaveLength(2);
    expect(res.totalTris).toBe(2);
    expect(res.totalVerts).toBe(6);

    const built = buildHulobjGroup(bytes, 0x22d3ee);
    expect(built.hullCount).toBe(2);
    expect(built.meshes).toHaveLength(2);
    expect(built.group.userData.isHullHelper).toBe(true);
    expect(built.meshes[0].userData.isHullHelper).toBe(true);
  });

  it("returns empty result for empty or malformed buffers", () => {
    expect(parseHulobjBytes(new Uint8Array(0)).hulls).toHaveLength(0);
    expect(parseHulobjBytes(null).hulls).toHaveLength(0);
  });
});

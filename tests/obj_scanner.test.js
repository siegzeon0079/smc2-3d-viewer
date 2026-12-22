import { describe, expect, it } from "vitest";
import { parseMtlBytes, scanObjBytes } from "../src/obj_scanner.js";

const enc = (s) => new TextEncoder().encode(s);

describe("obj_scanner", () => {
  it("parses .mtl diffuse colors and opacity (d and Tr)", () => {
    const mtl = parseMtlBytes(enc([
      "# Synthetic MTL",
      "newmtl Steel",
      "Kd 0.25 0.50 0.75",
      "d 0.8",
      "newmtl Glass",
      "Kd 1.0 1.0 1.0",
      "Tr 0.7"
    ].join("\n")));

    expect(mtl.Steel.color).toEqual([0.25, 0.5, 0.75]);
    expect(mtl.Steel.opacity).toBeCloseTo(0.8, 5);
    expect(mtl.Glass.opacity).toBeCloseTo(0.3, 5);
  });

  it("scans unindexed triangles with normals, scientific notation, and multiple materials", () => {
    const objText = [
      "# Synthetic Sysmac-style OBJ",
      "v 0 0 0",
      "v 1.5e1 0 0",
      "v 0 2.0e1 0",
      "v 0 0 10",
      "vn 0 0 1",
      "vn 0 0 1",
      "vn 0 0 1",
      "usemtl MatA",
      "f 1//1 2//2 3//3",
      "usemtl MatB",
      "f 1 2 3 4" // quad -> fan-triangulated into 2 triangles
    ].join("\r\n");

    const res = scanObjBytes(enc(objText));
    expect(res.vertCount).toBe(4);
    expect(res.triCount).toBe(3);

    const gA = res.groups.get("MatA");
    expect(gA.pos.length).toBe(9);
    expect(gA.pos[3]).toBeCloseTo(15, 5);
    expect(gA.norm).not.toBeNull();
    expect(gA.norm[2]).toBeCloseTo(1, 5);

    const gB = res.groups.get("MatB");
    expect(gB.pos.length).toBe(18); // 2 triangles * 9 floats
    expect(gB.norm).toBeNull();
  });
});

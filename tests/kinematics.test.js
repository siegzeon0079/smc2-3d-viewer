import { describe, expect, it } from "vitest";
import * as THREE from "three";
import {
  ARROW_VECTORS,
  applyControlValue,
  applyTransform3DToObject,
  computeAxisBounds,
  getRotateSign,
  matchesPartName,
  parsePoseValue,
  parseStrokeProperty,
  solveFourBarLinkage,
  zyzEulerDegToQuaternion
} from "../src/kinematics.js";

describe("kinematics (W618-E1-10 Z-up / Z-Y-Z Euler)", () => {
  it("maps SelectedArrowType 0..5 to exact unit axes", () => {
    expect(ARROW_VECTORS["0"]).toEqual([1, 0, 0]);
    expect(ARROW_VECTORS["1"]).toEqual([-1, 0, 0]);
    expect(ARROW_VECTORS["2"]).toEqual([0, 1, 0]);
    expect(ARROW_VECTORS["3"]).toEqual([0, -1, 0]);
    expect(ARROW_VECTORS["4"]).toEqual([0, 0, 1]);
    expect(ARROW_VECTORS["5"]).toEqual([0, 0, -1]);
  });

  it("computes exact intrinsic Z-Y-Z Euler quaternions", () => {
    const qId = zyzEulerDegToQuaternion(0, 0, 0);
    expect(qId.w).toBeCloseTo(1, 5);

    // (-90, 90, 90) = +90 deg about +X: +X -> +X, +Y -> +Z, +Z -> -Y
    const qRotX = zyzEulerDegToQuaternion(-90, 90, 90);
    const vx = new THREE.Vector3(1, 0, 0).applyQuaternion(qRotX);
    const vy = new THREE.Vector3(0, 1, 0).applyQuaternion(qRotX);
    const vz = new THREE.Vector3(0, 0, 1).applyQuaternion(qRotX);
    expect(vx.x).toBeCloseTo(1, 5);
    expect(vy.z).toBeCloseTo(1, 5);
    expect(vz.y).toBeCloseTo(-1, 5);

    // (90, 0, 0) = +90 deg about +Z: +X -> +Y
    const qRotZ = zyzEulerDegToQuaternion(90, 0, 0);
    const vxz = new THREE.Vector3(1, 0, 0).applyQuaternion(qRotZ);
    expect(vxz.x).toBeCloseTo(0, 5);
    expect(vxz.y).toBeCloseTo(1, 5);
  });

  it("parses space-separated and object poses", () => {
    expect(parsePoseValue("0 -1000 200 -90 90 90")).toEqual({
      X: 0, Y: -1000, Z: 200, Yaw: -90, Pitch: 90, Roll: 90
    });
    expect(parsePoseValue({ X: 10, Y: 20, Z: 30, Yaw: 45 })).toEqual({
      X: 10, Y: 20, Z: 30, Yaw: 45, Pitch: 0, Roll: 0
    });
  });

  it("applies SOAP Transform3D basis and offset", () => {
    const obj = new THREE.Group();
    applyTransform3DToObject(obj, {
      offset: [212, -80, 123],
      xAxis: [1, 0, 0],
      yAxis: [0, 0, -1]
    });
    expect(obj.position.toArray()).toEqual([212, -80, 123]);
    const localY = new THREE.Vector3(0, 1, 0).applyQuaternion(obj.quaternion);
    const localZ = new THREE.Vector3(0, 0, 1).applyQuaternion(obj.quaternion);
    expect(localY.z).toBeCloseTo(-1, 5);
    expect(localZ.y).toBeCloseTo(1, 5);
  });

  it("resolves Rotate Direction English-first with Japanese fallback", () => {
    expect(getRotateSign({ "Rotate Axis:Rotate Direction": "Cw" })).toBe(-1);
    expect(getRotateSign({ "Rotate Axis:Rotate Direction": "Ccw" })).toBe(1);
    expect(getRotateSign({ "回転軸:回転方向": "Cw" })).toBe(-1);
    // English takes precedence if both exist
    expect(getRotateSign({ "Rotate Axis:Rotate Direction": "Ccw", "回転軸:回転方向": "Cw" })).toBe(1);
    expect(getRotateSign({})).toBe(1);
  });

  it("computes geometry-aware rail bounds for unidirectional and centered stages", () => {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(300, 40, 20));
    rail.position.set(150, 0, 0); // X: [0, 300]
    const carriageStart = new THREE.Mesh(new THREE.BoxGeometry(60, 40, 20));
    carriageStart.position.set(30, 0, 0); // X: [0, 60] -> roomPos = 240, roomNeg = 0
    const bUni = computeAxisBounds(rail, carriageStart, [1, 0, 0], 200);
    expect(bUni).toEqual({ min: 0, max: 240 });

    const carriageMid = new THREE.Mesh(new THREE.BoxGeometry(60, 40, 20));
    carriageMid.position.set(150, 0, 0); // X: [120, 180] -> roomNeg = 120, roomPos = 120
    const bBi = computeAxisBounds(rail, carriageMid, [1, 0, 0], 200);
    expect(bBi).toEqual({ min: -120, max: 120 });
  });

  it("applies linear and CW/CCW rotary control values", () => {
    const linTarget = new THREE.Group();
    applyControlValue({ type: "linear", dir: [0, 0, -1], target: linTarget }, 50);
    expect(linTarget.position.toArray()).toEqual([0, 0, -50]);

    const rotTarget = new THREE.Group();
    applyControlValue({ type: "rotate", rotSign: -1, target: rotTarget }, 90);
    expect(rotTarget.rotation.z).toBeCloseTo(-Math.PI / 2, 5);
  });

  it("applies synchronized multi-target linear controls and arbitrary rotAxis rotations", () => {
    const jaw1 = new THREE.Group();
    const jaw2 = new THREE.Group();
    applyControlValue(
      {
        type: "linear",
        targets: [
          { target: jaw1, type: "linear", dir: [0, 0, 1] },
          { target: jaw2, type: "linear", dir: [0, 0, -1] }
        ]
      },
      8
    );
    expect(jaw1.position.toArray()).toEqual([0, 0, 8]);
    expect(jaw2.position.toArray()).toEqual([0, 0, -8]);

    const arm = new THREE.Group();
    applyControlValue(
      {
        type: "rotate",
        targets: [
          { target: arm, type: "rotate", rotAxis: [1, 0, 0], rotSign: 1 }
        ]
      },
      90
    );
    const localY = new THREE.Vector3(0, 1, 0).applyQuaternion(arm.quaternion);
    expect(localY.y).toBeCloseTo(0, 5);
    expect(localY.z).toBeCloseTo(1, 5);
  });

  it("solves planar parallelogram 4-bar linkage at 0, 20, and 42 deg with link preservation and -Z symmetry", () => {
    const geom = {
      crankPivot: [0, 0, 0],
      rockerPivot: [20, 0, 0],
      crankPin0: [0, 50, 0],
      rockerPin0: [20, 50, 0]
    };
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const rockerLen0 = dist(geom.rockerPin0, geom.rockerPivot);
    const couplerLen0 = dist(geom.rockerPin0, geom.crankPin0);
    const crankLen0 = dist(geom.crankPin0, geom.crankPivot);

    for (const angle of [0, 20, 42]) {
      const pos = solveFourBarLinkage({ ...geom, axis: [0, 0, 1], crankAngleDeg: angle });
      expect(pos).not.toBeNull();
      expect(pos.rockerAngleDeg).toBeCloseTo(angle, 4);
      expect(pos.couplerAngleDeg).toBeCloseTo(0, 4);
      expect(Math.abs(dist(pos.crankPin, geom.crankPivot) - crankLen0)).toBeLessThan(1e-4);
      expect(Math.abs(dist(pos.rockerPin, geom.rockerPivot) - rockerLen0)).toBeLessThan(1e-4);
      expect(Math.abs(dist(pos.rockerPin, pos.crankPin) - couplerLen0)).toBeLessThan(1e-4);

      const mirroredGeom = {
        crankPivot: [0, 0, 0],
        rockerPivot: [-20, 0, 0],
        crankPin0: [0, 50, 0],
        rockerPin0: [-20, 50, 0]
      };
      const neg = solveFourBarLinkage({ ...mirroredGeom, axis: [0, 0, -1], crankAngleDeg: angle });
      expect(neg).not.toBeNull();
      expect(neg.rockerAngleDeg).toBeCloseTo(angle, 4);
      expect(neg.couplerAngleDeg).toBeCloseTo(0, 4);
      expect(neg.crankPin[0]).toBeCloseTo(-pos.crankPin[0], 4);
      expect(neg.crankPin[1]).toBeCloseTo(pos.crankPin[1], 4);
    }

    // Non-parallelogram unreachable configuration returns null
    const unreachable = solveFourBarLinkage({
      crankPivot: [0, 0, 0],
      rockerPivot: [100, 0, 0],
      crankPin0: [40, 0, 0],
      rockerPin0: [60, 0, 0],
      axis: [0, 0, 1],
      crankAngleDeg: 90
    });
    expect(unreachable).toBeNull();
  });

  it("preserves rest-pose assembly mode on angled parallelogram jumps to +42 and -42 deg", () => {
    const angled = {
      crankPivot: [10, 5, 0],
      rockerPivot: [27, 14, 0],
      crankPin0: [48, -35, 0],
      rockerPin0: [65, -26, 0],
      axis: [0, 0, 1]
    };
    for (const angle of [42, -42]) {
      const sol = solveFourBarLinkage({ ...angled, crankAngleDeg: angle });
      expect(sol).not.toBeNull();
      expect(Math.abs(sol.couplerAngleDeg)).toBeLessThan(1);
    }
  });

  it("locks uncrossed branch on direct jumps across [-42, +42] deg for asymmetric RG2-like 4-bar (+Z and -Z)", () => {
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    // Asymmetric near-parallelogram matching OnRobot RG2 jaw proportions
    const geomPosZ = {
      crankPivot: [54.593, 8.717, 8.605],
      rockerPivot: [71.5, 17.678, 0],
      crankPin0: [93.241, -31.307, 0],
      rockerPin0: [109.781, -21.813, 0],
      axis: [0, 0, 1]
    };
    const geomNegZ = {
      crankPivot: [54.594, 41.638, 8.605],
      rockerPivot: [71.5, 32.678, 0],
      crankPin0: [93.099, 81.766, 0],
      rockerPin0: [109.677, 72.27, 0],
      axis: [0, 0, -1]
    };

    for (const geom of [geomPosZ, geomNegZ]) {
      const crankLen0 = dist(geom.crankPin0, geom.crankPivot);
      const rockerLen0 = dist(geom.rockerPin0, geom.rockerPivot);
      const couplerLen0 = dist(geom.rockerPin0, geom.crankPin0);

      for (const angle of [-42, -20, 0, 20, 42]) {
        const sol = solveFourBarLinkage({
          ...geom,
          crankAngleDeg: angle,
          previousRockerPin: null
        });
        expect(sol).not.toBeNull();
        expect(Math.abs(sol.couplerAngleDeg)).toBeLessThan(2);
        expect(Math.abs(sol.rockerAngleDeg - angle)).toBeLessThan(2);
        expect(Math.abs(dist(sol.crankPin, geom.crankPivot) - crankLen0)).toBeLessThan(1e-4);
        expect(Math.abs(dist(sol.rockerPin, geom.rockerPivot) - rockerLen0)).toBeLessThan(1e-4);
        expect(Math.abs(dist(sol.rockerPin, sol.crankPin) - couplerLen0)).toBeLessThan(1e-4);
      }
    }
  });

  it("matches single-letter axis tokens without false substring hits", () => {
    expect(matchesPartName("finger1", "r")).toBe(false);
    expect(matchesPartName("carrier", "r")).toBe(false);
    expect(matchesPartName("r", "r")).toBe(true);
    expect(matchesPartName("axis_r", "r")).toBe(true);
    expect(matchesPartName("theta", "theta")).toBe(true);
  });

  it("parses English and Japanese stroke/length properties while skipping time", () => {
    expect(
      parseStrokeProperty({
        "Air cylinder:Cylinder Travel Time[s]": "0.5",
        "Air cylinder:Cylinder length[mm]": "13.2"
      }, 100)
    ).toBeCloseTo(13.2, 5);
    expect(
      parseStrokeProperty({
        "チャック:ストローク時間[s]": "0.5",
        "チャック:開閉ストローク幅[mm]": "60"
      }, 100)
    ).toBe(60);
    expect(parseStrokeProperty({ "Y Stage:Length": "1000" }, 100)).toBe(100);
  });
});

import * as THREE from "three";

export const ARROW_VECTORS = {
  "0": [1, 0, 0],
  "1": [-1, 0, 0],
  "2": [0, 1, 0],
  "3": [0, -1, 0],
  "4": [0, 0, 1],
  "5": [0, 0, -1]
};

/**
 * W618-E1-10 intrinsic Z-Y-Z Euler angles in degrees:
 *   R = Rz(yaw) * Ry(pitch) * Rz(roll)
 */
export function zyzEulerDegToQuaternion(yawDeg, pitchDeg, rollDeg) {
  const d2r = Math.PI / 180;
  const qz1 = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 0, 1),
    (yawDeg || 0) * d2r
  );
  const qy = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 1, 0),
    (pitchDeg || 0) * d2r
  );
  const qz2 = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 0, 1),
    (rollDeg || 0) * d2r
  );
  return qz1.multiply(qy).multiply(qz2);
}

export function parsePoseValue(pose) {
  const out = { X: 0, Y: 0, Z: 0, Yaw: 0, Pitch: 0, Roll: 0 };
  if (!pose) return out;
  if (typeof pose === "string") {
    const nums = pose.trim().split(/[\s,]+/).map(Number);
    if (nums.length >= 3 && !Number.isNaN(nums[0])) {
      out.X = nums[0] || 0;
      out.Y = nums[1] || 0;
      out.Z = nums[2] || 0;
      out.Yaw = nums[3] || 0;
      out.Pitch = nums[4] || 0;
      out.Roll = nums[5] || 0;
    }
    return out;
  }
  if (typeof pose === "object") {
    out.X = Number(pose.X) || 0;
    out.Y = Number(pose.Y) || 0;
    out.Z = Number(pose.Z) || 0;
    out.Yaw = Number(pose.Yaw) || 0;
    out.Pitch = Number(pose.Pitch) || 0;
    out.Roll = Number(pose.Roll) || 0;
  }
  return out;
}

export function applyPoseToObject(obj, pose) {
  const p = parsePoseValue(pose);
  obj.position.set(p.X, p.Y, p.Z);
  obj.quaternion.copy(zyzEulerDegToQuaternion(p.Yaw, p.Pitch, p.Roll));
}

export function applyTransform3DToObject(obj, tf) {
  if (!tf) return;
  const vx = new THREE.Vector3(tf.xAxis[0], tf.xAxis[1], tf.xAxis[2]).normalize();
  const vy = new THREE.Vector3(tf.yAxis[0], tf.yAxis[1], tf.yAxis[2]).normalize();
  const vz = new THREE.Vector3().crossVectors(vx, vy).normalize();
  vy.crossVectors(vz, vx).normalize();
  const m = new THREE.Matrix4().makeBasis(vx, vy, vz);
  obj.quaternion.setFromRotationMatrix(m);
  obj.position.set(tf.offset[0], tf.offset[1], tf.offset[2]);
}

/**
 * English-first Rotate Direction lookup (Japanese fallback only when English is absent).
 * Returns -1 for clockwise ("Cw") around +Z in right-handed Z-up, +1 otherwise.
 */
export function getRotateSign(properties) {
  const props = properties || {};
  const keys = Object.keys(props);
  const enKey = keys.find((k) => k.toLowerCase().includes("rotate direction"));
  const jpKey = enKey ? null : keys.find((k) => k.includes("回転方向"));
  const dirVal = String(props[enKey || jpKey] || "").trim().toLowerCase();
  return dirVal === "cw" ? -1 : 1;
}

/**
 * Bilingual stroke/length property lookup for AirCylinder and RobotTool models.
 * Matches English and Japanese [mm] stroke/length keys while skipping time fields.
 */
export function parseStrokeProperty(properties, fallback = 100) {
  const entries = Object.entries(properties || {});
  for (const [k, rawVal] of entries) {
    if (/time|時間/i.test(k)) continue;
    if (/(?:stroke|travel|cylinder\s*length|開閉ストローク幅|ストローク長|シリンダ長)/i.test(k)) {
      const num = parseFloat(rawVal);
      if (Number.isFinite(num) && num > 0) return num;
    }
  }
  return fallback;
}

/**
 * Part-name matcher that restricts single-letter axis hints ("x", "y", "z", "r")
 * to exact or delimited token matches so words like "finger1" do not match "r".
 */
export function matchesPartName(partKey, candidate) {
  const k = String(partKey || "").toLowerCase();
  const c = String(candidate || "").toLowerCase();
  if (!k || !c) return false;
  if (c.length <= 1) {
    if (k === c) return true;
    const escaped = c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?:^|[_\\s-])${escaped}(?:$|[_\\s-])`).test(k);
  }
  return k.includes(c);
}

/**
 * Geometry-aware travel bounds: projects parent and mover Box3 corners onto
 * normalized MoveDirection to estimate physical rail travel without trusting
 * Sysmac's generic 1000 mm template placeholder.
 */
export function computeAxisBounds(parentObj, moverObj, dir, fallbackMax = 200) {
  const d = new THREE.Vector3(dir[0] || 0, dir[1] || 0, dir[2] || 0);
  if (d.lengthSq() < 1e-6) return { min: 0, max: fallbackMax };
  d.normalize();

  const projBox = (obj) => {
    const b = new THREE.Box3().setFromObject(obj);
    if (b.isEmpty()) return null;
    const xs = [b.min.x, b.max.x];
    const ys = [b.min.y, b.max.y];
    const zs = [b.min.z, b.max.z];
    let lo = Infinity;
    let hi = -Infinity;
    for (let xi = 0; xi < 2; xi++) {
      for (let yi = 0; yi < 2; yi++) {
        for (let zi = 0; zi < 2; zi++) {
          const p = xs[xi] * d.x + ys[yi] * d.y + zs[zi] * d.z;
          if (p < lo) lo = p;
          if (p > hi) hi = p;
        }
      }
    }
    return { lo, hi, span: hi - lo };
  };

  const pb = parentObj ? projBox(parentObj) : null;
  const mb = moverObj ? projBox(moverObj) : null;
  if (pb && mb) {
    const roomPos = Math.max(0, pb.hi - mb.hi);
    const roomNeg = Math.max(0, mb.lo - pb.lo);
    if (roomPos >= 15 || roomNeg >= 15) {
      const min = roomNeg >= 15 ? -Math.round(roomNeg) : 0;
      const max = roomPos >= 15 ? Math.round(roomPos) : 0;
      if (max > min) return { min, max };
    }
    const est = Math.round(Math.max(30, Math.min(pb.span * 0.55, fallbackMax)));
    return { min: 0, max: est };
  }
  return { min: 0, max: fallbackMax };
}

function applySingleControlTarget(t, val) {
  if (!t || !t.target) return;
  if (t.type === "linear" || t.type === "bool_stroke") {
    t.target.position.set(
      t.dir[0] * val,
      t.dir[1] * val,
      t.dir[2] * val
    );
  } else if (t.type === "rotate") {
    const rad = (val * (t.rotSign || 1) * Math.PI) / 180;
    if (t.rotAxis && t.rotAxis.length === 3) {
      const axis = new THREE.Vector3(t.rotAxis[0], t.rotAxis[1], t.rotAxis[2]);
      if (axis.lengthSq() > 1e-9) {
        axis.normalize();
        t.target.quaternion.setFromAxisAngle(axis, rad);
        return;
      }
    }
    t.target.rotation.set(0, 0, rad);
  }
}

export function applyControlValue(ctrl, val) {
  ctrl.value = val;
  if (Array.isArray(ctrl.targets) && ctrl.targets.length > 0) {
    for (let i = 0; i < ctrl.targets.length; i++) {
      applySingleControlTarget(ctrl.targets[i], val);
    }
  } else {
    applySingleControlTarget(ctrl, val);
  }
  if (typeof ctrl.onApply === "function") ctrl.onApply(val);
}

const FOURBAR_EPS = 1e-9;

function vecSub(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function vecDot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function vecCross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function vecLen(a) {
  return Math.hypot(a[0], a[1], a[2]);
}

/**
 * Closed-form planar 4-bar linkage solver (pure math, WebGL-free).
 * Crank rotates about `crankPivot`; the coupler joins `crankPin0` to `rockerPin0`;
 * the rocker rotates about `rockerPivot`. All points are 3D arrays [x, y, z];
 * `axis` is the (shared) rotation axis perpendicular to the linkage plane.
 * Returns null when the linkage cannot be assembled at the requested angle.
 *
 * @param {{
 *   crankPivot: number[], rockerPivot: number[], crankPin0: number[], rockerPin0: number[],
 *   axis: number[], crankAngleDeg: number, previousRockerPin?: number[] | null
 * }} p
 * @returns {{ rockerAngleDeg: number, couplerTranslation: number[], couplerAngleDeg: number,
 *   crankPin: number[], rockerPin: number[] } | null}
 */
export function solveFourBarLinkage({
  crankPivot,
  rockerPivot,
  crankPin0,
  rockerPin0,
  axis,
  crankAngleDeg,
  previousRockerPin = null
}) {
  const alen = vecLen(axis || [0, 0, 0]);
  if (alen < FOURBAR_EPS) return null;
  const n = [axis[0] / alen, axis[1] / alen, axis[2] / alen];

  // Orthonormal basis (u, v) perpendicular to n with u x v = n.
  const seed = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const proj = vecDot(seed, n);
  let u = [seed[0] - proj * n[0], seed[1] - proj * n[1], seed[2] - proj * n[2]];
  const ul = vecLen(u);
  u = [u[0] / ul, u[1] / ul, u[2] / ul];
  const v = vecCross(n, u);

  const to2 = (p) => {
    const r = vecSub(p, crankPivot);
    return [vecDot(r, u), vecDot(r, v)];
  };
  const nOffset = (p) => vecDot(vecSub(p, crankPivot), n);
  const to3 = (p2, nOff) => [
    crankPivot[0] + u[0] * p2[0] + v[0] * p2[1] + n[0] * nOff,
    crankPivot[1] + u[1] * p2[0] + v[1] * p2[1] + n[1] * nOff,
    crankPivot[2] + u[2] * p2[0] + v[2] * p2[1] + n[2] * nOff
  ];

  const rad = (crankAngleDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const cp0 = to2(crankPin0);
  const rp0 = to2(rockerPin0);
  const piv = to2(rockerPivot);
  const c2 = [cp0[0] * cosA - cp0[1] * sinA, cp0[0] * sinA + cp0[1] * cosA];

  const rockerLen = Math.hypot(rp0[0] - piv[0], rp0[1] - piv[1]);
  const couplerLen = Math.hypot(rp0[0] - cp0[0], rp0[1] - cp0[1]);
  const dx = c2[0] - piv[0];
  const dy = c2[1] - piv[1];
  const d = Math.hypot(dx, dy);
  if (d < FOURBAR_EPS) return null;
  const tol = 1e-6 * Math.max(1, rockerLen + couplerLen);
  if (d > rockerLen + couplerLen + tol || d < Math.abs(rockerLen - couplerLen) - tol) return null;

  const a = (rockerLen * rockerLen - couplerLen * couplerLen + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, rockerLen * rockerLen - a * a));
  const mx = piv[0] + (a * dx) / d;
  const my = piv[1] + (a * dy) / d;
  const candA = [mx + (h * -dy) / d, my + (h * dx) / d];
  const candB = [mx - (h * -dy) / d, my - (h * dx) / d];

  // Lock assembly branch via rest-pose 2D cross-product sign of triangle (B0, D, C0):
  // B = crank pin, D = rocker ground pivot, C = rocker pin.
  const cross2 = (bPt, cPt) =>
    (piv[0] - bPt[0]) * (cPt[1] - bPt[1]) - (piv[1] - bPt[1]) * (cPt[0] - bPt[0]);
  const restSign = Math.sign(cross2(cp0, rp0));
  const signA = Math.sign(cross2(c2, candA));
  const signB = Math.sign(cross2(c2, candB));

  let d2;
  if (restSign !== 0 && signA !== signB && (signA === restSign || signB === restSign)) {
    d2 = signA === restSign ? candA : candB;
  } else {
    const ref = previousRockerPin ? to2(previousRockerPin) : rp0;
    const distA = Math.hypot(candA[0] - ref[0], candA[1] - ref[1]);
    const distB = Math.hypot(candB[0] - ref[0], candB[1] - ref[1]);
    d2 = distA <= distB ? candA : candB;
  }

  const ang = (p, q) => Math.atan2(p[0] * q[1] - p[1] * q[0], p[0] * q[0] + p[1] * q[1]);
  const rockerRad = ang([rp0[0] - piv[0], rp0[1] - piv[1]], [d2[0] - piv[0], d2[1] - piv[1]]);
  const couplerRad = ang(
    [rp0[0] - cp0[0], rp0[1] - cp0[1]],
    [d2[0] - c2[0], d2[1] - c2[1]]
  );

  const crankPinOut = to3(c2, nOffset(crankPin0));
  return {
    rockerAngleDeg: (rockerRad * 180) / Math.PI,
    couplerTranslation: vecSub(crankPinOut, crankPin0),
    couplerAngleDeg: (couplerRad * 180) / Math.PI,
    crankPin: crankPinOut,
    rockerPin: to3(d2, nOffset(rockerPin0))
  };
}

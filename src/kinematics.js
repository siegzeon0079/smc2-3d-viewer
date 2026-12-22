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
}

import * as THREE from "three";

export function parseMtlBytes(bytes) {
  const text = new TextDecoder("utf-8").decode(bytes);
  const mats = {};
  let current = null;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line[0] === "#") continue;
    const parts = line.split(/\s+/);
    const kw = parts[0];
    if (kw === "newmtl") {
      current = parts.slice(1).join(" ");
      mats[current] = { color: [0.68, 0.73, 0.8], opacity: 1.0 };
    } else if (current && kw === "Kd" && parts.length >= 4) {
      mats[current].color = [
        Math.max(0, Math.min(1, parseFloat(parts[1]) || 0)),
        Math.max(0, Math.min(1, parseFloat(parts[2]) || 0)),
        Math.max(0, Math.min(1, parseFloat(parts[3]) || 0))
      ];
    } else if (current && (kw === "d" || kw === "Tr") && parts.length >= 2) {
      const val = parseFloat(parts[1]);
      if (!Number.isNaN(val)) {
        mats[current].opacity = kw === "Tr" ? 1 - val : val;
      }
    }
  }
  return mats;
}

/**
 * Zero-string-allocation ASCII Uint8Array Wavefront .obj scanner.
 * Returns raw Float32Array buffers per material group (WebGL-free, Node-testable).
 */
export function scanObjBytes(bytes) {
  const len = bytes.length;
  const verts = [];
  const norms = [];
  const rawGroups = new Map();
  let activeMat = "__default__";

  function getGroup(name) {
    let g = rawGroups.get(name);
    if (!g) {
      g = { pos: [], norm: [] };
      rawGroups.set(name, g);
    }
    return g;
  }

  const decoder = new TextDecoder("ascii");
  let i = 0;
  let triCount = 0;
  const parsedV = [];
  const parsedN = [];
  let cursor = 0;

  function scanFloat(end) {
    while (cursor < end && (bytes[cursor] === 32 || bytes[cursor] === 9)) cursor++;
    if (cursor >= end) return NaN;
    let sign = 1;
    if (bytes[cursor] === 45) {
      sign = -1;
      cursor++;
    } else if (bytes[cursor] === 43) {
      cursor++;
    }
    let val = 0;
    let hasDigit = false;
    while (cursor < end) {
      const d = bytes[cursor] - 48;
      if (d < 0 || d > 9) break;
      val = val * 10 + d;
      hasDigit = true;
      cursor++;
    }
    if (cursor < end && bytes[cursor] === 46) {
      cursor++;
      let frac = 0.1;
      while (cursor < end) {
        const d = bytes[cursor] - 48;
        if (d < 0 || d > 9) break;
        val += d * frac;
        frac *= 0.1;
        hasDigit = true;
        cursor++;
      }
    }
    if (!hasDigit) return NaN;
    if (cursor < end && (bytes[cursor] === 101 || bytes[cursor] === 69)) {
      cursor++;
      let eSign = 1;
      if (cursor < end && bytes[cursor] === 45) {
        eSign = -1;
        cursor++;
      } else if (cursor < end && bytes[cursor] === 43) {
        cursor++;
      }
      let exp = 0;
      while (cursor < end) {
        const d = bytes[cursor] - 48;
        if (d < 0 || d > 9) break;
        exp = exp * 10 + d;
        cursor++;
      }
      val *= Math.pow(10, eSign * exp);
    }
    return sign * val;
  }

  function scanInt(end) {
    if (cursor >= end) return NaN;
    let sign = 1;
    if (bytes[cursor] === 45) {
      sign = -1;
      cursor++;
    } else if (bytes[cursor] === 43) {
      cursor++;
    }
    let val = 0;
    let hasDigit = false;
    while (cursor < end) {
      const d = bytes[cursor] - 48;
      if (d < 0 || d > 9) break;
      val = val * 10 + d;
      hasDigit = true;
      cursor++;
    }
    return hasDigit ? sign * val : NaN;
  }

  while (i < len) {
    let end = i;
    while (end < len && bytes[end] !== 10) end++;
    let lineEnd = end;
    if (lineEnd > i && bytes[lineEnd - 1] === 13) lineEnd--;
    let s = i;
    while (s < lineEnd && (bytes[s] === 32 || bytes[s] === 9)) s++;
    i = end + 1;
    if (s >= lineEnd || bytes[s] === 35) continue;

    const c0 = bytes[s];
    const c1 = s + 1 < lineEnd ? bytes[s + 1] : 0;

    if (c0 === 118 && c1 === 32) {
      cursor = s + 2;
      const x = scanFloat(lineEnd);
      const y = scanFloat(lineEnd);
      const z = scanFloat(lineEnd);
      if (!Number.isNaN(z)) verts.push(x, y, z);
    } else if (c0 === 118 && c1 === 110 && bytes[s + 2] === 32) {
      cursor = s + 3;
      const x = scanFloat(lineEnd);
      const y = scanFloat(lineEnd);
      const z = scanFloat(lineEnd);
      if (!Number.isNaN(z)) norms.push(x, y, z);
    } else if (c0 === 102 && c1 === 32) {
      cursor = s + 2;
      parsedV.length = 0;
      parsedN.length = 0;
      const vCount = verts.length / 3;
      const nCount = norms.length / 3;
      while (cursor < lineEnd) {
        while (cursor < lineEnd && (bytes[cursor] === 32 || bytes[cursor] === 9)) cursor++;
        if (cursor >= lineEnd) break;
        let vi = scanInt(lineEnd);
        if (Number.isNaN(vi)) {
          while (cursor < lineEnd && bytes[cursor] !== 32 && bytes[cursor] !== 9) cursor++;
          continue;
        }
        vi = vi < 0 ? vCount + vi : vi - 1;
        let ni = -1;
        if (cursor < lineEnd && bytes[cursor] === 47) {
          cursor++;
          if (cursor < lineEnd && bytes[cursor] !== 47 && bytes[cursor] !== 32 && bytes[cursor] !== 9) {
            scanInt(lineEnd);
          }
          if (cursor < lineEnd && bytes[cursor] === 47) {
            cursor++;
            const rawNi = scanInt(lineEnd);
            if (!Number.isNaN(rawNi)) ni = rawNi < 0 ? nCount + rawNi : rawNi - 1;
          }
        }
        while (cursor < lineEnd && bytes[cursor] !== 32 && bytes[cursor] !== 9) cursor++;
        parsedV.push(vi);
        parsedN.push(ni);
      }
      if (parsedV.length < 3) continue;
      const g = getGroup(activeMat);
      for (let k = 1; k + 1 < parsedV.length; k++) {
        const i0 = parsedV[0] * 3;
        const i1 = parsedV[k] * 3;
        const i2 = parsedV[k + 1] * 3;
        g.pos.push(
          verts[i0] || 0, verts[i0 + 1] || 0, verts[i0 + 2] || 0,
          verts[i1] || 0, verts[i1 + 1] || 0, verts[i1 + 2] || 0,
          verts[i2] || 0, verts[i2 + 1] || 0, verts[i2 + 2] || 0
        );
        const n0 = parsedN[0] * 3;
        const n1 = parsedN[k] * 3;
        const n2 = parsedN[k + 1] * 3;
        if (n0 >= 0 && n1 >= 0 && n2 >= 0 && n2 + 2 < norms.length) {
          g.norm.push(
            norms[n0], norms[n0 + 1], norms[n0 + 2],
            norms[n1], norms[n1 + 1], norms[n1 + 2],
            norms[n2], norms[n2 + 1], norms[n2 + 2]
          );
        }
        triCount++;
      }
    } else if (c0 === 117 && lineEnd - s > 7) {
      const str = decoder.decode(bytes.subarray(s, lineEnd)).trim();
      if (str.startsWith("usemtl ")) {
        activeMat = str.slice(7).trim() || "__default__";
      }
    }
  }

  const groups = new Map();
  for (const [name, g] of rawGroups.entries()) {
    if (g.pos.length === 0) continue;
    groups.set(name, {
      pos: new Float32Array(g.pos),
      norm: g.norm.length === g.pos.length ? new Float32Array(g.norm) : null
    });
  }
  return { groups, triCount, vertCount: verts.length / 3 };
}

export function buildObjGroupFromScan(scanResult, mtlMap, fallbackColorHex = 0x94a3b8) {
  const { groups, triCount, vertCount } = scanResult;
  const root = new THREE.Group();
  for (const [matName, g] of groups.entries()) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(g.pos, 3));
    if (g.norm) {
      geo.setAttribute("normal", new THREE.BufferAttribute(g.norm, 3));
    } else {
      geo.computeVertexNormals();
    }
    const mInfo = mtlMap && mtlMap[matName];
    const color = mInfo
      ? new THREE.Color(mInfo.color[0], mInfo.color[1], mInfo.color[2])
      : new THREE.Color(fallbackColorHex);
    const opacity = mInfo ? mInfo.opacity : 1.0;
    const mat = new THREE.MeshStandardMaterial({
      color,
      metalness: 0.25,
      roughness: 0.52,
      transparent: opacity < 0.99,
      opacity,
      side: THREE.DoubleSide
    });
    root.add(new THREE.Mesh(geo, mat));
  }
  return { group: root, triCount, vertCount };
}

export function buildObjGroup(bytes, mtlMap, fallbackColorHex = 0x94a3b8) {
  return buildObjGroupFromScan(scanObjBytes(bytes), mtlMap, fallbackColorHex);
}

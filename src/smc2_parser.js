import { unzip } from "fflate";
import { ARROW_VECTORS } from "./kinematics.js";

export function unzipBytes(u8) {
  return new Promise((resolve, reject) => {
    unzip(u8, (err, data) => (err ? reject(err) : resolve(data)));
  });
}

export function inspectOuterZip(entries) {
  const filenames = Object.keys(entries || {});
  const hasDirectSim = filenames.some((n) => {
    const l = n.replace(/\\/g, "/").toLowerCase();
    return l.endsWith(".oem") || l.startsWith("cad/") || l.includes("/cad/");
  });
  if (hasDirectSim) {
    return { kind: "smc2", smc2Names: [] };
  }
  const smc2Names = filenames.filter((n) => n.toLowerCase().endsWith(".smc2"));
  if (smc2Names.length === 1) return { kind: "zip_single", smc2Names };
  if (smc2Names.length > 1) return { kind: "zip_multi", smc2Names };
  return { kind: "empty", smc2Names: [] };
}

export function decodeDotNetArgb(valStr) {
  const n = Number(valStr);
  if (!Number.isFinite(n) || Number.isNaN(n)) return null;
  const u = n >>> 0;
  const a = ((u >>> 24) & 0xff) / 255;
  const r = ((u >>> 16) & 0xff) / 255;
  const g = ((u >>> 8) & 0xff) / 255;
  const b = (u & 0xff) / 255;
  return { r, g, b, opacity: a > 0 ? a : 1.0 };
}

export function extractXmlTagPayload(text, tagName) {
  const openIdx = text.indexOf("<" + tagName);
  if (openIdx < 0) return { payload: null, stripped: text };
  const openEnd = text.indexOf(">", openIdx);
  if (openEnd < 0) return { payload: null, stripped: text };
  if (text[openEnd - 1] === "/") {
    return { payload: "", stripped: text.slice(0, openIdx) + text.slice(openEnd + 1) };
  }
  const closeTag = "</" + tagName + ">";
  const closeIdx = text.indexOf(closeTag, openEnd + 1);
  if (closeIdx < 0) return { payload: null, stripped: text };
  const payload = text.slice(openEnd + 1, closeIdx);
  const stripped = text.slice(0, openIdx) + text.slice(closeIdx + closeTag.length);
  return { payload, stripped };
}

// Lightweight zero-dependency XML tree fallback for Node/Vitest when DOMParser is absent
function parseXmlFallback(xmlText) {
  const clean = xmlText
    .replace(/<\?[\s\S]*?\?>/g, "")
    .replace(/<!--[\s\S]*?-->/g, "");
  const root = { tagName: "#root", localName: "#root", attrs: {}, children: [], textParts: [] };
  const stack = [root];
  const tokenRe = /<(\/?)([^\s/>]+)([^>]*?)(\/?)>|([^<]+)/g;
  let match;

  while ((match = tokenRe.exec(clean)) !== null) {
    if (match[5] !== undefined) {
      stack[stack.length - 1].textParts.push(match[5]);
      continue;
    }
    const isClose = match[1] === "/";
    const rawTag = match[2];
    const attrStr = match[3] || "";
    const isSelfClose = match[4] === "/";

    if (isClose) {
      if (stack.length > 1) stack.pop();
      continue;
    }

    const attrs = {};
    const attrRe = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let am;
    while ((am = attrRe.exec(attrStr)) !== null) {
      attrs[am[1]] = am[2] !== undefined ? am[2] : am[3];
    }
    const node = {
      tagName: rawTag,
      localName: rawTag.includes(":") ? rawTag.split(":").pop() : rawTag,
      attrs,
      children: [],
      textParts: [],
      getAttribute(k) {
        return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null;
      },
      get textContent() {
        return this.textParts.join("") + this.children.map((c) => c.textContent).join("");
      },
      getElementsByTagName() {
        const out = [];
        const walk = (n) => {
          for (const ch of n.children) {
            out.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return out;
      }
    };
    stack[stack.length - 1].children.push(node);
    if (!isSelfClose) stack.push(node);
  }
  return root.children[0] || null;
}

export function parseXmlString(text, customParseXml) {
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (customParseXml) return customParseXml(clean);
  if (typeof globalThis.DOMParser !== "undefined") {
    try {
      const doc = new globalThis.DOMParser().parseFromString(clean, "application/xml");
      if (doc.querySelector("parsererror")) return null;
      return doc.documentElement;
    } catch {
      return null;
    }
  }
  return parseXmlFallback(clean);
}

export function parseXmlBytes(bytes, customParseXml) {
  const text = new TextDecoder("utf-8").decode(bytes);
  return parseXmlString(text, customParseXml);
}

function xmlLocalName(el) {
  if (!el) return "";
  if (el.localName) return el.localName;
  return el.tagName ? el.tagName.split(":").pop() : "";
}

function findChild(parent, tag) {
  if (!parent || !parent.children) return null;
  for (let i = 0; i < parent.children.length; i++) {
    if (xmlLocalName(parent.children[i]) === tag) return parent.children[i];
  }
  return null;
}

function findChildren(parent, tag) {
  const out = [];
  if (!parent || !parent.children) return out;
  for (let i = 0; i < parent.children.length; i++) {
    if (xmlLocalName(parent.children[i]) === tag) out.push(parent.children[i]);
  }
  return out;
}

function findText(parent, tag) {
  const el = findChild(parent, tag);
  return el && el.textContent ? el.textContent.trim() : "";
}

function parsePoseElement(el) {
  if (!el) return null;
  if (el.children && el.children.length > 0) {
    const out = {};
    for (let i = 0; i < el.children.length; i++) {
      const c = el.children[i];
      const n = parseFloat(c.textContent.trim());
      out[xmlLocalName(c)] = Number.isNaN(n) ? c.textContent.trim() : n;
    }
    return out;
  }
  const txt = (el.textContent || "").trim();
  return txt || null;
}

export function parseModelDataXml(bytes, customParseXml) {
  const root = parseXmlBytes(bytes, customParseXml);
  if (!root) return null;
  let md = xmlLocalName(root) === "ModelData" ? root : null;
  if (!md) {
    const all = root.getElementsByTagName("*");
    for (let i = 0; i < all.length; i++) {
      if (xmlLocalName(all[i]) === "ModelData") {
        md = all[i];
        break;
      }
    }
  }
  if (!md) return null;

  const dep = findChild(md, "DependingData") || md;
  const mech = findChild(md, "MechanicalData") || md;

  const variables = [];
  const varList = findChild(dep, "VariableList");
  if (varList) {
    for (const vEl of findChildren(varList, "Variable")) {
      let valueType = "";
      const subs = vEl.getElementsByTagName("*");
      for (let i = 0; i < subs.length; i++) {
        if (xmlLocalName(subs[i]) === "ValueType") {
          valueType = (subs[i].textContent || "").trim();
          break;
        }
      }
      variables.push({
        name: findText(vEl, "VariableName"),
        value_type: valueType,
        is_rotate: findText(vEl, "IsRotate").toLowerCase() === "true",
        axis_tracking_id: findText(vEl, "AxisTrackingId"),
        convert_coefficient: parseFloat(findText(vEl, "ConvertCoefficient")) || 1,
        description: findText(vEl, "Description")
      });
    }
  }

  const move_directions = [];
  const moveEl = findChild(mech, "MoveDirection");
  if (moveEl) {
    for (const valEl of findChildren(moveEl, "Value")) {
      const key = (
        findText(valEl, "Key") ||
        valEl.getAttribute("key") ||
        valEl.getAttribute("Key") ||
        ""
      ).trim();
      let vecSrc = valEl;
      if (!findChild(valEl, "X") && valEl.children) {
        for (let i = 0; i < valEl.children.length; i++) {
          if (findChild(valEl.children[i], "X")) {
            vecSrc = valEl.children[i];
            break;
          }
        }
      }
      const arrow = findText(valEl, "SelectedArrowType");
      let dir = [
        parseFloat(findText(vecSrc, "X")) || 0,
        parseFloat(findText(vecSrc, "Y")) || 0,
        parseFloat(findText(vecSrc, "Z")) || 0
      ];
      if (dir[0] === 0 && dir[1] === 0 && dir[2] === 0 && ARROW_VECTORS[arrow]) {
        dir = ARROW_VECTORS[arrow].slice();
      }
      move_directions.push({ key, direction: dir, arrow_type: arrow });
    }
  }

  const rotate_axes = [];
  const rotEl = findChild(mech, "RotateAxis");
  if (rotEl) {
    for (const axEl of findChildren(rotEl, "Axis")) {
      const entry = {
        key: (
          findText(axEl, "Key") ||
          axEl.getAttribute("key") ||
          axEl.getAttribute("Key") ||
          ""
        ).trim()
      };
      const poseSrc = findChild(axEl, "Value") || axEl;
      for (const f of ["X", "Y", "Z", "Yaw", "Pitch", "Roll"]) {
        const c = findChild(poseSrc, f);
        if (c) entry[f] = parseFloat(c.textContent.trim()) || 0;
      }
      rotate_axes.push(entry);
    }
  }

  const properties = {};
  const propList = findChild(mech, "PropertyList");
  if (propList) {
    for (const pEl of findChildren(propList, "Property")) {
      const d = findText(pEl, "Description");
      const v = findText(pEl, "Value");
      if (d && v) properties[d] = v;
    }
  }

  return {
    mecha_type: findText(mech, "MechaType"),
    file_version: findText(mech, "FileVersion"),
    local_position: parsePoseElement(findChild(dep, "LocalPosition")),
    world_position: parsePoseElement(findChild(dep, "WorldPosition")),
    variables,
    move_directions,
    rotate_axes,
    properties
  };
}

function parseSoapVec3(el) {
  if (!el) return null;
  const x = parseFloat(findText(el, "X"));
  const y = parseFloat(findText(el, "Y"));
  const z = parseFloat(findText(el, "Z"));
  if (Number.isNaN(x) && Number.isNaN(y) && Number.isNaN(z)) return null;
  return [Number.isNaN(x) ? 0 : x, Number.isNaN(y) ? 0 : y, Number.isNaN(z) ? 0 : z];
}

function resolveSoapTransform3D(root, refHref) {
  if (!root || !refHref) return null;
  const targetId = refHref.replace(/^#/, "").trim();
  if (!targetId) return null;
  const all = root.getElementsByTagName("*");
  let tEl = null;
  for (let i = 0; i < all.length; i++) {
    if (all[i].getAttribute("id") === targetId) {
      tEl = all[i];
      break;
    }
  }
  if (!tEl) return null;
  const offset = parseSoapVec3(findChild(tEl, "Offset")) || [0, 0, 0];
  const xAxis = parseSoapVec3(findChild(tEl, "XAxis")) || [1, 0, 0];
  const yAxis = parseSoapVec3(findChild(tEl, "YAxis")) || [0, 1, 0];
  return { offset, xAxis, yAxis };
}

export function parseSoapPrimitiveXml(bytes, typeName, customParseXml) {
  let text = new TextDecoder("utf-8").decode(bytes);
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);

  let objBytes = null;
  let mtlBytes = null;
  const isCadData = typeName.toLowerCase() === "caddata";

  if (isCadData || text.includes("<WavefrontData")) {
    const wf = extractXmlTagPayload(text, "WavefrontData");
    if (wf.payload) objBytes = new TextEncoder().encode(wf.payload);
    text = wf.stripped;
    const mt = extractXmlTagPayload(text, "MaterialData");
    if (mt.payload) mtlBytes = new TextEncoder().encode(mt.payload);
    text = mt.stripped;
    const ex = extractXmlTagPayload(text, "ExtendedPolygonData");
    text = ex.stripped;
  }

  const root = parseXmlString(text, customParseXml);
  if (!root) {
    return isCadData && objBytes ? { type: typeName, objBytes, mtlBytes, visible: true } : null;
  }

  const out = {
    type: typeName,
    local_position: null,
    offsetTransform: null,
    drawTransform: null,
    visible: true,
    width: 40,
    depth: 40,
    height: 40,
    radius: 15,
    argb: null,
    objBytes,
    mtlBytes
  };

  const all = root.getElementsByTagName("*");
  let offsetHref = null;
  let drawHref = null;
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    const tag = xmlLocalName(el);
    const txt = (el.textContent || "").trim();
    if (tag === "Offset" && el.getAttribute("href") && !offsetHref) offsetHref = el.getAttribute("href");
    if (tag === "DrawTransform" && el.getAttribute("href") && !drawHref) drawHref = el.getAttribute("href");
    if (tag === "Visible") out.visible = txt.toLowerCase() !== "false";
    if (tag === "LocalPosition" && txt) out.local_position = txt;
    if ((tag === "DX" || tag === "Width" || tag === "SizeX" || tag === "LengthX") && !Number.isNaN(parseFloat(txt))) {
      out.width = parseFloat(txt);
    }
    if ((tag === "DY" || tag === "Depth" || tag === "SizeY" || tag === "LengthY") && !Number.isNaN(parseFloat(txt))) {
      out.depth = parseFloat(txt);
    }
    if ((tag === "DZ" || tag === "Height" || tag === "SizeZ" || tag === "LengthZ") && !Number.isNaN(parseFloat(txt))) {
      out.height = parseFloat(txt);
    }
    if ((tag === "Radius" || tag === "radius") && !Number.isNaN(parseFloat(txt))) {
      out.radius = parseFloat(txt);
    }
    if (tag === "Color") {
      const valTxt = findText(el, "value");
      if (valTxt) out.argb = decodeDotNetArgb(valTxt);
    }
  }
  if (offsetHref) out.offsetTransform = resolveSoapTransform3D(root, offsetHref);
  if (drawHref) out.drawTransform = resolveSoapTransform3D(root, drawHref);
  return out;
}

function normalizeVec3(v, fallback = [0, 0, 1]) {
  if (!v) return [...fallback];
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len < 1e-9) return [...fallback];
  return [v[0] / len, v[1] / len, v[2] / len];
}

function crossVec3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
}

function cleanCustomItemKey(raw) {
  return String(raw || "")
    .replace(/\.(step|stp|obj)$/i, "")
    .trim();
}

export function parseCustomMechanicsXml(bytes, customParseXml) {
  const root = parseXmlBytes(bytes, customParseXml);
  if (!root) return null;

  const all = root.getElementsByTagName("*");
  const byId = new Map();
  let cmRoot = null;
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    const id = el.getAttribute("id");
    if (id) byId.set(id, el);
    if (!cmRoot && xmlLocalName(el) === "CustomMechanics") cmRoot = el;
  }

  const resolveRef = (el) => {
    if (!el) return null;
    const href = el.getAttribute("href");
    if (href && href.startsWith("#")) {
      return byId.get(href.slice(1).trim()) || null;
    }
    return el;
  };

  const resolveChildText = (parentEl, tagName) => {
    const ch = findChild(parentEl, tagName);
    const resolved = resolveRef(ch);
    return resolved ? (resolved.textContent || "").trim() : "";
  };

  let offsetHref = null;
  let visible = true;
  let jointCount = 0;
  const partNamesByFile = new Map();
  const partOffsetsByFile = new Map();
  const directionByKey = new Map();
  const hingeJoints = [];
  const parentChildJoints = [];
  const motionPartByIndex = new Map();
  const motionItemsByIndex = new Map();

  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    const tag = xmlLocalName(el);
    if (tag === "Offset" && el.getAttribute("href") && !offsetHref) {
      offsetHref = el.getAttribute("href");
    } else if (tag === "Visible") {
      const txt = (el.textContent || "").trim().toLowerCase();
      if (txt === "false") visible = false;
    } else if (tag === "MechanicsJointItemCount") {
      const n = parseInt((el.textContent || "").trim(), 10);
      if (!Number.isNaN(n)) jointCount = n;
    } else if (tag === "CustomMechanicsItem") {
      const wfName = resolveChildText(el, "WavefrontFileName");
      if (!wfName) continue;
      const itemKey = resolveChildText(el, "ItemKey");
      const baseFile = wfName.split(/[\\/]/).pop().toLowerCase();
      const cleanName = cleanCustomItemKey(itemKey || baseFile);
      if (baseFile && cleanName) {
        partNamesByFile.set(baseFile, cleanName);
      }
      const partOffsetEl = findChild(el, "PartsOffset");
      if (partOffsetEl && partOffsetEl.getAttribute("href")) {
        const tf = resolveSoapTransform3D(root, partOffsetEl.getAttribute("href"));
        if (tf) partOffsetsByFile.set(baseFile, tf);
      }
    } else if (tag === "MechanicsJointItem") {
      const settingEl = resolveRef(findChild(el, "JointSettingModel"));
      if (!settingEl) continue;
      const jointType = resolveChildText(settingEl, "JointType");
      const selectedKey = (childName) => {
        const sel = resolveRef(findChild(el, childName));
        if (!sel) return "";
        let txt = (sel.textContent || "").trim();
        if (!txt) {
          const keyEl = findChild(sel, "ItemKey");
          txt = keyEl ? (resolveRef(keyEl).textContent || "").trim() : "";
        }
        return cleanCustomItemKey(txt);
      };
      if (/^(parentchild|fixed)$/i.test(jointType)) {
        const parentKey = selectedKey("Target1_SelectedParts");
        const childKey = selectedKey("Target2_SelectedParts");
        if (parentKey && childKey) {
          parentChildJoints.push({
            parent: parentKey,
            child: childKey,
            jointType
          });
        }
        continue;
      }
      if (!/^hinge$/i.test(jointType)) continue;
      const jpEl = findChild(settingEl, "JointPoint");
      const jp =
        jpEl && jpEl.getAttribute("href")
          ? resolveSoapTransform3D(root, jpEl.getAttribute("href"))
          : null;
      const point = jp ? [...jp.offset] : [0, 0, 0];
      const axis = jp
        ? normalizeVec3(
            crossVec3(normalizeVec3(jp.xAxis, [1, 0, 0]), normalizeVec3(jp.yAxis, [0, 1, 0])),
            [0, 0, 1]
          )
        : [0, 0, 1];
      const minA = parseFloat(resolveChildText(settingEl, "MinimumAngle"));
      const maxA = parseFloat(resolveChildText(settingEl, "MaximumAngle"));
      hingeJoints.push({
        target1: selectedKey("Target1_SelectedParts"),
        target2: selectedKey("Target2_SelectedParts"),
        point,
        axis,
        minAngle: Number.isFinite(minA) ? minA : null,
        maxAngle: Number.isFinite(maxA) ? maxA : null
      });
    } else if (tag === "MechanicsMovableDirectionModel") {
      const itemKey = resolveChildText(el, "ItemKey");
      if (!itemKey) continue;
      const mechanicsType = resolveChildText(el, "MechanicsType");
      const dirVec = parseSoapVec3(findChild(el, "DirectionVector")) || [0, 0, 1];
      const rotCenterEl = findChild(el, "RotateCenterPosition");
      const rotateCenter =
        rotCenterEl && rotCenterEl.getAttribute("href")
          ? resolveSoapTransform3D(root, rotCenterEl.getAttribute("href"))
          : null;
      let rotateCenterHasAxes = false;
      if (rotateCenter) {
        const rcTarget = byId.get(rotCenterEl.getAttribute("href").replace(/^#/, "").trim());
        rotateCenterHasAxes = Boolean(
          rcTarget && findChild(rcTarget, "XAxis") && findChild(rcTarget, "YAxis")
        );
      }
      directionByKey.set(itemKey.toLowerCase(), {
        itemKey,
        mechanicsType,
        directionVector: dirVec,
        rotateCenter,
        rotateCenterHasAxes
      });
    }
  }

  if (cmRoot) {
    const cmChildren = cmRoot.children || [];
    for (let i = 0; i < cmChildren.length; i++) {
      const ch = cmChildren[i];
      const tag = xmlLocalName(ch);
      const itemMatch = /^MovableMotionPart(\d+)_Item(\d+)$/.exec(tag);
      if (itemMatch) {
        const pIdx = parseInt(itemMatch[1], 10);
        const target = resolveRef(ch);
        if (!target) continue;
        if (!motionItemsByIndex.has(pIdx)) motionItemsByIndex.set(pIdx, []);
        const linPos = parseFloat(resolveChildText(target, "LinearPosition"));
        const rotPos = parseFloat(resolveChildText(target, "RotationPosition"));
        motionItemsByIndex.get(pIdx).push({
          linearPosition: Number.isFinite(linPos) ? linPos : null,
          rotationPosition: Number.isFinite(rotPos) ? rotPos : null
        });
        continue;
      }
      const partMatch = /^MovableMotionPart(\d+)$/.exec(tag);
      if (partMatch) {
        const pIdx = parseInt(partMatch[1], 10);
        const target = resolveRef(ch);
        if (!target) continue;
        const itemKey = resolveChildText(target, "ItemKey");
        if (!itemKey) continue;
        const startIoName = resolveChildText(target, "StartIoName");
        const curLinIo = resolveChildText(target, "CurrentLinearPositionIoName");
        const curRotIo = resolveChildText(target, "CurrentRotatePositionIoName");
        motionPartByIndex.set(pIdx, {
          itemKey,
          startIoName,
          currentLinearIoName: curLinIo,
          currentRotateIoName: curRotIo
        });
      }
    }
  }

  const motionByKey = new Map();
  for (const [pIdx, mp] of motionPartByIndex.entries()) {
    const items = motionItemsByIndex.get(pIdx) || [];
    const linearPositions = items
      .map((it) => it.linearPosition)
      .filter((v) => v !== null);
    const rotationPositions = items
      .map((it) => it.rotationPosition)
      .filter((v) => v !== null);
    motionByKey.set(mp.itemKey.toLowerCase(), {
      ...mp,
      linearPositions,
      rotationPositions
    });
  }

  const customMotionAxes = [];
  const allKeys = new Set([...directionByKey.keys(), ...motionByKey.keys()]);
  for (const keyLower of allKeys) {
    const dirInfo = directionByKey.get(keyLower);
    const motInfo = motionByKey.get(keyLower);
    if (!dirInfo) continue;

    const itemKey = dirInfo.itemKey;
    const cleanName = cleanCustomItemKey(itemKey);
    const isRotate = /rotat/i.test(dirInfo.mechanicsType || "");
    const type = isRotate ? "rotate" : "linear";
    const unit = isRotate ? "deg" : "mm";

    let pivot = null;
    let rotAxis = null;
    let dir = null;
    let pivotRelativeToBboxCenter = false;

    if (isRotate) {
      const rc = dirInfo.rotateCenter;
      pivot = rc ? [...rc.offset] : [0, 0, 0];
      pivotRelativeToBboxCenter = Boolean(rc);
      if (rc && dirInfo.rotateCenterHasAxes) {
        // Rotation axis is the Z axis of the RotateCenterPosition frame (X x Y).
        const vx = normalizeVec3(rc.xAxis, [1, 0, 0]);
        const vy = normalizeVec3(rc.yAxis, [0, 1, 0]);
        rotAxis = normalizeVec3(crossVec3(vx, vy), [0, 0, 1]);
      } else {
        rotAxis = normalizeVec3(dirInfo.directionVector, [0, 0, 1]);
      }
    } else {
      dir = normalizeVec3(dirInfo.directionVector, [0, 0, 1]);
    }

    const waypoints = motInfo
      ? (isRotate ? motInfo.rotationPositions : motInfo.linearPositions)
      : [];
    let min = null;
    let max = null;
    if (waypoints.length > 0) {
      const lo = Math.min(...waypoints);
      const hi = Math.max(...waypoints);
      if (hi > lo) {
        min = lo;
        max = hi;
      }
    }

    const startIoName = motInfo ? motInfo.startIoName || "" : "";
    const positionIoName = motInfo
      ? (isRotate ? motInfo.currentRotateIoName : motInfo.currentLinearIoName) || ""
      : "";

    customMotionAxes.push({
      itemKey,
      cleanName,
      type,
      unit,
      min,
      max,
      dir,
      pivot,
      pivotRelativeToBboxCenter,
      rotAxis,
      startIoName,
      positionIoName
    });
  }

  const offsetTransform = offsetHref ? resolveSoapTransform3D(root, offsetHref) : null;
  return {
    offsetTransform,
    visible,
    jointCount,
    partNamesByFile,
    partOffsetsByFile,
    customMotionAxes,
    hingeJoints,
    parentChildJoints
  };
}

export function parseAxisLimitsXml(bytes, customParseXml) {
  const root = parseXmlBytes(bytes, customParseXml);
  if (!root) return null;
  const getSetting = (tagName) => {
    const all = root.getElementsByTagName("*");
    for (let i = 0; i < all.length; i++) {
      if (xmlLocalName(all[i]) === tagName) {
        return {
          value: findText(all[i], "CurrentValue"),
          enabled: findText(all[i], "IsEnabled").toLowerCase()
        };
      }
    }
    return null;
  };
  const mode = getSetting("NexAxisSoftwareLimitMode");
  if (!mode || !mode.value || /invalid/i.test(mode.value) || mode.enabled === "false") {
    return null;
  }
  const neg = getSetting("NexAxisNegativeSoftwareLimit");
  const pos = getSetting("NexAxisPositiveSoftwareLimit");
  if (!neg || !pos || neg.enabled === "false" || pos.enabled === "false") return null;
  const lo = parseFloat(neg.value);
  const hi = parseFloat(pos.value);
  if (
    !Number.isFinite(lo) ||
    !Number.isFinite(hi) ||
    hi <= lo ||
    Math.abs(lo) >= 2147483647 ||
    Math.abs(hi) >= 2147483647
  ) {
    return null;
  }
  return { min: lo, max: hi };
}

export function parseSmc2Entries(entries, displayName = "project.smc2", customParseXml) {
  const filenames = Object.keys(entries || {});
  const oemFiles = [];
  const xmlFiles = [];
  const cadObjFiles = [];
  const cadMtlFiles = new Map();
  const cadHulobjFiles = new Map();
  let cadCount = 0;
  let hasHulobj = false;

  for (const rawName of filenames) {
    const norm = rawName.replace(/\\/g, "/");
    const lower = norm.toLowerCase();
    const isCad =
      lower.startsWith("cad/") ||
      lower.includes("/cad/") ||
      lower.includes(".filedetails/");
    if (isCad) {
      cadCount++;
      if (lower.endsWith(".hulobj")) {
        hasHulobj = true;
        cadHulobjFiles.set(lower, entries[rawName]);
      }
      if (lower.endsWith(".obj")) cadObjFiles.push({ norm, lower, rawName });
      if (lower.endsWith(".mtl")) cadMtlFiles.set(lower, entries[rawName]);
    } else if (lower.endsWith(".oem")) {
      oemFiles.push(entries[rawName]);
    } else if (lower.endsWith(".xml")) {
      xmlFiles.push({ lower, bytes: entries[rawName] });
    }
  }

  const models = [];
  const primitives = [];
  const axisLimits = {};
  let shapeScripts = 0;

  for (const oemBytes of oemFiles) {
    const root = parseXmlBytes(oemBytes, customParseXml);
    if (!root) continue;
    const ents = root.getElementsByTagName("*");
    for (let i = 0; i < ents.length; i++) {
      const el = ents[i];
      if (xmlLocalName(el) !== "Entity") continue;
      const entType = (el.getAttribute("type") || "").trim();
      const entSub = (el.getAttribute("subtype") || "").trim();
      const name = (el.getAttribute("name") || "").trim();
      const entityId = (el.getAttribute("id") || "").trim();
      const comment = (el.getAttribute("comment") || el.getAttribute("Comment") || "").trim();

      if (entType === "PhrEquipmentObject" || entType === "PhrEquipmentObjectCad") {
        const target = entityId.toLowerCase();
        let mdBytes = null;
        for (const xf of xmlFiles) {
          const stem = xf.lower.split("/").pop().replace(/\.xml$/i, "");
          if (stem === target || (target && stem.endsWith(target))) {
            mdBytes = xf.bytes;
            if (stem === target) break;
          }
        }
        const md = mdBytes ? parseModelDataXml(mdBytes, customParseXml) : null;
        const needle = `/cad/${target}/`;
        const matchingObjs = target
          ? cadObjFiles.filter((f) => ("/" + f.lower).includes(needle))
          : [];
        models.push({
          entity_id: entityId,
          name: name || entityId || "Model",
          comment,
          cadObjs: matchingObjs,
          md: md || {
            mecha_type: comment.split(",")[0] || "",
            local_position: null,
            world_position: null,
            variables: [],
            move_directions: [],
            rotate_axes: [],
            properties: {}
          }
        });
      } else if (entType === "CustomMechanics") {
        const target = entityId.toLowerCase();
        let cmBytes = null;
        for (const xf of xmlFiles) {
          const stem = xf.lower.split("/").pop().replace(/\.xml$/i, "");
          if (stem === target || (target && stem.endsWith(target))) {
            cmBytes = xf.bytes;
            if (stem === target) break;
          }
        }
        const cm = cmBytes ? parseCustomMechanicsXml(cmBytes, customParseXml) : null;
        const fdNeedle = target ? `/${target}.filedetails/` : "";
        const cadNeedle = target ? `/cad/${target}/` : "";
        let matchingObjs = fdNeedle
          ? cadObjFiles.filter((f) => ("/" + f.lower).includes(fdNeedle))
          : [];
        if (matchingObjs.length === 0 && cadNeedle) {
          matchingObjs = cadObjFiles.filter((f) => ("/" + f.lower).includes(cadNeedle));
        }
        models.push({
          entity_id: entityId,
          name: name || entityId || "CustomMechanics",
          comment,
          cadObjs: matchingObjs,
          offsetTransform: cm ? cm.offsetTransform : null,
          visible: cm ? cm.visible : true,
          jointCount: cm ? cm.jointCount : 0,
          partNamesByFile: cm ? cm.partNamesByFile : new Map(),
          partOffsetsByFile: cm ? cm.partOffsetsByFile : new Map(),
          customMotionAxes: cm ? cm.customMotionAxes : [],
          hingeJoints: cm ? cm.hingeJoints : [],
          parentChildJoints: cm ? cm.parentChildJoints : [],
          md: {
            mecha_type: "CustomMechanics",
            local_position: null,
            world_position: null,
            variables: [],
            move_directions: [],
            rotate_axes: [],
            properties: {}
          }
        });
      } else if (entType === "AppMgr3D" || entType.startsWith("AppMgr3D/")) {
        const sub = entType === "AppMgr3D" ? entSub : entType.split("/")[1];
        if (sub === "ShapeScript") {
          shapeScripts++;
        } else if (sub && sub !== "ShapeScriptSequence") {
          const target = entityId.toLowerCase();
          let primXml = null;
          for (const xf of xmlFiles) {
            const stem = xf.lower.split("/").pop().replace(/\.xml$/i, "");
            if (stem === target) {
              primXml = xf.bytes;
              break;
            }
          }
          primitives.push({
            entity_id: entityId,
            type: sub,
            name: name || sub,
            geom: primXml ? parseSoapPrimitiveXml(primXml, sub, customParseXml) : null
          });
        }
      } else if (entType === "AxisSettingEntity" && name && entityId) {
        const target = entityId.toLowerCase();
        let axXml = null;
        for (const xf of xmlFiles) {
          const stem = xf.lower.split("/").pop().replace(/\.xml$/i, "");
          if (stem === target || (target && stem.endsWith(target))) {
            axXml = xf.bytes;
            if (stem === target) break;
          }
        }
        const lim = axXml ? parseAxisLimitsXml(axXml, customParseXml) : null;
        if (lim) axisLimits[name.toLowerCase()] = lim;
      }
    }
  }

  return {
    projectName: displayName,
    models,
    primitives,
    axisLimits,
    cadCount,
    cadObjCount: cadObjFiles.length,
    cadMtlFiles,
    cadHulobjFiles,
    hasHulobj,
    shapeScripts
  };
}

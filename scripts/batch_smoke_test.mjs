import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { unzipBytes, inspectOuterZip, parseSmc2Entries } from "../src/smc2_parser.js";
import { scanObjBytes, parseMtlBytes } from "../src/obj_scanner.js";
import { parseHulobjBytes, buildHulobjGroup } from "../src/hulobj_parser.js";

function findArchivesRecursive(rootDir) {
  const results = [];
  const entries = fs.readdirSync(rootDir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...findArchivesRecursive(fullPath));
    } else if (entry.isFile()) {
      const lower = entry.name.toLowerCase();
      if (lower.endsWith(".smc2") || lower.endsWith(".zip")) {
        results.push(fullPath);
      }
    }
  }
  return results.sort();
}

function escapeCell(value) {
  return String(value).replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function disposeGroup(group) {
  if (!group) return;
  group.traverse((obj) => {
    if (obj.geometry && typeof obj.geometry.dispose === "function") {
      obj.geometry.dispose();
    }
    if (obj.material) {
      if (Array.isArray(obj.material)) {
        for (const m of obj.material) {
          if (m && typeof m.dispose === "function") m.dispose();
        }
      } else if (typeof obj.material.dispose === "function") {
        obj.material.dispose();
      }
    }
  });
}

function processSmc2Entries(entries, label) {
  const t0 = performance.now();
  const warnings = [];
  const parsed = parseSmc2Entries(entries, label);

  let objCount = 0;
  let triCount = 0;
  let controlCount = 0;
  let hullFiles = 0;
  let hullTris = 0;
  const encoder = new TextEncoder();

  // Scan matched model .obj files
  for (const model of parsed.models) {
    if (Array.isArray(model.customMotionAxes) && model.customMotionAxes.length > 0) {
      controlCount += model.customMotionAxes.length;
    } else if (model.md && Array.isArray(model.md.variables)) {
      controlCount += model.md.variables.length;
    }
    for (const objEntry of model.cadObjs || []) {
      const objBytes = entries[objEntry.rawName];
      if (!objBytes) {
        warnings.push(`missing obj bytes for ${objEntry.norm}`);
        continue;
      }
      const scan = scanObjBytes(objBytes);
      objCount++;
      triCount += scan.triCount;
    }
  }

  // Scan inline CadData .obj payloads
  for (const prim of parsed.primitives) {
    if (prim.geom && prim.geom.objText) {
      const inlineBytes = encoder.encode(prim.geom.objText);
      const scan = scanObjBytes(inlineBytes);
      objCount++;
      triCount += scan.triCount;
    }
  }

  // Parse matched .mtl files
  for (const [mtlKey, mtlBytes] of parsed.cadMtlFiles.entries()) {
    if (!mtlBytes) {
      warnings.push(`empty mtl entry ${mtlKey}`);
      continue;
    }
    parseMtlBytes(mtlBytes);
  }

  // Decode matched .hulobj files and verify buildHulobjGroup()
  for (const [hulKey, hulBytes] of parsed.cadHulobjFiles.entries()) {
    if (!hulBytes || hulBytes.byteLength === 0) {
      warnings.push(`empty hulobj entry ${hulKey}`);
      continue;
    }
    const decoded = parseHulobjBytes(hulBytes);
    hullFiles++;
    hullTris += decoded.totalTris;
    if (decoded.hulls.length > 0) {
      const built = buildHulobjGroup(hulBytes);
      if (built.hullCount !== decoded.hulls.length) {
        warnings.push(`hull count mismatch in ${hulKey}`);
      }
      disposeGroup(built.group);
    }
  }

  if (parsed.cadObjCount > 0 && objCount === 0) {
    warnings.push(`found ${parsed.cadObjCount} CAD .obj entries but parsed 0`);
  }

  const elapsedMs = Math.round(performance.now() - t0);
  const status = warnings.length > 0 ? `WARN: ${warnings.join("; ")}` : "PASS";

  return {
    sample: label,
    models: parsed.models.length,
    prims: parsed.primitives.length,
    controls: controlCount,
    objs: objCount,
    tris: triCount,
    hullFiles,
    hullTris,
    elapsedMs,
    statusKind: warnings.length > 0 ? "WARN" : "PASS",
    status,
    errorDetail: warnings.length > 0 ? warnings.join("; ") : null
  };
}

async function run() {
  const targetDir = process.argv[2];
  if (!targetDir) {
    console.error("Usage: node scripts/batch_smoke_test.mjs <samples-dir>");
    process.exit(2);
  }

  const resolvedDir = path.resolve(targetDir);
  if (!fs.existsSync(resolvedDir) || !fs.statSync(resolvedDir).isDirectory()) {
    console.error(`Directory not found: ${targetDir}`);
    process.exit(2);
  }

  const archivePaths = findArchivesRecursive(resolvedDir);
  const rows = [];
  const diagnostics = [];

  for (const archivePath of archivePaths) {
    const relLabel = path.relative(resolvedDir, archivePath).replace(/\\/g, "/");
    const tStart = performance.now();
    try {
      const buf = fs.readFileSync(archivePath);
      const u8 = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
      const outerEntries = await unzipBytes(u8);
      const info = inspectOuterZip(outerEntries);

      if (info.kind === "smc2") {
        rows.push(processSmc2Entries(outerEntries, relLabel));
      } else if (info.kind === "zip_single" || info.kind === "zip_multi") {
        for (const innerName of info.smc2Names) {
          const innerLabel = `${relLabel}::${innerName.replace(/\\/g, "/")}`;
          const tInner = performance.now();
          try {
            const innerEntries = await unzipBytes(outerEntries[innerName]);
            rows.push(processSmc2Entries(innerEntries, innerLabel));
          } catch (innerErr) {
            const msg = innerErr && innerErr.message ? innerErr.message : String(innerErr);
            rows.push({
              sample: innerLabel,
              models: 0,
              prims: 0,
              controls: 0,
              objs: 0,
              tris: 0,
              hullFiles: 0,
              hullTris: 0,
              elapsedMs: Math.round(performance.now() - tInner),
              statusKind: "FAIL",
              status: `FAIL: ${msg}`,
              errorDetail: innerErr && innerErr.stack ? innerErr.stack : msg
            });
          }
        }
      } else {
        rows.push({
          sample: relLabel,
          models: 0,
          prims: 0,
          controls: 0,
          objs: 0,
          tris: 0,
          hullFiles: 0,
          hullTris: 0,
          elapsedMs: Math.round(performance.now() - tStart),
          statusKind: "WARN",
          status: "WARN: no .smc2/.oem/CAD entries found",
          errorDetail: "Archive kind classified as empty"
        });
      }
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      rows.push({
        sample: relLabel,
        models: 0,
        prims: 0,
        controls: 0,
        objs: 0,
        tris: 0,
        hullFiles: 0,
        hullTris: 0,
        elapsedMs: Math.round(performance.now() - tStart),
        statusKind: "FAIL",
        status: `FAIL: ${msg}`,
        errorDetail: err && err.stack ? err.stack : msg
      });
    }
  }

  console.log("| Sample | Models | Prims | Controls | OBJs | Tris | Hulls (Hull Tris) | Time (ms) | Status |");
  console.log("|---|---:|---:|---:|---:|---:|---:|---:|---|");
  let passCount = 0;
  let warnCount = 0;
  let failCount = 0;
  let totalControls = 0;
  let totalTris = 0;
  let totalHullFiles = 0;
  let totalHullTris = 0;

  for (const r of rows) {
    if (r.statusKind === "PASS") passCount++;
    else if (r.statusKind === "WARN") warnCount++;
    else failCount++;
    totalControls += r.controls;
    totalTris += r.tris;
    totalHullFiles += r.hullFiles;
    totalHullTris += r.hullTris;
    if (r.errorDetail) {
      diagnostics.push({ sample: r.sample, statusKind: r.statusKind, detail: r.errorDetail });
    }
    console.log(
      `| ${escapeCell(r.sample)} | ${r.models} | ${r.prims} | ${r.controls} | ${r.objs} | ${r.tris} | ${r.hullFiles} (${r.hullTris}) | ${r.elapsedMs} | ${escapeCell(r.status)} |`
    );
  }

  console.log("");
  console.log(
    `Summary: ${rows.length} samples | PASS: ${passCount} | WARN: ${warnCount} | FAIL: ${failCount} | Total Controls: ${totalControls} | Total Tris: ${totalTris} | Total Hulls: ${totalHullFiles} (${totalHullTris} tris)`
  );

  if (diagnostics.length > 0) {
    console.log("");
    console.log("Diagnostics:");
    for (const d of diagnostics) {
      console.log(`- [${d.statusKind}] ${d.sample}: ${d.detail}`);
    }
  }

  process.exit(failCount > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

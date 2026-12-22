#!/usr/bin/env node
/**
 * Procedural 3D Old Japanese Emergency-Telephone Handset (非常電話受話器) GLB generator.
 *
 * Original 1970s-80s Japanese hard-plastic emergency handset design (no brand logos),
 * built for three.js / XRift web worlds.
 *
 * Coordinate system & origin:
 *   - Meters, Y-up, right-handed glTF 2.0
 *   - Long axis along Y: Mouthpiece at TOP, Earpiece at BOTTOM
 *   - Origin (0, 0, 0) is exact tip of the rubber strain-relief boot where the cord exits
 *   - Entire handset lies at y <= 0
 *   - Perforated faces of both cups point toward +Z (tilted slightly inward like a real handset)
 *
 * Outputs:
 *   - handset.glb (binary glTF 2.0 with POSITION, NORMAL, COLOR_0)
 *
 * Zero external dependencies — runs with plain Node.js.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const OUTPUT_PATH = path.join(__dirname, 'handset.glb');

// ---------------------------------------------------------------------------
// Math utilities
// ---------------------------------------------------------------------------

function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function hexToLinearRGBA(hex) {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b), 1.0];
}

function add3(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function sub3(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function scale3(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function dot3(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}
function len3(a) { return Math.hypot(a[0], a[1], a[2]); }
function norm3(a) {
  const l = len3(a);
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 1, 0];
}

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function lerp(a, b, t) { return a + (b - a) * t; }
function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}
function gauss(x, mu, sigma) {
  const d = (x - mu) / sigma;
  return Math.exp(-0.5 * d * d);
}

// Polynomial smooth minimum (C2-smooth fillet union for molded transitions)
function smin(a, b, k) {
  if (k <= 0) return Math.min(a, b);
  const h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return lerp(b, a, h) - k * h * (1.0 - h);
}

// Subtle very-low-frequency smooth organic variation for hand wear (no noisy dots or tiling)
function subtleWearVariation(p) {
  const w1 = Math.sin(p[0] * 36.0 + p[1] * 19.0 + 0.7) * Math.cos(p[2] * 31.0 - p[1] * 16.0);
  const w2 = Math.sin(p[1] * 13.0 - p[0] * 24.0 + p[2] * 18.0 + 1.9);
  return 0.5 + 0.30 * w1 + 0.20 * w2;
}

function clampColor3(r, g, b) {
  return [clamp(r, 0.0, 1.0), clamp(g, 0.0, 1.0), clamp(b, 0.0, 1.0)];
}

// ---------------------------------------------------------------------------
// Global Handset Engineering Dimensions & Cup Frames
// ---------------------------------------------------------------------------

// Rubber strain-relief boot: y = 0.000 (exact origin) down to y = -0.030 (0.030 m long)
const BOOT_LEN = 0.030;

// Handset plastic body: y = -0.030 down to y = -0.245 (~0.215 m long!)
const BODY_Y_TOP = -0.030;
const BODY_Y_BOT = -0.245;

// Cup tilt angle toward handset center (15 deg)
const CUP_TILT = (15.0 * Math.PI) / 180;
const COS_T = Math.cos(CUP_TILT);
const SIN_T = Math.sin(CUP_TILT);

// Mouthpiece frame (TOP): front face points +Z and slightly -Y (angled inward toward mouth)
const MOUTH_FRAME = {
  // Mating plane center between Handle cup-bowl and MouthCup (aligned so mouthpiece dome apex sits directly under boot at z=0)
  origin: [0, -0.0630, 0.0115],
  right:  [1, 0, 0],
  up:     [0,  COS_T,  SIN_T],
  axis:   [0, -SIN_T,  COS_T], // outward face normal (+Z, slightly -Y)
};

// Earpiece frame (BOTTOM): front face points +Z and slightly +Y (angled inward toward ear)
const EAR_FRAME = {
  origin: [0, -0.2155, 0.0115],
  right:  [1, 0, 0],
  up:     [0,  COS_T, -SIN_T],
  axis:   [0,  SIN_T,  COS_T], // outward face normal (+Z, slightly +Y)
};

function frameToWorld(frame, lx, ly, lz) {
  return [
    frame.origin[0] + frame.right[0] * lx + frame.up[0] * ly + frame.axis[0] * lz,
    frame.origin[1] + frame.right[1] * lx + frame.up[1] * ly + frame.axis[1] * lz,
    frame.origin[2] + frame.right[2] * lx + frame.up[2] * ly + frame.axis[2] * lz,
  ];
}

function worldToFrame(frame, p) {
  const d = sub3(p, frame.origin);
  return [dot3(d, frame.right), dot3(d, frame.up), dot3(d, frame.axis)];
}

// ---------------------------------------------------------------------------
// Mesh Finalizer with Outward-Winding Verification & Crease-Angle Normals
// ---------------------------------------------------------------------------

/**
 * Finalizes a mesh:
 * 1. Verifies outward CCW winding (signed volume for closed meshes, or expected normal hint for open meshes).
 * 2. Verifies 100% manifold winding consistency across shared edges (no inside-out patches!).
 * 3. Computes smooth area-weighted vertex normals with automatic vertex splitting across sharp creases
 *    (> creaseAngleDeg) so chamfers and organic curves stay silky while crisp steps never bleed shading.
 */
function finalizeMesh(
  name,
  materialName,
  positions,
  indices,
  colors,
  {
    checkVolume = true,
    expectedNormalDir = null,
    creaseAngleDeg = 52,
  } = {}
) {
  const idx = Array.from(indices);
  const triCount = idx.length / 3;

  // 1. Winding verification
  if (checkVolume && idx.length >= 12) {
    let vol6 = 0;
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
      const ax = positions[a], ay = positions[a + 1], az = positions[a + 2];
      const bx = positions[b], by = positions[b + 1], bz = positions[b + 2];
      const cx = positions[c], cy = positions[c + 1], cz = positions[c + 2];
      vol6 += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
    }
    if (vol6 < 0) {
      for (let i = 0; i < idx.length; i += 3) {
        const tmp = idx[i + 1];
        idx[i + 1] = idx[i + 2];
        idx[i + 2] = tmp;
      }
    }
  } else if (expectedNormalDir) {
    let alignment = 0;
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
      const p0 = [positions[a], positions[a + 1], positions[a + 2]];
      const p1 = [positions[b], positions[b + 1], positions[b + 2]];
      const p2 = [positions[c], positions[c + 1], positions[c + 2]];
      const fn = cross3(sub3(p1, p0), sub3(p2, p0));
      alignment += dot3(fn, expectedNormalDir);
    }
    if (alignment < 0) {
      for (let i = 0; i < idx.length; i += 3) {
        const tmp = idx[i + 1];
        idx[i + 1] = idx[i + 2];
        idx[i + 2] = tmp;
      }
    }
  }

  // 2. Check manifold orientation consistency across all shared directed edges
  // If two adjacent triangles traverse the same directed edge (u -> v), one of them is flipped!
  const directedEdges = new Set();
  let conflictingEdges = 0;
  for (let t = 0; t < triCount; t++) {
    const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
    const edges = [[a, b], [b, c], [c, a]];
    for (const [u, v] of edges) {
      const key = `${u}_${v}`;
      if (directedEdges.has(key)) conflictingEdges++;
      directedEdges.add(key);
    }
  }
  if (conflictingEdges > 0) {
    throw new Error(`Mesh "${name}" has ${conflictingEdges} inconsistent winding edges (flipped patch detected)!`);
  }

  // 3. Compute face normals
  const faceAreaN = new Array(triCount);
  const faceUnitN = new Array(triCount);
  const vertCount = positions.length / 3;
  const vertTris = Array.from({ length: vertCount }, () => []);

  for (let t = 0; t < triCount; t++) {
    const i0 = idx[t * 3], i1 = idx[t * 3 + 1], i2 = idx[t * 3 + 2];
    const p0 = [positions[i0 * 3], positions[i0 * 3 + 1], positions[i0 * 3 + 2]];
    const p1 = [positions[i1 * 3], positions[i1 * 3 + 1], positions[i1 * 3 + 2]];
    const p2 = [positions[i2 * 3], positions[i2 * 3 + 1], positions[i2 * 3 + 2]];
    const n = cross3(sub3(p1, p0), sub3(p2, p0));
    const l = len3(n);
    faceAreaN[t] = n;
    faceUnitN[t] = l > 1e-14 ? scale3(n, 1 / l) : [0, 0, 1];
    vertTris[i0].push(t);
    vertTris[i1].push(t);
    vertTris[i2].push(t);
  }

  // 4. Crease-angle normal grouping per vertex
  const cosThresh = Math.cos((creaseAngleDeg * Math.PI) / 180);
  const outPositions = [];
  const outNormals = [];
  const outColors = [];
  const outIndices = new Uint16Array(idx.length);
  const triCornerToNewVert = new Int32Array(idx.length);
  triCornerToNewVert.fill(-1);

  for (let v = 0; v < vertCount; v++) {
    const tris = vertTris[v];
    if (tris.length === 0) continue;

    const visited = new Uint8Array(tris.length);
    for (let s = 0; s < tris.length; s++) {
      if (visited[s]) continue;
      const group = [];
      const queue = [s];
      visited[s] = 1;
      while (queue.length > 0) {
        const cur = queue.pop();
        group.push(cur);
        const nCur = faceUnitN[tris[cur]];
        for (let o = 0; o < tris.length; o++) {
          if (visited[o]) continue;
          if (dot3(nCur, faceUnitN[tris[o]]) >= cosThresh) {
            visited[o] = 1;
            queue.push(o);
          }
        }
      }

      let nx = 0, ny = 0, nz = 0;
      for (const gi of group) {
        const an = faceAreaN[tris[gi]];
        nx += an[0];
        ny += an[1];
        nz += an[2];
      }
      const nl = Math.hypot(nx, ny, nz);
      if (nl > 1e-14) {
        nx /= nl; ny /= nl; nz /= nl;
      } else {
        const fallback = faceUnitN[tris[group[0]]];
        nx = fallback[0]; ny = fallback[1]; nz = fallback[2];
      }

      const newVertIdx = outPositions.length / 3;
      outPositions.push(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]);
      outNormals.push(nx, ny, nz);
      outColors.push(colors[v * 3], colors[v * 3 + 1], colors[v * 3 + 2]);

      for (const gi of group) {
        const t = tris[gi];
        for (let k = 0; k < 3; k++) {
          if (idx[t * 3 + k] === v) {
            triCornerToNewVert[t * 3 + k] = newVertIdx;
          }
        }
      }
    }
  }

  for (let i = 0; i < idx.length; i++) {
    outIndices[i] = triCornerToNewVert[i];
  }

  if (outPositions.length / 3 > 65535) {
    throw new Error(`Mesh "${name}" exceeds 65535 vertices (${outPositions.length / 3})`);
  }

  return {
    name,
    materialName,
    positions: new Float32Array(outPositions),
    normals: new Float32Array(outNormals),
    colors: new Float32Array(outColors),
    indices: outIndices,
  };
}

// ---------------------------------------------------------------------------
// 1. Handle (Main Molded Body: Arched Handle + Smoothly Blended Cup Bowls + Parting Seam)
// ---------------------------------------------------------------------------

/**
 * Smooth internal ray-projection spine running strictly inside the handset volume
 * from the center of the mouthpiece dome (u=0) through the arched grip (u=0.5)
 * to the center of the earpiece dome (u=1).
 * Keeping the spine strictly centered inside the rounded domes ensures zero pole pinching!
 */
function evalBodySpine(u) {
  // Endpoints sit cleanly inside the interior centers of the mouthpiece and earpiece back-domes
  const yStart = -0.058;
  const yEnd   = -0.2205;
  const y = lerp(yStart, yEnd, u);
  const arch = Math.pow(Math.sin(Math.PI * u), 1.40);
  const z = 0.0005 - 0.0185 * arch;
  return [0, y, z];
}

/**
 * Exact SDF of the curved arched handle shaft:
 *  - ~0.038 m wide, ~0.032 m thick at mid-grip, flaring organically into both cup bowls
 *  - Classic flattened-oval / soft-rectangular 1970s Japanese Bakelite cross-section
 *  - Subtle concave ergonomic finger recess along the inner (+Z) face
 */
function sdfHandleShaft(p) {
  const yTop = -0.062;
  const yBot = -0.2165;
  const yClamped = clamp(p[1], yBot, yTop);
  const t = (yClamped - yTop) / (yBot - yTop); // 0 at mouth, 1 at ear

  // Sweep centerline smoothly forward (+Z) right into the cup-bowl centers so there is
  // zero protruding hump on the back of the mouthpiece/earpiece shoulders!
  const s = Math.sin(Math.PI * t);
  const zCenter = 0.0035 - 0.0215 * Math.pow(s, 1.32);

  const midMask = Math.pow(s, 1.65);
  const endFlare = 1.0 - midMask;
  const rx = 0.0188 + 0.0048 * endFlare; // 37.6 mm wide at mid-grip, widening smoothly into 58 mm cups
  const rz = 0.0159 - 0.0014 * endFlare; // 31.8 mm thick at mid-grip, nesting cleanly inside cup domes

  const dx = p[0];
  const dy = p[1] - yClamped;
  const dz = p[2] - zCenter;

  // Classic 1970s Bakelite flattened-oval section (slightly fuller rounded back spine -Z)
  const backBoost = dz < 0 ? 1.04 : 0.96;
  const nx = Math.abs(dx) / rx;
  const nz = Math.abs(dz) / (rz * backBoost);

  const exp = 2.35;
  const rNorm = Math.pow(Math.pow(nx, exp) + Math.pow(nz, exp), 1.0 / exp);
  const rScale = 0.5 * (rx + rz);
  let d2d = (rNorm - 1.0) * rScale;

  // Subtle ergonomic finger recess on inner (+Z) grip face
  if (dz > 0) {
    const fingerZoneY = gauss(t, 0.50, 0.22);
    const fingerZoneX = gauss(dx, 0.0, 0.0105);
    const frontFaceMask = smoothstep(0.0, 0.011, dz);
    d2d += 0.0023 * fingerZoneY * fingerZoneX * frontFaceMask;
  }

  if (Math.abs(dy) < 1e-9) return d2d;
  const outDist = Math.hypot(Math.max(d2d, 0), Math.abs(dy));
  const inDist = Math.min(Math.max(d2d, Math.abs(dy)), 0);
  return outDist + inDist;
}

/**
 * Exact SDF of a tilted round cup back-bowl (solid of revolution around the cup's axis).
 * Sweeps smoothly from a 0.056 m circular mating lip (r = 0.0278 m) back into a sleek,
 * continuously rounded Bakelite dome behind the cup — zero flat steps or corners!
 */
function sdfCupBowl(p, frame) {
  const [lx, ly, lz] = worldToFrame(frame, p);
  const r = Math.hypot(lx, ly);

  const R = 0.0278;         // matches EarCup / MouthCup 0.058 m outer cup cleanly with a subtle step
  const backDepth = 0.0268; // sleek continuous convex back dome tangential to handle arch
  const frontLip = 0.0022;  // tucked safely inside cup rim so zero seam gaps open

  if (lz >= -0.0018) {
    // Cylindrical front mating collar with rounded 1.5 mm bevel
    const dr = r - R;
    const dz = lz - frontLip;
    const bevel = 0.0015;
    const qx = Math.max(dr + bevel, 0);
    const qz = Math.max(dz + bevel, 0);
    return Math.hypot(qx, qz) + Math.min(Math.max(dr + bevel, dz + bevel), 0) - bevel;
  } else {
    // Sleek smooth oblate hemispherical dome (k = 2.02 -> liquid-smooth convex dome!)
    const zRel = (lz + 0.0018) / (backDepth - 0.0018);
    const nr = r / R;
    const nz = Math.abs(zRel);
    const k = 2.02;
    const norm = Math.pow(Math.pow(nr, k) + Math.pow(nz, k), 1.0 / k);
    return (norm - 1.0) * 0.5 * (R + backDepth - 0.0018);
  }
}

/**
 * Sleek molded cord-exit socket boss on the top crown of the mouthpiece bowl (0, -0.030, 0).
 * Uses a tapered conical-rounded collar blended generously into the mouthpiece dome so the
 * rubber strain-relief boot emerges naturally with zero boxy step!
 */
function sdfBootBoss(p) {
  const r = Math.hypot(p[0], p[2]);
  const yTop = BODY_Y_TOP - 0.0005; // -0.0305 (boot flange seats flush right at y = -0.030)
  const yBot = -0.044;
  const t = clamp((yTop - p[1]) / (yTop - yBot), 0, 1);
  // Compact molded grommet collar (9.8 mm -> 11.2 mm) nesting strictly inside mouthpiece crown
  const rBoss = lerp(0.0098, 0.0112, t);
  const cy = 0.5 * (yTop + yBot);
  const hy = 0.5 * (yTop - yBot);
  const dr = r - rBoss;
  const dy = Math.abs(p[1] - cy) - hy;
  const bevel = 0.0020;
  return Math.hypot(Math.max(dr + bevel, 0), Math.max(dy + bevel, 0))
       + Math.min(Math.max(dr + bevel, dy + bevel), 0) - bevel;
}

/**
 * Combined C2-smooth molded Handle SDF.
 */
function sdfHandleBody(p) {
  const dShaft = sdfHandleShaft(p);
  const dMouth = sdfCupBowl(p, MOUTH_FRAME);
  const dEar   = sdfCupBowl(p, EAR_FRAME);
  const dBoss  = sdfBootBoss(p);

  // Generous 17.5 mm molded fillet blending arched handle into both tilted cup domes
  let d = smin(dShaft, dMouth, 0.0175);
  d = smin(d, dEar, 0.0175);
  // Smooth 7.0 mm molded fillet seating the boot collar cleanly into the mouthpiece crown
  d = smin(d, dBoss, 0.0070);
  return d;
}

/**
 * Ray-marches / bisects outward from `origin` along unit `dir` to find exact SDF zero crossing.
 */
function projectOntoSDF(origin, dir, sdfFn) {
  let tLo = 0.0;
  let tHi = 0.002;
  const step = 0.0025;
  const maxT = 0.060;
  while (tHi < maxT) {
    const p = add3(origin, scale3(dir, tHi));
    if (sdfFn(p) > 0) break;
    tLo = tHi;
    tHi += step;
  }
  for (let i = 0; i < 15; i++) {
    const tMid = 0.5 * (tLo + tHi);
    const p = add3(origin, scale3(dir, tMid));
    if (sdfFn(p) <= 0) tLo = tMid;
    else tHi = tMid;
  }
  return add3(origin, scale3(dir, 0.5 * (tLo + tHi)));
}

/**
 * Builds the continuous molded `Handle` mesh using a smooth spherical-capsule ray parameterization
 * (top hemispherical dome cap + cylindrical spine sweep + bottom hemispherical dome cap) so both
 * cup-back domes are 100% silky convex with ZERO polar pinching, plus a crisp injection-moulding
 * parting seam running continuously along both +X and -X sides!
 */
function buildHandle() {
  // Capsule-like parameterization:
  //   - Top cap: 7 latitude rings fanning smoothly from +Y pole down to equator around top spine center
  //   - Body sweep: 30 rings along the arched spine from top cup dome to bottom cup dome
  //   - Bottom cap: 7 latitude rings fanning smoothly from equator down to -Y pole around bottom spine center
  const ringSpecs = []; // { origin, elevAngle, uFrac }
  const TOP_CAP_RINGS = 7;
  const BODY_RINGS = 30;
  const BOT_CAP_RINGS = 7;

  const topOrigin = evalBodySpine(0.0); // [0, -0.056, 0.002]
  const botOrigin = evalBodySpine(1.0); // [0, -0.219, 0.002]

  // Top dome rings: elevAngle from +78 deg down to +10 deg
  for (let i = 1; i <= TOP_CAP_RINGS; i++) {
    const f = i / (TOP_CAP_RINGS + 1);
    const elev = lerp(Math.PI * 0.45, 0.08, f);
    ringSpecs.push({ origin: topOrigin, elev, uFrac: 0.08 * f });
  }
  // Arched body rings: u from 0 to 1, elev = 0 (perpendicular to Y)
  for (let i = 0; i <= BODY_RINGS; i++) {
    const u = i / BODY_RINGS;
    ringSpecs.push({ origin: evalBodySpine(u), elev: 0.0, uFrac: lerp(0.08, 0.92, u) });
  }
  // Bottom dome rings: elevAngle from -10 deg down to -78 deg
  for (let i = 1; i <= BOT_CAP_RINGS; i++) {
    const f = i / (BOT_CAP_RINGS + 1);
    const elev = lerp(-0.08, -Math.PI * 0.45, f);
    ringSpecs.push({ origin: botOrigin, elev, uFrac: lerp(0.92, 1.0, f) });
  }

  // Radial angle columns around the handset:
  // theta = 0 is +X seam, theta = PI is -X seam, PI/2 is +Z front, 3*PI/2 is -Z back.
  // 3 tight columns at +X and 3 at -X sculpt a crisp, believable injection-moulding parting line!
  const seamHalfAng = 0.028; // ~1.6 deg (~0.55 mm half-width -> 1.1 mm wide hairline V-seam)
  const halfSideSegs = 16;   // smooth high-res arcs across front (+Z) and back (-Z)
  const thetaList = [];
  const isSeamCenter = [];
  const isSeamEdge = [];

  const pushTheta = (ang, center, edge) => {
    thetaList.push(ang);
    isSeamCenter.push(center);
    isSeamEdge.push(edge);
  };

  pushTheta(0.0, true, false);
  pushTheta(seamHalfAng, false, true);
  for (let j = 1; j < halfSideSegs; j++) {
    pushTheta(lerp(seamHalfAng, Math.PI - seamHalfAng, j / halfSideSegs), false, false);
  }
  pushTheta(Math.PI - seamHalfAng, false, true);
  pushTheta(Math.PI, true, false);
  pushTheta(Math.PI + seamHalfAng, false, true);
  for (let j = 1; j < halfSideSegs; j++) {
    pushTheta(lerp(Math.PI + seamHalfAng, Math.PI * 2 - seamHalfAng, j / halfSideSegs), false, false);
  }
  pushTheta(Math.PI * 2 - seamHalfAng, false, true);

  const radialSegs = thetaList.length; // 36 radial columns

  const positions = [];
  const colors = [];
  const indices = [];

  const computeHandleColor = (p, seamC, seamE, u) => {
    const macro = subtleWearVariation(p);
    let r = 0.83, g = 0.83, b = 0.82;

    // Subtle scuffed lighter wear on the most exposed outer spine (-Z) & flanks
    const backExposure = smoothstep(-0.012, -0.033, p[2]);
    const shoulderExposure = gauss(u, 0.18, 0.09) + gauss(u, 0.82, 0.09);
    const sideExposure = smoothstep(0.015, 0.027, Math.abs(p[0]));
    const scuff = (0.12 * backExposure + 0.06 * sideExposure + 0.05 * shoulderExposure) * (0.65 + 0.35 * macro);
    r += scuff; g += scuff; b += scuff * 0.98;

    // Subtle AO inside the concave inner finger recess
    const fingerAO = gauss(u, 0.50, 0.20) * smoothstep(-0.006, 0.002, p[2]) * gauss(p[0], 0, 0.011);
    r -= 0.13 * fingerAO; g -= 0.13 * fingerAO; b -= 0.12 * fingerAO;

    // Crevice AO around the MouthCup & EarCup circular mating seams
    const mLoc = worldToFrame(MOUTH_FRAME, p);
    const eLoc = worldToFrame(EAR_FRAME, p);
    const mSeamAO = gauss(mLoc[2], 0.001, 0.0038) * smoothstep(0.021, 0.028, Math.hypot(mLoc[0], mLoc[1]));
    const eSeamAO = gauss(eLoc[2], 0.001, 0.0038) * smoothstep(0.021, 0.028, Math.hypot(eLoc[0], eLoc[1]));
    const cupAO = Math.max(mSeamAO, eSeamAO);
    r -= 0.24 * cupAO; g -= 0.24 * cupAO; b -= 0.23 * cupAO;

    // Crevice AO right around top boot socket
    const bootAO = gauss(p[1], BODY_Y_TOP, 0.0045) * smoothstep(0.014, 0.007, Math.hypot(p[0], p[2]));
    r -= 0.25 * bootAO; g -= 0.25 * bootAO; b -= 0.24 * bootAO;

    // Subtle warm dust/grime nestled in the injection-moulding parting seam
    if (seamC) {
      const grime = 0.28 * (0.75 + 0.25 * macro);
      r -= grime * 0.90;
      g -= grime * 1.00;
      b -= grime * 1.15;
    } else if (seamE) {
      r += 0.035; g += 0.035; b += 0.032;
    }

    return clampColor3(r, g, b);
  };

  // Top pole (centered inside boot boss top at y = -0.0305, z = 0)
  const topPole = projectOntoSDF([0, -0.038, 0.0], [0, 1, 0], sdfHandleBody);
  const topPoleIdx = 0;
  positions.push(topPole[0], topPole[1], topPole[2]);
  const topCol = computeHandleColor(topPole, false, false, 0.0);
  colors.push(topCol[0], topCol[1], topCol[2]);

  // Intermediate rings
  const ringStarts = [];
  for (let ri = 0; ri < ringSpecs.length; ri++) {
    const { origin, elev, uFrac } = ringSpecs[ri];
    const cosE = Math.cos(elev);
    const sinE = Math.sin(elev);

    const startIdx = positions.length / 3;
    ringStarts.push(startIdx);

    for (let j = 0; j < radialSegs; j++) {
      const th = thetaList[j];
      const dir = norm3([Math.cos(th) * cosE, sinE, Math.sin(th) * cosE]);
      let p = projectOntoSDF(origin, dir, sdfHandleBody);

      // Crisp thin injection-moulding parting seam running continuously down both +X and -X sides
      // Fades smoothly right into the boot socket collar at top and bottom crown pole
      const seamMask = smoothstep(0.025, 0.075, uFrac) * smoothstep(0.985, 0.94, uFrac);
      if (isSeamCenter[j] && seamMask > 0) {
        const signX = Math.cos(th) >= 0 ? 1 : -1;
        // 0.52 mm crisp parting groove catches studio specular & AO cleanly up close
        p = [p[0] - signX * 0.00052 * seamMask, p[1], p[2]];
      }

      positions.push(p[0], p[1], p[2]);
      const col = computeHandleColor(p, isSeamCenter[j] && seamMask > 0.25, isSeamEdge[j] && seamMask > 0.25, uFrac);
      colors.push(col[0], col[1], col[2]);
    }
  }

  // Bottom pole (smooth bottom crown of earpiece back-dome)
  const botPole = projectOntoSDF(botOrigin, [0, -1, 0], sdfHandleBody);
  const botPoleIdx = positions.length / 3;
  positions.push(botPole[0], botPole[1], botPole[2]);
  const botCol = computeHandleColor(botPole, false, false, 1.0);
  colors.push(botCol[0], botCol[1], botCol[2]);

  // Triangulate top cap
  const firstRing = ringStarts[0];
  for (let j = 0; j < radialSegs; j++) {
    const jn = (j + 1) % radialSegs;
    indices.push(topPoleIdx, firstRing + jn, firstRing + j);
  }

  // Triangulate body quads
  for (let ri = 0; ri < ringStarts.length - 1; ri++) {
    const a0 = ringStarts[ri];
    const b0 = ringStarts[ri + 1];
    for (let j = 0; j < radialSegs; j++) {
      const jn = (j + 1) % radialSegs;
      indices.push(a0 + j, a0 + jn, b0 + jn);
      indices.push(a0 + j, b0 + jn, b0 + j);
    }
  }

  // Triangulate bottom cap
  const lastRing = ringStarts[ringStarts.length - 1];
  for (let j = 0; j < radialSegs; j++) {
    const jn = (j + 1) % radialSegs;
    indices.push(lastRing + j, lastRing + jn, botPoleIdx);
  }

  return finalizeMesh('Handle', 'Plastic', positions, indices, colors, {
    checkVolume: true,
    creaseAngleDeg: 48, // keeps smooth curves silky while letting the crisp parting seam groove read sharply!
  });
}

// ---------------------------------------------------------------------------
// Generic Revolved Profile Builder (for Cups, Knurled Ring, and Boot)
// ---------------------------------------------------------------------------

function buildRevolvedPart({
  frame,
  radialSegs,
  profile,
  radiusModFn = null,
  capStart = false,
  capEnd = false,
}) {
  const positions = [];
  const colors = [];
  const indices = [];
  const ringStarts = [];

  let startPoleIdx = -1;
  if (capStart) {
    const p0 = profile[0];
    const wp = frameToWorld(frame, 0, 0, p0.z);
    startPoleIdx = positions.length / 3;
    positions.push(wp[0], wp[1], wp[2]);
    const c = p0.colorFn ? p0.colorFn(0, wp) : [0.85, 0.85, 0.85];
    colors.push(c[0], c[1], c[2]);
  }

  for (let pi = 0; pi < profile.length; pi++) {
    const pt = profile[pi];
    const start = positions.length / 3;
    ringStarts.push(start);
    for (let s = 0; s < radialSegs; s++) {
      const theta = (s / radialSegs) * Math.PI * 2;
      const r = radiusModFn ? radiusModFn(pi, theta, pt.r) : pt.r;
      const lx = Math.cos(theta) * r;
      const ly = Math.sin(theta) * r;
      const wp = frameToWorld(frame, lx, ly, pt.z);
      positions.push(wp[0], wp[1], wp[2]);
      const c = pt.colorFn ? pt.colorFn(theta, wp, r) : [0.85, 0.85, 0.85];
      colors.push(c[0], c[1], c[2]);
    }
  }

  let endPoleIdx = -1;
  if (capEnd) {
    const pLast = profile[profile.length - 1];
    const wp = frameToWorld(frame, 0, 0, pLast.z);
    endPoleIdx = positions.length / 3;
    positions.push(wp[0], wp[1], wp[2]);
    const c = pLast.colorFn ? pLast.colorFn(0, wp) : [0.85, 0.85, 0.85];
    colors.push(c[0], c[1], c[2]);
  }

  if (startPoleIdx !== -1) {
    const r0 = ringStarts[0];
    for (let s = 0; s < radialSegs; s++) {
      const sn = (s + 1) % radialSegs;
      indices.push(startPoleIdx, r0 + sn, r0 + s);
    }
  }

  for (let pi = 0; pi < ringStarts.length - 1; pi++) {
    const a0 = ringStarts[pi];
    const b0 = ringStarts[pi + 1];
    for (let s = 0; s < radialSegs; s++) {
      const sn = (s + 1) % radialSegs;
      indices.push(a0 + s, a0 + sn, b0 + sn);
      indices.push(a0 + s, b0 + sn, b0 + s);
    }
  }

  if (endPoleIdx !== -1) {
    const rLast = ringStarts[ringStarts.length - 1];
    for (let s = 0; s < radialSegs; s++) {
      const sn = (s + 1) % radialSegs;
      indices.push(rLast + s, rLast + sn, endPoleIdx);
    }
  }

  return { positions, colors, indices };
}

// ---------------------------------------------------------------------------
// 2. EarCup (Angled Earpiece Housing & Softly Beveled Raised Rim, ~0.058 m across)
// ---------------------------------------------------------------------------

function buildEarCup() {
  const cupColor = (baseVal, scuffAmt = 0.0, aoAmt = 0.0) => (_th, wp) => {
    const m = subtleWearVariation(wp);
    const v = baseVal + scuffAmt * (0.65 + 0.35 * m) - aoAmt;
    return clampColor3(v, v * 0.996, v * 0.988);
  };

  // Outer max radius = 0.0290 m -> exact 0.0580 m cup diameter!
  const profile = [
    { r: 0.0215, z: -0.0012, colorFn: cupColor(0.54, 0.0,  0.15) },
    // Mating chamfer against Handle lower cup-bowl
    { r: 0.0276, z:  0.0000, colorFn: cupColor(0.60, 0.0,  0.14) },
    { r: 0.0285, z:  0.0012, colorFn: cupColor(0.79, 0.02, 0.0) },
    // Smooth gently-curved receiver cap outer wall (58.0 mm diameter)
    { r: 0.0290, z:  0.0048, colorFn: cupColor(0.83, 0.04, 0.0) },
    { r: 0.0289, z:  0.0096, colorFn: cupColor(0.85, 0.06, 0.0) },
    { r: 0.0281, z:  0.0138, colorFn: cupColor(0.88, 0.10, 0.0) },
    // Softly beveled raised rim (catches subtle scuffed edge wear)
    { r: 0.0268, z:  0.0163, colorFn: cupColor(0.90, 0.11, 0.0) },
    { r: 0.0250, z:  0.0174, colorFn: cupColor(0.91, 0.10, 0.0) },
    { r: 0.0233, z:  0.0168, colorFn: cupColor(0.87, 0.07, 0.0) },
    // Inner bevel stepping down cleanly to frame EarGrille
    { r: 0.0224, z:  0.0152, colorFn: cupColor(0.75, 0.0,  0.09) },
    { r: 0.0220, z:  0.0124, colorFn: cupColor(0.58, 0.0,  0.15) },
    { r: 0.0215, z:  0.0108, colorFn: cupColor(0.48, 0.0,  0.18) },
    { r: 0.0215, z: -0.0012, colorFn: cupColor(0.48, 0.0,  0.18) },
  ];

  const geom = buildRevolvedPart({
    frame: EAR_FRAME,
    radialSegs: 48,
    profile,
  });

  return finalizeMesh('EarCup', 'Plastic', geom.positions, geom.indices, geom.colors, {
    checkVolume: true,
    creaseAngleDeg: 52,
  });
}

// ---------------------------------------------------------------------------
// 3. MouthCup (Angled Mouthpiece Base Housing below the Screw-On Ring)
// ---------------------------------------------------------------------------

function buildMouthCup() {
  const cupColor = (baseVal, scuffAmt = 0.0, aoAmt = 0.0) => (_th, wp) => {
    const m = subtleWearVariation(wp);
    const v = baseVal + scuffAmt * (0.65 + 0.35 * m) - aoAmt;
    return clampColor3(v, v * 0.996, v * 0.988);
  };

  const profile = [
    { r: 0.0212, z: -0.0012, colorFn: cupColor(0.52, 0.0,  0.15) },
    // Mating chamfer against Handle upper cup-bowl
    { r: 0.0276, z:  0.0000, colorFn: cupColor(0.58, 0.0,  0.15) },
    { r: 0.0284, z:  0.0012, colorFn: cupColor(0.79, 0.02, 0.0) },
    // Fixed lower transmitter collar
    { r: 0.0287, z:  0.0044, colorFn: cupColor(0.84, 0.05, 0.0) },
    { r: 0.0285, z:  0.0072, colorFn: cupColor(0.83, 0.04, 0.0) },
    // Crisp screw-cap parting groove beneath MouthRing
    { r: 0.0273, z:  0.0078, colorFn: cupColor(0.54, 0.0,  0.18) },
    // Inner threaded neck sleeve nested inside MouthRing
    { r: 0.0256, z:  0.0085, colorFn: cupColor(0.52, 0.0,  0.16) },
    { r: 0.0256, z:  0.0145, colorFn: cupColor(0.50, 0.0,  0.18) },
    { r: 0.0212, z:  0.0145, colorFn: cupColor(0.46, 0.0,  0.20) },
    { r: 0.0212, z: -0.0012, colorFn: cupColor(0.46, 0.0,  0.20) },
  ];

  const geom = buildRevolvedPart({
    frame: MOUTH_FRAME,
    radialSegs: 48,
    profile,
  });

  return finalizeMesh('MouthCup', 'Plastic', geom.positions, geom.indices, geom.colors, {
    checkVolume: true,
    creaseAngleDeg: 52,
  });
}

// ---------------------------------------------------------------------------
// 4. MouthRing (Screw-On Mouthpiece Cap Ring with Fine Knurling / Grip Ribs)
// ---------------------------------------------------------------------------

function buildMouthRing() {
  // 48 fine molded grip ribs around the 0.0584 m circumference (4 samples per rib -> 192 segs)
  const RIB_COUNT = 48;
  const SAMPLES_PER_RIB = 4;
  const radialSegs = RIB_COUNT * SAMPLES_PER_RIB; // 192

  const knurlWave = (theta) => {
    const phase = theta * RIB_COUNT;
    const raw = Math.cos(phase - Math.PI * 0.25);
    return clamp(0.5 + 0.62 * raw, 0.0, 1.0);
  };

  // Closed watertight screw-on ring profile (outer knurl peaks at r = 0.02915 m -> 0.0583 m diameter!)
  const ringProfile = [
    { r: 0.0222, z: 0.0135, knurlAmp: 0.0,     base: 0.48, scuff: 0.0,  ao: 0.18 },
    { r: 0.0255, z: 0.0080, knurlAmp: 0.0,     base: 0.56, scuff: 0.0,  ao: 0.14 },
    // Bottom chamfer of screw-on cap
    { r: 0.0278, z: 0.0081, knurlAmp: 0.00010, base: 0.65, scuff: 0.0,  ao: 0.12 },
    // Knurled grip band (7.2 mm tall)
    { r: 0.0284, z: 0.0091, knurlAmp: 0.00075, base: 0.80, scuff: 0.09, ao: 0.14 },
    { r: 0.0284, z: 0.0163, knurlAmp: 0.00075, base: 0.82, scuff: 0.11, ao: 0.12 },
    // Upper chamfer above knurling
    { r: 0.0280, z: 0.0176, knurlAmp: 0.00010, base: 0.87, scuff: 0.09, ao: 0.0 },
    // Softly beveled exposed front rim
    { r: 0.0263, z: 0.0193, knurlAmp: 0.0,     base: 0.90, scuff: 0.11, ao: 0.0 },
    { r: 0.0241, z: 0.0191, knurlAmp: 0.0,     base: 0.88, scuff: 0.08, ao: 0.0 },
    // Inner recessed lip framing MouthGrille
    { r: 0.0224, z: 0.0167, knurlAmp: 0.0,     base: 0.64, scuff: 0.0,  ao: 0.15 },
    { r: 0.0222, z: 0.0135, knurlAmp: 0.0,     base: 0.48, scuff: 0.0,  ao: 0.18 },
  ];

  const profileWithColors = ringProfile.map((p) => ({
    r: p.r,
    z: p.z,
    colorFn: (theta, wp) => {
      const m = subtleWearVariation(wp);
      const kw = p.knurlAmp > 0 ? knurlWave(theta) : 0.5;
      const knurlDelta = p.knurlAmp > 0.0002 ? lerp(-p.ao, p.scuff, kw) : (p.scuff * (0.65 + 0.35 * m) - p.ao);
      const v = p.base + knurlDelta * (0.72 + 0.28 * m);
      return clampColor3(v, v * 0.996, v * 0.988);
    },
  }));

  const geom = buildRevolvedPart({
    frame: MOUTH_FRAME,
    radialSegs,
    profile: profileWithColors,
    radiusModFn: (pi, theta, baseR) => {
      const amp = ringProfile[pi].knurlAmp;
      return amp > 0 ? baseR + amp * knurlWave(theta) : baseR;
    },
  });

  return finalizeMesh('MouthRing', 'Plastic', geom.positions, geom.indices, geom.colors, {
    checkVolume: true,
    creaseAngleDeg: 54,
  });
}

// ---------------------------------------------------------------------------
// 5 & 6. Perforated Domed Grille Generator (Actual Recessed 3D Holes!)
// ---------------------------------------------------------------------------

/**
 * Generates a watertight, manifold perforated domed circular face with TRUE 3D recessed holes
 * (chamfered top lip + deep cylindrical shaft wall + dark recessed floor) and baked vertex AO.
 *
 * Uses exact 12-sided O-grid radial sector tiles with 100% consistent outward (+axis) CCW winding!
 */
function buildPerforatedGrille({
  name,
  frame,
  outerRadius,
  domeZFn,        // (r) => local z height on the face
  centerHoleR,
  holeRings,      // array of { count, rCenter, rInner, rOuter, holeR }
  holeDepth = 0.0034,
  holeChamfer = 0.00032,
}) {
  const positions = [];
  const colors = [];
  const indices = [];

  const pushVert = (lx, ly, lz, col) => {
    const idx = positions.length / 3;
    const wp = frameToWorld(frame, lx, ly, lz);
    positions.push(wp[0], wp[1], wp[2]);
    colors.push(col[0], col[1], col[2]);
    return idx;
  };

  const faceColor = (r, extraAO = 0, rimLift = 0) => {
    const edgeAO = 0.24 * smoothstep(outerRadius * 0.72, outerRadius, r);
    const domeCenterWear = 0.08 * (1.0 - smoothstep(0.0, outerRadius * 0.65, r));
    const v = 0.85 + domeCenterWear + rimLift - edgeAO - extraAO;
    return clampColor3(v, v * 0.995, v * 0.988);
  };

  const holeFloorColor   = [0.13, 0.13, 0.125];
  const holeWallBotColor = [0.18, 0.175, 0.17];
  const holeWallTopColor = [0.46, 0.455, 0.445];

  // Builds a 12-sided chamfered recessed hole inside a 12-vertex tile perimeter.
  // CRITICAL WINDING NOTE:
  //   `outerLoop` is ordered CCW around the HOLE CENTER (hx, hy) when viewed from +axis!
  //   Therefore (outerLoop[k] -> outerLoop[kn]) x (outerLoop[k] -> innerRing[k]) points STRICTLY along +axis!
  const buildHoleOGrid = (outerLoop, hx, hy, holeR) => {
    const N = outerLoop.length; // 12
    const outerChamR = holeR + holeChamfer;

    const angles = [];
    for (let k = 0; k < N; k++) {
      const vi = outerLoop[k];
      const wp = [positions[vi * 3], positions[vi * 3 + 1], positions[vi * 3 + 2]];
      const loc = worldToFrame(frame, wp);
      angles.push(Math.atan2(loc[1] - hy, loc[0] - hx));
    }

    const chamferOuterRing = [];
    const chamferInnerRing = [];
    const shaftBottomRing = [];

    for (let k = 0; k < N; k++) {
      const a = angles[k];
      const ca = Math.cos(a), sa = Math.sin(a);

      // 1. Outer lip of hole chamfer on smooth dome surface
      const ox = hx + ca * outerChamR;
      const oy = hy + sa * outerChamR;
      const orad = Math.hypot(ox, oy);
      chamferOuterRing.push(pushVert(ox, oy, domeZFn(orad), faceColor(orad, 0.0, 0.055)));

      // 2. Inner edge of hole chamfer entering recessed shaft
      const ix = hx + ca * holeR;
      const iy = hy + sa * holeR;
      const irad = Math.hypot(ix, iy);
      chamferInnerRing.push(pushVert(ix, iy, domeZFn(irad) - holeChamfer * 0.95, holeWallTopColor));

      // 3. Bottom of recessed shaft (slight 4% molding draft inward)
      const bx = hx + ca * (holeR * 0.95);
      const by = hy + sa * (holeR * 0.95);
      shaftBottomRing.push(pushVert(bx, by, domeZFn(Math.hypot(hx, hy)) - holeDepth, holeWallBotColor));
    }

    const floorCenterIdx = pushVert(hx, hy, domeZFn(Math.hypot(hx, hy)) - holeDepth, holeFloorColor);

    // Since outerLoop is CCW around (hx, hy), moving inward from outerLoop -> chamferOuter -> chamferInner -> bottom
    // produces outward (+axis / inward-shaft) CCW normals!
    for (let k = 0; k < N; k++) {
      const kn = (k + 1) % N;
      // Smooth dome land from tile perimeter to hole chamfer
      indices.push(outerLoop[k], outerLoop[kn], chamferOuterRing[kn]);
      indices.push(outerLoop[k], chamferOuterRing[kn], chamferOuterRing[k]);

      // Micro-chamfer bevel catching specular light around every hole
      indices.push(chamferOuterRing[k], chamferOuterRing[kn], chamferInnerRing[kn]);
      indices.push(chamferOuterRing[k], chamferInnerRing[kn], chamferInnerRing[k]);

      // Deep recessed hole wall (normal points inward into hole cavity)
      indices.push(chamferInnerRing[k], chamferInnerRing[kn], shaftBottomRing[kn]);
      indices.push(chamferInnerRing[k], shaftBottomRing[kn], shaftBottomRing[k]);

      // Dark acoustic hole floor (normal points +axis out of hole)
      indices.push(shaftBottomRing[k], shaftBottomRing[kn], floorCenterIdx);
    }
  };

  const makePolarRing = (r, segCount, zOffset = 0, colOverride = null) => {
    const ring = [];
    const z = domeZFn(r) + zOffset;
    const col = colOverride || faceColor(r);
    for (let s = 0; s < segCount; s++) {
      const th = (s / segCount) * Math.PI * 2;
      ring.push(pushVert(Math.cos(th) * r, Math.sin(th) * r, z, col));
    }
    return ring;
  };

  // Connects innerRing -> outerRing with outward normal along +axis (CCW viewed from +axis)
  const stitchEqualRings = (innerRing, outerRing) => {
    const n = innerRing.length;
    for (let s = 0; s < n; s++) {
      const sn = (s + 1) % n;
      indices.push(innerRing[s], outerRing[s], outerRing[sn]);
      indices.push(innerRing[s], outerRing[sn], innerRing[sn]);
    }
  };

  // Connects innerRing (N) -> outerRing (2*N) with zero T-junctions and outward +axis normal
  const stitchDoubleRing = (innerRing, outerRing) => {
    const n = innerRing.length;
    for (let s = 0; s < n; s++) {
      const sn = (s + 1) % n;
      const o0 = 2 * s;
      const o1 = 2 * s + 1;
      const o2 = (2 * s + 2) % (2 * n);
      indices.push(innerRing[s], outerRing[o0], outerRing[o1]);
      indices.push(innerRing[s], outerRing[o1], innerRing[sn]);
      indices.push(innerRing[sn], outerRing[o1], outerRing[o2]);
    }
  };

  // ---- Step A: Center Recessed Hole ----
  const firstRingSpec = holeRings[0];
  const centerSegs = firstRingSpec.count * 3;
  const useHalfCenter = centerSegs > 24;
  const cSegs = useHalfCenter ? centerSegs / 2 : centerSegs;

  const cFloorIdx = pushVert(0, 0, domeZFn(0) - holeDepth, holeFloorColor);
  const cBotRing = makePolarRing(centerHoleR * 0.95, cSegs, -holeDepth, holeWallBotColor);
  const cTopInRing = makePolarRing(centerHoleR, cSegs, -holeChamfer * 0.95, holeWallTopColor);
  const cTopOutRing = makePolarRing(centerHoleR + holeChamfer, cSegs, 0, faceColor(centerHoleR + holeChamfer, 0.0, 0.055));

  for (let s = 0; s < cSegs; s++) {
    const sn = (s + 1) % cSegs;
    indices.push(cFloorIdx, cBotRing[s], cBotRing[sn]);
  }
  stitchEqualRings(cBotRing, cTopInRing);
  stitchEqualRings(cTopInRing, cTopOutRing);

  // Land bridge from center hole to inner boundary of first hole ring
  let prevRing = cTopOutRing;
  const rMidCenter = 0.5 * (centerHoleR + holeChamfer + firstRingSpec.rInner);
  if (useHalfCenter) {
    const midRing = makePolarRing(rMidCenter, centerSegs);
    stitchDoubleRing(prevRing, midRing);
    prevRing = midRing;
  } else {
    const midRing = makePolarRing(rMidCenter, cSegs);
    stitchEqualRings(prevRing, midRing);
    prevRing = midRing;
  }

  // ---- Step B: Concentric Rings of 12-Sided Recessed Holes ----
  for (let ri = 0; ri < holeRings.length; ri++) {
    const spec = holeRings[ri];
    const segsPerTile = 3;
    const ringSegs = spec.count * segsPerTile;

    const innerArcRing = makePolarRing(spec.rInner, ringSegs);
    if (prevRing.length === ringSegs) {
      stitchEqualRings(prevRing, innerArcRing);
    } else if (prevRing.length * 2 === ringSegs) {
      stitchDoubleRing(prevRing, innerArcRing);
    } else {
      throw new Error(`Unsupported ring segment transition: ${prevRing.length} -> ${ringSegs}`);
    }

    const outerArcRing = makePolarRing(spec.rOuter, ringSegs);

    const spokeVerts = [];
    for (let t = 0; t < spec.count; t++) {
      const th = (t / spec.count) * Math.PI * 2;
      const c = Math.cos(th), s = Math.sin(th);
      const r1 = lerp(spec.rInner, spec.rOuter, 1 / 3);
      const r2 = lerp(spec.rInner, spec.rOuter, 2 / 3);
      spokeVerts.push([
        pushVert(c * r1, s * r1, domeZFn(r1), faceColor(r1)),
        pushVert(c * r2, s * r2, domeZFn(r2), faceColor(r2)),
      ]);
    }

    for (let t = 0; t < spec.count; t++) {
      const tn = (t + 1) % spec.count;
      const i0 = t * segsPerTile;
      const i1 = i0 + 1;
      const i2 = i0 + 2;
      const i3 = (t * segsPerTile + 3) % ringSegs;

      // Perimeter loop ordered strictly CCW around the TILE INTERIOR (hx, hy) when viewed from +axis:
      //   left spoke outward (rInner -> rOuter at t):  inner[i0], spoke[t][0], spoke[t][1]
      //   outer arc CCW (t -> tn):                     outer[i0], outer[i1], outer[i2], outer[i3]
      //   right spoke inward (rOuter -> rInner at tn): spoke[tn][1], spoke[tn][0]
      //   inner arc CW (tn -> t):                      inner[i3], inner[i2], inner[i1]
      const tileLoop = [
        innerArcRing[i0],
        spokeVerts[t][0],
        spokeVerts[t][1],
        outerArcRing[i0],
        outerArcRing[i1],
        outerArcRing[i2],
        outerArcRing[i3],
        spokeVerts[tn][1],
        spokeVerts[tn][0],
        innerArcRing[i3],
        innerArcRing[i2],
        innerArcRing[i1],
      ];

      const thCenter = ((t + 0.5) / spec.count) * Math.PI * 2;
      const hx = Math.cos(thCenter) * spec.rCenter;
      const hy = Math.sin(thCenter) * spec.rCenter;

      buildHoleOGrid(tileLoop, hx, hy, spec.holeR);
    }

    prevRing = outerArcRing;
  }

  // ---- Step C: Smooth Outer Domed Margin & Seated Skirt ----
  const lastR = holeRings[holeRings.length - 1].rOuter;
  const finalSegs = prevRing.length;
  const marginMid = makePolarRing(lerp(lastR, outerRadius, 0.55), finalSegs);
  const rimEdge = makePolarRing(outerRadius, finalSegs, 0.0, faceColor(outerRadius, 0.08));
  const skirtRing = makePolarRing(outerRadius + 0.0005, finalSegs, -0.0022, [0.42, 0.42, 0.41]);

  stitchEqualRings(prevRing, marginMid);
  stitchEqualRings(marginMid, rimEdge);
  stitchEqualRings(rimEdge, skirtRing);

  return finalizeMesh(name, 'Grille', positions, indices, colors, {
    checkVolume: false,
    expectedNormalDir: frame.axis,
    creaseAngleDeg: 45, // glassy smooth dome, crisp normal breaks into recessed holes!
  });
}

/**
 * 5. EarGrille: Slightly domed perforated face with 1 center hole + 1 ring of 16 recessed holes.
 */
function buildEarGrille() {
  const outerRadius = 0.0224;
  const domeZFn = (r) => {
    const t = clamp(r / outerRadius, 0, 1);
    return 0.0135 + 0.0022 * (1.0 - t * t);
  };

  return buildPerforatedGrille({
    name: 'EarGrille',
    frame: EAR_FRAME,
    outerRadius,
    domeZFn,
    centerHoleR: 0.00145, // 2.9 mm center hole
    holeRings: [
      {
        count: 16,          // 16 ring holes + 1 center hole = 17 actual recessed holes
        rCenter: 0.0135,
        rInner:  0.0100,
        rOuter:  0.0170,
        holeR:   0.00120,   // 2.4 mm diameter round holes
      },
    ],
    holeDepth: 0.0034,
    holeChamfer: 0.00030,
  });
}

/**
 * 6. MouthGrille: Classic transmitter perforated grille with concentric rings of recessed holes
 * (1 center hole + 6 inner ring holes + 12 outer ring holes = 19 actual recessed holes).
 */
function buildMouthGrille() {
  const outerRadius = 0.0226;
  const domeZFn = (r) => {
    const t = clamp(r / outerRadius, 0, 1);
    return 0.0158 + 0.0013 * (1.0 - t * t);
  };

  return buildPerforatedGrille({
    name: 'MouthGrille',
    frame: MOUTH_FRAME,
    outerRadius,
    domeZFn,
    centerHoleR: 0.00145,
    holeRings: [
      {
        count: 6,
        rCenter: 0.0068,
        rInner:  0.0044,
        rOuter:  0.0094,
        holeR:   0.00124,
      },
      {
        count: 12,
        rCenter: 0.0144,
        rInner:  0.0114,
        rOuter:  0.0176,
        holeR:   0.00126,
      },
    ],
    holeDepth: 0.0034,
    holeChamfer: 0.00030,
  });
}

// ---------------------------------------------------------------------------
// 7. Boot (Tapered Rubber Strain-Relief Boot, 0.030 m long, tip at EXACT origin 0,0,0)
// ---------------------------------------------------------------------------

function buildBoot() {
  const BOOT_FRAME = {
    origin: [0, 0, 0],
    right:  [1, 0, 0],
    up:     [0, 0, -1],
    axis:   [0, 1, 0], // +axis = +Y
  };

  const rubberColor = (baseVal, grooveAO = 0.0, edgeLift = 0.0) => (_th, wp) => {
    const m = subtleWearVariation(wp);
    const v = baseVal + edgeLift * (0.65 + 0.35 * m) - grooveAO;
    return clampColor3(v, v * 0.995, v * 0.990);
  };

  // Authentic tapered neoprene strain-relief boot with crisp circumferential flex slots
  // between smooth conical lands, hollow cord-exit tip at exact y = 0.0000, and base seating collar at y = -0.0300.
  const profile = [
    // Recessed hollow cord-exit bore at the origin tip
    { r: 0.0023, z: -0.0034, colorFn: rubberColor(0.20, 0.10, 0.0) },
    { r: 0.0024, z: -0.0004, colorFn: rubberColor(0.42, 0.10, 0.0) },
    // Exact cord-exit tip lip at y = 0.0000
    { r: 0.0032, z:  0.0000, colorFn: rubberColor(0.84, 0.0,  0.06) },
    { r: 0.0043, z:  0.0000, colorFn: rubberColor(0.87, 0.0,  0.08) },
    { r: 0.0048, z: -0.0007, colorFn: rubberColor(0.86, 0.0,  0.05) },
    // Upper tapered nozzle land
    { r: 0.0054, z: -0.0050, colorFn: rubberColor(0.85, 0.0,  0.03) },

    // Flex slot 1
    { r: 0.0047, z: -0.0061, colorFn: rubberColor(0.48, 0.16, 0.0) },
    { r: 0.0060, z: -0.0073, colorFn: rubberColor(0.88, 0.0,  0.06) },
    { r: 0.0065, z: -0.0102, colorFn: rubberColor(0.86, 0.0,  0.04) },

    // Flex slot 2
    { r: 0.0056, z: -0.0114, colorFn: rubberColor(0.46, 0.17, 0.0) },
    { r: 0.0070, z: -0.0127, colorFn: rubberColor(0.88, 0.0,  0.06) },
    { r: 0.0075, z: -0.0158, colorFn: rubberColor(0.86, 0.0,  0.04) },

    // Flex slot 3
    { r: 0.0065, z: -0.0171, colorFn: rubberColor(0.46, 0.17, 0.0) },
    { r: 0.0080, z: -0.0185, colorFn: rubberColor(0.88, 0.0,  0.06) },
    { r: 0.0085, z: -0.0218, colorFn: rubberColor(0.86, 0.0,  0.04) },

    // Flex slot 4
    { r: 0.0075, z: -0.0231, colorFn: rubberColor(0.46, 0.17, 0.0) },
    { r: 0.0091, z: -0.0246, colorFn: rubberColor(0.88, 0.0,  0.06) },

    // Seating collar flange seated flush onto Handle's top socket boss at y = -0.0300
    { r: 0.0097, z: -0.0266, colorFn: rubberColor(0.87, 0.0,  0.05) },
    { r: 0.0097, z: -0.0296, colorFn: rubberColor(0.75, 0.09, 0.0) },
    { r: 0.0088, z: -0.0306, colorFn: rubberColor(0.52, 0.16, 0.0) },
    // Internal spigot tucked inside Handle boss
    { r: 0.0070, z: -0.0326, colorFn: rubberColor(0.40, 0.18, 0.0) },
  ];

  const geom = buildRevolvedPart({
    frame: BOOT_FRAME,
    radialSegs: 28,
    profile,
    capStart: true,
    capEnd: true,
  });

  return finalizeMesh('Boot', 'Rubber', geom.positions, geom.indices, geom.colors, {
    checkVolume: true,
    creaseAngleDeg: 52,
  });
}

// ---------------------------------------------------------------------------
// glTF 2.0 Binary (.glb) Writer (with POSITION, NORMAL, COLOR_0)
// ---------------------------------------------------------------------------

function buildGLB(meshes, materialsSpec) {
  const matNameToIndex = new Map();
  const gltfMaterials = materialsSpec.map((mat, idx) => {
    matNameToIndex.set(mat.name, idx);
    return {
      name: mat.name,
      pbrMetallicRoughness: {
        baseColorFactor: hexToLinearRGBA(mat.hex),
        metallicFactor: mat.metallic,
        roughnessFactor: mat.roughness,
      },
      doubleSided: false,
    };
  });

  const bufferChunks = [];
  let byteOffset = 0;

  const bufferViews = [];
  const accessors = [];
  const gltfMeshes = [];
  const gltfNodes = [];

  const appendBufferView = (typedArray, target) => {
    const pad = (4 - (byteOffset % 4)) % 4;
    if (pad > 0) {
      bufferChunks.push(Buffer.alloc(pad));
      byteOffset += pad;
    }
    const raw = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
    const viewIndex = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset,
      byteLength: raw.byteLength,
      target,
    });
    bufferChunks.push(raw);
    byteOffset += raw.byteLength;
    return viewIndex;
  };

  const childNodeIndices = [];
  gltfNodes.push({
    name: 'EmergencyHandset',
    children: childNodeIndices,
  });

  for (const m of meshes) {
    const matIdx = matNameToIndex.get(m.materialName);
    if (matIdx === undefined) {
      throw new Error(`Unknown material "${m.materialName}" on mesh "${m.name}"`);
    }

    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < m.positions.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        const v = m.positions[i + k];
        if (v < min[k]) min[k] = v;
        if (v > max[k]) max[k] = v;
      }
    }

    const posView  = appendBufferView(m.positions, 34962);
    const normView = appendBufferView(m.normals,   34962);
    const colView  = appendBufferView(m.colors,    34962);
    const idxView  = appendBufferView(m.indices,   34963);

    const posAccessor = accessors.length;
    accessors.push({
      bufferView: posView,
      componentType: 5126, // FLOAT
      count: m.positions.length / 3,
      type: 'VEC3',
      min,
      max,
    });

    const normAccessor = accessors.length;
    accessors.push({
      bufferView: normView,
      componentType: 5126, // FLOAT
      count: m.normals.length / 3,
      type: 'VEC3',
    });

    const colAccessor = accessors.length;
    accessors.push({
      bufferView: colView,
      componentType: 5126, // FLOAT
      count: m.colors.length / 3,
      type: 'VEC3',
    });

    const idxAccessor = accessors.length;
    accessors.push({
      bufferView: idxView,
      componentType: 5123, // UNSIGNED_SHORT
      count: m.indices.length,
      type: 'SCALAR',
    });

    const meshIndex = gltfMeshes.length;
    gltfMeshes.push({
      name: m.name,
      primitives: [
        {
          attributes: {
            POSITION: posAccessor,
            NORMAL: normAccessor,
            COLOR_0: colAccessor,
          },
          indices: idxAccessor,
          material: matIdx,
          mode: 4, // TRIANGLES
        },
      ],
    });

    const nodeIndex = gltfNodes.length;
    gltfNodes.push({
      name: m.name,
      mesh: meshIndex,
    });
    childNodeIndices.push(nodeIndex);
  }

  const binPad = (4 - (byteOffset % 4)) % 4;
  if (binPad > 0) {
    bufferChunks.push(Buffer.alloc(binPad));
    byteOffset += binPad;
  }
  const binBuffer = Buffer.concat(bufferChunks);

  const gltfJson = {
    asset: {
      version: '2.0',
      generator: 'build_handset.mjs (procedural glTF 2.0 builder)',
    },
    scene: 0,
    scenes: [
      {
        name: 'HandsetScene',
        nodes: [0],
      },
    ],
    nodes: gltfNodes,
    meshes: gltfMeshes,
    materials: gltfMaterials,
    accessors,
    bufferViews,
    buffers: [
      {
        byteLength: binBuffer.byteLength,
      },
    ],
  };

  const jsonRaw = Buffer.from(JSON.stringify(gltfJson), 'utf8');
  const jsonPad = (4 - (jsonRaw.byteLength % 4)) % 4;
  const jsonBuffer = jsonPad > 0
    ? Buffer.concat([jsonRaw, Buffer.alloc(jsonPad, 0x20)])
    : jsonRaw;

  const totalLength = 12 + 8 + jsonBuffer.byteLength + 8 + binBuffer.byteLength;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLength, 8);

  const jsonChunkHeader = Buffer.alloc(8);
  jsonChunkHeader.writeUInt32LE(jsonBuffer.byteLength, 0);
  jsonChunkHeader.writeUInt32LE(0x4e4f534a, 4);

  const binChunkHeader = Buffer.alloc(8);
  binChunkHeader.writeUInt32LE(binBuffer.byteLength, 0);
  binChunkHeader.writeUInt32LE(0x004e4942, 4);

  return Buffer.concat([header, jsonChunkHeader, jsonBuffer, binChunkHeader, binBuffer]);
}

// ---------------------------------------------------------------------------
// GLB Reader, Integrity Validator & Outward-Normal Checker
// ---------------------------------------------------------------------------

function verifyGLB(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.byteLength < 20) throw new Error('File too small to be a valid GLB');

  const magic = buf.readUInt32LE(0);
  const version = buf.readUInt32LE(4);
  const declaredLen = buf.readUInt32LE(8);
  if (magic !== 0x46546c67) throw new Error('Invalid GLB magic');
  if (version !== 2) throw new Error(`Unsupported glTF version: ${version}`);
  if (declaredLen !== buf.byteLength) throw new Error(`GLB length mismatch: ${declaredLen} vs ${buf.byteLength}`);

  const jsonLen = buf.readUInt32LE(12);
  const jsonType = buf.readUInt32LE(16);
  if (jsonType !== 0x4e4f534a) throw new Error('First chunk is not JSON');
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));

  const binHeaderOffset = 20 + jsonLen;
  const binLen = buf.readUInt32LE(binHeaderOffset);
  const binType = buf.readUInt32LE(binHeaderOffset + 4);
  if (binType !== 0x004e4942) throw new Error('Second chunk is not BIN');
  const binData = buf.subarray(binHeaderOffset + 8, binHeaderOffset + 8 + binLen);

  let totalTris = 0;
  let totalVerts = 0;
  const bboxMin = [Infinity, Infinity, Infinity];
  const bboxMax = [-Infinity, -Infinity, -Infinity];
  const meshReport = [];

  for (const mesh of gltf.meshes) {
    let meshTris = 0;
    let meshVerts = 0;
    let signedVol = 0;
    let normalAlignCount = 0;
    let normalFlipCount = 0;
    let meanFaceNormal = [0, 0, 0];
    let minColor = Infinity;
    let maxColor = -Infinity;
    const matNames = [];
    const mMin = [Infinity, Infinity, Infinity];
    const mMax = [-Infinity, -Infinity, -Infinity];

    for (const prim of mesh.primitives) {
      const posAcc  = gltf.accessors[prim.attributes.POSITION];
      const normAcc = gltf.accessors[prim.attributes.NORMAL];
      const colAcc  = gltf.accessors[prim.attributes.COLOR_0];
      const idxAcc  = gltf.accessors[prim.indices];
      const mat     = gltf.materials[prim.material];
      matNames.push(mat.name);

      if (!colAcc) throw new Error(`Missing COLOR_0 on mesh "${mesh.name}"`);

      const posView  = gltf.bufferViews[posAcc.bufferView];
      const normView = gltf.bufferViews[normAcc.bufferView];
      const colView  = gltf.bufferViews[colAcc.bufferView];
      const idxView  = gltf.bufferViews[idxAcc.bufferView];

      const posArr  = new Float32Array(binData.buffer, binData.byteOffset + posView.byteOffset, posAcc.count * 3);
      const normArr = new Float32Array(binData.buffer, binData.byteOffset + normView.byteOffset, normAcc.count * 3);
      const colArr  = new Float32Array(binData.buffer, binData.byteOffset + colView.byteOffset, colAcc.count * 3);
      const idxArr  = new Uint16Array(binData.buffer, binData.byteOffset + idxView.byteOffset, idxAcc.count);

      for (let i = 0; i < posArr.length; i += 3) {
        for (let k = 0; k < 3; k++) {
          const v = posArr[i + k];
          if (!Number.isFinite(v)) throw new Error(`Non-finite position in ${mesh.name}`);
          if (v < bboxMin[k]) bboxMin[k] = v;
          if (v > bboxMax[k]) bboxMax[k] = v;
          if (v < mMin[k]) mMin[k] = v;
          if (v > mMax[k]) mMax[k] = v;
        }
      }

      for (let i = 0; i < normArr.length; i += 3) {
        const nl = Math.hypot(normArr[i], normArr[i + 1], normArr[i + 2]);
        if (!Number.isFinite(nl) || Math.abs(nl - 1.0) > 0.01) {
          throw new Error(`Invalid normal length ${nl} in ${mesh.name}`);
        }
      }

      for (let i = 0; i < colArr.length; i++) {
        const c = colArr[i];
        if (!Number.isFinite(c) || c < -1e-5 || c > 1.0 + 1e-5) {
          throw new Error(`Out-of-range COLOR_0 value ${c} in ${mesh.name}`);
        }
        if (c < minColor) minColor = c;
        if (c > maxColor) maxColor = c;
      }

      // Position-keyed manifold orientation consistency check (works even across crease-split vertices!)
      const posKey = (vi) =>
        `${Math.round(posArr[vi * 3] * 1e5)},${Math.round(posArr[vi * 3 + 1] * 1e5)},${Math.round(posArr[vi * 3 + 2] * 1e5)}`;
      const dirEdgeSet = new Set();
      let dupDirEdges = 0;

      for (let i = 0; i < idxArr.length; i += 3) {
        const i0 = idxArr[i], i1 = idxArr[i + 1], i2 = idxArr[i + 2];
        if (i0 >= posAcc.count || i1 >= posAcc.count || i2 >= posAcc.count) {
          throw new Error(`Index out of bounds in ${mesh.name}`);
        }

        const k0 = posKey(i0), k1 = posKey(i1), k2 = posKey(i2);
        for (const [ka, kb] of [[k0, k1], [k1, k2], [k2, k0]]) {
          if (ka === kb) continue;
          const ek = `${ka}->${kb}`;
          if (dirEdgeSet.has(ek)) dupDirEdges++;
          dirEdgeSet.add(ek);
        }

        const p0 = [posArr[i0 * 3], posArr[i0 * 3 + 1], posArr[i0 * 3 + 2]];
        const p1 = [posArr[i1 * 3], posArr[i1 * 3 + 1], posArr[i1 * 3 + 2]];
        const p2 = [posArr[i2 * 3], posArr[i2 * 3 + 1], posArr[i2 * 3 + 2]];

        const fn = cross3(sub3(p1, p0), sub3(p2, p0));
        signedVol += dot3(p0, cross3(p1, p2)) / 6.0;
        meanFaceNormal = add3(meanFaceNormal, fn);

        const avgN = [
          normArr[i0 * 3] + normArr[i1 * 3] + normArr[i2 * 3],
          normArr[i0 * 3 + 1] + normArr[i1 * 3 + 1] + normArr[i2 * 3 + 1],
          normArr[i0 * 3 + 2] + normArr[i1 * 3 + 2] + normArr[i2 * 3 + 2],
        ];
        if (len3(fn) > 1e-12) {
          if (dot3(fn, avgN) >= 0) normalAlignCount++;
          else normalFlipCount++;
        }
      }

      if (dupDirEdges > 0) {
        throw new Error(`Manifold orientation error in ${mesh.name}: ${dupDirEdges} conflicting directed edges`);
      }

      meshTris += idxAcc.count / 3;
      meshVerts += posAcc.count;
      totalTris += idxAcc.count / 3;
      totalVerts += posAcc.count;
    }

    meshReport.push({
      name: mesh.name,
      tris: meshTris,
      verts: meshVerts,
      material: matNames.join(','),
      signedVol,
      meanNormalDir: norm3(meanFaceNormal),
      normalAlignCount,
      normalFlipCount,
      colorRange: [minColor, maxColor],
      bboxMin: mMin,
      bboxMax: mMax,
    });
  }

  return {
    fileSizeBytes: buf.byteLength,
    totalTris,
    totalVerts,
    materials: gltf.materials.map((m) => ({
      name: m.name,
      baseColorFactor: m.pbrMetallicRoughness.baseColorFactor,
      roughnessFactor: m.pbrMetallicRoughness.roughnessFactor,
      metallicFactor: m.pbrMetallicRoughness.metallicFactor,
    })),
    meshes: meshReport,
    bboxMin,
    bboxMax,
    size: [bboxMax[0] - bboxMin[0], bboxMax[1] - bboxMin[1], bboxMax[2] - bboxMin[2]],
  };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const MATERIALS = [
  { name: 'Plastic', hex: '#1f1e1c', metallic: 0.0, roughness: 0.42 },
  { name: 'Grille',  hex: '#2b2a27', metallic: 0.0, roughness: 0.55 },
  { name: 'Rubber',  hex: '#141312', metallic: 0.0, roughness: 0.80 },
];

function main() {
  const meshes = [
    buildHandle(),
    buildEarCup(),
    buildEarGrille(),
    buildMouthCup(),
    buildMouthRing(),
    buildMouthGrille(),
    buildBoot(),
  ];

  const glbBuffer = buildGLB(meshes, MATERIALS);
  fs.writeFileSync(OUTPUT_PATH, glbBuffer);

  const report = verifyGLB(OUTPUT_PATH);
  console.log(`Wrote: ${OUTPUT_PATH} (${(report.fileSizeBytes / 1024).toFixed(1)} KB)`);
  console.log(`Total triangles: ${report.totalTris} (budget: < 14000) | Vertices: ${report.totalVerts}`);
  console.log(`Materials (${report.materials.length}): ${report.materials.map((m) => `${m.name}(r=${m.roughnessFactor})`).join(', ')}`);
  console.log(`Bounding box min: [${report.bboxMin.map((n) => n.toFixed(4)).join(', ')}]`);
  console.log(`Bounding box max: [${report.bboxMax.map((n) => n.toFixed(4)).join(', ')}]`);
  console.log(`Dimensions (W x H x D): ${report.size.map((n) => n.toFixed(4)).join(' x ')} m`);
  console.log('Meshes:');
  for (const m of report.meshes) {
    console.log(
      `  - ${m.name.padEnd(12)} ${String(m.tris).padStart(5)} tris  ${String(m.verts).padStart(5)} verts  [${m.material.padEnd(7)}]` +
      `  vol=${m.signedVol.toExponential(2)}  nOK=${m.normalAlignCount}/${m.normalAlignCount + m.normalFlipCount}` +
      `  col=[${m.colorRange[0].toFixed(2)}..${m.colorRange[1].toFixed(2)}]`
    );
  }

  if (report.totalTris >= 14000) {
    throw new Error(`Triangle budget exceeded: ${report.totalTris} >= 14000`);
  }
  if (report.bboxMax[1] > 1e-5) {
    throw new Error(`Geometry extends above y=0: maxY=${report.bboxMax[1]}`);
  }
}

main();

#!/usr/bin/env node
/**
 * Procedural 3D Maneki-Neko (Japanese beckoning cat ceramic figurine) GLB generator.
 *
 * Outputs: maneki_neko.glb (glTF 2.0 binary, Y-up, meters, ~0.38 m tall,
 * origin at center of base with bottom touching y = 0, face looking toward +Z,
 * anatomical LEFT paw (+X) raised beckoning, RIGHT paw (-X) holding a gold oval koban coin).
 *
 * Zero external dependencies — runs with plain Node.js.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const OUTPUT_PATH = path.join(__dirname, 'maneki_neko.glb');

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

function vec3(x, y, z) { return [x, y, z]; }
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

function rotX(v, a) {
  const c = Math.cos(a), s = Math.sin(a);
  return [v[0], v[1] * c - v[2] * s, v[1] * s + v[2] * c];
}
function rotY(v, a) {
  const c = Math.cos(a), s = Math.sin(a);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
}
function rotZ(v, a) {
  const c = Math.cos(a), s = Math.sin(a);
  return [v[0] * c - v[1] * s, v[0] * s + v[1] * c, v[2]];
}

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}
function gauss(x, mu, sigma) {
  const d = (x - mu) / sigma;
  return Math.exp(-0.5 * d * d);
}

// Catmull-Rom spline interpolation for smooth organic curves
function evalCatmullRom(pts, t) {
  const n = pts.length - 1;
  const scaled = clamp(t, 0, 1) * n;
  const i = Math.min(Math.floor(scaled), n - 1);
  const u = scaled - i;
  const p0 = pts[Math.max(0, i - 1)];
  const p1 = pts[i];
  const p2 = pts[i + 1];
  const p3 = pts[Math.min(n, i + 2)];
  const u2 = u * u, u3 = u2 * u;
  const res = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    res[k] = 0.5 * (
      (2 * p1[k]) +
      (-p0[k] + p2[k]) * u +
      (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * u2 +
      (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * u3
    );
  }
  return res;
}

// ---------------------------------------------------------------------------
// Mesh construction helpers
// ---------------------------------------------------------------------------

/**
 * Ensures closed or open meshes have consistent outward CCW winding (for closed meshes
 * by checking signed volume) and computes smooth area-weighted vertex normals.
 */
function finalizeMesh(name, materialName, positions, indices, { checkVolume = true, creaseAngleDeg = null } = {}) {
  const vertCount = positions.length / 3;
  const idx = Array.from(indices);

  // If closed mesh, verify signed volume > 0 (outward CCW winding)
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
  }

  // Compute area-weighted smooth vertex normals
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < idx.length; i += 3) {
    const i0 = idx[i], i1 = idx[i + 1], i2 = idx[i + 2];
    const p0 = [positions[i0 * 3], positions[i0 * 3 + 1], positions[i0 * 3 + 2]];
    const p1 = [positions[i1 * 3], positions[i1 * 3 + 1], positions[i1 * 3 + 2]];
    const p2 = [positions[i2 * 3], positions[i2 * 3 + 1], positions[i2 * 3 + 2]];
    const e1 = sub3(p1, p0);
    const e2 = sub3(p2, p0);
    const n = cross3(e1, e2); // magnitude = 2 * triangle area
    for (const vi of [i0, i1, i2]) {
      normals[vi * 3] += n[0];
      normals[vi * 3 + 1] += n[1];
      normals[vi * 3 + 2] += n[2];
    }
  }
  for (let i = 0; i < vertCount; i++) {
    const nx = normals[i * 3], ny = normals[i * 3 + 1], nz = normals[i * 3 + 2];
    const l = Math.hypot(nx, ny, nz);
    if (l > 1e-12) {
      normals[i * 3] = nx / l;
      normals[i * 3 + 1] = ny / l;
      normals[i * 3 + 2] = nz / l;
    } else {
      normals[i * 3] = 0;
      normals[i * 3 + 1] = 1;
      normals[i * 3 + 2] = 0;
    }
  }

  // Silence unused option warning while keeping API extensible
  void creaseAngleDeg;

  return {
    name,
    materialName,
    positions: new Float32Array(positions),
    normals,
    indices: new Uint16Array(idx),
  };
}

function mergeGeometryParts(parts) {
  const positions = [];
  const indices = [];
  let offset = 0;
  for (const p of parts) {
    for (let i = 0; i < p.positions.length; i++) positions.push(p.positions[i]);
    for (let i = 0; i < p.indices.length; i++) indices.push(p.indices[i] + offset);
    offset += p.positions.length / 3;
  }
  return { positions, indices };
}

/**
 * Builds a closed topological sphere/lathe grid parameterized by:
 *   ring v in [0..rings] (v=0 is south pole, v=rings is north pole)
 *   radial u in [0..segs-1] around [0, 2*PI)
 * fn(vFrac, theta) -> [x, y, z]
 * Poles are single shared vertices so there are zero degenerate slits.
 */
function buildPolarSurface(rings, segs, fn) {
  const positions = [];
  const indices = [];

  // South pole (index 0)
  const sp = fn(0, 0);
  positions.push(sp[0], sp[1], sp[2]);

  // Intermediate rings: r = 1 .. rings-1
  for (let r = 1; r < rings; r++) {
    const v = r / rings;
    for (let s = 0; s < segs; s++) {
      const theta = (s / segs) * Math.PI * 2;
      const p = fn(v, theta);
      positions.push(p[0], p[1], p[2]);
    }
  }

  // North pole
  const np = fn(1, 0);
  const northIdx = positions.length / 3;
  positions.push(np[0], np[1], np[2]);

  const ringStart = (r) => 1 + (r - 1) * segs;

  // South cap
  for (let s = 0; s < segs; s++) {
    const sNext = (s + 1) % segs;
    indices.push(0, ringStart(1) + sNext, ringStart(1) + s);
  }

  // Body quads
  for (let r = 1; r < rings - 1; r++) {
    const a0 = ringStart(r);
    const b0 = ringStart(r + 1);
    for (let s = 0; s < segs; s++) {
      const sNext = (s + 1) % segs;
      const i00 = a0 + s;
      const i01 = a0 + sNext;
      const i10 = b0 + s;
      const i11 = b0 + sNext;
      indices.push(i00, i01, i11);
      indices.push(i00, i11, i10);
    }
  }

  // North cap
  const lastRing = ringStart(rings - 1);
  for (let s = 0; s < segs; s++) {
    const sNext = (s + 1) % segs;
    indices.push(lastRing + s, lastRing + sNext, northIdx);
  }

  return { positions, indices };
}

/**
 * Builds a smooth swept tube along a 3D curve with Parallel Transport (Bishop) frames
 * so there is no twisting flip.
 * curveFn(t) -> [x, y, z] for t in [0, 1]
 * radiusFn(t, phi) -> [rx, ry] or scalar radius in local (N, B) plane
 * closed: true for torus/collar, false for rounded-cap limb/tail/mouth
 */
function buildSweptTube({
  steps,
  radialSegs,
  curveFn,
  radiusFn,
  closed = false,
  capStart = true,
  capEnd = true,
  capRings = 3,
  initialNormalHint = [0, 0, 1],
}) {
  const sampleCount = closed ? steps : steps + 1;
  const centers = [];
  const tangents = [];

  for (let i = 0; i < sampleCount; i++) {
    const t = closed ? i / steps : i / steps;
    centers.push(curveFn(t));
  }
  for (let i = 0; i < sampleCount; i++) {
    let prev, next;
    if (closed) {
      prev = centers[(i - 1 + sampleCount) % sampleCount];
      next = centers[(i + 1) % sampleCount];
    } else {
      prev = centers[Math.max(0, i - 1)];
      next = centers[Math.min(sampleCount - 1, i + 1)];
    }
    tangents.push(norm3(sub3(next, prev)));
  }

  // Parallel transport frames
  const normals = [];
  const binormals = [];
  let t0 = tangents[0];
  let hint = initialNormalHint;
  if (Math.abs(dot3(t0, norm3(hint))) > 0.95) {
    hint = [1, 0, 0];
  }
  let n0 = norm3(sub3(hint, scale3(t0, dot3(hint, t0))));
  let b0 = norm3(cross3(t0, n0));
  normals.push(n0);
  binormals.push(b0);

  for (let i = 1; i < sampleCount; i++) {
    const tPrev = tangents[i - 1];
    const tCurr = tangents[i];
    const axis = cross3(tPrev, tCurr);
    const axisLen = len3(axis);
    let n = normals[i - 1];
    if (axisLen > 1e-6) {
      const k = scale3(axis, 1 / axisLen);
      const angle = Math.acos(clamp(dot3(tPrev, tCurr), -1, 1));
      // Rodrigues rotation of n around k by angle
      const c = Math.cos(angle), s = Math.sin(angle);
      n = add3(
        add3(scale3(n, c), scale3(cross3(k, n), s)),
        scale3(k, dot3(k, n) * (1 - c))
      );
    }
    // Re-orthogonalize
    n = norm3(sub3(n, scale3(tCurr, dot3(n, tCurr))));
    const b = norm3(cross3(tCurr, n));
    normals.push(n);
    binormals.push(b);
  }

  // If closed loop, distribute any holonomy twist smoothly around the loop
  if (closed) {
    const tEnd = tangents[0];
    const nLast = normals[sampleCount - 1];
    // Transport last frame one step back to 0
    const axis = cross3(tangents[sampleCount - 1], tEnd);
    const axisLen = len3(axis);
    let nWrapped = nLast;
    if (axisLen > 1e-6) {
      const k = scale3(axis, 1 / axisLen);
      const angle = Math.acos(clamp(dot3(tangents[sampleCount - 1], tEnd), -1, 1));
      const c = Math.cos(angle), s = Math.sin(angle);
      nWrapped = add3(
        add3(scale3(nWrapped, c), scale3(cross3(k, nWrapped), s)),
        scale3(k, dot3(k, nWrapped) * (1 - c))
      );
    }
    nWrapped = norm3(sub3(nWrapped, scale3(tEnd, dot3(nWrapped, tEnd))));
    const twistAngle = Math.atan2(dot3(nWrapped, binormals[0]), dot3(nWrapped, normals[0]));
    for (let i = 0; i < sampleCount; i++) {
      const a = -twistAngle * (i / sampleCount);
      const c = Math.cos(a), s = Math.sin(a);
      const ni = normals[i], bi = binormals[i];
      normals[i] = add3(scale3(ni, c), scale3(bi, s));
      binormals[i] = add3(scale3(ni, -s), scale3(bi, c));
    }
  }

  const positions = [];
  const indices = [];
  const ringsVertStart = [];

  const pushRing = (center, nVec, bVec, t, scale = 1.0, axialOffset = 0, tangent = [0, 1, 0]) => {
    const start = positions.length / 3;
    ringsVertStart.push(start);
    for (let j = 0; j < radialSegs; j++) {
      const phi = (j / radialSegs) * Math.PI * 2;
      const rSpec = radiusFn(t, phi);
      const rx = (Array.isArray(rSpec) ? rSpec[0] : rSpec) * scale;
      const ry = (Array.isArray(rSpec) ? rSpec[1] : rSpec) * scale;
      const offset = add3(
        add3(scale3(nVec, Math.cos(phi) * rx), scale3(bVec, Math.sin(phi) * ry)),
        scale3(tangent, axialOffset)
      );
      const p = add3(center, offset);
      positions.push(p[0], p[1], p[2]);
    }
    return start;
  };

  let startPoleIdx = -1;
  if (!closed && capStart) {
    const rSpec0 = radiusFn(0, 0);
    const avgR = Array.isArray(rSpec0) ? 0.5 * (rSpec0[0] + rSpec0[1]) : rSpec0;
    const pole = add3(centers[0], scale3(tangents[0], -avgR * 0.85));
    startPoleIdx = positions.length / 3;
    positions.push(pole[0], pole[1], pole[2]);
    for (let k = capRings - 1; k >= 1; k--) {
      const a = (k / capRings) * (Math.PI * 0.5);
      pushRing(centers[0], normals[0], binormals[0], 0, Math.cos(a), -Math.sin(a) * avgR * 0.85, tangents[0]);
    }
  }

  for (let i = 0; i < sampleCount; i++) {
    const t = closed ? i / steps : i / steps;
    pushRing(centers[i], normals[i], binormals[i], t, 1.0, 0, tangents[i]);
  }

  let endPoleIdx = -1;
  if (!closed && capEnd) {
    const last = sampleCount - 1;
    const rSpec1 = radiusFn(1, 0);
    const avgR = Array.isArray(rSpec1) ? 0.5 * (rSpec1[0] + rSpec1[1]) : rSpec1;
    for (let k = 1; k < capRings; k++) {
      const a = (k / capRings) * (Math.PI * 0.5);
      pushRing(centers[last], normals[last], binormals[last], 1, Math.cos(a), Math.sin(a) * avgR * 0.85, tangents[last]);
    }
    const pole = add3(centers[last], scale3(tangents[last], avgR * 0.85));
    endPoleIdx = positions.length / 3;
    positions.push(pole[0], pole[1], pole[2]);
  }

  // Connect start pole
  if (startPoleIdx !== -1) {
    const r0 = ringsVertStart[0];
    for (let j = 0; j < radialSegs; j++) {
      const jNext = (j + 1) % radialSegs;
      indices.push(startPoleIdx, r0 + jNext, r0 + j);
    }
  }

  // Connect adjacent rings
  const ringCount = ringsVertStart.length;
  const pairs = closed ? ringCount : ringCount - 1;
  for (let r = 0; r < pairs; r++) {
    const a0 = ringsVertStart[r];
    const b0 = ringsVertStart[(r + 1) % ringCount];
    for (let j = 0; j < radialSegs; j++) {
      const jNext = (j + 1) % radialSegs;
      indices.push(a0 + j, a0 + jNext, b0 + jNext);
      indices.push(a0 + j, b0 + jNext, b0 + j);
    }
  }

  // Connect end pole
  if (endPoleIdx !== -1) {
    const rLast = ringsVertStart[ringCount - 1];
    for (let j = 0; j < radialSegs; j++) {
      const jNext = (j + 1) % radialSegs;
      indices.push(rLast + j, rLast + jNext, endPoleIdx);
    }
  }

  return { positions, indices };
}

// ---------------------------------------------------------------------------
// Head surface evaluator (shared so eyes, pupils, nose, mouth, whiskers conform!)
// ---------------------------------------------------------------------------

const HEAD_CENTER = [0, 0.270, 0.005];

function evalHeadPoint(lat, lon) {
  // lat in [-PI/2, PI/2], lon in [0, 2*PI), lon=0 is +Z, lon=PI/2 is +X (cat's LEFT)
  const cosLat = Math.cos(lat);
  const sinLat = Math.sin(lat);
  const sinLon = Math.sin(lon);
  const cosLon = Math.cos(lon);

  // Direction unit vector (x = sinLon*cosLat, y = sinLat, z = cosLon*cosLat)
  const dx = sinLon * cosLat;
  const dy = sinLat;
  const dz = cosLon * cosLat;

  // Classic plump old-fashioned ceramic maneki-neko head:
  // wider across cheeks, gentle taper toward crown, soft muzzle swell
  let rx = 0.088;
  let ry = 0.071;
  let rz = 0.078;

  // Wider chubby lower cheeks (around dy = -0.22)
  const cheekBand = gauss(dy, -0.20, 0.34);
  rx += 0.007 * cheekBand;

  // Slight narrowing at the upper crown so ears sit naturally
  const crownTaper = smoothstep(0.25, 0.95, dy);
  rx -= 0.006 * crownTaper;
  rz -= 0.004 * crownTaper;

  // Soft front muzzle / cheek-pad fullness
  const frontMask = Math.max(0, dz);
  const muzzle = gauss(dy, -0.22, 0.25) * Math.pow(frontMask, 2.2) * 0.0065;
  // Twin whisker pads on either side of muzzle
  const whiskerPadL = gauss(dx, 0.24, 0.18) * gauss(dy, -0.26, 0.17) * Math.pow(frontMask, 2.0) * 0.0045;
  const whiskerPadR = gauss(dx, -0.24, 0.18) * gauss(dy, -0.26, 0.17) * Math.pow(frontMask, 2.0) * 0.0045;

  // Subtle chin flattening under the head where it joins the collar
  const underChin = smoothstep(-0.62, -0.98, dy);
  ry -= 0.004 * underChin;

  const extraFront = muzzle + whiskerPadL + whiskerPadR;

  return [
    HEAD_CENTER[0] + dx * rx,
    HEAD_CENTER[1] + dy * ry,
    HEAD_CENTER[2] + dz * (rz + extraFront),
  ];
}

function evalHeadSurfaceAndNormal(lat, lon) {
  const eps = 1e-4;
  const p = evalHeadPoint(lat, lon);
  const pLat = evalHeadPoint(Math.min(Math.PI * 0.499, lat + eps), lon);
  const pLon = evalHeadPoint(lat, lon + eps);
  const dLat = sub3(pLat, p);
  const dLon = sub3(pLon, p);
  // Check outward normal direction (dot with p - HEAD_CENTER > 0)
  let n = norm3(cross3(dLat, dLon));
  if (dot3(n, sub3(p, HEAD_CENTER)) < 0) n = scale3(n, -1);
  return { p, n, tLat: norm3(dLat), tLon: norm3(dLon) };
}

// ---------------------------------------------------------------------------
// Individual figurine part builders
// ---------------------------------------------------------------------------

/**
 * 1. Body: plump classic sitting maneki-neko torso with subtle haunches & flat base at y=0
 */
function buildBody() {
  // v in [0, 1] maps from base center (y=0) up to neck top inside head (y=0.220)
  const rings = 20;
  const segs = 30;

  const geom = buildPolarSurface(rings, segs, (v, theta) => {
    // theta = 0 -> +Z (front), theta = PI/2 -> +X (cat's left)
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);

    // Base flat plate with smooth rounded ceramic fillet near bottom
    if (v === 0) return [0, 0, 0];
    if (v === 1) return [0, 0.222, 0.002];

    let y, rx, rz, zShift = 0;

    if (v < 0.14) {
      // Flat underside disk transitioning smoothly onto base rim
      const t = v / 0.14;
      const rScale = t * 0.92;
      y = 0.0;
      rx = 0.088 * rScale;
      rz = 0.084 * rScale;
      zShift = -0.002;
    } else if (v < 0.22) {
      // Soft bevel at bottom rim
      const t = (v - 0.14) / 0.08;
      const a = t * Math.PI * 0.5;
      y = 0.010 * (1 - Math.cos(a));
      const rFactor = 0.92 + 0.08 * Math.sin(a);
      rx = 0.089 * rFactor;
      rz = 0.085 * rFactor;
      zShift = -0.002;
    } else {
      // Main plump pear-shaped body rising from y=0.010 to y=0.222
      const u = (v - 0.22) / 0.78; // 0..1
      y = 0.010 + u * 0.212;

      // Plump lower belly/hips peaking around u=0.30 (y~0.074), tapering to cozy neck at u=0.92 (y~0.205)
      const bellyCurve =
        0.089 * (1 - u) +
        0.056 * u +
        0.018 * Math.sin(Math.pow(u, 0.78) * Math.PI) -
        0.008 * smoothstep(0.75, 1.0, u);

      rx = bellyCurve * 1.05;
      rz = bellyCurve * 0.98;

      // Subtle forward belly fullness and slight upper-back curve
      zShift = -0.002 + 0.009 * Math.sin(u * Math.PI) - 0.004 * smoothstep(0.65, 1.0, u);

      // Sculpt sitting cat haunches on lower left & right sides (u in 0.05..0.52)
      const haunchY = gauss(u, 0.24, 0.19);
      const haunchSide = Math.pow(Math.abs(sinT), 1.8) * (0.65 + 0.35 * Math.max(0, -cosT + 0.35));
      rx += 0.010 * haunchY * haunchSide;

      // Gentle plump chest mound in front
      const chest = gauss(u, 0.52, 0.22) * Math.pow(Math.max(0, cosT), 2.0);
      rz += 0.007 * chest;

      // Gentle rounded lower back curve
      const backCurve = gauss(u, 0.30, 0.24) * Math.pow(Math.max(0, -cosT), 2.0);
      rz += 0.006 * backCurve;

      // Taper smoothly into top cap inside head
      if (u > 0.94) {
        const capT = (u - 0.94) / 0.06;
        const s = Math.cos(capT * Math.PI * 0.45);
        rx *= s;
        rz *= s;
      }
    }

    return [sinT * rx, y, zShift + cosT * rz];
  });

  return finalizeMesh('Body', 'Porcelain', geom.positions, geom.indices);
}

/**
 * 2. Head: big, round, charmingly old-fashioned ceramic cat head
 */
function buildHead() {
  const rings = 18;
  const segs = 28;
  const geom = buildPolarSurface(rings, segs, (v, theta) => {
    const lat = (v - 0.5) * Math.PI;
    return evalHeadPoint(lat, theta);
  });
  return finalizeMesh('Head', 'Porcelain', geom.positions, geom.indices);
}

/**
 * 3. Ears: pointed ceramic cat ears (outer Porcelain + inner Red)
 * side = +1 for EarL (+X, cat's left), -1 for EarR (-X, cat's right)
 */
function buildEarPair(side) {
  const suffix = side > 0 ? 'L' : 'R';

  // Local ear shape: base at y=0, tip at y=H, front faces +Z, back faces -Z
  // Slightly cupped front face and rounded plump ceramic tip
  const H = 0.072;
  const baseRx = 0.029;
  const baseRz = 0.022;

  const transformEarPoint = (pLocal) => {
    // Tilt outward (around Z), slight forward lean (around X), slight outward yaw (around Y)
    let p = rotX(pLocal, 0.06);
    p = rotZ(p, -side * 0.30);
    p = rotY(p, side * 0.15);
    return add3(p, [side * 0.049, 0.312, 0.003]);
  };

  // Outer Porcelain Ear
  const outerGeom = buildPolarSurface(9, 14, (v, theta) => {
    if (v === 0) return transformEarPoint([0, -0.006, 0]);
    if (v === 1) return transformEarPoint([0, H, 0.001]);

    // Smooth dome-pointed ceramic profile (gently rounded tip)
    const u = v;
    const y = -0.006 + u * (H + 0.006);
    const taper = Math.pow(1 - u * 0.96, 0.62) * (1 - 0.18 * smoothstep(0.82, 1.0, u));
    const rx = baseRx * taper;
    const rz = baseRz * taper;

    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);

    // Gently scoop the front face (+Z, cosT > 0) for authentic cat ear dish
    let zLocal = cosT * rz;
    if (cosT > 0) {
      const scoop = Math.pow(cosT, 1.5) * Math.sin(u * Math.PI) * 0.006;
      zLocal = cosT * rz * 0.72 - scoop;
    } else {
      zLocal = cosT * rz * 1.15;
    }

    const xLocal = sinT * rx * (1 + 0.12 * (1 - u) * Math.abs(sinT));
    return transformEarPoint([xLocal, y, zLocal]);
  });

  // Inner Red Ear Pad nestled cleanly in the front dish of the outer ear
  const innerGeom = buildPolarSurface(6, 10, (v, theta) => {
    const H_in = 0.042;
    const baseRxIn = 0.0165;
    const baseRzIn = 0.0060;

    const toInnerPos = (pLocal) => {
      return transformEarPoint([pLocal[0], pLocal[1] + 0.012, pLocal[2] + 0.0052]);
    };

    if (v === 0) return toInnerPos([0, 0, 0]);
    if (v === 1) return toInnerPos([0, H_in, -0.0022]);

    const u = v;
    const y = u * H_in;
    const taper = Math.pow(1 - u * 0.96, 0.68);
    const rx = baseRxIn * taper;
    const rz = baseRzIn * taper;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);

    const zFollow = -0.0026 * u + 0.0018 * Math.sin(u * Math.PI);
    const xLocal = sinT * rx;
    const zLocal = cosT * rz + zFollow;

    return toInnerPos([xLocal, y, zLocal]);
  });

  return [
    finalizeMesh(`Ear${suffix}`, 'Porcelain', outerGeom.positions, outerGeom.indices),
    finalizeMesh(`EarInner${suffix}`, 'Red', innerGeom.positions, innerGeom.indices),
  ];
}

/**
 * 4. Raised LEFT Paw (+X) beckoning!
 * Classic plump ceramic arm tucked cozily beside torso and cheek, curling forward to beckon.
 */
function buildPawRaised() {
  const controlPts = [
    [0.056, 0.156, 0.018], // embedded cleanly in left shoulder
    [0.082, 0.168, 0.044], // plump upper arm hugging torso
    [0.090, 0.206, 0.058], // cozy elbow bend rising close to shoulder
    [0.092, 0.246, 0.062], // forearm rising right beside left cheek
    [0.088, 0.272, 0.072], // wrist curving forward beside cheek
    [0.082, 0.270, 0.086], // plump beckoning paw curled forward & slightly down (+Z)
  ];

  const geom = buildSweptTube({
    steps: 15,
    radialSegs: 12,
    curveFn: (t) => evalCatmullRom(controlPts, t),
    radiusFn: (t, phi) => {
      // Sturdy vintage ceramic arm -> plump rounded mitten paw at tip
      const baseR =
        0.027 * (1 - smoothstep(0.0, 0.55, t)) +
        0.0215 * smoothstep(0.0, 0.55, t) +
        0.0055 * gauss(t, 0.88, 0.16) -
        0.0025 * smoothstep(0.92, 1.0, t);

      const palmFlat = 1 - 0.16 * smoothstep(0.65, 1.0, t);
      const pawWidth = 1 + 0.16 * smoothstep(0.65, 1.0, t);
      const toeWave = 1 + 0.04 * smoothstep(0.75, 1.0, t) * Math.cos(3 * phi);
      return [baseR * palmFlat * toeWave, baseR * pawWidth * toeWave];
    },
    closed: false,
    capStart: true,
    capEnd: true,
    capRings: 3,
    initialNormalHint: [0, 0, 1],
  });

  return finalizeMesh('PawRaised', 'Porcelain', geom.positions, geom.indices);
}

/**
 * 5. Right Paw (-X) tucked snugly against the body, clasping the gold koban coin
 */
function buildPawRight() {
  const controlPts = [
    [-0.058, 0.150, 0.016], // embedded cleanly in right shoulder
    [-0.082, 0.134, 0.046], // cozy upper arm hugging right side
    [-0.076, 0.114, 0.084], // forearm curving across chest
    [-0.052, 0.106, 0.104], // wrist meeting right rim of coin
    [-0.032, 0.105, 0.110], // plump paw cradling the right side of the coin
  ];

  const geom = buildSweptTube({
    steps: 12,
    radialSegs: 12,
    curveFn: (t) => evalCatmullRom(controlPts, t),
    radiusFn: (t) => {
      const r =
        0.025 * (1 - smoothstep(0.0, 0.6, t)) +
        0.0195 * smoothstep(0.0, 0.6, t) +
        0.0035 * gauss(t, 0.88, 0.18);
      const flat = 1 - 0.20 * smoothstep(0.6, 1.0, t);
      return [r * flat, r * 1.12];
    },
    closed: false,
    capStart: true,
    capEnd: true,
    capRings: 3,
    initialNormalHint: [0, 0, 1],
  });

  return finalizeMesh('PawRight', 'Porcelain', geom.positions, geom.indices);
}

/**
 * 6. Gold Oval Koban Coin held prominently against the chest/belly
 * Sculpted classic Edo koban oval with raised rim border and subtle horizontal ridges.
 */
function buildCoin() {
  const segs = 26;
  const rxMax = 0.032;
  const ryMax = 0.046;
  const halfThick = 0.0055;

  const profile = [
    [0.0, -halfThick],          // back center pole (v=0)
    [0.55, -halfThick],
    [0.86, -halfThick * 0.92],
    [0.98, -halfThick * 0.55],
    [1.00, 0.0],
    [0.98, halfThick * 0.65],
    [0.90, halfThick * 1.25],   // crisp raised classic koban rim!
    [0.78, halfThick * 1.15],   // inner edge of raised rim
    [0.72, halfThick * 0.72],   // recessed inner stamped face
    [0.42, halfThick * 0.78],   // subtle domed center of coin
    [0.0, halfThick * 0.80],    // front center pole (v=1)
  ];

  const rings = profile.length - 1;

  const transformCoin = (pLocal) => {
    // Tilt gently backward to match the belly slope (z=0.104 at y=0.098, z=0.093 at y=0.145)
    let p = rotX(pLocal, -0.15);
    p = rotY(p, -0.04);
    return add3(p, [-0.002, 0.101, 0.1065]);
  };

  const geom = buildPolarSurface(rings, segs, (v, theta) => {
    const idx = Math.round(v * rings);
    const [rScale, zBase] = profile[idx];

    // Classic Edo koban oval (superellipse exponent 2.25)
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    const sup = Math.pow(Math.pow(Math.abs(c), 2.25) + Math.pow(Math.abs(s), 2.25), -1 / 2.25);

    const x = s * sup * rxMax * rScale;
    const y = c * sup * ryMax * rScale;

    // Subtle embossed horizontal koban stamping ridges on recessed inner face
    let z = zBase;
    if (idx >= 8 && idx <= 9) {
      z += 0.00075 * Math.cos(y * 230);
    }

    return transformCoin([x, y, z]);
  });

  return finalizeMesh('Coin', 'Gold', geom.positions, geom.indices);
}

/**
 * 7. Red Collar wrapping snugly around the neck, dipping gently in front under the chin
 */
function buildCollar() {
  const geom = buildSweptTube({
    steps: 24,
    radialSegs: 10,
    closed: true,
    curveFn: (t) => {
      const a = t * Math.PI * 2; // a=0 -> +Z (front), a=PI/2 -> +X
      const rx = 0.061;
      const rz = 0.061;
      const x = Math.sin(a) * rx;
      const z = 0.004 + Math.cos(a) * rz;
      // Dip slightly in front for bell, rise gently in back
      const y = 0.207 - 0.008 * Math.cos(a) + 0.002 * Math.cos(2 * a);
      return [x, y, z];
    },
    radiusFn: (t) => {
      const a = t * Math.PI * 2;
      const backKnot = 0.0022 * Math.pow(Math.max(0, -Math.cos(a)), 6);
      return [0.0088 + backKnot, 0.0108 + backKnot];
    },
    initialNormalHint: [0, 1, 0],
  });

  return finalizeMesh('Collar', 'Red', geom.positions, geom.indices);
}

/**
 * 8. Gold Suzu Bell hanging snugly from the front-center of the red collar
 */
function buildBell() {
  const bellCenter = [0, 0.182, 0.075];
  const R = 0.0158;

  const bodyGeom = buildPolarSurface(10, 18, (v, theta) => {
    const lat = (v - 0.5) * Math.PI;
    const cosL = Math.cos(lat);
    const sinL = Math.sin(lat);

    const ridge = 0.0019 * gauss(lat, 0.0, 0.16);
    const bottomDimple = -0.0016 * gauss(lat, -Math.PI * 0.5, 0.28) * (0.4 + 0.6 * Math.abs(Math.cos(theta)));
    const r = R + ridge + bottomDimple;

    return [
      bellCenter[0] + Math.sin(theta) * cosL * r,
      bellCenter[1] + sinL * (R * 0.96) + (lat < 0 ? bottomDimple * 0.3 : 0),
      bellCenter[2] + Math.cos(theta) * cosL * r,
    ];
  });

  const loopGeom = buildSweptTube({
    steps: 8,
    radialSegs: 6,
    closed: true,
    curveFn: (t) => {
      const a = t * Math.PI * 2;
      const lr = 0.0050;
      return [
        bellCenter[0],
        bellCenter[1] + R + 0.0025 + Math.sin(a) * lr,
        bellCenter[2] - 0.004 + Math.cos(a) * lr,
      ];
    },
    radiusFn: () => 0.0020,
    initialNormalHint: [1, 0, 0],
  });

  const merged = mergeGeometryParts([bodyGeom, loopGeom]);
  return finalizeMesh('Bell', 'Gold', merged.positions, merged.indices);
}

/**
 * 9. Eyes (EyeL at +X, EyeR at -X) using material named exactly "Eye"
 * and Pupils (PupilL at +X, PupilR at -X) using material "Black"
 */
function buildEyeAndPupil(side) {
  const suffix = side > 0 ? 'L' : 'R';
  const eyeLat = 0.07;         // gently lower for cute round vintage forehead
  const eyeLon = side * 0.43;  // ~24.6 degrees left/right of +Z center

  const { p: baseP, n: surfN, tLat, tLon } = evalHeadSurfaceAndNormal(eyeLat, eyeLon);

  // Build orthonormal tangent frame on the head surface with gentle friendly cat-eye slant
  const slant = side * 0.11; // slightly angled up toward outer edges
  const uAxis = norm3(add3(scale3(tLon, Math.cos(slant)), scale3(tLat, Math.sin(slant))));
  const vAxis = norm3(cross3(surfN, uAxis));

  // Ensure vAxis points generally upward (+Y)
  const upV = vAxis[1] >= 0 ? vAxis : scale3(vAxis, -1);
  const rightU = norm3(cross3(upV, surfN));

  // Helper to build a conformed oval dome sitting on the head surface
  const buildConformedDome = (rx, ry, height, backDepth, offsetAlongN, rings, segs, almondFactor) => {
    return buildPolarSurface(rings, segs, (v, theta) => {
      // v=0 -> back center embedded inside head; v=1 -> front dome apex
      const angle = (v - 0.5) * Math.PI; // -PI/2 .. +PI/2
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);

      const cx = Math.cos(theta);
      const sy = Math.sin(theta);

      // Gentle cat-eye almond shaping (slightly narrower at inner/outer corners)
      const almondY = 1 - almondFactor * Math.pow(cx, 2);

      const u = cx * cosA * rx;
      const w = sy * cosA * ry * almondY;
      // Curve slightly back around head curvature so edges hug the porcelain cleanly
      const headWrap = -(u * u + w * w) * 5.2;
      const h = (sinA >= 0 ? sinA * height : sinA * backDepth) + headWrap + offsetAlongN;

      return add3(
        add3(add3(baseP, scale3(rightU, u)), scale3(upV, w)),
        scale3(surfN, h)
      );
    });
  };

  // Pale yellow retroreflective eye surface ("Eye")
  const eyeGeom = buildConformedDome(
    0.0135,  // horizontal radius (~2.7 cm wide cute big eyes)
    0.0112,  // vertical radius (~2.2 cm tall)
    0.0044,  // gentle ceramic dome protrusion
    0.0035,  // embedded slightly into head so zero gap
    0.0005,
    6,
    16,
    0.16
  );

  // Black vertical-oval cat pupil sitting cleanly proud of the eye surface (zero Z-fighting)
  const pupilGeom = buildConformedDome(
    0.0046,  // classic cat pupil width
    0.0082,  // vertical cat pupil height (leaving generous glowing yellow iris around!)
    0.0020,
    0.0018,
    0.0038,  // proud of eye dome apex
    5,
    12,
    0.08
  );

  return [
    finalizeMesh(`Eye${suffix}`, 'Eye', eyeGeom.positions, eyeGeom.indices),
    finalizeMesh(`Pupil${suffix}`, 'Black', pupilGeom.positions, pupilGeom.indices),
  ];
}

/**
 * 10. Small rounded triangular ceramic Nose (Red)
 */
function buildNose() {
  const { p: baseP, n: surfN, tLat, tLon } = evalHeadSurfaceAndNormal(-0.18, 0.0);
  const upV = norm3(tLat);
  const rightU = norm3(tLon);

  const geom = buildPolarSurface(5, 12, (v, theta) => {
    const angle = (v - 0.5) * Math.PI;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);

    // Cute inverted-triangle / rounded heart cat nose
    const cx = Math.cos(theta);
    const sy = Math.sin(theta);
    // Wider at top (sy > 0), gently pointed toward bottom (sy < 0)
    const triX = 1 + 0.24 * sy;
    const rx = 0.0072 * triX;
    const ry = 0.0052;

    const u = cx * cosA * rx;
    const w = sy * cosA * ry;
    const h = (sinA >= 0 ? sinA * 0.0038 : sinA * 0.0025) + 0.0004;

    return add3(
      add3(add3(baseP, scale3(rightU, u)), scale3(upV, w)),
      scale3(surfN, h)
    );
  });

  return finalizeMesh('Nose', 'Red', geom.positions, geom.indices);
}

/**
 * 11. Classic cute cat "ω" Mouth (Black) + tiny philtrum connecting to nose
 */
function buildMouth() {
  // Helper: map (lon, lat) directly onto the head surface + small normal offset
  const onHead = (lat, lon, offset = 0.0014) => {
    const { p, n } = evalHeadSurfaceAndNormal(lat, lon);
    return add3(p, scale3(n, offset));
  };

  // Left half of "ω" smile (lon from 0 to +0.24)
  const leftSmilePts = [
    onHead(-0.30, 0.00),
    onHead(-0.36, 0.06),
    onHead(-0.37, 0.14),
    onHead(-0.33, 0.21),
    onHead(-0.27, 0.25),
  ];

  // Right half of "ω" smile (lon from 0 to -0.24)
  const rightSmilePts = [
    onHead(-0.30, 0.00),
    onHead(-0.36, -0.06),
    onHead(-0.37, -0.14),
    onHead(-0.33, -0.21),
    onHead(-0.27, -0.25),
  ];

  // Short vertical philtrum line from nose bottom to mouth center
  const philtrumPts = [
    onHead(-0.21, 0.00, 0.0012),
    onHead(-0.255, 0.00, 0.0014),
    onHead(-0.305, 0.00, 0.0014),
  ];

  const leftTube = buildSweptTube({
    steps: 8,
    radialSegs: 6,
    curveFn: (t) => evalCatmullRom(leftSmilePts, t),
    radiusFn: (t) => 0.0021 * (1 - 0.25 * smoothstep(0.75, 1.0, t)),
    capRings: 2,
    initialNormalHint: [0, 0, 1],
  });

  const rightTube = buildSweptTube({
    steps: 8,
    radialSegs: 6,
    curveFn: (t) => evalCatmullRom(rightSmilePts, t),
    radiusFn: (t) => 0.0021 * (1 - 0.25 * smoothstep(0.75, 1.0, t)),
    capRings: 2,
    initialNormalHint: [0, 0, 1],
  });

  const philTube = buildSweptTube({
    steps: 4,
    radialSegs: 6,
    curveFn: (t) => evalCatmullRom(philtrumPts, t),
    radiusFn: () => 0.0019,
    capRings: 2,
    initialNormalHint: [0, 0, 1],
  });

  const merged = mergeGeometryParts([leftTube, rightTube, philTube]);
  return finalizeMesh('Mouth', 'Black', merged.positions, merged.indices, { checkVolume: false });
}

/**
 * 12. Traditional painted-style ceramic Whiskers on each cheek (Black)
 */
function buildWhiskers(side) {
  const suffix = side > 0 ? 'L' : 'R';
  const onHead = (lat, lon, offset = 0.0011) => {
    const { p, n } = evalHeadSurfaceAndNormal(lat, lon);
    return add3(p, scale3(n, offset));
  };

  const strokes = [
    // Upper whisker
    [onHead(-0.14, side * 0.48), onHead(-0.11, side * 0.67), onHead(-0.07, side * 0.85)],
    // Middle whisker
    [onHead(-0.23, side * 0.50), onHead(-0.22, side * 0.70), onHead(-0.21, side * 0.90)],
    // Lower whisker
    [onHead(-0.32, side * 0.48), onHead(-0.34, side * 0.66), onHead(-0.36, side * 0.84)],
  ];

  const parts = strokes.map((pts) =>
    buildSweptTube({
      steps: 5,
      radialSegs: 5,
      curveFn: (t) => evalCatmullRom(pts, t),
      radiusFn: (t) => 0.00155 * (1 - 0.35 * t),
      capRings: 1,
      initialNormalHint: [0, 1, 0],
    })
  );

  const merged = mergeGeometryParts(parts);
  return finalizeMesh(`Whiskers${suffix}`, 'Black', merged.positions, merged.indices, { checkVolume: false });
}

/**
 * 13. Seated hind Feet peeking out neatly at the front-bottom base (y = 0)
 */
function buildFoot(side) {
  const suffix = side > 0 ? 'L' : 'R';

  const transformFoot = (pLocal) => {
    let p = rotY(pLocal, side * 0.42);
    return add3(p, [side * 0.056, 0.0, 0.068]);
  };

  const geom = buildPolarSurface(8, 12, (v, theta) => {
    const lat = (v - 0.5) * Math.PI;
    const cosL = Math.cos(lat);
    const sinL = Math.sin(lat);
    const rx = 0.022;
    const ry = 0.015;
    const rz = 0.030;

    // Flatten bottom neatly so it rests flush on y = 0
    let y = (sinL + 1) * ry;
    if (sinL < -0.55) {
      y = 0.0;
    } else {
      const t = (sinL + 0.55) / 1.55;
      y = Math.pow(t, 0.85) * (ry * 1.9);
    }

    // Subtle cute toe scallops on the front
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    const toeBump = cosT > 0.2 ? 1 + 0.04 * Math.cos(3 * theta) * cosT : 1;

    return transformFoot([
      sinT * cosL * rx * toeBump,
      y,
      cosT * cosL * rz * toeBump,
    ]);
  });

  return finalizeMesh(`Foot${suffix}`, 'Porcelain', geom.positions, geom.indices);
}

/**
 * 14. Cute curled ceramic Tail hugging the back-lower base
 */
function buildTail() {
  const controlPts = [
    [0.000, 0.036, -0.066], // tail root at lower back center
    [-0.030, 0.026, -0.088],
    [-0.068, 0.022, -0.072],
    [-0.092, 0.025, -0.038],
    [-0.094, 0.034, -0.006], // cute upturned curled tip hugging right haunch
  ];

  const geom = buildSweptTube({
    steps: 14,
    radialSegs: 10,
    curveFn: (t) => evalCatmullRom(controlPts, t),
    radiusFn: (t) => {
      const r = 0.0165 * (1 - 0.18 * t) + 0.002 * gauss(t, 0.92, 0.14);
      return [r, r * 0.92];
    },
    closed: false,
    capStart: true,
    capEnd: true,
    capRings: 2,
    initialNormalHint: [0, 1, 0],
  });

  return finalizeMesh('Tail', 'Porcelain', geom.positions, geom.indices);
}

// ---------------------------------------------------------------------------
// Scale normalization & grounding pass
// ---------------------------------------------------------------------------

function normalizeModel(meshes, targetHeight = 0.380) {
  let minY = Infinity, maxY = -Infinity;
  for (const m of meshes) {
    for (let i = 1; i < m.positions.length; i += 3) {
      const y = m.positions[i];
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  const rawHeight = maxY - minY;
  const scale = targetHeight / rawHeight;

  for (const m of meshes) {
    for (let i = 0; i < m.positions.length; i += 3) {
      m.positions[i] *= scale;
      m.positions[i + 1] = (m.positions[i + 1] - minY) * scale;
      m.positions[i + 2] *= scale;
      // Snap tiny floating-point dust near y=0 cleanly to 0
      if (m.positions[i + 1] < 1e-6) m.positions[i + 1] = 0;
    }
  }
}

// ---------------------------------------------------------------------------
// glTF 2.0 Binary (.glb) writer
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
    // 4-byte align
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

  // Root node at index 0
  const childNodeIndices = [];
  gltfNodes.push({
    name: 'ManekiNeko',
    children: childNodeIndices,
  });

  for (const m of meshes) {
    const matIdx = matNameToIndex.get(m.materialName);
    if (matIdx === undefined) {
      throw new Error(`Unknown material "${m.materialName}" on mesh "${m.name}"`);
    }

    // Compute exact POSITION min/max (required by glTF 2.0 spec)
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < m.positions.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        const v = m.positions[i + k];
        if (v < min[k]) min[k] = v;
        if (v > max[k]) max[k] = v;
      }
    }

    const posView = appendBufferView(m.positions, 34962); // ARRAY_BUFFER
    const normView = appendBufferView(m.normals, 34962);  // ARRAY_BUFFER
    const idxView = appendBufferView(m.indices, 34963);   // ELEMENT_ARRAY_BUFFER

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

  // Pad final BIN chunk to 4-byte boundary with 0x00
  const binPad = (4 - (byteOffset % 4)) % 4;
  if (binPad > 0) {
    bufferChunks.push(Buffer.alloc(binPad));
    byteOffset += binPad;
  }
  const binBuffer = Buffer.concat(bufferChunks);

  const gltfJson = {
    asset: {
      version: '2.0',
      generator: 'build_maneki.mjs (procedural glTF 2.0 builder)',
    },
    scene: 0,
    scenes: [
      {
        name: 'ManekiNekoScene',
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
    ? Buffer.concat([jsonRaw, Buffer.alloc(jsonPad, 0x20)]) // spaces per glTF 2.0 spec
    : jsonRaw;

  const totalLength = 12 + 8 + jsonBuffer.byteLength + 8 + binBuffer.byteLength;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // "glTF"
  header.writeUInt32LE(2, 4);          // version 2
  header.writeUInt32LE(totalLength, 8);

  const jsonChunkHeader = Buffer.alloc(8);
  jsonChunkHeader.writeUInt32LE(jsonBuffer.byteLength, 0);
  jsonChunkHeader.writeUInt32LE(0x4e4f534a, 4); // "JSON"

  const binChunkHeader = Buffer.alloc(8);
  binChunkHeader.writeUInt32LE(binBuffer.byteLength, 0);
  binChunkHeader.writeUInt32LE(0x004e4942, 4); // "BIN\0"

  return Buffer.concat([header, jsonChunkHeader, jsonBuffer, binChunkHeader, binBuffer]);
}

// ---------------------------------------------------------------------------
// GLB Reader & Validator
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
  const jsonStr = buf.subarray(20, 20 + jsonLen).toString('utf8');
  const gltf = JSON.parse(jsonStr);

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
    const matNames = [];
    for (const prim of mesh.primitives) {
      const posAcc = gltf.accessors[prim.attributes.POSITION];
      const normAcc = gltf.accessors[prim.attributes.NORMAL];
      const idxAcc = gltf.accessors[prim.indices];
      const mat = gltf.materials[prim.material];
      matNames.push(mat.name);

      // Verify binary data integrity (no NaNs, unit normals, valid indices)
      const posView = gltf.bufferViews[posAcc.bufferView];
      const normView = gltf.bufferViews[normAcc.bufferView];
      const idxView = gltf.bufferViews[idxAcc.bufferView];

      const posArr = new Float32Array(binData.buffer, binData.byteOffset + posView.byteOffset, posAcc.count * 3);
      const normArr = new Float32Array(binData.buffer, binData.byteOffset + normView.byteOffset, normAcc.count * 3);
      const idxArr = new Uint16Array(binData.buffer, binData.byteOffset + idxView.byteOffset, idxAcc.count);

      for (let i = 0; i < posArr.length; i += 3) {
        for (let k = 0; k < 3; k++) {
          const v = posArr[i + k];
          if (!Number.isFinite(v)) throw new Error(`Non-finite position in ${mesh.name}`);
          if (v < bboxMin[k]) bboxMin[k] = v;
          if (v > bboxMax[k]) bboxMax[k] = v;
        }
      }
      for (let i = 0; i < normArr.length; i += 3) {
        const nl = Math.hypot(normArr[i], normArr[i + 1], normArr[i + 2]);
        if (!Number.isFinite(nl) || Math.abs(nl - 1.0) > 0.01) {
          throw new Error(`Invalid normal length ${nl} in ${mesh.name}`);
        }
      }
      for (let i = 0; i < idxArr.length; i++) {
        if (idxArr[i] >= posAcc.count) {
          throw new Error(`Index out of bounds in ${mesh.name}`);
        }
      }

      const tris = idxAcc.count / 3;
      meshTris += tris;
      totalTris += tris;
      totalVerts += posAcc.count;
    }
    meshReport.push({ name: mesh.name, tris: meshTris, material: matNames.join(',') });
  }

  return {
    fileSizeBytes: buf.byteLength,
    totalTris,
    totalVerts,
    materials: gltf.materials.map((m) => m.name),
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
  { name: 'Porcelain', hex: '#e6e0d2', metallic: 0.0, roughness: 0.35 },
  { name: 'Red',       hex: '#9c1d17', metallic: 0.0, roughness: 0.35 },
  { name: 'Gold',      hex: '#a8863a', metallic: 0.6, roughness: 0.30 },
  { name: 'Black',     hex: '#1b1816', metallic: 0.0, roughness: 0.32 },
  { name: 'Eye',       hex: '#d9c86a', metallic: 0.0, roughness: 0.22 },
];

function main() {
  const meshes = [
    buildBody(),
    buildHead(),
    ...buildEarPair(+1),      // EarL, EarInnerL (+X = cat's left)
    ...buildEarPair(-1),      // EarR, EarInnerR (-X = cat's right)
    buildPawRaised(),         // +X = cat's LEFT paw raised beckoning
    buildPawRight(),          // -X = cat's RIGHT paw holding coin
    buildCoin(),
    buildCollar(),
    buildBell(),
    ...buildEyeAndPupil(+1),  // EyeL, PupilL (+X)
    ...buildEyeAndPupil(-1),  // EyeR, PupilR (-X)
    buildNose(),
    buildMouth(),
    buildWhiskers(+1),        // WhiskersL (+X)
    buildWhiskers(-1),        // WhiskersR (-X)
    buildFoot(+1),            // FootL (+X)
    buildFoot(-1),            // FootR (-X)
    buildTail(),
  ];

  normalizeModel(meshes, 0.380);

  const glbBuffer = buildGLB(meshes, MATERIALS);
  fs.writeFileSync(OUTPUT_PATH, glbBuffer);

  const report = verifyGLB(OUTPUT_PATH);
  console.log(`Wrote: ${OUTPUT_PATH} (${(report.fileSizeBytes / 1024).toFixed(1)} KB)`);
  console.log(`Total triangles: ${report.totalTris} (limit: 8000) | Vertices: ${report.totalVerts}`);
  console.log(`Materials (${report.materials.length}): ${report.materials.join(', ')}`);
  console.log(
    `Bounding box min: [${report.bboxMin.map((n) => n.toFixed(4)).join(', ')}]`
  );
  console.log(
    `Bounding box max: [${report.bboxMax.map((n) => n.toFixed(4)).join(', ')}]`
  );
  console.log(
    `Dimensions (W x H x D): ${report.size.map((n) => n.toFixed(4)).join(' x ')} m`
  );
  console.log('Meshes:');
  for (const m of report.meshes) {
    console.log(`  - ${m.name.padEnd(12)} ${String(m.tris).padStart(4)} tris  [${m.material}]`);
  }

  if (report.totalTris >= 8000) {
    throw new Error(`Triangle budget exceeded: ${report.totalTris} >= 8000`);
  }
}

main();

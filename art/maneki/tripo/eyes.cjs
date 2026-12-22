// Tripo の招き猫で、目（暗い瞳）がどこにあるかを 3D で調べる
const fs = require('fs')
const b = fs.readFileSync('maneki_tripo.glb'); const n = b.readUInt32LE(12); const j = JSON.parse(b.slice(20, 20 + n)); const bin = b.slice(20 + n + 8)
const acc = i => { const a = j.accessors[i], bv = j.bufferViews[a.bufferView]; const o = (bv.byteOffset || 0) + (a.byteOffset || 0); const k = { VEC3: 3, VEC2: 2, SCALAR: 1 }[a.type]; const T = a.componentType === 5126 ? Float32Array : a.componentType === 5125 ? Uint32Array : Uint16Array; return new T(bin.buffer.slice(bin.byteOffset + o, bin.byteOffset + o + a.count * k * T.BYTES_PER_ELEMENT)) }
const p = j.meshes[0].primitives[0]; const P = acc(p.attributes.POSITION), U = acc(p.attributes.TEXCOORD_0), I = acc(p.indices)
const tex = fs.readFileSync('tex_1.rgb'); const S = 1024
const col = (u, v) => { const x = Math.min(S - 1, Math.max(0, Math.floor(u * S))), y = Math.min(S - 1, Math.max(0, Math.floor(v * S))); const o = (y * S + x) * 3; return [tex[o], tex[o + 1], tex[o + 2]] }
const G = 50, grid = {}
for (let t = 0; t < I.length; t += 3) for (let s = 0; s < 60; s++) {
  let a = Math.random(), c = Math.random(); if (a + c > 1) { a = 1 - a; c = 1 - c }
  const w = [1 - a - c, a, c]; const pos = [0, 0, 0], uv = [0, 0]
  for (let k = 0; k < 3; k++) { const vi = I[t + k]; for (let d = 0; d < 3; d++) pos[d] += w[k] * P[vi * 3 + d]; uv[0] += w[k] * U[vi * 2]; uv[1] += w[k] * U[vi * 2 + 1] }
  if (pos[2] < .08 || pos[1] < .5) continue
  const [r, g, bb] = col(uv[0], uv[1]); const lum = (r + g + bb) / 3
  const key = Math.floor((pos[0] + .35) * G) + ',' + Math.floor(pos[1] * G)
  grid[key] = grid[key] || [0, 0]; grid[key][1]++; if (lum < 50) grid[key][0]++
}
let out = ''
for (let gy = Math.floor(.95 * G); gy >= Math.floor(.5 * G); gy--) {
  let row = (gy / G).toFixed(2) + ' '
  for (let gx = 0; gx < 35; gx++) { const c = grid[gx + ',' + gy]; row += !c ? ' ' : c[0] / c[1] > .5 ? '#' : c[0] / c[1] > .2 ? '+' : '.' }
  out += row + '\n'
}
console.log(out); console.log('col0 x=-0.35, step', 1 / G)
// それぞれの目の中心・面の向き・大きさ
const pts = { L: [], R: [] }
for (let t = 0; t < I.length; t += 3) {
  const vs = [0, 1, 2].map(k => [P[I[t + k] * 3], P[I[t + k] * 3 + 1], P[I[t + k] * 3 + 2]])
  const e1 = vs[1].map((v, d) => v - vs[0][d]), e2 = vs[2].map((v, d) => v - vs[0][d])
  const nr = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]
  for (let s = 0; s < 80; s++) {
    let a = Math.random(), c = Math.random(); if (a + c > 1) { a = 1 - a; c = 1 - c }
    const w = [1 - a - c, a, c]; const pos = [0, 0, 0], uv = [0, 0]
    for (let k = 0; k < 3; k++) { const vi = I[t + k]; for (let d = 0; d < 3; d++) pos[d] += w[k] * P[vi * 3 + d]; uv[0] += w[k] * U[vi * 2]; uv[1] += w[k] * U[vi * 2 + 1] }
    if (pos[2] < .08 || pos[1] < .66 || pos[1] > .78) continue
    const [r, g, bb] = col(uv[0], uv[1]); if ((r + g + bb) / 3 > 50) continue
    if (pos[0] > -.2 && pos[0] < -.06) pts.L.push([...pos, ...nr])
    if (pos[0] > -.02 && pos[0] < .1) pts.R.push([...pos, ...nr])
  }
}
for (const k of ['L', 'R']) {
  const q = pts[k]; const m = [0, 1, 2, 3, 4, 5].map(d => q.reduce((s, p) => s + p[d], 0) / q.length)
  const nl = Math.hypot(m[3], m[4], m[5])
  const ext = [0, 1].map(d => { const v = q.map(p => p[d]).sort((a, b) => a - b); return [v[Math.floor(v.length * .05)], v[Math.floor(v.length * .95)]] })
  console.log(k, q.length, 'c', m.slice(0, 3).map(v => v.toFixed(3)).join(','), 'n', [m[3] / nl, m[4] / nl, m[5] / nl].map(v => v.toFixed(2)).join(','), 'x', ext[0].map(v => v.toFixed(3)).join('..'), 'y', ext[1].map(v => v.toFixed(3)).join('..'))
}

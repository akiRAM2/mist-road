// node --max-old-space-size=8000 pack_broadleaf.mjs（art/ で実行）
// Poly Haven の広葉樹 2 種（CC0）を、沼の奥に並べられる重さまで落とす。
//  Jacaranda Tree（Rob Tuytel, Rico Cilliers）：幹と枝は形を保って間引き、羽状の葉は 1 枚ずつ板（アルファで抜く）に置き換えて数を減らす
//  Shrub 02（Rico Cilliers）：4 株をそれぞれ間引いて低木の変種にする
// 出力 public/broadleaf.bin … [区画数] と各区画 [頂点数, 索引数]、続けて各区画の頂点（pos3 norm3 uv2）と索引（Uint32）
//   区画 0 幹、1 枝、2 葉、3〜6 低木
import fs from 'node:fs'
import sharp from 'sharp'
import { MeshoptSimplifier as S } from 'meshoptimizer'
await S.ready

function loader(dir, name) {
  const g = JSON.parse(fs.readFileSync(dir + name + '_1k.gltf')), bytes = fs.readFileSync(dir + name + '.bin')
  const read = i => {
    const a = g.accessors[i], v = g.bufferViews[a.bufferView]
    const T = ({ 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array })[a.componentType]
    return new T(bytes.buffer, bytes.byteOffset + (v.byteOffset || 0) + (a.byteOffset || 0), a.count * ({ SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 })[a.type])
  }
  return { g, read }
}

/** 形を保って間引き、[pos3 norm3 uv2] と索引にまとめる */
function simplified(pos, norm, uv, idx, tris, sloppy = false) {
  let out
  if (sloppy) out = S.simplifySloppy(idx, pos, 3, null, tris * 3, 1)[0]
  else out = S.simplifyWithAttributes(idx, pos, 3, uv, 2, [.4, .4], null, tris * 3, .05, [])[0]
  const [remap, count] = S.compactMesh(out)
  const v = new Float32Array(count * 8)
  remap.forEach((o, i) => {
    if (o >= count) return
    v.set(pos.subarray(i * 3, i * 3 + 3), o * 8)
    v.set(norm.subarray(i * 3, i * 3 + 3), o * 8 + 3)
    v.set(uv.subarray(i * 2, i * 2 + 2), o * 8 + 6)
  })
  return { v, i: out }
}

const parts = []
{
  const { g, read } = loader('broadleaf/jacaranda_tree/', 'jacaranda_tree')
  const prims = g.meshes[0].primitives
  const get = p => [read(p.attributes.POSITION), read(p.attributes.NORMAL), read(p.attributes.TEXCOORD_0), Uint32Array.from(read(p.indices))]
  const trunk = get(prims[1]), branches = get(prims[0])
  parts.push(simplified(...trunk, 3200, true))
  parts.push(simplified(...branches, 5200, true))
  // 葉：つながった 1 枚（羽状の複葉）ごとに、主な 2 軸の平面へ投影した長方形の板にする。uv は面内座標からの一次近似
  const [pos, , uv, idx] = get(prims[2])
  const n = pos.length / 3
  const par = new Int32Array(n).map((_, i) => i)
  const f = x => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x] } return x }
  for (let i = 0; i < idx.length; i += 3) { const a = f(idx[i]); par[f(idx[i + 1])] = a; par[f(idx[i + 2])] = a }
  const comps = new Map()
  for (let i = 0; i < n; i++) { const r = f(i); let c = comps.get(r); if (!c) comps.set(r, c = []); c.push(i) }
  let seed = 7
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const keep = +(process.env.KEEP || .045), grow = 1.75
  const V = [], I = []
  for (const list of comps.values()) {
    if (rnd() > keep || list.length < 6) continue
    const c = [0, 0, 0]
    for (const i of list) for (let k = 0; k < 3; k++) c[k] += pos[i * 3 + k] / list.length
    const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]
    for (const i of list) { const d = [0, 1, 2].map(k => pos[i * 3 + k] - c[k]); for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) C[a][b] += d[a] * d[b] }
    // 冪乗法で第 1・第 2 主軸
    const power = (M, skip) => { let v = [1, .3, .2]; for (let it = 0; it < 30; it++) { let w = [0, 1, 2].map(a => M[a][0] * v[0] + M[a][1] * v[1] + M[a][2] * v[2]); if (skip) { const d = w[0] * skip[0] + w[1] * skip[1] + w[2] * skip[2]; w = w.map((x, k) => x - d * skip[k]) } const l = Math.hypot(...w) || 1; v = w.map(x => x / l) } return v }
    const e1 = power(C), e2 = power(C, e1)
    const nrm = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]
    // 面内座標 (s, t) と uv の一次近似 uv = A (s, t, 1)
    let mins = 1e9, maxs = -1e9, mint = 1e9, maxt = -1e9
    const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], Bu = [0, 0, 0], Bv = [0, 0, 0]
    for (const i of list) {
      const d = [0, 1, 2].map(k => pos[i * 3 + k] - c[k])
      const s = d[0] * e1[0] + d[1] * e1[1] + d[2] * e1[2], t = d[0] * e2[0] + d[1] * e2[1] + d[2] * e2[2]
      mins = Math.min(mins, s); maxs = Math.max(maxs, s); mint = Math.min(mint, t); maxt = Math.max(maxt, t)
      const x = [s, t, 1]
      for (let a = 0; a < 3; a++) { for (let b = 0; b < 3; b++) M[a][b] += x[a] * x[b]; Bu[a] += x[a] * uv[i * 2]; Bv[a] += x[a] * uv[i * 2 + 1] }
    }
    const solve = (M, B) => { const m = M.map((r, i) => [...r, B[i]]); for (let i = 0; i < 3; i++) { let p = i; for (let r = i + 1; r < 3; r++) if (Math.abs(m[r][i]) > Math.abs(m[p][i])) p = r;[m[i], m[p]] = [m[p], m[i]]; if (Math.abs(m[i][i]) < 1e-12) return null; for (let r = 0; r < 3; r++) if (r !== i) { const k = m[r][i] / m[i][i]; for (let q = i; q < 4; q++) m[r][q] -= k * m[i][q] } } return [0, 1, 2].map(i => m[i][3] / m[i][i]) }
    const au = solve(M, Bu), av = solve(M, Bv)
    if (!au || !av) continue
    const base = V.length / 8
    for (const [s, t] of [[mins, mint], [maxs, mint], [maxs, maxt], [mins, maxt]]) {
      const p = [0, 1, 2].map(k => c[k] + (e1[k] * s + e2[k] * t) * grow)
      V.push(...p, ...nrm, au[0] * s + au[1] * t + au[2], av[0] * s + av[1] * t + av[2])
    }
    I.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
  parts.push({ v: Float32Array.from(V), i: Uint32Array.from(I) })
  console.log('jacaranda trunk', parts[0].i.length / 3, 'branches', parts[1].i.length / 3, 'leaf cards', I.length / 6, 'of', comps.size)
}
{
  const { g, read } = loader('broadleaf/shrub_02/', 'shrub_02')
  for (const node of g.nodes) {
    const p = g.meshes[node.mesh].primitives[0]
    const pos = read(p.attributes.POSITION), norm = read(p.attributes.NORMAL), uv = read(p.attributes.TEXCOORD_0)
    // ノードの回転を焼き込み、平行移動は捨てる（株ごとに原点へ）
    const [x, y, z, w] = node.rotation || [0, 0, 0, 1]
    const rot = v => { const ix = w * v[0] + y * v[2] - z * v[1], iy = w * v[1] + z * v[0] - x * v[2], iz = w * v[2] + x * v[1] - y * v[0], iw = -x * v[0] - y * v[1] - z * v[2]; return [ix * w + iw * -x + iy * -z - iz * -y, iy * w + iw * -y + iz * -x - ix * -z, iz * w + iw * -z + ix * -y - iy * -x] }
    const P = new Float32Array(pos.length), N = new Float32Array(norm.length)
    for (let i = 0; i < pos.length; i += 3) { P.set(rot([pos[i], pos[i + 1], pos[i + 2]]), i); N.set(rot([norm[i], norm[i + 1], norm[i + 2]]), i) }
    parts.push(simplified(P, N, uv, Uint32Array.from(read(p.indices)), 1900))
  }
  console.log('shrubs', parts.slice(3).map(q => q.i.length / 3))
}
const head = new Uint32Array(1 + parts.length * 2)
head[0] = parts.length
parts.forEach((q, k) => { head[1 + k * 2] = q.v.length / 8; head[2 + k * 2] = q.i.length })
fs.writeFileSync('../public/broadleaf.bin', Buffer.concat([Buffer.from(head.buffer), ...parts.map(q => Buffer.from(q.v.buffer)), ...parts.map(q => Buffer.from(q.i.buffer))]))
const T = 'broadleaf/jacaranda_tree/textures/jacaranda_tree_'
await sharp(T + 'trunk_diff_1k.jpg').resize(512).webp({ quality: 82 }).toFile('../public/broadleaf_trunk.webp')
await sharp(T + 'trunk_nor_gl_1k.jpg').resize(512).webp({ quality: 85 }).toFile('../public/broadleaf_trunk_n.webp')
await sharp(T + 'branches_diff_1k.jpg').resize(256).webp({ quality: 80 }).toFile('../public/broadleaf_branch.webp')
const alpha = await sharp(T + 'leaves_alpha_1k.jpg').greyscale().raw().toBuffer()
await sharp(T + 'leaves_diff_1k.jpg').removeAlpha().joinChannel(alpha, { raw: { width: 1024, height: 1024, channels: 1 } }).webp({ quality: 82, alphaQuality: 90 }).toFile('../public/broadleaf_leaves.webp')
await sharp('broadleaf/shrub_02/textures/shrub_02_diff_1k.jpg').resize(512).webp({ quality: 82 }).toFile('../public/shrub.webp')
console.log('bytes', fs.statSync('../public/broadleaf.bin').size)

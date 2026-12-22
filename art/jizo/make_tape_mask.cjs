// jizo_tripo.glb のベースカラーから、反射ベストの銀帯のマスク（public/jizo_tape.webp）を作る。
// 実行: node art/jizo/make_tape_mask.cjs
const fs = require('fs')
const path = require('path')
const sharp = require('../node_modules/sharp')

const GLB = path.join(__dirname, 'jizo_tripo.glb')
const OUT = path.join(__dirname, '../../public/jizo_tape.webp')
const PREVIEW = path.join(__dirname, 'tape_preview.png')
const SIZE = 512

// 色だけでは分けきれない所の手直し（1024px のテクスチャ座標）。モデルを作り直したら見直すこと
// 石を帯と取り違える所：頬、裾、台座、袖の陰 [x0, y0, x1, y1]
const REMOVE = [[620, 922, 670, 978], [450, 866, 566, 911], [34, 730, 70, 778], [820, 858, 856, 900], [383, 714, 442, 746], [383, 745, 404, 768]]
// 汚れや影で途切れる帯の続き（凸多角形）
const ADD = [
  [[855, 137], [923, 200], [897, 217], [828, 142]],
  [[448, 590], [462, 600], [465, 618], [448, 617]],
  [[535, 772], [590, 800], [560, 821], [535, 804]],
  [[383, 268], [400, 268], [421, 293], [403, 307]],
  [[333, 103], [362, 122], [357, 135], [345, 128]],
  [[43, 293], [77, 267], [82, 282], [13, 313]],
  [[707, 403], [783, 357], [787, 414], [770, 416]],
  [[603, 413], [650, 410], [650, 462], [610, 450]],
  [[157, 843], [180, 833], [195, 852], [167, 852]],
]
const inside = (p, x, y) => {
  let pos = 0, neg = 0
  p.forEach(([ax, ay], i) => {
    const [bx, by] = p[(i + 1) % p.length]
    const c = (bx - ax) * (y - ay) - (by - ay) * (x - ax)
    if (c > 0) pos++
    if (c < 0) neg++
  })
  return !pos || !neg
}

function baseColorImage(file) {
  const b = fs.readFileSync(file)
  if (b.toString('ascii', 0, 4) !== 'glTF') throw new Error('GLB ではない')
  let json, bin
  for (let o = 12; o < b.length; ) {
    const len = b.readUInt32LE(o), type = b.readUInt32LE(o + 4)
    const data = b.subarray(o + 8, o + 8 + len)
    if (type === 0x4e4f534a) json = JSON.parse(data.toString('utf8'))
    else if (type === 0x004e4942) bin = data
    o += 8 + len
  }
  const tex = json.textures[json.materials[0].pbrMetallicRoughness.baseColorTexture.index]
  const img = json.images[tex.source ?? tex.extensions?.EXT_texture_webp?.source]
  const v = json.bufferViews[img.bufferView]
  const tris = json.meshes.flatMap(m => m.primitives).reduce((n, p) => n + json.accessors[p.indices ?? p.attributes.POSITION].count / 3, 0)
  console.log({ mime: img.mimeType, materials: json.materials.length, tris, extensions: json.extensionsUsed })
  return bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength)
}

// 正方形カーネル（一辺 2r+1）の膨張・収縮。画像の外は無視する
function morph(src, w, h, r, dilate) {
  const hit = dilate ? 1 : 0
  const pass = (a, n, lines, step, stride) => {
    const out = new Uint8Array(a.length)
    for (let l = 0; l < lines; l++) {
      const sum = new Int32Array(n + 1)
      for (let i = 0; i < n; i++) sum[i + 1] = sum[i] + (a[l * stride + i * step] === hit ? 1 : 0)
      for (let i = 0; i < n; i++) {
        const any = sum[Math.min(n, i + r + 1)] - sum[Math.max(0, i - r)] > 0
        out[l * stride + i * step] = any ? hit : 1 - hit
      }
    }
    return out
  }
  return pass(pass(src, w, h, 1, w), h, w, w, 1)
}

// 面積が min 画素に満たない島を消す
function dropSmall(a, w, h, min) {
  const seen = new Uint8Array(a.length)
  for (let s = 0; s < a.length; s++) {
    if (!a[s] || seen[s]) continue
    const q = [s]
    seen[s] = 1
    for (let k = 0; k < q.length; k++) {
      const i = q[k], x = i % w
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w])
        if (j >= 0 && j < a.length && a[j] && !seen[j]) { seen[j] = 1; q.push(j) }
    }
    if (q.length < min) for (const i of q) a[i] = 0
  }
}

async function main() {
  const jpg = baseColorImage(GLB)
  const { data, info } = await sharp(jpg).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const { width: w, height: h } = info
  // 帯は無彩色に近い灰色、石は茶色寄り。画素のノイズを均してから見分ける
  const soft = await sharp(jpg).removeAlpha().blur(3).raw().toBuffer()
  const vest = new Uint8Array(w * h), grey = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) {
    const r = data[i * 3] / 255, g = data[i * 3 + 1] / 255, b = data[i * 3 + 2] / 255
    const max = Math.max(r, g, b), sat = max > 0 ? (max - Math.min(r, g, b)) / max : 0
    const lum = 0.299 * r + 0.587 * g + 0.114 * b
    vest[i] = g > 0.35 && g >= r * 0.85 && g > b * 1.8 && sat > 0.45 ? 1 : 0 // 蛍光の黄緑の布
    grey[i] = soft[i * 3] - soft[i * 3 + 2] < 23 && sat < 0.32 && lum > 0.38 ? 1 : 0
  }
  // 帯の幅は約 35px。それより広い 51px で布の領域を閉じ、帯をまたいで埋める
  const closed = morph(morph(vest, w, h, 25, true), w, h, 25, false)
  let band = vest.map((_, i) => closed[i] & grey[i])
  band = morph(morph(band, w, h, 4, true), w, h, 4, false) // 汚れの穴を埋める
  band = morph(morph(band, w, h, 5, false), w, h, 5, true) // 細かい点を消す
  dropSmall(band, w, h, 500)
  for (const [x0, y0, x1, y1] of REMOVE) for (let y = y0; y < y1; y++) band.fill(0, y * w + x0, y * w + x1)
  for (const p of ADD) for (let i = 0; i < w * h; i++) if (inside(p, i % w, (i / w) | 0)) band[i] = 1
  const tape = Buffer.alloc(w * h)
  let n = 0, nv = 0
  for (let i = 0; i < w * h; i++) {
    nv += vest[i]
    if (band[i]) { tape[i] = 255; n++ }
  }
  // sharp は処理順が固定なので、段ごとに分ける
  const raw = (buf, s, ch = 1) => sharp(buf, { raw: { width: s, height: s === w ? h : s, channels: ch } })
  const med = await raw(tape, w).median(3).extractChannel(0).raw().toBuffer()
  const blur = await raw(med, w).blur(1).extractChannel(0).raw().toBuffer()
  const mask = await raw(blur, w).resize(SIZE, SIZE).extractChannel(0).raw().toBuffer()
  await raw(mask, SIZE).toColourspace('b-w').webp({ lossless: true }).toFile(OUT)

  const base = await sharp(jpg).removeAlpha().resize(SIZE, SIZE).raw().toBuffer()
  let m = 0
  for (let i = 0; i < SIZE * SIZE; i++) if (mask[i] > 127) { base[i * 3] = 0; base[i * 3 + 1] = 255; base[i * 3 + 2] = 255; m++ }
  await raw(base, SIZE, 3).png().toFile(PREVIEW)
  const pct = (a, t) => (100 * a / t).toFixed(2) + '%'
  console.log({ size: `${w}x${h}`, vest: pct(nv, w * h), tapeRaw: pct(n, w * h), tapeFinal: pct(m, SIZE * SIZE) })
}
main().catch(e => { console.error(e); process.exit(1) })

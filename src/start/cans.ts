import {
  BoxGeometry, BufferGeometry, CanvasTexture, DoubleSide, PlaneGeometry, Float32BufferAttribute, LatheGeometry, Matrix4,
  MeshStandardMaterial, RepeatWrapping, SRGBColorSpace, Vector2, Vector3,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { rng } from '../shared/constants'
import { DISPLAY_FONT } from '../shared/fonts'
import { appendCacheKey, clipToWater } from '../rendering/materials'

/**
 * 350 ml の空き缶。回転体で底のドーム・胴・肩・巻き締めの縁・ふたまで作り、
 * 架空の銘柄 4 種のラベルを 1 枚のアトラスから貼る。へこみ・つぶれは頂点を直接動かす。
 */

const R = .033, H = .122
const COLS = 4
/** アトラスの v：0〜LABEL がラベル、上の帯がアルミ地 */
const LABEL = .8125
const BODY0 = .012, BODY1 = .106

function profile() {
  const p: Vector2[] = [
    new Vector2(.0001, .009), new Vector2(.012, .0072), new Vector2(.021, .0035), new Vector2(.0265, .0004),
    new Vector2(.0295, .0004), new Vector2(.0318, .0035), new Vector2(.0329, .0075),
  ]
  for (let i = 0; i <= 12; i++) p.push(new Vector2(R, BODY0 + (BODY1 - BODY0) * i / 12))
  p.push(
    new Vector2(.0322, .1105), new Vector2(.0298, .1162), new Vector2(.0276, .1198),
    new Vector2(.0281, .1222), new Vector2(.0276, .1236), new Vector2(.0262, .1232),
    new Vector2(.0254, .1205), new Vector2(.016, .1203), new Vector2(.0001, .1201),
  )
  return p
}

function atlas() {
  const W = 512, Hh = 512
  const c = document.createElement('canvas')
  c.width = W * COLS; c.height = Hh
  const g = c.getContext('2d')!
  const top = Hh * (1 - LABEL)
  // アルミ地（ふた・肩・底）
  const al = g.createLinearGradient(0, 0, 0, top)
  al.addColorStop(0, '#c9c9c4'); al.addColorStop(.5, '#a9aaa6'); al.addColorStop(1, '#bdbdb8')
  g.fillStyle = al; g.fillRect(0, 0, c.width, top)
  const font = DISPLAY_FONT
  const text = (x: number, y: number, s: string, size: number, color: string, weight = 900, sx = .72) => {
    g.save(); g.translate(x, y); g.scale(sx, 1)
    g.font = `${size}px ${font}`; void weight; g.textAlign = 'center'; g.fillStyle = color
    g.fillText(s, 0, 0); g.restore()
  }
  const col = (k: number, draw: (x0: number) => void) => { g.save(); g.beginPath(); g.rect(k * W, top, W, Hh - top); g.clip(); draw(k * W); g.restore() }
  const r = rng(51)
  // 0: 微糖コーヒー（こげ茶にクリームの帯）
  col(0, x0 => {
    g.fillStyle = '#3a2216'; g.fillRect(x0, top, W, Hh)
    g.fillStyle = '#e6d6b4'; g.fillRect(x0, top + 150, W, 120)
    g.fillStyle = '#8c5a2b'; g.fillRect(x0, top + 140, W, 8); g.fillRect(x0, top + 272, W, 8)
    for (const cx of [x0 + 120, x0 + 380]) {
      text(cx, top + 238, '微糖', 86, '#3a2216')
      g.fillStyle = '#5b3420'; g.beginPath(); g.ellipse(cx, top + 330, 26, 36, .5, 0, Math.PI * 2); g.fill()
      g.strokeStyle = '#2a170e'; g.lineWidth = 4; g.beginPath(); g.moveTo(cx - 14, top + 306); g.quadraticCurveTo(cx + 8, top + 330, cx - 4, top + 360); g.stroke()
      text(cx, top + 120, 'COFFEE', 46, '#e6d6b4', 800)
    }
  })
  // 1: 強炭酸（赤地に白い泡）
  col(1, x0 => {
    g.fillStyle = '#b0191b'; g.fillRect(x0, top, W, Hh)
    for (let i = 0; i < 70; i++) {
      g.fillStyle = `rgba(255,255,255,${.25 + r() * .5})`
      g.beginPath(); g.arc(x0 + r() * W, top + 250 + r() * 160, 3 + r() * 10, 0, Math.PI * 2); g.fill()
    }
    g.fillStyle = '#f4f1ea'; g.fillRect(x0, top + 96, W, 104)
    for (const cx of [x0 + 128, x0 + 384]) {
      text(cx, top + 182, 'SODA', 92, '#b0191b')
      text(cx, top + 262, '強炭酸', 50, '#f4f1ea', 800)
    }
  })
  // 2: 生ビール風（金と紺）
  col(2, x0 => {
    const gold = g.createLinearGradient(0, top, 0, Hh)
    gold.addColorStop(0, '#d9b45a'); gold.addColorStop(1, '#a8802e')
    g.fillStyle = gold; g.fillRect(x0, top, W, Hh)
    g.fillStyle = '#1d2b55'; g.fillRect(x0, top + 250, W, 80)
    for (const cx of [x0 + 128, x0 + 384]) {
      g.fillStyle = '#f2ead4'; g.beginPath(); g.arc(cx, top + 150, 62, 0, Math.PI * 2); g.fill()
      g.strokeStyle = '#1d2b55'; g.lineWidth = 6; g.stroke()
      text(cx, top + 178, '生', 84, '#1d2b55', 900, .9)
      text(cx, top + 304, 'DRAFT', 48, '#d9b45a', 800)
    }
  })
  // 3: レモンサワー（白地に黄色）
  col(3, x0 => {
    g.fillStyle = '#efece2'; g.fillRect(x0, top, W, Hh)
    g.fillStyle = '#f0c81e'; g.fillRect(x0, top + 300, W, Hh)
    for (const cx of [x0 + 128, x0 + 384]) {
      g.fillStyle = '#f0c81e'; g.beginPath(); g.arc(cx, top + 150, 56, 0, Math.PI * 2); g.fill()
      g.strokeStyle = '#fff8d0'; g.lineWidth = 4
      for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; g.beginPath(); g.moveTo(cx, top + 150); g.lineTo(cx + Math.cos(a) * 50, top + 150 + Math.sin(a) * 50); g.stroke() }
      text(cx, top + 268, 'レモン', 58, '#2f6b2a')
      text(cx, top + 372, 'SOUR 7%', 40, '#2f6b2a', 800)
    }
  })
  // 擦り傷・色あせ（ラベル全体）
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = r() < .5 ? `rgba(220,220,214,${r() * .35})` : `rgba(40,30,20,${r() * .2})`
    g.fillRect(r() * c.width, top + r() * (Hh - top), 1 + r() * 5, 1 + r() * 1.5)
  }
  const t = new CanvasTexture(c)
  t.colorSpace = SRGBColorSpace
  t.wrapS = RepeatWrapping
  t.anisotropy = 4
  return t
}

const tmp = new Vector3()

/** 1 本分の形。label は銘柄の列、dents はへこみ、crush はつぶれ（0〜1） */
function oneCan(label: number, r: () => number, crush: number) {
  const prof = profile()
  const geo = new LatheGeometry(prof, 36)
  const pos = geo.attributes.position, uv = geo.attributes.uv
  const n = prof.length
  const dents: { a: number, y: number, d: number, s: number }[] = []
  for (let k = 0, m = 1 + Math.floor(r() * 3); k < m; k++)
    dents.push({ a: r() * Math.PI * 2, y: BODY0 + r() * (BODY1 - BODY0), d: .002 + r() * .005, s: .008 + r() * .01 })
  const twist = r() * Math.PI * 2
  for (let i = 0; i < pos.count; i++) {
    const j = i % n
    const p = prof[j]
    const u = uv.getX(i)
    // UV：胴はラベル、それ以外はアルミ地
    const body = j >= 7 && j <= 19
    const v = body ? LABEL * (p.y - BODY0) / (BODY1 - BODY0) : LABEL + .03 + .14 * (j / n)
    uv.setXY(i, (label + u) / COLS, v)
    tmp.fromBufferAttribute(pos, i)
    const ang = Math.atan2(tmp.z, tmp.x)
    let rad = Math.hypot(tmp.x, tmp.z), y = tmp.y
    for (const dnt of dents) {
      const da = Math.atan2(Math.sin(ang - dnt.a), Math.cos(ang - dnt.a)) * R
      const w = Math.exp(-(da * da + (y - dnt.y) ** 2) / (dnt.s * dnt.s))
      rad -= dnt.d * w * (rad / R)
    }
    if (crush > 0) {
      // 上下からつぶれて胴に横じわが寄り、片側へ平たくなる
      const t = y / H
      y = y * (1 - .52 * crush) + .006 * crush * Math.sin(t * 38 + Math.sin(ang * 3 + twist) * 1.6)
      rad *= 1 + .14 * crush * Math.sin(t * 19 + ang * 2 + twist) * Math.sin(t * Math.PI)
    }
    let x = Math.cos(ang) * rad, z = Math.sin(ang) * rad
    if (crush > 0) { x *= 1 - .45 * crush; z *= 1 + .2 * crush }
    pos.setXYZ(i, x, y, z)
  }
  geo.computeVertexNormals()
  // プルタブ（起こしたもの・寝たもの）
  const tab = new BoxGeometry(.019, .0012, .011)
  const tuv = tab.attributes.uv
  for (let i = 0; i < tuv.count; i++) tuv.setXY(i, (label + .5) / COLS, LABEL + .1)
  const up = r() < .4
  tab.applyMatrix4(new Matrix4().makeRotationZ(up ? -.9 : 0).setPosition(.008, .1212 * (1 - .52 * crush) + (up ? .006 : .0008), 0))
  const merged = mergeGeometries([geo.toNonIndexed(), tab.toNonIndexed()])!
  geo.dispose(); tab.dispose()
  return merged
}

export type CanPlacement = { x: number; y: number; z: number; yaw: number; standing: boolean; crushed: boolean }

/** 置き場所の一覧から、全部の缶を 1 つの形にまとめる */
export function buildCans(list: CanPlacement[]) {
  const r = rng(212)
  const parts: BufferGeometry[] = []
  const m = new Matrix4(), rot = new Matrix4()
  list.forEach((c, i) => {
    const crush = c.crushed ? .7 + r() * .3 : 0
    const g = oneCan(i % COLS, r, crush)
    // 日焼け・汚れの色味（頂点色で掛ける）
    const fade = .55 + r() * .4
    const tint = [fade * (1 + r() * .06), fade, fade * (.86 + r() * .1)]
    m.identity()
    if (!c.standing) {
      // 横倒し。つぶれた缶は平たい面を下にする
      const lie = new Matrix4().makeRotationZ(Math.PI / 2 + (r() - .5) * .12)
      const half = c.crushed ? R * (1 - .45 * crush) : R
      m.makeRotationY(c.yaw).multiply(lie).setPosition(c.x, c.y + half * .96, c.z)
      rot.makeTranslation(0, -H * (1 - .52 * crush) / 2, 0)
      m.multiply(rot)
    } else {
      m.makeRotationY(c.yaw).setPosition(c.x, c.y - .002, c.z)
    }
    g.applyMatrix4(m)
    // 地面に接した側に泥（頂点色）
    const pos = g.attributes.position
    const colors = new Float32Array(pos.count * 3)
    const seed = r() * 40
    for (let k = 0; k < pos.count; k++) {
      const h = pos.getY(k) - c.y + .006 * Math.sin(pos.getX(k) * 160 + seed) * Math.sin(pos.getZ(k) * 140)
      const w = .85 * (1 - Math.min(1, Math.max(0, h / (c.standing ? .03 : .022))))
      colors[k * 3] = tint[0] * (1 - w) + .3 * w
      colors[k * 3 + 1] = tint[1] * (1 - w) + .22 * w
      colors[k * 3 + 2] = tint[2] * (1 - w) + .15 * w
    }
    g.setAttribute('color', new Float32BufferAttribute(colors, 3))
    parts.push(g)
  })
  const geometry = mergeGeometries(parts)!
  parts.forEach(p => p.dispose())
  geometry.computeBoundingSphere()
  const material = clipToWater(new MeshStandardMaterial({ map: atlas(), vertexColors: true, metalness: .55, roughness: .36 }), 1, 'litter-can')
  const prev = material.onBeforeCompile
  material.onBeforeCompile = (shader, renderer) => {
    prev.call(material, shader, renderer)
    // 地面に接した側の泥と、雨だれの点じみ
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      {
        float n = texture2D(uMist, vWp.xz * 3.1 + vWp.y * 2.).g;
        float spots = smoothstep(.62, .78, texture2D(uMist, vec2(vWp.x + vWp.z, vWp.y) * 23.).r);
        float mud = clamp(spots * .45 * (.6 + .6 * n), 0., .6);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.16, .11, .07), mud);
      }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      roughnessFactor = clamp(roughnessFactor + .35 * texture2D(uMist, vWp.xz * 5.).r, 0., 1.);`)
  }
  return { geometry, material: appendCacheKey(material, 'litter-can') }
}

/** 500 ml のペットボトル。くもった透明の胴と、色あせたラベル帯・キャップを別の形で重ねる。 */
export function buildBottles(list: CanPlacement[]) {
  const r = rng(331)
  const shell: BufferGeometry[] = [], solid: BufferGeometry[] = []
  const pts = [
    [.0001, .002], [.02, .0005], [.03, .004], [.0335, .012], [.0335, .055], [.0315, .06], [.0335, .066],
    [.0335, .13], [.031, .148], [.022, .168], [.0135, .182], [.0125, .19], [.0128, .197], [.0001, .197],
  ].map(([x, y]) => new Vector2(x, y))
  const band = [new Vector2(.0342, .072), new Vector2(.0342, .124)]
  const cap = [new Vector2(.0001, .2165), new Vector2(.0145, .2165), new Vector2(.015, .214), new Vector2(.015, .197), new Vector2(.0001, .197)]
  const LABELS = [[.86, .86, .82], [.2, .45, .25], [.75, .2, .15], [.2, .35, .6]]
  const CAPS = [[.15, .3, .62], [.85, .85, .82], [.82, .6, .12]]
  const m = new Matrix4()
  list.forEach((c, i) => {
    const crush = .25 + r() * .55
    const deform = (g: BufferGeometry) => {
      const p = g.attributes.position
      const tw = r() * 6
      for (let k = 0; k < p.count; k++) {
        tmp.fromBufferAttribute(p, k)
        const t = tmp.y / .2165, ang = Math.atan2(tmp.z, tmp.x)
        let rad = Math.hypot(tmp.x, tmp.z) * (1 + .22 * crush * Math.sin(t * 22 + ang * 2 + tw) * Math.sin(t * Math.PI))
        const x = Math.cos(ang) * rad * (1 - .5 * crush), z = Math.sin(ang) * rad
        p.setXYZ(k, x, tmp.y, z)
      }
      g.computeVertexNormals()
      m.makeRotationY(c.yaw).multiply(new Matrix4().makeRotationZ(Math.PI / 2 + (r() - .5) * .1))
        .setPosition(c.x, c.y + .0335 * (1 - .5 * crush) * .95, c.z).multiply(new Matrix4().makeTranslation(0, -.108, 0))
      g.applyMatrix4(m)
      return g
    }
    const color = (g: BufferGeometry, rgb: number[]) => {
      const n = g.attributes.position.count, a = new Float32Array(n * 3)
      for (let k = 0; k < n; k++) {
        const h = g.attributes.position.getY(k) - c.y
        const w = .8 * (1 - Math.min(1, Math.max(0, h / .02)))
        a[k * 3] = rgb[0] * (1 - w) + .25 * w; a[k * 3 + 1] = rgb[1] * (1 - w) + .19 * w; a[k * 3 + 2] = rgb[2] * (1 - w) + .13 * w
      }
      g.setAttribute('color', new Float32BufferAttribute(a, 3))
      g.deleteAttribute('uv')
      return g
    }
    const seed = r()
    shell.push(color(deform(new LatheGeometry(pts, 28).toNonIndexed()), [.78, .82, .8]))
    const lab = LABELS[i % LABELS.length].map(v => v * (.6 + .3 * seed))
    solid.push(color(deform(new LatheGeometry(band, 28, 0, Math.PI * (1.3 + .7 * r())).toNonIndexed()), lab))
    solid.push(color(deform(new LatheGeometry(cap, 16).toNonIndexed()), CAPS[i % CAPS.length]))
  })
  const glassy = clipToWater(new MeshStandardMaterial({ vertexColors: true, transparent: true, opacity: .42, roughness: .22, metalness: .05, depthWrite: false }), 1, 'litter-pet')
  const paper = clipToWater(new MeshStandardMaterial({ vertexColors: true, roughness: .7, side: 2 }), 1, 'litter-pet-label')
  return [
    { geometry: mergeGeometries(solid)!, material: paper },
    { geometry: mergeGeometries(shell)!, material: glassy },
  ]
}

/** 紙ごみのアトラス（2×2）：チラシ、レシート、新聞、たばこの空き箱の展開図。文字は線で表す。 */
let paperAtlas: CanvasTexture | null = null
function paperAtlasTexture() {
  if (paperAtlas) return paperAtlas
  const c = document.createElement('canvas')
  c.width = c.height = 512
  const g = c.getContext('2d')!
  const r = rng(991)
  const lines = (x: number, y: number, w: number, h: number, step: number, col: string) => {
    g.fillStyle = col
    for (let yy = y; yy < y + h; yy += step) g.fillRect(x, yy, w * (.55 + r() * .45), step * .45)
  }
  // チラシ
  g.fillStyle = '#efeadf'; g.fillRect(0, 0, 256, 256)
  g.fillStyle = '#c0392b'; g.fillRect(14, 14, 228, 54)
  g.fillStyle = '#f6e7c8'; g.fillRect(24, 28, 140, 12); g.fillRect(24, 46, 90, 8)
  g.fillStyle = '#2c5d8f'; g.fillRect(14, 150, 110, 80)
  lines(132, 84, 110, 140, 9, '#3a3a3a'); lines(18, 84, 100, 56, 9, '#3a3a3a')
  // レシート
  g.fillStyle = '#f4f3ef'; g.fillRect(256, 0, 256, 256)
  lines(300, 20, 168, 210, 8, '#8a8a8a')
  g.fillStyle = '#555'; g.fillRect(300, 228, 168, 3)
  // 新聞
  g.fillStyle = '#d8d3c6'; g.fillRect(0, 256, 256, 256)
  for (let col = 0; col < 5; col++) lines(10 + col * 49, 300, 42, 200, 6, '#4a4844')
  g.fillStyle = '#2a2a2a'; g.fillRect(10, 266, 236, 22)
  // 空き箱の展開図
  g.fillStyle = '#e8e4da'; g.fillRect(256, 256, 256, 256)
  g.fillStyle = '#1f4c86'; g.fillRect(280, 300, 208, 70)
  g.fillStyle = '#b8a35a'; g.fillRect(280, 380, 208, 8)
  lines(290, 400, 180, 80, 7, '#6b6b6b')
  // 全体に染みと泥
  for (let i = 0; i < 60; i++) {
    const x = r() * 512, y = r() * 512, rad = 8 + r() * 40
    const gr = g.createRadialGradient(x, y, 0, x, y, rad)
    gr.addColorStop(0, `rgba(110,90,60,${.15 + r() * .3})`)
    gr.addColorStop(1, 'rgba(110,90,60,0)')
    g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2)
  }
  paperAtlas = new CanvasTexture(c)
  paperAtlas.colorSpace = SRGBColorSpace
  return paperAtlas
}

/**
 * 紙ごみ。1 枚の紙を細かく分割し、折り目の稜線ノイズでしわを寄せ、
 * 丸めたものは中心へ縮めて玉にする。濡れて地面に張り付いたものは平たいまま。
 */
export function buildPapers(list: (CanPlacement & { kind: number })[]) {
  const r = rng(4242)
  const parts: BufferGeometry[] = []
  const m = new Matrix4()
  list.forEach((c, n) => {
    const ball = c.crushed
    const w = ball ? .22 : .16 + r() * .08, h = ball ? .3 : .2 + r() * .1
    const g = new PlaneGeometry(w, h, 12, 14)
    const p = g.attributes.position, uv = g.attributes.uv
    const tile = c.kind % 4, tu = (tile % 2) * .5, tv = Math.floor(tile / 2) * .5
    const folds = Array.from({ length: 7 }, () => ({ a: r() * Math.PI, o: r() * .2, f: 18 + r() * 30, amp: .004 + r() * .01 }))
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i)
      let z = 0
      for (const f of folds) z += Math.abs(Math.sin((x * Math.cos(f.a) + y * Math.sin(f.a) + f.o) * f.f)) * f.amp
      let X = x, Y = y, Z = z
      if (ball) {
        // 紙を球面に巻き付けて直径 7〜9 cm の玉に。しわで半径をでこぼこにする
        const rr = Math.min(1.25, Math.hypot(x / w, y / h) * 2)
        const ang = Math.atan2(y / h, x / w)
        const th = rr / 1.25 * Math.PI * .97
        const R = (.036 + .008 * ((n * 7) % 3) / 2) * (1 + z * 9)
        X = R * Math.sin(th) * Math.cos(ang)
        Y = R * Math.sin(th) * Math.sin(ang)
        Z = R * (1 - Math.cos(th))
      } else {
        // 端が少しめくれ上がる
        Z = z + Math.max(0, Math.abs(x) / w * 2 - .7) * .02 * r()
      }
      p.setXYZ(i, X, Z + .004, -Y)
      uv.setXY(i, tu + uv.getX(i) * .5, tv + uv.getY(i) * .5)
    }
    g.computeVertexNormals()
    m.makeRotationY(c.yaw).setPosition(c.x, c.y, c.z)
    g.applyMatrix4(m)
    parts.push(g.toNonIndexed())
  })
  if (!parts.length) return null
  // 泥と湿気を吸って地面の色に近づいた紙（白をそのまま出さない）
  const mat = clipToWater(new MeshStandardMaterial({ map: paperAtlasTexture(), color: '#6f6656', roughness: .9, side: DoubleSide }), 1, 'litter-paper')
  return { geometry: mergeGeometries(parts)!, material: mat }
}

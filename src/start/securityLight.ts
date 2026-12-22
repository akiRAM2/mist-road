import {
  BufferGeometry, CanvasTexture, Float32BufferAttribute, RepeatWrapping, SRGBColorSpace, Vector3,
} from 'three'
import { rng } from '../shared/constants'

/**
 * 電柱に直付けする蛍光灯の防犯灯（FL20 形 1 灯・樹脂製・自動点滅器内蔵）。
 * 2000〜2010 年代に全国の電柱で一番よく見かけた「斜め上へ突き出した細長い舟形」の灯具を、
 * メーカー仕様図の寸法どおりに作る（取付角 30°、全長 758、最大厚 102、幅 102、出幅 635、高さ 422 mm）。
 *
 * - 上半分は白い ASA 樹脂の本体。上面はわずかにふくらみ、柱側の端は丸い鼻、先端は舟の舳先のようにすぼまる。
 * - 下半分は透明アクリルのカバー（長手方向のプリズム筋）。中央が一番深く、先端へ向かって本体に沿って細る。
 * - 中に FL20 の直管（φ32.5、長さ 580 mm）とランプソケット、本体の裏は白い反射面。
 * - 柱にはコンクリート柱用の取付バンド（溶融亜鉛めっき、板幅 30 mm）で、角度固定の金具を介して付ける。
 *
 * 座標は灯具ローカル：u = 長手（柱側の端 0 → 先端 L）、v = 上面から垂直上向き（下ほど負）、w = 幅方向。
 */
export const FL_LEN = 0.758
export const FL_ANGLE = Math.PI / 6
/** 発光管（FL20）の中心位置（u, v）と長さ・半径 */
export const TUBE_U = 0.37, TUBE_V = -0.063, TUBE_LEN = 0.58, TUBE_R = 0.0163

// 長手方向の断面。u, 半幅, 上面の v, 本体とカバーの分かれ目の v, カバー底の v
// 鼻（u=0〜0.03）は丸く、先端 0.70〜0.758 で幅と厚みが一点へすぼまる
const STATIONS: [number, number, number, number, number][] = [
  [0.000, 0.030, -0.034, -0.046, -0.058],
  [0.010, 0.042, -0.012, -0.044, -0.070],
  [0.028, 0.049, -0.003, -0.042, -0.080],
  [0.060, 0.051, 0.000, -0.040, -0.089],
  [0.140, 0.051, 0.000, -0.038, -0.097],
  [0.260, 0.051, 0.000, -0.036, -0.102],
  [0.400, 0.050, 0.000, -0.034, -0.101],
  [0.520, 0.047, 0.000, -0.032, -0.097],
  [0.620, 0.042, 0.000, -0.029, -0.090],
  [0.680, 0.036, 0.000, -0.026, -0.078],
  [0.720, 0.028, -0.001, -0.022, -0.056],
  [0.745, 0.016, -0.003, -0.016, -0.030],
  [0.758, 0.004, -0.006, -0.010, -0.014],
]

/** 本体の断面（左の分かれ目 → 上面 → 右の分かれ目）。上面は 5 mm ふくらむ */
function bodyRing(hw: number, top: number, vb: number): [number, number][] {
  const e = Math.min(0.012, hw * 0.35)
  return [
    [-hw, vb], [-hw, top - e * 1.2], [-hw + e * 0.35, top - e * 0.35], [-hw + e, top],
    [-hw * 0.5, top + 0.004], [0, top + 0.005], [hw * 0.5, top + 0.004],
    [hw - e, top], [hw - e * 0.35, top - e * 0.35], [hw, top - e * 1.2], [hw, vb],
  ]
}
/** カバーの断面（右の分かれ目 → 底 → 左の分かれ目）。側面はほぼ垂直で、底は丸い */
function coverRing(hw: number, vb: number, vc: number): [number, number][] {
  const d = vc - vb
  const h = hw - 0.002
  return [
    [h, vb], [h, vb + d * 0.42], [h * 0.9, vb + d * 0.72], [h * 0.66, vb + d * 0.92], [h * 0.34, vb + d * 0.99], [0, vc],
    [-h * 0.34, vb + d * 0.99], [-h * 0.66, vb + d * 0.92], [-h * 0.9, vb + d * 0.72], [-h, vb + d * 0.42], [-h, vb],
  ]
}

class Mesh {
  pos: number[] = []
  uv: number[] = []
  idx: number[] = []
  constructor(private origin: Vector3, private a: Vector3, private n: Vector3, private w: Vector3) {}
  vert(u: number, v: number, w: number, s: number, t: number) {
    const p = this.origin.clone().addScaledVector(this.a, u).addScaledVector(this.n, v).addScaledVector(this.w, w)
    this.pos.push(p.x, p.y, p.z)
    this.uv.push(s, t)
    return this.pos.length / 3 - 1
  }
  /** 断面の列を長手方向につなぐ。tex: [s0, s1, t0, t1] のテクスチャ範囲 */
  loft(rings: [number, number][][], us: number[], tex: [number, number, number, number], flip = false) {
    const m = rings[0].length
    const base = this.pos.length / 3
    for (let i = 0; i < rings.length; i++) {
      // 周方向の弧長で t を振る（伸びを抑える）
      const ring = rings[i]
      const acc = [0]
      for (let k = 1; k < m; k++) acc.push(acc[k - 1] + Math.hypot(ring[k][0] - ring[k - 1][0], ring[k][1] - ring[k - 1][1]))
      const total = acc[m - 1] || 1
      for (let k = 0; k < m; k++) {
        const s = tex[0] + (tex[1] - tex[0]) * (us[i] / FL_LEN)
        const t = tex[2] + (tex[3] - tex[2]) * (acc[k] / total)
        this.vert(us[i], ring[k][1], ring[k][0], s, t)
      }
    }
    for (let i = 0; i < rings.length - 1; i++) {
      for (let k = 0; k < m - 1; k++) {
        const a = base + i * m + k, b = a + 1, c = a + m, d = c + 1
        if (flip) this.idx.push(a, c, b, b, c, d)
        else this.idx.push(a, b, c, b, d, c)
      }
    }
  }
  /** 平らな端面（扇形）。法線を分けるため頂点は別に持つ。out = 長手方向で外を向く側（-1 柱側 / +1 先端） */
  cap(u: number, ring: [number, number][], tex: [number, number], out: 1 | -1) {
    const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length
    const cy = ring.reduce((s, p) => s + p[1], 0) / ring.length
    const c = this.vert(u, cy, cx, tex[0], tex[1])
    const ids = ring.map(([x, y]) => this.vert(u, y, x, tex[0] + 0.004, tex[1] + 0.004))
    // 扇の向き：(p1-c)×(p2-c) が長手の外向きと同じ向きになるように
    let area = 0
    const m = ring.length
    for (let k = 0; k < m; k++) { const p = ring[k], q = ring[(k + 1) % m]; area += (p[0] - cx) * (q[1] - cy) - (q[0] - cx) * (p[1] - cy) }
    // (w, v) 平面の反時計回り = W×N 方向 = -a。外向きが -a なら反時計回りをそのまま使う
    const keep = (area > 0) === (out < 0)
    for (let k = 0; k < m; k++) {
      const p = ids[k], q = ids[(k + 1) % m]
      if (keep) this.idx.push(c, p, q)
      else this.idx.push(c, q, p)
    }
  }
  finish() {
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3))
    g.setAttribute('uv', new Float32BufferAttribute(this.uv, 2))
    g.setIndex(this.idx)
    g.computeVertexNormals()
    g.computeBoundingSphere()
    return g
  }
}

/**
 * 灯具のジオメトリ。origin は柱側の端の上面中央（灯具ローカルの u=v=w=0）、
 * 灯具は +x 方向へ 30° 上向きに伸び、幅は z 方向。
 */
export function securityLightGeometry(origin: Vector3) {
  const a = new Vector3(Math.cos(FL_ANGLE), Math.sin(FL_ANGLE), 0)
  const n = new Vector3(-Math.sin(FL_ANGLE), Math.cos(FL_ANGLE), 0)
  const w = new Vector3(0, 0, 1)
  const us = STATIONS.map(s => s[0])

  // 本体：外側の殻（テクスチャの t 0.08〜1）と、裏の白い反射面（t 0〜0.06）
  const body = new Mesh(origin, a, n, w)
  const bRings = STATIONS.map(([, hw, top, vb]) => bodyRing(hw, top, vb))
  body.loft(bRings, us, [0, 1, 0.08, 1])
  // 反射面：分かれ目の高さで幅いっぱいに張る板（下向き）
  const refl = STATIONS.map(([, hw, , vb]) => [[hw, vb + 0.001], [0, vb + 0.004], [-hw, vb + 0.001]] as [number, number][])
  body.loft(refl, us, [0, 1, 0, 0.06])
  // 柱側の鼻と先端の端面
  body.cap(us[0], bRings[0], [0.01, 0.5], -1)
  body.cap(us[us.length - 1], bRings[bRings.length - 1], [0.99, 0.5], 1)

  // カバー（透明アクリル）
  const cover = new Mesh(origin, a, n, w)
  const cRings = STATIONS.map(([, hw, , vb, vc]) => coverRing(hw, vb, vc))
  cover.loft(cRings, us, [0, 1, 0, 1])
  cover.cap(us[0], cRings[0], [0.01, 0.5], -1)
  cover.cap(us[us.length - 1], cRings[cRings.length - 1], [0.99, 0.5], 1)

  // 発光管 FL20（8 角柱、両端の口金は別の灰色に UV で振る）
  const tube = new Mesh(origin, a, n, w)
  const seg = 8
  const t0 = TUBE_U - TUBE_LEN / 2
  const rings: [number, number][][] = []
  const tus = [t0, t0 + 0.012, t0 + 0.013, TUBE_U, t0 + TUBE_LEN - 0.013, t0 + TUBE_LEN - 0.012, t0 + TUBE_LEN]
  for (const _ of tus) {
    const ring: [number, number][] = []
    for (let k = 0; k <= seg; k++) {
      const ang = (k / seg) * Math.PI * 2
      ring.push([Math.cos(ang) * TUBE_R, TUBE_V + Math.sin(ang) * TUBE_R])
    }
    rings.push(ring)
  }
  // s は管の長手 0〜1 にそろえる（loft は灯具全長で割るので後で直す）
  tube.loft(rings, tus, [0, 1, 0, 1], true)
  for (let i = 0; i < tube.uv.length; i += 2) tube.uv[i] = (tube.uv[i] * FL_LEN - t0) / TUBE_LEN

  // ランプソケット（白い樹脂の受け）と、管の裏の安定器の箱は本体に隠れるので省く
  const socket = new Mesh(origin, a, n, w)
  for (const su of [t0 - 0.011, t0 + TUBE_LEN + 0.011]) {
    const sw = 0.014, sv0 = -0.035, sv1 = TUBE_V - 0.006, du = 0.009
    const corners: [number, number][] = [[-sw, sv0], [-sw, sv1], [sw, sv1], [sw, sv0]]
    socket.loft([corners, corners], [su - du, su + du], [0, 1, 0, 1], true)
    socket.cap(su - du, [...corners, corners[0]], [0.5, 0.5], -1)
    socket.cap(su + du, [...corners, corners[0]], [0.5, 0.5], 1)
  }

  return { body: body.finish(), cover: cover.finish(), tube: tube.finish(), socket: socket.finish(), axis: a, up: n }
}

/** 灯具ローカル (u, v, w) → 柱ローカルの座標 */
export function securityLightPoint(origin: Vector3, u: number, v: number, w = 0): [number, number, number] {
  const ca = Math.cos(FL_ANGLE), sa = Math.sin(FL_ANGLE)
  return [origin.x + u * ca - v * sa, origin.y + u * sa + v * ca, origin.z + w]
}

// ---------------- テクスチャ ----------------

function canvas(wd: number, ht: number) {
  const c = document.createElement('canvas')
  c.width = wd
  c.height = ht
  return { c, g: c.getContext('2d')! }
}
function tex(c: HTMLCanvasElement, srgb = true) {
  const t = new CanvasTexture(c)
  if (srgb) t.colorSpace = SRGBColorSpace
  t.anisotropy = 4
  t.wrapS = t.wrapT = RepeatWrapping
  return t
}
const memo = new Map<string, CanvasTexture>()
function once(key: string, make: () => CanvasTexture) {
  let t = memo.get(key)
  if (!t) { t = make(); memo.set(key, t) }
  return t
}

/**
 * 本体の ASA 樹脂。x = 長手（左が柱側の低い端）、y = 断面の周（0〜8% は裏の反射面、残りが左の分かれ目→上面→右の分かれ目）。
 * 紫外線で上面だけ黄ばみ、雨だれの黒い筋が上面から両側面へ流れ、低い柱側の端に泥と黒かびがたまる。
 * 両側面に自治会の管理番号シール。
 */
export function securityBodyTexture() {
  return once('fl-body', () => {
    const W = 1024, H = 256
    const { c, g } = canvas(W, H)
    const r = rng(5531)
    const y0 = H * 0.08
    const yTop = y0 + (H - y0) * 0.5
    // 地色（クールホワイト）。上面ほど黄ばむ
    const base = g.createLinearGradient(0, y0, 0, H)
    base.addColorStop(0, '#cfccc2')
    base.addColorStop(0.3, '#dad6c9')
    base.addColorStop(0.5, '#d6ccb0')
    base.addColorStop(0.7, '#dad6c9')
    base.addColorStop(1, '#cfccc2')
    g.fillStyle = base
    g.fillRect(0, y0, W, H - y0)
    // 成形の合わせ目（上面の中心線の両側に細い筋）
    g.fillStyle = 'rgba(120,115,100,.18)'
    g.fillRect(0, yTop - 30, W, 1.5)
    g.fillRect(0, yTop + 30, W, 1.5)
    // 色むら
    for (let i = 0; i < 60; i++) {
      const x = r() * W, y = y0 + r() * (H - y0), rad = 10 + r() * 50
      const gr = g.createRadialGradient(x, y, 0, x, y, rad)
      gr.addColorStop(0, `rgba(${150 + r() * 40},${140 + r() * 30},${110 + r() * 20},${.06 + r() * .1})`)
      gr.addColorStop(1, 'rgba(150,140,110,0)')
      g.fillStyle = gr
      g.fillRect(x - rad, y - rad, rad * 2, rad * 2)
    }
    // 雨だれ：上面の中心から両側の分かれ目へ流れる黒い筋（傾きで少し柱側へ寄る）
    for (let i = 0; i < 140; i++) {
      const x = r() * W
      const dir = r() < .5 ? -1 : 1
      const len = (H - y0) * (.2 + r() * .32)
      const ys = yTop + dir * (5 + r() * 25)
      const gr = g.createLinearGradient(0, ys, 0, ys + dir * len)
      const al = .05 + r() * .16
      gr.addColorStop(0, `rgba(48,44,36,0)`)
      gr.addColorStop(.35, `rgba(48,44,36,${al})`)
      gr.addColorStop(1, `rgba(40,38,30,${al * 1.6})`)
      g.fillStyle = gr
      g.beginPath()
      const wdt = 1 + r() * 4
      g.moveTo(x, ys)
      g.lineTo(x + wdt, ys)
      g.lineTo(x + wdt - len * .12, ys + dir * len)
      g.lineTo(x - len * .12, ys + dir * len)
      g.fill()
    }
    // 分かれ目沿いの黒かびと、低い端（柱側）の泥だまり
    for (const edge of [y0, H]) {
      const dir = edge === H ? -1 : 1
      const gr = g.createLinearGradient(0, edge, 0, edge + dir * 34)
      gr.addColorStop(0, 'rgba(38,40,30,.55)')
      gr.addColorStop(1, 'rgba(38,40,30,0)')
      g.fillStyle = gr
      g.fillRect(0, Math.min(edge, edge + dir * 34), W, 34)
    }
    const low = g.createLinearGradient(0, 0, 220, 0)
    low.addColorStop(0, 'rgba(70,60,42,.6)')
    low.addColorStop(1, 'rgba(70,60,42,0)')
    g.fillStyle = low
    g.fillRect(0, y0, 220, H - y0)
    for (let i = 0; i < 260; i++) {
      const x = r() ** 2 * 300, y = y0 + r() * (H - y0)
      g.fillStyle = `rgba(${40 + r() * 30},${42 + r() * 24},${28 + r() * 14},${.12 + r() * .3})`
      g.beginPath(); g.ellipse(x, y, 1 + r() * 4, 1 + r() * 2.5, r() * 3, 0, Math.PI * 2); g.fill()
    }
    // 先端の黒ずみ
    const tip = g.createLinearGradient(W - 120, 0, W, 0)
    tip.addColorStop(0, 'rgba(60,56,46,0)')
    tip.addColorStop(1, 'rgba(60,56,46,.4)')
    g.fillStyle = tip
    g.fillRect(W - 120, y0, 120, H - y0)
    // 細かい擦り傷
    for (let i = 0; i < 500; i++) {
      g.strokeStyle = r() < .5 ? `rgba(255,255,245,${r() * .2})` : `rgba(40,36,30,${r() * .18})`
      g.lineWidth = .5 + r() * .8
      const x = r() * W, y = y0 + r() * (H - y0), an = r() * Math.PI, l = 2 + r() * 10
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(an) * l, y + Math.sin(an) * l); g.stroke()
    }
    // 管理番号シール（両側面。色あせた白地に青い文字、角がめくれかけ）
    const sticker = (cx: number, cy: number, flipY: boolean) => {
      g.save()
      g.translate(cx, cy)
      // 側面は v が上下逆に貼られるので、片側は文字を反転して正しく読めるようにする
      if (flipY) g.scale(1, -1)
      g.fillStyle = '#e9e6dc'
      g.fillRect(-58, -15, 116, 30)
      g.strokeStyle = 'rgba(40,70,120,.8)'
      g.lineWidth = 1.5
      g.strokeRect(-55, -12, 110, 24)
      g.fillStyle = 'rgba(35,64,120,.85)'
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.font = 'bold 11px sans-serif'
      g.fillText('沼尻町内会 防犯灯', 0, -4)
      g.font = 'bold 10px sans-serif'
      g.fillText('No. 27-08', 0, 7)
      // 色あせと汚れ
      g.fillStyle = 'rgba(200,190,160,.35)'
      g.fillRect(-58, -15, 116, 30)
      g.fillStyle = 'rgba(60,55,40,.25)'
      g.fillRect(-58, 8, 116, 7)
      // めくれた角
      g.fillStyle = 'rgba(120,112,95,.7)'
      g.beginPath(); g.moveTo(58, -15); g.lineTo(46, -15); g.lineTo(58, -5); g.fill()
      g.restore()
    }
    const side = (H - y0) * 0.11
    sticker(W * 0.3, y0 + side, false)
    sticker(W * 0.3, H - side, true)
    // 裏の反射面（白い塗装、ほこり）
    g.fillStyle = '#eeece4'
    g.fillRect(0, 0, W, y0)
    for (let i = 0; i < 80; i++) {
      g.fillStyle = `rgba(110,100,80,${r() * .18})`
      g.fillRect(r() * W, r() * y0, 2 + r() * 20, 1 + r() * 3)
    }
    return tex(c)
  })
}

/**
 * 透明アクリルのカバー（RGBA）。x = 長手（左が柱側の低い端）、y = 断面の周（中央が底）。
 * 長手方向のプリズム筋、全体のくもり、底と低い端にたまった土ぼこりと虫の死骸、水が引いた跡の輪じみ。
 */
export function securityCoverTexture() {
  return once('fl-cover', () => {
    const W = 512, H = 128
    const { c, g } = canvas(W, H)
    const r = rng(8817)
    g.fillStyle = 'rgba(226,230,226,.2)'
    g.fillRect(0, 0, W, H)
    // プリズム筋（長手方向）
    for (let y = 0; y < H; y += 3) {
      g.fillStyle = (y / 3) % 2 ? 'rgba(255,255,255,.22)' : 'rgba(150,158,156,.16)'
      g.fillRect(0, y, W, 1.4)
    }
    // くもり：底ほど濃い
    const fog = g.createLinearGradient(0, 0, 0, H)
    fog.addColorStop(0, 'rgba(200,196,180,0)')
    fog.addColorStop(.5, 'rgba(176,166,140,.32)')
    fog.addColorStop(1, 'rgba(200,196,180,0)')
    g.fillStyle = fog
    g.fillRect(0, 0, W, H)
    // 低い端（柱側）の土ぼこり
    const low = g.createLinearGradient(0, 0, 170, 0)
    low.addColorStop(0, 'rgba(84,70,48,.75)')
    low.addColorStop(1, 'rgba(84,70,48,0)')
    g.fillStyle = low
    g.fillRect(0, H * .25, 170, H * .5)
    // 水が引いた跡の輪じみ
    g.strokeStyle = 'rgba(96,82,58,.45)'
    g.lineWidth = 1.5
    g.beginPath(); g.ellipse(70, H / 2, 70, 26, 0, -1.3, 1.3); g.stroke()
    g.beginPath(); g.ellipse(46, H / 2, 46, 18, 0, -1.3, 1.3); g.stroke()
    // 虫の死骸（底の中央、低い端に偏る）
    for (let i = 0; i < 70; i++) {
      const x = r() ** 2.2 * 260, y = H / 2 + (r() - .5) * 42 * (1 - x / 400)
      g.save()
      g.translate(x, y)
      g.rotate(r() * Math.PI)
      g.fillStyle = `rgba(${22 + r() * 30},${18 + r() * 20},${12 + r() * 10},${.6 + r() * .35})`
      const s = .6 + r() * 1.3
      g.beginPath(); g.ellipse(0, 0, 3.2 * s, 1.2 * s, 0, 0, Math.PI * 2); g.fill()
      if (r() < .5) {
        g.fillStyle = `rgba(90,80,64,${.35 + r() * .3})`
        g.beginPath(); g.ellipse(1, -2 * s, 2.6 * s, 1.4 * s, .5, 0, Math.PI * 2); g.fill()
        g.beginPath(); g.ellipse(1, 2 * s, 2.6 * s, 1.4 * s, -.5, 0, Math.PI * 2); g.fill()
      }
      g.restore()
    }
    // 外側の雨だれの点
    for (let i = 0; i < 160; i++) {
      g.fillStyle = `rgba(120,110,90,${.1 + r() * .2})`
      g.beginPath(); g.arc(r() * W, r() * H, .6 + r() * 1.6, 0, Math.PI * 2); g.fill()
    }
    return tex(c)
  })
}

/** FL20 の管。x = 長手。両端の口金（アルミ）と、寿命の近い管の端の黒ずみ */
export function securityTubeTexture() {
  return once('fl-tube', () => {
    const W = 256, H = 8
    const { c, g } = canvas(W, H)
    g.fillStyle = '#ffffff'
    g.fillRect(0, 0, W, H)
    for (const [x0, dir] of [[0, 1], [W, -1]] as const) {
      const cap = W * 0.022
      g.fillStyle = '#8a8c88'
      g.fillRect(dir > 0 ? x0 : x0 - cap, 0, cap, H)
      const gr = g.createLinearGradient(x0 + dir * cap, 0, x0 + dir * (cap + W * .09), 0)
      gr.addColorStop(0, 'rgba(40,38,34,.9)')
      gr.addColorStop(.35, 'rgba(70,66,60,.45)')
      gr.addColorStop(1, 'rgba(255,255,255,0)')
      g.fillStyle = gr
      g.fillRect(dir > 0 ? x0 + cap : x0 - cap - W * .09, 0, W * .09, H)
    }
    const t = tex(c)
    t.wrapS = t.wrapT = 1001 // ClampToEdge
    return t
  })
}

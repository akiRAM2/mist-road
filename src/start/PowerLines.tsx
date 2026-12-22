import { useMemo, type ReactNode } from 'react'
import { Euler, Matrix4, MeshStandardMaterial, Vector3 } from 'three'
import { LAMP_POS, S_PORTAL, bankHeight, frameAt, rng, toWorld } from '../shared/constants'
import { clipToWater, grimed } from '../rendering/materials'
import { concretePoleBumpTexture, concretePoleTexture } from '../rendering/textures'
import { Batch } from '../tunnel/tunnelDetails'
import { HV_IN, HV_Y, LV_OUT, LV_Y, lampParts, poleRadius } from './lampParts'

type V = [number, number, number]
const galv = '#7b7e80', rust = '#6e4430', dark = '#2b2c2d', porcelain = '#d9d6cc'

/**
 * 配電線の経路（物理的に正しい順）：
 *   集落の方（霧の向こう）→ 沼に立つ高圧柱 C →（高圧 3 本）→ スタートの柱 A（引留め・柱上変圧器・点灯中の防犯灯）
 *   →（低圧 3 本）→ 灯りの消えた柱 B（引留め・切れた防犯灯）→（引込線 DV）→ 坑門右の引込口
 *   → 金属管で分電盤へ → 坑口のアーチをまわってトンネル内のケーブルラックへ。
 */
type Pole = { pos: V; yaw: number; lean: V }
const S_B = 27
const POLE_B: Pole = { pos: [...toWorld(-3.55, S_B, 0)] as V, yaw: frameAt(S_B).yaw, lean: [.012, 0, -.02] }
POLE_B.pos[1] = bankHeight(-3.55, S_B) - .02
const POLE_C: Pole = { pos: [-3.9, -.45, 17.5], yaw: .05, lean: [-.05, 0, .035] }

function matrixOf(p: Pole) {
  return new Matrix4().makeRotationFromEuler(new Euler(p.lean[0], p.yaw, p.lean[2], 'YXZ')).setPosition(...p.pos)
}
const world = (m: Matrix4, v: V): V => new Vector3(...v).applyMatrix4(m).toArray() as V

/** 坑門の座標（x 横・y 高さ・z 来た道の方向。見付け面は z=1.2）→ ワールド */
function portal(x: number, y: number, z: number): V {
  const f = frameAt(S_PORTAL)
  return [f.x + f.rx * x - f.tx * z, y, f.z + f.rz * x - f.tz * z]
}

/** 張力でたるんだ電線（放物線近似の懸垂線） */
function span(b: Batch, a: V, c: V, sag: number, radius: number, n = 24) {
  const pts: V[] = []
  for (let i = 0; i <= n; i++) {
    const t = i / n
    pts.push([a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (c[2] - a[2]) * t])
  }
  b.curve(pts, radius, dark)
}

/** 柱 C（沼の中の高圧柱）。腕金 2 本ぶんの両端と、柱頂の碍子で 3 相を通す */
function poleC() {
  const b = new Batch()
  b.place(0, 0, 0)
  const R = poleRadius
  const az = R(HV_Y) + .045
  b.block([0, HV_Y, az], [1.9, .09, .09], galv)
  for (const s of [-1, 1]) b.line([s * .62, HV_Y - .04, az], [s * .02, HV_Y - .5, R(HV_Y - .5) + .02], .012, galv)
  const pins: V[] = [[-.75, HV_Y + .05, az], [.75, HV_Y + .05, az]]
  // 柱頂の碍子は、頂部バンドから立てた腕で
  b.line([0, 8.25, R(8.25)], [0, 8.25, az], .014, galv)
  pins.push([0, 8.3, az])
  for (const [x, y, z] of pins) {
    b.line([x, y - .02, z], [x, y + .08, z], .012, galv)
    for (let k = 0; k < 3; k++) b.oval([x, y + .09 + k * .035, z], [.045 - k * .006, .014, .045 - k * .006], porcelain)
    b.oval([x, y + .2, z], [.016, .02, .016], porcelain)
  }
  // 水に浸かった根元のぬめりと錆びた足場ボルト（lampParts と同ピッチ y = 2.7 + i * 0.45）
  for (let i = 0; i < 8; i++) {
    const y = 2.7 + i * .45, a = i % 2 === 0 ? .35 : Math.PI + .35
    const rr = R(y), dx = Math.cos(a), dz = Math.sin(a)
    b.oval([dx * (rr + .004), y, dz * (rr + .004)], [.022, .022, .022], '#4d2b18')
    b.line([dx * rr, y, dz * rr], [dx * (rr + .18), y + .01, dz * (rr + .18)], .008, rust)
  }
  return { geo: b.finish(), attach: pins.map(([x, y, z]) => [x, y + .21, z] as V), bands: [HV_Y, HV_Y - .5, 8.25] }
}

/** 柱 B（低圧の引留め柱）。+z（柱 A の側）に低圧ラック、+x（道の側）に灯りの消えた防犯灯 */
function poleB(toPortal: V) {
  const b = new Batch(), cover = new Batch(), wires = new Batch()
  for (const k of [b, cover, wires]) k.place(0, 0, 0)
  const R = poleRadius
  const rackZ = R(6.1) + .13
  b.block([0, (LV_Y[0] + LV_Y[2]) / 2, R(6.05) + .03], [.05, .58, .02], galv)
  for (const y of LV_Y) {
    b.line([0, y, R(y) + .03], [0, y, rackZ + .02], .008, galv)
    b.oval([0, y, rackZ + .03], [.038, .042, .038], porcelain)
  }
  // 引込線の引留め金具（坑口の方を向く）と、ラックからのジャンパー
  const [px, , pz] = toPortal
  const hy = 5.95, hr = R(hy)
  const hook: V = [px * (hr + .12), hy, pz * (hr + .12)]
  b.line([px * hr, hy, pz * hr], hook, .01, galv)
  b.oval(hook, [.03, .03, .03], porcelain)
  for (const [k, y] of LV_Y.entries()) {
    const off = (k - 1) * .025
    wires.curve([[0, y, rackZ + .05], [.12 + off, y - .08, rackZ - .02], [px * (hr + .08) + off, hy + .06, pz * (hr + .08)], [hook[0] + off * .3, hook[1] + .02, hook[2]]], .005, dark)
  }
  // 灯りの消えた防犯灯。腕は少し垂れ、カバーは割れて半分なくなっている
  const arm: V[] = [[.16, 5.64, 0], [.45, 5.7, 0], [.8, 5.63, 0], [1.02, 5.48, 0], [1.1, 5.37, 0]]
  // 腕はくすんだ灰色の塗装。刻んで端だけ錆色にする（凹凸は足さない）
  const along = (t: number): V => {
    const f = t * (arm.length - 1), i = Math.min(arm.length - 2, Math.floor(f)), k = f - i
    return [0, 1, 2].map(c => arm[i][c] + (arm[i + 1][c] - arm[i][c]) * k) as V
  }
  // 錆は実物どおり、水のたまる付け根のバンド際と、灯具を差し込んだ先端に出る
  const rustAt = (t: number) => Math.max(1 - t / .07, (t - .9) / .1, 0)
  const mix = (a: number[], b: number[], k: number) => '#' + a.map((v, i) => Math.round(v + (b[i] - v) * k).toString(16).padStart(2, '0')).join('')
  const SEG = 14
  for (let i = 0; i < SEG; i++) {
    const t0 = i / SEG, t1 = (i + 1) / SEG
    const k = Math.min(1, rustAt((t0 + t1) / 2))
    b.line(along(t0), along(t1), .024, mix([104, 102, 96], [78, 58, 42], k))
  }
  b.line([.16, 5.3, 0], [.55, 5.64, 0], .014, galv)
  b.block([1.12, 5.32, 0], [.44, .085, .19], '#8f8d84', [0, 0, -.06])
  b.block([1.12, 5.37, 0], [.38, .03, .15], '#7b7a72', [0, 0, -.06])
  b.block([1.04, 5.27, 0], [.2, .012, .15], '#5f625f', [0, 0, -.06])
  b.block([1.24, 5.255, -.03], [.14, .012, .08], '#5f625f', [0, 0, -.16])
  b.line([1.25, 5.38, 0], [1.25, 5.44, 0], .016, '#6f716c')
  b.oval([1.25, 5.45, 0], [.022, .016, .022], '#8d8b82')
  wires.curve([[.03, LV_Y[1], rackZ + .03], [.12, LV_Y[1] - .15, .12], [.17, 5.7, .02], [.45, 5.73, .01], [.8, 5.66, .01], [1.0, 5.52, .01], [1.07, 5.4, .02]], .005, dark)
  // 足場ボルト（lampParts と同ピッチ y = 2.7 + i * 0.45）
  for (let i = 0; i < 10; i++) {
    const y = 2.7 + i * .45, a = i % 2 === 0 ? .35 : Math.PI + .35
    if (Math.abs(y - 5.4) < .2) continue
    const rr = R(y), dx = Math.cos(a), dz = Math.sin(a)
    b.oval([dx * (rr + .004), y, dz * (rr + .004)], [.022, .022, .022], '#4d2b18')
    b.line([dx * rr, y, dz * rr], [dx * (rr + .18), y + .01, dz * (rr + .18)], .008, i % 3 ? galv : rust)
    b.oval([dx * (rr + .19), y + .02, dz * (rr + .19)], [.014, .01, .014], i % 3 ? galv : rust)
  }
  // 番号札の跡（札が外れてバンドだけ残る）
  return {
    geo: b.finish(), wires: wires.finish(),
    lv: LV_Y.map(y => [0, y, rackZ + .06] as V),
    hook: [hook[0] + px * .02, hook[1] - .02, hook[2] + pz * .02] as V,
    bands: [LV_Y[0] + .08, LV_Y[2] - .08, 5.62, 5.95, 2.24, 1.96],
  }
}

/** 厚鋼電線管：角は曲げ半径 R のベンドで曲げ、長い直管の途中にカップリングを入れる */
function conduit(b: Batch, pts: V[], r: number, color: string, R = .08) {
  const sub = (a: V, c: V): V => [a[0] - c[0], a[1] - c[1], a[2] - c[2]]
  const len = (a: V) => Math.hypot(...a)
  const out: V[] = [pts[0]]
  for (let i = 1; i < pts.length - 1; i++) {
    const c = pts[i], da = sub(pts[i - 1], c), dd = sub(pts[i + 1], c)
    const la = len(da), ld = len(dd), rr = Math.min(R, la * .45, ld * .45)
    const p0: V = [c[0] + da[0] / la * rr, c[1] + da[1] / la * rr, c[2] + da[2] / la * rr]
    const p1: V = [c[0] + dd[0] / ld * rr, c[1] + dd[1] / ld * rr, c[2] + dd[2] / ld * rr]
    for (let k = 0; k <= 6; k++) {
      const t = k / 6, u = 1 - t
      const p: V = [0, 1, 2].map(j => u * u * p0[j] + 2 * u * t * c[j] + t * t * p1[j]) as V
      out.push(p)
      if (k > 0 && k < 6) b.oval(p, [r, r, r], color)
    }
  }
  out.push(pts[pts.length - 1])
  b.curve(out, r, color)
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], c = pts[i], d = sub(c, a), l = len(d)
    if (l < 1.1) continue
    const m: V = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2, (a[2] + c[2]) / 2], h = .028 / l
    b.line([m[0] - d[0] * h, m[1] - d[1] * h, m[2] - d[2] * h], [m[0] + d[0] * h, m[1] + d[1] * h, m[2] + d[2] * h], r * 1.28, color)
  }
}

/** 管の端の防水ハブ（ねじ込みの胴と六角ロックナット）。dir は管が箱から出ていく向き */
function hub(b: Batch, p: V, dir: V, r: number) {
  const e: V = [p[0] + dir[0] * .03, p[1] + dir[1] * .03, p[2] + dir[2] * .03]
  b.line(p, e, r * 1.35, galv)
  const n: V = [p[0] + dir[0] * .006, p[1] + dir[1] * .006, p[2] + dir[2] * .006]
  const ax = Math.abs(dir[0]) > .5 ? [r * .7, r * 2.5, r * 2.5] : Math.abs(dir[1]) > .5 ? [r * 2.5, r * .7, r * 2.5] : [r * 2.5, r * 2.5, r * .7]
  b.block(n, ax as V, '#6a6d6b', [0, 0, 0])
  b.block(n, ax as V, '#6a6d6b', Math.abs(dir[0]) > .5 ? [Math.PI / 4, 0, 0] : Math.abs(dir[1]) > .5 ? [0, Math.PI / 4, 0] : [0, 0, Math.PI / 4])
}

/** 屋外用鋼板キャビネット（引込開閉器盤）。中心 (cx, cy)、壁面 z = Z */
function cabinet(b: Batch, cx: number, cy: number, Z: number) {
  const W = .5, H = .7, D = .2, body = '#a29f92', door = '#aaa799', dark = '#24231f', stain = '#6b4c34'
  const zf = Z + .035 + D
  // 壁のチャンネル受け（上下 2 本）とアンカーボルト
  for (const y of [cy + .27, cy - .27]) {
    b.block([cx, y, Z + .0175], [W + .16, .04, .035], '#7d7f7b')
    b.block([cx, y - .014, Z + .033], [W + .16, .008, .004], '#5d5f5b')
    for (const sx of [-1, 1]) {
      const x = cx + sx * (W / 2 + .05)
      b.oval([x, y, Z + .037], [.016, .016, .006], galv)
      b.block([x, y, Z + .043], [.019, .019, .01], '#6a6d6b', [0, 0, Math.PI / 6])
      b.line([x, y, Z + .043], [x, y, Z + .058], .005, galv)
      b.line([x, y - .02, Z + .036], [x, y - .1, Z + .036], .002, stain)
    }
  }
  // 本体と、扉まわりの 3 mm の目地
  b.block([cx, cy, Z + .035 + D / 2], [W, H, D], body)
  b.block([cx, cy, zf + .001], [W - .014, H - .014, .003], dark)
  b.block([cx, cy, zf + .004], [W - .022, H - .022, .006], door)
  // 扉のプレス縁（周囲 1 cm の折り返し）
  b.block([cx, cy + H / 2 - .017, zf + .008], [W - .022, .012, .004], '#b2afa1')
  b.block([cx, cy - H / 2 + .017, zf + .008], [W - .022, .012, .004], '#b2afa1')
  for (const sx of [-1, 1]) b.block([cx + sx * (W / 2 - .017), cy, zf + .008], [.012, H - .046, .004], '#b2afa1')
  // 雨よけの屋根（前下がり、水切りの垂れ）
  b.block([cx, cy + H / 2 + .012, Z + .035 + D / 2 + .02], [W + .06, .012, D + .07], '#9c998c', [.14, 0, 0])
  b.block([cx, cy + H / 2 - .012, zf + .052], [W + .06, .03, .006], '#959285')
  for (const sx of [-1, 1]) b.block([cx + sx * (W / 2 + .027), cy + H / 2 - .005, Z + .035 + D / 2 + .02], [.006, .03, D + .06], '#959285')
  // 左の丁番 2 つ（羽根と芯棒）
  for (const y of [cy + .22, cy - .22]) {
    b.block([cx - W / 2 + .022, y, zf + .009], [.028, .06, .003], '#8e8b80')
    b.line([cx - W / 2 - .002, y - .035, zf + .006], [cx - W / 2 - .002, y + .035, zf + .006], .008, '#7e8080')
    b.oval([cx - W / 2 - .002, y + .036, zf + .006], [.009, .004, .009], '#6c6e6e')
    b.line([cx - W / 2 + .004, y - .04, zf + .0115], [cx - W / 2 + .006, y - .2, zf + .0115], .0025, stain)
  }
  // 右のハンドル（座金、レバー）と南京錠
  const hx = cx + W / 2 - .06
  b.block([hx, cy + .01, zf + .011], [.036, .13, .006], '#3b3a36')
  b.line([hx, cy + .05, zf + .016], [hx, cy - .045, zf + .03], .007, '#2a2a28')
  b.oval([hx, cy + .05, zf + .016], [.012, .012, .008], '#2a2a28')
  b.block([hx, cy - .075, zf + .016], [.016, .022, .01], '#3b3a36')
  b.block([hx + .002, cy - .118, zf + .02], [.034, .04, .016], '#8a7343', [0, 0, .08])
  const sh: V[] = []
  for (let k = 0; k <= 8; k++) { const a = Math.PI * k / 8; sh.push([hx - .009 * Math.cos(a), cy - .097 + .014 * Math.sin(a), zf + .02]) }
  b.curve(sh, .0028, '#9b9c98')
  b.line([hx, cy - .14, zf + .0115], [hx - .002, cy - .3, zf + .0115], .003, stain)
  // 下部のガラリ（換気の羽根板 5 枚）
  for (let i = 0; i < 5; i++) {
    const y = cy - .28 + i * .026
    b.block([cx - .03, y, zf + .0075], [.22, .012, .002], dark)
    b.block([cx - .03, y + .005, zf + .011], [.22, .004, .012], '#a19e90', [.6, 0, 0])
  }
  // 銘板（アルミ、リベット 4 本）と、色の抜けた注意札
  b.block([cx - .03, cy + .21, zf + .0085], [.17, .055, .003], '#bdbcb4')
  b.block([cx - .03, cy + .21, zf + .0102], [.13, .008, .001], '#5a5a55')
  b.block([cx - .03, cy + .195, zf + .0102], [.09, .005, .001], '#6e6e68')
  for (const [dx, dy] of [[-.075, .02], [.075, .02], [-.075, -.02], [.075, -.02]]) b.oval([cx - .03 + dx, cy + .21 + dy, zf + .0102], [.004, .004, .002], '#8e8f8a')
  b.block([cx - .03, cy + .08, zf + .0083], [.08, .07, .002], '#b9a640')
  b.block([cx - .03, cy + .082, zf + .0095], [.044, .038, .001], '#3a3528')
  b.block([cx - .01, cy + .065, zf + .0098], [.03, .025, .001], '#a39a7c', [0, 0, .5])
  // 下端の錆と泥はね
  b.block([cx, cy - H / 2 + .006, zf + .0105], [W - .03, .012, .001], '#6c5038')
  for (const dx of [-.17, -.05, .09, .2]) b.line([cx + dx, cy - H / 2 + .012, zf + .0108], [cx + dx + .004, cy - H / 2 + .07 + (dx * 7 % .05), zf + .0108], .004, '#7a5a3e')
  // 底板の配管口（ボックスコネクタ）
  b.block([cx, cy - H / 2 - .006, Z + .135], [W - .02, .012, D - .02], '#8d8a7e')
  hub(b, [cx + .12, cy - H / 2 - .012, Z + .135], [0, -1, 0], .022)
  // 接地線（緑の IV 線）を壁沿いに地面の接地端子へ
  const gx = cx - .17
  b.oval([gx, cy - H / 2 - .016, Z + .1], [.012, .008, .012], galv)
  b.curve([[gx, cy - H / 2 - .016, Z + .1], [gx, cy - H / 2 - .06, Z + .09], [gx - .01, cy - H / 2 - .14, Z + .02], [gx - .01, .1, Z + .02], [gx - .03, -.05, Z + .06]], .0035, '#3d5f39')
  for (const y of [1.05, .6, .25]) b.block([gx - .01, y, Z + .016], [.02, .008, .01], '#7d7f7b')
}

/** 屋外防水プルボックス（蓋はビス 4 本、上下に取付足） */
function pullBox(b: Batch, cx: number, cy: number, Z: number) {
  const S = .22, D = .12, body = '#8e918b'
  b.block([cx, cy, Z + D / 2 + .008], [S, S, D], body)
  b.block([cx, cy, Z + D + .0095], [S - .004, S - .004, .003], '#2a2a27')
  b.block([cx, cy, Z + D + .016], [S + .016, S + .016, .01], '#989b95')
  b.block([cx, cy, Z + D + .0215], [S - .02, S - .02, .002], '#9da09a')
  for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const x = cx + dx * (S / 2 - .006), y = cy + dy * (S / 2 - .006)
    b.oval([x, y, Z + D + .022], [.009, .009, .003], '#a7a9a4')
    b.block([x, y, Z + D + .0245], [.012, .002, .001], '#3e3f3c', [0, 0, .7 * dx])
    if (dy < 0) b.line([x, y - .01, Z + D + .0215], [x + .002, y - .07, Z + D + .0215], .0025, '#6b4c34')
  }
  for (const dy of [-1, 1]) {
    const y = cy + dy * (S / 2 + .02)
    b.block([cx, y, Z + .006], [.07, .04, .004], '#80837d')
    b.oval([cx, y + dy * .004, Z + .01], [.008, .008, .003], galv)
  }
  b.block([cx + .045, cy + .07, Z + D + .0222], [.06, .02, .001], '#b9b07a')
}

/** 坑門の右側：引込線の取付点、引込口キャップ、金属管、分電盤、アーチをまわってトンネル内へ */
function entrance() {
  const b = new Batch(), w = new Batch()
  b.setFrame(S_PORTAL)
  w.place(0, 0, 0)
  const X = 6.35, Z = 1.2
  const cx = X - .25, cy = 1.75, px = cx + .34
  // 取付点（壁に打ったアンカーとフック）
  b.block([X, 6.35, Z + .03], [.12, .12, .06], galv)
  b.line([X, 6.35, Z + .06], [X, 6.35, Z + .16], .012, galv)
  b.oval([X, 6.35, Z + .2], [.03, .03, .03], porcelain)
  // 引込口キャップ（雨の入らない下向きの口）から盤の右側面へ曲げて入る
  b.oval([px, 6.06, Z + .07], [.05, .06, .05], '#545a5c')
  b.block([px, 6.0, Z + .07], [.07, .03, .07], '#4c5153')
  conduit(b, [[px, 6.0, Z + .07], [px, cy + .14, Z + .07], [px, cy + .14, Z + .13], [cx + .25, cy + .14, Z + .13]], .02, '#61686a')
  hub(b, [cx + .25, cy + .14, Z + .13], [1, 0, 0], .02)
  for (let y = 5.6; y > 2.3; y -= .8) {
    b.block([px, y, Z + .045], [.075, .03, .05], galv)
    b.oval([px - .03, y, Z + .072], [.006, .006, .004], '#5d5f5b')
    b.oval([px + .03, y, Z + .072], [.006, .006, .004], '#5d5f5b')
  }
  cabinet(b, cx, cy, Z)
  // 盤の底から地中へ
  conduit(b, [[cx + .12, cy - .37, Z + .135], [cx + .12, cy - .52, Z + .135], [cx + .12, cy - .64, Z + .05], [cx + .12, -.2, Z + .05]], .02, '#61686a')
  for (const y of [.75, .2]) b.block([cx + .12, y, Z + .03], [.075, .03, .05], galv)
  // 分電盤から坑内へ：厚鋼電線管（G管）を外側大ピラスターの凸形状に沿って物理的に回り込ませ、
  // 面壁沿いに屋外防水プルボックスへ → 起拱帯石直下の側壁内面を沿って坑内プルボックス（s = S_PORTAL + 0.34）へ直結
  hub(b, [cx - .25, 1.88, Z + .11], [-1, 0, 0], .022)
  conduit(b, [
    [cx - .25, 1.88, Z + .11],
    [5.64, 1.88, Z + .11],
    [5.64, 1.88, Z + .40], // 外側大ピラスター (x=4.66..5.58, z=1.56) を避けて手前へ
    [4.60, 1.88, Z + .40],
    [4.60, 1.88, Z + .07], // 面壁へ戻る
    [2.86, 1.88, Z + .07], // 屋外防水プルボックス右側面のハブへ
  ], .022, '#61686a')
  // 大ピラスター＆面壁のサドル固定（約 0.6〜0.8 m 間隔）
  for (const sx of [5.38, 4.86]) b.block([sx, 1.88, Z + .38], [.035, .07, .05], galv)
  for (const sx of [4.15, 3.55, 3.05]) b.block([sx, 1.88, Z + .045], [.035, .07, .05], galv)
  pullBox(b, 2.75, 1.84, Z)
  hub(b, [2.86, 1.88, Z + .07], [1, 0, 0], .022)
  hub(b, [2.64, 1.82, Z + .07], [-1, 0, 0], .022)
  // 屋外プルボックスから起拱帯石直下（y=1.82）の側壁内面を水平一直線に沿って坑口（z=0.0 = S_PORTAL）へ回り込む厚鋼管
  conduit(b, [
    [2.64, 1.82, Z + .07],
    [2.54, 1.82, Z + .07],
    [2.54, 1.82, Z + .14], // 側壁隅石の前面へ出る
    [2.055, 1.82, Z + .14],
    [2.055, 1.82, 0], // S_PORTAL 接合面
  ], .022, '#61686a', .1)
  // 隅石前面＆側壁内面のサドルバンド固定
  b.block([2.35, 1.82, Z + .12], [.035, .07, .05], galv)
  for (const sz of [.98, .58, .18]) b.block([2.075, 1.82, sz], [.05, .07, .035], galv)
  // S_PORTAL (z=0) → 坑内防水プルボックス入口 (s = S_PORTAL + 0.34) まで水平に道なり接続
  const stub: V[] = []
  for (let i = 0; i <= 4; i++) {
    const s = S_PORTAL + (0.34 * i) / 4
    stub.push(toWorld(2.055, s, 1.82))
  }
  w.curve(stub, .022, '#61686a')
  // 引込線の終端：取付点から引込口キャップへ（雨の入らないよう一度下へたるませる）
  w.curve([portal(X, 6.33, Z + .22), portal(X + .03, 6.12, Z + .2), portal(px - .03, 5.92, Z + .13), portal(px, 6.02, Z + .08)], .008, dark)
  return { geo: b.finish(), wires: w.finish(), hook: portal(X, 6.33, Z + .22) }
}

export function PowerLines() {
  const { pole, cap } = useMemo(lampParts, [])
  const built = useMemo(() => {
    const mA = new Matrix4().setPosition(...LAMP_POS)
    const mB = matrixOf(POLE_B), mC = matrixOf(POLE_C)
    const ent = entrance()
    // B の局所座標で坑口の方向
    const inv = mB.clone().invert()
    const d = new Vector3(...ent.hook).applyMatrix4(inv)
    d.y = 0
    d.normalize()
    const B = poleB([d.x, 0, d.z])
    const C = poleC()
    const w = new Batch()
    w.place(0, 0, 0)
    const r = rng(311)
    // 集落側（霧の向こう）から C へ
    for (const a of C.attach) {
      const wa = world(mC, a)
      span(w, [wa[0] + .4, wa[1] + .6, wa[2] + 34], wa, .6 + r() * .1, .006)
    }
    // C → A（高圧 3 本、A で引き留め）
    const order = [0, 2, 1]
    HV_IN.forEach((p, i) => span(w, world(mC, C.attach[order[i]]), world(mA, p), .32 + r() * .06, .006))
    // A → B（低圧 3 本）
    LV_OUT.forEach((p, i) => span(w, world(mA, p), world(mB, B.lv[i]), .45 + r() * .05, .0075))
    // B → 坑口（引込線、2 本より合わせの DV 線をひとまとめに）
    const h0 = world(mB, B.hook)
    span(w, h0, ent.hook, .7, .011, 40)
    return { mB, mC, B, C, ent, spans: w.finish() }
  }, [])
  const mats = useMemo(() => ({
    pole: clipToWater(new MeshStandardMaterial({ map: concretePoleTexture(), bumpMap: concretePoleBumpTexture(), bumpScale: 1.5, roughness: .93, color: '#bdbab0' }), 1, 'pole'),
    hw: clipToWater(grimed(new MeshStandardMaterial({ vertexColors: true, roughness: .62, metalness: .5 })), 1, 'lampsteel'),
    wire: clipToWater(new MeshStandardMaterial({ vertexColors: true, roughness: .5 }), 1, 'pwire'),
    cap: clipToWater(grimed(new MeshStandardMaterial({ color: '#232322', roughness: .55 })), 1, 'polecap'),
    band: clipToWater(grimed(new MeshStandardMaterial({ color: '#8d8f8e', roughness: .4, metalness: .8 })), 1, 'poleband'),
  }), [])
  const { mB, mC, B, C, ent, spans } = built
  const poleGroup = (m: Matrix4, hw: typeof B.geo, bands: number[], extra?: ReactNode) => (
    <group matrixAutoUpdate={false} matrix={m}>
      <mesh geometry={pole} material={mats.pole} castShadow receiveShadow />
      <mesh geometry={cap} material={mats.cap} />
      <mesh geometry={hw} material={mats.hw} castShadow />
      {bands.map(y => (
        <mesh key={y} position={[0, y, 0]} material={mats.band}>
          <cylinderGeometry args={[poleRadius(y + .01) + .0025, poleRadius(y - .01) + .0025, .019, 40, 1, true]} />
        </mesh>
      ))}
      {extra}
    </group>
  )
  return (
    <group name="power-lines">
      {poleGroup(mC, C.geo, C.bands)}
      {poleGroup(mB, B.geo, B.bands, <mesh geometry={B.wires} material={mats.wire} />)}
      <mesh geometry={ent.geo} material={mats.hw} castShadow receiveShadow />
      <mesh geometry={ent.wires} material={mats.wire} />
      <mesh geometry={spans} material={mats.wire} />
    </group>
  )
}

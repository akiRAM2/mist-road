import { CatmullRomCurve3, Color, SRGBColorSpace, Vector3 } from 'three'

/** 水面の高さ（ワールド座標 y） */
export const WATER_Y = 0

/** 道路の半幅 */
export const ROAD_HALF = 2.8
/** トンネルの内側の半幅（壁まで） */
export const TUNNEL_HALF = 2.10
export const LANE_HALF = TUNNEL_HALF - .28
export const WALL_TOP = 2.05
export const PORTAL_NAME_Y = WALL_TOP + TUNNEL_HALF + 1.03
export const PHONE_OFFSET = TUNNEL_HALF - .105

/** スタート地点と街灯（道の始まりはまっすぐ -Z 向き） */
export const SPAWN: [number, number, number] = [-0.4, 1.0, 4.8]
export const LAMP_POS: [number, number, number] = [-3.35, 0, 0.6]

/**
 * OKLCH（L 0..1, C, h 度）→ three の Color。
 * OKLCH → OKLab → 線形 sRGB → sRGB（範囲外は切り詰め）を経て、SRGBColorSpace で渡す。
 */
export function oklch(L: number, C: number, h: number) {
  const a = C * Math.cos((h * Math.PI) / 180), b = C * Math.sin((h * Math.PI) / 180)
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  const enc = (v: number) => {
    v = Math.min(1, Math.max(0, v))
    return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055
  }
  return new Color().setRGB(
    enc(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    enc(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    enc(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
    SRGBColorSpace,
  )
}

/**
 * 光と影の色はここから作る。光は暖色（ナトリウム灯の色相）、影・霧・空は青緑の色相にそろえる。
 * 真っ黒・真っ白は使わない。値は [L, C, h]。
 */
export const HUE_LIGHT = 72
export const HUE_SHADOW = 200
export const PALETTE = {
  /** 街灯（ナトリウム） */
  lamp: oklch(0.828, 0.095, HUE_LIGHT),
  /** 懐中電灯 A（主灯） */
  torchA: oklch(0.926, 0.064, HUE_LIGHT + 6),
  /** 懐中電灯 B（白熱球） */
  torch: oklch(0.938, 0.058, HUE_LIGHT + 8),
  /** 環境光 */
  ambient: oklch(0.68, 0.022, HUE_SHADOW),
  /** 半球光の空側 */
  hemiSky: oklch(0.279, 0.02, HUE_SHADOW),
  /** 半球光の地面側（足元の暗部） */
  hemiGround: oklch(0.17, 0.02, HUE_SHADOW),
  /** 月明かり */
  moon: oklch(0.707, 0.024, 207),
  /** 霧の色 */
  fog: oklch(0.193, 0.012, 206),
  /** 空の地平と天頂 */
  skyHorizon: oklch(0.192, 0.014, 213),
  skyZenith: oklch(0.138, 0.016, 254),
  /** 霧が散らす空の光（線形のまま霧のシェーダーへ） */
  mistSky: oklch(0.1776, 0.0114, 218.3),
  /** 月の方向で霧が明るむ分 */
  mistGlow: oklch(0.1958, 0.0112, 220.5),
  /** トンネル内の霧 */
  mistIndoor: oklch(0.1324, 0.0113, 241.6),
  /**
   * 影の底。ホストの ACES は線形 0.002 付近より暗い色を真っ黒に切るので、
   * 屋外の最終色にこの色を足して、暗部を黒ではなく深い青緑に残す。
   * 彩度を上げると、坑口で外の壁だけが青緑に浮いて、坑内と別の場所に見える。
   */
  shadowFloor: oklch(0.1515, 0.0075, HUE_SHADOW),
}

/** 0..1 の再現可能な乱数 */
export function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function hash2(x: number, y: number) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
  return s - Math.floor(s)
}

/** 2D バリューノイズ（-1..1） */
export function noise2(x: number, y: number) {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const xf = x - xi
  const yf = y - yi
  const u = xf * xf * (3 - 2 * xf)
  const v = yf * yf * (3 - 2 * yf)
  const a = hash2(xi, yi)
  const b = hash2(xi + 1, yi)
  const c = hash2(xi, yi + 1)
  const d = hash2(xi + 1, yi + 1)
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 2 - 1
}

export function smoothstep(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

// ---------------------------------------------------------------------------
// 道筋（曲がりくねった一本道）
// ---------------------------------------------------------------------------

const PATH_POINTS: [number, number][] = [
  [0, 9],
  [0, -4],
  [6, -15],
  [3, -27],
  [-7, -35],
  [-12, -47],
  [-5, -58],
  [7, -66],
  [13, -79],
  [8, -92],
  [-4, -100],
  [-10, -112],
  [-7, -124],
]

const curve = new CatmullRomCurve3(
  PATH_POINTS.map(([x, z]) => new Vector3(x, 0, z)),
  false,
  'centripetal',
)

/** 道の全長[m] */
export const PATH_LEN = curve.getLength()

/** トンネルの入口（坑門）と崩落地点（道のりの位置 s） */
export const S_PORTAL = 47
export const S_COLLAPSE = PATH_LEN - 14
/** トンネルの奥の端（崩落の土砂で埋まっている先） */
export const S_TUNNEL_END = PATH_LEN

const STEP = 0.5
const SAMPLES = Math.ceil(PATH_LEN / STEP) + 1
const PX = new Float32Array(SAMPLES)
const PZ = new Float32Array(SAMPLES)
const TX = new Float32Array(SAMPLES)
const TZ = new Float32Array(SAMPLES)
{
  const p = new Vector3()
  const t = new Vector3()
  for (let i = 0; i < SAMPLES; i++) {
    const u = Math.min(1, (i * STEP) / PATH_LEN)
    curve.getPointAt(u, p)
    curve.getTangentAt(u, t)
    t.y = 0
    t.normalize()
    PX[i] = p.x
    PZ[i] = p.z
    TX[i] = t.x
    TZ[i] = t.z
  }
}

export type Frame = {
  /** 中心線上の点 */
  x: number
  z: number
  /** 進行方向 */
  tx: number
  tz: number
  /** 右方向（進行方向に向かって右） */
  rx: number
  rz: number
  /** 進行方向を向くための Y 回転（モデルの -Z が進行方向） */
  yaw: number
}

/** 道のり s での中心線と向き（s < 0 はスタート後方へまっすぐ延長） */
export function frameAt(s: number): Frame {
  if (s < 0) {
    return {
      x: PX[0] + TX[0] * s,
      z: PZ[0] + TZ[0] * s,
      tx: TX[0],
      tz: TZ[0],
      rx: -TZ[0],
      rz: TX[0],
      yaw: Math.atan2(-TX[0], -TZ[0]),
    }
  }
  const f = Math.min(SAMPLES - 1.001, s / STEP)
  const i = Math.floor(f)
  const k = f - i
  const x = PX[i] + (PX[i + 1] - PX[i]) * k
  const z = PZ[i] + (PZ[i + 1] - PZ[i]) * k
  let tx = TX[i] + (TX[i + 1] - TX[i]) * k
  let tz = TZ[i] + (TZ[i + 1] - TZ[i]) * k
  const l = Math.hypot(tx, tz) || 1
  tx /= l
  tz /= l
  return { x, z, tx, tz, rx: -tz, rz: tx, yaw: Math.atan2(-tx, -tz) }
}

/** 道路座標（横方向 lat, 道のり s, 高さ y）→ ワールド座標 */
export function toWorld(lat: number, s: number, y = 0): [number, number, number] {
  const f = frameAt(s)
  return [f.x + f.rx * lat, y, f.z + f.rz * lat]
}

/** ワールド座標 → 道路座標（一番近い中心線上の点） */
export function toLocal(x: number, z: number): { s: number; lat: number } {
  let best = 0
  let bestD = Infinity
  for (let i = 0; i < SAMPLES; i += 4) {
    const d = (PX[i] - x) ** 2 + (PZ[i] - z) ** 2
    if (d < bestD) {
      bestD = d
      best = i
    }
  }
  for (let i = Math.max(0, best - 4); i <= Math.min(SAMPLES - 1, best + 4); i++) {
    const d = (PX[i] - x) ** 2 + (PZ[i] - z) ** 2
    if (d < bestD) {
      bestD = d
      best = i
    }
  }
  const dx = x - PX[best]
  const dz = z - PZ[best]
  // 端より外は進行方向にも伸ばす
  const s = best * STEP + dx * TX[best] + dz * TZ[best]
  return { s, lat: dx * -TZ[best] + dz * TX[best] }
}

/** 坑門の翼壁：坑門の端（横 ±8.95）から外へ開いて伸びる。x1 は先端の横位置、len は見付け面からの出、top0 は付け根の天端 */
export const WING = { x1: 13.2, len: 5.6, top0: 8.6 }

/** トンネルの中か（s と横位置で判定） */
export function inTunnel(s: number, lat: number, margin = 0) {
  return s > S_PORTAL - margin && Math.abs(lat) < TUNNEL_HALF + margin
}

/**
 * 道路面の高さ。右側へ傾いていて、右半分が水に沈む。
 * トンネルの中ほど（s 72〜98）は大きく冠水する。
 */
export function roadHeight(lat: number, s: number) {
  let y = 0.045 - 0.05 * (lat + 0.3)
  // 外の冠水区間
  y -= 0.06 * smoothstep(18, 26, s) * smoothstep(40, 33, s)
  // トンネル内の冠水区間
  y -= 0.11 * smoothstep(70, 80, s) * smoothstep(100, 90, s)
  // うねり
  y += 0.03 * Math.sin(s * 0.21) + 0.022 * Math.sin(s * 0.057 + 1.3)
  y += 0.024 * noise2(lat * 0.9, s * 0.35)
  // 中心を乾いた左側に寄せた二本の轍と、浅瀬の不規則な低地。
  const cross=lat+1.01+.18*Math.sin(s*.43)+.085*Math.sin(s*1.12)
  const tyre=Math.abs(cross)-.715
  // タイヤが泥を押し分けた轍：幅 20 cm ほど沈み、両脇に押し出された泥が盛り上がる
  const berm=Math.abs(tyre)-.17
  y-=.058*Math.exp(-tyre*tyre/.011)
  y+=.026*Math.exp(-berm*berm/.0035)*(.7+.3*noise2(lat*3.1,s*2.3))
  y+=.05*noise2(lat*2.85,s*1.87)+.018*noise2(lat*5.2,s*4.8)
  // 路肩の落ち込み（トンネル内は側溝）
  y -= 0.1 * smoothstep(2.35, 2.8, Math.abs(lat))
  // スタート後方は水没させない：路盤が少し高くなって乾いた路面が続き、倒木の山でふさがれる。
  // 右の路肩だけは沼へ落ち込む斜面にして、路面の縁が水面の上に浮かないようにする
  if (s < 1.6) {
    const back = smoothstep(1.6, -0.9, s)
    y += back * (0.13 + 0.032 * (lat + 0.3) + 0.03 * noise2(lat * 0.7 + 4.1, s * 0.6))
    y -= back * 0.3 * smoothstep(2.4, 2.8, lat)
  }
  return y
}

/** 置き物の接地高さ：中心と四隅（±r）の最低点。凸凹の路面で角が浮かないように */
export function footprintHeight(lat: number, s: number, r: number) {
  let y = roadHeight(lat, s)
  for (const [a, b] of [[r, r], [r, -r], [-r, r], [-r, -r]]) y = Math.min(y, roadHeight(lat + a, s + b))
  return y
}

/** 左岸（土手）の高さ。lat < -ROAD_HALF 側（トンネルの外だけ） */
export function bankHeight(lat: number, s: number) {
  const d = -lat - ROAD_HALF
  const n =
    noise2(lat * 0.35, s * 0.18) * 0.22 +
    noise2(lat * 0.92 + 1.7, s * 0.74 - 0.8) * 0.11 +
    noise2(lat * 2.15 - 0.6, s * 1.9 + 1.3) * 0.048
  const edge = roadHeight(-ROAD_HALF, s)
  const rise = 0.22 * smoothstep(0, 0.55, d) * Math.exp(-((d - 0.95) ** 2) / 0.78)
  const fall = -0.13 * Math.max(0, d - 2.3) - 0.02 * Math.max(0, d - 5.2) ** 2
  // スタート地点の電柱（lat=-3.35, s=8.4）周辺に自然なマウンド・窪み・段差の起伏をつける
  const dx = lat + 3.35
  const ds = s - 8.4
  const dist2 = dx * dx + ds * ds
  const startZone = Math.exp(-dist2 / 14.0)
  // 電柱の根元の土盛り（不規則にゆがんだ円丘）
  const poleWob = 1 + 0.24 * noise2(lat * 2.6 + 3.1, s * 2.6 - 1.4)
  const poleMound = 0.16 * Math.exp(-dist2 / (0.62 * poleWob))
  // 電柱の奥・横の小丘と、手前・脇の湿った窪み
  const knollA = 0.21 * Math.exp(-((lat + 4.45) ** 2 / 1.4 + (s - 6.8) ** 2 / 1.8))
  const knollB = 0.17 * Math.exp(-((lat + 3.95) ** 2 / 1.1 + (s - 10.6) ** 2 / 1.5))
  const dipA = -0.11 * Math.exp(-((lat + 3.25) ** 2 / 0.55 + (s - 6.2) ** 2 / 0.95))
  const dipB = -0.095 * Math.exp(-((lat + 4.55) ** 2 / 0.95 + (s - 8.9) ** 2 / 1.1))
  const micro = (noise2(lat * 3.8 + 0.5, s * 3.5 - 2.1) * 0.032 + noise2(lat * 1.6 - 2.2, s * 1.5 + 0.9) * 0.055) * startZone
  const edgeBlend = smoothstep(0, 0.34, d)
  return edge + rise + fall + (n * smoothstep(0, 0.95, d) + (poleMound + knollA + knollB + dipA + dipB + micro) * edgeBlend)
}

/**
 * トンネルの上にかぶさる山の高さ（ワールド座標）。
 * トンネル区間の中心線からの距離で盛り上げ、その最大を取る（なめらかにつながる）
 */
export function hillHeight(x: number, z: number) {
  // 坑門の面より手前（来た道の側）には山を作らない
  const pf = frameAt(S_PORTAL)
  const ahead = (x - pf.x) * pf.tx + (z - pf.z) * pf.tz
  const gate = smoothstep(-0.8, 1.2, ahead)
  let h = -0.8
  const i0 = Math.floor((S_PORTAL - 1) / STEP)
  for (let i = i0; i < SAMPLES; i += 2) {
    const s = i * STEP
    const d = Math.hypot(PX[i] - x, PZ[i] - z)
    if (d > 32) continue
    const start = smoothstep(S_PORTAL - 1, S_PORTAL + 2.5, s)
    const v = -0.8 + 17 * start * gate * (1 - smoothstep(6, 30, d))
    if (v > h) h = v
  }
  h += (noise2(x * 0.08, z * 0.08) * 2.5 + noise2(x * 0.3, z * 0.3) * 0.6) * smoothstep(-0.5, 3, h)
  // 翼壁の裏の盛土：壁の天端より少し下から、外へ行くほど山へ上がる。壁の先では自然の斜面で水際へ下りる
  {
    const l = (x - pf.x) * pf.rx + (z - pf.z) * pf.rz
    const zf = -ahead
    if (zf > -1) {
      const u = Math.min(1, Math.max(0, (zf - .4) / (WING.len + .8)))
      const lw = 8.95 + (WING.x1 - 8.95) * u
      const top = WING.top0 - 7 * u
      const out = Math.abs(l) - lw
      // 壁の厚み（0.9 m）より外で、壁の天端の少し下まで盛る（地形の格子が壁の手前へはみ出さないよう）
      if (out > .25) {
        let fill = -0.8 + (top - .25 + .35 * Math.min(Math.max(out - 1, 0), 6) + .8) * smoothstep(.8, 1.7, out)
        fill -= Math.max(0, zf - 1.2 - WING.len) * 1.6
        fill = -0.8 + (fill + 0.8) * (1 - smoothstep(18, 30, Math.abs(l)))
        if (fill > h) h = fill
      }
    }
  }
  // 坑門の両脇は土砂の斜面に埋める：石積みの直線的な縁と翼壁を隠し、アーチと額だけを残す。
  // 右側は分電盤（l≈6.1）を残すため少し外から盛る
  {
    const l = (x - pf.x) * pf.rx + (z - pf.z) * pf.rz
    const zf = -ahead
    if (zf > -1.5 && zf < 9) {
      const inner = l > 0 ? 7.0 : 3.55
      const side = smoothstep(inner, inner + 1.7, Math.abs(l))
      const crest = WING.top0 - .2 - Math.max(0, zf) * 1.25 + .25 * Math.min(Math.max(Math.abs(l) - inner, 0), 6)
      const wob = noise2(x * .45, z * .45) * .35
      let fill = -0.8 + Math.max(0, crest + .8 + wob) * side
      // 分電盤の下は低い崩れ土だけ（壁の足元の直線を隠す）
      if (l > 0) fill = Math.max(fill, -0.8 + Math.max(0, 1.55 - Math.max(0, zf) * .45 + wob * .6) * smoothstep(3.5, 4.4, l))
      fill = -0.8 + (fill + .8) * (1 - smoothstep(16, 24, Math.abs(l)))
      if (fill > h) h = fill
    }
  }
  const { s, lat } = toLocal(x, z)
  // トンネルの真上は必ず天井より高く
  if (s > S_PORTAL - 0.5 && Math.abs(lat) < TUNNEL_HALF + 1.2) h = Math.max(h, 7.2)
  return h
}

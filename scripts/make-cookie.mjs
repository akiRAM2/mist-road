// 懐中電灯の配光（ライトクッキー）を public/flashlight_cookie.webp に焼く。
// 使い方: node scripts/make-cookie.mjs   （ffmpeg が必要）
// 値は光の線形量で組み、最後に sRGB へ変換する。種を固定しているので毎回同じ模様になる。
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t) }
const mix = (a, b, t) => a + (b - a) * t
const gauss = (x, w) => Math.exp(-(x * x) / (w * w))
const hash = (x, y, s) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 1274126177); h = Math.imul(h ^ (h >>> 13), 1103515245); return ((h ^ (h >>> 16)) >>> 0) / 4294967296 }
// 勾配ノイズ（値は約 0〜1、中央 .5）。段ごとに向きを回し、縦横の格子くささを出さない
const grad = (i, j, s, u, v) => { const a = hash(i, j, s) * 6.28318; return Math.cos(a) * u + Math.sin(a) * v }
const noise = (x, y, s) => { const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j
  const U = u * u * u * (u * (u * 6 - 15) + 10), V = v * v * v * (v * (v * 6 - 15) + 10)
  return .5 + .72 * mix(mix(grad(i, j, s, u, v), grad(i + 1, j, s, u - 1, v), U), mix(grad(i, j + 1, s, u, v - 1), grad(i + 1, j + 1, s, u - 1, v - 1), U), V) }

/** 同心円のむら。同じ円の上ではほぼ一定、中心から外へは輪の明るさ・幅・間隔が不規則。輪の中心は少しずつずれる */
function sampleRings(x, y) {
  // 光軸のずれ：全体が中心から外れ、さらに輪ごとに中心が動く（電球が反射鏡の軸に乗っていない）
  const q = Math.hypot(x, y)
  const cx = -.035 + .060 * smooth(.08, .34, q) - .045 * smooth(.40, .66, q), cy = .030 - .015 * smooth(.05, .25, q) - .050 * smooth(.30, .60, q)
  const dx = x - cx, dy = (y - cy) * 1.025, r0 = Math.hypot(dx, dy), c = dx / (r0 + 1e-4), s = dy / (r0 + 1e-4)
  // 真円にしない：ゆっくり歪ませ、向きごとに縁の濃さとぼけ方も変える
  const side = noise(c * .9 + 2.2, s * .9 + 6.1, 221), r = r0 * (1 + .035 * (noise(c * 1.1 + 8, s * 1.1 + 3, 223) - .5))
  const lip = smooth(.25, .75, side)
  // 大きな形：暗い抜け → 明るい輪 → ゆるい面 → 沈み → 茶色い縁 → 淡い光
  let L = .50 * (1 - smooth(mix(.50, .56, lip), mix(.74, .67, lip), r)) * mix(1.12, .80, smooth(.12, .52, r))
  L += .56 * gauss(r - .135, r < .135 ? .042 : .062)
  L -= mix(.10, .19, smooth(.3, .7, noise(c * .7 + 1, s * .7 + 9, 225))) * gauss(r - .035, .045)
  L += .06 * gauss(Math.hypot(dx + .018, dy - .012), .03)
  L -= .09 * gauss(r - .50, .045)
  L += mix(.01, .08, lip) * gauss(r - .585, .034)
  // 不規則な輪：半径をゆがめて間隔と幅をばらし、強さも場所ごとに変える
  const rr = r + .05 * (noise(r * 5.3, 2.4, 201) - .5) * 2
  const bands = (noise(rr * 17, 7.3, 203) - .5) * .50 + (noise(rr * 39, 3.1, 205) - .5) * .26 * smooth(.35, .6, noise(r * 7, 9.2, 207))
  // 輪に沿って流れる薄い筋（円周方向にはゆっくりとしか変わらない）
  const k = r * 24, drift = (noise(k, c * .8 + 5, 211) + noise(k + 40, s * .8 + 5, 213) - 1) * .34
  L *= 1 + bands + drift * smooth(.05, .2, r)
  // 傾き：片側がわずかに明るい
  L *= 1 + .10 * (dx * .8 + dy * .6) / .6
  // 縁の外の淡い光
  L += .085 * smooth(.50, .66, r) * (1 - smooth(.70, 1, r)) * (1 + .5 * bands)
  L = Math.max(0, L) * (1 - smooth(.86, 1, q))
  const brown = .10 + .50 * gauss(r - .595, .062) + .22 * smooth(.3, .55, r) * (1 - smooth(.6, .7, r)) + .12 * gauss(r - .135, .05)
  return [L, L * mix(.985, .80, brown), L * mix(.95, .56, brown)]
}

const enc = v => Math.round(255 * (Math.min(1, v) <= .0031308 ? v * 12.92 : 1.055 * Math.min(1, v) ** (1 / 2.4) - .055))
const N = 512, px = Buffer.alloc(N * N * 3)
for (let j = 0, k = 0; j < N; j++) for (let i = 0; i < N; i++) for (const v of sampleRings((i + .5) / N * 2 - 1, (j + .5) / N * 2 - 1)) px[k++] = enc(v)
const out = fileURLToPath(new URL('../public/flashlight_cookie.webp', import.meta.url))
execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${N}x${N}`, '-i', '-', '-c:v', 'libwebp', '-lossless', '1', '-pix_fmt', 'bgra', out], { input: px })

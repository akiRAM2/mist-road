// タイトル画面（ロード中）の曲を計算で作る。外部の音源は使わない。
// node art/title_music.mjs → public/bgm_title.ogg / .m4a
// 45 秒（8 小節）で一周し、後半は和音と旋律が動いて、最後の E の和音から頭の Am へ戻る。
// 前後に MARGIN 秒の重なりを付ける。再生側はその内側（loopStart〜loopEnd）だけを回すので、
// 圧縮形式が頭に付ける無音に関係なく、つなぎ目が鳴らない（src/audio/titleMusic.ts と値をそろえる）。
import { execFileSync, spawnSync } from 'node:child_process'
const SR = 48000, BAR = 5.625, LOOP = BAR * 8, MARGIN = .25, TURNS = 3, N = LOOP * TURNS * SR
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t) }
const hz = m => 440 * 2 ** ((m - 69) / 12)
const dry = [new Float32Array(N), new Float32Array(N)], wet = [new Float32Array(N), new Float32Array(N)]
let seed = 7
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }

function pluck(at, m, g, pan = 0) {
  const f = hz(m)
  for (let i = Math.round(at * SR), e = Math.min(N, i + 6 * SR), i0 = i; i < e; i++) {
    const t = (i - i0) / SR, w = 2 * Math.PI * f * t
    const v = g * Math.min(1, t / .006) * ss(6, 5, t) * (Math.sin(w) * Math.exp(-t * 1.1) + .35 * Math.sin(2.001 * w) * Math.exp(-t * 2.3) + .12 * Math.sin(3.004 * w) * Math.exp(-t * 4.5))
    dry[0][i] += v * (1 - pan); dry[1][i] += v * (1 + pan)
  }
}
const CHORDS = [[45, 52, 60, 64, 71], [41, 53, 60, 64, 67], [48, 55, 59, 64, 74], [43, 50, 59, 62, 69],
  [38, 53, 57, 64, 72], [45, 52, 60, 67, 71], [41, 57, 60, 64, 72], [40, 52, 59, 64, 68]]
// 旋律：[小節の中の位置（0〜1）, 音の高さ, 強さ, 左右]
const NOTES = [
  [[.16, 76, .05, -.25], [.55, 71, .036, .3]], [[.05, 72, .05, -.25], [.55, 79, .036, .3]],
  [[.05, 74, .05, -.25], [.2, 81, .045, .1], [.55, 71, .036, .3], [.74, 83, .04, -.1]], [[.05, 69, .05, -.25], [.55, 74, .036, .3]],
  [[.05, 77, .05, -.2], [.3, 76, .036, .2], [.55, 72, .042, .3], [.8, 74, .03, -.3]], [[.05, 76, .05, -.2], [.42, 79, .04, .25], [.7, 83, .036, -.1]],
  [[.05, 84, .046, .1], [.3, 83, .036, -.25], [.55, 79, .042, .3], [.8, 76, .032, -.2]], [[.08, 80, .042, -.1], [.45, 76, .036, .25], [.75, 71, .028, 0]],
]
for (let turn = 0; turn < TURNS; turn++) {
  const from = turn * LOOP
  seed = 7 // 何周目でも同じ音にして、終わりと始まりをつなげる
  CHORDS.forEach((chord, k) => chord.forEach((m, n) => {
    for (const [dt, pan] of [[-.0016, -.7], [.0013, .7]]) {
      if (k > 3 && n === 4) continue // 後半の一番上の声は、下でゆっくり膨らませる
      const f = hz(m) * (1 + dt), ph = rnd() * 6.28, g = n ? .018 : .03, len = BAR + 3
      for (let i = Math.round((from + k * BAR) * SR), i0 = i, e = Math.min(N, i + len * SR); i < e; i++) {
        const t = (i - i0) / SR, env = ss(0, 2, t) * (1 - ss(BAR - .2, len, t)), w = 2 * Math.PI * f * t + ph
        const v = (Math.sin(w) + .32 * Math.sin(2 * w + ph) * (.6 + .4 * Math.sin(t * .7 + n)) + .1 * Math.sin(3 * w)) * env * g
        dry[0][i] += v * (1 - pan * .6); dry[1][i] += v * (1 + pan * .6)
      }
    }
  }))
  NOTES.forEach((bar, k) => bar.forEach(([at, m, g, pan]) => pluck(from + (k + at) * BAR, m, g, pan)))
  // 後半だけに入る、遠くの弦のような高い声。7 小節目に向けて膨らみ、最後の小節で引く
  for (let k = 4; k < 8; k++) for (const [dt, pan] of [[-.002, -.5], [.0017, .5]]) {
    const f = hz(CHORDS[k][4]) * (1 + dt), g = [.013, .018, .023, .014][k - 4], len = BAR + 2.5
    for (let i = Math.round((from + k * BAR) * SR), i0 = i, e = Math.min(N, i + len * SR); i < e; i++) {
      const t = (i - i0) / SR, env = ss(0, 2.6, t) * (1 - ss(BAR - .4, len, t)), w = 2 * Math.PI * f * t + 1.2 * Math.sin(2 * Math.PI * 4.6 * t) * ss(1, 3, t) * .12
      const v = (Math.sin(w) + .4 * Math.sin(2 * w) + .16 * Math.sin(3 * w)) * env * g
      dry[0][i] += v * (1 - pan); dry[1][i] += v * (1 + pan)
    }
  }
}
// 残響
const L = [1687, 2053, 2411, 2791, 3167, 3547, 3989, 4513], buf = L.map(l => new Float32Array(l)), p = L.map(() => 0), lp = L.map(() => 0), fb = L.map(l => 10 ** (-3 * l / SR / 4.2))
for (let i = 0; i < N; i++) {
  const o = buf.map((b, j) => b[p[j]]), sum = o.reduce((a, b) => a + b, 0) * .25
  let l = 0, r = 0
  for (let j = 0; j < 8; j++) {
    lp[j] += (o[j] - sum - lp[j]) * .42
    buf[j][p[j]] = dry[j % 2][i] * .35 + lp[j] * fb[j]
    p[j] = (p[j] + 1) % L[j]
    if (j % 2) r += o[j]; else l += o[j]
  }
  wet[0][i] = dry[0][i] * .6 + l * .42; wet[1][i] = dry[1][i] * .6 + r * .42
}
// 響きが行き渡った 2 周目を、前後の重なりごと切り出す
const a = Math.round((LOOP - MARGIN) * SR), len = Math.round((LOOP + MARGIN * 2) * SR), pcm = Buffer.alloc(len * 8)
for (let i = 0; i < len; i++) for (const c of [0, 1]) pcm.writeFloatLE(wet[c][a + i], i * 8 + c * 4)
let gap = 0
for (let i = 0; i < SR * MARGIN * 2; i++) gap = Math.max(gap, Math.abs(wet[0][a + i] - wet[0][a + LOOP * SR + i]))
console.log('一周ごとのずれ', gap.toExponential(1))
const src = ['-f', 'f32le', '-ar', String(SR), '-ac', '2', '-i', '-']
const I = +spawnSync('ffmpeg', ['-hide_banner', '-nostats', ...src, '-af', 'ebur128', '-f', 'null', '-'], { input: pcm, encoding: 'utf8', maxBuffer: 1e9 }).stderr.match(/Summary:[\s\S]*?I:\s+(-?[\d.]+)/)[1]
const vol = ['-af', `volume=${(-20 - I).toFixed(2)}dB`]
execFileSync('ffmpeg', ['-y', '-v', 'error', ...src, ...vol, '-c:a', 'libvorbis', '-q:a', '3', 'public/bgm_title.ogg'], { input: pcm })
execFileSync('ffmpeg', ['-y', '-v', 'error', ...src, ...vol, '-c:a', 'aac', '-b:a', '96k', 'public/bgm_title.m4a'], { input: pcm })

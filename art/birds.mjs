// node art/birds.mjs — 枝がきしんで、鳥が何羽かまとめて飛び立つ（ばさばさばさっ）外の環境音を 2 種合成する。
import { spawnSync } from 'node:child_process'
const rate = 44100, tau = 2 * Math.PI
function make(seed0, out, birds, creakLen) {
  let seed = seed0
  const noise = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 2147483648 - 1
  const len = Math.round(4.6 * rate)
  const dry = new Float32Array(len)
  // 1) 枝のきしみ：太い枝が少しずつ曲がる「スティックスリップ」。不規則なパルス列を木の胴鳴り（2 本の共鳴）に通す
  {
    let t = 0, ph = 0
    const res = [[118, .996], [263, .993], [517, .985]].map(([f, r]) => ({ c: 2 * r * Math.cos(tau * f / rate), r2: r * r, y1: 0, y2: 0 }))
    for (let i = 0; i < creakLen * rate; i++) {
      t = i / rate
      const env = Math.min(1, t / .08) * Math.max(0, 1 - t / creakLen) ** .6
      // 摩擦の解放：周期が 9〜22 ms で揺らぐ
      const period = .009 + .013 * (.5 + .5 * Math.sin(tau * .9 * t + seed0)) + .002 * noise()
      ph += 1 / (period * rate)
      let x = 0
      if (ph >= 1) { ph -= 1; x = (.6 + .4 * Math.random()) * env }
      x += .02 * noise() * env
      let y = 0
      for (const q of res) { const v = x + q.c * q.y1 - q.r2 * q.y2; q.y2 = q.y1; q.y1 = v; y += v }
      dry[i] += y * .0035
    }
  }
  // 2) 羽ばたき：1 回ごとに「風を押す」広帯域の短いノイズ。飛び立ちは速く強く、離れるにつれ弱く高域が抜ける
  for (let b = 0; b < birds; b++) {
    let t = creakLen * .55 + b * (.07 + .12 * Math.random()) + .05 * Math.random()
    const rateHz = 7.5 + 4 * Math.random()
    const flaps = 10 + Math.floor(Math.random() * 7)
    const big = .6 + .5 * Math.random()
    let lp1 = 0, lp2 = 0, hp = 0
    for (let k = 0; k < flaps; k++) {
      const far = k / flaps
      const gain = big * (k < 3 ? .75 + .1 * k : 1) * (1 - far) ** 1.6
      const dur = .055 + .03 * Math.random()
      const cut = .5 - .38 * far // 遠ざかると高域が抜ける
      const s0 = Math.round(t * rate), n = Math.round(dur * rate)
      for (let j = 0; j < n && s0 + j < len; j++) {
        const u = j / n
        const env = Math.sin(Math.PI * Math.min(1, u * 1.6)) ** 2 * (1 - u) ** .5
        const w = noise()
        lp1 += cut * (w - lp1); lp2 += cut * (lp1 - lp2)
        hp += .02 * (lp2 - hp)
        // 羽の打ち下ろしの「ぼっ」という低い圧
        const thump = Math.sin(tau * (70 + 40 * Math.random()) * j / rate) * Math.exp(-u * 9) * .35
        dry[s0 + j] += gain * env * ((lp2 - hp) * .9 + thump)
      }
      t += (1 / rateHz) * (1 + .25 * far) + .01 * noise()
    }
  }
  // 3) 葉のざわめき（飛び立った枝が揺れる）
  {
    let lp = 0, hp = 0
    const s0 = Math.round(creakLen * .55 * rate)
    for (let i = s0; i < len; i++) {
      const t = (i - s0) / rate
      const env = Math.min(1, t / .15) * Math.exp(-t * 1.1) * (.6 + .4 * Math.sin(tau * 2.7 * t) ** 2)
      const w = noise(); lp += .35 * (w - lp); hp += .05 * (lp - hp)
      dry[i] += (lp - hp) * env * .22
    }
  }
  // 屋外の残響：近い反射を少しと、木立の拡散した短い尾
  const wet = new Float32Array(len)
  for (const [ms, g] of [[23, .18], [41, -.12], [67, .1], [103, .08]]) {
    const d = Math.round(ms * .001 * rate)
    for (let i = d; i < len; i++) wet[i] += dry[i - d] * g
  }
  for (const d of [1601, 1877, 2129, 2459, 2803, 3121]) {
    const buf = new Float32Array(d), fb = 10 ** (-3 * d / (rate * 1.3))
    let lp = 0
    for (let i = 0; i < len; i++) { const j = i % d, v = buf[j]; lp += .45 * (v - lp); buf[j] = dry[i] + lp * fb; wet[i] += .09 * v }
  }
  let peak = 0
  const mix = new Float32Array(len)
  for (let i = 0; i < len; i++) { mix[i] = Math.tanh((dry[i] + .7 * wet[i]) * 1.2) * Math.min(1, (len - i) / 6000); peak = Math.max(peak, Math.abs(mix[i])) }
  const r = spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'f32le', '-ar', String(rate), '-ac', '1', '-i', 'pipe:0', '-c:a', 'libvorbis', '-q:a', '4', out], { input: Buffer.from(mix.map(x => x * .8 / peak).buffer) })
  if (r.status !== 0) throw Error(r.error || r.stderr.toString())
  console.log(out)
}
make(4011, 'public/se12_birds_1.ogg', 4, 1.1)
make(8123, 'public/se12_birds_2.ogg', 6, .8)

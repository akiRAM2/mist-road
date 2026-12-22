import {
  CanvasTexture,
  DataTexture,
  LinearMipmapLinearFilter,
  LinearFilter,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace,
  UnsignedByteType,
  type Texture,
} from 'three'
import { rng } from '../shared/constants'

import { PLAQUE_FONT, SIGN_FONT } from '../shared/fonts'
const JP_FONT = SIGN_FONT

function canvas(w: number, h = w) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')
  if (!ctx) throw new Error('2D context unavailable')
  return { c, ctx }
}

function finish(c: HTMLCanvasElement, srgb = true, repeat?: [number, number]) {
  const t = new CanvasTexture(c)
  if (srgb) t.colorSpace = SRGBColorSpace
  t.anisotropy = 4
  if (repeat) {
    t.wrapS = t.wrapT = RepeatWrapping
    t.repeat.set(repeat[0], repeat[1])
  }
  return t
}

const cache = new Map<string, Texture>()
function memo<T extends Texture>(key: string, make: () => T): T {
  const hit = cache.get(key)
  if (hit) return hit as T
  const t = make()
  cache.set(key, t)
  return t
}

/** 土手の泥と草 */
export function mudTexture() {
  return memo('mud', () => {
    const r = rng(5)
    const { c, ctx } = canvas(512)
    ctx.fillStyle = '#211d16'
    ctx.fillRect(0, 0, 512, 512)
    for (let i = 0; i < 14000; i++) {
      const g = r()
      ctx.fillStyle =
        g < 0.5
          ? `rgba(${50 + r() * 30},${42 + r() * 25},${28 + r() * 15},0.35)`
          : `rgba(${38 + r() * 30},${52 + r() * 40},${22 + r() * 18},0.3)`
      ctx.fillRect(r() * 512, r() * 512, 1 + r() * 3, 1 + r() * 3)
    }
    return finish(c, true, [6, 30])
  })
}

/**
 * 水面のさざ波（法線マップ）。
 * 波の高さを足し合わせて、差分から法線を作る。タイル可能。
 */
export function rippleNormal() {
  return memo('ripple', () => {
    const N = 256
    const r = rng(3)
    const h = new Float32Array(N * N)
    const waves: [number, number, number, number][] = []
    for (let i = 0; i < 14; i++) {
      const kx = Math.round((r() - 0.5) * 16)
      const ky = Math.round((r() - 0.5) * 16)
      waves.push([kx || 1, ky, r() * Math.PI * 2, 1 / (1 + Math.hypot(kx, ky) * 0.35)])
    }
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        let v = 0
        for (const [kx, ky, ph, a] of waves) {
          v += Math.sin(((kx * x + ky * y) / N) * Math.PI * 2 + ph) * a
        }
        h[y * N + x] = v
      }
    }
    const data = new Uint8Array(N * N * 4)
    const s = 2.2
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const l = h[y * N + ((x - 1 + N) % N)]
        const rr = h[y * N + ((x + 1) % N)]
        const d = h[((y - 1 + N) % N) * N + x]
        const u = h[((y + 1) % N) * N + x]
        let nx = (l - rr) * s
        let ny = (d - u) * s
        let nz = 1
        const len = Math.hypot(nx, ny, nz)
        nx /= len
        ny /= len
        nz /= len
        const i = (y * N + x) * 4
        data[i] = (nx * 0.5 + 0.5) * 255
        data[i + 1] = (ny * 0.5 + 0.5) * 255
        data[i + 2] = (nz * 0.5 + 0.5) * 255
        data[i + 3] = 255
      }
    }
    const t = new DataTexture(data, N, N, RGBAFormat, UnsignedByteType)
    t.wrapS = t.wrapT = RepeatWrapping
    t.generateMipmaps = true
    t.minFilter = LinearMipmapLinearFilter
    t.magFilter = LinearFilter
    t.anisotropy = 4
    t.needsUpdate = true
    return t
  })
}

/**
 * さざ波（正弦波の和）と性格の違う、不規則な小波の法線。
 * 値ノイズの尾根を重ねて、規則的な縞にならない細かい凹凸を作る。
 */
export function chopNormal() {
  return memo('chop', () => {
    const N = 256
    const r = rng(97)
    const layers = [5, 11, 23, 47].map((k) => {
      const a = Float32Array.from({ length: k * k }, r)
      return (x: number, y: number) => {
        const u = (x * k) / N, v = (y * k) / N, i = u | 0, j = v | 0
        const sx = u - i, sy = v - j
        const s = sx * sx * (3 - 2 * sx), t = sy * sy * (3 - 2 * sy)
        const row = (l: number) => a[(l % k) * k + i] * (1 - s) + a[(l % k) * k + ((i + 1) % k)] * s
        return row(j) * (1 - t) + row(j + 1) * t
      }
    })
    const amp = [1, 0.55, 0.3, 0.16]
    const h = new Float32Array(N * N)
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        let v = 0
        layers.forEach((f, i) => {
          // 尾根状にして、丸い斑点ではなく水面の皺に寄せる
          v += (1 - Math.abs(f(x, y) * 2 - 1)) * amp[i]
        })
        h[y * N + x] = v
      }
    const data = new Uint8Array(N * N * 4)
    const s = 9
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        let nx = (h[y * N + ((x - 1 + N) % N)] - h[y * N + ((x + 1) % N)]) * s
        let ny = (h[((y - 1 + N) % N) * N + x] - h[((y + 1) % N) * N + x]) * s
        const len = Math.hypot(nx, ny, 1)
        nx /= len
        ny /= len
        const i = (y * N + x) * 4
        data[i] = (nx * 0.5 + 0.5) * 255
        data[i + 1] = (ny * 0.5 + 0.5) * 255
        data[i + 2] = (0.5 / len + 0.5) * 255
        data[i + 3] = 255
      }
    const t = new DataTexture(data, N, N, RGBAFormat, UnsignedByteType)
    t.wrapS = t.wrapT = RepeatWrapping
    t.generateMipmaps = true
    t.minFilter = LinearMipmapLinearFilter
    t.magFilter = LinearFilter
    t.anisotropy = 4
    t.needsUpdate = true
    return t
  })
}

/** 枝から垂れるサルオガセ（スパニッシュモス）。縦の筋 + 下へ向けて透ける */
export function mossTexture() {
  return memo('moss', () => {
    const r = rng(8)
    const { c, ctx } = canvas(128, 256)
    ctx.clearRect(0, 0, 128, 256)
    for (let i = 0; i < 120; i++) {
      const x = 8 + r() * 112
      const len = 60 + r() * 190
      const g = ctx.createLinearGradient(0, 0, 0, len)
      const v = 150 + r() * 80
      g.addColorStop(0, `rgba(${v},${v},${v * 0.86},1)`)
      g.addColorStop(0.75, `rgba(${v},${v},${v * 0.86},0.8)`)
      g.addColorStop(1, `rgba(${v},${v},${v * 0.86},0)`)
      ctx.strokeStyle = g
      ctx.lineWidth = 1 + r() * 2.2
      ctx.beginPath()
      ctx.moveTo(x, 0)
      ctx.bezierCurveTo(x + (r() - 0.5) * 14, len * 0.3, x + (r() - 0.5) * 18, len * 0.7, x + (r() - 0.5) * 10, len)
      ctx.stroke()
    }
    const t = finish(c, true)
    return t
  })
}

/** 遠景の木々のシルエット。上半分が実物、下半分が水面への映り込み */
export function treelineTexture() {
  return memo('treeline', () => {
    const W = 2048
    const H = 256
    const r = rng(21)
    const { c, ctx } = canvas(W, H)
    ctx.clearRect(0, 0, W, H)
    const mid = H / 2
    const drawTrees = (alpha: number) => {
      ctx.fillStyle = `rgba(255,255,255,${alpha})`
      ctx.fillRect(0, mid - 6, W, 6)
      for (let x = -20; x < W + 20; x += 6 + r() * 14) {
        const h = 21 + r()*47 + 11*Math.sin(x*.039)
        const top = mid-h
        ctx.fillRect(x-.6,top,1.2,h)
        for(let i=0;i<32;i++){
          const y=top+(i/32)*h*.89
          const dx=(r()-.5)*(4+28*(y-top)/h)
          ctx.beginPath()
          ctx.moveTo(x,y-4)
          ctx.lineTo(x+dx,y-5*r())
          ctx.lineTo(x,y+6)
          ctx.fill()
        }
      }
    }
    // 上（実物）
    drawTrees(1)
    // 下（映り込み）: 反転コピー
    ctx.save()
    ctx.globalAlpha = 0.55
    ctx.translate(0, H)
    ctx.scale(1, -1)
    ctx.drawImage(c, 0, 0, W, mid, 0, 0, W, mid)
    ctx.restore()
    const t = finish(c, true)
    t.wrapS = RepeatWrapping
    t.repeat.set(2, 1)
    return t
  })
}

/** ぼんやりした霧のかたまり（アルファ用） */
export function mistTexture() {
  return memo('mist', () => {
    const r = rng(17)
    const { c, ctx } = canvas(256)
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, 256, 256)
    for (let i = 0; i < 60; i++) {
      const x = r() * 256
      const y = r() * 256
      const rad = 20 + r() * 60
      for (const [dx, dy] of [
        [0, 0],
        [256, 0],
        [-256, 0],
        [0, 256],
        [0, -256],
      ]) {
        const g = ctx.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, rad)
        g.addColorStop(0, `rgba(255,255,255,${0.08 + r() * 0.1})`)
        g.addColorStop(1, 'rgba(255,255,255,0)')
        ctx.fillStyle = g
        ctx.fillRect(x + dx - rad, y + dy - rad, rad * 2, rad * 2)
      }
    }
    return finish(c, false, [1, 1])
  })
}

/** 光のにじみ（街灯のハロー） */
export function glowTexture() {
  return memo('glow', () => {
    const { c, ctx } = canvas(128)
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
    g.addColorStop(0, 'rgba(255,255,255,1)')
    g.addColorStop(0.2, 'rgba(255,255,255,0.45)')
    g.addColorStop(0.5, 'rgba(255,255,255,0.1)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 128, 128)
    return finish(c, false)
  })
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, rad: number) {
  ctx.beginPath()
  ctx.moveTo(x + rad, y)
  ctx.arcTo(x + w, y, x + w, y + h, rad)
  ctx.arcTo(x + w, y + h, x, y + h, rad)
  ctx.arcTo(x, y + h, x, y, rad)
  ctx.arcTo(x, y, x + w, y, rad)
  ctx.closePath()
}

function grime(ctx: CanvasRenderingContext2D, w: number, h: number, seed: number) {
  const r = rng(seed)
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = `rgba(${40 + r() * 40},${30 + r() * 30},${20 + r() * 20},${r() * 0.25})`
    ctx.fillRect(r() * w, r() * h, 1 + r() * 4, 1 + r() * 6)
  }
  // 下から上がった水の跡
  const g = ctx.createLinearGradient(0, h, 0, h * 0.55)
  g.addColorStop(0, 'rgba(50,40,25,0.55)')
  g.addColorStop(1, 'rgba(50,40,25,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, w, h)
}

/** 警戒標識「冠水注意」（ひし形・黄） */
export function floodSignTexture() {
  return memo('sign-flood', () => {
    const { c, ctx } = canvas(512)
    ctx.clearRect(0, 0, 512, 512)
    ctx.save()
    ctx.translate(256, 256)
    ctx.rotate(Math.PI / 4)
    roundRect(ctx, -176, -176, 352, 352, 22)
    ctx.fillStyle = '#f2c230'
    ctx.fill()
    ctx.lineWidth = 14
    ctx.strokeStyle = '#141414'
    roundRect(ctx, -160, -160, 320, 320, 16)
    ctx.stroke()
    ctx.restore()
    // 波のピクト
    ctx.strokeStyle = '#141414'
    ctx.lineWidth = 14
    ctx.lineCap = 'round'
    for (const y of [250, 296]) {
      ctx.beginPath()
      for (let x = 150; x <= 362; x += 4) {
        const yy = y + Math.sin((x - 150) / 18) * 10
        if (x === 150) ctx.moveTo(x, yy)
        else ctx.lineTo(x, yy)
      }
      ctx.stroke()
    }
    ctx.fillStyle = '#141414'
    ctx.font = `58px ${JP_FONT}`
    ctx.textAlign = 'center'
    ctx.fillText('冠水注意', 256, 200)
    grime(ctx, 512, 512, 3)
    // 汚れはひし形の板の上だけ。板の外の透明部分に半透明の帯が残らないよう切り抜く。
    ctx.save()
    ctx.globalCompositeOperation = 'destination-in'
    ctx.translate(256, 256)
    ctx.rotate(Math.PI / 4)
    roundRect(ctx, -176, -176, 352, 352, 22)
    ctx.fillStyle = '#000'
    ctx.fill()
    ctx.restore()
    return finish(c)
  })
}

/** 「この先 通行止め」（白地・赤枠の板） */
export function closedSignTexture() {
  return memo('sign-closed', () => {
    const { c, ctx } = canvas(512, 320)
    ctx.fillStyle = '#e9e6dc'
    ctx.fillRect(0, 0, 512, 320)
    ctx.lineWidth = 22
    ctx.strokeStyle = '#b3241d'
    ctx.strokeRect(14, 14, 484, 292)
    ctx.fillStyle = '#1a1a1a'
    ctx.textAlign = 'center'
    ctx.font = `54px ${JP_FONT}`
    ctx.fillText('この先', 256, 120)
    ctx.fillStyle = '#b3241d'
    ctx.font = `92px ${JP_FONT}`
    ctx.fillText('通行止め', 256, 238)
    grime(ctx, 512, 320, 9)
    return finish(c)
  })
}

/** バリケードの紅白しま */
export function stripeTexture() {
  return memo('stripe', () => {
    const { c, ctx } = canvas(256, 64)
    for (let i = -2; i < 10; i++) {
      ctx.fillStyle = i % 2 === 0 ? '#c22a20' : '#ece8de'
      ctx.beginPath()
      ctx.moveTo(i * 32, 64)
      ctx.lineTo(i * 32 + 32, 64)
      ctx.lineTo(i * 32 + 64, 0)
      ctx.lineTo(i * 32 + 32, 0)
      ctx.fill()
    }
    grime(ctx, 256, 64, 12)
    return finish(c)
  })
}

/** バス停の時刻表板（読めないほど色あせた） */
export function busStopTexture() {
  return memo('busstop', () => {
    const { c, ctx } = canvas(256, 384)
    ctx.fillStyle = '#d8d4c6'
    ctx.fillRect(0, 0, 256, 384)
    ctx.fillStyle = '#2d5d8a'
    ctx.fillRect(0, 0, 256, 92)
    ctx.fillStyle = '#f3f1ea'
    ctx.textAlign = 'center'
    ctx.font = `40px ${JP_FONT}`
    ctx.fillText('沼尻', 128, 62)
    ctx.fillStyle = '#333'
    ctx.font = `20px ${JP_FONT}`
    ctx.fillText('ぬまじり', 128, 122)
    const r = rng(4)
    for (let y = 150; y < 290; y += 22) {
      ctx.fillStyle = `rgba(40,40,40,${0.15 + r() * 0.3})`
      ctx.fillRect(30, y, 40, 10)
      ctx.fillRect(90 + r() * 10, y, 120 * r(), 10)
    }
    ctx.fillStyle='#563120'
    ctx.fillRect(8,303,240,72)
    ctx.fillStyle='#f4e7bc'
    ctx.font='25px '+JP_FONT
    ctx.fillText('予備ヘッドライト',128,335)
    ctx.font='19px '+JP_FONT
    ctx.fillText('この札に触れて着脱',128,360)
    grime(ctx, 256, 384, 6)
    return finish(c)
  })
}

/** トンネルの覆工コンクリート（継ぎ目・しみ・水の筋）。1 タイル = 周方向 4m × 奥行 10m */
export function tunnelTexture() {
  return memo('tunnel', () => {
    const r = rng(51)
    const { c, ctx } = canvas(512, 1024)
    ctx.fillStyle = '#8c8a83'
    ctx.fillRect(0, 0, 512, 1024)
    for (let i = 0; i < 16000; i++) {
      const v = 90 + r() * 90
      ctx.fillStyle = `rgba(${v},${v},${v * 0.96},${0.08 + r() * 0.12})`
      ctx.fillRect(r() * 512, r() * 1024, 1 + r() * 3, 1 + r() * 3)
    }
    // 黒いしみ
    for (let i = 0; i < 18; i++) {
      const x = r() * 512
      const y = r() * 1024
      const rad = 30 + r() * 120
      const g = ctx.createRadialGradient(x, y, 0, x, y, rad)
      g.addColorStop(0, `rgba(30,32,26,${0.25 + r() * 0.3})`)
      g.addColorStop(1, 'rgba(30,32,26,0)')
      ctx.fillStyle = g
      ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2)
    }
    // 覆工の継ぎ目（奥行 10m ごと）
    ctx.fillStyle = 'rgba(20,20,18,0.85)'
    ctx.fillRect(0, 0, 512, 5)
    const t = finish(c)
    t.wrapS = t.wrapT = RepeatWrapping
    return t
  })
}

/** 坑門の銘板「沼尻隧道」 */
export function plaqueTexture() {
  return memo('plaque', () => {
    const { c, ctx } = canvas(512, 160)
    ctx.fillStyle = '#4a4740'
    ctx.fillRect(0, 0, 512, 160)
    ctx.strokeStyle = '#2a2824'
    ctx.lineWidth = 10
    ctx.strokeRect(8, 8, 496, 144)
    ctx.fillStyle = '#c8c2b0'
    ctx.textAlign = 'center'
    ctx.font = `700 92px ${PLAQUE_FONT}`
    ctx.fillText('沼尻隧道', 256, 108)
    grime(ctx, 512, 160, 14)
    return finish(c)
  })
}

/** 崩落地点の看板 */
export function collapseSignTexture() {
  return memo('sign-collapse', () => {
    const { c, ctx } = canvas(512, 384)
    ctx.fillStyle = '#ece7da'
    ctx.fillRect(0, 0, 512, 384)
    ctx.fillStyle = '#b3241d'
    ctx.fillRect(0, 0, 512, 96)
    ctx.fillStyle = '#fff'
    ctx.textAlign = 'center'
    ctx.font = `64px ${JP_FONT}`
    ctx.fillText('危 険', 256, 72)
    ctx.fillStyle = '#1a1a1a'
    ctx.font = `62px ${JP_FONT}`
    ctx.fillText('トンネル崩落', 256, 180)
    ctx.font = `52px ${JP_FONT}`
    ctx.fillText('この先 通行止め', 256, 262)
    ctx.font = `26px ${JP_FONT}`
    ctx.fillStyle = '#444'
    ctx.fillText('沼尻町 建設課', 256, 340)
    grime(ctx, 512, 384, 19)
    return finish(c)
  })
}

/** 非常電話の表示 */
export function phoneSignTexture() {
  return memo('sign-phone', () => {
    const { c, ctx } = canvas(256, 128)
    ctx.fillStyle = '#c9c4b4'
    ctx.fillRect(0, 0, 256, 128)
    ctx.fillStyle = '#b02a20'
    ctx.textAlign = 'center'
    ctx.font = `46px ${JP_FONT}`
    ctx.fillText('非常電話', 128, 80)
    grime(ctx, 256, 128, 23)
    return finish(c)
  })
}

/** 赤い塗装鋼板。色あせ、はげて下の錆が出た部分、上からの錆の垂れ、細かい傷。1 タイル ≒ 0.8 m */
export function redPaintTexture() { return paintTexture('red-paint', '#9e1c16', 77) }
/** 白いガードレール塗装（同じ作り方で地色だけ変える） */
export function whitePaintTexture() { return paintTexture('white-paint', '#d9d6cc', 91) }
/** 無地の金属・樹脂部品に掛ける汚れ（ほぼ白地：頂点色や color に掛け算で乗る。色あせ・錆の点と垂れ・細かい傷・泥） */
export function weatheredMetalTexture() { return paintTexture('metal-grime', '#ebe9e3', 137, [196, 190, 178]) }

function paintTexture(key: string, base: string, seed: number, fade: [number, number, number] = base === '#9e1c16' ? [180, 70, 60] : [150, 148, 140]) {
  return memo(key, () => {
    const r = rng(seed)
    const { c, ctx } = canvas(512)
    ctx.fillStyle = base
    ctx.fillRect(0, 0, 512, 512)
    // 色あせのむら
    for (let i = 0; i < 40; i++) {
      const x = r() * 512, y = r() * 512, rad = 40 + r() * 120
      const g = ctx.createRadialGradient(x, y, 0, x, y, rad)
      g.addColorStop(0, `rgba(${fade[0] + r() * 40},${fade[1] + r() * 30},${fade[2] + r() * 20},${.12 + r() * .18})`)
      g.addColorStop(1, `rgba(${fade[0]},${fade[1]},${fade[2]},0)`)
      ctx.fillStyle = g
      ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2)
    }
    // 塗装のはげと錆
    for (let i = 0; i < (base === '#9e1c16' ? 90 : 35); i++) {
      const x = r() * 512, y = r() * 512, n = 5 + Math.floor(r() * 8), size = 3 + r() * 16
      ctx.fillStyle = `rgba(${90 + r() * 50},${45 + r() * 25},${25 + r() * 15},${.7 + r() * .3})`
      ctx.beginPath()
      for (let k = 0; k < n; k++) {
        const a = k / n * Math.PI * 2, d = size * (.5 + r() * .8)
        if (k === 0) ctx.moveTo(x + Math.cos(a) * d, y + Math.sin(a) * d)
        else ctx.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d)
      }
      ctx.fill()
      ctx.strokeStyle = 'rgba(205,170,150,.35)'
      ctx.lineWidth = 1
      ctx.stroke()
    }
    // 錆の垂れ
    for (let i = 0; i < 60; i++) {
      const x = r() * 512, y = r() * 512, len = 30 + r() * 160
      const g = ctx.createLinearGradient(0, y, 0, y + len)
      g.addColorStop(0, `rgba(110,52,24,${.35 + r() * .35})`)
      g.addColorStop(1, 'rgba(110,52,24,0)')
      ctx.fillStyle = g
      ctx.fillRect(x, y, 1 + r() * 3.5, len)
    }
    // 細かい傷
    for (let i = 0; i < 700; i++) {
      ctx.strokeStyle = r() < .5 ? `rgba(230,200,190,${r() * .25})` : `rgba(30,10,8,${r() * .3})`
      ctx.lineWidth = .6 + r()
      const x = r() * 512, y = r() * 512, a = r() * Math.PI, l = 2 + r() * 14
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); ctx.stroke()
    }
    grime(ctx, 512, 512, 31)
    const t = finish(c)
    t.wrapS = t.wrapT = RepeatWrapping
    return t
  })
}

/**
 * 道の一番奥、トンネルの壁に留めた使用素材のクレジット銘板。
 * 長く地下水にさらされた古いアルミ板：四隅のボルトから錆が垂れ、下縁から黒かびが這い上がり、
 * 天井からの滴りの筋が文字をかすめる。文字は読める濃さを保つ。
 */
export function creditsTexture() {
  return memo('end-credits', () => {
    const W = 1024, H = 683
    const { c, ctx } = canvas(W, H)
    const r = rng(661)
    ctx.fillStyle = '#a9aaa2'
    ctx.fillRect(0, 0, W, H)
    // 板金のむら
    for (let i = 0; i < 140; i++) {
      ctx.fillStyle = `rgba(${60 + r() * 40},${58 + r() * 34},${46 + r() * 30},${.03 + r() * .06})`
      ctx.beginPath(); ctx.ellipse(r() * W, r() * H, 20 + r() * 120, 10 + r() * 60, r() * 3, 0, 7); ctx.fill()
    }
    ctx.fillStyle = '#161513'
    ctx.textAlign = 'left'
    const lines: [number, string][] = [
      [40, 'CREDITS / 使用素材'],
      [25, 'Poly Haven  (CC0)  polyhaven.com'],
      [20, '  Dead Tree Trunk 02, Root Cluster 01 — Jenelle van Heerden, Rico Cilliers'],
      [20, '  Fern 02, Grass Medium 01, Nettle Plant, Forest Ground 04 — Rob Tuytel, Rico Cilliers'],
      [20, '  Jacaranda Tree — Rob Tuytel, Rico Cilliers      Muddy Tracks, Gravel Road — Amal Kumar'],
      [20, '  Shrub 02, Dry Branches Medium 01 — Rico Cilliers'],
      [20, '  Brown Mud 03, Brown Mud Leaves 01 — Rob Tuytel'],
      [20, '  Rock Moss Set 01 — Kless Gyzen      Mud Forest — eye-candy.xyz'],
      [25, 'Fonts  (SIL Open Font License 1.1, full text in OFL.txt)'],
      [20, '  Shippori Antique B1 (c) 2020, Shippori Mincho B1 (c) 2021 — FONTDASU'],
      [20, '  Dela Gothic One (c) 2020 — The Dela Gothic Project Authors (artakana)'],
      [25, 'Models'],
      [20, '  Flashlight — akiRAM (MIT)      Light truck, Maneki-neko, Jizo — Tripo AI'],
      [20, '  Other models, textures — generated / procedural'],
      [25, 'Sound effects / 効果音'],
      [20, '  Ambience, footsteps, collapse, creaks, etc. — Stable Audio 3 (Stability AI)'],
      [20, '  Cat, birds — procedural'],
      [25, 'World: MIST ROAD — akiRAM'],
    ]
    let y = 66
    for (const [size, text] of lines) {
      ctx.font = `${size}px ${JP_FONT}`
      if (size >= 25) y += size * .3
      ctx.fillText(text, 56, y)
      y += size * 1.32
    }
    // 四隅のボルトから垂れる錆
    for (const [bx, by] of [[34, 30], [W - 34, 30], [34, H - 30], [W - 34, H - 30]]) {
      for (let k = 0; k < 7; k++) {
        const x = bx + (r() - .5) * 18, len = (by < 100 ? 160 : 40) + r() * (by < 100 ? 360 : 60), w = 2 + r() * 7
        const g = ctx.createLinearGradient(0, by, 0, by + len)
        g.addColorStop(0, 'rgba(96,44,16,.78)'); g.addColorStop(.35, 'rgba(110,56,22,.42)'); g.addColorStop(1, 'rgba(110,60,25,0)')
        ctx.fillStyle = g
        ctx.beginPath(); ctx.moveTo(x - w / 2, by); ctx.lineTo(x + w / 2, by)
        ctx.lineTo(x + w * .2 + (r() - .5) * 8, by + len); ctx.lineTo(x - w * .2 + (r() - .5) * 8, by + len); ctx.fill()
      }
      const halo = ctx.createRadialGradient(bx, by, 0, bx, by, 34)
      halo.addColorStop(0, 'rgba(70,32,12,.85)'); halo.addColorStop(1, 'rgba(70,32,12,0)')
      ctx.fillStyle = halo; ctx.fillRect(bx - 40, by - 40, 80, 80)
    }
    // 天井からの滴りの筋（上から薄く、ところどころ濃い）
    for (let k = 0; k < 16; k++) {
      const x = r() * W, len = 120 + r() * 520, w = 3 + r() * 10
      const g = ctx.createLinearGradient(0, 0, 0, len)
      g.addColorStop(0, `rgba(40,36,26,${.25 + r() * .3})`); g.addColorStop(1, 'rgba(40,36,26,0)')
      ctx.fillStyle = g; ctx.fillRect(x, 0, w, len)
    }
    // 下縁と角から這い上がる黒かびと泥はね
    for (let i = 0; i < 900; i++) {
      const edge = r()
      const x = r() * W
      const yy = H - Math.pow(r(), 2.4) * (edge < .8 ? 95 : 520)
      const xx = edge < .8 ? x : (r() < .5 ? Math.pow(r(), 3) * 140 : W - Math.pow(r(), 3) * 140)
      ctx.fillStyle = `rgba(${14 + r() * 20},${16 + r() * 22},${10 + r() * 12},${.12 + r() * .3})`
      ctx.beginPath(); ctx.arc(xx, yy, 1.5 + r() * 9, 0, 7); ctx.fill()
    }
    // 縁の黒ずみ
    const v = ctx.createRadialGradient(W / 2, H * .45, H * .3, W / 2, H * .45, W * .62)
    v.addColorStop(0, 'rgba(20,18,14,0)'); v.addColorStop(1, 'rgba(20,18,14,.7)')
    ctx.fillStyle = v; ctx.fillRect(0, 0, W, H)
    grime(ctx, W, H, 53)
    return finish(c)
  })
}

/** 背後の「この先 道路決壊」看板（白地・赤枠） */
export function washoutSignTexture() {
  return memo('sign-washout', () => {
    const { c, ctx } = canvas(512, 340)
    ctx.fillStyle = '#e9e6dc'
    ctx.fillRect(0, 0, 512, 340)
    ctx.lineWidth = 20
    ctx.strokeStyle = '#b3241d'
    ctx.strokeRect(14, 14, 484, 312)
    ctx.fillStyle = '#1a1a1a'
    ctx.textAlign = 'center'
    ctx.font = `50px ${JP_FONT}`
    ctx.fillText('この先', 256, 96)
    ctx.fillStyle = '#b3241d'
    ctx.font = `100px ${JP_FONT}`
    ctx.fillText('道路決壊', 256, 210)
    ctx.fillStyle = '#1a1a1a'
    ctx.font = `36px ${JP_FONT}`
    ctx.fillText('通行できません', 256, 280)
    grime(ctx, 512, 340, 41)
    return finish(c)
  })
}

/** 雨ざらしの木材。灰色にあせた木目、節、黒ずんだ割れ、カビの染み。 */
export function weatheredWoodTexture() {
  return memo('wood-weathered', () => {
    const r = rng(613)
    const { c, ctx } = canvas(512)
    ctx.fillStyle = '#9a8d7a'
    ctx.fillRect(0, 0, 512, 512)
    // 木目（横方向の細い筋を、ゆらしながら何百本も）
    for (let i = 0; i < 420; i++) {
      const y0 = r() * 512, amp = 2 + r() * 6, ph = r() * 6, f = .006 + r() * .01
      const dark = r() < .55
      ctx.strokeStyle = dark ? `rgba(60,48,36,${.08 + r() * .22})` : `rgba(200,190,170,${.05 + r() * .12})`
      ctx.lineWidth = .6 + r() * 1.8
      ctx.beginPath()
      for (let x = -8; x <= 520; x += 8) {
        const y = y0 + Math.sin(x * f + ph) * amp
        if (x < 0) ctx.moveTo(x, y); else ctx.lineTo(x, y)
      }
      ctx.stroke()
    }
    // 節
    for (let i = 0; i < 5; i++) {
      const x = r() * 512, y = r() * 512, w = 8 + r() * 14
      for (let k = 6; k > 0; k--) {
        ctx.strokeStyle = `rgba(55,40,28,${.15 + k * .05})`
        ctx.lineWidth = 1.2
        ctx.beginPath(); ctx.ellipse(x, y, w * k / 4, w * k / 9, 0, 0, Math.PI * 2); ctx.stroke()
      }
      ctx.fillStyle = 'rgba(40,28,20,.8)'
      ctx.beginPath(); ctx.ellipse(x, y, w * .35, w * .2, 0, 0, Math.PI * 2); ctx.fill()
    }
    // 割れ
    for (let i = 0; i < 26; i++) {
      const x = r() * 512, y = r() * 512, len = 30 + r() * 140
      ctx.strokeStyle = `rgba(30,22,16,${.4 + r() * .4})`
      ctx.lineWidth = .8 + r() * 1.5
      ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x + len / 2, y + (r() - .5) * 6, x + len, y + (r() - .5) * 4); ctx.stroke()
    }
    // カビと黒ずみの染み
    for (let i = 0; i < 30; i++) {
      const x = r() * 512, y = r() * 512, rad = 20 + r() * 90
      const g = ctx.createRadialGradient(x, y, 0, x, y, rad)
      const green = r() < .4
      g.addColorStop(0, green ? `rgba(70,80,40,${.15 + r() * .2})` : `rgba(40,32,26,${.15 + r() * .25})`)
      g.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = g
      ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2)
    }
    grime(ctx, 512, 512, 23)
    const t = finish(c)
    t.wrapS = t.wrapT = RepeatWrapping
    return t
  })
}

let polePairCache: { map: CanvasTexture; bump: CanvasTexture } | null = null
/** 古いコンクリート電柱の色マップと凹凸マップ。u は周方向、v は高さ（0=根元 -0.4m、1=頂部 8.4m）。 */
function buildConcretePolePair() {
  if (polePairCache) return polePairCache
  const W = 512, H = 1024
    const r = rng(1717)
    const { c: bumpCanvas, ctx: bctx } = canvas(W, H)
    bctx.fillStyle = '#8e8b84'
    bctx.fillRect(0, 0, W, H)
    // 細かい骨材の粒
    for (let i = 0; i < 16000; i++) {
      bctx.fillStyle = r() < .5 ? `rgba(60,58,54,${r() * .25})` : `rgba(190,186,176,${r() * .2})`
      bctx.fillRect(r() * W, r() * H, 1 + r() * 2, 1 + r() * 1.5)
    }
    // 雨だれ（上から下へ）
    for (let i = 0; i < 110; i++) {
      const x = r() * W, y = r() * 700, len = 80 + r() * 400
      const g = bctx.createLinearGradient(0, H - y - len, 0, H - y)
      g.addColorStop(0, 'rgba(40,38,34,0)')
      g.addColorStop(.3, `rgba(40,38,34,${.1 + r() * .25})`)
      g.addColorStop(1, 'rgba(40,38,34,0)')
      bctx.fillStyle = g
      bctx.fillRect(x, H - y - len, 2 + r() * 7, len)
    }
    // 根元の泥はねと苔（下 20%）
    for (let i = 0; i < 800; i++) {
      const y = H - Math.pow(r(), 2.2) * 220
      bctx.fillStyle = r() < .6 ? `rgba(60,48,34,${.2 + r() * .4})` : `rgba(58,74,30,${.2 + r() * .4})`
      bctx.beginPath(); bctx.arc(r() * W, y, 1 + r() * 5, 0, Math.PI * 2); bctx.fill()
    }
    const gBase = bctx.createLinearGradient(0, 860, 0, H)
    gBase.addColorStop(0, 'rgba(45,40,30,0)')
    gBase.addColorStop(1, 'rgba(45,40,30,.75)')
    bctx.fillStyle = gBase
    bctx.fillRect(0, 860, W, 164)
    // はがれた貼り紙の跡（目の高さ）
    for (let i = 0; i < 3; i++) {
      const x = 120 + r() * 240, y = H - (140 + r() * 120) / 7.6 * 102.4 * .76
      bctx.fillStyle = `rgba(215,208,190,${.25 + r() * .2})`
      bctx.fillRect(x, y, 52 + r() * 60, 30 + r() * 40)
    }
    // 継ぎ目の帯
    for (const y of [180, 520]) {
      bctx.fillStyle = 'rgba(30,28,25,.35)'
      bctx.fillRect(0, y, W, 2)
    }
    grime(bctx, W, H, 71)

    // カラー用キャンバスへ複製し、凹凸マップを溝で荒らさずに足場ボルト根元の錆垂れを重ねる
    const { c, ctx } = canvas(W, H)
    ctx.drawImage(bumpCanvas, 0, 0)

    // 足場ボルト＆埋め込みナット穴（lampParts.ts / PowerLines.tsx と完全一致: y = 1.35 + i * 0.45）
    // LatheGeometry の UV: phi = (PI/2 - a) mod 2PI, u = phi / 2PI, v = (y + 0.4) / 8.8
    const rr = rng(9041)
    for (let i = 0; i < 14; i++) {
      const yWorld = 1.35 + i * .45
      const a = i % 2 ? .35 : Math.PI + .35
      const phi = ((Math.PI / 2 - a) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2)
      const cx = (phi / (Math.PI * 2)) * W
      const cy = (1 - (yWorld + .4) / 8.8) * H
      const hasBolt = yWorld >= 2.6
      const strength = hasBolt ? (.82 + rr() * .34) : (.48 + rr() * .22)
      // 垂れ長さ（1 m = 116.4 px）。ボルト部は 28〜68 cm、抜き穴は 15〜30 cm
      const mainLen = (hasBolt ? (34 + rr() * 46) : (18 + rr() * 18))

      // 1) コンクリート細孔へ広く滲んだ黄褐色の鉄錆染み（柔らかいベース）
      for (const ox of [-W, 0, W]) {
        const bx = cx + ox
        if (bx < -40 || bx > W + 40) continue
        const washW = (hasBolt ? 20 : 12) + rr() * 10
        const washG = ctx.createLinearGradient(bx, cy - 3, bx, cy + mainLen * 1.18)
        washG.addColorStop(0, `rgba(98,54,20,${(.40 * strength).toFixed(3)})`)
        washG.addColorStop(.26, `rgba(126,76,30,${(.34 * strength).toFixed(3)})`)
        washG.addColorStop(.68, `rgba(136,88,38,${(.16 * strength).toFixed(3)})`)
        washG.addColorStop(1, 'rgba(120,78,34,0)')
        ctx.fillStyle = washG
        ctx.beginPath()
        ctx.moveTo(bx - washW * .46, cy - 2)
        ctx.quadraticCurveTo(bx - washW * .64, cy + mainLen * .36, bx - washW * .22, cy + mainLen * 1.15)
        ctx.lineTo(bx + washW * .22, cy + mainLen * 1.15)
        ctx.quadraticCurveTo(bx + washW * .64, cy + mainLen * .36, bx + washW * .46, cy - 2)
        ctx.closePath()
        ctx.fill()

        // 2) ボルト座金・ナット穴直下の濃い茶褐色の酸化鉄リング＆溜まり
        const collarR = hasBolt ? 12.5 : 8.0
        const cg = ctx.createRadialGradient(bx, cy + 2, 1.5, bx, cy + 3, collarR)
        cg.addColorStop(0, `rgba(54,28,11,${(.84 * strength).toFixed(3)})`)
        cg.addColorStop(.52, `rgba(88,48,18,${(.60 * strength).toFixed(3)})`)
        cg.addColorStop(1, 'rgba(108,62,24,0)')
        ctx.fillStyle = cg
        ctx.beginPath()
        ctx.ellipse(bx, cy + 2.5, collarR * .96, collarR * 1.18, 0, 0, Math.PI * 2)
        ctx.fill()

        // 3) 座金下端から重力で垂れる複数本の黄褐色〜茶褐色の錆筋（血に見えない自然な鉄錆色）
        const drips = hasBolt ? (3 + Math.floor(rr() * 3)) : 2
        for (let k = 0; k < drips; k++) {
          const isCenter = k === 0
          const offX = isCenter ? (rr() - .5) * 4.0 : (rr() - .5) * (hasBolt ? 14 : 7)
          const dLen = mainLen * (isCenter ? (.88 + rr() * .25) : (.40 + rr() * .65))
          const w0 = isCenter ? (4.0 + rr() * 2.4) : (2.0 + rr() * 2.0)
          const steps = 12
          let px = bx + offX
          const drift = (rr() - .5) * 1.8
          for (let s = 0; s < steps; s++) {
            const t0 = s / steps, t1 = (s + 1) / steps
            const y0 = cy + 1 + t0 * dLen
            const y1 = cy + 1 + t1 * dLen
            const nx = px + (drift + (rr() - .5) * 1.6) * (1 / steps) * 2.4
            const fade = Math.pow(1 - t0, 1.2)
            const w = Math.max(.9, w0 * (1 - t0 * .52))
            const red = Math.round(76 + t0 * 54)
            const grn = Math.round(42 + t0 * 40)
            const blu = Math.round(16 + t0 * 18)
            ctx.strokeStyle = `rgba(${red},${grn},${blu},${(fade * (isCenter ? .68 : .48) * strength).toFixed(3)})`
            ctx.lineWidth = w
            ctx.lineCap = 'round'
            ctx.beginPath()
            ctx.moveTo(px, y0)
            ctx.lineTo(nx, y1)
            ctx.stroke()
            px = nx
          }
        }

        // 4) 座金周辺の微細な鉄錆斑点（近接時の多孔質コンクリートへの染み込み）
        const specks = hasBolt ? 20 : 8
        for (let s = 0; s < specks; s++) {
          const sx = bx + (rr() - .5) * (hasBolt ? 22 : 12)
          const sy = cy - 2 + Math.pow(rr(), 1.55) * (mainLen * .58)
          ctx.fillStyle = `rgba(${78 + Math.floor(rr() * 48)},${44 + Math.floor(rr() * 34)},${16 + Math.floor(rr() * 16)},${(.22 + rr() * .30) * strength})`
          ctx.beginPath()
          ctx.arc(sx, sy, .8 + rr() * 1.6, 0, Math.PI * 2)
          ctx.fill()
        }
      }
    }

    polePairCache = { map: finish(c), bump: finish(bumpCanvas) }
    return polePairCache
}

export function concretePoleTexture() { return buildConcretePolePair().map }
export function concretePoleBumpTexture() { return buildConcretePolePair().bump }

/** 電柱番号札（青地に白文字） */
export function poleTagTexture() {
  return memo('pole-tag', () => {
    const { c, ctx } = canvas(128, 256)
    ctx.fillStyle = '#1d4f8f'
    ctx.fillRect(0, 0, 128, 256)
    ctx.fillStyle = '#e8ecef'
    ctx.textAlign = 'center'
    ctx.font = `30px ${JP_FONT}`
    ctx.fillText('沼尻', 64, 50)
    ctx.font = `26px ${JP_FONT}`
    ctx.fillText('幹線', 64, 92)
    ctx.font = `56px ${JP_FONT}`
    ctx.fillText('27', 64, 170)
    ctx.font = `20px ${JP_FONT}`
    ctx.fillText('北電', 64, 226)
    grime(ctx, 128, 256, 5)
    return finish(c)
  })
}

/** 視線誘導標のレンズ。同心円のプリズム帯と、下側にたまった泥と煤 */
export function lensTexture() {
  return memo('lens', () => {
    const { c, ctx } = canvas(128, 128)
    const r = rng(733)
    ctx.fillStyle = '#e6e2d6'
    ctx.fillRect(0, 0, 128, 128)
    // CircleGeometry の UV は外接正方形。中心 64,64、半径 64
    for (let k = 0; k < 9; k++) {
      ctx.strokeStyle = k % 2 ? 'rgba(90,86,76,.22)' : 'rgba(255,255,250,.25)'
      ctx.lineWidth = 3
      ctx.beginPath(); ctx.arc(64, 64, 8 + k * 6.4, 0, Math.PI * 2); ctx.stroke()
    }
    // 縁の黒いパッキン
    ctx.strokeStyle = '#2a2824'; ctx.lineWidth = 5
    ctx.beginPath(); ctx.arc(64, 64, 61, 0, Math.PI * 2); ctx.stroke()
    // 下（v が小さい側 = 画像の下）に寄った泥の膜と垂れ
    const g = ctx.createLinearGradient(0, 128, 0, 40)
    g.addColorStop(0, 'rgba(58,48,34,.55)'); g.addColorStop(.3, 'rgba(70,60,44,.12)'); g.addColorStop(1, 'rgba(70,60,44,0)')
    ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128)
    for (let i = 0; i < 26; i++) {
      ctx.fillStyle = `rgba(${40 + r() * 30},${34 + r() * 20},${26 + r() * 10},${.15 + r() * .3})`
      const x = r() * 128, y = r() * 128
      ctx.beginPath(); ctx.ellipse(x, y, 1 + r() * 4, 1 + r() * 3, r() * 3, 0, Math.PI * 2); ctx.fill()
    }
    for (let i = 0; i < 7; i++) {
      const x = 20 + r() * 88
      ctx.fillStyle = 'rgba(55,46,34,.35)'
      ctx.fillRect(x, 0, 1.5 + r() * 2, 30 + r() * 60)
    }
    return finish(c)
  })
}

/** 電柱の根元に巻く反射シート（黄と黒の 45° 斜めじま）。u が周方向 1 周、v が高さ 1.2 m */
export function hazardSleeveTexture() {
  return memo('hazard-sleeve', () => {
    const { c, ctx } = canvas(512, 512)
    ctx.fillStyle = '#d8b21c'
    ctx.fillRect(0, 0, 512, 512)
    // 周長 ≒ 0.68 m、高さ 1.2 m。縞幅 10 cm を 45° に見せる
    const sx = 512 / .68, sy = 512 / 1.2
    ctx.fillStyle = '#1c1a17'
    for (let k = -20; k < 20; k++) {
      const o = k * .17
      ctx.beginPath()
      ctx.moveTo(o * sx, 512); ctx.lineTo((o + .085) * sx, 512)
      ctx.lineTo((o + .085 + 1.2) * sx, 512 - 1.2 * sy); ctx.lineTo((o + 1.2) * sx, 512 - 1.2 * sy)
      ctx.fill()
    }
    // 下ほど泥はね、縁のめくれ
    const g = ctx.createLinearGradient(0, 512, 0, 300)
    g.addColorStop(0, 'rgba(52,42,30,.8)'); g.addColorStop(1, 'rgba(52,42,30,0)')
    ctx.fillStyle = g; ctx.fillRect(0, 300, 512, 212)
    grime(ctx, 512, 512, 57)
    return finish(c)
  })
}

/** 地平線の霧の帯（縦方向のグラデーション。下 1/8 が水面の高さ） */
export function mistBandTexture() {
  return memo('mist-band', () => {
    const { c, ctx } = canvas(64, 256)
    const g = ctx.createLinearGradient(0, 256, 0, 0)
    g.addColorStop(0, 'rgba(255,255,255,.0)')
    g.addColorStop(.06, 'rgba(255,255,255,.78)')
    g.addColorStop(.2, 'rgba(255,255,255,.92)')
    g.addColorStop(.45, 'rgba(255,255,255,.45)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 64, 256)
    return finish(c)
  })
}

/** 遠景の木のシルエット（柳と雑木）。白で描いて material の色で暗くする */
export function treeCardTexture() {
  return memo('tree-card', () => {
    const W = 256, H = 512
    const r = rng(613)
    const { c, ctx } = canvas(W, H)
    ctx.clearRect(0, 0, W, H)
    ctx.fillStyle = '#fff'
    ctx.strokeStyle = '#fff'
    // 幹と主枝
    ctx.lineCap = 'round'
    const trunk = (x: number, y: number, a: number, len: number, w: number, depth: number) => {
      const x2 = x + Math.sin(a) * len, y2 = y - Math.cos(a) * len
      ctx.lineWidth = w
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x2, y2); ctx.stroke()
      if (depth > 0) for (let k = 0; k < 2; k++) trunk(x2, y2, a + (r() - .5) * 1.1, len * (.62 + r() * .2), w * .62, depth - 1)
      else {
        // 枝先の葉むら：大小の楕円を重ね、柳らしく下へ垂れる筋を足す
        for (let k = 0; k < 7; k++) {
          ctx.beginPath(); ctx.ellipse(x2 + (r() - .5) * 40, y2 + (r() - .3) * 30, 14 + r() * 22, 10 + r() * 16, r() * 3, 0, Math.PI * 2); ctx.fill()
        }
        ctx.lineWidth = 1.4
        for (let k = 0; k < 9; k++) {
          const sx = x2 + (r() - .5) * 60, sy = y2 + r() * 10
          ctx.beginPath(); ctx.moveTo(sx, sy); ctx.quadraticCurveTo(sx + (r() - .5) * 10, sy + 40, sx + (r() - .5) * 14, sy + 60 + r() * 80); ctx.stroke()
        }
      }
    }
    trunk(W / 2, H, (r() - .5) * .15, 150, 12, 3)
    // 根元は水面に溶けるよう下 6% をぼかす
    ctx.globalCompositeOperation = 'destination-out'
    const g = ctx.createLinearGradient(0, H, 0, H * .9)
    g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = g; ctx.fillRect(0, H * .9, W, H * .1)
    return finish(c)
  })
}

/**
 * 坑門・翼壁の切石積み（布積み）。1 枚で 4 m 四方：石は幅 1 m 前後 × 高さ 0.44 m を目地 2 cm で半枚ずらし。
 * 石ごとの色むら、のみ跡の細かい凹凸、目地の苔、笠石の下から垂れた雨だれと白華（エフロレッセンス）。
 * アルファに高さ（バンプ用）を入れず、別に返す。
 */
let masonryCache: { map: CanvasTexture; bump: CanvasTexture; height: HTMLCanvasElement } | null = null
export function masonryTextures() {
  if (masonryCache) return masonryCache
  const N = 1024, M = 4 // m
  const px = N / M
  const color = document.createElement('canvas'), height = document.createElement('canvas')
  color.width = color.height = height.width = height.height = N
  const g = color.getContext('2d')!, h = height.getContext('2d')!
  const r = rng(6203)
  g.fillStyle = '#4c4a44'; g.fillRect(0, 0, N, N)
  h.fillStyle = '#202020'; h.fillRect(0, 0, N, N)
  const rows = 9, rowH = N / rows, joint = .022 * px
  // 横に繋がるようタイルの端を越えて描き、同じものを ±N にも描く
  const stone = (x: number, y: number, w: number, hh: number) => {
    const tone = 120 + r() * 50, warm = r() * 14 - 4
    const col = `rgb(${tone + warm},${tone + warm * .5},${tone - 6})`
    const shade = 140 + r() * 60
    const shifts: [number, number][] = []
    for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) {
      if (x + ox + w < 0 || x + ox > N || y + oy + hh < 0 || y + oy > N) continue
      shifts.push([ox, oy])
      g.fillStyle = col
      g.beginPath(); g.roundRect(x + ox + joint / 2, y + oy + joint / 2, w - joint, hh - joint, 6); g.fill()
      h.fillStyle = `rgb(${shade},${shade},${shade})`
      h.beginPath(); h.roundRect(x + ox + joint / 2, y + oy + joint / 2, w - joint, hh - joint, 10); h.fill()
    }
    // のみ跡と欠け
    for (let k = 0; k < 120; k++) {
      const sx = x + joint + r() * (w - 2 * joint), sy = y + joint + r() * (hh - 2 * joint)
      const v = r() < .5 ? -1 : 1
      const ga = .05 + r() * .06, rw = 2 + r() * 6, rh = 1 + r() * 3
      const gCol = `rgba(${v > 0 ? '255,250,235' : '20,18,14'},${ga})`
      const hCol = `rgba(${v > 0 ? '255,255,255' : '0,0,0'},.12)`
      for (const [ox, oy] of shifts) {
        g.fillStyle = gCol
        g.fillRect(sx + ox, sy + oy, rw, rh)
        h.fillStyle = hCol
        h.fillRect(sx + ox, sy + oy, rw, rh)
      }
    }
  }
  for (let row = 0; row < rows; row++) {
    let x = (row % 2) * px * .5 + r() * px * .15
    const y = row * rowH
    const end = x + N
    while (x < end - 1) {
      const w = Math.min(px * (.75 + r() * .5), end - x)
      stone(x, y, w, rowH)
      x += w
    }
  }
  // 目地の苔（下の段ほど多い）と、上から垂れた雨だれ・白華
  for (let k = 0; k < 900; k++) {
    const y = Math.floor(r() * rows) * rowH, x = r() * N
    g.fillStyle = `rgba(${40 + r() * 20},${58 + r() * 25},${30},${.25 + r() * .35})`
    g.beginPath(); g.ellipse(x, y + (r() - .5) * 4, 4 + r() * 16, 2 + r() * 4, 0, 0, Math.PI * 2); g.fill()
  }
  for (let k = 0; k < 70; k++) {
    const x = r() * N, y0 = r() * N, len = 60 + r() * 380, w = 3 + r() * 12
    const white = r() < .35
    const grad = g.createLinearGradient(0, y0, 0, y0 + len)
    grad.addColorStop(0, white ? 'rgba(220,216,200,.32)' : 'rgba(25,22,18,.4)')
    grad.addColorStop(1, 'rgba(0,0,0,0)')
    g.fillStyle = grad
    for (const ox of [-N, 0, N]) g.fillRect(x + ox, y0, w, len)
    if (y0 + len > N) for (const ox of [-N, 0, N]) g.fillRect(x + ox, y0 - N, w, len)
  }
  const map = new CanvasTexture(color), bump = new CanvasTexture(height)
  map.colorSpace = SRGBColorSpace
  for (const t of [map, bump]) { t.wrapS = t.wrapT = RepeatWrapping; t.repeat.set(1 / M, 1 / M); t.anisotropy = 8 }
  masonryCache = { map, bump, height }
  return masonryCache
}

/** 切石積みの高さ（0〜1）を、角が丸く面取りされるようにぼかして返す（坑門の実ポリゴン凹凸用）。1 辺 size 画素が metres m */
export function masonryHeight() {
  const { height } = masonryTextures()
  const size = 256, c = document.createElement('canvas')
  c.width = c.height = size
  const g = c.getContext('2d', { willReadFrequently: true })!
  g.filter = 'blur(1.2px)'
  // 端をまたいでもぼけが続くよう 3x3 に並べて描く
  for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) g.drawImage(height, ox, oy, size, size)
  const px = g.getImageData(0, 0, size, size).data
  const data = new Float32Array(size * size)
  for (let i = 0; i < data.length; i++) data[i] = px[i * 4] / 255
  return { data, size, metres: 4 }
}

/** ポリゴン造形した切石（迫石・要石・帯石・ピラスター）用の、目地線なし石肌＋ノミ跡＋雨だれ・苔テクスチャ */
export function dressedStoneTextures(): { map: CanvasTexture; bump: CanvasTexture } {
  const N = 512
  const color = document.createElement('canvas'), height = document.createElement('canvas')
  color.width = color.height = height.width = height.height = N
  const g = color.getContext('2d')!, h = height.getContext('2d')!
  const r = rng(6419)
  // ベース：安山岩・花崗岩の乾いた灰褐
  g.fillStyle = '#8b887b'; g.fillRect(0, 0, N, N)
  h.fillStyle = '#808080'; h.fillRect(0, 0, N, N)
  // 石面の大きな濃淡・風化むら（タイル連続）
  for (let k = 0; k < 180; k++) {
    const x = r() * N, y = r() * N, rad = 18 + r() * 58
    const dark = r() < 0.55
    const col = dark ? `rgba(42,39,33,${.07 + r() * .11})` : `rgba(182,177,162,${.06 + r() * .09})`
    const hcol = dark ? `rgba(30,30,30,${.10 + r() * .14})` : `rgba(225,225,225,${.08 + r() * .12})`
    for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) {
      if (x + ox + rad < 0 || x + ox - rad > N || y + oy + rad < 0 || y + oy - rad > N) continue
      g.fillStyle = col; g.beginPath(); g.arc(x + ox, y + oy, rad, 0, Math.PI * 2); g.fill()
      h.fillStyle = hcol; h.beginPath(); h.arc(x + ox, y + oy, rad, 0, Math.PI * 2); h.fill()
    }
  }
  // びっしり入ったノミ跡（小叩き・びしゃん仕上げ）と石粒のざらつき
  for (let k = 0; k < 4200; k++) {
    const x = r() * N, y = r() * N, w = 2 + r() * 7, hh = 1 + r() * 3.2
    const bright = r() < 0.48
    g.fillStyle = bright ? `rgba(235,230,215,${.08 + r() * .10})` : `rgba(22,20,16,${.09 + r() * .13})`
    g.fillRect(x, y, w, hh)
    h.fillStyle = bright ? `rgba(255,255,255,${.14 + r() * .16})` : `rgba(0,0,0,${.16 + r() * .18})`
    h.fillRect(x, y, w, hh)
  }
  // 細かい鉱物粒・ピット（穴っぽくならない程度の微細斑点）
  for (let k = 0; k < 2200; k++) {
    const x = r() * N, y = r() * N, s = 1 + r() * 2.2
    const d = r() < 0.6
    g.fillStyle = d ? 'rgba(28,26,22,.16)' : 'rgba(200,196,184,.12)'
    g.fillRect(x, y, s, s)
    h.fillStyle = d ? 'rgba(15,15,15,.22)' : 'rgba(240,240,240,.18)'
    h.fillRect(x, y, s, s)
  }
  // 縦の雨だれと白華（エフロレッセンス）
  for (let k = 0; k < 42; k++) {
    const x = r() * N, y0 = r() * N, len = 40 + r() * 220, w = 2 + r() * 8
    const white = r() < 0.3
    const grad = g.createLinearGradient(0, y0, 0, y0 + len)
    grad.addColorStop(0, white ? 'rgba(215,210,196,.24)' : 'rgba(26,24,18,.32)')
    grad.addColorStop(1, 'rgba(0,0,0,0)')
    g.fillStyle = grad
    g.fillRect(x, y0, w, len)
    if (y0 + len > N) g.fillRect(x, y0 - N, w, len)
  }
  // わずかな苔のしみ
  for (let k = 0; k < 95; k++) {
    const x = r() * N, y = r() * N, rx = 4 + r() * 14, ry = 3 + r() * 9
    g.fillStyle = `rgba(${42 + r() * 18},${58 + r() * 22},${30},${.14 + r() * .18})`
    g.beginPath(); g.ellipse(x, y, rx, ry, r() * Math.PI, 0, Math.PI * 2); g.fill()
  }
  const map = new CanvasTexture(color), bump = new CanvasTexture(height)
  map.colorSpace = SRGBColorSpace
  for (const t of [map, bump]) { t.wrapS = t.wrapT = RepeatWrapping; t.anisotropy = 8 }
  return { map, bump }
}

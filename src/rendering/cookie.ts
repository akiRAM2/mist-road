import { CanvasTexture, SRGBColorSpace } from 'three'

let cached: CanvasTexture | null = null

/**
 * 懐中電灯の配光（ライトクッキー）を Canvas で生成する。
 * 中心のホットスポット + 外周の減衰 + リフレクタ由来のリング状ムラ。
 * 外部画像に依存しないので、どのデバイスでも同じ見た目になる。
 */
export function getLightCookie(): CanvasTexture {
  if (cached) return cached

  const size = 512
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('2D context unavailable')

  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, size, size)

  const cx = size * 0.5
  const cy = size * 0.5

  // 外周の広がり
  const spill = ctx.createRadialGradient(cx, cy, 0, cx, cy, size * 0.5)
  spill.addColorStop(0, 'rgba(255,255,255,0.59)')
  spill.addColorStop(0.12, 'rgba(255,255,255,0.6)')
  spill.addColorStop(0.28, 'rgba(250,248,240,0.44)')
  spill.addColorStop(0.46, 'rgba(238,232,212,0.52)')
  spill.addColorStop(0.68, 'rgba(228,220,201,0.36)')
  spill.addColorStop(0.88, 'rgba(189,185,166,0.13)')
  spill.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = spill
  ctx.fillRect(0, 0, size, size)

  ctx.globalCompositeOperation = 'lighter'

  // 中心のホットスポット（少しだけ偏心させる）
  const hotX = cx - size * 0.015
  const hotY = cy + size * 0.012
  const hot = ctx.createRadialGradient(hotX, hotY, 0, hotX, hotY, size * 0.21)
  hot.addColorStop(0, 'rgba(255,255,252,1)')
  hot.addColorStop(0.4, 'rgba(255,255,248,0.5)')
  hot.addColorStop(0.75, 'rgba(255,255,240,0.1)')
  hot.addColorStop(1, 'rgba(255,255,240,0)')
  ctx.fillStyle = hot
  ctx.fillRect(0, 0, size, size)

  // リフレクタの段差でできる淡いリング
  for (const r of [0.3, 0.36, 0.41]) {
    const ring = ctx.createRadialGradient(cx, cy, size * (r - 0.012), cx, cy, size * (r + 0.012))
    ring.addColorStop(0, 'rgba(255,255,255,0)')
    ring.addColorStop(0.5, 'rgba(255,255,255,0.05)')
    ring.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = ring
    ctx.fillRect(0, 0, size, size)
  }

  ctx.globalCompositeOperation = 'source-over'

  // レンズのホコリ・汚れ
  for (let i = 0; i < 34; i++) {
    const a = Math.random() * Math.PI * 2
    const d = Math.sqrt(Math.random()) * size * 0.38
    const r = 0.5 + Math.random() * 1.8
    ctx.fillStyle = `rgba(0,0,0,${0.02 + Math.random() * 0.025})`
    ctx.beginPath()
    ctx.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d, r, 0, Math.PI * 2)
    ctx.fill()
  }

  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.needsUpdate = true
  cached = texture
  return texture
}

import { BufferGeometry, CanvasTexture, DoubleSide, Float32BufferAttribute, MeshStandardMaterial, SRGBColorSpace, Vector3 } from 'three'
import { TUNNEL_HALF, WALL_TOP, frameAt, rng } from '../shared/constants'
import { clipToWater } from '../rendering/materials'

/**
 * トンネルの奥の壁一面に付いた黒い手形。
 * 奥へ進むほど数が増え、高い所・天井近くにも、引きずった跡や重なった跡が混じる。
 * 手形は Canvas で 4 種を描いた 1 枚のアトラスから切り出し、全部を 1 つのメッシュにまとめて 1 回で描く。
 */

const CELLS = 4 // 2x2

function handTexture() {
  const size = 1024, half = size / 2
  const c = document.createElement('canvas')
  c.width = c.height = size
  const ctx = c.getContext('2d')!
  const r = rng(6131)
  ctx.clearRect(0, 0, size, size)

  const blob = (x: number, y: number, rx: number, ry: number, a: number, alpha: number) => {
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(a)
    ctx.scale(rx, ry)
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
    g.addColorStop(0, `rgba(0,0,0,${alpha})`)
    g.addColorStop(.72, `rgba(0,0,0,${alpha * .92})`)
    g.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(0, 0, 1, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }
  // 指: 付け根から先へ小さな楕円を並べて描く（関節でわずかに途切れる）
  const finger = (x0: number, y0: number, len: number, w: number, a: number, alpha: number) => {
    const n = 9
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1)
      const gap = (Math.abs(t - .45) < .05 || Math.abs(t - .75) < .04) ? .55 : 1
      blob(x0 + Math.sin(a) * len * t, y0 - Math.cos(a) * len * t, w * (1 - .18 * t), w * .9, a, alpha * gap * (.75 + .25 * r()))
    }
  }

  for (let k = 0; k < CELLS; k++) {
    const ox = (k % 2) * half, oy = Math.floor(k / 2) * half
    ctx.save()
    ctx.beginPath()
    ctx.rect(ox, oy, half, half)
    ctx.clip()
    const cx = ox + half * .5, cy = oy + half * .62
    const s = half / 512
    const alpha = .9
    // 手のひら
    blob(cx, cy, 92 * s, 108 * s, 0, alpha)
    blob(cx - 40 * s, cy + 44 * s, 52 * s, 62 * s, .3, alpha * .9) // 母指球
    blob(cx + 44 * s, cy + 40 * s, 46 * s, 66 * s, -.2, alpha * .85) // 小指球
    // 指（親指・人差し指・中指・薬指・小指）
    const spread = k === 2 ? 1.5 : 1
    finger(cx - 90 * s, cy + 10 * s, 120 * s, 26 * s, -1.0 * spread, alpha)
    finger(cx - 54 * s, cy - 88 * s, 175 * s, 22 * s, -.22 * spread, alpha)
    finger(cx - 12 * s, cy - 100 * s, 195 * s, 22 * s, -.04 * spread, alpha)
    finger(cx + 30 * s, cy - 92 * s, 180 * s, 21 * s, .12 * spread, alpha)
    finger(cx + 66 * s, cy - 70 * s, 135 * s, 19 * s, .32 * spread, alpha)
    if (k === 1 || k === 3) {
      // 下へ引きずった跡：手のひらと指先から垂れる筋
      const drag = k === 3 ? 230 : 140
      for (let j = 0; j < 14; j++) {
        const x = cx - 80 * s + r() * 160 * s
        const len = (drag * (.4 + r() * .6)) * s
        const g = ctx.createLinearGradient(0, cy, 0, cy + len)
        g.addColorStop(0, 'rgba(0,0,0,.75)')
        g.addColorStop(1, 'rgba(0,0,0,0)')
        ctx.fillStyle = g
        ctx.fillRect(x, cy, (4 + r() * 10) * s, len)
      }
    }
    // にじみと、乾いて欠けたところ
    ctx.globalCompositeOperation = 'destination-out'
    for (let j = 0; j < 260; j++) {
      ctx.fillStyle = `rgba(0,0,0,${.2 + r() * .5})`
      const rr = (1 + r() ** 3 * 9) * s
      ctx.beginPath()
      ctx.arc(ox + r() * half, oy + r() * half, rr, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.globalCompositeOperation = 'source-over'
    ctx.restore()
  }
  const t = new CanvasTexture(c)
  t.colorSpace = SRGBColorSpace
  t.anisotropy = 4
  return t
}

/** 壁の断面（道路座標の lat, y）と、その点での壁の内向き法線（lat, y 成分） */
function wallPoint(side: number, h: number): { lat: number; y: number; nl: number; ny: number } {
  if (h <= WALL_TOP) return { lat: side * (TUNNEL_HALF - .012), y: h, nl: -side, ny: 0 }
  // アーチ部分：h はアーチに沿った長さとして扱う
  const a = Math.min(1.25, (h - WALL_TOP) / TUNNEL_HALF)
  const lat = side * Math.cos(a) * (TUNNEL_HALF - .012), y = WALL_TOP + Math.sin(a) * (TUNNEL_HALF - .012)
  return { lat, y, nl: -side * Math.cos(a), ny: -Math.sin(a) }
}

export const HANDS_S = 107

export function buildHandprints(count: number) {
  const r = rng(2718)
  const pos: number[] = [], uv: number[] = [], nor: number[] = [], idx: number[] = []
  // 2 回目の曲がり角（左へ曲がる区間の頂点 s≈107）に、奥行 5 m だけまとめて付ける
  const start = HANDS_S - 2.5, end = HANDS_S + 2.5
  const up = new Vector3(), right = new Vector3(), n = new Vector3(), c = new Vector3()
  let placed = 0
  for (let i = 0; i < count * 3 && placed < count; i++) {
    // 中ほどが一番濃く、前後は薄れていく
    const t = (r() + r() + r()) / 3
    const s = start + (end - start) * t
    const side = r() < .5 ? -1 : 1
    // 大半は手を突く高さ、一部は届くはずのない高さ・天井へ
    const h = r() < .78 ? .5 + r() * 1.5 : 2.1 + r() * 2.2
    const w = wallPoint(side, h)
    const f = frameAt(s)
    c.set(f.x + f.rx * w.lat, w.y, f.z + f.rz * w.lat)
    n.set(f.rx * w.nl, w.ny, f.rz * w.nl).normalize()
    // 壁面内の「上」方向。手の向きは少しずつ傾け、ときどき横向きや逆さにする
    const tangent = new Vector3(f.tx, 0, f.tz)
    const wallUp = new Vector3().crossVectors(n, tangent).normalize()
    if (wallUp.y < 0 && h <= WALL_TOP) wallUp.negate()
    const tilt = (r() - .5) * .9 + (r() < .12 ? Math.PI : 0) + (r() < .1 ? Math.PI / 2 * side : 0)
    up.copy(wallUp).multiplyScalar(Math.cos(tilt)).addScaledVector(tangent, Math.sin(tilt))
    right.crossVectors(up, n).normalize()
    const size = .27 + r() * .07
    const cell = r() < .7 ? Math.floor(r() * 2) * 2 : 1 + Math.floor(r() * 2) * 2
    const u0 = (cell % 2) * .5, v0 = 1 - (Math.floor(cell / 2) + 1) * .5
    const flip = r() < .5 ? -1 : 1 // 左手・右手
    const base = pos.length / 3
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const p = c.clone().addScaledVector(right, a * size * .5 * flip).addScaledVector(up, b * size * .5).addScaledVector(n, .004 + placed * 1e-6)
      pos.push(p.x, p.y, p.z)
      nor.push(n.x, n.y, n.z)
      uv.push(u0 + (a + 1) * .25, v0 + (b + 1) * .25)
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
    placed++
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new Float32BufferAttribute(nor, 3))
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  g.setIndex(idx)
  g.computeBoundingSphere()
  const material = clipToWater(new MeshStandardMaterial({
    map: handTexture(), color: '#151009', roughness: .62, metalness: 0,
    transparent: true, depthWrite: false, side: DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  }), 1, 't-hands')
  return { geometry: g, material }
}

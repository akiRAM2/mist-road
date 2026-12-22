import { BufferGeometry, Float32BufferAttribute, type Shape } from 'three'
import { masonryHeight } from '../rendering/textures'

/**
 * 坑門の正面（切石積み）を、石ごとの出っ張りと目地の凹みを実ポリゴンで持つ格子にする。
 * 石の面は前へ最大 4.5 cm 出て、目地は 1.5 cm 奥へ下がる。石の角はぼかした高さで丸く面取りされる。
 * 正面の形（shape）の内側で、開口（holes）の外側の格子だけを残す。uv は ExtrudeGeometry と同じ（x, y）。
 */
export function portalReliefGeometry(shape: Shape, front: number, step: number): BufferGeometry {
  const { data, size, metres } = masonryHeight()
  const outer = shape.getPoints(1), holes = shape.holes.map(h => h.getPoints(1))
  const inside = (pts: { x: number; y: number }[], x: number, y: number) => {
    let c = false
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i], b = pts[j]
      if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) c = !c
    }
    return c
  }
  const sample = (x: number, y: number) => {
    const u = ((x / metres) % 1 + 1) % 1, v = 1 - ((y / metres) % 1 + 1) % 1
    const fx = u * size, fy = v * size
    const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0
    const at = (px: number, py: number) => data[((py % size + size) % size) * size + ((px % size + size) % size)]
    return (at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) + (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty
  }
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const p of outer) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y) }
  const nx = Math.ceil((maxX - minX) / step), ny = Math.ceil((maxY - minY) / step)
  const pos: number[] = [], uv: number[] = [], index: number[] = []
  const id = new Int32Array((nx + 1) * (ny + 1)).fill(-1)
  const keep = (x: number, y: number) => inside(outer, x, y) && !holes.some(h => inside(h, x, y))
  // 縁でも面が欠けないよう、セルの中心が内側ならその 4 隅を使う（縁は元の押し出し形状の側面に隠れる）
  const cellIn = new Uint8Array(nx * ny)
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) cellIn[j * nx + i] = keep(minX + (i + .5) * step, minY + (j + .5) * step) ? 1 : 0
  const vert = (i: number, j: number) => {
    const k = j * (nx + 1) + i
    if (id[k] >= 0) return id[k]
    const x = Math.min(maxX, minX + i * step), y = Math.min(maxY, minY + j * step)
    const h = sample(x, y)
    // 高さ 0.13（目地）〜 0.75（石の面）を -1.5 cm 〜 +4.5 cm に
    const d = -.022 + .075 * Math.min(1, Math.max(0, (h - .13) / .62))
    id[k] = pos.length / 3
    pos.push(x, y, front + d)
    uv.push(x, y)
    return id[k]
  }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (!cellIn[j * nx + i]) continue
    const a = vert(i, j), b = vert(i + 1, j), c = vert(i + 1, j + 1), d = vert(i, j + 1)
    index.push(a, b, c, a, c, d)
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  g.setIndex(index)
  g.computeVertexNormals()
  return g
}

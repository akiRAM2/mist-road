import { useMemo } from 'react'
import { BufferGeometry, CanvasTexture, Float32BufferAttribute, MeshStandardMaterial, SRGBColorSpace } from 'three'
import { ROAD_HALF, bankHeight, rng, roadHeight, toWorld } from '../shared/constants'
import { clipToWater } from '../rendering/materials'
import { compact } from '../shared/quality'

/**
 * 地面のデカール。土のテクスチャの繰り返しを、1 枚ずつ形の違う上塗りで断ち切る：
 * 0 湿って黒ずんだ泥の染み、1 折れた小枝の散らばり、2 薄い苔と草の芽、3 掘り返された砂利と小石
 */
function decalAtlas() {
  const S = 512, c = document.createElement('canvas')
  c.width = c.height = S * 2
  const g = c.getContext('2d')!
  const r = rng(30311)
  const cell = (q: number, draw: (cx: number, cy: number) => void) => {
    g.save()
    const ox = (q % 2) * S, oy = Math.floor(q / 2) * S
    g.beginPath(); g.rect(ox, oy, S, S); g.clip()
    draw(ox + S / 2, oy + S / 2)
    // 外周は必ず透明に（四角い縁を出さない）
    g.globalCompositeOperation = 'destination-in'
    const f = g.createRadialGradient(ox + S / 2, oy + S / 2, S * .18, ox + S / 2, oy + S / 2, S * .49)
    f.addColorStop(0, 'rgba(0,0,0,1)'); f.addColorStop(1, 'rgba(0,0,0,0)')
    g.fillStyle = f; g.fillRect(ox, oy, S, S)
    g.restore()
  }
  const blob = (x: number, y: number, rad: number, col: string) => {
    const gr = g.createRadialGradient(x, y, 0, x, y, rad)
    gr.addColorStop(0, col); gr.addColorStop(1, 'rgba(0,0,0,0)')
    g.fillStyle = gr
    g.beginPath(); g.ellipse(x, y, rad, rad * (.5 + r() * .5), r() * 3, 0, Math.PI * 2); g.fill()
  }
  // 0 泥の染み：輪郭の崩れた黒い湿り
  cell(0, (cx, cy) => {
    for (let k = 0; k < 70; k++) blob(cx + (r() - .5) * 260, cy + (r() - .5) * 260, 30 + r() * 90, `rgba(${16 + r() * 10 | 0},${12 + r() * 8 | 0},8,${.35 + r() * .35})`)
    for (let k = 0; k < 300; k++) { g.fillStyle = `rgba(20,14,9,${.3 + r() * .4})`; g.beginPath(); g.arc(cx + (r() - .5) * 360, cy + (r() - .5) * 360, .8 + r() * 2.5, 0, 7); g.fill() }
  })
  // 1 小枝：枝分かれした細い枯れ枝と樹皮のかけら
  cell(1, (cx, cy) => {
    const twig = (x: number, y: number, a: number, l: number, w: number, d: number) => {
      const x2 = x + Math.cos(a) * l, y2 = y + Math.sin(a) * l
      g.strokeStyle = `rgb(${58 + r() * 30 | 0},${42 + r() * 20 | 0},${28 + r() * 12 | 0})`
      g.lineWidth = w; g.lineCap = 'round'
      g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo((x + x2) / 2 + (r() - .5) * 12, (y + y2) / 2 + (r() - .5) * 12, x2, y2); g.stroke()
      if (d > 0) for (let k = 0; k < 2; k++) { const t = .3 + r() * .5; twig(x + (x2 - x) * t, y + (y2 - y) * t, a + (r() < .5 ? -1 : 1) * (.4 + r() * .5), l * (.3 + r() * .3), w * .6, d - 1) }
    }
    for (let k = 0; k < 7; k++) twig(cx + (r() - .5) * 260, cy + (r() - .5) * 260, r() * 6.28, 60 + r() * 140, 3 + r() * 4, 2)
    for (let k = 0; k < 40; k++) blob(cx + (r() - .5) * 300, cy + (r() - .5) * 300, 4 + r() * 9, 'rgba(70,50,32,.8)')
  })
  // 2 苔と草の芽：まだらな暗緑
  cell(2, (cx, cy) => {
    for (let k = 0; k < 60; k++) blob(cx + (r() - .5) * 240, cy + (r() - .5) * 240, 18 + r() * 60, `rgba(${32 + r() * 20 | 0},${44 + r() * 22 | 0},${16 + r() * 10 | 0},${.3 + r() * .35})`)
    for (let k = 0; k < 500; k++) {
      const x = cx + (r() - .5) * 300, y = cy + (r() - .5) * 300
      g.fillStyle = `rgba(${50 + r() * 40 | 0},${70 + r() * 40 | 0},${24 + r() * 18 | 0},${.5 + r() * .4})`
      g.fillRect(x, y, 1.5 + r() * 2, 1.5 + r() * 2)
    }
  })
  // 3 砂利と小石：明るい石と、その影
  cell(3, (cx, cy) => {
    for (let k = 0; k < 30; k++) blob(cx + (r() - .5) * 250, cy + (r() - .5) * 250, 30 + r() * 50, 'rgba(40,30,22,.25)')
    for (let k = 0; k < 420; k++) {
      const x = cx + (r() - .5) * 330, y = cy + (r() - .5) * 330, rad = 2 + r() ** 3 * 12, v = 90 + r() * 70 | 0
      g.fillStyle = 'rgba(15,10,7,.55)'; g.beginPath(); g.ellipse(x + rad * .3, y + rad * .35, rad, rad * .8, 0, 0, 7); g.fill()
      g.fillStyle = `rgb(${v},${v * .92 | 0},${v * .8 | 0})`; g.beginPath(); g.ellipse(x, y, rad, rad * (.6 + r() * .3), r() * 3, 0, 7); g.fill()
    }
  })
  const t = new CanvasTexture(c)
  t.colorSpace = SRGBColorSpace
  t.anisotropy = 4
  return t
}

export function GroundDecals() {
  const { geometry, material } = useMemo(() => {
    const r = rng(60913)
    const pos: number[] = [], uv: number[] = [], idx: number[] = []
    const N = compact ? 80 : 170, G = 8
    let n = 0
    for (let tries = 0; n < N && tries < N * 10; tries++) {
      const s = -1 + 26 * r() ** 1.6
      const lat = (r() - .5) * 2 * (ROAD_HALF + 1.6)
      if (lat > ROAD_HALF - .1) continue
      const hAt = (la: number, ss: number) => la < -ROAD_HALF ? bankHeight(la, ss) : roadHeight(la, ss)
      if (hAt(lat, Math.max(s, 0)) < .01) continue
      // 種類：路肩と土手は苔と小枝、道の上は泥の染みと砂利
      const onRoad = Math.abs(lat) < ROAD_HALF - .4
      const q = onRoad ? (r() < .6 ? 0 : 3) : [0, 1, 2, 2, 1, 3][Math.floor(r() * 6)]
      const size = (q === 0 ? .7 : .45) + r() * .7
      const yaw = r() * Math.PI * 2, cs = Math.cos(yaw), sn = Math.sin(yaw)
      const base = pos.length / 3
      for (let j = 0; j <= G; j++) for (let i = 0; i <= G; i++) {
        const a = (i / G - .5) * size, b = (j / G - .5) * size
        // 道の局所座標（lat, s）に戻して地面の高さを取る
        const la = lat + a * cs - b * sn, sr = s + a * sn + b * cs, ss = Math.max(sr, 0)
        const [x, , z] = toWorld(la, ss)
        pos.push(x, hAt(la, ss) + .004, z + (sr < 0 ? -sr : 0))
        uv.push((q % 2) * .5 + .002 + (i / G) * .496, (1 - Math.floor(q / 2) * .5) - .002 - (j / G) * .496)
      }
      for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
        const a0 = base + j * (G + 1) + i, b0 = a0 + G + 1
        idx.push(a0, b0, a0 + 1, a0 + 1, b0, b0 + 1)
      }
      n++
    }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(pos, 3))
    geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2))
    geometry.setIndex(idx)
    geometry.computeVertexNormals()
    const material = clipToWater(new MeshStandardMaterial({ map: decalAtlas(), transparent: true, depthWrite: false, roughness: .85, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), 1, 'gdecal')
    return { geometry, material }
  }, [])
  return <mesh name="ground-decals" geometry={geometry} material={material} receiveShadow renderOrder={2} />
}

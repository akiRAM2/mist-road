import { useLayoutEffect, useMemo, useRef } from 'react'
import { CanvasTexture, Color, DoubleSide, InstancedMesh, MeshStandardMaterial, Object3D, PlaneGeometry, SRGBColorSpace } from 'three'
import { ROAD_HALF, bankHeight, frameAt, rng, roadHeight, toWorld } from '../shared/constants'
import { clipToWater } from '../rendering/materials'
import { compact } from '../shared/quality'

/** 1 枚の落ち葉（柳と栗を混ぜた細長い葉）。中央脈と側脈、縁の虫食い、先の枯れ */
export function leafTexture() {
  const c = document.createElement('canvas')
  c.width = 128; c.height = 256
  const g = c.getContext('2d')!
  g.clearRect(0, 0, 128, 256)
  g.beginPath()
  g.moveTo(64, 6)
  g.bezierCurveTo(112, 60, 112, 170, 64, 238)
  g.bezierCurveTo(16, 170, 16, 60, 64, 6)
  g.fillStyle = '#c9b48c'; g.fill()
  // 縁と先の枯れ
  const grad = g.createLinearGradient(0, 0, 0, 256)
  grad.addColorStop(0, 'rgba(70,45,25,.55)'); grad.addColorStop(.35, 'rgba(70,45,25,0)'); grad.addColorStop(1, 'rgba(70,45,25,.25)')
  g.globalCompositeOperation = 'source-atop'
  g.fillStyle = grad; g.fillRect(0, 0, 128, 256)
  g.strokeStyle = 'rgba(80,55,30,.6)'; g.lineWidth = 3
  g.beginPath(); g.moveTo(64, 8); g.lineTo(64, 250); g.stroke()
  g.lineWidth = 1.3
  for (let k = 0; k < 9; k++) {
    const y = 40 + k * 21
    for (const s of [-1, 1]) { g.beginPath(); g.moveTo(64, y); g.quadraticCurveTo(64 + s * 20, y - 8, 64 + s * 38, y - 26); g.stroke() }
  }
  g.globalCompositeOperation = 'destination-out'
  const r = rng(77)
  for (let k = 0; k < 5; k++) { g.beginPath(); g.arc(30 + r() * 68, 40 + r() * 170, 3 + r() * 6, 0, Math.PI * 2); g.fill() }
  // 葉柄
  g.globalCompositeOperation = 'source-over'
  g.fillStyle = '#5d4128'; g.fillRect(62, 236, 4, 18)
  const t = new CanvasTexture(c)
  t.colorSpace = SRGBColorSpace
  t.anisotropy = 4
  return t
}

/** 反りと丸まりのある葉の形（長さ 1、幅 0.5。y が葉の長さ方向、z が上）。
    落ち葉 1 枚は小さく反りも浅いので、分割は少なくても形が崩れない（スマホはさらに粗く） */
export function leafGeometry() {
  const g = new PlaneGeometry(.5, 1, compact ? 2 : 3, compact ? 3 : 4)
  const p = g.attributes.position
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i)
    // 縁が上へ巻き、両端が反り上がる
    const z = 1.1 * x * x + .22 * y * y
    p.setXYZ(i, x, z, -y)
  }
  g.computeVertexNormals()
  return g
}

/**
 * 地面に散った立体の落ち葉。スタート地点まわりと土手ぎわに多く、轍の中は少ない。
 * 地面のテクスチャの上に乗って、反りと影で立体感を出す。
 */
export function FallenLeaves() {
  const ref = useRef<InstancedMesh>(null)
  const { geometry, material, count } = useMemo(() => {
    const material = clipToWater(new MeshStandardMaterial({ map: leafTexture(), alphaTest: .5, side: DoubleSide, roughness: .78 }), 1, 'leaves')
    return { geometry: leafGeometry(), material, count: compact ? 1400 : 4200 }
  }, [])
  useLayoutEffect(() => {
    const m = ref.current
    if (!m) return
    const r = rng(5051), o = new Object3D(), c = new Color()
    const tones = ['#7a4a26', '#8f6a32', '#5a3a22', '#a07a3c', '#4b3622', '#6f5a2c']
    let n = 0
    for (let tries = 0; n < count && tries < count * 6; tries++) {
      // 前半ほど密（スタート地点）
      const s = -1 + 46 * r() ** 2.4
      const lat = (r() - .5) * 2 * (ROAD_HALF + 1.4)
      if (s > 9.5 && Math.abs(lat) < 1.6 && r() < .7) continue
      const onBank = lat < -ROAD_HALF
      if (lat > ROAD_HALF) continue
      const y = onBank ? bankHeight(lat, s) : roadHeight(lat, s)
      if (y < .004) continue
      // 轍の中には少ない
      const cross = lat + 1.01 + .18 * Math.sin(s * .43) + .085 * Math.sin(s * 1.12)
      if (Math.abs(Math.abs(cross) - .715) < .12 && r() < .8) continue
      const [x, , z] = toWorld(lat, Math.max(s, 0))
      const size = .06 + r() * .07
      o.position.set(x, y + .006 + r() * .006, z + (s < 0 ? -s : 0))
      o.rotation.set((r() - .5) * .5, r() * Math.PI * 2 + frameAt(Math.max(s, 0)).yaw, (r() - .5) * .5, 'YXZ')
      o.scale.set(size * (.8 + r() * .4), size * (.4 + r() * .9), size)
      o.updateMatrix()
      m.setMatrixAt(n, o.matrix)
      m.setColorAt(n, c.set(tones[Math.floor(r() * tones.length)]).multiplyScalar(.75 + r() * .4))
      n++
    }
    m.count = n
    m.instanceMatrix.needsUpdate = true
    if (m.instanceColor) m.instanceColor.needsUpdate = true
    m.computeBoundingSphere()
  }, [count])
  return <instancedMesh ref={ref} args={[geometry, material, count]} receiveShadow />
}

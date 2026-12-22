import { useNearby } from '../shared/quality'
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import {
  BufferGeometry, CanvasTexture, Color, DoubleSide, Float32BufferAttribute,
  Group, InstancedMesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, PlaneGeometry, SRGBColorSpace,
  type Material,
} from 'three'
import { bankHeight, rng, roadHeight, S_PORTAL, toWorld, WATER_Y } from '../shared/constants'
import { worldPatch } from '../rendering/materials'

const TAU = Math.PI * 2
const { sin, cos } = Math

// 一つの株を共有する。葉・茎の濃淡は頂点に焼き込む。
class Plant {
  position: number[] = []
  color: number[] = []
  index: number[] = []

  point(x: number, y: number, z: number, c: Color) {
    this.position.push(x, y, z)
    this.color.push(c.r, c.g, c.b)
    return this.position.length / 3 - 1
  }

  bridge(i: number, stride: number) {
    this.index.push(i - stride, i - 1, i, i - stride, i - stride - 1, i - 1)
  }

  mesh() {
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(this.position, 3))
    g.setAttribute('color', new Float32BufferAttribute(this.color, 3))
    g.setIndex(this.index)
    g.computeVertexNormals()
    return g
  }
}

function padGeometry() {
  const p = new Plant()
  const uv = [0.5, 0.5]
  p.point(0, -0.009, 0, new Color('#7a8a48'))
  for (let j = 0; j <= 24; j++) {
    const a = 0.21 + (TAU - 0.42) * j / 24
    const curl = 0.035 * sin(4 * a) + 0.02 * cos(7 * a)
    for (let k = 0; k < 2; k++) {
      const r = (k ? 0.96 : 0.62) + 0.022 * sin(6 * a) - (j === 9 ? 0.063 : 0)
      const x = r * cos(a)
      const z = r * sin(a)
      const i = p.point(x, k ? 0.05 + curl : 0.014, z, new Color(k ? '#6a8040' : '#3d5730'))
      uv.push(0.5 + x / 2, 0.5 + z / 2)
      if (j && k) {
        p.index.push(0, i - 1, i - 3)
        p.bridge(i, 2)
      }
    }
  }
  const g = p.mesh()
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  return g
}

function padMap(shade = false) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = shade ? 64 : 256
  const ctx = canvas.getContext('2d')!
  const n = canvas.width / 2
  ctx.translate(n, n)
  const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, n)
  if (shade) {
    grad.addColorStop(0, '#000')
    grad.addColorStop(0.64, '#000e')
    grad.addColorStop(1, '#0000')
  } else {
    grad.addColorStop(0, '#efe6b1')
    grad.addColorStop(0.3, '#b0b09e')
    grad.addColorStop(0.88, '#c9caa8')
    grad.addColorStop(1, '#875936')
  }
  ctx.fillStyle = grad
  ctx.fillRect(-n, -n, n * 2, n * 2)
  if (!shade) {
    const rand = rng(411)
    ctx.strokeStyle = '#fffacd61'
    for (let i = 0; i < 17; i++) {
      ctx.rotate(TAU / 17 + (rand() - 0.5) * 0.1)
      ctx.beginPath()
      ctx.moveTo(0, 0)
      ctx.quadraticCurveTo(52, 6, 122, 0)
      ctx.lineWidth = 1.4
      ctx.stroke()
      ctx.beginPath()
      for (let x = 20; x < 100; x += 10 + rand() * 9) {
        for (const sign of [-1, 1]) {
          ctx.moveTo(x, 2)
          ctx.quadraticCurveTo(x + 22, 3 + sign * 10, x + 28, sign * (x * 0.17 + 4))
        }
      }
      ctx.lineWidth = 0.6
      ctx.stroke()
    }
    ctx.fillStyle = '#4c332350'
    for (let i = 0; i < 470; i++) {
      ctx.beginPath()
      ctx.arc((rand() - 0.5) * 256, (rand() - 0.5) * 256, 0.4 + rand() ** 4 * 4, 0, TAU)
      ctx.fill()
    }
  }
  const map = new CanvasTexture(canvas)
  map.colorSpace = SRGBColorSpace
  return map
}

function sedgeGeometry() {
  const p = new Plant()
  const rand = rng(221)
  for (let j = 0; j < 11; j++) {
    const a = 2.4 * j
    const h = 0.4 + rand() * 0.65
    const bend = 0.06 + (1.1 - h) * 0.59
    const twist = rand() * 2
    const tip = new Color(rand() > 0.3 ? '#6a734e' : '#806340')
    const base = 0.12 * rand()
    for (let k = 0; k <= 3; k++) {
      const t = k / 3
      const r = base + bend * t * t
      const y = h * (t + 0.14 * sin(Math.PI * t)) - 0.075
      const w = (0.019 + 0.012 * sin(Math.PI * t)) * (1 - t)
      const color = new Color('#151a0e').lerp(tip, t ** 1.5)
      if (k === 3) {
        const i = p.point(r * cos(a), y, r * sin(a), color)
        p.index.push(i - 1, i - 2, i)
        break
      }
      for (const side of [-1, 1]) {
        const i = p.point(r * cos(a) - w * side * sin(a + twist * t), y, r * sin(a) + w * side * cos(a + twist * t), color)
        if (k && side === 1) p.bridge(i, 2)
      }
    }
  }
  return p.mesh()
}

type Planting = { x: number; y: number; z: number; yaw: number; size: number; height: number; tint: Color }

function plantings() {
  const rand = rng(1214)
  const pads: Planting[] = []
  const sedges: Planting[] = []
  const tufts: Planting[] = []
  // 右のカーブに寄ると、暗い浮葉から奥の群落へ視線が続く。
  for (const [s, lat, count] of [
    [8.6, 3.7, 17], [13, 4.8, 17], [18.7, 2.1, 16],
    [20, 2.8, 28], [21.6, 4.4, 32], [23.4, 5.8, 18],
    [26.3, 3.9, 13], [32.5, 2.1, 13], [37.1, 4.3, 21], [43.4, 2.8, 10],
    [27.4, 1.3, 16],
  ]) {
    const [cx, , cz] = toWorld(lat, s)
    const initialPads = pads.length
    for (let i = 0; i < count * 6 && pads.length < initialPads + count; i++) {
      const a = rand() * TAU
      const r = i ? Math.sqrt(rand() * count) * 0.24 : 0
      const x = cx + r * cos(a)
      const z = cz + r * sin(a)
      const size = 0.085 + rand() * 0.14
      if (pads.some(q => (x - q.x) ** 2 + (z - q.z) ** 2 < ((q.size + size) * 0.9) ** 2)) continue
      const pad = {
        x, z, y: WATER_Y + 0.014 + rand() * 0.004, yaw: TAU * rand(), size, height: size,
        tint: new Color().setRGB(0.52 + rand() * 0.65, 0.51 + rand() * 0.68, 0.45 + rand() * 0.75),
      }
      pads.push(pad)
    }
  }
  for (let i = 0; i < 245; i++) {
    const s = 0.5 + rand() * (S_PORTAL - 1.4)
    if ((s > 6 && s < 9) || Math.abs(s - 41) < 0.9) continue
    const lat = -2.78 - rand() ** 1.45 * 2.3
    const [x, , z] = toWorld(lat, s)
    const y = lat < -2.8 ? bankHeight(lat, s) : roadHeight(lat, s)
    const size = 0.37 + 0.78 * rand()
    tufts.push({ x, y, z, yaw: TAU * rand(), size, height: size * (0.32 + 0.45 * rand()), tint: new Color().setScalar(0.42 + rand() * 0.65) })
  }
  for (const [s, lat] of [
    [6, 4], [11, 3.7], [15, 5], [19, 5.8], [22, 6.1], [24.3, 3.4],
    [27, 2.3], [30, 4.9], [34.6, 4.1], [39, 5], [42.3, 3.8],
  ]) {
    for (let i = 0; i < 9; i++) {
      const [x, , z] = toWorld(lat + rand() * 1.4, s + (rand() - 0.5) * 2.2)
      const size = (0.65 + rand() * 0.68) * (s === 27 ? 0.68 : 1)
      sedges.push({ x, y: WATER_Y, z, yaw: TAU * rand(), size, height: size * (0.6 + rand() * 0.64), tint: new Color().setScalar(0.45 + rand() * 0.6) })
    }
  }
  return { pads, tufts: [...tufts, ...sedges] }
}

function Bed({ geometry, material, plants, shadow = false }: {
  geometry: BufferGeometry
  material: Material
  plants: Planting[]
  shadow?: boolean
}) {
  const ref = useRef<InstancedMesh>(null)
  useNearby(()=>[ref.current],19,2)
  useLayoutEffect(() => {
    const mesh = ref.current!
    const o = new Object3D()
    plants.forEach(({ x, y, z, size, height, yaw, tint }, i) => {
      o.position.set(x, shadow ? WATER_Y + 0.001 : y, z)
      o.rotation.y = yaw
      o.scale.set(size, height, size)
      o.updateMatrix()
      mesh.setMatrixAt(i, o.matrix)
      if (!shadow) mesh.setColorAt(i, tint)
    })
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    mesh.computeBoundingSphere()
  }, [plants, shadow])
  return <instancedMesh ref={ref} args={[geometry, material, plants.length]} receiveShadow={!shadow} renderOrder={shadow ? 3 : 0} />
}

export function Pond() {
  const group = useRef<Group>(null)
  const { pads, tufts } = useMemo(plantings, [])
  const assets = useMemo(() => {
    const pad = padGeometry()
    const grass = sedgeGeometry()
    const shadow = new PlaneGeometry(2.34, 2.34).rotateX(-Math.PI / 2)
    const map = padMap()
    const shade = padMap(true)
    const leaf = worldPatch(new MeshStandardMaterial({ vertexColors: true, map, roughness: 0.34 }))
    const reed = worldPatch(new MeshStandardMaterial({ vertexColors: true, side: DoubleSide, roughness: 0.54 }))
    const shadowMat = new MeshBasicMaterial({ map: shade, transparent: true, opacity: 0.36, depthWrite: false })
    return { pad, grass, shadow, map, shade, leaf, reed, shadowMat }
  }, [])
  useEffect(() => () => Object.values(assets).forEach(a => a.dispose()), [assets])
  // 坑門を回り込んだら植生を丸ごと描画対象から外す。
  useFrame(({ camera }) => {
    if (group.current) group.current.visible = camera.matrixWorld.elements[14] > -53
  })
  return (
    <group ref={group} userData={{swampSkipReflection:true}}>
      <Bed geometry={assets.pad} material={assets.leaf} plants={pads} />
      <Bed geometry={assets.shadow} material={assets.shadowMat} plants={pads} shadow />
      <Bed geometry={assets.grass} material={assets.reed} plants={tufts} />
    </group>
  )
}

import { useLoader } from '@react-three/fiber'
import { useXRift } from '@xrift/world-components'
import { useLayoutEffect, useMemo, useRef } from 'react'
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  FileLoader,
  InstancedMesh,
  Matrix4,
  MeshLambertMaterial,
  MeshStandardMaterial,
  Quaternion,
  SRGBColorSpace,
  TextureLoader,
  Vector2,
  Vector3,
  type Material,
} from 'three'
import { bankHeight, hillHeight, rng, toLocal, toWorld } from '../shared/constants'
import { clipToWater } from '../rendering/materials'
import { compact, useNearby } from '../shared/quality'
import { layoutTrees } from './treeGeometry'

/**
 * 柳の奥に立つ広葉樹（Poly Haven「Jacaranda Tree」, CC0）と、岸の低木（Poly Haven「Shrub 02」, CC0）。
 * art/pack_broadleaf.mjs で軽くした public/broadleaf.bin を読む。葉は 1 枚ずつアルファで抜いた板。
 */
type Site = { x: number; y: number; z: number; yaw: number; scale: number; tint: number }

function sections(buf: ArrayBuffer) {
  const head = new Uint32Array(buf, 0, 1)
  const n = head[0]
  const sizes = new Uint32Array(buf, 4, n * 2)
  let off = 4 + n * 8
  const verts: Float32Array[] = []
  for (let k = 0; k < n; k++) { verts.push(new Float32Array(buf, off, sizes[k * 2] * 8)); off += sizes[k * 2] * 32 }
  return Array.from({ length: n }, (_, k) => {
    const idx = new Uint32Array(buf, off, sizes[k * 2 + 1]); off += sizes[k * 2 + 1] * 4
    const v = verts[k], c = v.length / 8
    const pos = new Float32Array(c * 3), nor = new Float32Array(c * 3), uv = new Float32Array(c * 2)
    for (let i = 0; i < c; i++) { pos.set(v.subarray(i * 8, i * 8 + 3), i * 3); nor.set(v.subarray(i * 8 + 3, i * 8 + 6), i * 3); uv.set(v.subarray(i * 8 + 6, i * 8 + 8), i * 2) }
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(pos, 3))
    g.setAttribute('normal', new BufferAttribute(nor, 3))
    g.setAttribute('uv', new BufferAttribute(uv, 2))
    g.setIndex(new BufferAttribute(Uint32Array.from(idx), 1))
    g.computeBoundingSphere()
    return g
  })
}

function layout() {
  const r = rng(4417)
  const taken = layoutTrees().map(t => [t.x, t.z, 2.4] as [number, number, number])
  const free = (x: number, z: number, d: number) => !taken.some(([tx, tz, td]) => Math.hypot(x - tx, z - tz) < Math.max(d, td))
  const trees: Site[] = [], shrubs: Site[][] = [[], [], [], []]
  // 広葉樹：道から 7〜17 m 奥。柳と重ならないように。冠水した所では根元を少し沈める
  for (let i = 0; i < 160 && trees.length < (compact ? 7 : 14); i++) {
    const lat = (i % 2 ? 1 : -1) * (7 + r() * 10), s = 1 + r() * 43
    const [x, , z] = toWorld(lat, s)
    if (hillHeight(x, z) > 0 || Math.abs(toLocal(x, z).lat) < 6.5 || !free(x, z, 5.5)) continue
    trees.push({ x, y: -.25, z, yaw: r() * 6.283, scale: .36 + r() * .16, tint: .8 + r() * .25 })
    taken.push([x, z, 5.5])
  }
  // 低木：両岸の乾いた所（バンクの上）に 2〜3 株ずつ寄せて
  for (let i = 0; i < 120; i++) {
    const side = i % 2 ? 1 : -1, lat = side * (4.3 + r() * 4.5), s = r() * 46
    const h = bankHeight(-Math.abs(lat), s)
    if (h < .04) continue
    const [x, , z] = toWorld(lat, s)
    if (hillHeight(x, z) > 0 || !free(x, z, 1.1)) continue
    const k = Math.floor(r() * 4)
    if (shrubs[k].length >= (compact ? 6 : 11)) continue
    shrubs[k].push({ x, y: h - .04, z, yaw: r() * 6.283, scale: .75 + r() * .5, tint: .75 + r() * .3 })
    taken.push([x, z, 1.1])
  }
  return { trees, shrubs }
}

function Instances({ geometry, material, sites, shadow = false }: { geometry: BufferGeometry; material: Material; sites: Site[]; shadow?: boolean }) {
  const ref = useRef<InstancedMesh>(null)
  useNearby(() => [ref.current], 40, 10)
  useLayoutEffect(() => {
    const mesh = ref.current
    if (!mesh) return
    const m = new Matrix4(), q = new Quaternion(), up = new Vector3(0, 1, 0), c = new Color()
    sites.forEach((t, i) => {
      m.compose(new Vector3(t.x, t.y, t.z), q.setFromAxisAngle(up, t.yaw), new Vector3(t.scale, t.scale, t.scale))
      mesh.setMatrixAt(i, m)
      mesh.setColorAt(i, c.setRGB(t.tint, t.tint, t.tint))
    })
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    mesh.computeBoundingSphere()
  }, [sites])
  if (!sites.length) return null
  return <instancedMesh ref={ref} args={[geometry, material, sites.length]} castShadow={shadow} receiveShadow={shadow} />
}

export function Broadleaf() {
  const { baseUrl } = useXRift()
  const buf = useLoader(FileLoader, `${baseUrl}broadleaf.bin`, l => l.setResponseType('arraybuffer')) as unknown as ArrayBuffer
  const [trunkMap, trunkNormal, branchMap, leafMap, shrubMap] = useLoader(TextureLoader, ['broadleaf_trunk', 'broadleaf_trunk_n', 'broadleaf_branch', 'broadleaf_leaves', 'shrub'].map(n => `${baseUrl}${n}.webp`))
  const geos = useMemo(() => sections(buf), [buf])
  const { trees, shrubs } = useMemo(layout, [])
  const mats = useMemo(() => {
    for (const t of [trunkMap, branchMap, leafMap, shrubMap]) { t.colorSpace = SRGBColorSpace; t.flipY = false; t.anisotropy = 4; t.needsUpdate = true }
    trunkNormal.flipY = false; trunkNormal.needsUpdate = true
    const leafParams = { map: leafMap, color: '#59624c', side: DoubleSide, alphaTest: .45 } as const
    return {
      trunk: clipToWater(new MeshStandardMaterial({ map: trunkMap, normalMap: trunkNormal, normalScale: new Vector2(1.4, 1.4), color: '#7d746a', roughness: .9 }), 1, 'bl-trunk'),
      branch: clipToWater(new MeshStandardMaterial({ map: branchMap, color: '#6f675e', roughness: .9 }), 1, 'bl-branch'),
      leaf: clipToWater(compact ? new MeshLambertMaterial(leafParams) : new MeshStandardMaterial({ ...leafParams, roughness: .78 }), 1, 'bl-leaf'),
      shrub: clipToWater(new MeshStandardMaterial({ map: shrubMap, color: '#6d7262', side: DoubleSide, roughness: .8 }), 1, 'bl-shrub'),
    }
  }, [trunkMap, trunkNormal, branchMap, leafMap, shrubMap])
  return (
    <group name="broadleaf">
      <Instances geometry={geos[0]} material={mats.trunk} sites={trees} shadow={!compact} />
      <Instances geometry={geos[1]} material={mats.branch} sites={trees} />
      <Instances geometry={geos[2]} material={mats.leaf} sites={trees} />
      {shrubs.map((list, k) => geos[3 + k] && <Instances key={k} geometry={geos[3 + k]} material={mats.shrub} sites={list} />)}
    </group>
  )
}

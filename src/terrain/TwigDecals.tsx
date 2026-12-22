import { useLoader } from '@react-three/fiber'
import { useXRift } from '@xrift/world-components'
import { useMemo } from 'react'
import { BufferGeometry, Float32BufferAttribute, MeshStandardMaterial, SRGBColorSpace, TextureLoader } from 'three'
import { ROAD_HALF, S_PORTAL, bankHeight, rng, roadHeight, toWorld } from '../shared/constants'
import { clipToWater } from '../rendering/materials'
import { compact } from '../shared/quality'

/**
 * 道路に落ちた枯れ枝のデカール。Poly Haven「Dry Branches Medium 01」（CC0, Rico Cilliers）の実物スキャンを
 * 真上から焼いた 3 本（public/twigs.webp、接地影つき）を、坑口の手前までの屋外の路面と路肩にだけ散らす。トンネル内には置かない
 */
export function TwigDecals() {
  const { baseUrl } = useXRift()
  const map = useLoader(TextureLoader, `${baseUrl}twigs.webp`)
  const { geometry, material } = useMemo(() => {
    map.colorSpace = SRGBColorSpace
    map.anisotropy = 8
    map.needsUpdate = true
    const r = rng(77141)
    const pos: number[] = [], uv: number[] = [], idx: number[] = []
    const N = compact ? 120 : 240, GX = 8, GY = 2
    const hAt = (la: number, ss: number) => la < -ROAD_HALF ? bankHeight(la, ss) : roadHeight(la, ss)
    let n = 0
    for (let tries = 0; n < N && tries < N * 12; tries++) {
      const s = .5 + r() ** 1.5 * (S_PORTAL - 2.5)
      const lat = (r() - .5) * 2 * (ROAD_HALF + 1.2)
      if (lat > ROAD_HALF - .15) continue
      if (hAt(lat, s) < .015) continue
      const k = Math.floor(r() * 3)
      const scale = .38 + r() ** 1.5 * .6
      const L = 1.36 * scale, Wd = L * 683 / 2048
      const yaw = r() * Math.PI * 2, cs = Math.cos(yaw), sn = Math.sin(yaw)
      const flip = r() < .5
      const base = pos.length / 3
      let ok = true
      const pts: number[] = []
      for (let j = 0; j <= GY; j++) for (let i = 0; i <= GX; i++) {
        const a = (i / GX - .5) * L, b = (j / GY - .5) * Wd
        const la = lat + a * cs - b * sn, ss = s + a * sn + b * cs
        const h = hAt(la, ss)
        if (h < .005) ok = false
        const [x, , z] = toWorld(la, ss)
        pts.push(x, h + .018, z)
        uv.push(flip ? 1 - i / GX : i / GX, 1 - (k + (1 - j / GY)) / 3)
      }
      if (!ok) { uv.length -= (GX + 1) * (GY + 1) * 2; continue }
      pos.push(...pts)
      for (let j = 0; j < GY; j++) for (let i = 0; i < GX; i++) {
        const a0 = base + j * (GX + 1) + i, b0 = a0 + GX + 1
        idx.push(a0, a0 + 1, b0, a0 + 1, b0 + 1, b0)
      }
      n++
    }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(pos, 3))
    geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2))
    geometry.setIndex(idx)
    geometry.computeVertexNormals()
    const material = clipToWater(new MeshStandardMaterial({
      map, transparent: true, alphaTest: .04, depthWrite: false, roughness: .9,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    }), 1, 'twigs')
    return { geometry, material }
  }, [map])
  return <mesh name="twig-decals" geometry={geometry} material={material} receiveShadow renderOrder={3} />
}

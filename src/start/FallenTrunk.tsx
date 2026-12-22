import { useMemo, useRef } from 'react'
import { useFrame, useLoader } from '@react-three/fiber'
import { useXRift } from '@xrift/world-components'
import {
  BufferGeometry, Euler, FileLoader, Float32BufferAttribute, InstancedMesh, LinearSRGBColorSpace, Matrix4, MeshStandardMaterial,
  Quaternion, SRGBColorSpace, type Object3D, TextureLoader, Uint32BufferAttribute, Vector2, Vector3,
} from 'three'
import { clipToWater } from '../rendering/materials'
import { warmShadows } from '../shared/shadowWarm'

/**
 * スタート地点の背後で道をふさぐ倒木の山（3 本）。
 * 位置・傾きは checks/start-back/solve-pile.mts で地形と下の倒木に落として求めた値（接地・接触点あり、浮きなし）。
 * Euler(roll, yaw, pitch, 'YZX')。roll で幹の軸まわりに回して同じ幹に見えないようにする。
 */
export const PILE: { p: [number, number, number]; yaw: number; pitch: number; roll: number; sc: [number, number, number] }[] = [
// pile:begin
  { p: [-0.7, 0.2319, 10.3], yaw: -0.12, pitch: -0.1549, roll: 0, sc: [1.5, 1.45, 1.45] }, // A
  { p: [0.5, 0.9229, 11.8], yaw: 3.4, pitch: -0.0934, roll: 2, sc: [1.55, 1.35, 1.35] }, // B
  { p: [-0.1, 0.9971, 11.05], yaw: 0.5, pitch: 0.0418, roll: 1, sc: [1.35, 1.25, 1.25] }, // C
  // pile:end
]

/**
 * Poly Haven「Dead Tree Trunk 02」（CC0, Jenelle van Heerden / Rico Cilliers）を
 * art/pack_trunk.mjs で軽量化したもの。1 つのインスタンス描画で 3 本を置く。
 */
export function FallenTrunk() {
  const { baseUrl } = useXRift()
  const data = useLoader(FileLoader, baseUrl + 'fallen_trunk.bin', l => l.setResponseType('arraybuffer')) as ArrayBuffer
  const [map, normal, arm] = useLoader(TextureLoader, ['fallen_trunk', 'fallen_trunk_n', 'fallen_trunk_arm'].map(n => `${baseUrl}${n}.webp`))
  const { geo, mat } = useMemo(() => {
    const [count, n] = new Uint32Array(data, 0, 2)
    const v = new Float32Array(data, 8, count * 8)
    const geo = new BufferGeometry()
    const p = new Float32Array(count * 3), nr = new Float32Array(count * 3), uv = new Float32Array(count * 2)
    for (let i = 0; i < count; i++) {
      p.set(v.subarray(i * 8, i * 8 + 3), i * 3)
      nr.set(v.subarray(i * 8 + 3, i * 8 + 6), i * 3)
      uv.set(v.subarray(i * 8 + 6, i * 8 + 8), i * 2)
    }
    geo.setAttribute('position', new Float32BufferAttribute(p, 3))
    geo.setAttribute('normal', new Float32BufferAttribute(nr, 3))
    geo.setAttribute('uv', new Float32BufferAttribute(uv, 2))
    geo.setIndex(new Uint32BufferAttribute(new Uint32Array(data, 8 + count * 32, n), 1))
    geo.computeBoundingSphere()
    for (const t of [map, normal, arm]) { t.flipY = false; t.needsUpdate = true }
    map.colorSpace = SRGBColorSpace
    normal.colorSpace = arm.colorSpace = LinearSRGBColorSpace
    // 長く沼の湿気を吸った暗い樹皮。ARM の G をラフネス、R を遮蔽に使う
    const mat = clipToWater(new MeshStandardMaterial({
      map, normalMap: normal, normalScale: new Vector2(1.3, 1.3), roughnessMap: arm, aoMap: arm, aoMapIntensity: .9,
      color: '#8c8478', roughness: 1,
    }), 1, 'back-wood')
    return { geo, mat }
  }, [data, map, normal, arm])
  const mesh = useMemo(() => {
    const m = new InstancedMesh(geo, mat, PILE.length)
    const q = new Quaternion(), e = new Euler(), M = new Matrix4()
    PILE.forEach((t, i) => m.setMatrixAt(i, M.compose(new Vector3(...t.p), q.setFromEuler(e.set(t.roll, t.yaw, t.pitch, 'YZX')), new Vector3(...t.sc))))
    m.instanceMatrix.needsUpdate = true
    m.computeBoundingSphere()
    m.castShadow = m.receiveShadow = true
    m.name = 'start-back-pile'
    return m
  }, [geo, mat])
  // 読み込みが起動時のシェーダー準備より後になるので、ワールドが表示されて（光源が数えられる状態になって）から
  // 自前で並列準備する。背後にあるため、振り向いた最初のフレームで同期コンパイルして止まらないように
  const warmed = useRef(false)
  useFrame(({ gl, camera, scene }) => {
    if (warmed.current || typeof gl.compileAsync !== 'function') return
    for (let o: Object3D | null = mesh; o; o = o.parent) if (!o.visible) return
    warmed.current = true
    gl.compileAsync(mesh, camera, scene).catch(() => {})
    void warmShadows(gl, camera, mesh as never)
  })
  return <primitive object={mesh} />
}

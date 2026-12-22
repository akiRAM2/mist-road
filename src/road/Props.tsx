import { useDetail } from '../shared/quality'
import { JizoModel } from './Jizo'
import { reduceMotion } from '../shared/dimming'
import { Crate } from './RoadDetails'
import { useGLTF } from '@react-three/drei'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { useXRift } from '@xrift/world-components'
import { Suspense, useLayoutEffect, useMemo, useRef } from 'react'
import { useFrame, useLoader } from '@react-three/fiber'
import { CuboidCollider, RigidBody } from '@react-three/rapier'
import {
  CylinderGeometry,
  CircleGeometry,
  TorusGeometry,
  Group,
  InstancedMesh,
  Mesh,
  type Texture,
  Matrix4,
  MeshStandardMaterial,
  Object3D,
  SphereGeometry,
  SRGBColorSpace,
  TextureLoader,
  Vector3,
  type BufferGeometry,
  type Material,
} from 'three'
import { ROAD_HALF, S_COLLAPSE, S_PORTAL, TUNNEL_HALF, bankHeight, smoothstep, frameAt, hillHeight, rng, roadHeight, footprintHeight, toWorld } from '../shared/constants'
import { appendCacheKey, clipToWater, grimed, makeRetroMaterial } from '../rendering/materials'
import { lensTexture, weatheredWoodTexture, whitePaintTexture } from '../rendering/textures'
import { rockGeometry, rockMaterial } from '../terrain/rocks'

/** 白塗装の鋼管。根元ほど泥はね、上ほど雨だれの黒ずみ */
function poleMaterial() {
  const m = new MeshStandardMaterial({ map: whitePaintTexture(), color: '#c4c1b7', roughness: 0.5, metalness: 0.25 })
  m.onBeforeCompile = shader => {
    shader.vertexShader = 'varying float vH;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vH = position.y;')
    shader.fragmentShader = 'varying float vH;\n' + shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      float splash = 1. - smoothstep(.0, .32, vH + .04 * sin(vMapUv.x * 40.));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.2, .16, .11), splash * .85);
      diffuseColor.rgb *= 1. - .25 * smoothstep(.55, .86, vH) * smoothstep(.3, .7, fract(vMapUv.x * 7.3 + vH * .4));`)
  }
  m.customProgramCacheKey = () => 'pole-splash'
  return m
}

type Side = 1 | -1

function useMats(side: Side) {
  return useMemo(() => {
    const c = <T extends Material>(m: T, key: string) => clipToWater(m, side, key)
    return {
      white: c(grimed(new MeshStandardMaterial({ color: '#cfccc2', roughness: 0.6 })), 'p-white'),
      galv: c(grimed(new MeshStandardMaterial({ color: '#6b6e70', roughness: 0.5, metalness: 0.7 })), 'p-galv'),
      wood: c(new MeshStandardMaterial({ color: '#8a7b68', map: weatheredWoodTexture(), roughness: 0.9 }), 'p-wood'),
      stone: rockMaterial({ vertexColors: false, side, scale: 2.2 }),
      plinthMat: rockMaterial({ side, scale: 1.6 }),
      plinth: rockGeometry(77, 12),
      retroOrange: c(makeRetroMaterial({ map: lensTexture(), color: '#ff4c00', retro: 0.92, returnGain: 4.5, roughness: .38 }), 'r-orange'),
      dlPole: c(poleMaterial(), 'p-dlpole'),
      dlHead: c(new MeshStandardMaterial({ map: whitePaintTexture(), color: '#a3a198', roughness: 0.5, metalness: 0.3 }), 'p-dlhead'),
      dlSoil: c(new MeshStandardMaterial({ color: '#2c241b', roughness: 1 }), 'p-dlsoil'),
    }
  }, [side])
}

function Instanced({ geometry, material, matrices, shadow }: { geometry: BufferGeometry; material: Material; matrices: Matrix4[]; shadow: boolean }) {
  const ref = useRef<InstancedMesh>(null)
  useLayoutEffect(() => {
    const m = ref.current
    if (!m) return
    matrices.forEach((mat, i) => m.setMatrixAt(i, mat))
    m.instanceMatrix.needsUpdate = true
    m.computeBoundingSphere()
  }, [matrices])
  return <instancedMesh ref={ref} args={[geometry, material, matrices.length]} castShadow={shadow} receiveShadow={shadow} />
}

/**
 * 道路端の視線誘導標（デリネーター）。視線誘導標設置基準に合わせ、
 * 白塗装の鋼管支柱 φ34 を土中に埋め込み、頂部の金具に φ100 の丸形反射体を両面に付ける。
 * 反射体の中心は路面から約 0.9 m、左路側は白、右路側は橙。右側のものは水に沈みかけて傾いている。
 */
function delineatorGeometry() {
  const flat = (g: BufferGeometry) => (g.index ? g.toNonIndexed() : g)
  const H = 0.9 // 反射体の中心高さ
  // 支柱：地中 0.45 m まで。上端に差し込み式のキャップ金具
  const pole = new CylinderGeometry(0.017, 0.017, H + 0.45 - 0.04, 14, 1, true).translate(0, (H - 0.04 - 0.45) / 2, 0)
  // 頂部の反射器ケース（アルミダイカスト）：支柱にかぶせる筒、首、φ118 の円盤ケース
  const sleeve = new CylinderGeometry(0.021, 0.021, 0.07, 14).translate(0, H - 0.07, 0)
  const neck = new CylinderGeometry(0.012, 0.018, 0.025, 10).translate(0, H - 0.025, 0)
  const ring = new CylinderGeometry(0.059, 0.059, 0.032, 30).rotateX(Math.PI / 2).translate(0, H + 0.058, 0)
  const lip1 = new TorusGeometry(0.0535, 0.004, 6, 30).translate(0, H + 0.058, 0.016)
  const lip2 = new TorusGeometry(0.0535, 0.004, 6, 30).translate(0, H + 0.058, -0.016)
  // 締め付けボルト
  const bolt = new CylinderGeometry(0.005, 0.005, 0.012, 6).rotateZ(Math.PI / 2).translate(0.025, H - 0.07, 0)
  const head = mergeGeometries([sleeve, neck, ring, lip1, lip2, bolt].map(flat))!
  // 反射体（両面）。UV は円の外接正方形、上が v=1
  const lensF = new CircleGeometry(0.05, 30).translate(0, H + 0.058, 0.0165)
  const lensB = new CircleGeometry(0.05, 30).rotateY(Math.PI).translate(0, H + 0.058, -0.0165)
  const lens = mergeGeometries([flat(lensF), flat(lensB)])!
  // 根元の土の盛り上がり（打ち込んだ跡）
  const collar = new CylinderGeometry(0.03, 0.075, 0.03, 12).translate(0, 0.0, 0)
  return { pole, head, lens, collar }
}

function Delineators({ mats, shadow }: { mats: ReturnType<typeof useMats>; shadow: boolean }) {
  const data = useMemo(() => {
    const r = rng(31)
    const left: Matrix4[] = [], right: Matrix4[] = [], collars: Matrix4[] = []
    const o = new Object3D()
    for (let s0 = 13; s0 < S_PORTAL - 3; s0 += 8) {
      for (const side of [-1, 1]) {
        const s = s0 + (side > 0 ? 4 : 0)
        if (r() < 0.12) continue // 抜けている所
        const lat = side * (ROAD_HALF + 0.15)
        const ground = side < 0 ? bankHeight(lat, s) : roadHeight(ROAD_HALF, s) - .02
        const tilt = side > 0 ? (r() - 0.3) * 0.5 : (r() - 0.5) * 0.1
        const [x, , z] = toWorld(lat, s)
        o.position.set(x, ground, z)
        // 反射面（+z）を道の向きへ。わずかなねじれ
        o.rotation.set((r() - 0.5) * 0.08, frameAt(s).yaw + (r() - .5) * .12, tilt * side, 'YXZ')
        o.updateMatrix()
        ;(side < 0 ? left : right).push(o.matrix.clone())
        collars.push(o.matrix.clone())
      }
    }
    return { left, right, collars, all: [...left, ...right], ...delineatorGeometry() }
  }, [])
  return (
    <>
      <Instanced geometry={data.pole} material={mats.dlPole} matrices={data.all} shadow={shadow} />
      <Instanced geometry={data.head} material={mats.dlHead} matrices={data.all} shadow={shadow} />
      <Instanced geometry={data.lens} material={mats.retroOrange} matrices={data.all} shadow={false} />
      <Instanced geometry={data.collar} material={mats.dlSoil} matrices={data.collars} shadow={false} />
    </>
  )
}

const TRUCK = (() => {
  const s = 29
  return { pos: toWorld(1.75, s, -0.32), yaw: frameAt(s).yaw + 0.22 }
})()

/** バンの塗装。ヘッドライト・ウインカー・テールランプの部分だけ再帰反射にする（UV の矩形で切り出す） */
function vanMaterial(map: Texture) {
  const m = clipToWater(makeRetroMaterial({ map, tapeMask: true, retro: .96, returnGain: 9, roughness: .82, metalness: .18 }), 1, 'p-van')
  const prev = m.onBeforeCompile
  m.onBeforeCompile = (shader, renderer) => {
    prev.call(m, shader, renderer)
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      vec2 px = vMapUv * 1024.;
      #define INRECT(a,b,c,d) (step(a,px.x)*step(px.x,c)*step(b,px.y)*step(px.y,d))
      float head = max(INRECT(430.,274.,466.,304.), INRECT(570.,274.,614.,304.));
      float amber = max(INRECT(408.,276.,429.,302.), INRECT(612.,276.,628.,302.));
      float tail = max(max(INRECT(370.,38.,388.,72.), INRECT(792.,42.,808.,78.)), INRECT(800.,512.,816.,530.));
      float tape = max(head, max(amber, tail));
      // レンズ部分は汚れを少し落として反射色をはっきりさせる
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.78,.77,.7), head * .55);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.85,.42,.06), amber * .5);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.6,.05,.03), tail * .5);
    `)
  }
  return appendCacheKey(m, 'van-retro')
}

/** 冠水区間に沈んだ錆びたバン */
function SunkenTruck({ shadow }: {shadow:boolean}) {
  const { baseUrl } = useXRift()
  const { scene } = useGLTF(`${baseUrl}van.glb`)
  const van = useMemo(() => {
    const g = scene.clone(true)
    g.traverse(o => {
      const mesh = o as Mesh
      if (!mesh.isMesh) return
      const src = mesh.material as MeshStandardMaterial
      mesh.material = vanMaterial(src.map!)
      mesh.castShadow = shadow
      mesh.receiveShadow = true
    })
    return g
  }, [scene, shadow])
  return <group position={TRUCK.pos} rotation={[0.04,TRUCK.yaw + VAN_TURN,-.115]}>
    <primitive object={van} scale={VAN_SCALE} position={[0, -.12, 0]} />
  </group>
}
const VAN_SCALE = 3.7
const VAN_TURN = 0

/** 台座の石の上面（Tripo の地蔵の足元を置く高さ） */
const JIZO_SEAT = 0.12

/** 土手のお地蔵さま（肩に掛けた反射ベスト） */
function Jizo({ mats, shadow }: { mats: ReturnType<typeof useMats>; shadow: boolean }) {
  const s = 41
  const lat = -3.9
  const [x, , z] = toWorld(lat, s)
  const y = bankHeight(lat, s)
  const ref=useDetail(s,lat,18)
  return (
    <group ref={ref} position={[x, y, z]} rotation={[0, frameAt(s).yaw + 0.6, 0]}>
      {/* 台座は角の欠けた自然石 */}
      <mesh position={[0, 0.02, 0]} scale={[0.3, 0.26, 0.24]} geometry={mats.plinth} material={mats.plinthMat} castShadow={shadow} receiveShadow />
      {/* 地蔵本体は Tripo のモデル（石・前掛け・帽子・反射ベスト込み）。台座の石に少し沈める */}
      <Suspense fallback={null}>
        <group position={[0, JIZO_SEAT, 0]}><JizoModel shadow={shadow} /></group>
      </Suspense>
      {/* 供えられた湯のみ */}
      <mesh position={[0.18, 0.24, 0.12]} material={mats.white}>
        <cylinderGeometry args={[0.035, 0.03, 0.06, 10]} />
      </mesh>
      {/* 傾いた小さな卒塔婆 */}
      <mesh position={[-0.32, 0.45, -0.1]} rotation={[0.05, 0, 0.12]} material={mats.wood}>
        <boxGeometry args={[0.07, 0.9, 0.015]} />
      </mesh>
    </group>
  )
}

/** リアルなテクスチャの「冠水注意」警戒標識（裏板・リブ・取付バンド付きの立体板） */
function FloodSignFace({ shadow }: { shadow: boolean }) {
  const { baseUrl } = useXRift()
  const map = useLoader(TextureLoader, `${baseUrl}sign_flood.webp`)
  const mat = useMemo(() => {
    map.colorSpace = SRGBColorSpace
    map.anisotropy = 4
    map.needsUpdate = true
    return clipToWater(
      makeRetroMaterial({ map, color: '#e2dcd0', transparent: true, alphaTest: 0.45, retro: 0.72, returnGain: 2.8, roughness: 0.48 }),
      1,
      'r-flood-tex',
    )
  }, [map])
  return (
    <mesh position={[0, 2.15, 0.048]} material={mat} castShadow={shadow}>
      <planeGeometry args={[0.82, 0.82]} />
    </mesh>
  )
}

/** スタート地点の「冠水注意」標識と、懐中電灯を置いた木箱 */
function SpawnProps({ mats, shadow }: { mats: ReturnType<typeof useMats>; shadow: boolean }) {
  // スタート付近の道はまっすぐ -Z 向き（lat = x, s = 9 - z）
  const signGround = bankHeight(-3.05, 12.5)
  return (
    <group>
      <group position={[-3.05, signGround - 0.14, -3.5]} rotation={[0, 0.12, 0.03]}>
        {/* 支柱（φ60.5 亜鉛めっき鋼管）＋頂部キャップ */}
        <mesh position={[0, 1.24, 0]} material={mats.galv} castShadow={shadow}>
          <cylinderGeometry args={[0.032, 0.032, 2.52, 10]} />
        </mesh>
        <mesh position={[0, 2.51, 0]} material={mats.galv}>
          <cylinderGeometry args={[0.036, 0.036, 0.025, 10]} />
        </mesh>
        {/* 標識の裏板（アルミ板、45°回転したひし形）と取付リブ・Uボルト金具 */}
        <mesh position={[0, 2.15, 0.042]} rotation={[0, 0, Math.PI / 4]} material={mats.galv} castShadow={shadow}>
          <boxGeometry args={[0.555, 0.555, 0.008]} />
        </mesh>
        {[2.30, 2.00].map(y => (
          <group key={y} position={[0, y, 0]}>
            <mesh position={[0, 0, 0.030]} material={mats.galv}>
              <boxGeometry args={[0.42, 0.028, 0.018]} />
            </mesh>
            <mesh position={[0, 0, 0]} material={mats.galv}>
              <cylinderGeometry args={[0.038, 0.038, 0.032, 10]} />
            </mesh>
          </group>
        ))}
        <Suspense fallback={null}>
          <FloodSignFace shadow={shadow} />
        </Suspense>
      </group>
      <Crate side={shadow?1:-1}/>
    </group>
  )
}

/** 静的な小道具 */
export function Props() {
  const mats = useMats(1)
  const shadow = true
  const ref=useRef<Group>(null)
  useFrame(({camera})=>{if(ref.current)ref.current.visible=camera.matrixWorld.elements[14]>-55})
  const content = (
    <group ref={ref}>
      <Delineators mats={mats} shadow={shadow} />
      <Suspense fallback={null}><SunkenTruck shadow={shadow} /></Suspense>
      <Jizo mats={mats} shadow={shadow} />
      <SpawnProps mats={mats} shadow={shadow} />
    </group>
  )
  return (
    <>
      {content}
      <RigidBody type="fixed" colliders={false}>
        <CuboidCollider args={[0.38, 0.23, 0.26]} position={[-2.05, footprintHeight(-2.05, 9 - 1.6, .42) + 0.22, 1.6]} />
        <CuboidCollider args={[0.97, 1, 1.85]} position={[TRUCK.pos[0], 0.6, TRUCK.pos[2]]} rotation={[0, TRUCK.yaw + VAN_TURN, 0]} />
      </RigidBody>
    </>
  )
}

/** 暗闇に光る目。懐中電灯を向けると反射で光り、近づくと消える */
export function Eyes() {
  const ref = useRef<InstancedMesh>(null)
  const pairs = useMemo(() => {
    const r = rng(64)
    const list: { p: Vector3; yaw: number; phase: number; gone: boolean }[] = []
    let guard = 0
    while (list.length < 12 && guard++ < 200) {
      const side = r() < 0.6 ? 1 : -1
      const s = 12 + r() * (S_PORTAL - 10)
      const lat = side * (5 + r() * 10)
      const [x, , z] = toWorld(lat, s)
      if (hillHeight(x, z) > -0.3) continue
      const ground = side < 0 ? Math.max(bankHeight(lat, s), 0) : 0
      list.push({ p: new Vector3(x, ground + 0.15 + r() * 1.1, z), yaw: 0, phase: r() * 20, gone: false })
    }
    // トンネルの奥、崩れた土砂の上からのぞく目
    for (const [lat, ds, y] of [
      [-1.2, 4.5, 2.6],
      [1.6, 6.5, 3.6],
    ]) {
      const [x, , z] = toWorld(lat * (TUNNEL_HALF / 3.5), S_COLLAPSE + ds)
      list.push({ p: new Vector3(x, y, z), yaw: 0, phase: r() * 20, gone: false })
    }
    return list
  }, [])
  const geo = useMemo(() => new SphereGeometry(0.022, 8, 6), [])
  const mat = useMemo(() => makeRetroMaterial({ color: '#d9f27a', retro: 0.97, roughness: 0.2 }), [])
  const m = useMemo(() => new Matrix4(), [])
  const scale = useMemo(()=>new Vector3(),[])
  const cam = useMemo(() => new Vector3(), [])
  const tmp = useMemo(() => new Group(), [])

  useFrame(({ camera, clock }) => {
    const mesh = ref.current
    if (!mesh) return
    camera.getWorldPosition(cam)
    const t = clock.elapsedTime
    pairs.forEach((e, i) => {
      const d = e.p.distanceTo(cam)
      if (d < 7) e.gone = true // 近づくと逃げる（戻ってこない）
      const phase = (t + e.phase) % 7
      const s = e.gone ? 0 : reduceMotion ? 1 : smoothstep(.04,.17,Math.abs(phase-.17))
      tmp.position.copy(e.p)
      tmp.lookAt(cam.x, e.p.y, cam.z)
      for (let k = 0; k < 2; k++) {
        tmp.updateMatrix()
        m.makeTranslation((k - 0.5) * 0.075, 0, 0)
        m.premultiply(tmp.matrix)
        m.scale(scale.set(s, s * 0.8, s))
        mesh.setMatrixAt(i * 2 + k, m)
      }
    })
    mesh.instanceMatrix.needsUpdate = true
  })

  return <instancedMesh ref={ref} args={[geo, mat, pairs.length * 2]} frustumCulled={false} />
}

import { compact } from '../shared/quality'
import { DriftLeaves } from './DriftLeaves'
import { PlanarWater } from '../rendering/planar'
import { useUsers, useViewpoint } from '@xrift/world-components'
import { neutral } from '../rendering/weathering'
import { Ripples } from '../rendering/waves'
import { Group } from 'three'
import { useLayoutEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { CuboidCollider, RigidBody, TrimeshCollider } from '@react-three/rapier'
import {
  BufferAttribute,
  BufferGeometry,
  MeshStandardMaterial,
  Mesh,
  PlaneGeometry,
} from 'three'
import {
  PATH_LEN,
  ROAD_HALF,
  S_COLLAPSE,
  S_PORTAL,
  TUNNEL_HALF, LANE_HALF, smoothstep,
  WATER_Y,
  bankHeight,
  frameAt,
  hillHeight,
  roadHeight,
  toLocal,
} from '../shared/constants'
import { clipToWater, worldPatch } from '../rendering/materials'
import { mudTexture, rippleNormal } from '../rendering/textures'

/**
 * 道路座標のグリッド（lat0..lat1 × s0..s1）を、曲がった道に沿ったメッシュにする。
 */
export function ribbon(
  lat0: number,
  lat1: number,
  s0: number,
  s1: number,
  segLat: number,
  segS: number,
  h: (lat: number, s: number) => number,
  uvScale: [number, number] = [1, 1],
) {
  const cols = segLat + 1
  const rows = segS + 1
  const pos = new Float32Array(cols * rows * 3)
  const uv = new Float32Array(cols * rows * 2)
  for (let j = 0; j < rows; j++) {
    const s = s0 + ((s1 - s0) * j) / segS
    const f = frameAt(s)
    for (let i = 0; i < cols; i++) {
      const lat = lat0 + ((lat1 - lat0) * i) / segLat
      const k = j * cols + i
      pos[k * 3] = f.x + f.rx * lat
      pos[k * 3 + 1] = h(lat, s)
      pos[k * 3 + 2] = f.z + f.rz * lat
      uv[k * 2] = ((lat - lat0) / (lat1 - lat0)) * uvScale[0]
      uv[k * 2 + 1] = s / uvScale[1]
    }
  }
  const idx: number[] = []
  for (let j = 0; j < segS; j++) {
    for (let i = 0; i < segLat; i++) {
      const a = j * cols + i
      const b = a + 1
      const c = a + cols
      const d = c + 1
      // 上向きの面になるよう巻き順をそろえる（右方向 × 進行方向 = 上）
      idx.push(a, b, c, b, d, c)
    }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(pos, 3))
  g.setAttribute('uv', new BufferAttribute(uv, 2))
  g.setIndex(idx)
  g.computeVertexNormals()
  // 法線が下を向いていたら裏返す
  const n = g.attributes.normal
  if (n.getY(0) < 0) {
    for (let i = 0; i < idx.length; i += 3) {
      const t = idx[i + 1]
      idx[i + 1] = idx[i + 2]
      idx[i + 2] = t
    }
    g.setIndex(idx)
    g.computeVertexNormals()
  }
  g.computeBoundingSphere()
  return g
}

/** 高さ y の範囲に掛かる三角形だけを残す。返す rows は、行 j の三角形がどこから始まるか（描く範囲の指定用） */
function slice(g: BufferGeometry, across: number, along: number, keep: (lo: number, hi: number) => boolean) {
  const y = g.attributes.position, src = g.index!
  const idx: number[] = [], rows = [0]
  for (let j = 0; j < along; j++) {
    for (let k = j * across * 6; k < (j + 1) * across * 6; k += 3) {
      const a = src.getX(k), b = src.getX(k + 1), c = src.getX(k + 2)
      const ya = y.getY(a), yb = y.getY(b), yc = y.getY(c)
      if (keep(Math.min(ya, yb, yc), Math.max(ya, yb, yc))) idx.push(a, b, c)
    }
    rows.push(idx.length)
  }
  const part = new BufferGeometry()
  for (const name in g.attributes) part.setAttribute(name, g.attributes[name])
  part.setIndex(idx)
  part.boundingSphere = g.boundingSphere
  return { part, rows }
}

/** 半分水に沈んだ道路と、左岸の土手、トンネルの上の山（スタート後方の決壊〜対岸まで連続） */
const S_BACK = -18
function Ground() {
  const span = PATH_LEN - S_BACK
  const across=compact?40:84, along=Math.ceil(span*(compact?1.85:2.5))
  const road = useMemo(() => ribbon(-ROAD_HALF, ROAD_HALF, S_BACK, PATH_LEN, across, along, roadHeight, [1, 11.2]), [across,along])
  // 水中の路面だけを描く材質なので、画素ごとの計算で捨てられる三角形は最初から渡さない（見た目は同じ）。
  // 乾いた路面は、懐中電灯の当たり先を調べるのにも使うので削らない
  // 水中の路面は深さ .22 で完全に濁って見えなくなる（weathering.ts の diffuseColor.a）
  const below = useMemo(() => slice(road, across, along, (lo, hi) => lo <= WATER_Y + .001 && hi >= -.221), [road, across, along])
  const bank = useMemo(
    () =>
      ribbon(
        -ROAD_HALF - 9.5,
        -ROAD_HALF + 0.02,
        S_BACK,
        S_PORTAL + 1,
        compact ? 44 : 76,
        Math.ceil((S_PORTAL + 1 - S_BACK) * (compact ? 1.8 : 3.2)),
        bankHeight,
        [1, 5],
      ),
    [],
  )
  const hill = useMemo(() => {
    // トンネルの上の山（外から見えるのは入口付近と遠景のシルエット）
    const N = 78
    const minX = -45
    const maxX = 50
    const minZ = -70
    const maxZ = -15
    const cols = N + 1
    const rows = N + 1
    const pos = new Float32Array(cols * rows * 3)
    const uv = new Float32Array(cols * rows * 2)
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const x = minX + ((maxX - minX) * i) / N
        const z = minZ + ((maxZ - minZ) * j) / N
        const k = j * cols + i
        pos[k * 3] = x
        pos[k * 3 + 1] = hillHeight(x, z)
        pos[k * 3 + 2] = z
        uv[k * 2] = x / 6
        uv[k * 2 + 1] = z / 6
      }
    }
    const idx: number[] = []
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const a = j * cols + i
        // 坑門の開口を、急斜面を補間する三角形が塞がないようにする
        const p = toLocal(pos[a * 3], pos[a * 3 + 2])
        if (Math.abs(p.s - S_PORTAL) < 3 && Math.abs(p.lat) < TUNNEL_HALF + 1.65) continue
        idx.push(a, a + cols, a + 1, a + 1, a + cols, a + cols + 1)
      }
    }
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(pos, 3))
    g.setAttribute('uv', new BufferAttribute(uv, 2))
    g.setIndex(idx)
    g.computeVertexNormals()
    g.computeBoundingSphere()
    return g
  }, [])

  const outside=useRef<Group>(null)
  useFrame(({camera})=>{if(outside.current)outside.current.visible=camera.matrixWorld.elements[14]>-55})
  const side = 1
  const mats = useMemo(() => {
    const map=neutral
    const dry = clipToWater(new MeshStandardMaterial({ map, roughness: 0.9, color: '#c9c3b6' }), side, 'road-dry')
    // 水没した路面を先に描き、水面側で水深と濁度に応じて透かす
    const wet = worldPatch(new MeshStandardMaterial({ map, roughness: 0.25, transparent:true, depthWrite: false }), {
      clip: -1,
      key: 'road-wet',
    })
    const mud = clipToWater(new MeshStandardMaterial({ map: mudTexture(), color: '#a39a86', roughness: 0.72 }), side, 'mud')
    const hillMat = clipToWater(new MeshStandardMaterial({ map: mudTexture(), color: '#5e6650', roughness: 0.95 }), side, 'hill')
    return { dry, wet, mud, hillMat }
  }, [side])

  useFrame(({camera})=>{
    const e=camera.matrixWorld.elements
    const s=toLocal(e[12],e[14]).s
    const reach=compact?31:49
    const start=Math.max(0,Math.floor(((s-reach-S_BACK)*along)/span))
    const end=Math.min(along,Math.ceil(((s+reach-S_BACK)*along)/span))
    road.setDrawRange(start*across*6,(end-start)*across*6)
    const {part,rows}=below
    part.setDrawRange(rows[start],Math.max(0,rows[end]-rows[start]))
  })
  return (
    <group>
      {/* 地面はいちばん重い材質なので、手前の物を描いた後に描く（隠れる画素の計算を省く。見た目は同じ） */}
      <mesh geometry={road} material={mats.dry} receiveShadow renderOrder={3} />
      <mesh userData={{swampSkipReflection:true}} geometry={below.part} material={mats.wet} receiveShadow renderOrder={1} />
      <group ref={outside}>
      <mesh geometry={bank} material={mats.mud} receiveShadow renderOrder={3} />
      <mesh geometry={hill} material={mats.hillMat} renderOrder={3} />
      </group>
    </group>
  )
}

/** 水面と、低解像度の平面反射 */
// 中央の等間隔部分だけを細分化。周辺は遠景まで一枚で覆う。
const waterSegments=compact?64:96
const spacing=16/waterSegments
function waterGrid(){
  const grid=new PlaneGeometry(2,2,waterSegments,waterSegments)
  const pos=grid.attributes.position
  const spread=(v:number)=>v*8+Math.sign(v)*212*(Math.max(0,Math.abs(v)-.73)/.27)**4
  for(let i=0;i<pos.count;i++)pos.setXY(i,spread(pos.getX(i)),spread(pos.getY(i)))
  grid.computeBoundingSphere()
  return grid
}

function Water() {
  const sheet=useRef<Mesh>(null)
  const grid=useMemo(waterGrid,[])
  const {getLocalMovement}=useUsers()
  const {getViewpoint}=useViewpoint()
  const waves = useMemo(()=>new Ripples(),[])
  const planar=useMemo(()=>new PlanarWater(),[])
  useLayoutEffect(()=>()=>planar.dispose(),[planar])
  const normal = useMemo(() => rippleNormal(), [])
  const mat = useMemo(() => {
    const water=worldPatch(
      new MeshStandardMaterial({
        color: '#0a100d',
        roughness: 0.213,
        metalness: 0,
        normalMap: normal,
        transparent: true,
        opacity: 0.58,
        depthWrite: false,
      }),
      { key: 'water' },
    )
    const prev=water.onBeforeCompile
    water.onBeforeCompile=(shader,renderer)=>{
      prev.call(water,shader,renderer)
      Object.assign(shader.uniforms,planar.uniforms)
    }
    return water
  }, [normal,planar])

  useFrame(({camera,gl,scene,clock}, dt) => {
    const p=camera.matrixWorld.elements
    const feet=getViewpoint()==='third-person' ? getLocalMovement()?.position : null
    if(feet)waves.update(feet.x,feet.y+1.5,feet.z,dt)
    else waves.update(p[12],p[13],p[14],dt)
    planar.update(gl,scene,camera,clock.elapsedTime,dt)
    // 格子単位で追従させ、カメラ移動中も近景の波形を地面に固定する。
    sheet.current?.position.set(Math.round(p[12]/spacing)*spacing,WATER_Y,Math.round(p[14]/spacing)*spacing)
  })

  return (
    <mesh ref={sheet} geometry={grid} name="swamp-water" receiveShadow userData={{swampSkipReflection:true,reflection:planar.stats}} rotation={[-Math.PI / 2, 0, 0]} material={mat} renderOrder={2} />
  )
}

/** 道路座標の左右の境界（外は土手〜水際、トンネル内は壁） */
function latBounds(s: number): [number, number] {
  // 坑門は中心線の1.2 m手前に張り出す。外の通行幅は変えず手前から壁に沿わせる。
  const t=smoothstep(S_PORTAL-5.5,S_PORTAL-1.65,s)
  const limit=TUNNEL_HALF-.105
  return [-limit*t-(ROAD_HALF+2)*(1-t),limit*t+(ROAD_HALF+.5)*(1-t)]
}

function toTrimesh(g: BufferGeometry) {
  return {
    vertices: new Float32Array(g.attributes.position.array),
    indices: new Uint32Array(g.index!.array),
  }
}

/** 歩ける面と、一本道から外れないための見えない壁 */
function Colliders() {
  const parts = useMemo(() => {
    const floor = ribbon(-ROAD_HALF-2.0, ROAD_HALF+0.5, -1.2, PATH_LEN, 32, Math.ceil(PATH_LEN+1.2), (lat, s) => {
      let y: number
      if (s>=S_PORTAL-1.2 && Math.abs(lat)>LANE_HALF) y=.25
      else if (lat < -ROAD_HALF) y = Math.max(bankHeight(lat, s), roadHeight(-ROAD_HALF, s) - 0.05)
      else if (lat > ROAD_HALF) y = roadHeight(ROAD_HALF, s) - 0.05
      else y = roadHeight(lat, s)
      return Math.max(y, WATER_Y - 0.12)
    })
    // 背後（倒木の山の手前）と崩落地点のふた
    const cap = (s: number) => {
      const f = frameAt(s)
      const [l0, l1] = latBounds(s)
      const p = (lat: number, y: number) => [f.x + f.rx * lat, y, f.z + f.rz * lat]
      return {
        vertices: new Float32Array([...p(l0 - 1, -1), ...p(l1 + 1, -1), ...p(l0 - 1, 5), ...p(l1 + 1, 5)]),
        indices: new Uint32Array([0, 1, 2, 1, 3, 2]),
      }
    }
    return [toTrimesh(floor), cap(-0.75), cap(S_COLLAPSE - 3.8)]
  }, [])

  // 床と壁の箱（道に沿って並べる）。三角メッシュの当たり判定が効かない環境でも落ちないように
  const boxes = useMemo(() => {
    const list: { pos: [number, number, number]; yaw: number; half: [number, number, number] }[] = []
    const STEP = 1
    for (let s = -1; s <= S_COLLAPSE - 3; s += STEP) {
      const f = frameAt(s)
      const [l0, l1] = latBounds(s)
      const mid = (l0 + l1) / 2
      const top = Math.max(roadHeight(0.4, s), WATER_Y - 0.12) - 0.03
      const at = (lat: number, y: number): [number, number, number] => [f.x + f.rx * lat, y, f.z + f.rz * lat]
      list.push({ pos: at(mid, top - 0.15), yaw: f.yaw, half: [(l1 - l0) / 2 + 0.4, 0.15, STEP * 0.6] })
      list.push({ pos: at(l0 - 0.2, 2), yaw: f.yaw, half: [0.2, 3, STEP * 0.6] })
      list.push({ pos: at(l1 + 0.2, 2), yaw: f.yaw, half: [0.2, 3, STEP * 0.6] })
    }
    return list
  }, [])

  return (
    <RigidBody type="fixed" colliders={false}>
      {parts.map((p, i) => (
        <TrimeshCollider key={i} args={[p.vertices, p.indices]} />
      ))}
      {boxes.map((b, i) => (
        <CuboidCollider key={`b${i}`} args={b.half} position={b.pos} rotation={[0, b.yaw, 0]} />
      ))}
    </RigidBody>
  )
}

export function Swamp() {
  return (
    <group>
      <Ground />
      <Water />
      <DriftLeaves />
      <Colliders />
    </group>
  )
}


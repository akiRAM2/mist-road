import { VoltageDip } from '../shared/dimming'
import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import {
  AdditiveBlending,
  BufferGeometry,
  DoubleSide,
  CylinderGeometry,
  Euler,
  Matrix4,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  Quaternion,
  SpotLight,
  Sprite,
  SpriteMaterial,
  Vector3,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { LAMP_POS, PALETTE, bankHeight, noise2, rng } from '../shared/constants'
import { lamp } from '../rendering/beams'
import { appendCacheKey, clipToWater, makeRetroMaterial, grimed } from '../rendering/materials'
import { hazardSleeveTexture, concretePoleBumpTexture, concretePoleTexture, glowTexture, mudTexture, poleTagTexture } from '../rendering/textures'
import { LAMP_BAND_Y, LAMP_TUBE, lampParts, poleRadius } from './lampParts'
import { securityBodyTexture, securityCoverTexture, securityTubeTexture } from './securityLight'
import { LampMoths } from './LampMoths'
import { PoleGrass } from '../vegetation/PoleGrass'
import { rockGeometry, rockMaterial } from '../terrain/rocks'

const LAMP_COLOR = '#' + PALETTE.lamp.getHexString()

/**
 * スタート地点の街灯（古いコンクリート柱 + 柱に直付けした蛍光灯の防犯灯）。
 * 時々ちらつく。光はここまでで、この先は懐中電灯がないと歩けない。
 */
const poleR = poleRadius
/** トラ柄の反射シート：黄色の帯だけがプリズム反射層、黒は印刷インクで反射しない */
function yellowOnlyRetro<M extends MeshStandardMaterial>(m: M) {
  const prev = m.onBeforeCompile
  m.onBeforeCompile = (shader, renderer) => {
    prev.call(m, shader, renderer)
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      float tape = smoothstep(.06, .16, diffuseColor.r - diffuseColor.b);`)
  }
  return appendCacheKey(m, 'yellow-retro')
}

/**
 * 防犯灯のすぐ下の柱の面に落ちる光（ライトを 1 灯増やさずに、柱のマテリアルだけで足す）。
 * スポットライトは道へ向けてあるので、灯具の真横・真下の柱は円錐の外で暗くなり、灯具が宙に浮いて見える。
 * 透明カバーから横・下へ漏れる光を、距離の 2 乗で弱まる自発光として柱にだけ加える。上は本体で遮られる。
 */
const spill = { uSpill: { value: 1 }, uSpillPos: { value: new Vector3() }, uSpillColor: { value: PALETTE.lamp.clone() } }
function lampSpill<M extends MeshStandardMaterial>(m: M) {
  const prev = m.onBeforeCompile
  m.onBeforeCompile = (shader, renderer) => {
    prev.call(m, shader, renderer)
    Object.assign(shader.uniforms, spill)
    shader.vertexShader = 'varying vec3 vSpillP, vSpillN;\n' + shader.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
      vSpillP = (modelMatrix * vec4(transformed, 1.)).xyz;
      vSpillN = normalize(mat3(modelMatrix) * objectNormal);`)
    shader.fragmentShader = 'uniform float uSpill; uniform vec3 uSpillPos, uSpillColor; varying vec3 vSpillP, vSpillN;\n' +
      shader.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      {
        vec3 L = uSpillPos - vSpillP;
        float d = length(L);
        float facing = .25 + .75 * max(dot(normalize(vSpillN), L / max(d, .001)), 0.);
        float below = smoothstep(.12, -.25, vSpillP.y - uSpillPos.y);
        totalEmissiveRadiance += diffuseColor.rgb * uSpillColor * (uSpill * .55 * facing * below / (1. + d * d * 9.));
      }`)
  }
  return appendCacheKey(m, 'lamp-spill')
}

/** 電柱の根元まわりの不規則な土盛りと転石（実地面の起伏 bankHeight に密着） */
function buildPoleBaseDetails() {
  const px = LAMP_POS[0]
  const pz = LAMP_POS[2]
  // 不規則にうねった根元の土盛りリング（柱の根元から半径 ~0.68m まで自然に土手へ溶け込む）
  const segA = 36
  const segR = 5
  const g = new CylinderGeometry(poleR(0.28) + 0.015, poleR(0.28) + 0.68, 0.14, segA, segR, true)
  const pos = g.attributes.position
  for (let i = 0; i < pos.count; i++) {
    const lx = pos.getX(i)
    const lz = pos.getZ(i)
    const rad = Math.hypot(lx, lz)
    const ang = Math.atan2(lz, lx)
    const t = Math.min(1, Math.max(0, (rad - (poleR(0.28) + 0.015)) / 0.665))
    const wob = 1 + 0.22 * noise2(Math.cos(ang) * 2.1 + 1.3, Math.sin(ang) * 2.1 - 0.7)
    const rx = lx * (1 + (wob - 1) * t)
    const rz = lz * (1 + (wob - 1) * t)
    const wx = px + rx
    const wz = pz + rz
    const gy = bankHeight(wx, 9 - wz)
    const mound = (1 - t) * (1 - t) * (0.11 + 0.045 * noise2(wx * 4.5, wz * 4.5))
    const edgeDrop = t > 0.82 ? -0.04 * ((t - 0.82) / 0.18) : 0
    pos.setXYZ(i, rx, gy + mound + edgeDrop, rz)
  }
  g.computeVertexNormals()

  // 電柱のふもとに半埋めになった大小の転石・砕石
  const r = rng(73109)
  const shapes = [11, 23, 37, 52].map(s => rockGeometry(s, 7))
  const stones: BufferGeometry[] = []
  const m = new Matrix4(), q = new Quaternion(), e = new Euler()
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + (r() - 0.5) * 0.45
    const dist = i < 7 ? 0.26 + r() * 0.42 : 0.65 + r() * 1.15
    const rx = Math.cos(a) * dist
    const rz = Math.sin(a) * dist
    const wx = px + rx
    const wz = pz + rz
    if (wx > -2.65) continue
    const gy = bankHeight(wx, 9 - wz)
    const size = i < 4 ? 0.11 + r() * 0.13 : 0.045 + r() ** 1.6 * 0.11
    const sy = size * (0.42 + r() * 0.36)
    q.setFromEuler(e.set(r() * 6, r() * 6, r() * 6))
    m.compose(new Vector3(rx, gy + sy * 0.22, rz), q, new Vector3(size * (0.9 + r() * 0.55), sy, size * (0.85 + r() * 0.55)))
    stones.push(shapes[i % 4].clone().applyMatrix4(m))
  }
  return { mound: g, stones: mergeGeometries(stones)! }
}

export function StreetLamp() {
  const lightRef = useRef<SpotLight>(null)
  const glowRef = useRef<Sprite>(null)
  const target = useMemo(() => {
    const o = new Object3D()
    o.position.set(0.9, -5.6, -0.6)
    return o
  }, [])
  const side = 1
  const parts = useMemo(lampParts, [])
  const baseDetails = useMemo(buildPoleBaseDetails, [])

  const mats = useMemo(
    () => ({
      pole: lampSpill(clipToWater(new MeshStandardMaterial({ map: concretePoleTexture(), bumpMap: concretePoleBumpTexture(), bumpScale: 1.5, roughness: 0.93 }), side, 'pole')),
      steel: clipToWater(grimed(new MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.55 })), side, 'lampsteel'),
      housing: clipToWater(grimed(new MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.2 })), side, 'lamphousing'),
      wire: clipToWater(new MeshStandardMaterial({ color: '#141414', roughness: 0.5 }), side, 'wire'),
      cap: clipToWater(grimed(new MeshStandardMaterial({ color: '#232322', roughness: 0.55 })), side, 'polecap'),
      socket: clipToWater(grimed(new MeshStandardMaterial({ color: '#141210', roughness: 0.8 })), side, 'polesock'),
      band: clipToWater(grimed(new MeshStandardMaterial({ color: '#8d8f8e', roughness: 0.4, metalness: 0.8 })), side, 'poleband'),
      sleeve: yellowOnlyRetro(clipToWater(makeRetroMaterial({ map: hazardSleeveTexture(), color: '#beb59a', tapeMask: true, retro: .94, returnGain: 8.8, roughness: .42 }), side, 'polesleeve')),
      soil: clipToWater(new MeshStandardMaterial({ map: mudTexture(), color: '#a39a86', roughness: 0.72 }), side, 'mud'),
      stones: rockMaterial({ vertexColors: false, side, scale: 2.0 }),
      tag: clipToWater(new MeshStandardMaterial({ map: poleTagTexture(), roughness: 0.5, metalness: .2 }), side, 'poletag'),
      // 発光管はトーンマップを通して白飛びの量を抑え、ブルームを弱くする。両端の口金と黒ずみはテクスチャ
      bulb: new MeshBasicMaterial({ color: LAMP_COLOR, map: securityTubeTexture() }),
      // 防犯灯の本体（ASA 樹脂）と、ランプソケット
      flBody: clipToWater(new MeshStandardMaterial({ map: securityBodyTexture(), roughness: .62, metalness: 0 }), side, 'flbody'),
      flSocket: clipToWater(grimed(new MeshStandardMaterial({ color: '#a3a198', roughness: .7 })), side, 'flsocket'),
      // 透明アクリルのカバー。中の管の光で内側から照らされるぶんを弱い自発光で足す
      flCover: clipToWater(new MeshStandardMaterial({
        map: securityCoverTexture(), transparent: true, depthWrite: false, side: DoubleSide,
        roughness: .18, metalness: 0, emissive: LAMP_COLOR, emissiveIntensity: .32, emissiveMap: securityCoverTexture(),
      }), side, 'flcover'),
    }),
    [side],
  )
  const glowMat = useMemo(
    () =>
      new SpriteMaterial({
        map: glowTexture(),
        color: LAMP_COLOR,
        transparent: true,
        opacity: 0.36,
        blending: AdditiveBlending,
        depthWrite: false,
      }),
    [],
  )

  spill.uSpillPos.value.set(LAMP_POS[0] + LAMP_TUBE[0], LAMP_TUBE[1] - .05, LAMP_POS[2] + LAMP_TUBE[2])
  const supply = useRef(new VoltageDip(4))
  useFrame((_,dt) => {
    const p = supply.current.step(dt)
    lamp.power = p
    if (lightRef.current) lightRef.current.intensity = 63 * p
    mats.bulb.color.set(LAMP_COLOR).multiplyScalar(0.25 + 0.75 * p)
    mats.flCover.emissiveIntensity = .32 * p
    spill.uSpill.value = p
    glowMat.opacity = 0.42 * p
  })

  const content = (
    <>
    <group position={LAMP_POS}>
      {/* コンクリート柱・腕金・碍子・防犯灯・電線 */}
      <mesh geometry={parts.pole} material={mats.pole} castShadow receiveShadow />
      <mesh geometry={parts.cap} material={mats.cap} castShadow />
      {/* 埋め込みナットの穴（足場ボルトを抜いた所も含む） */}
      {parts.sockets.map(([x, y, z], i) => (
        <mesh key={i} position={[x, y, z]} rotation={[0, Math.atan2(x, z), 0]} material={mats.socket}>
          <circleGeometry args={[.013, 10]} />
        </mesh>
      ))}
      {/* ステンレスのバンド（幅 19 mm） */}
      {parts.bands.map(y => (
        <mesh key={y} position={[0, y, 0]} material={mats.band}>
          <cylinderGeometry args={[poleR(y + .01) + .0025, poleR(y - .01) + .0025, .019, 48, 1, true]} />
        </mesh>
      ))}
      {/* 防犯灯を留めるコンクリート柱用バンド（溶融亜鉛めっき、板幅 30 mm） */}
      <mesh position={[0, LAMP_BAND_Y, 0]} material={mats.band}>
        <cylinderGeometry args={[poleRadius(LAMP_BAND_Y + .015) + .004, poleRadius(LAMP_BAND_Y - .015) + .004, .03, 40, 1, true]} />
      </mesh>
      {/* 道路側の反射シート（黄と黒の斜めじま、地上 0.3〜1.5 m） */}
      <mesh position={[0, .9, 0]} material={mats.sleeve}>
        <cylinderGeometry args={[poleR(1.5) + .002, poleR(.3) + .002, 1.2, 48, 1, true]} />
      </mesh>
      {/* 根元の不規則な土盛りと半埋めの転石 */}
      <mesh geometry={baseDetails.mound} material={mats.soil} receiveShadow />
      <mesh geometry={baseDetails.stones} material={mats.stones} castShadow receiveShadow />
      <mesh geometry={parts.steel} material={mats.steel} castShadow />
      <mesh geometry={parts.housing} material={mats.housing} castShadow />
      {/* 蛍光灯の防犯灯：本体・ソケット・FL20 の管・透明カバー（カバーは最後に描く） */}
      <mesh geometry={parts.fixture.body} material={mats.flBody} castShadow />
      <mesh geometry={parts.fixture.socket} material={mats.flSocket} />
      <mesh geometry={parts.fixture.tube} material={mats.bulb} />
      <mesh geometry={parts.fixture.cover} material={mats.flCover} renderOrder={2} />
      <mesh geometry={parts.wires} material={mats.wire} />
      {/* 番号札：柱の曲面に沿って曲げた板を、上下のステンレスバンドで巻き付けて留める */}
      <mesh position={[0, 2.1, 0]} material={mats.tag}>
        <cylinderGeometry args={[poleR(2.23) + .003, poleR(1.97) + .003, .26, 12, 1, true, -.375, .75]} />
      </mesh>
      {[1.955, 2.245].map(y => (
        <mesh key={y} position={[0, y, 0]} material={mats.steel}>
          <cylinderGeometry args={[poleR(y + .007) + .005, poleR(y - .007) + .005, .014, 32, 1, true]} />
        </mesh>
      ))}
      <sprite ref={glowRef} position={[LAMP_TUBE[0], LAMP_TUBE[1] - .04, 0]} scale={[2.1, 2.1, 1]} material={glowMat} />
      <LampMoths />

          <spotLight
            ref={lightRef}
            position={[LAMP_TUBE[0], LAMP_TUBE[1] - .03, 0]}
            target={target}
            color={LAMP_COLOR}
            intensity={63}
            distance={24}
            angle={0.95}
            penumbra={0.75}
            decay={1.6}
          />
          <primitive object={target} position={[1.1 + 0.9, 5.4 - 5.6, -0.6]} />

    </group>
    <PoleGrass />
    </>
  )

  return content
}

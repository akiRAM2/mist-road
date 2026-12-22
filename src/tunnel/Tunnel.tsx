import { Barriers } from './Barriers'
import { Missing } from '../road/Missing'
import { ManekiNeko } from './ManekiNeko'
import { CreditsPlate } from './CreditsPlate'
import { useFrame } from '@react-three/fiber'
import { useGLTF } from '@react-three/drei'
import { useXRift } from '@xrift/world-components'
import type { Group, Mesh } from 'three'
import { Suspense, useLayoutEffect, useMemo, useRef } from 'react'
import {
  BoxGeometry,
  CatmullRomCurve3,
  CylinderGeometry,
  CircleGeometry,
  TubeGeometry,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  ExtrudeGeometry,
  IcosahedronGeometry,
  LatheGeometry,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  MeshLambertMaterial,
  Path,
  Quaternion,
  Shape,
  Vector2,
  Vector3,
  type Material,
} from 'three'
import {
  PATH_LEN,
  LANE_HALF, WALL_TOP, PORTAL_NAME_Y, PHONE_OFFSET,
  S_COLLAPSE,
  S_PORTAL,
  S_TUNNEL_END,
  WING,
  TUNNEL_HALF,
  frameAt,
  noise2,
  rng,
  roadHeight,
  smoothstep,
} from '../shared/constants'
import { clipToWater, makeRetroMaterial, grimed } from '../rendering/materials'
import { lensTexture, masonryTextures, dressedStoneTextures, collapseSignTexture, phoneSignTexture, plaqueTexture, redPaintTexture, stripeTexture, tunnelTexture } from '../rendering/textures'

import { compact } from '../shared/quality'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { shideMesh } from './shide'
import { buildHandprints } from './handprints'
import { Batch, HANDSET_AT, PHONE_S, cableDetail, collapseDetail, phoneDetail, portalDetail } from './tunnelDetails'
import { buildPortalStoneTrim } from './portalTrim'
import { portalReliefGeometry } from './portalRelief'

const CURB_Y = 0.25

/** トンネルの断面（左下 → アーチ → 右下）。lat, y */
function profile(): [number, number][] {
  // 角の点は二重にして法線を分ける（縁石・歩道・壁の境を丸めない）
  const pts: [number, number][] = [
    [-LANE_HALF, -0.35],
    [-LANE_HALF, CURB_Y],
    [-LANE_HALF, CURB_Y],
    [-TUNNEL_HALF, CURB_Y],
    [-TUNNEL_HALF, CURB_Y],
    [-TUNNEL_HALF, WALL_TOP],
  ]
  const seg = 18
  for (let i = 1; i < seg; i++) {
    const a = Math.PI - (Math.PI * i) / seg
    pts.push([Math.cos(a) * TUNNEL_HALF, WALL_TOP + Math.sin(a) * TUNNEL_HALF])
  }
  pts.push([TUNNEL_HALF, WALL_TOP], [TUNNEL_HALF, CURB_Y], [TUNNEL_HALF, CURB_Y], [LANE_HALF, CURB_Y], [LANE_HALF, CURB_Y], [LANE_HALF, -0.35])
  return pts
}

/** 覆工ブロックの長さ（打ち継ぎ目の間隔, m） */
export const LINING_BLOCK = 10.5
/** 断面を道に沿って押し出す（内側を向いた面）。
 *  relief: 覆工の打ち継ぎ目の溝と段差、型枠ごとのうねり、漏水で欠けた跡を実際の形として付ける */
function sweep(prof0: [number, number][], s0: number, s1: number, step: number, relief = false) {
  // 断面を細かく分ける（壁と天井だけ。凹凸を乗せるため）
  const prof: [number, number][] = []
  const wallPt = (p: [number, number]) => Math.abs(p[0]) > LANE_HALF + 0.1 && p[1] > CURB_Y + 0.01
  for (let i = 0; i < prof0.length; i++) {
    if (relief && i > 0 && wallPt(prof0[i]) && wallPt(prof0[i - 1])) {
      const [x0, y0] = prof0[i - 1], [x1, y1] = prof0[i]
      const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / (compact ? .3 : .17)))
      for (let k = 1; k < n; k++) prof.push([x0 + (x1 - x0) * k / n, y0 + (y1 - y0) * k / n])
    }
    prof.push(prof0[i])
  }
  // 道に沿った位置：等間隔に、打ち継ぎ目の両脇の点を足す
  const ss: number[] = []
  for (let v = s0; v < s1; v += relief ? (compact ? .35 : .22) : step) ss.push(v)
  ss.push(s1)
  if (relief) for (let j = s0 + LINING_BLOCK; j < s1; j += LINING_BLOCK) for (const d of [-.05, -.02, .02, .05]) ss.push(j + d)
  ss.sort((x, y) => x - y)
  const rows = ss.length
  const cols = prof.length
  const pos = new Float32Array(rows * cols * 3)
  const uv = new Float32Array(rows * cols * 2)
  const len: number[] = [0]
  for (let i = 1; i < cols; i++) len.push(len[i - 1] + Math.hypot(prof[i][0] - prof[i - 1][0], prof[i][1] - prof[i - 1][1]))
  // 漏水で欠けた跡（いくつかの場所で、表面が 2〜5 cm 剥がれて奥へ下がる）
  const spalls: [number, number, number, number][] = []
  if (relief) for (let k = 0; k < 14; k++) {
    const r = (n: number) => (Math.sin(k * 127.1 + n * 311.7) * 43758.5453) % 1
    spalls.push([s0 + 3 + Math.abs(r(1)) * (s1 - s0 - 6), (r(2) < 0 ? -1 : 1), .6 + Math.abs(r(3)) * 2.6, .25 + Math.abs(r(4)) * .45])
  }
  for (let j = 0; j < rows; j++) {
    const s = ss[j]
    const f = frameAt(s)
    for (let i = 0; i < cols; i++) {
      const [lat, y] = prof[i]
      const wall = Math.abs(lat) > LANE_HALF + 0.1
      // 外向き（奥へ）を正とする押し出し量 m
      let d = wall ? 0.008 * TUNNEL_HALF * noise2(s * 0.3, y * 0.45) : 0
      if (relief && wall && y > CURB_Y + .01) {
        const base = smoothstep(CURB_Y, CURB_Y + .25, y)
        const blk = Math.floor((s - s0) / LINING_BLOCK)
        // ブロックごとに型枠のずれで 0.5〜1 cm の段差、打設のうねり
        d += base * (.006 * noise2(blk * 3.1, lat * .2) + .009 * noise2(s * .55 + blk, y * .8 + lat))
        // 打ち継ぎ目の溝（幅 4 cm・深さ 2 cm、縁は少し欠けている）
        const jd = Math.abs(((s - s0) % LINING_BLOCK + LINING_BLOCK) % LINING_BLOCK - (((s - s0) % LINING_BLOCK) > LINING_BLOCK / 2 ? LINING_BLOCK : 0))
        d += base * .022 * smoothstep(.045, .015, jd + .01 * noise2(y * 6, s))
        for (const [sc, side, yc, rad] of spalls) {
          if (Math.sign(lat) !== side) continue
          const q = Math.hypot((s - sc) / 1.3, y - yc) / rad + .35 * noise2(s * 4, y * 4)
          d += .04 * smoothstep(1, .55, q)
        }
      }
      const r = (Math.abs(lat) + (wall ? d : 0)) / Math.abs(lat || 1)
      // 天井の円弧は中心から放射方向に、側壁は横に押す
      let px = lat, py = y
      if (wall && y > WALL_TOP) {
        const cx = lat, cy = y - WALL_TOP, rr = Math.hypot(cx, cy)
        px = cx * (rr + d) / rr; py = WALL_TOP + cy * (rr + d) / rr
      } else if (wall) px = lat * r
      const k = j * cols + i
      pos[k * 3] = f.x + f.rx * px
      pos[k * 3 + 1] = py
      pos[k * 3 + 2] = f.z + f.rz * px
      uv[k * 2] = len[i] / 4
      uv[k * 2 + 1] = s / 10
    }
  }
  const idx: number[] = []
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < cols - 1; i++) {
      const a = j * cols + i
      idx.push(a, a + 1, a + cols, a + 1, a + cols + 1, a + cols)
    }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(pos, 3))
  g.setAttribute('uv', new BufferAttribute(uv, 2))
  g.setIndex(idx)
  g.computeVertexNormals()
  // 天井の法線が下（内側）を向くようにそろえる
  const top = Math.floor(cols / 2)
  if (g.attributes.normal.getY(top) > 0) {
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

/** 視線誘導標の部品。壁が x=0、反射面が +z を向く */
function reflectorGeometry() {
  const flat = (g: BufferGeometry) => (g.index ? g.toNonIndexed() : g)
  const cx = 0.085 // 反射体の中心（壁からの距離）
  // 反射体のケース：縁が少し立ち上がった浅い皿。外側から内側へ点を並べ、面が外を向くようにする
  const cup = new LatheGeometry([
    new Vector2(0.001, -0.004), new Vector2(0.05, -0.004), new Vector2(0.056, 0.0), new Vector2(0.057, 0.012),
    new Vector2(0.055, 0.018), new Vector2(0.05, 0.019), new Vector2(0.047, 0.016),
  ].reverse(), 28).rotateX(Math.PI / 2).translate(cx, 0, 0)
  const body = mergeGeometries([
    // 壁のアンカー台座（2 本のボルト）
    flat(new BoxGeometry(0.008, 0.15, 0.06).translate(0.004, 0, -0.018)),
    flat(new CylinderGeometry(0.009, 0.009, 0.012, 6).rotateZ(Math.PI / 2).translate(0.012, 0.05, -0.018)),
    flat(new CylinderGeometry(0.009, 0.009, 0.012, 6).rotateZ(Math.PI / 2).translate(0.012, -0.05, -0.018)),
    // L 金具：壁から出る腕と、反射体の背板
    flat(new BoxGeometry(0.035, 0.035, 0.005).translate(0.025, 0, -0.03)),
    flat(new BoxGeometry(0.006, 0.035, 0.03).translate(0.04, 0, -0.018)),
    flat(new BoxGeometry(0.13, 0.12, 0.005).translate(cx, 0, -0.0065)),
    flat(cup),
    // 背板を留めるボルトの頭
    flat(new CylinderGeometry(0.006, 0.006, 0.006, 6).rotateX(Math.PI / 2).translate(cx - 0.055, 0.05, -0.002)),
    flat(new CylinderGeometry(0.006, 0.006, 0.006, 6).rotateX(Math.PI / 2).translate(cx + 0.055, -0.05, -0.002)),
  ])!
  const lens = new CircleGeometry(0.047, 32).translate(cx, 0, 0.0165)
  return { body, lens }
}

/** 右の壁用に左右反転（面の向きを保つため三角形の巡回も反転） */
function mirrorX(g: BufferGeometry) {
  const m = (g.index ? g.toNonIndexed() : g.clone()).scale(-1, 1, 1)
  for (const name of Object.keys(m.attributes)) {
    const a = m.attributes[name]
    for (let i = 0; i < a.count; i += 3) {
      for (let k = 0; k < a.itemSize; k++) {
        const t = a.getComponent(i + 1, k)
        a.setComponent(i + 1, k, a.getComponent(i + 2, k))
        a.setComponent(i + 2, k, t)
      }
    }
  }
  return m
}

/** 道路座標の姿勢（位置 + 進行方向へのヨー）を行列に */
function poseAt(lat: number, s: number, y: number, extraYaw = 0, tilt: [number, number] = [0, 0], scale = 1) {
  const f = frameAt(s)
  const m = new Matrix4()
  const q = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), f.yaw + extraYaw)
  const qt = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), tilt[0])
  const qr = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), tilt[1])
  q.multiply(qt).multiply(qr)
  m.compose(new Vector3(f.x + f.rx * lat, y, f.z + f.rz * lat), q, new Vector3(scale, scale, scale))
  return m
}

function Instanced({
  geometry,
  material,
  matrices,
  shadow = false,
}: {
  geometry: BufferGeometry
  material: Material
  matrices: Matrix4[]
  shadow?: boolean
}) {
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
 * 覆工コンクリートの見た目を、タイルの繰り返しが目立たないよう壁ごとに崩す。
 * 3 通りの縮尺でテクスチャを引いて大きなノイズで混ぜ、しみ・白い析出の筋・足元の湿りを重ねる。
 * 苔は坑口から奥へ進むほど濃く広くなり、足元の湿った帯と水の筋に沿って生える。
 */
function weatherLining<T extends Material>(mat: T): T {
  const prev = mat.onBeforeCompile
  const portal = frameAt(S_PORTAL)
  mat.onBeforeCompile = (shader, renderer) => {
    prev.call(mat, shader, renderer)
    shader.uniforms.uPortalXZ = { value: new Vector2(portal.x, portal.z) }
    shader.uniforms.uTunnelLen = { value: (S_COLLAPSE - S_PORTAL) * 0.92 }
    shader.uniforms.uS0 = { value: S_PORTAL }
    shader.uniforms.uBlock = { value: LINING_BLOCK }
    // 壁の模様は トンネル沿いの距離 × 断面方向の長さ（m）で引く。x+z だとカーブの向きで縞に潰れる
    shader.vertexShader = 'varying vec2 vLin;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vLin = vec2(uv.y * 10., uv.x * 4.);')
    shader.fragmentShader = 'uniform vec2 uPortalXZ;\nuniform float uTunnelLen;\nuniform float uS0, uBlock;\nvarying vec2 vLin;\n' + shader.fragmentShader
      .replace('#include <map_fragment>', `
        #ifdef USE_MAP
          vec2 wq = vLin;
          vec4 tA = texture2D(map, vMapUv);
          vec4 tB = texture2D(map, vMapUv * vec2(.61, .47) + vec2(.37, .13));
          vec4 tC = texture2D(map, vMapUv.yx * vec2(.83, 1.31) + vec2(.71, .29));
          float bA = smoothstep(.3, .7, texture2D(uMist, wq * .043).r * .7 + texture2D(uMist, wq * .17 + .3).g * .3);
          float bB = smoothstep(.35, .75, texture2D(uMist, wq * .021 + .5).g * .7 + texture2D(uMist, wq * .11 + .7).r * .3) * .75;
          vec4 tex = mix(mix(tA, tB, bA), tC, bB);
          // まだらの打設むら（大小 2 段のノイズ）で明るさと色味をゆらす
          float mot = texture2D(uMist, wq * .07 + .13).g * .6 + texture2D(uMist, wq * .33 + .61).r * .4;
          tex.rgb *= mix(.72, 1.18, mot) * mix(vec3(1.), vec3(1.04, 1., .92), texture2D(uMist, wq * .05 + .9).r);
          diffuseColor *= tex;
        #endif`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          vec2 wq = vLin;
          float depth = clamp(distance(vWp.xz, uPortalXZ) / uTunnelLen, 0., 1.);
          float stain = texture2D(uMist, wq * .026).r;
          float leach = texture2D(uMist, vec2(wq.x * .7, wq.y * .035) + .21).g;
          diffuseColor.rgb *= mix(.7, 1.12, stain);
          // 天井の継ぎ目から垂れた白い析出の筋
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.74, .73, .66),
            smoothstep(.7, .9, leach) * smoothstep(1.2, 3.4, vWp.y) * .32);
          // 足元の湿り。高さを揺らして水平な線にしない
          float damp = smoothstep(1.5, .15, vWp.y + (stain - .5) * .9);
          diffuseColor.rgb *= 1. - .42 * damp;
          // 苔。奥ほど閾値が下がり、湿った帯と水の筋から広がる
          float mN = texture2D(uMist, wq * .55 + .4).g * .6 + texture2D(uMist, wq * 2.3).r * .4;
          float zone = damp * .9 + smoothstep(.74, .92, leach) * .7;
          float th = mix(.9, .48, depth);
          float moss = smoothstep(th - .04, th + .16, mN * (.72 + .45 * zone) + .1 * depth);
          vec3 mossCol = mix(vec3(.045, .06, .025), vec3(.11, .14, .045), texture2D(uMist, wq * 4.3).r);
          diffuseColor.rgb = mix(diffuseColor.rgb, mossCol, moss * .85);
          // 打ち継ぎ目：溝の奥は暗く（AO）、目地から下へ漏水の筋と白華
          float sj = mod(vLin.x - uS0, uBlock); float jd = min(sj, uBlock - sj);
          diffuseColor.rgb *= 1. - .55 * smoothstep(.06, .0, jd);
          float streak = texture2D(uMist, vec2(vLin.x * 1.7, vWp.y * .05) + .37).r;
          float leak = smoothstep(.9, .1, jd + (1. - streak) * .6) * smoothstep(.3, 1.5, vWp.y) * smoothstep(3.3, 2.5, vWp.y) * smoothstep(.45, .7, texture2D(uMist, vec2(vLin.x * .2, .5)).g + .2);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(.48, .44, .36), leak * .7);
          float efflo = smoothstep(.3, .0, jd + texture2D(uMist, wq * 1.9).r * .25) * smoothstep(2., 3.2, vWp.y);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.78, .77, .7), efflo * .55);
          // 下部の泥はね（ぼつぼつの点を高さで減らす）と、壁の根元の暗がり
          float spl = smoothstep(.62, .78, texture2D(uMist, wq * 6.5 + .2).g) * smoothstep(.75, .2, vWp.y + texture2D(uMist, wq * .8).r * .3);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.12, .095, .07), spl * .75);
          diffuseColor.rgb *= mix(.55, 1., smoothstep(.15, .7, vWp.y));
        }`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          // 2 層目の凹凸：大きな打設むら（数十 cm）と細かいざらつき（数 mm）を別の大きさで重ねる
          vec2 wq = vLin;
          float hBig = texture2D(uMist, wq * .21 + .43).r * .022 + texture2D(uMist, wq * .6 + .11).g * .008;
          float hFine = texture2D(uMist, wq * 7.3 + .5).r * .0016 + texture2D(uMist, wq * 19. + .2).g * .0007;
          float h = hBig + hFine;
          normal = perturbNormalArb(-vViewPosition, normal, vec2(dFdx(h), dFdy(h)) * 26., faceDirection);
        }`)
  }
  const prevKey = mat.customProgramCacheKey
  mat.customProgramCacheKey = () => prevKey.call(mat) + '-weathered'
  return mat
}

function useTunnelMats(side: 1 | -1) {
  return useMemo(() => {
    const c = <T extends Material>(m: T, key: string) => clipToWater(m, side, key)
    const concrete = tunnelTexture()
    const masonry = masonryTextures()
    const dressed = dressedStoneTextures()
    return {
      detail: c(new MeshStandardMaterial({ map: concrete, vertexColors: true, color: '#ffffff', roughness: 0.55, side: DoubleSide }), 't-detail'),
      lining: weatherLining(c(new MeshStandardMaterial({ map: concrete, color: '#adaea6', roughnessMap: concrete, roughness: 1.8, bumpMap: concrete, bumpScale: 0.035 }), 't-lining')),
      portal: c(new MeshStandardMaterial({ map: masonry.map, color: '#cfcdc0', emissive: '#15262b', emissiveIntensity: .42, roughness: .93, bumpMap: masonry.bump, bumpScale: 2.2 }), 't-portal'),
      portalTrim: c(new MeshStandardMaterial({ map: dressed.map, bumpMap: dressed.bump, bumpScale: 1.65, vertexColors: true, color: '#dad6c8', emissive: '#15262b', emissiveIntensity: .38, roughness: .94, metalness: 0 }), 'portal-trim'),
      plaque: c(new MeshStandardMaterial({ map: plaqueTexture(), emissiveMap: plaqueTexture(), emissive: '#6b888e', emissiveIntensity:.57, roughness: 0.76, metalness: 0.05 }), 't-plaque'),
      rock: c(new MeshStandardMaterial({ map: concrete, color: '#987862', roughness: 0.68, flatShading: true }), 't-rock'),
      slab: c(new MeshStandardMaterial({ map: tunnelTexture(), bumpMap: tunnelTexture(), bumpScale: .6, color: '#8a877e', roughness: 0.85 }), 't-slab'),
      patch: c(new MeshStandardMaterial({ map: tunnelTexture(), bumpMap: tunnelTexture(), bumpScale: 1.2, color: '#7f7d74', roughness: 0.9 }), 't-patch'),
      metal: c(grimed(new MeshStandardMaterial({ color: '#3b3d3f', roughness: 0.55, metalness: 0.6 })), 't-metal'),
      redPaint: c(new MeshStandardMaterial({ map: redPaintTexture(), color: '#7a6964', roughnessMap: redPaintTexture(), roughness: 1.1, metalness: 0.25, bumpMap: redPaintTexture(), bumpScale: 0.6 }), 't-redpaint'),
      parts: c(grimed(new MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.3 })), 't-parts'),
      glass: c(new MeshStandardMaterial({ color: '#1b1d1c', roughness: 0.15, metalness: 0.1 }), 't-glass'),
      // 煤けて黄ばんだ乳白カバー。電気は来ていない
      deadGlass: c(new MeshStandardMaterial({ map: tunnelTexture(), color: '#a39c82', roughness: 0.45, metalness: 0.02 }), 't-deadglass'),
      phoneSign: c(new MeshLambertMaterial({ map: phoneSignTexture(), color: '#77736e' }), 't-phonesign'),
      retro: c(makeRetroMaterial({ map: lensTexture(), color: '#bdb8a6', retro: 0.9, returnGain: 5.5, roughness: 0.4 }), 't-retro'),
      retroAmber: c(makeRetroMaterial({ map: lensTexture(), color: '#d98a24', retro: 0.9, returnGain: 5.5, roughness: 0.4 }), 't-retro2'),
      reflBody: c(new MeshStandardMaterial({ map: tunnelTexture(), color: '#55534d', roughness: 0.62, metalness: 0.45 }), 't-reflbody'),
      stripe: c(new MeshLambertMaterial({ map: stripeTexture(), color: '#69625c' }), 't-stripe'),
      sign: c(makeRetroMaterial({ map: collapseSignTexture(), color: '#8b8883', retro: .78, returnGain: 3.6, roughness: .655, metalness: .02 }), 't-sign'),
    }
  }, [side])
}

/**
 * 翼壁（ウイング）。坑門の両端から、来た道の側へ外に開いて伸びる切石積みの土留め壁。
 * 天端は 4 段の階段で下がり、背後の盛土（山の斜面）を受ける。壁の下の方に水抜き穴（塩ビ管）と、そこから垂れた錆色の筋。
 */
function wingWalls() {
  const f = frameAt(S_PORTAL)
  const parts: BufferGeometry[] = []
  const detail = new Batch()
  detail.setFrame(S_PORTAL)
  for (const side of [-1, 1]) {
    const x0 = side * 8.95, z0 = 0.4, x1 = side * WING.x1, z1 = 1.2 + WING.len
    const len = Math.hypot(x1 - x0, z1 - z0)
    const shape = new Shape()
    const steps = [[0, WING.top0], [.25, WING.top0 - 1.8], [.5, WING.top0 - 3.6], [.75, WING.top0 - 5.4], [1, WING.top0 - 7]]
    shape.moveTo(0, -1.2)
    shape.lineTo(len, -1.2)
    for (let k = steps.length - 1; k >= 1; k--) {
      shape.lineTo(len * steps[k][0] + (k === steps.length - 1 ? 0 : 0), steps[k][1])
      shape.lineTo(len * steps[k - 1][0] + .001, steps[k][1])
      shape.lineTo(len * steps[k - 1][0], steps[k - 1][1])
    }
    shape.lineTo(0, -1.2)
    const g = new ExtrudeGeometry(shape, { depth: .9, bevelEnabled: false })
    // 形の x = 壁に沿う長さ、z = 厚み（外側へ）。坑門座標 → ワールド
    const along = new Vector3(x1 - x0, 0, z1 - z0).normalize()
    const outward = new Vector3(along.z * side, 0, -along.x * side).multiplyScalar(-1)
    if (outward.x * side < 0) outward.negate()
    const toWorld = (v: Vector3) => new Vector3(f.x + f.rx * v.x - f.tx * v.z, v.y, f.z + f.rz * v.x - f.tz * v.z)
    const o = toWorld(new Vector3(x0, 0, z0))
    const a = toWorld(new Vector3(x0, 0, z0).add(along)).sub(o)
    const n = toWorld(new Vector3(x0, 0, z0).add(outward)).sub(o)
    const m = new Matrix4().makeBasis(a, new Vector3(0, 1, 0), n).setPosition(o)
    if (new Vector3().crossVectors(a, new Vector3(0, 1, 0)).dot(n) < 0) {
      // 鏡像になる側は面の向きを裏返す
      // ExtrudeGeometry は非インデックスなので、三角形ごとに 2 番目と 3 番目の頂点を入れ替える
      for (const name of ['position', 'uv'] as const) {
        const at = g.getAttribute(name), k = at.itemSize, arr = at.array as Float32Array
        for (let i = 0; i < at.count; i += 3) for (let c = 0; c < k; c++) { const t = arr[(i + 1) * k + c]; arr[(i + 1) * k + c] = arr[(i + 2) * k + c]; arr[(i + 2) * k + c] = t }
      }
    }
    g.applyMatrix4(m)
    g.computeVertexNormals()
    parts.push(g)
    // 笠石（各段の天端に少し張り出した石）
    for (let k = 0; k < 4; k++) {
      const u0 = steps[k][0], u1 = steps[k + 1][0], y = steps[k + 1][1]
      const p0 = [x0 + (x1 - x0) * u0, z0 + (z1 - z0) * u0], p1 = [x0 + (x1 - x0) * u1, z0 + (z1 - z0) * u1]
      const c: [number, number, number] = [(p0[0] + p1[0]) / 2 + outward.x * .45, y + .1, (p0[1] + p1[1]) / 2 + outward.z * .45]
      const ang = Math.atan2(-(p1[1] - p0[1]), p1[0] - p0[0])
      detail.block(c, [Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) + .06, .2, 1.05], '#a19d8e', [0, ang, 0])
    }
    // 水抜き穴（φ75 の塩ビ管が 1.2 m 間隔で 2 段）と錆色の筋
    for (let u = .12; u < .95; u += .2) {
      for (const y of [.55, 1.75]) {
        if (y > WING.top0 - 7 * u - .6) continue
        const px = x0 + (x1 - x0) * u - outward.x * .02, pz = z0 + (z1 - z0) * u - outward.z * .02
        const ix = px - outward.x * .06, iz = pz - outward.z * .06
        detail.line([px + outward.x * .1, y, pz + outward.z * .1], [ix, y - .01, iz], .04, '#8d8f88')
        detail.line([px + outward.x * .1, y, pz + outward.z * .1], [ix + outward.x * .001, y - .01, iz], .03, '#141312')
        detail.quad([px - along.x * .03 - outward.x * .005, y - .04, pz - along.z * .03 - outward.z * .005], [px + along.x * .03 - outward.x * .005, y - .04, pz + along.z * .03 - outward.z * .005],
          [px + along.x * .015 - outward.x * .005, y - .7, pz + along.z * .015 - outward.z * .005], [px - along.x * .015 - outward.x * .005, y - .7, pz - along.z * .015 - outward.z * .005], '#5b4632', '#47423a')
      }
    }
  }
  return { walls: mergeGeometries(parts), detail: detail.finish() }
}

/** 坑門（入口の壁）。断面と同じ形の穴が開いている */
function Portal({ mats, shadow }: { mats: ReturnType<typeof useTunnelMats>; shadow: boolean }) {
  const details = useMemo(portalDetail, [])
  const stoneTrim = useMemo(buildPortalStoneTrim, [])
  const shide = useMemo(shideMesh, [])
  useFrame(({ clock }) => shide.update(clock.elapsedTime))
  const { geo, relief, matrix, plaqueMatrix, wings } = useMemo(() => {
    const shape = new Shape()
    // 上の角を斜めに落として、山の斜面になじませる
    shape.moveTo(-9, -1.2)
    shape.lineTo(9, -1.2)
    shape.lineTo(9, 6.5)
    shape.lineTo(5.5, 9.6)
    shape.lineTo(-5.5, 9.6)
    shape.lineTo(-9, 6.5)
    shape.lineTo(-9, -1.2)
    const hole = new Path()
    // 坑門の開口は、内側のポリゴン切石アーチ巻立て（portalTrim.ts）の背後に収まるよう 7cm 広めに抜く
    const hR = TUNNEL_HALF + 0.07
    hole.moveTo(-LANE_HALF, -1.2)
    hole.lineTo(-LANE_HALF, CURB_Y)
    hole.lineTo(-hR, CURB_Y)
    hole.lineTo(-hR, WALL_TOP)
    for (let i = 1; i < 18; i++) {
      const a = Math.PI - (Math.PI * i) / 18
      hole.lineTo(Math.cos(a) * hR, WALL_TOP + Math.sin(a) * hR)
    }
    hole.lineTo(hR, WALL_TOP)
    hole.lineTo(hR, CURB_Y)
    hole.lineTo(LANE_HALF, CURB_Y)
    hole.lineTo(LANE_HALF, -1.2)
    shape.holes.push(hole)
    const geo = new ExtrudeGeometry(shape, { depth: 1.2, bevelEnabled: false })
    geo.computeVertexNormals()
    // ExtrudeGeometry: X=横, Y=上, Z=厚み。Z を「来た道の方向（-進行方向）」へ
    const f = frameAt(S_PORTAL)
    const m = new Matrix4().makeBasis(new Vector3(f.rx, 0, f.rz), new Vector3(0, 1, 0), new Vector3(-f.tx, 0, -f.tz))
    m.setPosition(f.x, 0, f.z)
    const pm = new Matrix4().makeBasis(new Vector3(f.rx, 0, f.rz), new Vector3(0, 1, 0), new Vector3(-f.tx, 0, -f.tz))
    pm.setPosition(f.x - f.tx * 1.425, PORTAL_NAME_Y, f.z - f.tz * 1.425)
    // 正面の切石積みは石ごとの出っ張りと目地の凹みを実ポリゴンで持たせる
    const relief = portalReliefGeometry(shape, 1.2, compact ? .09 : .055)
    return { geo, relief, matrix: m, plaqueMatrix: pm, wings: wingWalls() }
  }, [])
  return (
    <group>
      <mesh geometry={details} material={mats.detail} castShadow={shadow} receiveShadow={shadow} />
      <mesh geometry={stoneTrim} material={mats.portalTrim} castShadow={shadow} receiveShadow={shadow} />
      {shadow && <mesh geometry={shide.geometry} material={shide.material} matrixAutoUpdate={false} matrix={shide.matrix} frustumCulled={false} />}
      <mesh geometry={geo} material={mats.portal} matrixAutoUpdate={false} matrix={matrix} castShadow={shadow} receiveShadow={shadow} />
      <mesh geometry={relief} material={mats.portal} matrixAutoUpdate={false} matrix={matrix} castShadow={shadow} receiveShadow={shadow} />
      <mesh geometry={wings.walls} material={mats.portal} castShadow={shadow} receiveShadow={shadow} />
      <mesh geometry={wings.detail} material={mats.detail} castShadow={shadow} receiveShadow={shadow} />
      <mesh material={mats.plaque} matrixAutoUpdate={false} matrix={plaqueMatrix}>
        <planeGeometry args={[2.4, 0.75]} />
      </mesh>
    </group>
  )
}

/** 非常電話の受話器（agy 製の glb）。コードの先から少しねじれて垂れ下がる */
function Handset() {
  const { baseUrl } = useXRift()
  const { scene } = useGLTF(`${baseUrl}handset.glb`)
  const model = useMemo(() => {
    const g = scene.clone(true)
    g.traverse(o => {
      const mesh = o as Mesh
      if (!mesh.isMesh) return
      const src = mesh.material as MeshStandardMaterial
      const m = src.clone()
      m.color.multiplyScalar(.9)
      mesh.material = clipToWater(m, 1, 't-handset-' + src.name)
      mesh.castShadow = true
      mesh.receiveShadow = true
    })
    return g
  }, [scene])
  return <primitive object={model} position={HANDSET_AT} rotation={[0.06, 0.55, -0.04]} />
}

/** トンネル内の設備（消えた照明、壁の反射板、非常電話） */
function Fixtures({ mats, shadow }: { mats: ReturnType<typeof useTunnelMats>; shadow: boolean }) {
  const data = useMemo(() => {
    const reflectors: Matrix4[] = []
    const amber: Matrix4[] = []
    const lamps: Matrix4[] = []
    const lampGlass: Matrix4[] = []
    for (let s = S_PORTAL + 4; s < S_COLLAPSE - 3; s += 6) {
      reflectors.push(poseAt(-TUNNEL_HALF, s, 1.0, 0))
      amber.push(poseAt(TUNNEL_HALF, s + 3, 1.0, 0))
    }
    // 高さ 2 m の壁に連なる照明器具（どれも電気が切れている）。左右交互に 3.5 m おき
    const conduitL: Vector3[] = [], conduitR: Vector3[] = []
    const D = 0.14
    for (let s = S_PORTAL + 3; s < S_COLLAPSE - 1.5; s += 1.75) {
      const k = Math.round((s - S_PORTAL - 3) / 1.75)
      const side = k % 2 ? 1 : -1
      const lat = side * (TUNNEL_HALF - D / 2)
      // 1 台だけ外れかけて傾いている
      const hang = k === 23 ? [0.5, 0.25] as [number, number] : [0, 0] as [number, number]
      lamps.push(poseAt(lat, s, 2.0, side > 0 ? Math.PI : 0, hang))
      lampGlass.push(poseAt(lat + side * -(D / 2 + 0.004), s, 2.0, side > 0 ? Math.PI : 0, hang))
    }
    // 歩道のケーブルトラフ蓋（コンクリート、0.6 m 割り。ところどころ割れて沈み、欠けている）と、壁の補修跡（モルタルを塗った四角い当て）
    const lids: Matrix4[] = [], patches: Matrix4[] = []
    const hr = (n: number) => Math.abs(Math.sin(n * 91.7 + 13.1) * 43758.5453) % 1
    for (const side of [-1, 1]) {
      let n = side > 0 ? 500 : 0
      for (let s = S_PORTAL + 1.2; s < S_COLLAPSE - 1; s += .62) {
        n++
        if (hr(n) < .05) continue
        const sunk = hr(n + .5) < .12
        lids.push(poseAt(side * (LANE_HALF + (TUNNEL_HALF - LANE_HALF) / 2), s, CURB_Y + (sunk ? -.006 : .014), (hr(n + .3) - .5) * .05, sunk ? [(hr(n + .7) - .5) * .1, (hr(n + .9) - .5) * .12] : [0, 0]))
      }
      for (let k = 0; k < 9; k++) {
        const m = n + k * 7.3
        patches.push(poseAt(side * (TUNNEL_HALF - .004), S_PORTAL + 4 + hr(m) * (S_COLLAPSE - S_PORTAL - 8), .55 + hr(m + .2) * 1.25, side > 0 ? Math.PI : 0, [0, (hr(m + .4) - .5) * .25], .7 + hr(m + .6) * .7))
      }
    }
    // 左右の照明用電線管：右は坑内プルボックス奥面 (S_PORTAL+0.68) からエルボで y=2.16 へ立ち上げ、左はジョイントボックス (S_PORTAL+0.56) から連続発進
    {
      const fR0 = frameAt(S_PORTAL + 0.68), fR1 = frameAt(S_PORTAL + 0.78), fR2 = frameAt(S_PORTAL + 0.86)
      const latR = TUNNEL_HALF - 0.035
      conduitR.push(
        new Vector3(fR0.x + fR0.rx * latR, 2.00, fR0.z + fR0.rz * latR),
        new Vector3(fR1.x + fR1.rx * latR, 2.02, fR1.z + fR1.rz * latR),
        new Vector3(fR2.x + fR2.rx * latR, 2.16, fR2.z + fR2.rz * latR),
      )
      const fL0 = frameAt(S_PORTAL + 0.56)
      const latL = -(TUNNEL_HALF - 0.035)
      conduitL.push(new Vector3(fL0.x + fL0.rx * latL, 2.16, fL0.z + fL0.rz * latL))
    }
    for (let s = S_PORTAL + 1.5; s <= S_COLLAPSE - 0.5; s += 1) {
      for (const [side, list] of [[-1, conduitL], [1, conduitR]] as const) {
        const f = frameAt(s), lat = side * (TUNNEL_HALF - 0.035)
        list.push(new Vector3(f.x + f.rx * lat, 2.16, f.z + f.rz * lat))
      }
    }
    const conduit = mergeGeometries([
      new TubeGeometry(new CatmullRomCurve3(conduitL), conduitL.length * 2, 0.018, 6),
      new TubeGeometry(new CatmullRomCurve3(conduitR), conduitR.length * 2, 0.018, 6),
    ])
    // 壁面用の視線誘導標（φ100 の反射体）。壁に打ったアンカーの台座から L 金具を出し、
    // 反射体を道の奥（来る人の方）へ向ける。x が壁から手前、z が反射面の向き。
    const reflParts = reflectorGeometry()
    const reflGeo = reflParts.lens
    const reflBody = reflParts.body
    const reflBodyR = mirrorX(reflParts.body)
    const reflGeoR = mirrorX(reflParts.lens)
    // 器具: 角の丸いケース（x が壁から手前、z が道沿い）＋上端の防水 T 字分岐ボックス（y=+0.16 = conduit 高さ 2.16 と直結）
    const flat = (g: BufferGeometry) => (g.index ? g.toNonIndexed() : g)
    const lampGeo = mergeGeometries([
      flat(new RoundedBoxGeometry(0.14, 0.2, 0.62, 2, 0.025)),
      flat(new BoxGeometry(0.03, 0.06, 0.05).translate(-0.035, 0.115, 0.2)),
      // 器具上面から T 字ボックス (y=+0.16) までの立ち上げ管（上に突き抜けない）
      flat(new CylinderGeometry(0.014, 0.014, 0.08, 6).translate(-0.035, 0.13, 0.2)),
      // conduit (y=2.16) 上の防水丸型 T 字分岐ボックス（蓋＋左右コネクタ）
      flat(new CylinderGeometry(0.044, 0.044, 0.052, 10).rotateZ(Math.PI / 2).translate(-0.035, 0.16, 0.2)),
      flat(new CylinderGeometry(0.024, 0.024, 0.125, 6).rotateX(Math.PI / 2).translate(-0.035, 0.16, 0.2)),
      flat(new BoxGeometry(0.012, 0.02, 0.6).translate(0.072, 0.09, 0)),
      flat(new BoxGeometry(0.012, 0.02, 0.6).translate(0.072, -0.09, 0)),
      // 壁に当てる取付台座（鋼板）と 4 本のアンカーボルト
      flat(new BoxGeometry(0.012, 0.28, 0.72).translate(-0.072, 0, 0)),
      ...[-.1, .1].flatMap(y => [-.31, .31].map(z => flat(new CylinderGeometry(0.009, 0.009, 0.03, 6).rotateZ(Math.PI / 2).translate(-0.06, y, z)))),
    ])!
    const lidGeo = new RoundedBoxGeometry(0.25, 0.05, 0.585, 1, 0.008)
    const patchGeo = new RoundedBoxGeometry(0.016, 0.42, 0.62, 1, 0.006)
    const glassGeo = new BoxGeometry(0.008, 0.15, 0.54)
    return { lids, patches, lidGeo, patchGeo, reflectors, amber, lamps, lampGlass, reflGeo, reflGeoR, reflBody, reflBodyR, lampGeo, glassGeo, conduit }
  }, [])

  const phone = useMemo(phoneDetail, [])
  const cables = useMemo(cableDetail, [])
  const f = frameAt(PHONE_S)

  return (
    <group>
      <Instanced geometry={data.reflGeo} material={mats.retro} matrices={data.reflectors} />
      <Instanced geometry={data.reflGeoR} material={mats.retroAmber} matrices={data.amber} />
      <Instanced geometry={data.reflBody} material={mats.reflBody} matrices={data.reflectors} shadow={shadow} />
      <Instanced geometry={data.reflBodyR} material={mats.reflBody} matrices={data.amber} shadow={shadow} />
      <Instanced geometry={data.lampGeo} material={mats.metal} matrices={data.lamps} shadow={shadow} />
      <Instanced geometry={data.glassGeo} material={mats.deadGlass} matrices={data.lampGlass} />
      <Instanced geometry={data.lidGeo} material={mats.slab} matrices={data.lids} shadow={shadow} />
      <Instanced geometry={data.patchGeo} material={mats.patch} matrices={data.patches} />
      {data.conduit && <mesh geometry={data.conduit} material={mats.metal} />}
      <mesh geometry={phone.paint} material={mats.redPaint} castShadow={shadow} receiveShadow={shadow} />
      <mesh geometry={phone.parts} material={mats.parts} castShadow={shadow} receiveShadow={shadow} />
      <mesh geometry={cables} material={mats.detail} castShadow={shadow} receiveShadow={shadow} />
      <group position={[f.x - f.rx * PHONE_OFFSET, 0, f.z - f.rz * PHONE_OFFSET]} rotation={[0, f.yaw + Math.PI / 2, 0]}>
        <Suspense fallback={null}><Handset /></Suspense>
        <mesh position={[0, 2.02, 0.123]} material={mats.phoneSign}>
          <planeGeometry args={[0.69, 0.35]} />
        </mesh>
      </group>
    </group>
  )
}

/** 崩落した土砂・コンクリート片と、手前の通行止め */
function Collapse({ mats, shadow }: { mats: ReturnType<typeof useTunnelMats>; shadow: boolean }) {
  const data = useMemo(() => {
    const r = rng(303)
    const rocks: Matrix4[] = []
    const slabs: Matrix4[] = []
    const heap = (s: number) => 6.4 * smoothstep(S_COLLAPSE + 0.5, S_COLLAPSE + 6, s)
    for (let i = 0; i < 168; i++) {
      const s = S_COLLAPSE + 1 + r() * 10
      const lat = (r() - 0.5) * 2 * (TUNNEL_HALF - 0.3)
      const top = heap(s) * (1 - 0.35 * (Math.abs(lat) / TUNNEL_HALF) ** 2)
      const y = Math.min(top, r() ** 0.6 * top) - 0.2
      const sc = 0.47 + r() * 1.33
      const f = frameAt(s)
      const m = new Matrix4().compose(
        new Vector3(f.x + f.rx * lat, y, f.z + f.rz * lat),
        new Quaternion().setFromAxisAngle(new Vector3(r(), r(), r()).normalize(), r() * 6),
        new Vector3(sc * (0.8 + r() * 0.5), sc * (0.6 + r() * 0.4), sc * (0.8 + r() * 0.5)),
      )
      rocks.push(m)
    }
    // 手前に転がった石
    for (let i = 0; i < 55; i++) {
      const s = S_COLLAPSE - 3 + r() * 5
      const lat = (r() - 0.5) * 2 * LANE_HALF
      const sc = 0.065 + r() ** 2 * 0.39
      const f = frameAt(s)
      rocks.push(
        new Matrix4().compose(
          new Vector3(f.x + f.rx * lat, roadHeight(lat, s) + sc * 0.3, f.z + f.rz * lat),
          new Quaternion().setFromAxisAngle(new Vector3(r(), r(), r()).normalize(), r() * 6),
          new Vector3(sc, sc * 0.7, sc),
        ),
      )
    }
    // 落ちた覆工の板
    for (let i = 0; i < 7; i++) {
      const s = S_COLLAPSE + 1.2 + r() * 4
      const lat = (r() - 0.5) * 2 * LANE_HALF
      slabs.push(poseAt(lat, s, 0.4 + r() * heap(s) * 0.6, r() * 1.2, [-0.5 - r() * 0.7, (r() - 0.5) * 0.8]))
    }
    const rockGeo = new IcosahedronGeometry(0.5, 1)
    const pos = rockGeo.attributes.position
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i)
      const k = 1 + 0.39 * noise2(4*x+y, 6*z-y)
      pos.setXYZ(i, k*x, k*y, k*z)
    }
    rockGeo.computeVertexNormals()
    const slabGeo = new BoxGeometry(2.2, 0.28, 1.6)
    return { rocks, slabs, rockGeo, slabGeo }
  }, [])

  const details = useMemo(collapseDetail, [])
  const barrier = useMemo(() => {
    const s = S_COLLAPSE - 2.4
    const f = frameAt(s)
    return { pos: [f.x, 0, f.z] as [number, number, number], yaw: f.yaw }
  }, [])

  return (
    <group>
      <Instanced geometry={data.rockGeo} material={mats.rock} matrices={data.rocks} shadow={shadow} />
      <Instanced geometry={data.slabGeo} material={mats.slab} matrices={data.slabs} shadow={shadow} />
      <mesh geometry={details} material={mats.detail} castShadow={shadow} receiveShadow={shadow} />
      <group position={barrier.pos} rotation={[0, barrier.yaw, 0]}>
        <mesh position={[0, 0.85, 0]} material={mats.stripe}>
          <boxGeometry args={[3.5, 0.24, 0.03]} />
        </mesh>
        <mesh position={[0, 0.45, 0]} material={mats.stripe}>
          <boxGeometry args={[3.5, 0.18, 0.03]} />
        </mesh>
        {/* 看板（こちら向き） */}
        <group position={[0, 1.55, 0.008]} rotation={[0.04, 0, 0.03]}>
          <mesh material={mats.metal}>
            <boxGeometry args={[1.1, 0.82, 0.025]} />
          </mesh>
          <mesh material={mats.sign} position={[0,0,.014]}>
            <planeGeometry args={[1.09,.81]}/>
          </mesh>
        </group>
        <mesh position={[0, 2.81, -7.5]} material={mats.slab}>
          <boxGeometry args={[9, 7, 3]} />
        </mesh>
      </group>
    </group>
  )
}

/** 照明の消えたトンネル。 */
export function Tunnel() {
  const side = 1
  const mats = useTunnelMats(side)
  const lining = useMemo(() => sweep(profile(), S_PORTAL, Math.min(PATH_LEN, S_TUNNEL_END), 0.5, true), [])
  const hands = useMemo(() => buildHandprints(compact ? 70 : 130), [])
  const shadow = true
  const root=useRef<Group>(null)
  const back=useRef<Group>(null), middle=useRef<Group>(null), front=useRef<Group>(null)
  useFrame(({camera})=>{
    const z=camera.matrixWorld.elements[14]
    if(back.current)back.current.visible=z < -70
    if(middle.current)middle.current.visible=z < -5 && z > -108
    if(front.current)front.current.visible=z > -57
  })
  const content = (
    <group name="swamp-tunnel" ref={root}>
      <mesh geometry={lining} material={mats.lining} receiveShadow={shadow} />
      <mesh geometry={hands.geometry} material={hands.material} renderOrder={1} />
      <group ref={front}><Barriers /><Portal mats={mats} shadow={shadow} /></group>
      <group ref={middle} visible={false} userData={{ lazyWarm: true }}><Fixtures mats={mats} shadow={shadow} /></group>
      <group ref={back} visible={false} userData={{ lazyWarm: true }}><Missing side={side}/><Collapse mats={mats} shadow={shadow} /><ManekiNeko /><CreditsPlate /></group>
    </group>
  )
  return content
}


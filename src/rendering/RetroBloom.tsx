import { compact } from '../shared/quality'
import { useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import {
  AdditiveBlending,
  Color,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  Raycaster,
  ShaderMaterial,
  Vector3,
} from 'three'
import { acceleratedRaycast } from 'three-mesh-bvh'
import {
  LAMP_POS,
  ROAD_HALF,
  S_COLLAPSE,
  S_PORTAL,
  TUNNEL_HALF,
  bankHeight,
  frameAt,
  rng,
  roadHeight,
  toWorld,
} from '../shared/constants'
import { beams } from './beams'
import { air } from './volume'
import { conePoses } from '../road/RoadCones'

type BloomPoint = {
  pos: [number, number, number]
  color: string
  /** ハレーション半径 [m] */
  radius: number
  /** 発光強度スケール */
  gain: number
  /** 自己遮蔽を防ぐカメラ手前オフセット [m] */
  pull: number
  /** アナモルフィック横フレア成分 (0..0.35) */
  anam: number
  /** 反射面の向き (w: 0=全方向, 1=片面, 2=両面) */
  normal: [number, number, number, number]
}

function collectBloomPoints(): BloomPoint[] {
  const list: BloomPoint[] = []

  // 1. 道路脇の視線誘導標（Props.tsx の Delineators と完全同一の行列でレンズ中心を取得）
  {
    const r = rng(31)
    const H = 0.9 // Props.tsx delineatorGeometry() と同一
    const o = new Object3D()
    const pos = new Vector3()
    const nrm = new Vector3()
    for (let s0 = 13; s0 < S_PORTAL - 3; s0 += 8) {
      for (const side of [-1, 1]) {
        const s = s0 + (side > 0 ? 4 : 0)
        if (r() < 0.12) continue
        const lat = side * (ROAD_HALF + 0.15)
        const ground = side < 0 ? bankHeight(lat, s) : roadHeight(ROAD_HALF, s) - 0.02
        const tilt = side > 0 ? (r() - 0.3) * 0.5 : (r() - 0.5) * 0.1
        const [x, , z] = toWorld(lat, s)
        o.position.set(x, ground, z)
        o.rotation.set((r() - 0.5) * 0.08, frameAt(s).yaw + (r() - 0.5) * 0.12, tilt * side, 'YXZ')
        o.updateMatrix()
        pos.set(0, H + 0.058, 0).applyMatrix4(o.matrix)
        nrm.set(0, 0, 1).applyEuler(o.rotation).normalize()
        list.push({
          pos: [pos.x, pos.y, pos.z],
          color: '#ff4e00',
          radius: 0.56,
          gain: 1.05,
          pull: 0.14,
          anam: 0.22,
          normal: [nrm.x, nrm.y, nrm.z, 2],
        })
      }
    }
  }

  // 2. ロードコーン 24 本の白い再帰反射帯
  {
    const mats = conePoses()
    const v = new Vector3()
    for (const m of mats) {
      v.set(0, 0.40, 0).applyMatrix4(m)
      list.push({
        pos: [v.x, v.y, v.z],
        color: '#fff4de',
        radius: 0.88,
        gain: 1.08,
        pull: 0.18,
        anam: 0.15,
        normal: [0, 1, 0, 0],
      })
    }
  }

  // 3. トンネル内壁の視線誘導標（Tunnel.tsx の Fixtures と同一配置、壁際クリップ防止のため 3cm 内側）
  for (let s = S_PORTAL + 4; s < S_COLLAPSE - 3; s += 6) {
    for (const [side, ss, col] of [[-1, s, '#fff3dc'], [1, s + 3, '#ffa030']] as const) {
      const f = frameAt(ss)
      const lat = side * (TUNNEL_HALF - 0.115)
      list.push({
        pos: [f.x + f.rx * lat, 1.0, f.z + f.rz * lat],
        color: col,
        radius: 0.64,
        gain: 1.28,
        pull: 0.20,
        anam: 0.26,
        normal: [-f.tx, 0, -f.tz, 1], // 坑口側（手前）からの光だけ返す
      })
    }
  }

  // 4. 坑門前バリケード 3 台の黄黒トラ柄反射板（Barriers.tsx と同一配置）
  for (const [s, lat, yaw, fallen] of [[43.37, -1.66, .29, 0], [45.44, 1.37, -.59, 0], [41.44, -1.71, -.74, 1]]) {
    const f = frameAt(s)
    const floor = roadHeight(lat, s)
    const y = fallen ? floor + 0.18 : floor + 0.67
    const a = f.yaw + yaw
    const nx = Math.sin(a), nz = Math.cos(a)
    for (const ox of [-0.42, 0.42]) {
      const wx = f.x + f.rx * lat + Math.cos(a) * ox
      const wz = f.z + f.rz * lat - Math.sin(a) * ox
      list.push({
        pos: [wx, y, wz],
        color: '#ffd34d',
        radius: 0.80,
        gain: 0.72,
        pull: 0.16,
        anam: 0.12,
        normal: [nx, 0, nz, 2],
      })
    }
  }

  // 5. スタート電柱の黄黒トラ柄反射シート（地上 0.3〜1.5 m を上下 3 点で滑らかに包む。黒帯を潰さず外縁に滲ませる）
  for (const py of [0.54, 0.90, 1.26]) {
    list.push({
      pos: [LAMP_POS[0], py, LAMP_POS[2]],
      color: '#ffd048',
      radius: 0.68,
      gain: 0.48,
      pull: 0.24,
      anam: 0.10,
      normal: [0, 1, 0, 0],
    })
  }

  // 5b. 冠水路に沈むバンの左右ヘッドライト（Props.tsx SunkenTruck と同一変換）
  {
    const s = 29
    const truckPos = toWorld(1.75, s, -0.32)
    const truckYaw = frameAt(s).yaw + 0.22
    const grp = new Object3D()
    grp.position.set(truckPos[0], truckPos[1], truckPos[2])
    grp.rotation.set(0.04, truckYaw, -0.115)
    grp.updateMatrix()
    const fwd = new Vector3(0, 0, 1).applyEuler(grp.rotation).normalize()
    const p = new Vector3()
    for (const [lx, ly, lz] of [[0.1913, 0.2677, 0.4746], [-0.1996, 0.2672, 0.4638]] as const) {
      p.set(lx * 3.7, ly * 3.7 - 0.12, lz * 3.7).applyMatrix4(grp.matrix)
      list.push({
        pos: [p.x, p.y, p.z],
        color: '#fff2d8',
        radius: 0.62,
        gain: 0.95,
        pull: 0.14,
        anam: 0.22,
        normal: [fwd.x, fwd.y, fwd.z, 1],
      })
    }
  }

  // 6. 冠水注意標識・後方決壊標識・崩落看板（文字の視認性を保つ控えめな外縁ハロー）
  list.push({
    pos: [-3.05, bankHeight(-3.05, 12.5) + 2.01, -3.45],
    color: '#ffe48e',
    radius: 0.86,
    gain: 0.28,
    pull: 0.16,
    anam: 0.05,
    normal: [0.12, 0, 0.99, 1],
  })
  list.push({
    pos: [-1.82, 1.40, 8.90],
    color: '#ffe6cc',
    radius: 0.90,
    gain: 0.40,
    pull: 0.16,
    anam: 0.05,
    normal: [-0.34, 0, -0.94, 1],
  })
  {
    const f = frameAt(S_COLLAPSE - 2.4)
    list.push({
      pos: [f.x, 1.55, f.z],
      color: '#ffecd0',
      radius: 1.10,
      gain: 0.46,
      pull: 0.16,
      anam: 0.06,
      normal: [-f.tx, 0, -f.tz, 1],
    })
  }

  // 7. 地蔵の反射ベスト（Props.tsx Jizo: lat=-3.9, s=41, 胸部 y+0.56）
  {
    const [jx, , jz] = toWorld(-3.9, 41)
    list.push({
      pos: [jx, bankHeight(-3.9, 41) + 0.56, jz],
      color: '#eef8de',
      radius: 0.72,
      gain: 0.72,
      pull: 0.20,
      anam: 0.10,
      normal: [0, 1, 0, 0],
    })
  }

  return list
}

/**
 * 懐中電灯が任意の物体（電柱・壁・路面・木・看板など）に当たって跳ね返る瞬間の
 * 柔らかな反射ハレーション（擬似 Bloom）。1 クワッド・VR 両眼対応。
 * 明るい面から暗い夜気へわずかに光が滲み出し、シルエット際の硬さを和らげる。
 */
function TorchHitBloom() {
  const scene = useThree(s => s.scene)
  const meshRef = useRef<Mesh>(null)

  const state = useMemo(() => ({
    ray: new Raycaster(),
    targets: [] as Object3D[],
    lastScan: -10,
    lastRay: -10,
    frame: 0,
    curPos: new Vector3(),
    tgtPos: new Vector3(),
    curGain: 0,
    tgtGain: 0,
    curRad: 0.85,
    tgtRad: 0.85,
    curPull: 0.20,
    tgtPull: 0.20,
    hasPos: false,
    nrm: new Vector3(),
    toEye: new Vector3(),
  }), [])

  const { geo, mat } = useMemo(() => {
    const geo = new PlaneGeometry(2, 2)
    const mat = new ShaderMaterial({
      uniforms: {
        uHitPos: { value: new Vector3() },
        uHitParam: { value: new Vector3(0.85, 0, 0.2) }, // radius, gain, pull
        uMirrorPass: air.uMirrorPass,
      },
      vertexShader: /* glsl */ `
        uniform vec3 uHitPos;
        uniform vec3 uHitParam;
        uniform float uMirrorPass;
        varying vec2 vUv;
        varying float vGain;

        void main() {
          vUv = uv;
          float g = uHitParam.y;
          if (g < 0.004 || (uMirrorPass > 0.5 && uHitPos.y < 0.0)) {
            vGain = 0.0;
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          vec3 toEye = cameraPosition - uHitPos;
          float dist = max(0.25, length(toEye));
          vec3 eyeDir = toEye / dist;
          // 水面鏡像では控えめに抑える
          vGain = g * (uMirrorPass > 0.5 ? 0.28 : 1.0);
          vec3 center = uHitPos + eyeDir * min(uHitParam.z, dist * 0.24);
          vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 up    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          vec3 worldPos = center + (right * position.x + up * position.y) * uHitParam.x;
          vec4 clip = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
          // 中心点の深度をビルボード全体に使うことで、斜め壁面との交差クリップを防ぎつつ遮蔽物裏への透けは維持
          vec4 centerClip = projectionMatrix * viewMatrix * vec4(center, 1.0);
          clip.z = (centerClip.z / max(centerClip.w, 0.001)) * clip.w;
          gl_Position = clip;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        varying float vGain;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          if (r > 1.0) discard;
          // 質感を白飛びで潰さず、輪郭の外側へ柔らかく滲む広域レンズハレーション
          float core = exp(-r * r * 6.5) * 0.34;
          float mid  = exp(-r * 3.1) * 0.36;
          float halo = pow(max(0.0, 1.0 - r), 2.6) * 0.30;
          float glow = (core + mid + halo) * smoothstep(1.0, 0.65, r);
          // 中心は温白、外縁は懐中電灯の電球色〜琥珀色へ滲ませる
          vec3 col = mix(vec3(1.0, 0.76, 0.44), vec3(1.0, 0.94, 0.82), clamp(core * 2.2, 0.0, 1.0));
          gl_FragColor = vec4(col * glow * vGain * 0.26, 1.0);
        }
      `,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: AdditiveBlending,
      toneMapped: false,
    })
    return { geo, mat }
  }, [])

  useFrame(({ camera, clock }, delta) => {
    const dt = Math.min(delta, 0.08)
    const b = beams[0]
    const now = clock.elapsedTime

    // レイキャスト対象のソリッドメッシュ一覧を 2 秒ごとに軽量キャッシュ（葉・草・霧・水・半透明は除外）
    if (now - state.lastScan > 2.0 || state.targets.length === 0) {
      state.lastScan = now
      const targets: Object3D[] = []
      scene.traverse(o => {
        if (!(o as Mesh).isMesh) return
        if (o.name === 'retro-bloom' || o.name === 'torch-hit-bloom') return
        if ((o as InstancedMesh).isInstancedMesh && (o as InstancedMesh).count > 64) return
        const m = (o as Mesh).material
        if (Array.isArray(m)) {
          if (m.every(x => x.transparent)) return
        } else if (m && m.transparent) {
          return
        }
        // 非表示親は除外せず、レイキャスト直前に visible チェックされるため基本メッシュを登録
        targets.push(o)
        // 検索用の索引（warmTour.ts の BVH）がある形は速い判定に替える。判定を切ってある物（Canopy など）や
        // InstancedMesh は独自の raycast を持つので触らない
        const mesh = o as Mesh & { geometry: { boundsTree?: unknown } }
        if (mesh.geometry?.boundsTree && mesh.raycast === Mesh.prototype.raycast) mesh.raycast = acceleratedRaycast
      })
      state.targets = targets
    }

    // 2 フレームに 1 回レイキャスト（< 0.1 ms）して滑らかに追従
    state.frame++
    if (!b || b.power < 0.01) {
      state.tgtGain = 0
    } else if (now - state.lastRay > (compact ? .16 : .09) || !state.hasPos) {
      // 地面や坑門のような大きなメッシュは三角形が多く、毎フレーム調べると CPU を食う。追従は下のなめらか補間に任せる
      state.lastRay = now
      state.ray.set(b.pos, b.dir)
      state.ray.near = 0.45
      state.ray.far = 16.5
      ;(state.ray as Raycaster & { firstHitOnly?: boolean }).firstHitOnly = true
      // 隠れている部品（坑内の奥、遠くの小物など）は三角形を調べる前に外す
      const shown = state.targets.filter(o => {
        for (let cur: Object3D | null = o; cur; cur = cur.parent) if (!cur.visible) return false
        return true
      })
      const hit = state.ray.intersectObjects(shown, false)[0] ?? null

      if (hit && hit.face) {
        const d = hit.distance
        // ワールド法線
        state.nrm.copy(hit.face.normal).transformDirection(hit.object.matrixWorld).normalize()
        const ndl = Math.max(0, -state.nrm.dot(b.dir))
        state.toEye.copy(camera.position).sub(hit.point).normalize()
        const ndv = Math.max(0, state.nrm.dot(state.toEye))

        const matProp = (hit.object as Mesh).material
        const rawMat = Array.isArray(matProp) ? matProp[0] : matProp
        const std = rawMat as MeshStandardMaterial | undefined
        const rough = typeof std?.roughness === 'number' ? std.roughness : 0.78
        const isRetro = typeof std?.customProgramCacheKey === 'function'
          && std.customProgramCacheKey().includes('swamp-retro')
        // 濡れ・艶のある面ほど反射 Bloom を強め、既に RetroBloom が効く再帰反射材は控えめに合流
        const gloss = 1.0 + Math.max(0, 1.0 - rough) * 0.72
        const retroScale = isRetro ? 0.45 : 1.0

        const nearFade = Math.min(1, Math.max(0, (d - 0.5) / 0.9))
        const farFade = 1.0 - Math.min(1, Math.max(0, (d - 10.5) / 6.0))
        const att = 1.0 / (1.0 + 0.055 * d * d)
        const facing = Math.pow(ndl, 0.7) * (0.42 + 0.58 * ndv)

        state.tgtPos.copy(hit.point)
        state.tgtGain = Math.min(0.32, b.power * facing * att * nearFade * farFade * gloss * retroScale * 0.42)
        state.tgtRad = Math.min(2.5, Math.max(0.58, 0.50 + d * 0.175))
        state.tgtPull = Math.min(0.26, Math.max(0.14, 0.14 + d * 0.015))
        if (!state.hasPos) {
          state.curPos.copy(state.tgtPos)
          state.curRad = state.tgtRad
          state.curPull = state.tgtPull
          state.hasPos = true
        }
      } else {
        state.tgtGain = 0
      }
    }

    const kPos = 1 - Math.exp(-dt * 20)
    const kVal = 1 - Math.exp(-dt * 14)
    state.curPos.lerp(state.tgtPos, kPos)
    state.curGain += (state.tgtGain - state.curGain) * kVal
    state.curRad += (state.tgtRad - state.curRad) * kVal
    state.curPull += (state.tgtPull - state.curPull) * kVal

    mat.uniforms.uHitPos.value.copy(state.curPos)
    mat.uniforms.uHitParam.value.set(state.curRad, state.curGain, state.curPull)
    if (meshRef.current) meshRef.current.visible = state.curGain > 0.004
  })

  return <mesh ref={meshRef} name="torch-hit-bloom" userData={{ lazyWarm: true }} geometry={geo} material={mat} frustumCulled={false} renderOrder={4} />
}

/**
 * ポストエフェクトを使わずに、懐中電灯で再帰反射材・照射面を照らした瞬間の
 * レンズハレーション（擬似 Bloom）を描画する。
 * 観測者位置（1P/VR はカメラ、3P はアバター頭部）と水面鏡像の弱め反射に完全準拠。
 */
export function RetroBloom() {
  const { geo, mat } = useMemo(() => {
    const pts = collectBloomPoints()
    const base = new PlaneGeometry(2, 2)
    const geo = new InstancedBufferGeometry()
    geo.index = base.index
    geo.attributes.position = base.attributes.position
    geo.attributes.uv = base.attributes.uv

    const n = pts.length
    const aPos = new Float32Array(n * 3)
    const aColor = new Float32Array(n * 3)
    const aParam = new Float32Array(n * 4)
    const aNormal = new Float32Array(n * 4)
    const c = new Color()

    pts.forEach((p, i) => {
      aPos.set(p.pos, i * 3)
      c.set(p.color)
      aColor.set([c.r, c.g, c.b], i * 3)
      aParam.set([p.radius, p.gain, p.pull, p.anam], i * 4)
      aNormal.set(p.normal, i * 4)
    })

    geo.setAttribute('aPos', new InstancedBufferAttribute(aPos, 3))
    geo.setAttribute('aColor', new InstancedBufferAttribute(aColor, 3))
    geo.setAttribute('aParam', new InstancedBufferAttribute(aParam, 4))
    geo.setAttribute('aNormal', new InstancedBufferAttribute(aNormal, 4))
    geo.instanceCount = n

    const mat = new ShaderMaterial({
      uniforms: {
        uTorchA: air.uTorchA,
        uTorchB: air.uTorchB,
        uAxisA: air.uAxisA,
        uAxisB: air.uAxisB,
        uViewer: air.uViewer,
        uAir: air.uAir,
        uMirrorPass: air.uMirrorPass,
      },
      vertexShader: /* glsl */ `
        attribute vec3 aPos;
        attribute vec3 aColor;
        attribute vec4 aParam;  // radius, gain, pull, anam
        attribute vec4 aNormal; // xyz=normal, w=mode(0 omni, 1 single, 2 double)
        uniform vec4 uTorchA, uTorchB, uViewer, uAir;
        uniform vec3 uAxisA, uAxisB;
        uniform float uMirrorPass;
        varying vec2 vUv;
        varying vec3 vColor;
        varying float vGain;
        varying float vAnam;

        float faceFactor(vec3 lDir) {
          if (aNormal.w < 0.5) return 1.0;
          float nd = dot(aNormal.xyz, lDir);
          return aNormal.w > 1.5 ? smoothstep(0.05, 0.35, abs(nd)) : smoothstep(0.05, 0.35, nd);
        }

        float torchContrib(vec4 torch, vec3 axis, vec3 obs) {
          if (torch.w < 0.005) return 0.0;
          vec3 src = uMirrorPass > 0.5 ? vec3(torch.x, -torch.y, torch.z) : torch.xyz;
          vec3 ax  = uMirrorPass > 0.5 ? vec3(axis.x, -axis.y, axis.z) : axis;
          vec3 toP = aPos - src;
          float d = length(toP);
          if (d < 0.15 || d > 58.0) return 0.0;
          vec3 dir = toP / d;
          float cone = smoothstep(0.8965, 0.9955, dot(dir, ax));
          if (cone < 0.001) return 0.0;
          vec3 toObs = normalize(obs - aPos);
          // 再帰反射アライメント（手元ライトほど強く、離れると急減）
          float align = smoothstep(0.85, 0.996, dot(toObs, -dir));
          float face = faceFactor(-dir);
          // 距離減衰＋極近距離の白飛び抑制
          float att = 1.0 / (1.0 + 0.014 * d * d);
          float nearFade = smoothstep(0.45, 1.55, d);
          float farFade = 1.0 - smoothstep(34.0, 56.0, d);
          float fresnel = uMirrorPass > 0.5 ? (0.08 + 0.92 * pow(1.0 - clamp(abs(dir.y), 0.0, 1.0), 4.0)) * 0.34 : 1.0;
          return torch.w * cone * (0.28 + 0.72 * align) * align * face * att * nearFade * farFade * fresnel;
        }

        void main() {
          vUv = uv;
          vColor = aColor;
          vAnam = aParam.w;

          // 水面鏡像パスで水面下の点は描かない
          if (uMirrorPass > 0.5 && aPos.y < 0.0) {
            vGain = 0.0;
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }

          vec3 obs = uViewer.w > 0.5 ? uViewer.xyz + vec3(0.0, 0.55, 0.0) : cameraPosition;
          float g = torchContrib(uTorchA, uAxisA, obs) + 0.52 * torchContrib(uTorchB, uAxisB, obs);

          // 予備ヘッドライト（バス停スイッチ）点灯時の寄与
          if (uAir.w > 0.005) {
            vec3 toCam = cameraPosition - aPos;
            float dc = length(toCam);
            if (dc > 0.2 && dc < 42.0) {
              vec3 vDir = (viewMatrix * vec4(aPos, 1.0)).xyz;
              float cone = smoothstep(0.92, 0.996, -normalize(vDir).z);
              float face = faceFactor(toCam / dc);
              float att = 1.0 / (1.0 + 0.025 * dc * dc);
              g += uAir.w * cone * face * att * (uMirrorPass > 0.5 ? 0.25 : 0.75);
            }
          }

          vGain = g * aParam.y;
          if (vGain < 0.004) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }

          vec3 toEye = cameraPosition - aPos;
          float dist = max(0.25, length(toEye));
          vec3 eyeDir = toEye / dist;
          // 自己遮蔽を防ぐためわずかにカメラ手前へオフセット（壁越し透けは depthTest で防ぐ）
          vec3 center = aPos + eyeDir * min(aParam.z, dist * 0.24);

          // 遠距離でも光芒が 1px に潰れないよう距離に応じた控えめな拡張＋強さに応じた膨張
          float rad = aParam.x * (0.80 + 0.028 * dist) * (0.76 + 0.36 * min(vGain, 1.4));
          vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 up    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          vec3 worldPos = center + (right * position.x + up * position.y) * rad;
          vec4 clip = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
          // 反射中心の深度を使うことで、トンネル側壁など斜め面での光芒途切れを防ぎつつ壁裏からの透けを完全に防ぐ
          vec4 centerClip = projectionMatrix * viewMatrix * vec4(center, 1.0);
          clip.z = (centerClip.z / max(centerClip.w, 0.001)) * clip.w;
          gl_Position = clip;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vColor;
        varying float vGain;
        varying float vAnam;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          if (r > 1.0) discard;
          // 物理的なレンズ Bloom（PSF）：鋭い芯 + 中域のにじみ + 広く淡い大気ハロー
          float core = exp(-r * r * 15.0) * 0.54;
          float mid  = exp(-r * 4.1) * 0.36;
          float halo = pow(max(0.0, 1.0 - r), 2.8) * 0.24;
          // 点状反射材にほんのり横方向のアナモルフィック滲み
          float streak = exp(-abs(p.y) * 13.5 - abs(p.x) * 2.5) * vAnam * 0.32;
          float glow = (core + mid + halo + streak) * smoothstep(1.0, 0.70, r);
          // 中心ほどわずかに明るくしつつ、オレンジ等の反射色が白飛びせず鮮やかに残るようにする
          vec3 col = mix(vColor, vec3(1.0, 0.80, 0.45), clamp(core * 0.55, 0.0, 0.26));
          float strength = min(vGain, 1.35);
          gl_FragColor = vec4(col * glow * strength * 0.17, 1.0);
        }
      `,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: AdditiveBlending,
      toneMapped: false,
    })

    return { geo, mat }
  }, [])

  return (
    <>
      <mesh name="retro-bloom" geometry={geo} material={mat} frustumCulled={false} renderOrder={4} />
      <TorchHitBloom />
    </>
  )
}

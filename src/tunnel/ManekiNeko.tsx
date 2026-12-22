import { Suspense, useMemo, useRef, useState } from 'react'
import { useGLTF } from '@react-three/drei'
import { play, preload } from '../audio/sfx'
import { Interactable, useXRift } from '@xrift/world-components'
import { AdditiveBlending, Mesh, MeshStandardMaterial, PlaneGeometry, ShaderMaterial, SphereGeometry, Vector3 } from 'three'
import { air } from '../rendering/volume'
import { S_COLLAPSE, frameAt, roadHeight, footprintHeight } from '../shared/constants'
import { appendCacheKey, clipToWater, makeRetroMaterial } from '../rendering/materials'

/** 置き場所: 崩落の柵の手前、来た道から向かって右寄りの、水たまりから出ている高まり。道を来る人の方を向く。 */
const NEKO_S = S_COLLAPSE - 3.15
const NEKO_LAT = 0.8

/**
 * 泥と煤で汚れた陶器の招き猫。目だけが再帰反射で、手元の懐中電灯を向けたときにだけ光る。
 */
function grime<T extends MeshStandardMaterial>(m: T, key: string, amount = 1): T {
  const mat = clipToWater(m, 1, key)
  const prev = mat.onBeforeCompile
  mat.onBeforeCompile = (shader, renderer) => {
    prev.call(mat, shader, renderer)
    shader.uniforms.uGrime = { value: amount }
    shader.fragmentShader = 'uniform float uGrime;\n' + shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      {
        // 下から泥が這い上がり、上には煤と水垂れの筋。欠けた部分は素地が覗く。
        vec2 coord=vec2(vWp.x*7.1+vWp.z*5.3,vWp.y*6.2);
        vec2 n=texture2D(uMist,coord*.7).rg;
        float streak=texture2D(uMist,vec2(vWp.x*13.+vWp.z*9.,vWp.y*.9)).g;
        float h=vWp.y-(${roadHeight(NEKO_LAT, NEKO_S).toFixed(3)});
        float mud=1.-smoothstep(.05,.2,h+.09*(n.x-.5));
        float soot=smoothstep(.32,.68,n.y+.45*streak-.2);
        float drip=smoothstep(.55,.8,streak)*smoothstep(.02,.35,h);
        float chip=smoothstep(.7,.76,texture2D(uMist,coord*1.9).r);
        vec3 c=diffuseColor.rgb;
        c=mix(c,c*vec3(.56,.5,.42),soot*.75*uGrime);
        c=mix(c,c*vec3(.38,.33,.26),drip*.7*uGrime);
        c=mix(c,vec3(.13,.1,.065),clamp(mud*.92+streak*.22*uGrime,0.,1.));
        c=mix(c,vec3(.42,.37,.3),chip*.6*uGrime);
        diffuseColor.rgb=c;
      }`,
    )
  }
  return appendCacheKey(mat, 'neko-grime')
}

/**
 * 目の前に置く加算合成のにじみ。懐中電灯が目を照らし、かつ光源が視点のそばにあるときだけ光る。
 * 板はシェーダーで常にカメラへ向け、頭に埋もれないよう少し手前へ出す。
 */
let haloMat: ShaderMaterial | null = null
function halo() {
  haloMat ??= new ShaderMaterial({
    uniforms: { uTorchA: air.uTorchA, uTorchB: air.uTorchB, uAxisA: air.uAxisA, uAxisB: air.uAxisB, uObserver: air.uViewer },
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    toneMapped: false,
    vertexShader: /* glsl */ `
      uniform vec4 uTorchA, uTorchB;
      uniform vec3 uAxisA, uAxisB;
      uniform vec4 uObserver;
      varying vec2 vUv;
      varying float vGlow;
      float shine(vec4 torch, vec3 axis, vec3 eye){
        vec3 toEye=eye-torch.xyz;
        float d=length(toEye);
        float cone=smoothstep(.886,.9828,dot(toEye/d,axis));
        // 光源・目・視点がほぼ一直線のときだけ返ってくる
        // 三人称ではカメラではなくアバターの頭を観測者にする（再帰反射材と同じ扱い）
        vec3 observer=uObserver.w>.5?uObserver.xyz+vec3(0.,.55,0.):cameraPosition;
        float retro=smoothstep(.955,.9985,dot(normalize(observer-eye),-toEye/d));
        return torch.w*cone*retro/(1.+d*d*.012);
      }
      void main(){
        vUv=uv;
        vec3 eye=(modelMatrix*vec4(0.,0.,0.,1.)).xyz;
        vGlow=shine(uTorchA,uAxisA,eye)+shine(uTorchB,uAxisB,eye);
        vec4 mv=viewMatrix*vec4(eye,1.);
        mv.xyz+=normalize(-mv.xyz)*.035;
        // 遠くでも数ピクセルに潰れないよう、距離に応じて板を広げる
        float size=(.02+.0075*length(mv.xyz))*(.6+.6*min(vGlow,1.5))*length(modelMatrix[0].xyz);
        mv.xy+=position.xy*size;
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying float vGlow;
      void main(){
        float r=length(vUv-.5)*2.;
        float core=exp(-r*r*9.);
        float soft=exp(-r*r*2.6)*.35;
        float a=(core+soft)*smoothstep(1.,.75,r)*vGlow;
        if(a<.002)discard;
        gl_FragColor=vec4(vec3(.78,1.,.45)*a*1.2,1.);
      }`,
  })
  const m = new Mesh(new PlaneGeometry(2, 2), haloMat)
  m.raycast = () => {} // 光のにじみは調べる対象に含めない
  m.frustumCulled = false
  m.renderOrder = 5
  return m
}

function eyeMaterial() {
  const mat = clipToWater(
    makeRetroMaterial({ retro: 0.975, returnGain: 1.6, color: '#cfe07a', roughness: 0.22, metalness: 0.1 }),
    1,
    'neko-eye',
  )
  const prev = mat.onBeforeCompile
  mat.onBeforeCompile = (shader, renderer) => {
    prev.call(mat, shader, renderer)
    // 視点のそばにある光（手に持ったライト）だけを強く返す。街灯や離れた光ではほぼ光らない。
    const sample = 'getSpotLightInfo( spotLight, geometryPosition, directLight );'
    shader.fragmentShader = shader.fragmentShader.replace(
      sample,
      sample + `
        directLight.color*=mix(.04,26.,smoothstep(.93,.997,dot(retroDir,directLight.direction)));
      `,
    ).replace('outgoingLight = inMist(outgoingLight, vWp);','outgoingLight = inMist(.5 * outgoingLight, vWp);')
  }
  const key = mat.customProgramCacheKey.bind(mat)
  mat.customProgramCacheKey = () => key() + '|neko-eye'
  return mat
}

/**
 * Tripo で 4 面図から起こした招き猫（2882 面、art/maneki/tripo）。高さ 1 m で来るので 0.38 m に縮める。
 * テクスチャに描かれた目は、瞳の位置に合わせた楕円の殻で塗りつぶし、その殻を再帰反射の目にする。
 * 目の位置は art/maneki/tripo/eyes.cjs で、テクスチャの暗い瞳の位置から割り出したもの（モデル座標）。
 */
const TRIPO_SCALE = 0.38
const TRIPO_EYES: { c: [number, number, number]; n: [number, number, number]; rx: number; ry: number }[] = [
  { c: [-0.135, 0.73, 0.188], n: [-0.31, -0.15, 0.94], rx: 0.05, ry: 0.039 },
  { c: [0.058, 0.733, 0.197], n: [0.23, -0.08, 0.97], rx: 0.042, ry: 0.034 },
]

/** 目の殻：浅い楕円のドーム。縁は頭の表面へ沈め、中心だけ少し盛り上げる */
function eyeShell(rx: number, ry: number) {
  const g = new SphereGeometry(1, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.42)
  g.rotateX(Math.PI / 2) // ドームの頂点を +Z へ
  g.scale(rx / Math.sin(Math.PI * 0.42), ry / Math.sin(Math.PI * 0.42), 0.022)
  g.translate(0, 0, -0.022 * Math.cos(Math.PI * 0.42) - 0.006)
  return g
}

function Model() {
  const { baseUrl } = useXRift()
  const { scene } = useGLTF(`${baseUrl}maneki_tripo.glb`)
  const model = useMemo(() => {
    const root = scene.clone(true)
    root.scale.setScalar(TRIPO_SCALE)
    const eye = eyeMaterial()
    root.traverse((o) => {
      const mesh = o as Mesh
      if (!mesh.isMesh) return
      mesh.castShadow = mesh.receiveShadow = true
      const src = mesh.material as MeshStandardMaterial
      // Tripo の色・法線・粗さはそのまま使い、足元の泥と煤の垂れだけ重ねる
      const m = new MeshStandardMaterial({
        map: src.map, normalMap: src.normalMap, roughnessMap: src.roughnessMap, metalnessMap: src.metalnessMap,
        roughness: 1, metalness: src.metalnessMap ? 1 : 0,
      })
      m.color.setRGB(.82, .78, .7) // 長年の雨ざらしで黄ばんだ釉薬
      mesh.material = grime(m, 'neko-tripo', 0.55)
    })
    const forward = new Vector3(0, 0, 1)
    for (const e of TRIPO_EYES) {
      const shell = new Mesh(eyeShell(e.rx, e.ry), eye)
      shell.position.set(...e.c)
      shell.quaternion.setFromUnitVectors(forward, new Vector3(...e.n).normalize())
      shell.castShadow = false
      shell.receiveShadow = true
      const h = halo()
      h.position.set(0, 0, 0.012)
      shell.add(h)
      root.add(shell)
    }
    return root
  }, [scene])
  // ローカルの入室ごとに一度。デコード待ちの連打もここで止める。
  const triggered = useRef(false)
  const [heard, setHeard] = useState(false)
  const meow = async () => {
    if (triggered.current) return
    triggered.current = true
    await preload('meow')
    if (!model.parent) return
    const at = model.localToWorld(new Vector3(0, .25, 0)).toArray()
    if (play('meow', { at, ref: 2.5, gain: .48 })) setHeard(true)
    else triggered.current = false
  }
  if (heard) return <primitive object={model} />
  return (
    <Interactable id="numajiri-maneki" interactionText="招き猫を調べる" onInteract={meow}>
      <group name="numajiri-inspect-cat" userData={{ inspect: meow }}><primitive object={model} /></group>
    </Interactable>
  )
}

export function ManekiNeko() {
  const placement = useMemo(() => {
    const f = frameAt(NEKO_S)
    const y = footprintHeight(NEKO_LAT, NEKO_S, .08)
    return {
      position: [f.x + f.rx * NEKO_LAT, y, f.z + f.rz * NEKO_LAT] as [number, number, number],
      // モデルの +Z を来た道（-進行方向）へ。少し内側を向かせ、わずかに傾ける。
      rotation: [0.06, f.yaw - 0.2, 0.05] as [number, number, number],
    }
  }, [])
  return (
    <group name="maneki-neko" position={placement.position} rotation={placement.rotation} scale={1.5}>
      <Suspense fallback={null}>
        <Model />
      </Suspense>
    </group>
  )
}

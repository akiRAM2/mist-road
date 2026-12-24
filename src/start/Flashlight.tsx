import { ContactFlicker, SwitchFade } from '../shared/dimming'
import { compact } from '../shared/quality'
import { useCallback, useMemo, useRef } from 'react'
import { useFrame, useLoader, useThree } from '@react-three/fiber'
import { useGLTF } from '@react-three/drei'
import { Grabbable, useInstanceState, useViewpoint, useXRift, type GrabbableTransform } from '@xrift/world-components'
import {
  CubeTexture, SRGBColorSpace,
  Mesh,
  MeshStandardMaterial,
  Group,
  Object3D,
  Quaternion,
  Raycaster,
  Vector2,
  SpotLight,
  TextureLoader,
  Vector3,
  type Material,
} from 'three'
import { beams } from '../rendering/beams'
import { PALETTE } from '../shared/constants'
import { playSwitchClick } from '../audio/clickSound'

/** 開発確認用: 1 本目を「自分が手に持っている」扱いでカメラに付ける（?torch） */
export const devTorch = { enabled: false, lit: true }

// モデルの +Z をカメラの前方（-Z）へ。少しだけ下を照らす（地面の手前〜中距離が明るくなる）
const Y_FLIP = new Quaternion()
  .setFromAxisAngle(new Vector3(0, 1, 0), Math.PI)
  .multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.028))
const HAND_OFFSET = new Vector3(0.22, -0.28, -0.35)

// 照らす円の広さ（半角、ラジアン）。変えるときは、霧の光の筋と反射材の光る範囲
// （uTorchA を使うシェーダーの cone = smoothstep(...)）も同じ比率でそろえる
const ANGLE = Math.atan(0.75 * Math.tan(0.55))

let env: CubeTexture | null = null
/** 懐中電灯の金属にだけ使う小さな夜の環境マップ。上は藍色の空、横に遠い街灯のにじみ、下は暗い水面。 */
function nightEnv() {
  if (env) return env
  const face = (kind: 'top' | 'side' | 'bottom', glow: boolean) => {
    const c = document.createElement('canvas')
    c.width = c.height = 64
    const g = c.getContext('2d')!
    const gr = g.createLinearGradient(0, 0, 0, 64)
    if (kind === 'top') { gr.addColorStop(0, '#1b2434'); gr.addColorStop(1, '#1b2434') }
    else if (kind === 'bottom') { gr.addColorStop(0, '#05070a'); gr.addColorStop(1, '#05070a') }
    else { gr.addColorStop(0, '#18202c'); gr.addColorStop(.55, '#0c1016'); gr.addColorStop(1, '#040506') }
    g.fillStyle = gr
    g.fillRect(0, 0, 64, 64)
    if (glow) {
      const rg = g.createRadialGradient(20, 26, 0, 20, 26, 22)
      rg.addColorStop(0, 'rgba(255,214,160,.9)')
      rg.addColorStop(1, 'rgba(255,214,160,0)')
      g.fillStyle = rg
      g.fillRect(0, 0, 64, 64)
    }
    return c
  }
  env = new CubeTexture([face('side', true), face('side', false), face('top', false), face('bottom', false), face('side', false), face('side', false)])
  env.colorSpace = SRGBColorSpace
  env.needsUpdate = true
  return env
}

function cloneModel(scene: Object3D) {
  const cloned = scene.clone(true)
  cloned.traverse((object) => {
    const mesh = object as Mesh
    if (!mesh.isMesh) return
    mesh.castShadow = false
    mesh.receiveShadow = false
    mesh.material = Array.isArray(mesh.material)
      ? mesh.material.map((m: Material) => m.clone())
      : mesh.material.clone()
    // 消した時にも筐体の輪郭とスイッチを見分けられる。照明は増やさない。
    for(const m of Array.isArray(mesh.material)?mesh.material:[mesh.material]){
      if(!(m instanceof MeshStandardMaterial) || mesh.name==='Bulb')continue
      const tint:Record<string,string>={
        Body:'#96988a', BatteryTube:'#b7c1a7', Switch:'#ffa462',
        Lens:'#bbc3ac', HeadShell:'#757864', Reflector:'#e8ddb2', Detail:'#d1c8a5',
      }
      m.emissive.set(tint[mesh.name]??'#a2a690')
      if(m.map) m.emissiveMap = m.map
      m.emissiveIntensity=.1
      // 夜空と街灯の映り込みで金属らしく見せる（シーンの環境光は使わない）
      m.envMap=nightEnv()
      m.envMapIntensity=mesh.name==='Reflector'?1.4:.9
    }
  })
  return cloned
}

export type FlashlightProps = {
  /** beams[] の番号（0 or 1） */
  index: number
  id: string
  transform: GrabbableTransform
  /** 影を落とすか（ワールド全体で 1 本だけ true にする） */
  shadow?: boolean
  intensity?: number
  color?: string
}

/**
 * 手に持てる懐中電灯。PC は G で持つ・クリックで点灯切替、VR はグリップで持ちトリガーで切替。
 * 点灯状態はインスタンス内で共有する。
 *
 */
export function Flashlight({ index, id, transform, shadow = false, intensity = 220, color = '#' + PALETTE.torchA.getHexString() }: FlashlightProps) {
  const { baseUrl } = useXRift()
  const { scene } = useGLTF(`${baseUrl}flashlight.glb`)
  const model = useMemo(() => cloneModel(scene), [scene])

  const [on, setOn] = useInstanceState<boolean>(`${id}:on`, true)
  const onRef = useRef(on)
  onRef.current = on

  const lightRef = useRef<SpotLight>(null)
  const target = useMemo(() => new Object3D(), [])
  // 配光の模様（scripts/make-cookie.mjs で焼いた画像）。2 本とも同じ画像を使う
  const cookie = useLoader(TextureLoader, `${baseUrl}flashlight_cookie.webp`)
  cookie.colorSpace = SRGBColorSpace
  const bulb = useMemo(() => (model.getObjectByName('Bulb') as Mesh | undefined)?.material as MeshStandardMaterial | undefined, [model])
  const lens = useMemo(() => (model.getObjectByName('Lens') as Mesh | undefined)?.material as MeshStandardMaterial | undefined, [model])

  const tmpP = useMemo(() => new Vector3(), [])
  const tmpT = useMemo(() => new Vector3(), [])
  // 接触不良のちらつき。約 1 分に 1 回、2〜3 回続けて暗くなる。2 本がそろわないように最初の時刻をばらす
  const flicker = useMemo(() => new ContactFlicker(20 + Math.random() * 40), [])
  const switchFade = useRef(new SwitchFade())

  // 自分が持っている間は、PC / スマホでは視線の方向へライトを向ける
  // （持ち方に関係なく「見ている所を照らす」。VR は手の向きのまま）
  const aimRef = useRef<Group>(null)
  const heldByMe = useRef(false)
  const { getViewpoint } = useViewpoint()
  const getScene = useThree(s=>s.get)
  const toggle = useCallback(() => {
    // PC・タッチは保持中に通常の Interactable を押せない。猫への一度目の操作だけ転送する。
    const {scene: world,camera,gl}=getScene()
    if (heldByMe.current && onRef.current && !gl.xr.isPresenting) {
      const cat=world.getObjectByName('numajiri-inspect-cat')
      if(cat && camera.position.distanceToSquared(cat.getWorldPosition(new Vector3())) < 16) {
        const ray=new Raycaster()
        ray.far=3.5
        ray.setFromCamera(new Vector2(),camera)
        if(ray.intersectObject(cat,true).length) {
          void cat.userData.inspect()
          return
        }
      }
    }
    const next = !onRef.current
    playSwitchClick(next)
    setOn(next)
  }, [setOn,getScene])
  const onGrab = useCallback((e: { isMine: boolean }) => {
    heldByMe.current = e.isMine
  }, [])
  const onRelease = useCallback(() => {
    heldByMe.current = false
  }, [])
  const qParent = useMemo(() => new Quaternion(), [])
  const qGoal = useMemo(() => new Quaternion(), [])
  const vTmp = useMemo(() => new Vector3(), [])
  const vTmp2 = useMemo(() => new Vector3(), [])

  useFrame(({ camera, gl }, delta) => {
    const light = lightRef.current
    if (!light) return

    const aim = aimRef.current
    const torch = devTorch.enabled && index === 0
    if (aim && aim.parent) {
      // 三人称では視線に合わせず、手に持った懐中電灯の向きのまま照らす。
      // カメラとの距離では判定しない（一人称で離れて掴むと、三人称扱いになって後ろを照らすため）
      const thirdPerson = !torch && getViewpoint() === 'third-person'
      if ((heldByMe.current || torch) && !gl.xr.isPresenting && !thirdPerson) {
        aim.parent.getWorldQuaternion(qParent).invert()
        camera.getWorldQuaternion(qGoal)
        qGoal.multiply(Y_FLIP)
        qGoal.premultiply(qParent)
        aim.quaternion.slerp(qGoal, 1 - Math.exp(-delta * 18))
        if (torch) {
          camera.getWorldQuaternion(qParent)
          camera.getWorldPosition(vTmp2)
          vTmp.copy(HAND_OFFSET).applyQuaternion(qParent).add(vTmp2)
          aim.parent.worldToLocal(vTmp)
          aim.position.copy(vTmp)
        }
      } else if (heldByMe.current && thirdPerson && !gl.xr.isPresenting) {
        // 三人称：手の向きのまま。ただし掴んだ姿勢では懐中電灯が手の後ろを向くので、前へ向け直す
        aim.quaternion.slerp(Y_FLIP, 1 - Math.exp(-delta * 10))
        aim.position.set(0, 0, 0)
      } else if (aim.quaternion.w < 0.9999 || aim.position.lengthSq() > 0) {
        aim.quaternion.slerp(qGoal.identity(), 1 - Math.exp(-delta * 10))
        aim.position.set(0, 0, 0)
      }
    }

    const switched = switchFade.current.step(torch ? devTorch.lit : onRef.current,delta)
    const power = switched * flicker.step(delta)
    light.intensity = intensity * power
    if (bulb) bulb.emissiveIntensity = .1 + 3.6 * power
    if (lens) lens.opacity = 0.1 + 0.22 * power

    light.getWorldPosition(tmpP)
    target.getWorldPosition(tmpT)
    const b = beams[index]
    if (b) {
      b.pos.copy(tmpP)
      b.dir.copy(tmpT).sub(tmpP).normalize()
      b.power = power
    }

  })

  return (
    <>
      <Grabbable id={id} transform={transform} onUseStart={toggle} onGrab={onGrab} onRelease={onRelease}>
        <group ref={aimRef}>
        <primitive object={model} />
        <primitive object={target} position={[0, 0, 6]} />
        <spotLight
          ref={lightRef}
          position={[0, 0, 0.11]}
          target={target}
          color={color}
          intensity={0}
          distance={46}
          angle={ANGLE}
          penumbra={0.35}
          decay={1.46}
          map={cookie}
          castShadow={shadow}
          shadow-mapSize={compact?[512,512]:[1024,1024]}
          shadow-bias={-0.0006}
          shadow-normalBias={0.035}
          shadow-camera-near={0.5}
          shadow-camera-far={40}
        />
        </group>
      </Grabbable>
    </>
  )
}



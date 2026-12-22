/// <reference types="vite/client" />
import { useRapier } from '@react-three/rapier'
import { createRoot } from 'react-dom/client'
import { XRiftProvider } from '@xrift/world-components'
import { DevEnvironment } from '@xrift/world-components/dev'
import { useEffect } from 'react'
import { useThree } from '@react-three/fiber'
import { Raycaster, Vector2 } from 'three'
import { World } from './World'
import { SPAWN } from './shared/constants'
import { devTorch } from './start/Flashlight'

// ?torch: 1 本目の懐中電灯を手に持った状態で確認する
devTorch.enabled = new URLSearchParams(location.search).has('torch')
devTorch.lit = !new URLSearchParams(location.search).has('off')

// DevEnvironment がゲームキーの伝播を止める前に登録する。公開版には含めない。
const toggle = (event: KeyboardEvent) => {
  if(devTorch.enabled && event.code==='KeyF' && !event.repeat) devTorch.lit = !devTorch.lit
}
window.addEventListener('keydown',toggle,true)
if(import.meta.hot)import.meta.hot.dispose(()=>window.removeEventListener('keydown',toggle,true))
import './style.css'
import { air } from './rendering/volume'
const testThird = new URLSearchParams(location.search).has('third')

// 確認用: ?spawn=x,y,z で開始位置を変えられる
// 例: ?spawn=-1.3,0,-0.3,0（x,y,z,yaw[deg]）
const spawnParam = new URLSearchParams(location.search).get('spawn')?.split(',').map(Number)
const spawn = spawnParam
  ? {
      position: [spawnParam[0], spawnParam[1], spawnParam[2]] as [number, number, number],
      yaw: spawnParam[3] ?? 0,
    }
  : undefined

// 場所や懐中電灯を指定した確認ではオープニングを省く。?opening で必ず出し、?noopening で必ず省く
const query = new URLSearchParams(location.search)
const opening = query.has('opening') || !(query.has('spawn') || query.has('torch') || query.has('noopening'))

/** 開発時だけ: 自動確認スクリプトからシーンを覗けるようにする */
function DebugHandle() {
  const rapier = useRapier()
  const scene = useThree((s) => s.scene)
  const camera = useThree((s) => s.camera)
  const gl = useThree((s) => s.gl)
  useEffect(() => {
    Object.assign(window, { __torch:devTorch, __air: air, __gl: gl, __rapier: rapier, __scene: scene, __cam: camera, __three: { Raycaster, Vector2 } })
  }, [scene, camera, gl, rapier])
  return null
}

function App() {
  return (
    <XRiftProvider baseUrl="/" viewpointImplementation={testThird ? {
      viewpoint: 'third-person', getViewpoint: () => 'third-person',
    } : undefined}>
      <DevEnvironment
        shadows
        spawnPosition={spawn?.position ?? SPAWN}
        moveSpeed={2.6}
        physicsConfig={{ gravity: 9.81, allowInfiniteJump: false }}
        camera={{ fov: 68, near: 0.05, far: 320 }}
      >
        <World spawn={spawn} opening={opening} />
        <DebugHandle />
      </DevEnvironment>
    </XRiftProvider>
  )
}

const rootElement = document.getElementById('root')
if (!rootElement) throw new Error('Root element not found')
createRoot(rootElement).render(<App />)

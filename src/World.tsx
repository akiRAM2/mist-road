import { SunkenBicycle } from './road/Missing'
import { RoadCones } from './road/RoadCones'
import { Canopy } from './vegetation/Canopy'
import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useGLTF } from '@react-three/drei'
import { useFrame, useThree } from '@react-three/fiber'
import { Sphere, type Group, type InstancedMesh, type Mesh, type Object3D } from 'three'
import { Understory, WeatherMap } from './vegetation/Understory'
import { SpawnPoint, useXRift } from '@xrift/world-components'
import { CuboidCollider, RigidBody } from '@react-three/rapier'
import { loadFonts } from './shared/fonts'
import { PALETTE, SPAWN, footprintHeight } from './shared/constants'
import { boot } from './rendering/volume'
import { allReady, programsOf, type Program } from './shared/warm'
import { warmTour } from './shared/warmTour'
import { HorizonVeil, Sky, Treeline } from './atmosphere/Sky'
import { GroundMist, Lighting, Motes } from './atmosphere/Atmosphere'
import { Swamp } from './terrain/Swamp'
import { Pond } from './terrain/Pond'
import { Trees } from './vegetation/Trees'
import { Broadleaf } from './vegetation/Broadleaf'
import { TwigDecals } from './terrain/TwigDecals'
import { StreetLamp } from './start/StreetLamp'
import { Flashlight } from './start/Flashlight'
import { PowerLines } from './start/PowerLines'
import { Props } from './road/Props'
import { Litter } from './start/Litter'
import { FallenLeaves } from './terrain/FallenLeaves'
import { CrateBase } from './start/CrateBase'
import { GroundDecals } from './terrain/GroundDecals'
import { FogWisps } from './atmosphere/FogWisps'
import { PortalSmoke } from './atmosphere/PortalSmoke'
import { RetroBloom } from './rendering/RetroBloom'
import { StartBack } from './start/StartBack'
import { compact, useSlowScreen } from './shared/quality'
import { Ambience } from './audio/Ambience'
import { Tunnel } from './tunnel/Tunnel'
import { Safe } from './shared/Safe'
import { Opening } from './start/Opening'

export type WorldProps = {
  preview?: boolean
  /** 開発確認用の開始位置・向き */
  spawn?: { position: [number, number, number]; yaw: number }
  /** 入室時のオープニング演出を出すか */
  opening?: boolean
}

// スタート付近の道はまっすぐ -Z 向き（lat = x, s = 9 - z）
const CRATE_TOP = footprintHeight(-2.05, 9 - 1.6, .42) + 0.46 + 0.035

export function World({ opening = true, ...props }: WorldProps) {
  // オープニングは、準備が終わるまで隠しておくワールド本体の外に置く
  // ワールドの組み立ては画面を何度か止めるので、文字が出切って動きがなくなってから始める（出ないときの保険は 6 秒）
  const intro = opening && !props.preview
  const [start, setStart] = useState(!intro)
  const [floor, setFloor] = useState(intro)
  useEffect(() => {
    if (!intro) return
    const ids = [setTimeout(() => setStart(true), 6000), setTimeout(() => setFloor(false), 45000)]
    return () => ids.forEach(clearTimeout)
  }, [intro])
  // 画素密度を変えると画面が一度消える。組み立てで止まる直前に変えると文字が数秒消えるので、オープニングの前に済ませる
  const setDpr = useThree(s => s.setDpr)
  useLayoutEffect(() => { if (compact) setDpr(Math.min(window.devicePixelRatio, 2)) }, [setDpr])
  const spawn = props.spawn
  return <>
    {intro && <Safe name="opening"><Opening onShown={() => setStart(true)} onOpen={() => setFloor(false)} /></Safe>}
    {!props.preview && <SpawnPoint position={spawn?.position ?? SPAWN} yaw={spawn?.yaw ?? 0} />}
    {/* 組み立てで画面が止まる間に、道の当たり判定をすり抜けて落ちないように支える厚い床。幕が開く前（まだ黒い間）に外す */}
    {floor && <RigidBody type="fixed" colliders={false}><CuboidCollider args={[12, 3, 12]} position={[SPAWN[0], -2.88, SPAWN[2]]} /></RigidBody>}
    {/* 素材の読み込み待ちをここで受け止める。外へ伝わるとオープニングごと隠れて、文字が数秒消える */}
    <Suspense fallback={null}>{start && <Road {...props} />}</Suspense>
  </>
}

function Road({ preview = false }: WorldProps) {
  const { baseUrl } = useXRift()
  // 看板の文字を描く前にフォントを読み込む（失敗しても代替書体で続行）。同時に懐中電灯 GLB も先読みする
  const [fontsReady, setFontsReady] = useState(false)
  useEffect(() => {
    useGLTF.preload(`${baseUrl}flashlight.glb`)
    loadFonts(baseUrl).then(() => setFontsReady(true))
  }, [baseUrl])
  // スマホは画面の画素密度が 3 倍あり、全画素で霧の計算をすると重い。見た目がほぼ変わらない 2 倍までに抑える
  // さらに、重い場面ではフレームレートを見て描画解像度を自動で下げ、軽い場面では戻す（1.4〜2 倍の範囲）
  const setDpr=useThree(s=>s.setDpr)
  const dyn=useRef({dpr:2,acc:0,frames:0,cool:0})
  useEffect(()=>{
    if(!compact) return
    const prev=window.devicePixelRatio
    dyn.current.dpr=Math.min(prev,2)
    setDpr(dyn.current.dpr)
    return ()=>setDpr(prev)
  },[setDpr])
  useFrame((_,dt)=>{
    if(!compact||boot.settledAt<0||boot.warmedAt<0) return // 準備中（下見を含む）の遅さで解像度を下げない
    const d=dyn.current
    d.acc+=Math.min(dt,.25); d.frames++; d.cool-=dt
    if(d.acc<1.5) return
    const fps=d.frames/d.acc
    d.acc=0; d.frames=0
    if(d.cool>0) return
    const max=Math.min(window.devicePixelRatio,2)
    let next=d.dpr
    if(fps<40) next=Math.max(1.4,d.dpr-.2)
    else if(fps>56) next=Math.min(max,d.dpr+.1)
    if(Math.abs(next-d.dpr)>.01){ d.dpr=next; setDpr(next); d.cool=1.5 }
  })
  useSlowScreen()
  const exterior=useRef<Group>(null)
  useFrame(({camera})=>{
    if(exterior.current) exterior.current.visible=camera.matrixWorld.elements[14]>-55
  })
  // シェーダーを並列コンパイルし終えるまでワールドを隠す。
  // スタート周辺を優先して 1 パスで素早く表示し、47 m 先のトンネルや後から読み込む GLB は表示後にバックグラウンドで準備する。
  const root = useRef<Group>(null)
  const warmed = useRef(false)
  useFrame(({ gl, camera, scene }) => {
    const g = root.current
    if (!g || warmed.current) return
    warmed.current = true
    const reveal = () => { g.visible = true; if (boot.revealedAt < 0) boot.revealedAt = performance.now() }
    const run = async () => {
      if (typeof gl.compileAsync !== 'function') return reveal()
      g.visible = true // compile() が隠れたライトを数えないように、呼ぶ瞬間だけ表示扱いにする
      // 47 m 先の隧道（坑内の小物・シェーダーが全体の約半分）は最初の準備から外し、霧の奥なので表示後に準備してから出す
      const tunnel = scene.getObjectByName('swamp-tunnel')
      if (tunnel) tunnel.visible = false
      // スタートから 28 m より遠い小物も最初の準備から外し、表示後に準備して出す（霧の奥なので見えない）
      const far: Object3D[] = []
      const sphere = new Sphere()
      g.traverseVisible(o => {
        const m = o as Mesh
        if (!m.isMesh || !m.geometry || (m as InstancedMesh).isInstancedMesh) return
        if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere()
        sphere.copy(m.geometry.boundingSphere!).applyMatrix4(m.matrixWorld)
        if (sphere.radius < 12 && sphere.center.distanceTo(camera.position) - sphere.radius > 28) far.push(m)
      })
      for (const m of far) m.visible = false
      // シーン全体を渡す（ワールドの部分木を渡すとライトが二重に数えられ、別のシェーダーになる）
      const job = gl.compileAsync(scene, camera)
      g.visible = false
      await job
      reveal()
      // 近づくまで隠しておく部品（隧道の中ほど・奥、スマホで遠くの小物）。表示中だけ数えると漏れ、
      // 歩いて初めて出た瞬間に同期コンパイルで 0.1〜1 秒止まるので、ここで一緒に準備しておく
      const lazy: Object3D[] = []
      scene.traverse(o => { if (o.userData.lazyWarm && !o.visible) lazy.push(o) })
      if (!tunnel && !far.length && !lazy.length) return
      // 表示した次のフレームから隧道を準備（compile は可視のものだけを数えるので、呼ぶ瞬間だけ表示扱い）
      await new Promise(r => setTimeout(r, 50))
      // 一度に渡すとシェーダーの作成が 1 フレームに集中して 1〜2 秒固まるので、小分けにして 1 フレームずつ進める
      const parts: Object3D[] = [...far]
      // 隧道の直下の部品のうち、表示中のものだけ（実行中に出し入れする部品は触らない）
      if (tunnel) for (const o of tunnel.children) if (o.visible) parts.push(o)
      const frame = () => new Promise(r => requestAnimationFrame(() => r(null)))
      const pending = new Set<Program>()
      const jobs = [...parts, ...lazy]
      for (let i = 0; i < jobs.length; i += 4) {
        if (tunnel) tunnel.visible = true // 光源の数を最終形にそろえる
        for (const m of far) m.visible = true
        for (const o of jobs.slice(i, i + 4)) {
          const was = o.visible
          o.visible = true // compile は渡した部品自身が表示中でないと何も数えない
          try { gl.compile(o, camera, scene); programsOf(gl, o, pending) } catch { /* 準備できない部品は描画時に任せる */ }
          o.visible = was
        }
        if (tunnel) tunnel.visible = false
        for (const m of far) m.visible = false
        await frame()
      }
      // 作ったシェーダーそのものがリンクし終えるまで待つ（最長 20 秒。待たずに使うと描画時に同期で待たされる）
      for (const until = performance.now() + 20000; !allReady(pending) && performance.now() < until;) await frame()
      // 隠したままの部品は、初めて描くときのシェーダー情報の読み出しも先に済ませる（1 フレーム数個ずつ）
      let primed = 0
      for (const p of pending) { if (!p.isReady()) continue; p.getUniforms(); p.getAttributes(); if (++primed % 3 === 0) await frame() }
      // 出すときも少しずつ（初めて描く部品のシェーダー情報の読み出しが 1 フレームに集中しないように）
      // 部品の中の個々のメッシュ単位で、同じ材質を初めて使うものから順に 1 フレーム数個ずつ出す
      const meshes: Object3D[] = []
      for (const o of parts) o.traverseVisible(m => { const r = m as unknown as { isMesh?: boolean; isPoints?: boolean; isLine?: boolean }; if (r.isMesh || r.isPoints || r.isLine) meshes.push(m) })
      for (const m of meshes) m.visible = false
      for (const o of parts) o.visible = true
      if (tunnel) tunnel.visible = true
      const seen = new Set<unknown>()
      let budget = 0
      for (const m of meshes) {
        const mat = (m as Mesh).material
        const fresh = !seen.has(mat)
        seen.add(mat)
        m.visible = true
        if (fresh && ++budget >= 3) { budget = 0; await frame() }
      }
    }
    // 初回描画で全シェーダーの情報ログを同期で読み出す検査（three の checkShaderErrors）は、
    // ANGLE/D3D11 やモバイルでプログラム数ぶん待たされるため本番では切る（エラー時は描画されないだけ）
    if (!import.meta.env.DEV) gl.debug.checkShaderErrors = false
    g.visible = false
    // 並列準備が何らかの理由で終わらないときの保険（15 秒）。短くすると、準備の途中で表示して残りを画面を止めて同期コンパイルすることになり、かえって遅い
    const timer = setTimeout(reveal, 15000)
    // 隧道の準備が終わらない端末でも、プレイヤーが近づく前（8 秒）には必ず出す
    setTimeout(() => { const t = scene.getObjectByName('swamp-tunnel'); if (t) t.visible = true }, 8000)
    // 下見が終わらない・失敗したときの保険（25 秒）。オープニングや解像度の自動調整を待たせ続けない
    const stampWarmed = () => { if (boot.warmedAt < 0) boot.warmedAt = performance.now() }
    setTimeout(stampWarmed, 25000)
    run().catch(error => console.warn('シェーダーの事前準備を省略', error)).finally(() => { clearTimeout(timer); reveal(); boot.settledAt = performance.now() })
      .then(() => warmTour(gl, scene, camera))
      .catch(error => console.warn('下見を省略', error))
      .finally(stampWarmed)
  })
  if (!fontsReady) return null
  return (
    <group ref={root}>
      <Safe name="weather"><Suspense fallback={null}><WeatherMap /></Suspense></Safe>

      <Lighting />
      <Safe name="sky">
        <Sky />
        <Treeline />
        <HorizonVeil />
      </Safe>

      <Safe name="swamp">
        <Swamp />
      </Safe>

      {/* 反射用の複製は作らず、実物を水面下のカメラから描く */}
      <Safe name="tunnel">
        <Tunnel />
      </Safe>
      <group ref={exterior}>
      <Safe name="bank"><Suspense fallback={null}><Understory /></Suspense></Safe>
      <Safe name="trees"><group name="dbg-trees">
        <Canopy />
        <Trees />
        <Suspense fallback={null}><Broadleaf /></Suspense>
      </group></Safe>
      <Safe name="pond"><Pond /><SunkenBicycle /></Safe>
      </group>
      <Safe name="lamp">
        <StreetLamp />
        <PowerLines />
      </Safe>
      <Safe name="props">
        <RoadCones />
        <Props />
        <group userData={{ swampSkipReflection: true }}>
          <Litter />
          <FallenLeaves />
          <CrateBase />
          <GroundDecals />
          <Suspense fallback={null}><TwigDecals /></Suspense>
        </group>
        <StartBack />
      </Safe>

      {/* 木箱の上の懐中電灯 2 本（影を落とすのは 1 本目だけ。ライト数を初回から固定するため Suspense で遅らせない） */}
      <Safe name="flashlights">
      <Flashlight
        index={0}
        id="flashlight-a"
        shadow
        transform={{ position: { x: -2.2, y: CRATE_TOP - 0.002, z: 1.55 }, rotation: { x: -0.045, y: Math.PI + 0.08, z: Math.PI / 2 + 0.05 } }}
      />
      <Flashlight
        index={1}
        id="flashlight-b"
        intensity={82}
        color={'#' + PALETTE.torch.getHexString()}
        transform={{ position: { x: -1.85, y: CRATE_TOP - 0.002, z: 1.7 }, rotation: { x: -0.045, y: 0.83, z: Math.PI / 2 - 0.07 } }}
      />
      </Safe>

      <Safe name="atmosphere">
        <GroundMist />
        <Motes />
        <FogWisps count={compact ? 26 : 46} />
        <PortalSmoke count={compact ? 20 : 34} />
        <RetroBloom />
      </Safe>
      {!preview && (
        <Safe name="audio">
          <Ambience />
        </Safe>
      )}
    </group>
  )
}


import {
  BackSide, DoubleSide, FrontSide, InstancedMesh, Mesh, MeshDepthMaterial, PerspectiveCamera, Scene, Vector4, WebGLRenderTarget,
  type BufferGeometry, type Camera, type Material, type Object3D, type Side, type WebGLRenderer,
} from 'three'
import { computeBoundsTree } from 'three-mesh-bvh'
import { prepareAudio } from '../audio/sfx'
import { S_COLLAPSE, roadHeight, toWorld } from './constants'
import { compact } from './quality'
import { allReady, programsOf, type Program } from './warm'

/**
 * オープニングの黒画面の裏で行う「下見」。見た目は何も変えない。
 * 1. 近づくまで隠している部品（隧道の中ほど・奥、スマホで遠くの小物）と影用のシェーダーまで並列コンパイルし、リンク完了を待つ
 * 2. 懐中電灯の当たり判定用に、大きな形の検索用の索引（BVH）を 1 フレーム 1 つずつ作る
 * 3. 道に沿った視点から 1 ピクセルだけ描き、影・主画面のシェーダーやバッファーの「初めて使う」処理を済ませる
 *    最初の 1 回だけは視野の外の物もすべて描き、続けて水面の鏡像と同じ条件でも描く
 * 4. 音の再生装置を先に作る（音はまだ鳴らさない）
 * 歩いている最中に初回処理で止まらないようにするため。
 */
const frame = () => new Promise(r => requestAnimationFrame(() => r(null)))

/** 隠している部品を、呼んでいる間だけ表示扱いにする（戻す関数を返す） */
function showHidden(scene: Scene) {
  const shown: Object3D[] = []
  scene.traverse(o => {
    if ((o.userData.lazyWarm || o.name === 'swamp-tunnel') && !o.visible) { o.visible = true; shown.push(o) }
  })
  return () => { for (const o of shown) o.visible = false }
}

/** 視野の外の物も描かせる（戻す関数を返す）。見回して初めて影や画面に入った瞬間に、シェーダーを作って止まるのを防ぐ */
function drawAll(scene: Scene) {
  const changed: Object3D[] = []
  scene.traverse(o => { if (o.frustumCulled) { o.frustumCulled = false; changed.push(o) } })
  return () => { for (const o of changed) o.frustumCulled = true }
}

/** 水面の鏡像に写さない物を、呼んでいる間だけ隠す（planar.ts と同じ条件。戻す関数を返す） */
function hideFromMirror(scene: Scene) {
  const hidden: Object3D[] = []
  scene.traverseVisible(o => { if (o.userData.swampSkipReflection) { o.visible = false; hidden.push(o) } })
  return () => { for (const o of hidden) o.visible = true }
}

const flip: Record<number, Side> = { [FrontSide]: BackSide, [BackSide]: FrontSide, [DoubleSide]: DoubleSide }
/** three の影のパスと同じ条件の深度材質を付けた身代わり（shadowWarm.ts と同じ考え方） */
function shadowProxies(root: Object3D) {
  const group = new Scene()
  const seen = new Set<string>()
  root.traverseVisible(o => {
    const mesh = o as Mesh
    if (!mesh.isMesh || !mesh.castShadow) return
    for (const m of (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as (Material & { map?: unknown; alphaMap?: unknown; displacementMap?: unknown; displacementScale?: number })[]) {
      if (!m || !m.visible) continue
      const custom = mesh.customDepthMaterial
      const own = !!(m.displacementMap && m.displacementScale) || !!((m.alphaMap || m.map) && m.alphaTest > 0) || m.alphaToCoverage
      const side = m.shadowSide !== null ? m.shadowSide : flip[m.side]
      const inst = (mesh as InstancedMesh).isInstancedMesh
      const key = [custom?.uuid ?? '', own ? m.uuid : '', side, inst ? 1 : 0, mesh.geometry.morphAttributes.position ? 1 : 0].join('|')
      if (seen.has(key)) continue
      seen.add(key)
      let depth: Material
      if (custom) depth = custom
      else {
        const d = new MeshDepthMaterial()
        d.side = side
        if (own) {
          d.map = (m.map ?? null) as never; d.alphaMap = (m.alphaMap ?? null) as never
          d.alphaTest = m.alphaToCoverage ? .5 : m.alphaTest
          d.displacementMap = (m.displacementMap ?? null) as never; d.displacementScale = m.displacementScale ?? 1
        }
        depth = d
      }
      const proxy = inst ? new InstancedMesh(mesh.geometry, depth, 1) : new Mesh(mesh.geometry, depth)
      proxy.frustumCulled = false
      group.add(proxy)
    }
  })
  return group
}

/** 懐中電灯の当たり判定に使う大きな形（不透明・インスタンスでない・三角形が多い）に BVH を作る */
export function bvhCandidates(scene: Object3D) {
  const list = new Set<BufferGeometry>()
  scene.traverse(o => {
    const m = o as Mesh
    if (!m.isMesh || (o as InstancedMesh).isInstancedMesh || (o as unknown as { isSkinnedMesh?: boolean }).isSkinnedMesh) return
    const mats = Array.isArray(m.material) ? m.material : [m.material]
    if (mats.every(x => x?.transparent)) return
    const g = m.geometry as BufferGeometry & { boundsTree?: unknown }
    if (!g?.attributes.position || g.boundsTree || g.morphAttributes.position) return
    const tris = (g.index ? g.index.count : g.attributes.position.count) / 3
    if (tris >= 256) list.add(g)
  })
  return list
}

/** 水面の鏡像と同じ条件（描画先がレンダーターゲット、影は使い回し）で 1 回描く */
function renderAsMirror(gl: WebGLRenderer, scene: Scene, cam: Camera) {
  const target = new WebGLRenderTarget(64, 36)
  const xr = gl.xr.enabled, auto = gl.shadowMap.autoUpdate, needs = gl.shadowMap.needsUpdate, prev = gl.getRenderTarget()
  const restore = hideFromMirror(scene)
  try {
    gl.xr.enabled = false
    gl.shadowMap.autoUpdate = false; gl.shadowMap.needsUpdate = false
    gl.setRenderTarget(target)
    gl.render(scene, cam)
  } finally {
    restore()
    gl.setRenderTarget(prev)
    gl.xr.enabled = xr; gl.shadowMap.autoUpdate = auto; gl.shadowMap.needsUpdate = needs
    target.dispose()
  }
}

export async function warmTour(gl: WebGLRenderer, scene: Scene, main: Camera, budgetMs = compact ? 16000 : 12000) {
  if (gl.xr.isPresenting) return
  const until = performance.now() + budgetMs
  const src = main as PerspectiveCamera
  const cam = new PerspectiveCamera(100, src.aspect || 16 / 9, src.near || .05, src.far || 320)
  const eye = (s: number, dir: number) => {
    const [x, , z] = toWorld(0, s, 0), y = roadHeight(0, s) + 1.5
    const [tx, , tz] = toWorld(0, s + dir * 4, 0)
    cam.position.set(x, y, z); cam.lookAt(tx, y - .25, tz); cam.updateMatrixWorld()
  }

  // 1) 隠した部品・影用まで並列コンパイルして、作ったシェーダーそのもののリンク完了を待つ
  const programs = new Set<Program>()
  {
    eye(4, 1)
    const restore = showHidden(scene)
    const prev = gl.getRenderTarget()
    const target = new WebGLRenderTarget(1, 1)
    try {
      gl.compile(scene, cam); programsOf(gl, scene, programs)
      // 影のパスは描画先がレンダーターゲット。シェーダーの目印に入る光源の数は、直前の描画の値（最初の 1 回は 0）が使われるので両方作る
      const proxies = shadowProxies(scene)
      gl.setRenderTarget(target)
      gl.compile(proxies, cam, scene); programsOf(gl, proxies, programs)
      gl.compile(proxies, cam, new Scene()); programsOf(gl, proxies, programs)
      // 水面の鏡像用も並列で作っておく（描く瞬間に作ると、オープニングの待ち時間が延びる）
      const unhide = hideFromMirror(scene)
      try { gl.compile(scene, cam); programsOf(gl, scene, programs) } finally { unhide() }
    } catch (error) { console.warn('下見のコンパイルを一部省略', error) }
    finally { gl.setRenderTarget(prev); target.dispose(); restore() }
  }
  while (!allReady(programs) && performance.now() < until) await frame()
  // 初めて使うときのシェーダー情報の読み出しも先に（リンク済みなら軽い）
  let n = 0
  for (const p of programs) { if (!p.isReady()) continue; p.getUniforms(); p.getAttributes(); if (++n % 24 === 0) await frame() }

  // 2) 当たり判定用の BVH を 1 フレームに 1 つ
  for (const g of bvhCandidates(scene)) {
    if (performance.now() > until) break
    // 道路は描く範囲（drawRange）をカメラに合わせて毎フレーム変えるので、今の範囲ではなく形全体で索引を作る
    const range = { start: 0, count: g.index ? g.index.count : g.attributes.position.count }
    // indirect と range は three-mesh-bvh 0.8.3 の型定義にない
    try { computeBoundsTree.call(g, { indirect: true, range } as Parameters<typeof computeBoundsTree>[0]) } catch { /* 作れない形は通常の判定のまま */ }
    await frame()
  }

  // 3) 道に沿った視点から 1 ピクセルだけ描く（影も描かせる）。往路と復路の向き
  const views: [number, number][] = []
  const step = compact ? 8 : 6
  for (let s = 0; s <= S_COLLAPSE + 2; s += step) views.push([s, 1], [s, -1])
  const vp = new Vector4(), sc = new Vector4()
  const perFrame = compact ? 1 : 2
  for (let i = 0; i < views.length && performance.now() < until; i += perFrame) {
    await frame()
    const restore = showHidden(scene)
    const cull = i === 0 ? drawAll(scene) : null
    const prev = gl.getRenderTarget(), test = gl.getScissorTest(), auto = gl.autoClear
    gl.getViewport(vp); gl.getScissor(sc)
    try {
      gl.setRenderTarget(null)
      gl.setViewport(0, 0, 1, 1); gl.setScissor(0, 0, 1, 1); gl.setScissorTest(true)
      for (const [s, dir] of views.slice(i, i + perFrame)) {
        eye(s, dir)
        gl.shadowMap.needsUpdate = true
        gl.render(scene, cam)
        if (cull && dir === 1) renderAsMirror(gl, scene, cam)
      }
    } catch (error) { console.warn('下見の描画を中断', error); break }
    finally {
      gl.setRenderTarget(prev); gl.setViewport(vp); gl.setScissor(sc); gl.setScissorTest(test); gl.autoClear = auto
      cull?.()
      restore()
    }
  }

  // 4) 最初のクリックやキー操作の瞬間に音の再生装置を作ると 0.1 秒ほど止まるので、先に作っておく
  prepareAudio()
}

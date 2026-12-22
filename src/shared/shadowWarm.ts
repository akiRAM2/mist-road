import {
  WebGLRenderTarget, Scene, type Camera, type WebGLRenderer,
  BackSide, DoubleSide, FrontSide, Group, InstancedMesh, Material, Mesh, MeshDepthMaterial, Object3D, Side,
} from 'three'

const flip: Record<number, Side> = { [FrontSide]: BackSide, [BackSide]: FrontSide, [DoubleSide]: DoubleSide }

/**
 * 影を落とす物の「影用シェーダー」を並列コンパイルで事前準備するための身代わりを作る。
 * three は影のシェーダーを compileAsync で準備しないため、表示した最初のフレームで同期コンパイルになり、
 * 端末によっては 1〜2 秒固まる。WebGLShadowMap.getDepthMaterial と同じ条件で深度材質を組み、
 * 同じジオメトリ・同じ種類（InstancedMesh など）の身代わりに付けて compileAsync に渡す。
 */
export function shadowProxies(root: Object3D): Group {
  const group = new Group()
  const seen = new Set<string>()
  root.traverseVisible(o => {
    const mesh = o as Mesh
    if (!mesh.isMesh || !mesh.castShadow) return
    const mats = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as (Material & {
      map?: unknown; alphaMap?: unknown; displacementMap?: unknown; displacementScale?: number
    })[]
    for (const m of mats) {
      if (!m || !m.visible) continue
      const custom = mesh.customDepthMaterial
      const needsOwn = !!(m.displacementMap && m.displacementScale) || !!((m.alphaMap || m.map) && m.alphaTest > 0) || m.alphaToCoverage
      const side = m.shadowSide !== null ? m.shadowSide : flip[m.side]
      const inst = (mesh as InstancedMesh).isInstancedMesh
      const key = [custom?.uuid ?? '', needsOwn ? m.uuid : '', side, inst ? 1 : 0, mesh.geometry.morphAttributes.position ? 1 : 0].join('|')
      if (seen.has(key)) continue
      seen.add(key)
      let depth: Material
      if (custom) depth = custom
      else {
        const d = new MeshDepthMaterial()
        d.side = side
        if (needsOwn) {
          d.map = (m.map ?? null) as never
          d.alphaMap = (m.alphaMap ?? null) as never
          d.alphaTest = m.alphaToCoverage ? 0.5 : m.alphaTest
          d.displacementMap = (m.displacementMap ?? null) as never
          d.displacementScale = m.displacementScale ?? 1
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

/** 影のパスと同じく描画先をレンダーターゲットにした状態で、身代わりを並列コンパイルする */
let warmTarget: WebGLRenderTarget | null = null
const emptyScene = new Scene()
export function warmShadows(gl: WebGLRenderer, camera: Camera, scene: Scene): Promise<unknown> {
  warmTarget ??= new WebGLRenderTarget(1, 1)
  const prev = gl.getRenderTarget()
  gl.setRenderTarget(warmTarget)
  try {
    // 影のパスは光源なしの状態で描くので、光源を持たない空のシーンを光源の出どころにする
    return gl.compileAsync(shadowProxies(scene), camera, emptyScene).catch(() => {})
  } finally {
    gl.setRenderTarget(prev)
  }
}

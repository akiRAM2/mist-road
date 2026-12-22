import type { Material, Mesh, Object3D, WebGLRenderer } from 'three'

export type Program = { isReady(): boolean; getUniforms(): unknown; getAttributes(): unknown }

/**
 * renderer.compile の直後（部品を表示扱いにしたまま）に呼び、作られたシェーダーを控える。
 * three の compileAsync は材質の「最後に使ったシェーダー」が準備できたかしか見ないので、
 * 同じ材質を主画面と水面の鏡像（別シェーダー）で使うと、準備中のまま完了扱いになる。
 * そのまま初めて描くとリンク完了を同期で待ち、0.1〜1 秒止まる。
 */
export function programsOf(gl: WebGLRenderer, root: Object3D, into: Set<Program> = new Set()) {
  root.traverseVisible(o => {
    const mat = (o as Mesh).material as Material | Material[] | undefined
    if (!mat) return
    for (const m of Array.isArray(mat) ? mat : [mat]) {
      const p = (gl.properties.get(m) as { currentProgram?: Program }).currentProgram
      if (p) into.add(p)
    }
  })
  return into
}

/** 控えたシェーダーがすべてリンク済みか（待たずに問い合わせるだけ） */
export function allReady(programs: Iterable<Program>) {
  for (const p of programs) if (!p.isReady()) return false
  return true
}

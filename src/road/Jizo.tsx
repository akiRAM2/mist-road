import { useMemo } from 'react'
import { useGLTF } from '@react-three/drei'
import { useLoader } from '@react-three/fiber'
import { useXRift } from '@xrift/world-components'
import { Box3, Mesh, MeshStandardMaterial, TextureLoader, type Texture } from 'three'
import { appendCacheKey, clipToWater, makeRetroMaterial } from '../rendering/materials'

/**
 * Tripo で起こした地蔵（2886 三角形・1K テクスチャ、art/jizo）。
 * 肩に掛けた反射ベストはテクスチャに描かれているので、銀色の帯だけを再帰反射にする。
 * 帯の位置は jizo_tape.webp（ベースカラーから作ったマスク、UV 空間）で持つ。
 */
const JIZO_HEIGHT = 0.95

function jizoMaterial(src: MeshStandardMaterial, tapeMap: Texture) {
  const m = makeRetroMaterial({
    map: src.map,
    normalMap: src.normalMap,
    roughnessMap: src.roughnessMap,
    roughness: 1,
    metalness: 0,
    tapeMask: true,
    retro: 0.95,
    returnGain: 9,
  })
  // 白っぽく出る石を夜の湿った花崗岩の明るさへ落とす
  m.color.setRGB(0.62, 0.6, 0.57)
  const prev = m.onBeforeCompile
  m.onBeforeCompile = (shader, renderer) => {
    prev.call(m, shader, renderer)
    shader.uniforms.uTape = { value: tapeMap }
    shader.fragmentShader = 'uniform sampler2D uTape;\n' + shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      float tape = texture2D(uTape, vMapUv).r;
      // 帯は再帰反射シート。絵の帯は暗い灰色で光を返しきれないので、汚れの濃淡だけ残して銀白に置き換える
      float grime = clamp(dot(diffuseColor.rgb, vec3(.299, .587, .114)) / .17, .45, 1.15);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.66, .67, .64) * grime, tape);`,
    ).replace(
      '#include <roughnessmap_fragment>',
      `#include <roughnessmap_fragment>
      roughnessFactor = mix(roughnessFactor, .4, tape);`,
    )
  }
  return appendCacheKey(clipToWater(m, 1, 'jizo-tripo'), 'jizo-tripo')
}

/** 足元（台座の底）を原点に、高さ JIZO_HEIGHT にそろえた地蔵。正面は +Z */
export function JizoModel({ shadow }: { shadow: boolean }) {
  const { baseUrl } = useXRift()
  const { scene } = useGLTF(`${baseUrl}jizo_tripo.glb`)
  const tape = useLoader(TextureLoader, `${baseUrl}jizo_tape.webp`)
  const model = useMemo(() => {
    tape.flipY = false // glTF の UV に合わせる
    tape.needsUpdate = true
    const root = scene.clone(true)
    const box = new Box3().setFromObject(root)
    const k = JIZO_HEIGHT / (box.max.y - box.min.y)
    root.scale.setScalar(k)
    root.position.set((-(box.min.x + box.max.x) / 2) * k, -box.min.y * k, (-(box.min.z + box.max.z) / 2) * k)
    root.traverse((o) => {
      const mesh = o as Mesh
      if (!mesh.isMesh) return
      mesh.name = 'jizo-tripo'
      mesh.castShadow = shadow
      mesh.receiveShadow = true
      mesh.material = jizoMaterial(mesh.material as MeshStandardMaterial, tape)
    })
    return root
  }, [scene, tape, shadow])
  return <primitive object={model} />
}

import { compact, useNearby } from '../shared/quality'
import { frameAt } from '../shared/constants'
import { useLayoutEffect, useMemo, useRef } from 'react'
import {
  Color,
  DoubleSide,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial, MeshLambertMaterial,
  Quaternion,
  Vector3,
  type BufferGeometry,
  type Material,
} from 'three'
import { appendCacheKey, clipToWater } from '../rendering/materials'
import { treeTextures } from '../rendering/treeTextures'
import { willowGLSL } from '../rendering/wind'
import { buildTree, placedTrees, type TreeInstance, type TreeKind } from './treeGeometry'

type Group = { key: string; kind: TreeKind; variant: number; items: TreeInstance[] }

const KINDS: TreeKind[] = ['willow', 'cypress', 'snag']

function InstancedPart({
  geometry,
  material,
  items,
  shadow,
  order = 0,
}: {
  geometry: BufferGeometry
  material: Material
  items: TreeInstance[]
  shadow: boolean
  order?: number
}) {
  const ref = useRef<InstancedMesh>(null)
  useNearby(()=>[ref.current],33,8)
  useLayoutEffect(() => {
    const mesh = ref.current
    if (!mesh) return
    const m = new Matrix4()
    const q = new Quaternion()
    const up = new Vector3(0, 1, 0)
    const c = new Color()
    items.forEach((t, i) => {
      q.setFromAxisAngle(up, t.yaw)
      m.compose(new Vector3(t.x, t.y ?? 0, t.z), q, new Vector3(t.scale, t.scale, t.scale))
      mesh.setMatrixAt(i, m)
      const v = 0.75 + ((i * 7919) % 100) / 400
      mesh.setColorAt(i, c.setRGB(v, v, v))
    })
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    mesh.computeBoundingSphere()
  }, [items])
  return (
    <instancedMesh
      ref={ref}
      args={[geometry, material, items.length]}
      castShadow={shadow}
      receiveShadow={shadow}
      renderOrder={order}
    />
  )
}

/** 湿地の木々 */
export function Trees() {
  const side = 1

  const groups = useMemo<Group[]>(() => {
    const all = placedTrees().filter((t,i) => !compact || t.keep || i<10 || (t.y===0 && i%3!==0))
    const out: Group[] = []
    for (const kind of KINDS) {
      for (let variant = 0; variant < 2; variant++) {
        const items = all.filter((t) => t.kind === kind && t.variant === variant)
        if (items.length) out.push({ key: `${kind}-${variant}`, kind, variant, items })
      }
    }
    return out
  }, [])

  const geometries = useMemo(() => {
    const map = new Map<string, ReturnType<typeof buildTree>>()
    for (const g of groups) map.set(g.key, buildTree(g.kind, 100 + KINDS.indexOf(g.kind) * 10 + g.variant,compact))
    return map
  }, [groups])

  const materials = useMemo(() => {
    const { map, normalMap, leaves } = treeTextures()
    const bark = clipToWater(new MeshStandardMaterial({
      map, normalMap, color: '#635d54', roughness: .86,
    }), side, 'bark')
    const params={map:leaves,color:'#464e42',side:DoubleSide,alphaTest:.32} as const
    const foliage = clipToWater(compact?new MeshLambertMaterial(params):
      new MeshStandardMaterial({...params,roughness:.83}),side,'fronds')
    const patch = foliage.onBeforeCompile
    foliage.onBeforeCompile = (shader, renderer) => {
      patch.call(foliage, shader, renderer)
      shader.vertexShader = 'uniform sampler2D uDarkMap;uniform vec4 uDarkBounds;\n'+shader.vertexShader
      const f=frameAt(41)
      shader.uniforms.uGrave={value:new Vector3(f.x-3.1*f.rx,0,f.z-3.1*f.rz)}
      shader.vertexShader = willowGLSL+'uniform vec3 uGrave;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 p = (instanceMatrix * vec4(position,1.)).xyz;
          float edge = texture2D(uDarkMap,(p.xz-uDarkBounds.xy)/uDarkBounds.zw).b;
          transformed.y += max(0.,5.35-p.y)*(1.-edge)/max(.2,length(instanceMatrix[1].xyz));
          float clearShrine=1.-smoothstep(1.2,2.9,distance(p.xz,uGrave.xz));
          transformed.y+=max(0.,2.36-p.y)*clearShrine;
          float clearLamp=1.-smoothstep(.34,1.28,distance(p.xz,vec2(-2.25,.6)));
          transformed.xz+=vec2(-.84,-.75)*clearLamp;
          // インスタンスの向きと等方スケールを打ち消し、林全体に同じ風を通す。
          transformed += willowWind(p,1.-uv.y)*mat3(instanceMatrix)/max(.04,dot(instanceMatrix[1].xyz,instanceMatrix[1].xyz));
        #endif`,
      )
    }
    return { bark, foliage: appendCacheKey(foliage, 'tree-wind') }
  }, [side])

  const content = groups.map((g) => {
    const geo = geometries.get(g.key)
    if (!geo) return null
    return (
      <group key={g.key}>
        {geo.bark && <InstancedPart geometry={geo.bark} material={materials.bark} items={g.items} shadow={!compact} />}
        {geo.foliage && (
          <InstancedPart geometry={geo.foliage} material={materials.foliage} items={g.items} shadow={false} order={1} />
        )}
      </group>
    )
  })

  return <group>{content}</group>
}

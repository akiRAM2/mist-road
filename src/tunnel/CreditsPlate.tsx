import { useMemo } from 'react'
import { MeshStandardMaterial } from 'three'
import { S_COLLAPSE, TUNNEL_HALF, frameAt } from '../shared/constants'
import { creditsTexture, weatheredMetalTexture } from '../rendering/textures'
import { clipToWater } from '../rendering/materials'

/**
 * 使用素材のクレジット。道の一番奥、招き猫の手前の左壁に、アンカーボルト 4 本で留めた古いアルミ銘板として付ける。
 * 懐中電灯を向けたときに読める高さと大きさにする。
 */
export function CreditsPlate() {
  const p = useMemo(() => {
    // 左壁の視線誘導標（6 m おき）と壁灯（3.5 m おき）の間に収める
    const s = S_COLLAPSE - 8.55, lat = -(TUNNEL_HALF - .045)
    const f = frameAt(s)
    return {
      pos: [f.x + f.rx * lat, 1.42, f.z + f.rz * lat] as [number, number, number],
      // 板の表（+Z）を道の中央（+右方向）へ向ける
      yaw: Math.atan2(f.rx, f.rz),
      face: clipToWater(new MeshStandardMaterial({ map: creditsTexture(), roughness: .55, metalness: .3 }), 1, 'end-credits'),
      frame: clipToWater(new MeshStandardMaterial({ map: weatheredMetalTexture(), color: '#8d8a80', roughness: .6, metalness: .45 }), 1, 'end-credits-frame'),
    }
  }, [])
  const W = 1.26, H = .84
  return (
    <group position={p.pos} rotation={[0, p.yaw, 0]}>
      <mesh material={p.frame} position={[0, 0, .012]} castShadow receiveShadow>
        <boxGeometry args={[W + .05, H + .05, .024]} />
      </mesh>
      <mesh material={p.face} position={[0, 0, .0255]} receiveShadow>
        <planeGeometry args={[W, H]} />
      </mesh>
      {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, y], i) => (
        <mesh key={i} material={p.frame} position={[x * (W / 2 - .03), y * (H / 2 - .03), .03]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[.014, .016, .014, 8]} />
        </mesh>
      ))}
    </group>
  )
}

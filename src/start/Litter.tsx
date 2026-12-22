import { useMemo } from 'react'
import { MeshStandardMaterial } from 'three'
import { WATER_Y, bankHeight, rng, roadHeight, toWorld } from '../shared/constants'
import { buildBottles, buildCans, buildPapers, type CanPlacement } from './cans'
import { clipToWater, grimed } from '../rendering/materials'
import { useDetail } from '../shared/quality'
import { Batch } from '../tunnel/tunnelDetails'

/**
 * スタート地点まわりのポイ捨て。空き缶（つぶれたものを含む）、タバコの吸い殻、
 * ペットボトル、丸まったレジ袋や紙くず。街灯の下と木箱のまわり、路肩に多く、道の真ん中には少ない。
 */
function build() {
  const rest = new Batch()
  const cans: CanPlacement[] = [], bottles: CanPlacement[] = [], papers: (CanPlacement & { kind: number })[] = []
  const r = rng(905)
  const spots: [number, number][] = []
  // 木箱と街灯のまわりに固めて置き、残りは路肩に散らす
  for (let i = 0; i < 26; i++) spots.push([-2.1 + (r() - .5) * 1.8, 7.4 + (r() - .5) * 3])
  for (let i = 0; i < 14; i++) spots.push([1.5 + (r() - .5) * 1.4, 1 + (r() - .5) * 2.6])
  for (let i = 0; i < 40; i++) {
    spots.push(r() < .8 ? [-(1.1 + r() * 1.6), .3 + r() * 16] : [.2 + r() * .5, .3 + r() * 16])
  }
  for (let i = 0; i < 8; i++) spots.push([(r() - .5) * 2, r() * 14])
  spots.forEach(([lat, s]) => {
    const y = lat < -2.8 ? bankHeight(lat, s) : roadHeight(lat, s)
    if (y < WATER_Y + .03) return
    const kind = r()
    rest.setFrame(s, lat, y, r() * Math.PI * 2)
    if (kind < .3) {
      // 空き缶（量を半分に抑える）。横倒しが多く、3 割はつぶれている
      if (r() < 0.5) return
      const [x, , z] = toWorld(lat, s)
      cans.push({ x, y, z, yaw: r() * Math.PI * 2, standing: r() < .15, crushed: r() < .32 })
    } else if (kind < .72) {
      // 吸い殻。2〜4 本ずつ固まって落ちている
      const n = 2 + Math.floor(r() * 3)
      for (let k = 0; k < n; k++) {
        const x = (r() - .5) * .25, z = (r() - .5) * .25, a = r() * Math.PI
        const dx = Math.cos(a) * .028, dz = Math.sin(a) * .028
        const filterTone = r() < .45 ? '#b98a5a' : r() < .6 ? '#d6cbb2' : '#e6e2d6'
        rest.line([x, .004, z], [x + dx * .55, .004, z + dz * .55], .0042, filterTone)
        // 巻紙は少し折れ曲がり、先は焦げて灰が残る
        const bend = (r() - .5) * .01
        rest.line([x + dx * .55, .004, z + dz * .55], [x + dx * .8 + bend, .0042, z + dz * .8 - bend], .0039, r() < .5 ? '#e4e0d4' : '#b9b2a2')
        rest.line([x + dx * .8 + bend, .0042, z + dz * .8 - bend], [x + dx + bend, .0036, z + dz - bend], .0037, '#cdc6b5')
        rest.oval([x + dx + bend, .0036, z + dz - bend], [.0042, .0036, .0042], '#3a3430')
        rest.oval([x + dx * 1.08 + bend, .002, z + dz * 1.08 - bend], [.004, .0015, .004], '#8f8a82')
      }
    } else if (kind < .8) {
      // つぶれたペットボトル
      const [x, , z] = toWorld(lat, s)
      bottles.push({ x, y, z, yaw: r() * Math.PI * 2, standing: false, crushed: true })
    } else {
      // 紙くず。半分は丸めた玉、残りは濡れて張り付いたチラシやレシート
      const [x, , z] = toWorld(lat, s)
      papers.push({ x, y, z, yaw: r() * Math.PI * 2, standing: false, crushed: r() < .5, kind: Math.floor(r() * 4) })
    }
  })
  return [
    buildCans(cans),
    ...buildBottles(bottles),
    ...(papers.length ? [buildPapers(papers)!] : []),
    { geometry: rest.finish(), material: clipToWater(grimed(new MeshStandardMaterial({ vertexColors: true, roughness: .86 })), 1, 'litter') },
  ]
}

export function Litter() {
  const parts = useMemo(build, [])
  const ref = useDetail(7, 0, 22)
  return <group name="litter" ref={ref}>{parts.map((p, i) => <mesh key={i} {...p} receiveShadow castShadow={i === 0} />)}</group>
}

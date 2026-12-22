import { BufferGeometry, Color, Float32BufferAttribute, Matrix4, Euler, Vector3 } from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { rng } from '../shared/constants'

/**
 * 雨ざらしの木箱。板 1 枚ずつを角の丸い箱で作り、すき間をあけて釘で留めた組み方にする。
 * 木目は板の長手方向に沿わせ、板ごとに貼る位置を変える。色むらは頂点色。
 * 金具（角の帯鉄と釘頭）は別の形で返す。原点は箱の底の中心、天板の上面が y=0.46。
 */
export function crateGeometry() {
  const r = rng(7301)
  const wood: BufferGeometry[] = [], iron: BufferGeometry[] = []
  const W = .78, D = .5, H = .46
  const board = (size: [number, number, number], pos: [number, number, number], rot: [number, number, number] = [0, 0, 0], long = 0) => {
    const g = new RoundedBoxGeometry(size[0], size[1], size[2], 2, Math.min(.006, Math.min(...size) * .3))
    // 長手方向を u、残り 2 軸を v にして木目を板に沿わせる
    const pos0 = g.attributes.position, uv = g.attributes.uv
    const ox = r() * 4, oy = r() * 4
    const axes = [0, 1, 2].filter(a => a !== long)
    for (let i = 0; i < pos0.count; i++) {
      const p = [pos0.getX(i), pos0.getY(i), pos0.getZ(i)]
      uv.setXY(i, p[long] * 1.3 + ox, (p[axes[0]] + p[axes[1]] * .7) * 1.3 + oy)
    }
    const tone = new Color().setHSL(.08 + r() * .03, .07 + r() * .07, .36 + r() * .12)
    const col = new Float32Array(pos0.count * 3)
    for (let i = 0; i < pos0.count; i++) {
      // 下ほど湿って黒い
      const k = .75 + .25 * Math.min(1, (pos0.getY(i) + pos[1]) / H + .2)
      col[i * 3] = tone.r * k; col[i * 3 + 1] = tone.g * k; col[i * 3 + 2] = tone.b * k
    }
    g.setAttribute('color', new Float32BufferAttribute(col, 3))
    g.applyMatrix4(new Matrix4().makeRotationFromEuler(new Euler(...rot)).setPosition(...pos))
    wood.push(g)
  }
  const nail = (x: number, y: number, z: number, nx: number, nz: number) => {
    const g = new RoundedBoxGeometry(.011, .011, .011, 1, .004)
    g.translate(x + nx * .002, y, z + nz * .002)
    iron.push(g)
  }
  // 側板（前後）：横板 3 枚、すき間 6〜9 mm
  for (const k of [-1, 1]) {
    for (let j = 0; j < 3; j++) {
      const h = .132, y = .045 + h / 2 + j * (h + .007)
      board([W - .05, h, .018], [(r() - .5) * .004, y, k * (D / 2 - .009)], [0, 0, (r() - .5) * .01], 0)
      for (const x of [-(W / 2 - .05), W / 2 - .05]) { nail(x, y + .035, k * D / 2, 0, k); nail(x, y - .035, k * D / 2, 0, k) }
    }
    // 妻板（左右）
    for (let j = 0; j < 3; j++) {
      const h = .132, y = .045 + h / 2 + j * (h + .007)
      board([.018, h, D - .002], [k * (W / 2 - .034), y, 0], [(r() - .5) * .01, 0, 0], 2)
    }
    // 角の桟木
    for (const z of [-1, 1]) board([.04, H - .06, .04], [k * (W / 2 - .06), .045 + (H - .06) / 2, z * (D / 2 - .038)], [0, 0, 0], 1)
    // 底の台木
    board([W, .045, .07], [0, .0225, k * (D / 2 - .08)], [0, 0, 0], 0)
  }
  // 天板：長手方向は奥行き、5 枚。1 枚は反って浮いている
  for (let i = 0; i < 5; i++) {
    const w = .148, x = -W / 2 + .012 + w / 2 + i * (w + .006)
    const warp = i === 3 ? .012 : 0
    board([w, .022, D + .02], [x, H - .011 + warp, 0], [i === 3 ? .02 : 0, (r() - .5) * .02, (r() - .5) * .006], 2)
    for (const z of [-1, 1]) { nail(x - .04, H + .001, z * (D / 2 - .03), 0, 0); nail(x + .04, H + .001, z * (D / 2 - .03), 0, 0) }
  }
  // 角の帯鉄（さびた鉄板の L 字）
  for (const kx of [-1, 1]) for (const kz of [-1, 1]) {
    for (const y of [.11, .38]) {
      const a = new RoundedBoxGeometry(.06, .04, .004, 1, .0015)
      a.translate(kx * (W / 2 - .03), y, kz * (D / 2 + .001))
      const b = new RoundedBoxGeometry(.004, .04, .06, 1, .0015)
      b.translate(kx * (W / 2 + .001), y, kz * (D / 2 - .03))
      iron.push(a, b)
    }
  }
  const strip = (g: BufferGeometry) => { g.deleteAttribute('uv'); return g }
  const steel = mergeGeometries(iron.map(strip))!
  const woodGeo = mergeGeometries(wood)!
  return { wood: woodGeo, iron: steel, top: new Vector3(0, H, 0) }
}

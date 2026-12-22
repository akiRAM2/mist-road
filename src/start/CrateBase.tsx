import { useLayoutEffect, useMemo, useRef } from 'react'
import { RepeatWrapping, CanvasTexture, Color, DoubleSide, InstancedMesh, MeshStandardMaterial, Object3D, PlaneGeometry, SRGBColorSpace, Vector3 } from 'three'
import { leafGeometry, leafTexture } from '../terrain/FallenLeaves'
import { footprintHeight, rng, roadHeight } from '../shared/constants'
import { clipToWater } from '../rendering/materials'
import { compact } from '../shared/quality'
import { rockGeometry, rockMaterial } from '../terrain/rocks'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

/** 木箱の根元：雨の跳ね返りで湿って黒ずんだ泥の輪、はみ出した砂利と小石、折れた小枝 */
function stainTexture() {
  const c = document.createElement('canvas')
  c.width = c.height = 256
  const g = c.getContext('2d')!
  const r = rng(77101)
  for (let k = 0; k < 60; k++) {
    const x = 128 + (r() - .5) * 150, y = 128 + (r() - .5) * 150, rad = 20 + r() * 50
    const grad = g.createRadialGradient(x, y, 0, x, y, rad)
    grad.addColorStop(0, `rgba(${14 + r() * 12},${11 + r() * 8},7,${.28 + r() * .25})`)
    grad.addColorStop(1, 'rgba(0,0,0,0)')
    g.fillStyle = grad
    g.beginPath(); g.ellipse(x, y, rad, rad * (.5 + r() * .5), r() * 3, 0, Math.PI * 2); g.fill()
  }
  // 跳ねた泥の点
  for (let k = 0; k < 500; k++) {
    const a = r() * Math.PI * 2, d = 60 + r() ** .6 * 60
    g.fillStyle = `rgba(30,22,14,${.2 + r() * .4})`
    g.beginPath(); g.arc(128 + Math.cos(a) * d, 128 + Math.sin(a) * d, .8 + r() * 2.6, 0, Math.PI * 2); g.fill()
  }
  // 外周は必ず透明にして、四角い縁が出ないようにする
  g.globalCompositeOperation = 'destination-in'
  const fade = g.createRadialGradient(128, 128, 60, 128, 128, 126)
  fade.addColorStop(0, 'rgba(0,0,0,1)'); fade.addColorStop(1, 'rgba(0,0,0,0)')
  g.fillStyle = fade; g.fillRect(0, 0, 256, 256)
  const t = new CanvasTexture(c)
  t.colorSpace = SRGBColorSpace
  return t
}

// 木箱（中心 -2.05, 1.6、y 回転 .1、幅 .78 × 奥行 .5）。風は森側（-x）から手前（+z）へ吹き、
// 風下に回り込めない葉が箱の風上の面に吹き寄せられて溜まる
const CX = -2.05, CZ = 1.6, ROT = .1, HX = .39, HZ = .25
const toWorldXZ = (u: number, v: number) => {
  const c = Math.cos(ROT), s = Math.sin(ROT)
  return [CX + u * c + v * s, CZ - u * s + v * c]
}
/** 吹きだまりの厚み。箱の面からの距離で減り、風上の -x 面が一番厚く、手前（+z）の面にも回り込む */
function driftAt(u: number, v: number) {
  const ox = Math.max(Math.abs(u) - HX, 0), oz = Math.max(Math.abs(v) - HZ, 0)
  const d = Math.hypot(ox, oz)
  const wind = u < 0 ? .13 * (1 - .35 * Math.max(0, -v / HZ)) : .05
  const front = v > 0 ? .07 * (1 - .4 * Math.max(0, u / HX)) : 0
  const amp = Math.max(wind * Math.min(1, (-u + .1) / .5 + .15), front)
  const wob = 1 + .25 * Math.sin(u * 13 + v * 7) * Math.sin(v * 11 - u * 5)
  return Math.max(0, amp * wob * Math.exp(-d / .15) * (1 - Math.min(1, d / .5)))
}
const groundAt = (x: number, z: number) => roadHeight(x, 9 - z)

/** 吹きだまりの下層：重なった枯れ葉を描いたタイル（立体の葉の隙間から見える） */
function litterTexture() {
  const c = document.createElement('canvas')
  c.width = c.height = 512
  const g = c.getContext('2d')!
  g.fillStyle = '#2a1c12'; g.fillRect(0, 0, 512, 512)
  const r = rng(4417)
  const tones = [[110, 68, 35], [134, 96, 46], [82, 53, 32], [151, 115, 58], [69, 49, 31], [60, 42, 26]]
  for (let k = 0; k < 1400; k++) {
    const x = r() * 512, y = r() * 512, l = 10 + r() * 22, a = r() * Math.PI, t = tones[Math.floor(r() * tones.length)], f = .55 + r() * .5
    for (const [dx, dy] of [[0, 0], [512, 0], [-512, 0], [0, 512], [0, -512]]) {
      g.save(); g.translate(x + dx, y + dy); g.rotate(a)
      g.fillStyle = `rgb(${t[0] * f | 0},${t[1] * f | 0},${t[2] * f | 0})`
      g.beginPath(); g.ellipse(0, 0, l, l * (.25 + r() * .2), 0, 0, Math.PI * 2); g.fill()
      g.strokeStyle = 'rgba(40,25,15,.5)'; g.lineWidth = 1; g.beginPath(); g.moveTo(-l, 0); g.lineTo(l, 0); g.stroke()
      g.restore()
    }
  }
  const t = new CanvasTexture(c)
  t.colorSpace = SRGBColorSpace
  t.wrapS = t.wrapT = RepeatWrapping
  t.repeat.set(4, 3.2)
  t.anisotropy = 4
  return t
}

function LeafDrift() {
  const ref = useRef<InstancedMesh>(null)
  const count = compact ? 1400 : 2600
  const { mound, moundMat, geometry, material } = useMemo(() => {
    // 葉の下を埋める、湿った落ち葉の層（葉の隙間から黒っぽく見える）
    const mound = new PlaneGeometry(2, 1.6, compact ? 70 : 100, compact ? 56 : 80)
    mound.rotateX(-Math.PI / 2)
    const p = mound.attributes.position
    for (let i = 0; i < p.count; i++) {
      const [x, z] = toWorldXZ(p.getX(i), p.getZ(i))
      const h = driftAt(p.getX(i), p.getZ(i))
      p.setXYZ(i, x, groundAt(x, z) + h * .8 - .014 - .03 * (1 - Math.min(1, h / .012)), z)
    }
    mound.computeVertexNormals()
    return {
      mound,
      moundMat: clipToWater(new MeshStandardMaterial({ map: litterTexture(), roughness: .9 }), 1, 'leafmound'),
      geometry: leafGeometry(),
      material: clipToWater(new MeshStandardMaterial({ map: leafTexture(), alphaTest: .5, side: DoubleSide, roughness: .8 }), 1, 'leafdrift'),
    }
  }, [])
  useLayoutEffect(() => {
    const m = ref.current
    if (!m) return
    const r = rng(8203), o = new Object3D(), c = new Color(), up = new Vector3()
    const tones = ['#6e4423', '#86602e', '#523520', '#97733a', '#45311f', '#66522a', '#3c2a1a']
    let n = 0
    for (let tries = 0; n < count && tries < count * 40; tries++) {
      const u = (r() - .5) * 2, v = (r() - .5) * 1.6
      if (Math.abs(u) < HX && Math.abs(v) < HZ) continue
      const h = driftAt(u, v)
      if (h < .006 ? r() > .04 : r() > .45 + h / .1) continue
      const [x, z] = toWorldXZ(u, v)
      // 斜面に沿って寝かせる。箱に接する葉は面に立てかける
      const e = .02
      up.set(-(driftAt(u + e, v) - driftAt(u - e, v)) / (2 * e), 1, -(driftAt(u, v + e) - driftAt(u, v - e)) / (2 * e))
      const ox = Math.max(Math.abs(u) - HX, 0), oz = Math.max(Math.abs(v) - HZ, 0)
      const lean = Math.hypot(ox, oz) < .05 && r() < .5 ? 1 : 0
      const size = .055 + r() * .07
      o.position.set(x, groundAt(x, z) + h * .8 - .014 + r() * .02 + .004, z)
      o.rotation.set(Math.atan(up.z) * -1 + (r() - .5) * .7 + lean * (r() * .8 + .4) * (oz > ox ? -1 : 0),
        r() * Math.PI * 2, Math.atan(up.x) + (r() - .5) * .7 + lean * (r() * .8 + .4) * (ox >= oz ? (u < 0 ? -1 : 1) : 0), 'XYZ')
      o.scale.set(size * (.8 + r() * .4), size * (.4 + r() * 1.1), size)
      o.updateMatrix()
      m.setMatrixAt(n, o.matrix)
      m.setColorAt(n, c.set(tones[Math.floor(r() * tones.length)]).multiplyScalar(.6 + r() * .45))
      n++
    }
    m.count = n
    m.instanceMatrix.needsUpdate = true
    if (m.instanceColor) m.instanceColor.needsUpdate = true
    m.computeBoundingSphere()
  }, [])
  return (
    <group name="leaf-drift">
      <mesh geometry={mound} material={moundMat} receiveShadow />
      <instancedMesh ref={ref} args={[geometry, material, count]} castShadow receiveShadow />
    </group>
  )
}

export function CrateBase() {
  const { stain, stones, stoneMat, stainMat } = useMemo(() => {
    const stain = new PlaneGeometry(1.7, 1.7, 16, 16)
    stain.rotateX(-Math.PI / 2)
    const p = stain.attributes.position
    // 地面の凸凹に沿わせる（箱の中心はワールド -2.05, 1.6）
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i) - 2.05, z = p.getZ(i) + 1.6
      p.setY(i, roadHeight(x, 9 - z) + .006)
    }
    stain.translate(-2.05, 0, 1.6)
    const r = rng(5512)
    const parts = []
    for (let k = 0; k < 26; k++) {
      const a = r() * Math.PI * 2, d = .45 + r() * .55
      const x = -2.05 + Math.cos(a) * d, z = 1.6 + Math.sin(a) * d * .8
      const size = .01 + r() ** 2.5 * .04
      const g = rockGeometry(Math.floor(r() * 4), 4)
      g.scale(size, size * (.5 + r() * .4), size * (.7 + r() * .5))
      g.rotateY(r() * 6.28)
      g.translate(x, footprintHeight(x, 9 - z, size) + size * .15, z)
      parts.push(g)
    }
    return {
      stain, stones: mergeGeometries(parts),
      stoneMat: (() => { const m = rockMaterial(); m.color.setRGB(.55, .5, .44); return m })(),
      stainMat: clipToWater(new MeshStandardMaterial({ map: stainTexture(), transparent: true, depthWrite: false, roughness: .7, polygonOffset: true, polygonOffsetFactor: -2 }), 1, 'cratestain'),
    }
  }, [])
  return (
    <group name="crate-base">
      <mesh geometry={stain} material={stainMat} receiveShadow renderOrder={3} />
      <mesh geometry={stones} material={stoneMat} castShadow receiveShadow />
      <LeafDrift />
    </group>
  )
}

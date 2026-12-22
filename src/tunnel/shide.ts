import {
  BufferGeometry, CanvasTexture, DataTexture, DoubleSide, Euler, Float32BufferAttribute, FloatType, Matrix4,
  MeshStandardMaterial, NearestFilter, PlaneGeometry, Quaternion, RGBAFormat, SRGBColorSpace, Vector3,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { S_PORTAL, TUNNEL_HALF, frameAt, rng, toWorld } from '../shared/constants'
import { clipToWater } from '../rendering/materials'

/**
 * 坑門の注連縄に下がる紙垂。稲妻形に折った和紙 4 枚が蝶番のようにつながり、
 * 坑内から吹き出す風とときどきの突風で、上から順に遅れて揺れる。
 *
 * 揺れは読み込み時に一度だけ 4 節の振り子としてシミュレーションし、
 * 頂点ごとの変位を「頂点アニメーションテクスチャ」（VAT：横=頂点、縦=フレーム）に焼く。
 * 描画時は頂点シェーダがテクスチャから 2 フレームを読んで補間するだけ。
 */
const FRAMES = 120
const LOOP = 8 // 秒。ループの継ぎ目が出ないよう、風は周期 LOOP の正弦波の和

const rope = (x: number) => 2.83 + x * x * .092
const PANELS = 4
const PW = .085, PH = .112

function paperTexture() {
  const c = document.createElement('canvas')
  c.width = c.height = 256
  const g = c.getContext('2d')!
  const r = rng(77)
  g.fillStyle = '#e9e3cf'
  g.fillRect(0, 0, 256, 256)
  // 和紙の繊維
  for (let i = 0; i < 900; i++) {
    g.strokeStyle = r() < .5 ? `rgba(255,255,250,${r() * .35})` : `rgba(150,140,110,${r() * .18})`
    g.lineWidth = .4 + r() * .8
    const x = r() * 256, y = r() * 256, a = r() * Math.PI * 2, l = 4 + r() * 18
    g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + Math.cos(a + 1) * l * .5, y + Math.sin(a + 1) * l * .5, x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke()
  }
  // 雨の染みと黄ばみ、下端ほど汚れる
  for (let i = 0; i < 26; i++) {
    const x = r() * 256, y = 80 + r() * 176, rad = 10 + r() * 40
    const gr = g.createRadialGradient(x, y, 0, x, y, rad)
    gr.addColorStop(0, `rgba(150,125,70,${.12 + r() * .2})`)
    gr.addColorStop(.85, `rgba(130,105,60,${.08 + r() * .1})`)
    gr.addColorStop(1, 'rgba(130,105,60,0)')
    g.fillStyle = gr
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2)
  }
  const gr = g.createLinearGradient(0, 0, 0, 256)
  gr.addColorStop(0, 'rgba(80,70,50,0)')
  gr.addColorStop(1, 'rgba(80,70,50,.35)')
  g.fillStyle = gr
  g.fillRect(0, 0, 256, 256)
  const t = new CanvasTexture(c)
  t.colorSpace = SRGBColorSpace
  return t
}

type Strip = { x: number; z: number; hinges: Vector3[]; seed: number; panels: number }

export function shideMesh() {
  const r = rng(841)
  const strips: Strip[] = []
  const parts: BufferGeometry[] = []
  const owner: { strip: number; panel: number }[] = []
  const xs = [-1.85, -1.35, -.64, .12, .76, 1.36, 1.96]
  xs.forEach((x, k) => {
    const panels = x === 1.36 ? 2 : PANELS // 一本は千切れて短い
    const top = rope(x) - .02
    const z = 1.61
    const hinges: Vector3[] = []
    for (let j = 0; j < panels; j++) {
      // 稲妻形：段ごとに左右へずらす
      const hx = x + (j % 2 ? -1 : 1) * PW * .32 + (j ? 0 : -PW * .16)
      const hy = top - j * (PH * .86)
      hinges.push(new Vector3(hx, hy, z + j * .004))
      const p = new PlaneGeometry(PW, PH, 2, 3)
      p.translate(hx, hy - PH / 2, z + j * .004)
      // 紙の反りと、千切れた下端
      const pos = p.attributes.position
      for (let i = 0; i < pos.count; i++) {
        const u = (pos.getX(i) - hx) / PW
        pos.setZ(i, pos.getZ(i) + Math.sin(u * Math.PI) * .008 * (j % 2 ? 1 : -1))
        if (j === panels - 1 && pos.getY(i) < hy - PH + .001) pos.setY(i, pos.getY(i) + (r() - .5) * .025)
      }
      // UV は紙垂ごとに別の場所を使って、染みを揃えない
      const uv = p.attributes.uv
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * .3 + (k % 3) * .33, uv.getY(i) * .22 + j * .25)
      parts.push(p)
      for (let i = 0; i < pos.count; i++) owner.push({ strip: k, panel: j })
    }
    strips.push({ x, z, hinges, seed: r(), panels })
  })
  const geo = mergeGeometries(parts.map(p => p.toNonIndexed()))!
  const n = geo.attributes.position.count
  // toNonIndexed で頂点が並び替わるので、持ち主を作り直す
  const own: { strip: number; panel: number }[] = []
  {
    let o = 0
    parts.forEach(p => {
      const idx = p.index!
      const base = owner[o]
      for (let i = 0; i < idx.count; i++) own.push(base)
      o += p.attributes.position.count
    })
  }
  const vat = new Float32Array(n)
  for (let i = 0; i < n; i++) vat[i] = i
  geo.setAttribute('aVat', new Float32BufferAttribute(vat, 1))

  // --- 4 節振り子のシミュレーション ---
  const data = new Float32Array(n * FRAMES * 4)
  const base = geo.attributes.position
  const TAU = Math.PI * 2
  const wind = (t: number, s: Strip) => {
    // 坑内から外（+z）へ吹き出す一定の風と、周期 LOOP の突風
    const w = .55 + .3 * Math.sin(TAU * (t / LOOP) + s.seed * 6) + .22 * Math.sin(TAU * (3 * t / LOOP) + s.seed * 11)
      + .14 * Math.sin(TAU * (7 * t / LOOP) + s.x * 3) + .08 * Math.sin(TAU * (13 * t / LOOP) + s.seed * 20)
    const side = .25 * Math.sin(TAU * (2 * t / LOOP) + s.seed * 4) + .12 * Math.sin(TAU * (5 * t / LOOP) + s.x * 7)
    return [Math.max(0, w), side]
  }
  const q = new Quaternion(), e = new Euler(), v = new Vector3(), hinge = new Vector3(), seg = new Vector3()
  strips.forEach((s, k) => {
    const ax = new Float32Array(s.panels), az = new Float32Array(s.panels), tw = new Float32Array(s.panels)
    const vx = new Float32Array(s.panels), vz = new Float32Array(s.panels), vt = new Float32Array(s.panels)
    const sub = 10, dt = LOOP / FRAMES / sub
    const record = (f: number) => {
      // 各パネルの回転を上から積み、蝶番の位置を順に送る
      hinge.copy(s.hinges[0])
      let cx = 0, cz = 0, ct = 0
      const poses: { h: Vector3; m: Matrix4 }[] = []
      for (let j = 0; j < s.panels; j++) {
        cx += ax[j]; cz += az[j]; ct += tw[j]
        q.setFromEuler(e.set(cx, ct, cz, 'YXZ'))
        const mm = new Matrix4().makeRotationFromQuaternion(q)
        poses.push({ h: hinge.clone(), m: mm })
        if (j + 1 < s.panels) {
          seg.copy(s.hinges[j + 1]).sub(s.hinges[j]).applyMatrix4(mm)
          hinge.add(seg)
        }
      }
      for (let i = 0; i < n; i++) {
        const o = own[i]
        if (o.strip !== k) continue
        const pose = poses[o.panel]
        v.fromBufferAttribute(base, i).sub(s.hinges[o.panel]).applyMatrix4(pose.m).add(pose.h)
        const d = (f * n + i) * 4
        data[d] = v.x - base.getX(i); data[d + 1] = v.y - base.getY(i); data[d + 2] = v.z - base.getZ(i)
      }
    }
    // 3 周まわして定常にしてから、最後の 1 周を記録
    for (let f = 0; f < FRAMES * 3; f++) {
      for (let st = 0; st < sub; st++) {
        const t = (f * sub + st) * dt
        const [w, sd] = wind(t, s)
        for (let j = 0; j < s.panels; j++) {
          const parent = j ? ax[j - 1] : 0, parentZ = j ? az[j - 1] : 0
          const gain = .9 + j * .35
          // 重力の復元力 + 上のパネルへの追従 + 風（x 軸まわりで +z 側へ吹き上げる）
          const accX = -14 * ax[j] - 9 * (ax[j] - parent * .3) - 2.6 * vx[j] - w * 6 * gain
          const accZ = -14 * az[j] - 9 * (az[j] - parentZ * .3) - 2.6 * vz[j] + sd * 5 * gain
          const accT = -10 * tw[j] - 1.8 * vt[j] + (sd * 3 + Math.sin(t * 9 + j + k) * w * 1.2) * gain
          vx[j] += accX * dt; vz[j] += accZ * dt; vt[j] += accT * dt
          ax[j] += vx[j] * dt; az[j] += vz[j] * dt; tw[j] += vt[j] * dt
          ax[j] = Math.max(-.9, Math.min(.5, ax[j]))
        }
      }
      if (f >= FRAMES * 2) record(f - FRAMES * 2)
    }
  })
  const tex = new DataTexture(data, n, FRAMES, RGBAFormat, FloatType)
  tex.magFilter = tex.minFilter = NearestFilter
  tex.needsUpdate = true

  const mat = new MeshStandardMaterial({ map: paperTexture(), roughness: .85, side: DoubleSide })
  const uFrame = { value: 0 }
  mat.onBeforeCompile = shader => {
    shader.uniforms.uVat = { value: tex }
    shader.uniforms.uVatFrame = uFrame
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', 'attribute float aVat;\nuniform sampler2D uVat;\nuniform float uVatFrame;\nvoid main() {')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        {
          float f0 = floor(uVatFrame), fr = uVatFrame - f0;
          int a = int(f0) % ${FRAMES}, b = (a + 1) % ${FRAMES};
          vec3 d0 = texelFetch(uVat, ivec2(int(aVat), a), 0).xyz;
          vec3 d1 = texelFetch(uVat, ivec2(int(aVat), b), 0).xyz;
          transformed += mix(d0, d1, fr);
        }`)
  }
  mat.customProgramCacheKey = () => 'shide-vat'
  const material = clipToWater(mat, 1, 'shide')
  // 坑門の座標系（tunnelDetails の Batch.setFrame(S_PORTAL) と同じ）
  const matrix = new Matrix4().makeRotationFromEuler(new Euler(0, frameAt(S_PORTAL).yaw, 0, 'YXZ'))
    .setPosition(...toWorld(0, S_PORTAL, 0))
  return {
    geometry: geo, material, matrix,
    update: (t: number) => { uFrame.value = (t / LOOP * FRAMES) % FRAMES },
  }
}

export const SHIDE_X_MAX = TUNNEL_HALF

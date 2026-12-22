import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import {
  BufferAttribute,
  CanvasTexture,
  ClampToEdgeWrapping,
  Color,
  DataTexture,
  DoubleSide,
  InstancedBufferAttribute,
  InstancedMesh,
  LinearFilter,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace,
  UnsignedByteType,
} from 'three'
import { LAMP_POS, ROAD_HALF, bankHeight, roadHeight, rng } from '../shared/constants'
import { appendCacheKey, clipToWater } from '../rendering/materials'

const GRASS_COUNT = 32
const VAT_FRAMES = 64
const VAT_MAX_DISP = 0.045 // 最大変位 [m]（エンコード範囲 ±4.5cm、実揺れは ±1.2〜2.2cm で微風表現）

/**
 * 野草カードの 2x2 アトラス（4 種類のスゲ・雑草の束）。
 * 根元は暗く茂り、中ほどは深い緑〜黄緑、穂先はわずかに枯れた色味にする。
 */
function grassCardAtlas() {
  const S = 256
  const c = document.createElement('canvas')
  c.width = c.height = S * 2
  const g = c.getContext('2d')!
  const r = rng(88421)

  for (let q = 0; q < 4; q++) {
    const ox = (q % 2) * S
    const oy = Math.floor(q / 2) * S
    g.save()
    g.beginPath()
    g.rect(ox, oy, S, S)
    g.clip()

    const blades = 26 + q * 3
    for (let i = 0; i < blades; i++) {
      const t = i / (blades - 1)
      const baseX = ox + S * (0.14 + t * 0.72 + (r() - 0.5) * 0.08)
      const baseY = oy + S + 4
      const h = S * (0.42 + r() * 0.52)
      const lean = (t - 0.5) * S * (0.55 + r() * 0.45) + (r() - 0.5) * S * 0.25
      const ctrlX = baseX + lean * (0.35 + r() * 0.25)
      const ctrlY = baseY - h * (0.58 + r() * 0.16)
      const tipX = baseX + lean
      const tipY = Math.max(oy + 6, baseY - h)
      const w = 3.2 + r() * 4.4

      // 葉のグラデーション：根元は暗い泥緑、中間は野草の緑、先端はやや黄緑〜枯れ色
      const dry = r() < 0.28
      const grad = g.createLinearGradient(baseX, baseY, tipX, tipY)
      grad.addColorStop(0, dry ? 'rgb(38,34,20)' : 'rgb(22,34,15)')
      grad.addColorStop(0.45, dry ? `rgb(${84 + (r() * 28) | 0},${74 + (r() * 22) | 0},${32 + (r() * 14) | 0})` : `rgb(${44 + (r() * 26) | 0},${74 + (r() * 34) | 0},${24 + (r() * 14) | 0})`)
      grad.addColorStop(1, dry ? `rgb(${128 + (r() * 30) | 0},${102 + (r() * 26) | 0},${48 + (r() * 18) | 0})` : `rgb(${78 + (r() * 36) | 0},${104 + (r() * 38) | 0},${36 + (r() * 16) | 0})`)

      // 根元が太く先端が尖る葉身ポリゴン
      const dx = tipX - ctrlX
      const dy = tipY - ctrlY
      const len = Math.hypot(dx, dy) || 1
      const nx = -dy / len
      const ny = dx / len

      g.fillStyle = grad
      g.beginPath()
      g.moveTo(baseX - w * 0.5, baseY)
      g.quadraticCurveTo(ctrlX - nx * w * 0.32, ctrlY - ny * w * 0.32, tipX, tipY)
      g.quadraticCurveTo(ctrlX + nx * w * 0.32, ctrlY + ny * w * 0.32, baseX + w * 0.5, baseY)
      g.closePath()
      g.fill()

      // 細い中央脈ハイライト
      g.strokeStyle = dry ? 'rgba(165,138,78,0.28)' : 'rgba(130,158,68,0.26)'
      g.lineWidth = 1.0
      g.beginPath()
      g.moveTo(baseX, baseY)
      g.quadraticCurveTo(ctrlX, ctrlY, tipX, tipY)
      g.stroke()
    }
    g.restore()
  }

  const tex = new CanvasTexture(c)
  tex.colorSpace = SRGBColorSpace
  tex.anisotropy = 4
  tex.needsUpdate = true
  return tex
}

/**
 * 縦に細分化しわずかに湾曲させた草カードジオメトリ＋VAT（Vertex Animation Texture）を生成する。
 * VAT の横軸 (U) は周期ループする 64 フレーム、縦軸 (V) は各頂点インデックス。
 * 根元は固定、先端ほどほんのわずかに微風でしなる変位 (dx, dy, dz) を RGB に焼き込む。
 */
function buildGrassVat() {
  const segX = 2
  const segY = 6
  const geo = new PlaneGeometry(1, 1, segX, segY)
  // 下端を y = 0 に合わせ、カード中央をわずかに手前へ湾曲させて平面感を消す
  const pos = geo.attributes.position
  const vCount = pos.count
  const vatRow = new Float32Array(vCount)

  for (let i = 0; i < vCount; i++) {
    const x = pos.getX(i)
    const y = pos.getY(i) + 0.5 // 0..1
    const arch = Math.sin(y * Math.PI) * 0.045 - (x * x) * 0.14
    pos.setXYZ(i, x, y, arch)
    vatRow[i] = (i + 0.5) / vCount
  }
  geo.setAttribute('aVatV', new BufferAttribute(vatRow, 1))
  geo.computeVertexNormals()

  // VAT DataTexture: width = VAT_FRAMES, height = vCount
  const data = new Uint8Array(VAT_FRAMES * vCount * 4)
  for (let v = 0; v < vCount; v++) {
    const x = pos.getX(v)
    const y = pos.getY(v) // 0 (根元) .. 1 (穂先)
    // 根元は固定、先端に向かってしなやかに曲がる
    const flex = Math.pow(Math.max(0, y), 1.85)
    for (let f = 0; f < VAT_FRAMES; f++) {
      const ph = (f / VAT_FRAMES) * Math.PI * 2
      // 緩やかなそよぎ＋わずかな微振動（先端で約 ±1.4〜2.1cm）
      const swayX = flex * (0.0155 * Math.sin(ph - y * 0.85 + x * 0.6) + 0.0045 * Math.sin(ph * 2 - y * 1.4 + 0.9))
      const swayZ = flex * (0.0115 * Math.sin(ph + 1.15 - y * 0.7) + 0.0035 * Math.cos(ph * 3 - y * 1.1))
      // 傾いた分だけわずかに沈む弧運動
      const dropY = -0.35 * (swayX * swayX + swayZ * swayZ) / Math.max(0.12, y)

      const encode = (val: number) => Math.max(0, Math.min(255, Math.round(((val / VAT_MAX_DISP) * 0.5 + 0.5) * 255)))
      const idx = (v * VAT_FRAMES + f) * 4
      data[idx] = encode(swayX)
      data[idx + 1] = encode(dropY)
      data[idx + 2] = encode(swayZ)
      data[idx + 3] = 255
    }
  }

  const vat = new DataTexture(data, VAT_FRAMES, vCount, RGBAFormat, UnsignedByteType)
  vat.wrapS = RepeatWrapping
  vat.wrapT = ClampToEdgeWrapping
  vat.minFilter = LinearFilter
  vat.magFilter = LinearFilter
  vat.generateMipmaps = false
  vat.needsUpdate = true

  return { geo, vat }
}

/**
 * スタート地点の電柱のふもとに生える草カード（約 32 枚）。
 * VAT（Vertex Animation Texture）で微風にほんのわずかに揺れる。
 */
export function PoleGrass() {
  const ref = useRef<InstancedMesh>(null)

  const { geo, vat, mat, tex } = useMemo(() => {
    const { geo, vat } = buildGrassVat()
    const tex = grassCardAtlas()
    const mat = clipToWater(
      new MeshStandardMaterial({
        map: tex,
        alphaTest: 0.36,
        side: DoubleSide,
        roughness: 0.86,
        metalness: 0,
      }),
      1,
      'pole-grass',
    )
    const prev = mat.onBeforeCompile
    mat.onBeforeCompile = (shader, renderer) => {
      prev.call(mat, shader, renderer)
      shader.uniforms.uVat = { value: vat }
      shader.uniforms.uVatRange = { value: VAT_MAX_DISP }
      shader.vertexShader =
        `uniform sampler2D uVat;
        uniform float uVatRange;
        uniform vec4 uAir;
        attribute float aVatV;
        attribute vec4 aGrassData; // x=phase, y=amp, z=tileU, w=tileV
        varying vec2 vGrassTile;
        ` +
        shader.vertexShader
          .replace(
            '#include <uv_vertex>',
            `#include <uv_vertex>
            vGrassTile = aGrassData.zw;`,
          )
          .replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
            float vatU = fract(uAir.x * 0.21 + aGrassData.x);
            vec3 vatDisp = (texture2D(uVat, vec2(vatU, aVatV)).rgb * 2.0 - 1.0) * uVatRange * aGrassData.y;
            transformed += vatDisp;`,
          )
      shader.fragmentShader =
        'varying vec2 vGrassTile;\n' +
        shader.fragmentShader.replace(
          '#include <map_fragment>',
          `#ifdef USE_MAP
            vec2 gUv = vGrassTile + vec2(0.004) + vMapUv * 0.492;
            vec4 sampledDiffuseColor = texture2D( map, gUv );
            diffuseColor *= sampledDiffuseColor;
          #endif`,
        )
    }
    return { geo, vat, mat: appendCacheKey(mat, 'pole-grass-vat'), tex }
  }, [])

  useEffect(
    () => () => {
      geo.dispose()
      vat.dispose()
      tex.dispose()
      mat.dispose()
    },
    [geo, vat, tex, mat],
  )

  useLayoutEffect(() => {
    const mesh = ref.current
    if (!mesh) return
    const r = rng(92107)
    const o = new Object3D()
    const col = new Color()
    const instData = new Float32Array(GRASS_COUNT * 4)

    const px = LAMP_POS[0] // -3.35
    const pz = LAMP_POS[2] // 0.6
    const tones = ['#7d9458', '#687e48', '#969c56', '#566b3c', '#8a7e4a', '#a39154', '#4d6035']

    let placed = 0
    for (let tries = 0; placed < GRASS_COUNT && tries < 400; tries++) {
      // 電柱のすぐ根元（0.24〜0.75m）に厚く、周囲 0.75〜1.85m にも自然に点在させる
      const ring = placed < 16 ? 0.24 + r() * 0.56 : 0.65 + r() * 1.25
      const ang = (placed / GRASS_COUNT) * Math.PI * 2 + (r() - 0.5) * 0.65
      const x = px + Math.cos(ang) * ring
      const z = pz + Math.sin(ang) * ring
      // 道路中央寄り・木箱（-2.05, 1.6）付近には生やさない
      if (x > -2.55) continue
      if (Math.hypot(x + 2.05, z - 1.6) < 0.75) continue

      const s = 9 - z
      const gy = x < -ROAD_HALF ? bankHeight(x, s) : roadHeight(x, s)
      if (gy < 0.01) continue

      const w = 0.28 + r() * 0.30
      const h = (placed < 14 ? 0.28 : 0.24) + r() * 0.36
      o.position.set(x, gy - 0.025, z)
      // 電柱から外側へわずかに傾けつつ、向きをランダムに散らす
      o.rotation.set((r() - 0.5) * 0.16, r() * Math.PI * 2, (r() - 0.5) * 0.16, 'YXZ')
      o.scale.set(w, h, w)
      o.updateMatrix()
      mesh.setMatrixAt(placed, o.matrix)

      col.set(tones[Math.floor(r() * tones.length)]).multiplyScalar(0.72 + r() * 0.44)
      mesh.setColorAt(placed, col)

      const q = Math.floor(r() * 4)
      instData[placed * 4] = r() // VAT phase
      instData[placed * 4 + 1] = 0.72 + r() * 0.56 // 微風の揺れ個体差
      instData[placed * 4 + 2] = (q % 2) * 0.5
      instData[placed * 4 + 3] = Math.floor(q / 2) * 0.5
      placed++
    }

    mesh.count = placed
    geo.setAttribute('aGrassData', new InstancedBufferAttribute(instData, 4))
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    mesh.computeBoundingSphere()
  }, [geo])

  return <instancedMesh ref={ref} name="pole-grass" args={[geo, mat, GRASS_COUNT]} receiveShadow />
}

import {
  BufferGeometry, DataTexture, DataUtils, HalfFloatType, Float32BufferAttribute, IcosahedronGeometry, LinearFilter, LinearMipmapLinearFilter,
  MeshStandardMaterial, RepeatWrapping, RGBAFormat, Vector3,
} from 'three'
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { rng, WATER_Y } from '../shared/constants'
import { worldPatch } from '../rendering/materials'

/**
 * 沼のほとりの岩。割れて平らになった面がいくつかある、角の丸い塊。
 * 形は細かいノイズで凹凸を付け、くぼみの暗さを頂点色に焼き込む。
 * 表面の質感（粒、ひび、地衣類、苔、水際の濡れ）はワールド座標の三面投影で描くので UV の継ぎ目が出ない。
 */

// 値ノイズ（3D）
function hash(x: number, y: number, z: number, seed: number) {
  let h = (x * 374761393 + y * 668265263 + z * 1274126177 + seed * 1442695041) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295
}
function vnoise(x: number, y: number, z: number, seed: number) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z)
  const xf = x - xi, yf = y - yi, zf = z - zi
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf)
  let out = 0
  for (let k = 0; k < 8; k++) {
    const dx = k & 1, dy = (k >> 1) & 1, dz = (k >> 2) & 1
    out += hash(xi + dx, yi + dy, zi + dz, seed) * (dx ? u : 1 - u) * (dy ? v : 1 - v) * (dz ? w : 1 - w)
  }
  return out
}
function fbm(p: Vector3, seed: number, oct: number) {
  let a = .5, f = 1, s = 0
  for (let i = 0; i < oct; i++) { s += a * (vnoise(p.x * f, p.y * f, p.z * f, seed + i * 17) - .5); a *= .5; f *= 2.03 }
  return s
}

export function rockGeometry(seed: number, detail = 22) {
  const r = rng(seed)
  let g: BufferGeometry = new IcosahedronGeometry(1, detail)
  g.deleteAttribute('uv'); g.deleteAttribute('normal')
  g = mergeVertices(g)
  const p = g.attributes.position
  // 割れ面：数枚の平面で切り落とす（角は少し丸める）
  const cuts = Array.from({ length: 4 + Math.floor(r() * 3) }, () => {
    const n = new Vector3(r() - .5, (r() - .5) * .8 + .15, r() - .5).normalize()
    return { n, d: .62 + r() * .22 }
  })
  const squash = new Vector3(1 + r() * .3, .8 + r() * .25, .85 + r() * .25)
  const v = new Vector3(), cav = new Float32Array(p.count)
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i)
    const dir = v.clone().normalize()
    let rad = 1 + .32 * fbm(dir.clone().multiplyScalar(1.3), seed, 2)
    for (const c of cuts) {
      const proj = dir.dot(c.n) * rad
      if (proj > c.d) rad -= (proj - c.d) * .92 / Math.max(.2, dir.dot(c.n))
    }
    const fine = fbm(dir.clone().multiplyScalar(5.5), seed + 99, 4)
    const grain = fbm(dir.clone().multiplyScalar(18), seed + 7, 2)
    rad *= 1 + fine * .16 + grain * .035
    cav[i] = fine * 2 + grain * .6
    v.copy(dir).multiplyScalar(rad).multiply(squash)
    // 底は地面に埋まるよう平らにつぶす
    if (v.y < -.15) v.y = -.15 + (v.y + .15) * .35
    p.setXYZ(i, v.x, v.y + .12, v.z)
  }
  g.computeVertexNormals()
  // くぼみと下側を暗くする頂点色（AO の代わり）
  const col = new Float32Array(p.count * 3)
  const nrm = g.attributes.normal
  for (let i = 0; i < p.count; i++) {
    const ao = Math.min(1, Math.max(.25, .78 + cav[i] * 1.3 + nrm.getY(i) * .18))
    col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = ao
  }
  g.setAttribute('color', new Float32BufferAttribute(col, 3))
  g.computeBoundingSphere()
  return g
}

/** 岩の質感用のタイル可能なノイズ。4 チャンネルとも滑らかで、周波数と種が違う。 */
let rockNoise: DataTexture | null = null
function rockNoiseTexture() {
  if (rockNoise) return rockNoise
  const n = 256, data = new Uint16Array(n * n * 4)
  const chans = [[4, 8, 16, 32], [8, 16, 32, 64], [6, 12, 24, 48], [16, 32, 64, 128]].map((ks, c) => {
    const r = rng(500 + c)
    return ks.map(k => {
      const a = Float32Array.from({ length: k * k }, r)
      return (x: number, y: number) => {
        const u = x * k / n, v = y * k / n, i = u | 0, j = v | 0
        const sx = u - i, sy = v - j, s = sx * sx * (3 - 2 * sx), t = sy * sy * (3 - 2 * sy)
        const row = (l: number) => a[(l % k) * k + i % k] * (1 - s) + a[(l % k) * k + (i + 1) % k] * s
        return row(j) * (1 - t) + row(j + 1) * t
      }
    })
  })
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const o = (j * n + i) * 4
    chans.forEach((ls, c) => {
      const f = ls.map(fn => fn(i, j))
      // fbm は中央に寄るので、0〜1 に広げ直す
      const v = (.5 * f[0] + .27 * f[1] + .15 * f[2] + .08 * f[3] - .5) * 2.2 + .5
      data[o + c] = DataUtils.toHalfFloat(Math.min(1, Math.max(0, v)))
    })
  }
  const t = new DataTexture(data, n, n, RGBAFormat, HalfFloatType)
  t.wrapS = t.wrapT = RepeatWrapping
  t.magFilter = LinearFilter
  t.minFilter = LinearMipmapLinearFilter
  t.generateMipmaps = true
  t.anisotropy = 4
  t.needsUpdate = true
  rockNoise = t
  return t
}

export function rockMaterial({ vertexColors = true, side = 1, scale = 1 }: { vertexColors?: boolean; side?: 1 | -1; scale?: number } = {}) {
  const mat = new MeshStandardMaterial({ vertexColors, roughness: .86, metalness: 0 })
  mat.onBeforeCompile = shader => {
    shader.uniforms.uRockNoise = { value: rockNoiseTexture() }
    shader.uniforms.uRockWater = { value: WATER_Y }
    shader.uniforms.uRockScale = { value: scale }
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', 'varying vec3 vRockP; varying vec3 vRockN;\nvoid main() {')
      .replace('#include <project_vertex>', `#include <project_vertex>
        mat4 rockM = modelMatrix;
        #ifdef USE_INSTANCING
          rockM = modelMatrix * instanceMatrix;
        #endif
        vRockP = (rockM * vec4(transformed, 1.)).xyz;
        vRockN = normalize(mat3(rockM) * objectNormal);`)
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `uniform sampler2D uRockNoise; uniform float uRockWater, uRockScale;
        varying vec3 vRockP; varying vec3 vRockN;
        vec4 tri(vec3 p, vec3 w, float s) {
          s *= uRockScale;
          return texture2D(uRockNoise, p.zy * s) * w.x + texture2D(uRockNoise, p.xz * s + .37) * w.y + texture2D(uRockNoise, p.xy * s + .71) * w.z;
        }
        float rockH(vec3 p, vec3 w) {
          vec4 a = tri(p, w, .45), b = tri(p, w, 1.3);
          float cv = abs(a.b - .5); float crack = (1. - smoothstep(.0, max(.025, fwidth(a.b) * 2.), cv)) * smoothstep(.45, .6, tri(p, w, .3).g);
          return a.r * .55 + b.g * .45 + b.a * .12 - crack * .3;
        }
        void main() {`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        float rh = rockH(vRockP, rw);
        {
          vec3 dpx = dFdx(-vViewPosition), dpy = dFdy(-vViewPosition);
          float dhx = dFdx(rh), dhy = dFdy(rh);
          vec3 r1 = cross(dpy, normal), r2 = cross(normal, dpx);
          float det = dot(dpx, r1);
          vec3 grad = sign(det) * (dhx * r1 + dhy * r2);
          normal = normalize(abs(det) * normal - grad * .025);
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 rw = pow(abs(normalize(vRockN)), vec3(4.)); rw /= rw.x + rw.y + rw.z;
        {
          vec4 n1 = tri(vRockP, rw, .3), n2 = tri(vRockP, rw, 1.1);
          // 灰褐色の地に、鉱物の色むら
          vec3 stone = mix(vec3(.17, .165, .15), vec3(.29, .27, .23), n1.g);
          stone = mix(stone, vec3(.24, .22, .2), smoothstep(.5, .95, n2.r) * .6);
          stone *= .88 + .24 * n2.b;
          // ひび
          float cb = tri(vRockP, rw, .45).b; float crack = (1. - smoothstep(.0, max(.025, fwidth(cb) * 2.), abs(cb - .5))) * smoothstep(.08, .025, fwidth(cb)) * smoothstep(.45, .6, n1.g);
          stone *= 1. - crack * .22;
          // 地衣類の斑点
          float lich = smoothstep(.55, .85, tri(vRockP, rw, .7).r * .6 + tri(vRockP, rw, 2.2).g * .4) * smoothstep(-.2, .4, vRockN.y);
          stone = mix(stone, vec3(.5, .52, .44), lich * .55);
          // 上を向いた面の苔
          float up = smoothstep(.25, .85, vRockN.y + (n1.r - .5) * .7);
          float moss = up * smoothstep(.4, .8, n2.g * .6 + n1.a * .5);
          vec3 mossC = mix(vec3(.07, .1, .03), vec3(.16, .21, .06), n2.r);
          stone = mix(stone, mossC, moss * .92);
          // 水際は濡れて黒く、泥がつく
          float wet = 1. - smoothstep(uRockWater + .02, uRockWater + .22 + n1.b * .12, vRockP.y);
          stone = mix(stone, stone * vec3(.42, .38, .32), wet);
          // 花崗岩の粒（黒雲母の黒い点と、長石の白い点）。遠くでは消してちらつかせない
          float spA = tri(vRockP, rw, 5.).a, spB = tri(vRockP, rw, 4.3).b;
          float spFade = smoothstep(.25, .08, fwidth(spA));
          stone *= 1. - .45 * smoothstep(.66, .74, spA) * spFade;
          stone = mix(stone, vec3(.6, .58, .54), smoothstep(.7, .78, spB) * .35 * spFade * (1. - moss));
          // 雨だれの縦すじ
          float streak = texture2D(uRockNoise, vec2((vRockP.x + vRockP.z) * 2.4 * uRockScale, vRockP.y * .25)).g;
          stone *= 1. - .3 * smoothstep(.55, .8, streak) * (1. - abs(vRockN.y));
          // 大きなむらで汚れた面と乾いた面を分ける
          stone *= .62 + .5 * smoothstep(.2, .8, n1.r);
          diffuseColor.rgb *= stone * 1.1;
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, .38, 1. - smoothstep(uRockWater + .02, uRockWater + .2, vRockP.y));`)
  }
  mat.customProgramCacheKey = () => 'swamp-rock-' + vertexColors
  return worldPatch(mat, { clip: side, key: 'rock' })
}

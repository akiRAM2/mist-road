import { Suspense, useMemo } from 'react'
import { FallenTrunk, PILE } from './FallenTrunk'
import {
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  DoubleSide,
  Euler,
  Float32BufferAttribute,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
} from 'three'
import { ROAD_HALF, bankHeight, noise2, rng, roadHeight, smoothstep, toWorld } from '../shared/constants'
import { rockGeometry, rockMaterial } from '../terrain/rocks'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { clipToWater, makeRetroMaterial, worldPatch } from '../rendering/materials'
import { tunnelTexture, washoutSignTexture, whitePaintTexture } from '../rendering/textures'
import { Batch } from '../tunnel/tunnelDetails'

/** スタート後方（x = lat, z = 9 - s）の実際の地形高さを返す */
function terrainY(x: number, z: number) {
  const s = 9 - z
  return x < -ROAD_HALF ? bankHeight(x, s) : roadHeight(x, s)
}

/**
 * ガードレールの塗装。白い焼付け塗装の上に、上を向いた面（上端・波山の上斜面・中央溝の受け面）へ
 * 泥土・砂埃・苔が厚く堆積し、そこから下へ雨だれの土筋と継手ボルトの錆が垂れる。
 * uv.x がレールに沿った長さ（m）、uv.y が断面（0 下〜1 上）
 */
function railMaterial() {
  const m = new MeshStandardMaterial({ map: whitePaintTexture(), color: '#99978d', roughness: .6, metalness: .14, side: DoubleSide })
  m.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec2 vRail; varying float vUp;\n' + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vRail = uv; vUp = normalize(mat3(modelMatrix) * objectNormal).y;`)
    shader.fragmentShader = 'varying vec2 vRail; varying float vUp;\n' + shader.fragmentShader
      .replace('#include <map_fragment>', `
      vec4 sampledDiffuseColor = texture2D(map, vec2(vRail.x / 1.2, vRail.y * .29));
      diffuseColor *= sampledDiffuseColor;
      float u = vRail.x, t = vRail.y;
      // ワールド座標とレール長に沿った多重ノイズ（リピートなし）
      vec2 mLo = texture2D(uMist, vec2(u * .13 + .17, t * .35 + .23)).rg;
      vec2 mHi = texture2D(uMist, vec2(u * .67 + mLo.x * .4, t * 1.45 + .11)).rg;
      float grain = texture2D(map, vec2(u * 1.9 + .3, t * 2.1)).r;
      // 両面描画で裏面も正しく「上向き面」を判定する
      float upN = gl_FrontFacing ? vUp : -vUp;
      // 上向きの斜面・上端の縁・中央の谷の底（水が溜まって泥が乾く棚）ほど土が乗りやすい
      float upFace = smoothstep(.06, .68, upN);
      float topLip = smoothstep(.84, .985, t) * (.55 + .45 * mLo.x);
      float gutter = exp(-pow((t - .46) / .11, 2.)) * smoothstep(-.05, .35, upN) * (.45 + .55 * mLo.y);
      float clump = .42 + .78 * mLo.x + .35 * (mHi.x - .5);
      // 長年の湿気でついた全体のくすみ：灰褐色の汚れ膜と、湿った所の薄い藻の緑（まだらに）
      float film = .55 + .28 * mLo.y + .2 * (mHi.x - .5);
      vec3 grime = mix(vec3(.11, .1, .08), vec3(.075, .085, .06), smoothstep(.45, .8, mHi.y));
      diffuseColor.rgb = mix(diffuseColor.rgb, grime * (.85 + .3 * grain), clamp(film, 0., .9));
      float soilCover = clamp((upFace * 1.05 + topLip * .75 + gutter * .45) * clump, 0., 1.);
      float dirtMask = smoothstep(.3, .8, soilCover);
      // 乾いた道路土・湿った泥・溝隅の暗い腐葉土/苔（すべてリニア RGB で自然な暗さ）
      vec3 drySoil = vec3(.07, .058, .042);
      vec3 wetMud  = vec3(.034, .023, .013);
      vec3 mossMud = vec3(.024, .028, .012);
      vec3 soilCol = mix(drySoil, wetMud, smoothstep(.32, .75, mHi.y));
      soilCol = mix(soilCol, mossMud, smoothstep(.62, .88, mLo.y) * upFace * .65);
      soilCol *= .78 + .42 * grain;
      diffuseColor.rgb = mix(diffuseColor.rgb, soilCol, dirtMask * .5);
      // 上の土溜まりから垂直面へ垂れる雨だれの泥筋
      float dripN = texture2D(uMist, vec2(u * 2.35 + .41, t * .16)).r * texture2D(uMist, vec2(u * 5.8, t * .28 + .5)).g;
      float drip = smoothstep(.24, .56, dripN) * smoothstep(.96, .18, t) * (1. - upFace * .5);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.055, .040, .024), drip * .58);
      // 継手（4 m おき）とボルトからの錆の垂れ（リニア色空間）
      float joint = abs(fract((u - .55) / 4.) - .5) * 4.;
      float streak = smoothstep(.45, .85, texture2D(uMist, vec2(u * 4.2, t * .12)).r) * (1. - smoothstep(.08, .5, joint));
      float runs = streak * smoothstep(.95, .25, t);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.14, .042, .014), runs * .78);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.05, .022, .010), (1. - smoothstep(.0, .016, joint)) * .85);
      // 下の縁の泥はね＋水没部（ねじれ落ちた先端）の暗い濡れ
      float splash = smoothstep(.24, .0, t) * (.45 + .55 * mHi.x);
      diffuseColor.rgb = mix(diffuseColor.rgb, wetMud, splash * .78);
      float sub = smoothstep(.08, -.16, vWp.y);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.014, .014, .010), sub * .85);
      float grMatte = clamp(max(dirtMask, max(splash * .8, drip * .5)), 0., 1.);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      roughnessFactor = mix(roughnessFactor, .93, grMatte);
      roughnessFactor = mix(roughnessFactor, .24, smoothstep(.06, -.04, vWp.y));`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
      metalnessFactor *= 1. - grMatte * .92;`)
  }
  m.customProgramCacheKey = () => 'guardrail3'
  return m
}

/** 支柱・金具（頂点色）。水面下の濁り、水際の暗い濡れ泥・藻、中腹の泥はね、天端キャップの土溜まり */
function postMaterial() {
  const m = new MeshStandardMaterial({ vertexColors: true, map: whitePaintTexture(), roughness: .62, metalness: .14 })
  m.onBeforeCompile = shader => {
    shader.vertexShader = 'varying float vY; varying float vUp;\n' + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vY = (modelMatrix * vec4(transformed, 1.)).y;
      vUp = normalize(mat3(modelMatrix) * objectNormal).y;`)
    shader.fragmentShader = 'varying float vY; varying float vUp;\n' + shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
      vec2 pm = texture2D(uMist, vWp.xz * .95 + vec2(vY * .7, .23)).rg;
      vec2 pm2 = texture2D(uMist, vWp.xz * 2.6 + vec2(.31, vY * 1.9)).rg;
      float wLine = vY + (pm.x - .5) * .10;
      // レールと同じ汚れ膜
      diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(.11, .1, .08), vec3(.075, .085, .06), smoothstep(.45, .8, pm2.y)), .55 + .25 * pm.y);
      // 水面下（濁った沼底へ沈む暗さ）
      float under = smoothstep(.04, -.14, vY);
      // 水際〜地上 24cm の湿った泥・苔の毛細管染み（リニア RGB でしっかり暗く）
      float wetBand = 1. - smoothstep(.0, .24, wLine);
      // さらに上 16〜52cm の乾いた泥はね・土埃
      float drySplash = (1. - smoothstep(.14, .54, wLine)) * smoothstep(.22, .74, pm.y * .65 + pm2.x * .35);
      // 天端キャップやブラケット上面の土汚れ
      float capDirt = smoothstep(.32, .80, vUp) * (.60 + .40 * pm.x);
      vec3 wetMud = mix(vec3(.018, .014, .009), vec3(.016, .022, .010), smoothstep(.42, .78, pm.y));
      vec3 drySoil = vec3(.068, .048, .027);
      diffuseColor.rgb = mix(diffuseColor.rgb, drySoil, clamp(drySplash * .85 + capDirt * .88, 0., 1.));
      diffuseColor.rgb = mix(diffuseColor.rgb, wetMud, wetBand * .94);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.010, .011, .008), under * .90);
      float postDirt = clamp(max(drySplash * .75, capDirt), 0., 1.);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      roughnessFactor = mix(roughnessFactor, .93, postDirt);
      roughnessFactor = mix(roughnessFactor, .24, clamp(wetBand * .85 + under, 0., 1.));`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
      metalnessFactor *= 1. - clamp(max(postDirt, wetBand), 0., 1.) * .92;`)
  }
  m.customProgramCacheKey = () => 'guardpost4'
  return m
}

/** 看板の板（アルミ複合板の裏と縁）、単管 φ48.6 の支柱 2 本、自在クランプ。看板中心が原点、表は +z */
const signParts = (() => {
  const b = new Batch()
  b.place(0, 0, 0)
  const galv = '#8e9090', edge = '#bdb9ae'
  b.block([0, 0, 0], [.9, .6, .012], edge)
  for (const y of [-.18, .18]) b.block([0, y, -.012], [.86, .03, .012], galv)
  for (const x of [-.3, .3]) {
    b.line([x, .36, -.045], [x, -2.1, -.045], .0243, galv)
    b.oval([x, .36, -.045], [.025, .006, .025], '#5c5e5e')
    for (const y of [-.18, .18]) {
      b.block([x, y, -.045], [.062, .04, .062], '#7a7c7a')
      b.block([x, y, -.02], [.03, .035, .03], '#7a7c7a')
      b.oval([x + .036, y, -.045], [.008, .01, .01], '#9a978c')
    }
  }
  return b.finish()
})()

/**
 * 本物の根返り柳の古木（倒木）専用ポリゴンビルダー。
 * - 16 角断面×細密リングで樹皮の深い縦割れ（fluting）・コブ・板根張り出しを実ポリゴン造形
 * - 左の崩れた土手斜面に根株が食い込み、中央〜先端は決壊斜面と水面にどっしり接地・半水没（宙浮きゼロ）
 * - 折れ口はギザギザのささくれ木質＋心材色、上面に湿った苔、水際に黒ずみ濡れを頂点カラー焼き込み
 */
export function buildFallenWillow(): BufferGeometry {
  const pos: number[] = []
  const col: number[] = []
  const uv: number[] = []
  const idx: number[] = []
  const r = rng(1809)

  const barkTone = new Color('#7e705e')
  const mossTone = new Color('#364422')
  const woodCore = new Color('#a6906e')
  const mudTone = new Color('#3b3226')

  /** 曲がりくねった有機チューブ（幹・太枝・露出根）を追加 */
  const addOrganicTube = (opts: {
    pts: Vector3[]
    r0: number
    r1: number
    rings: number
    sides: number
    seed: number
    flute?: number
    flare?: number
    splinterEnd?: boolean
    muddyBase?: number
  }) => {
    const {
      pts,
      r0,
      r1,
      rings,
      sides,
      seed,
      flute = 0.14,
      flare = 0,
      splinterEnd = false,
      muddyBase = 0,
    } = opts
    const curve = new CatmullRomCurve3(pts, false, 'centripetal')
    const len = curve.getLength()
    const baseIdx = pos.length / 3
    const cols = sides + 1

    // 初期法線フレーム（ねじれを防ぐ Parallel Transport）
    let tPrev = curve.getTangentAt(0).normalize()
    const ref = Math.abs(tPrev.y) > 0.85 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0)
    let nVec = new Vector3().crossVectors(tPrev, ref).normalize()
    let bVec = new Vector3().crossVectors(tPrev, nVec).normalize()
    const qRot = new Quaternion()

    for (let j = 0; j <= rings; j++) {
      const t = j / rings
      const p = curve.getPointAt(t)
      const tang = curve.getTangentAt(t).normalize()
      if (j > 0) {
        qRot.setFromUnitVectors(tPrev, tang)
        nVec.applyQuaternion(qRot).normalize()
        bVec.crossVectors(tang, nVec).normalize()
        tPrev = tang
      }
      // 自然なテーパー＋根元フレア＋コブ（burl）
      const baseRad = r0 * (1 - t) + r1 * t
      const rootFlare = flare * Math.pow(Math.max(0, 1 - t * 4.2), 2.2)
      const knot = 0.08 * Math.max(0, noise2(t * 7.5 + seed, seed * 2.1))
      const isTip = splinterEnd && j === rings

      for (let i = 0; i <= sides; i++) {
        const uFrac = i / sides
        const ang = uFrac * Math.PI * 2
        const ca = Math.cos(ang), sa = Math.sin(ang)
        // 樹皮の深い縦割れ・うねり（fluting）＋根元の板根ひだ
        const twist = t * 2.4 + seed
        const ridge = Math.sin(ang * 5 + twist + noise2(ang * 1.2 + seed, t * 4.5) * 1.8)
        const barkRough = noise2(ca * 2.6 + t * 8.5 + seed, sa * 2.6 - t * 6.2)
        const star = flare > 0 ? 0.35 * rootFlare * (0.5 + 0.5 * Math.cos(ang * 6 + seed * 3)) : 0
        const rad = Math.max(0.008, baseRad * (1 + rootFlare + star + flute * ridge + 0.09 * barkRough + knot))

        // 先端の折れ口ささくれ
        const splLen = isTip ? (0.04 + 0.14 * Math.abs(noise2(ang * 2.8 + seed, seed * 5.1))) * (r1 / 0.12) : 0
        const dir = new Vector3()
          .addScaledVector(nVec, ca)
          .addScaledVector(bVec, sa)
          .normalize()

        const vx = p.x + dir.x * rad + tang.x * splLen
        const vy = p.y + dir.y * rad + tang.y * splLen
        const vz = p.z + dir.z * rad + tang.z * splLen
        pos.push(vx, vy, vz)

        // UV: 周長と長さに応じて樹皮テクスチャを縦目通りに投影
        const circum = Math.max(0.18, 2 * Math.PI * ((r0 + r1) * 0.5))
        uv.push((uFrac * circum) / 0.52, (t * len) / 1.05)

        // 頂点カラー：上面の苔・水際の湿り黒ずみ・根元の泥はね・樹皮の溝AO
        const up = smoothstep(0.15, 0.78, dir.y)
        const mossN = smoothstep(0.18, 0.78, noise2(vx * 2.2 + 1.4, vz * 2.2 - 0.9) * 0.5 + 0.5)
        const moss = up * mossN * smoothstep(0.05, 0.25, vy) * 0.68
        const wet = 1 - smoothstep(-0.04, 0.22, vy)
        const mud = muddyBase * (1 - smoothstep(0.0, 0.28, t))
        const grooveAO = 0.78 + 0.22 * (0.5 + 0.5 * ridge)

        let cr = barkTone.r * grooveAO
        let cg = barkTone.g * grooveAO
        let cb = barkTone.b * grooveAO
        cr = cr * (1 - moss) + mossTone.r * moss
        cg = cg * (1 - moss) + mossTone.g * moss
        cb = cb * (1 - moss) + mossTone.b * moss
        cr = cr * (1 - mud) + mudTone.r * mud
        cg = cg * (1 - mud) + mudTone.g * mud
        cb = cb * (1 - mud) + mudTone.b * mud
        // 水際〜水没部の濡れた黒ずみ
        cr *= 1 - wet * 0.52
        cg *= 1 - wet * 0.50
        cb *= 1 - wet * 0.52
        // 折れ口のささくれ先端だけ淡い心材色
        if (isTip) {
          cr = cr * 0.35 + woodCore.r * 0.65
          cg = cg * 0.35 + woodCore.g * 0.65
          cb = cb * 0.35 + woodCore.b * 0.65
        }
        col.push(cr, cg, cb)
      }
    }

    for (let j = 0; j < rings; j++) {
      for (let i = 0; i < sides; i++) {
        const a = baseIdx + j * cols + i
        const b = a + 1
        const c = a + cols
        const d = c + 1
        // (+i)×(+j) が外向き法線
        idx.push(a, b, c, b, d, c)
      }
    }

    // 折れ口の心材キャップ（平らではなく中心が少し凹んで裂けた断面）
    if (splinterEnd) {
      const tipP = curve.getPointAt(1)
      const tipT = curve.getTangentAt(1).normalize()
      const centerIdx = pos.length / 3
      pos.push(tipP.x - tipT.x * 0.03, tipP.y - tipT.y * 0.03, tipP.z - tipT.z * 0.03)
      uv.push(0.5, 0.5)
      col.push(woodCore.r * 0.8, woodCore.g * 0.8, woodCore.b * 0.8)
      const lastRing = baseIdx + rings * cols
      for (let i = 0; i < sides; i++) {
        idx.push(lastRing + i, lastRing + i + 1, centerIdx)
      }
    }
    return curve
  }

  // 1. メインの倒れた古柳の幹（左の崩れた土手斜面 x=-4.05 → 決壊の泥＆水際 → 右の沼へ半水没 x=+3.35）
  //    各制御点の Y を実地形高さと水面 y=0 に合わせ、幹の腹が完全に接地・半水没するように配置（宙浮きゼロ）
  const yBank0 = Math.max(terrainY(-4.05, 10.75), 0.02)
  const yBank1 = Math.max(terrainY(-2.45, 10.05), -0.04)
  const trunkPts = [
    new Vector3(-4.05, yBank0 + 0.04, 10.75), // 左土手の斜面に深く食い込む根株
    new Vector3(-2.45, yBank1 + 0.04, 10.05), // 崩れた左路肩の泥・転石の上にどっしり乗る
    new Vector3(-0.55, 0.03, 10.38), // 決壊水際の泥と水に腹が半分沈んで接地
    new Vector3(1.35, -0.02, 11.08), // 水面に半分以上沈んで横たわる
    new Vector3(3.35, -0.10, 11.65), // 折れてささくれた先端が水面下へ沈み込む
  ]
  const mainCurve = addOrganicTube({
    pts: trunkPts,
    r0: 0.35,
    r1: 0.11,
    rings: 46,
    sides: 16,
    seed: 3.7,
    flute: 0.16,
    flare: 0.44,
    splinterEnd: true,
    muddyBase: 0.85,
  })

  // 2. 根返り（左土手から引き剥がされた太い露出根 14 本：上へ反り返る根＋土手へ深く潜る根）
  const rootOrigin = trunkPts[0]
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2 + (r() - 0.5) * 0.3
    const reach = 0.72 + r() * 0.90
    const lift = Math.sin(a) * 0.45 + (r() - 0.35) * 0.25
    const p0 = rootOrigin.clone().add(new Vector3(0.05, Math.sin(a) * 0.14, Math.cos(a) * 0.14))
    const p1 = new Vector3(
      rootOrigin.x - 0.35 - r() * 0.32,
      rootOrigin.y + lift * 0.65,
      rootOrigin.z + Math.cos(a) * reach * 0.52,
    )
    const endX = rootOrigin.x - 0.55 - r() * 0.60
    const endZ = rootOrigin.z + Math.cos(a) * reach
    const gY = terrainY(endX, endZ)
    const endY = Math.sin(a) > 0.25 ? rootOrigin.y + lift + 0.16 : Math.min(gY - 0.15, rootOrigin.y - 0.30)
    addOrganicTube({
      pts: [p0, p1, new Vector3(endX, endY, endZ)],
      r0: 0.065 + r() * 0.045,
      r1: 0.015 + r() * 0.014,
      rings: 10,
      sides: 8,
      seed: 40 + i * 7.1,
      flute: 0.12,
      splinterEnd: Math.sin(a) > 0.25,
      muddyBase: 0.95,
    })
  }

  // 3. 有機的な太枝 6 本（上〜斜め横へ自然に伸びる折れ枝のみ。水面を跨いで途切れて見える下向き枝は作らない）＋小枝分岐
  const branches: { t: number; dx: number; dy: number; dz: number; r0: number }[] = [
    { t: 0.22, dx: 0.35, dy: 0.92, dz: -0.45, r0: 0.095 },
    { t: 0.38, dx: 0.55, dy: 0.78, dz: 0.75, r0: 0.09 },
    { t: 0.52, dx: 0.65, dy: 0.64, dz: -0.62, r0: 0.078 },
    { t: 0.64, dx: 0.75, dy: 0.54, dz: 0.58, r0: 0.07 },
    { t: 0.76, dx: 0.80, dy: 0.44, dz: -0.42, r0: 0.062 },
    { t: 0.86, dx: 0.85, dy: 0.28, dz: 0.50, r0: 0.052 },
  ]
  for (const [bi, br] of branches.entries()) {
    const p0 = mainCurve.getPointAt(br.t)
    const p1 = p0.clone().add(new Vector3(br.dx * 0.52, br.dy * 0.62 + 0.06, br.dz * 0.52))
    const p2 = p0.clone().add(new Vector3(br.dx, br.dy, br.dz))
    const bCurve = addOrganicTube({
      pts: [p0, p1, p2],
      r0: br.r0,
      r1: br.r0 * 0.24,
      rings: 12,
      sides: 9,
      seed: 110 + bi * 13.7,
      flute: 0.11,
      splinterEnd: true,
    })
    // 各太枝からさらに曲がった中枝・小枝を 3 本ずつ上〜横向きに分岐（必ず水上 y > 0.12 を保つ）
    for (let s = 0; s < 3; s++) {
      const st = 0.35 + s * 0.25
      const sp0 = bCurve.getPointAt(st)
      const sa = r() * Math.PI * 2
      const slen = 0.38 + r() * 0.52
      const sp1 = sp0.clone().add(new Vector3(Math.cos(sa) * slen * 0.5, 0.16 + r() * 0.22, Math.sin(sa) * slen * 0.5))
      const sp2 = sp0.clone().add(new Vector3(Math.cos(sa) * slen, 0.24 + r() * 0.36, Math.sin(sa) * slen))
      addOrganicTube({
        pts: [sp0, sp1, sp2],
        r0: br.r0 * 0.34,
        r1: 0.009,
        rings: 7,
        sides: 6,
        seed: 240 + bi * 29 + s * 7,
        flute: 0.08,
        splinterEnd: true,
      })
    }
  }

  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(pos, 3))
  g.setAttribute('color', new Float32BufferAttribute(col, 3))
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  g.setIndex(idx)
  g.computeVertexNormals()
  g.computeBoundingSphere()
  return g
}

/**
 * 軟弱路肩のガードレール支柱（Gr-C-4E）を地中へ固定する古びた根巻きコンクリート基礎。
 * 水底の実地形（bedY）から水面際（+0.045 m）まで密着して立ち上がり、透過する水底の下へ突き抜けない。
 */
function buildPostFooting(cx: number, cz: number, bedY: number, seed: number): BufferGeometry {
  const segA = 20, segY = 6
  const pos: number[] = [], uv: number[] = [], idx: number[] = []
  const yBot = Math.min(bedY - 0.005, -0.02)
  const yTop = 0.045 + 0.012 * noise2(seed * 1.7, seed * 0.6)
  for (let iy = 0; iy <= segY; iy++) {
    const fy = iy / segY
    // 上端で支柱へ滑らかに窄め、下部（水底際）はわずかに広がる根巻き形状
    const capT = fy > 0.72 ? (fy - 0.72) / 0.28 : 0
    for (let ia = 0; ia <= segA; ia++) {
      const a = (ia / segA) * Math.PI * 2
      const ca = Math.cos(a), sa = Math.sin(a)
      const wobble = 1 + 0.14 * noise2(ca * 2.4 + seed, sa * 2.4 + fy * 2.2)
      const baseR = (0.165 - fy * 0.035) * wobble
      const r = baseR * (1 - capT * 0.56)
      const chip = 0.007 * noise2(ca * 5.2 - seed, sa * 5.2 + seed)
      const y = yBot + (yTop - yBot) * fy + (fy > 0.65 ? chip : 0)
      pos.push(cx + ca * r, y, cz + sa * r)
      uv.push(ia / segA * 1.5, fy * 0.6)
    }
  }
  const stride = segA + 1
  for (let iy = 0; iy < segY; iy++) {
    for (let ia = 0; ia < segA; ia++) {
      const a = iy * stride + ia, b = (iy + 1) * stride + ia
      idx.push(a, b, a + 1, a + 1, b, b + 1)
    }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

/** 下段手前の倒木（PILE[0]）の根株の位置 [x, z] */
const ROOT_A = (() => {
  const t = PILE[0]
  const p = new Vector3(-1.7, 0, 0).multiply(new Vector3(...t.sc)).applyEuler(new Euler(t.roll, t.yaw, t.pitch, 'YZX'))
  return [t.p[0] + p.x, t.p[2] + p.z]
})()

function build() {
  const steel = new Batch()
  const r = rng(1201)

  // 1. 決壊のえぐれ崖・崩落斜面・根返り泥塊の砕石と転石（必ず実地形に半埋め接地）
  const shapes = [11, 23, 37, 52].map(seed => rockGeometry(seed, 7))
  const stones: BufferGeometry[] = []
  const m = new Matrix4(), q = new Quaternion(), e = new Euler()

  // 倒木の山の手前（s = -0.95 .. -0.35）と両端の路肩に、倒れたときに砕けた砕石・転石を半埋め接地
  for (let i = 0; i < 15; i++) {
    const lat = -3.9 + r() * 6.6
    const s = -0.95 + r() ** 1.7 * 1.5
    const [x, , z] = toWorld(lat, s)
    const gy = terrainY(x, z)
    const size = 0.055 + r() ** 1.8 * 0.17
    q.setFromEuler(e.set(r() * 6, r() * 6, r() * 6))
    const sy = size * (0.45 + r() * 0.35)
    // 下半分をしっかり地面に埋めて浮きゼロ
    m.compose(new Vector3(x, gy + sy * 0.22, z), q, new Vector3(size * (0.9 + r() * 0.65), sy, size * (0.9 + r() * 0.55)))
    stones.push(shapes[i % 4].clone().applyMatrix4(m))
  }
  // 下段の倒木の根株（左の土手、x ≈ -3.6, z ≈ 10.0）が抱え込んだ土塊・岩塊
  for (let i = 0; i < 6; i++) {
    const ox = ROOT_A[0] + (r() - 0.5) * 0.95
    const oz = ROOT_A[1] + (r() - 0.5) * 0.95
    const gy = Math.max(terrainY(ox, oz), -0.05)
    const size = 0.1 + r() * 0.14
    q.setFromEuler(e.set(r() * 6, r() * 6, r() * 6))
    m.compose(new Vector3(ox, gy + 0.06 + r() * 0.18, oz), q, new Vector3(size * 1.2, size * 0.72, size * 1.1))
    stones.push(shapes[i % 4].clone().applyMatrix4(m))
  }

  // 3. 右側のガードレール（防護柵設置基準 Gr-C-4E 土中用）
  //    手前は袖ビームで終え、決壊部では路盤ごと沼へねじれ落ちる。さらに向こう岸にも途切れた残骸を 1 スパン配置
  const RAIL_X = 2.42, W = .35, DEPTH = .083
  const avgH = (s0: number) => { let h = 0; for (let k = -6; k <= 6; k++) h += roadHeight(2.3, s0 + k * .15); return h / 13 }
  const H0 = avgH(-.2), H1 = avgH(8.6)
  const baseH = (s: number) => H0 + (H1 - H0) * (Math.min(Math.max(s, -.7), 9.65) + .2) / (8.6 + .2)
  // 両端とも袖ビームで外へ曲げて終える（後ろ側は倒木の山の手前で止める）
  const railAt = (s: number) => {
    const flare = s > 8.9 ? ((s - 8.9) / .75) ** 2 * .32 : s < -.05 ? ((-.05 - s) / .6) ** 2 * .3 : 0
    return { p: new Vector3(RAIL_X + flare, baseH(s) + .6, 9 - s), twist: 0 }
  }
  const profileOut = (t: number) => DEPTH * (.5 - .5 * Math.cos(t * Math.PI * 4)) * (t < .04 || t > .96 ? .3 : 1) + (t < .015 || t > .985 ? .012 : 0)
  const railPoint = (s: number, t: number, extra = 0) => {
    const { p, twist } = railAt(s)
    const roll = twist * .9
    const out = profileOut(t) + extra, h = (t - .5) * W
    return new Vector3(p.x - out * Math.cos(roll) - h * Math.sin(roll), p.y + h * Math.cos(roll) - out * Math.sin(roll) * .3, p.z)
  }
  const POSTS = [8.6, 4.6, .3]
  const post = '#c9c6bc'
  const moundGeos: BufferGeometry[] = []
  steel.place(0, 0, 0)
  for (const [pi, s] of POSTS.entries()) {
    const top = railAt(s).p
    const x = RAIL_X + .068 + .057
    const pz = 9 - s
    const bedY = roadHeight(x, s)
    // 支柱は水底実地形（bedY）まで連続させて透過する水底の下への突き抜けを防ぎつつ浮きを完全に解消
    steel.line([x, bedY - .01, pz], [x, top.y + .13, pz], .057, post)
    steel.oval([x, top.y + .13, pz], [.06, .025, .06], post)
    const bx0 = RAIL_X + .008
    const bw = x - bx0
    steel.block([bx0 + bw * .5, top.y, pz], [bw, .28, .072], post)
    steel.block([x, top.y + .105, pz], [.126, .014, .128], post)
    steel.block([x, top.y - .105, pz], [.126, .014, .128], post)
    const head = (qPt: Vector3) => steel.oval([qPt.x - .006, qPt.y, qPt.z], [.006, .016, .016], '#8f8b80')
    head(railPoint(s, .5, -.002))
    for (const dz of [-.07, .07]) for (const t of [.08, .5, .92]) head(railPoint(s + dz, t, -.002))
    // 支柱根元の風化した根巻きコンクリート基礎（水底〜+4.5cm）
    moundGeos.push(buildPostFooting(x, pz, bedY, 11 + pi * 5.3))
  }
  const postMounds = mergeGeometries(moundGeos)!

  const buildBeamSpan = (sFrom: number, sTo: number, atFn: (s: number) => { p: Vector3; twist: number }) => {
    const beam: number[] = [], beamUv: number[] = [], beamIdx: number[] = []
    const PROFILE = 40
    const len = { v: 0 }
    let prev: Vector3 | null = null
    for (let s = sFrom, row = 0; s >= sTo; s -= .1, row++) {
      const { p: c, twist } = atFn(s)
      if (prev) len.v += c.distanceTo(prev)
      prev = c
      const roll = twist * .9
      for (let i = 0; i <= PROFILE; i++) {
        const t = i / PROFILE
        const out = profileOut(t), h = (t - .5) * W
        beam.push(c.x - out * Math.cos(roll) - h * Math.sin(roll), c.y + h * Math.cos(roll) - out * Math.sin(roll) * .3, c.z)
        beamUv.push(len.v, t)
        if (row && i < PROFILE) {
          const a0 = (row - 1) * (PROFILE + 1) + i, b0 = row * (PROFILE + 1) + i
          beamIdx.push(a0, b0, a0 + 1, a0 + 1, b0, b0 + 1)
        }
      }
    }
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(beam, 3))
    g.setAttribute('uv', new Float32BufferAttribute(beamUv, 2))
    g.setIndex(beamIdx)
    g.computeVertexNormals()
    return g
  }

  const rail = buildBeamSpan(9.65, -.62, railAt)

  return { steel: steel.finish(), rail, postMounds, rubble: mergeGeometries(stones)! }
}

/**
 * スタート地点の背後。来た未舗装砂利道が水害の洗掘で路盤ごと沼へ崩れ落ち、
 * 決壊水路の向こうに対岸の途切れた道が霞んで続いている。
 * 崩れた左土手からは根返りした古柳が倒れ込んで水面へ半水没し、
 * ガードレール（Gr-C-4E）が沼へねじれ落ち、土嚢や砕石・タイヤ・警告看板が残る。
 */
export function StartBack() {
  const { steel, rail, postMounds, rubble, mats } = useMemo(() => {
    const g = build()
    const concrete = tunnelTexture()
    return {
      ...g,
      mats: {
        // clip: 0 により水中へ沈む支柱・ビーム先端も途切れず連続描画（鏡像クリップは PlanarWater 側が担う）
        rail: worldPatch(railMaterial(), { clip: 0, key: 'back-rail' }),
        steel: worldPatch(postMaterial(), { clip: 0, key: 'back-steel' }),
        mound: worldPatch(new MeshStandardMaterial({ map: concrete, bumpMap: concrete, bumpScale: 0.14, color: '#383227', roughness: .92 }), { clip: 0, key: 't-slab' }),
        rubble: rockMaterial({ vertexColors: false, side: 1, scale: 2.2 }),
        sign: clipToWater(makeRetroMaterial({ map: washoutSignTexture(), color: '#8b8883', retro: .78, returnGain: 3.6, roughness: .62, side: DoubleSide }), 1, 'back-sign'),
      },
    }
  }, [])
  return (
    <group name="start-back">
      <mesh geometry={steel} material={mats.steel} castShadow receiveShadow />
      <mesh geometry={rail} material={mats.rail} castShadow receiveShadow />
      <mesh geometry={postMounds} material={mats.mound} receiveShadow />
      <mesh geometry={rubble} material={mats.rubble} castShadow receiveShadow />
      <Suspense fallback={null}><FallenTrunk /></Suspense>
      {/* 「道路決壊」の看板。単管パイプ 2 本を打ち込み、板の裏に回した自在クランプで留める。支柱ごと沼側へ傾いている */}
      <group position={[-1.82, 1.40, 8.92]} rotation={[.20, Math.PI + .35, -.08]}>
        <mesh material={mats.sign} position={[0, 0, .0075]}>
          <planeGeometry args={[.9, .6]} />
        </mesh>
        {/* 裏面：無地の鋼板（クレジットは道の一番奥の銘板へ移した） */}
        <mesh material={mats.steel} position={[0, 0, -.0068]} rotation={[0, Math.PI, 0]}>
          <planeGeometry args={[.88, .58]} />
        </mesh>
        <mesh geometry={signParts} material={mats.steel} castShadow receiveShadow />
      </group>
    </group>
  )
}

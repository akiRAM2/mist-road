import { CatmullRomCurve3, LatheGeometry, Vector2, Vector3 } from 'three'
import { rng } from '../shared/constants'
import { Batch } from '../tunnel/tunnelDetails'
import { TUBE_U, TUBE_V, securityLightGeometry, securityLightPoint } from './securityLight'

type V = [number, number, number]

/**
 * 古い木造集落によくあるコンクリート電柱と、柱に直付けした蛍光灯の防犯灯。
 * 柱は根元が太く上へ細るテーパー、上部に腕金と碍子、足場ボルト、
 * 電線は張力でたるんだ懸垂線で、左右の闇へ消える。
 * 座標は柱の根元が原点。防犯灯は +x（道）側へ 30° 上向きに突き出し、発光管の中心は LAMP_TUBE。
 */
export const POLE_H = 8.4
/** 柱の半径：末口 φ200（r .1）から 1/75 のテーパーで根元へ太る */
export function poleRadius(y: number) { return .1 + (POLE_H - y) / 75 / 2 }

/** 腕金の高さ・低圧ラックの 3 段・変圧器の位置（柱の根元が原点、線路は z 方向） */
export const HV_Y = 7.6
export const LV_Y = [6.3, 6.1, 5.9]
const TR_TOP = 6.6, TR_Z = poleRadius(6.3) + .3
const LV_RACK_Z = -(poleRadius(6.1) + .13)
/** 沼から来る高圧線の引留め点（3 相） */
export const HV_IN: [number, number, number][] = [-.75, 0, .75].map(x => [x, HV_Y, poleRadius(HV_Y) + .045 + .34])
/** 次の柱へ出る低圧線の取付点（3 本） */
export const LV_OUT: [number, number, number][] = LV_Y.map(y => [0, y, LV_RACK_Z - .06])
/** 防犯灯の柱側の端（上面中央）。角度固定の取付金具のぶん柱面から 40 mm 離す */
export const LAMP_ORIGIN = new Vector3(.1 + (8.4 - 5.29) / 150 + .04, 5.29, 0)
/** 灯具を留めるコンクリート柱用バンドの高さ（板幅 30 mm） */
export const LAMP_BAND_Y = 5.235
/** 発光管の中心（柱ローカル） */
export const LAMP_TUBE: [number, number, number] = securityLightPoint(LAMP_ORIGIN, TUBE_U, TUBE_V)

export function lampParts() {
  const r = rng(4417)
  // 柱（遠心成形のコンクリート柱。末口 φ200、テーパー 1/75。テクスチャは周方向に 1 周、高さ方向に 1 枚）
  const H = POLE_H
  const prof: Vector2[] = []
  for (let i = 0; i <= 40; i++) {
    const y = -.4 + i / 40 * (H + .4)
    prof.push(new Vector2(poleRadius(y), y))
  }
  const pole = new LatheGeometry(prof, 56)
  // 頂部の樹脂キャップ（縁が少し張り出した帽子形）
  const capProf = [[poleRadius(H) + .004, H - .05], [poleRadius(H) + .012, H - .045], [poleRadius(H) + .012, H + .01], [poleRadius(H) - .01, H + .04], [.05, H + .06], [.0001, H + .065]]
  const cap = new LatheGeometry(capProf.map(([x, y]) => new Vector2(x, y)), 40)

  const steel = new Batch(), housing = new Batch(), wires = new Batch()
  for (const b of [steel, housing, wires]) b.place(0, 0, 0, 0)
  const galv = '#7b7e80', rust = '#6e4430', dark = '#2b2c2d', porcelain = '#d9d6cc'
  const radiusAt = poleRadius

  // 足場ボルト（M16）。柱に埋め込んだナット座へ、左右交互に 0.45 m おき。
  // 地上 1.8 m までは子供が登れないよう抜いてあり、埋め込みナットの穴だけが見える。
  const sockets: V[] = []
  for (let i = 0; i < 14; i++) {
    const y = 1.35 + i * .45, a = (i % 2 ? .35 : Math.PI + .35)
    const rr = radiusAt(y)
    const dx = Math.cos(a), dz = Math.sin(a)
    sockets.push([dx * (rr + .001), y, dz * (rr + .001)])
    if (y < 2.6) continue
    const tone = i % 4 === 1 ? rust : galv
    const collarTone = i % 3 === 0 ? '#5c3b28' : '#4d2b18'
    // 座金（水分が溜まって根元から赤錆びる）、軸（先がわずかに上へ反る）、六角の頭、すべり止めの返し
    steel.oval([dx * (rr + .004), y, dz * (rr + .004)], [.022, .022, .022], collarTone)
    steel.line([dx * rr, y, dz * rr], [dx * (rr + .17), y + .006, dz * (rr + .17)], .008, tone)
    steel.line([dx * (rr + .17), y + .006, dz * (rr + .17)], [dx * (rr + .2), y + .022, dz * (rr + .2)], .008, tone)
    steel.oval([dx * (rr + .2), y + .026, dz * (rr + .2)], [.014, .01, .014], tone)
  }
  // ---- 配電設備 ----
  // 高圧線（6.6 kV・3 本）は沼の電柱から来て、この柱で引き留める（耐張碍子）。
  // 2 相を高圧カットアウト経由で柱上変圧器へ下ろし、100/200 V にして低圧ラックから次の柱へ送る。
  // 街灯（防犯灯）は低圧ラックから自動点滅器つきの灯具へ引き下ろした線で点く。
  const bands: number[] = [HV_Y, HV_Y - .5, 6.95, 6.45, 6.05, LV_Y[0] + .08, LV_Y[2] - .08, 5.62]
  // （5.62 のバンドは防犯灯への引下線を柱に留める）
  // 腕金（線路と直角に x 方向、引っぱられる側 +z の面に抱かせる）とアームタイ
  const az = radiusAt(HV_Y) + .045
  steel.block([0, HV_Y, az], [1.9, .09, .09], galv)
  for (const s of [-1, 1]) steel.line([s * .62, HV_Y - .04, az], [s * .02, HV_Y - .5, radiusAt(HV_Y - .5) + .02], .012, galv)
  // 耐張碍子（懸垂碍子 2 連）と引留クランプ。電線の付く点が HV_IN
  for (const [x, y, z] of HV_IN) {
    steel.line([x, y, az + .05], [x, y, az + .11], .01, galv)
    for (let k = 0; k < 2; k++) {
      steel.oval([x, y, az + .15 + k * .085], [.088, .088, .02], porcelain)
      steel.oval([x, y - .004, az + .17 + k * .085], [.05, .05, .02], '#b9b5aa')
    }
    steel.line([x, y, az + .3], [x, y, z], .012, '#5b5f61')
  }
  // 高圧カットアウト（白い磁器の箱）2 個と取付腕
  const cz = radiusAt(6.95) + .05
  steel.block([0, 6.95, cz], [1.1, .06, .06], galv)
  for (const s of [-1, 1]) {
    const cx = s * .42
    steel.block([cx, 6.96, cz + .08], [.09, .27, .1], porcelain)
    steel.block([cx, 7.12, cz + .08], [.05, .05, .07], '#8c8a84')
    steel.block([cx, 6.8, cz + .08], [.05, .05, .07], '#8c8a84')
    // ジャンパー：耐張クランプの尻からカットアウトの上へ
    wires.curve([[s * .75, HV_Y, az + .32], [s * .72, HV_Y - .18, az + .26], [s * .55, 7.3, cz + .14], [cx, 7.16, cz + .09]], .005, dark)
    // 引下線：カットアウトの下から変圧器の高圧ブッシングへ
    wires.curve([[cx, 6.77, cz + .09], [cx * .8, 6.7, cz + .16], [s * .1, 6.68, TR_Z - .02], [s * .08, TR_TOP + .12, TR_Z]], .005, dark)
  }
  // 柱上変圧器（単相 20 kVA ほど）。2 本のハンガーバンドで +z 面に吊る
  for (const y of [6.45, 6.05]) steel.block([0, y, radiusAt(y) + .06], [.34, .05, .12], galv)
  steel.line([0, TR_TOP - .62, TR_Z], [0, TR_TOP, TR_Z], .22, '#8a8f8b')
  steel.oval([0, TR_TOP, TR_Z], [.232, .035, .232], '#7d827e')
  steel.oval([0, TR_TOP - .62, TR_Z], [.222, .03, .222], '#6d716d')
  for (const k of [0, 1, 2]) steel.oval([0, TR_TOP - .14 - k * .2, TR_Z], [.226, .012, .226], '#7f847f')
  for (const s of [-1, 1]) {
    for (let k = 0; k < 3; k++) steel.oval([s * .08, TR_TOP + .03 + k * .03, TR_Z], [.03 - k * .005, .012, .03 - k * .005], porcelain)
  }
  // 錆と、銘板
  for (let i = 0; i < 5; i++) { const a = r() * 2.6 - 1.3; steel.oval([Math.sin(a) * .222, TR_TOP - .1 - r() * .45, TR_Z + Math.cos(a) * .222], [.025, .04 + r() * .05, .012], '#4f3a2c') }
  steel.block([0, TR_TOP - .3, TR_Z + .224], [.1, .07, .004], '#a7a59c')
  // 低圧ブッシング（x+ の側面）と低圧ラックへの引出線
  for (const [k, y] of LV_Y.entries()) {
    const by = TR_TOP - .2 - k * .12
    steel.oval([.225, by, TR_Z], [.025, .02, .02], '#2a2a2a')
    wires.curve([[.24, by, TR_Z], [.3, by - .05, TR_Z - .15], [.3, (by + y) / 2, .05], [.2, y, -.2], [.04, y, LV_RACK_Z - .01]], .006, dark)
  }
  // 低圧ラック（-z 面、次の柱の側）。縦の金具に糸巻き碍子を 3 段
  steel.block([0, (LV_Y[0] + LV_Y[2]) / 2, -radiusAt(6.05) - .03], [.05, .58, .02], galv)
  for (const y of LV_Y) {
    steel.line([0, y, -radiusAt(y) - .03], [0, y, LV_RACK_Z - .02], .008, galv)
    steel.oval([0, y, LV_RACK_Z - .03], [.038, .042, .038], porcelain)
  }
  // 防犯灯への引下線（ラックの中段・下段 = 片側の電圧線と中性線）。柱の面に沿って下ろし、
  // 灯具の口出し線と柱の脇でテープ巻きの接続をして、雨水が伝わらないよう一度たるませてから灯具の下へ入れる
  const surf = (y: number, deg: number, off = .007): V => {
    const t = deg * Math.PI / 180, rr = radiusAt(y) + off
    return [Math.cos(t) * rr, y, Math.sin(t) * rr]
  }
  const exitA = securityLightPoint(LAMP_ORIGIN, .006, -.054, -.011)
  const exitB = securityLightPoint(LAMP_ORIGIN, .006, -.054, .011)
  const smooth = (pts: V[], n: number) => new CatmullRomCurve3(pts.map(p => new Vector3(...p)), false, 'centripetal').getPoints(n).map(p => p.toArray() as V)
  const drop = (y0: number, zs: number, deg: number, exit: V) => {
    wires.curve(smooth([
      [zs * .03, y0, LV_RACK_Z - .03], [zs * .03 + .02, y0 - .1, -.18], surf(y0 - .24, deg - 8), surf(5.75, deg), surf(5.62, deg + 6),
      surf(5.5, deg + 18), surf(5.4, deg + 30, .01), surf(5.3, deg + 38, .016),
      [exit[0] - .045, 5.21, exit[2] * 1.5], [exit[0] - .028, 5.19, exit[2] * 1.3],
      [exit[0] - .006, 5.195, exit[2]], exit,
    ], 34), .005, dark)
  }
  drop(LV_Y[1], 1, -52, exitA)
  drop(LV_Y[2], -1, -40, exitB)
  // テープ巻きの接続部（黒いビニルテープのふくらみ）
  housing.oval(surf(5.46, -28, .014), [.011, .034, .011], '#1b1b1a')
  housing.oval(surf(5.44, -16, .014), [.011, .032, .011], '#1b1b1a')

  // コンクリート柱用の取付バンド（溶融亜鉛めっき、板幅 30 mm）と角度固定の金具
  const bandY = LAMP_BAND_Y
  const rb = radiusAt(bandY) + .004
  // 帯そのものは StreetLamp で円筒として描く（LAMP_BAND_Y）
  // 締め付けの耳（裏側に 2 枚）とボルト・ナット
  for (const s of [-1, 1]) steel.block([-rb - .012, bandY, s * .021], [.026, .03, .004], galv)
  steel.line([-rb - .016, bandY, -.036], [-rb - .016, bandY, .036], .005, '#6f6f6a')
  for (const s of [-1, 1]) steel.block([-rb - .016, bandY, s * .028], [.014, .014, .008], '#6f6f6a')
  // 取付金具：バンドから灯具の取付部（幅 48 × 高 27 mm の受け口）へ差し込む角材
  const ox = LAMP_ORIGIN.x
  steel.block([(rb + ox + .02) / 2, bandY + .004, 0], [ox + .02 - rb, .036, .044], galv)
  steel.block([rb + .004, bandY, 0], [.008, .06, .05], galv)
  // 受け口の固定ねじ（両側）
  for (const s of [-1, 1]) steel.oval([ox + .006, bandY + .006, s * .026], [.007, .007, .004], '#8f918c', [0, 0, 0])

  // 防犯灯の灯具本体（形状は securityLight.ts）
  const fixture = securityLightGeometry(LAMP_ORIGIN)

  // 変圧器の接地線（B 種接地）。柱の面に沿わせて下ろし、1 m おきのステンレスバンドで留める。
  // 地上 2.5 m から下は灰色の樹脂の保護カバー（半割りのモール）に入れて地面へ
  // 道と反対の、柱の裏側（-x 寄り）に下ろす
  const ga = 2.75
  const gx = Math.cos(ga), gz = Math.sin(ga)
  const run: V[] = []
  for (let y = 5.78; y >= 2.5; y -= .2) run.push([gx * (radiusAt(y) + .006), y, gz * (radiusAt(y) + .006)])
  wires.curve(run, .004, dark)
  wires.curve([[-.05, TR_TOP - .62, TR_Z - .1], [-.06, 5.8, TR_Z - .18], [gx * (radiusAt(5.78) + .006), 5.78, gz * (radiusAt(5.78) + .006)]], .004, dark)
  for (let y = 5.0; y >= .3; y -= 1.0) bands.push(y)
  const moulding: V[] = []
  for (let y = 2.55; y >= -.05; y -= .25) moulding.push([gx * (radiusAt(y) + .002), y, gz * (radiusAt(y) + .002)])
  housing.curve(moulding, .018, '#6f716c')
  for (const y of [2.55, -.04]) housing.oval([gx * (radiusAt(y) + .008), y, gz * (radiusAt(y) + .008)], [.017, .008, .017], '#7a7c77')

  return {
    pole,
    cap,
    sockets,
    bands,
    steel: steel.finish(),
    housing: housing.finish(),
    wires: wires.finish(),
    fixture,
  }
}

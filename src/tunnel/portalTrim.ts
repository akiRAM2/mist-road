import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Matrix4,
  Vector3,
} from 'three'
import {
  PORTAL_NAME_Y,
  S_PORTAL,
  TUNNEL_HALF,
  WALL_TOP,
  frameAt,
  noise2,
  rng,
  smoothstep,
} from '../shared/constants'

type Vec3 = [number, number, number]

/**
 * 坑門（沼尻隧道）の石造アーチ環・要石・起拱帯石・側壁隅石・銘板額縁・外側ピラスターを
 * 実物の明治〜昭和前期の切石積み隧道（シャープな小叩き面取り額縁＋硬い手割り割肌＋モルタル目地芯＋多段帯石）
 * の施工に忠実なポリゴンジオメトリとして構築する。
 */
class StoneMeshBuilder {
  private pos: number[] = []
  private col: number[] = []
  private uv: number[] = []
  private idx: number[] = []
  private basis: Matrix4
  private tmp = new Vector3()
  private c = new Color()

  constructor() {
    const f = frameAt(S_PORTAL)
    // X=右, Y=上, Z=来た道方向（手前が正。坑門面壁の見付けが z=1.20）
    this.basis = new Matrix4().makeBasis(
      new Vector3(f.rx, 0, f.rz),
      new Vector3(0, 1, 0),
      new Vector3(-f.tx, 0, -f.tz),
    )
    this.basis.setPosition(f.x, 0, f.z)
  }

  private pushVertex(
    lx: number,
    ly: number,
    lz: number,
    u: number,
    v: number,
    r: number,
    g: number,
    b: number,
  ) {
    this.tmp.set(lx, ly, lz).applyMatrix4(this.basis)
    this.pos.push(this.tmp.x, this.tmp.y, this.tmp.z)
    this.uv.push(u, v)
    this.col.push(r, g, b)
    return this.pos.length / 3 - 1
  }

  /**
   * 6面体マップ map(u, v, w)（u,v,w ∈ [-1, 1]）から、
   * シャープな45°小叩き面取り額縁＋硬く角張った手割り割肌＋角の風化欠けを持つ
   * 本格切石ポリゴンブロックを1石分生成する。
   *
   * 面の境界ごとに頂点を分離（ハードエッジ）し、丸い枕のような膨らみを避けて硬い石の稜線を出す。
   */
  addCarvedStone(opts: {
    map: (u: number, v: number, w: number) => Vec3
    su: number
    sv: number
    sw: number
    baseColor: string
    seed: number
    /** 割肌の段差・凹凸振幅 [m]（控えめ・硬め） */
    relief: number
    /** 額縁ベベルのパラメータ幅 (u, v 空間) */
    bevelU: number
    bevelV: number
    /** 額縁の面取り奥行き [m] */
    bevelDepth?: number
    /** 角欠けの強さ (0..1) */
    chip?: number
    /** 石の凹凸粗さスケール */
    rough?: number
    /** 背面(w=-1)を省略するか */
    skipBack?: boolean
    uvScale?: number
  }) {
    const {
      map,
      su,
      sv,
      sw,
      baseColor,
      seed,
      relief,
      bevelU,
      bevelV,
      bevelDepth = 0.022,
      chip = 0.45,
      rough = 1.0,
      skipBack = true,
      uvScale = 0.72,
    } = opts

    const base = this.c.set(baseColor).clone()
    const chipCornerU = Math.sin(seed * 19.7) > 0 ? 1 : -1
    const chipCornerV = Math.cos(seed * 31.3) > 0 ? 1 : -1
    const chipHas = Math.abs(Math.sin(seed * 7.3)) < chip
    const chipSize = 0.24 + 0.16 * Math.abs(Math.cos(seed * 13.1))

    // u, v グリッドを「外周1ステップがちょうど額縁面取り幅」になる非等間隔配列にする
    const makeStops = (n: number, bev: number) => {
      const b = Math.min(0.28, Math.max(0.06, bev))
      const arr: number[] = [-1, -1 + b]
      const inner = Math.max(1, n - 2)
      for (let i = 1; i < inner; i++) {
        arr.push(-1 + b + (2 * (1 - b) * i) / inner)
      }
      arr.push(1 - b, 1)
      return arr
    }
    const uStops = makeStops(su, bevelU)
    const vStops = makeStops(sv, bevelV)
    const wStops: number[] = []
    for (let i = 0; i <= sw; i++) wStops.push(-1 + (2 * i) / sw)

    // 石面の位置とAOを評価
    const evalPoint = (u: number, v: number, w: number, face: 'front' | 'side'): [number, number, number, number] => {
      const eu = 1 - Math.abs(u)
      const ev = 1 - Math.abs(v)
      // 額縁ベベルの段（0=最外周エッジ, 1=額縁内側・石面）
      const rimU = Math.min(1, eu / Math.max(0.001, bevelU))
      const rimV = Math.min(1, ev / Math.max(0.001, bevelV))
      const rim = Math.min(rimU, rimV)

      const isFrontEdge = w > 0.99
      const [bx, by, bz] = map(u, v, w)

      // 面取り（最外周エッジだけ bevelDepth 分だけ奥へシャープに落とす。内側はフラット）
      let zOff = isFrontEdge ? -(1 - rim) * bevelDepth : 0

      // 手割り割肌（額縁の内側だけ、丸いドームではなく硬く不規則な割り面＋微細ノミ跡）
      const inner = smoothstep(0.65, 1.0, rim)
      const nx = bx * 5.4 + seed * 11.7
      const ny = by * 5.4 + seed * 5.3
      const n1 = noise2(nx, ny)
      const n2 = noise2(nx * 2.4 + 7.1, ny * 2.4 - 3.9)
      // 割肌の硬い稜線（三角波的な段差）
      const ridge = 1 - 2 * Math.abs(noise2(nx * 1.45 - 3.2, ny * 1.45 + 6.4))
      const chisel = noise2(bx * 18.0 + seed * 2.3, by * 18.0 - seed * 4.1) * 0.0045

      if (isFrontEdge) {
        // 中央はほぼフラットな切石面に、手割りの硬い凹凸（+relief）を刻む
        const fractured = (0.45 * n1 + 0.30 * n2 + 0.35 * ridge) * rough
        zOff += inner * (relief * 0.45 + relief * 0.65 * fractured) + chisel * (0.35 + 0.65 * inner)
      }

      // 角の風化欠け（手前側の特定コーナーが斜めに欠けている）
      let chipAO = 1
      if (chipHas && w > 0.35) {
        const dc = Math.hypot((u - chipCornerU) * 0.85, (v - chipCornerV) * 0.85, (w - 1) * 0.8)
        const cm = 1 - smoothstep(chipSize * 0.2, chipSize, dc)
        if (cm > 0) {
          zOff -= cm * 0.036
          chipAO = 1 - cm * 0.22
        }
      }

      // 側面にもごくわずかな石肌ゆらぎ
      const sideJitter = face === 'side' ? 0.004 * rough * n1 : 0
      const x = bx + sideJitter * (Math.abs(u) > 0.99 ? Math.sign(u) : 0)
      const y = by + sideJitter * (Math.abs(v) > 0.99 ? Math.sign(v) : 0)
      const z = bz + zOff

      // AO：目地奥・面取りの縁だけ控えめに引き締め、石面自体は後ろの壁と同じ明るさを保つ
      const depthAO = 0.66 + 0.34 * smoothstep(-0.35, 0.9, w)
      const edgeAO = isFrontEdge ? 0.82 + 0.18 * rim : 0.78
      const fracAO = isFrontEdge ? 0.94 + 0.10 * (0.5 * n1 + 0.5 * ridge) * inner : 0.95
      const ao = depthAO * edgeAO * fracAO * chipAO
      return [x, y, z, ao]
    }

    const pushGrid = (
      xs: number[],
      ys: number[],
      sample: (a: number, b: number) => [number, number, number],
      face: 'front' | 'side',
      uvMode: 'xy' | 'zy' | 'xz',
      flip: boolean,
      isTopFace = false,
    ) => {
      const nu = xs.length - 1
      const nv = ys.length - 1
      const cols = nu + 1
      const baseIdx = this.pos.length / 3
      for (let j = 0; j <= nv; j++) {
        for (let i = 0; i <= nu; i++) {
          const [u, v, w] = sample(xs[i], ys[j])
          const [x, y, z, ao] = evalPoint(u, v, w, face)
          // 下部の湿気と上向き面の苔・雨だれ筋
          const damp = 1 - smoothstep(0.05, 1.15, y)
          const streak = 0.9 + 0.16 * noise2(x * 3.1, y * 0.42)
          const mossN = smoothstep(0.32, 0.82, noise2(x * 1.5 + 2.3, y * 1.5 - 1.1) * 0.5 + 0.5)
          const moss = (isTopFace ? 0.42 : 0.10) * mossN * smoothstep(0.25, 3.5, y)

          let r = base.r * ao * streak
          let g = base.g * ao * streak
          let b = base.b * ao * streak
          r *= 1 - damp * 0.30
          g *= 1 - damp * 0.27
          b *= 1 - damp * 0.32
          r = r * (1 - moss) + 0.18 * ao * moss
          g = g * (1 - moss) + 0.23 * ao * moss
          b = b * (1 - moss) + 0.12 * ao * moss

          const tu = uvMode === 'xy' ? x * uvScale : uvMode === 'zy' ? z * uvScale : x * uvScale
          const tv = uvMode === 'xy' ? y * uvScale : uvMode === 'zy' ? y * uvScale : z * uvScale
          this.pushVertex(x, y, z, tu, tv, r, g, b)
        }
      }
      for (let j = 0; j < nv; j++) {
        for (let i = 0; i < nu; i++) {
          const a = baseIdx + j * cols + i
          const b = a + 1
          const c = a + cols
          const d = c + 1
          if (flip) this.idx.push(a, c, b, b, c, d)
          else this.idx.push(a, b, c, b, d, c)
        }
      }
    }

    // 前面（額縁＋割肌）: w = +1
    pushGrid(uStops, vStops, (u, v) => [u, v, 1], 'front', 'xy', false)
    // 背面
    if (!skipBack) {
      pushGrid([-1, 1], [-1, 1], (u, v) => [u, v, -1], 'side', 'xy', true)
    }
    // 左側面 (u = -1)
    pushGrid(wStops, vStops, (w, v) => [-1, v, w], 'side', 'zy', false)
    // 右側面 (u = +1)
    pushGrid(wStops, vStops, (w, v) => [1, v, w], 'side', 'zy', true)
    // 下面 (v = -1): (+X) × (+Z) = -Y（下向き外向き）
    pushGrid(uStops, wStops, (u, w) => [u, -1, w], 'side', 'xz', false)
    // 上面 (v = +1): flip で +Y（上向き外向き）
    pushGrid(uStops, wStops, (u, w) => [u, 1, w], 'side', 'xz', true, true)
  }

  /** 軸に沿った切石ブロック */
  addBoxStone(
    cx: number,
    cy: number,
    z0: number,
    z1: number,
    w: number,
    h: number,
    color: string,
    seed: number,
    opts?: {
      su?: number
      sv?: number
      sw?: number
      relief?: number
      bevel?: number
      bevelDepth?: number
      chip?: number
      rough?: number
    },
  ) {
    const hw = w * 0.5
    const hh = h * 0.5
    const bev = opts?.bevel ?? 0.032
    this.addCarvedStone({
      map: (u, v, wt) => [cx + u * hw, cy + v * hh, z0 + ((wt + 1) * 0.5) * (z1 - z0)],
      su: opts?.su ?? 6,
      sv: opts?.sv ?? 5,
      sw: opts?.sw ?? 2,
      baseColor: color,
      seed,
      relief: opts?.relief ?? 0.018,
      bevelU: Math.min(0.28, bev / hw),
      bevelV: Math.min(0.28, bev / hh),
      bevelDepth: opts?.bevelDepth ?? 0.02,
      chip: opts?.chip ?? 0.45,
      rough: opts?.rough ?? 1.0,
    })
  }

  /**
   * 断面プロファイルを持つ多段モールディング石（起拱帯石・基壇・柱頭・銘板笠石用）。
   * 各段の面を頂点分離してシャープな稜線を出し、左右側面にもプロファイルが回り込む。
   */
  addMoldedCourse(opts: {
    x0: number
    x1: number
    zBack: number
    /** 下から上への [y, zFront, sideExpand] 断面プロファイル */
    profile: [number, number, number][]
    color: string
    seed: number
    segX?: number
  }) {
    const { x0, x1, zBack, profile, color, seed, segX = 8 } = opts
    const base = this.c.set(color).clone()
    const rows = profile.length
    const uvScale = 0.72
    const maxZ = Math.max(...profile.map(p => p[1]))

    // 1 セグメント（左側面・正面・右側面を分離して角の法線をハードエッジにする）
    const addQuadStrip = (
      p0: [number, number, number],
      p1: [number, number, number],
      pts: (p: [number, number, number]) => [number, number][],
      uvAxis: 'x' | 'z',
    ) => {
      const aPts = pts(p0)
      const bPts = pts(p1)
      const n = aPts.length
      const isUp = p1[1] < p0[1] - 0.005
      const baseIdx = this.pos.length / 3
      for (const [rowPts, p] of [[aPts, p0], [bPts, p1]] as const) {
        const y = p[0]
        const recess = (maxZ - p[1]) / Math.max(0.05, maxZ - zBack)
        const aoBase = 0.76 + 0.24 * (1 - recess)
        for (let i = 0; i < n; i++) {
          const [x, z0] = rowPts[i]
          const jitter = noise2(x * 6.5 + seed * 3.1, y * 7.2 - seed * 1.9)
          const z = z0 + (z0 > zBack + 0.01 ? 0.004 * jitter : 0)
          const ao = aoBase * (0.94 + 0.08 * jitter)
          const damp = 1 - smoothstep(0.05, 1.1, y)
          const moss = (isUp ? 0.36 : 0.07) * smoothstep(0.25, 0.82, noise2(x * 1.6, z * 1.6) * 0.5 + 0.5)
          const r = base.r * ao * (1 - damp * 0.28) * (1 - moss) + 0.18 * ao * moss
          const g = base.g * ao * (1 - damp * 0.25) * (1 - moss) + 0.23 * ao * moss
          const b = base.b * ao * (1 - damp * 0.30) * (1 - moss) + 0.12 * ao * moss
          const u = (uvAxis === 'x' ? x : z) * uvScale
          const v = (isUp ? z : y) * uvScale
          this.pushVertex(x, y, z, u, v, r, g, b)
        }
      }
      for (let i = 0; i < n - 1; i++) {
        const a = baseIdx + i
        const b = a + 1
        const c = a + n
        const d = c + 1
        this.idx.push(a, b, c, b, d, c)
      }
    }

    for (let pi = 0; pi < rows - 1; pi++) {
      const p0 = profile[pi]
      const p1 = profile[pi + 1]
      // 左側面 (左奥 → 左前)
      addQuadStrip(p0, p1, p => [[x0 - p[2], zBack], [x0 - p[2], p[1]]], 'z')
      // 正面 (左前 → 右前、segX 分割)
      addQuadStrip(p0, p1, p => {
        const lx0 = x0 - p[2], lx1 = x1 + p[2]
        const arr: [number, number][] = []
        for (let i = 0; i <= segX; i++) arr.push([lx0 + ((lx1 - lx0) * i) / segX, p[1]])
        return arr
      }, 'x')
      // 右側面 (右前 → 右奥)
      addQuadStrip(p0, p1, p => [[x1 + p[2], p[1]], [x1 + p[2], zBack]], 'z')
    }

    // 上面・下面キャップ
    const addCap = (pIdx: number, flip: boolean) => {
      const [y, zF, exp] = profile[pIdx]
      const lx0 = x0 - exp
      const lx1 = x1 + exp
      const baseIdx = this.pos.length / 3
      const pts: [number, number][] = [[lx0, zBack], [lx1, zBack], [lx0, zF], [lx1, zF]]
      const ao = flip ? 0.66 : 0.90
      const moss = flip ? 0 : 0.30
      for (const [x, z] of pts) {
        const r = base.r * ao * (1 - moss) + 0.18 * ao * moss
        const g = base.g * ao * (1 - moss) + 0.23 * ao * moss
        const b = base.b * ao * (1 - moss) + 0.12 * ao * moss
        this.pushVertex(x, y, z, x * uvScale, z * uvScale, r, g, b)
      }
      if (flip) this.idx.push(baseIdx, baseIdx + 1, baseIdx + 2, baseIdx + 1, baseIdx + 3, baseIdx + 2)
      else this.idx.push(baseIdx, baseIdx + 2, baseIdx + 1, baseIdx + 1, baseIdx + 2, baseIdx + 3)
    }
    addCap(0, true)
    addCap(rows - 1, false)
  }

  /** アーチ巻立ての1石（内弧＝腹面ソフィットが見える本物の石造アーチブロック） */
  addVaultStone(opts: {
    aStart: number
    aEnd: number
    rIn: number
    rOut: number
    z0: number
    z1: number
    color: string
    seed: number
    su?: number
    sw?: number
    bevelA?: number
    bevelZ?: number
  }) {
    const {
      aStart,
      aEnd,
      rIn,
      rOut,
      z0,
      z1,
      color,
      seed,
      su = 5,
      sw = 5,
      bevelA = 0.14,
      bevelZ = 0.14,
    } = opts
    const base = this.c.set(color).clone()
    const bevDepth = 0.014
    const makeStops = (n: number, b: number) => {
      const arr = [-1, -1 + b]
      const inner = Math.max(1, n - 2)
      for (let i = 1; i < inner; i++) arr.push(-1 + b + (2 * (1 - b) * i) / inner)
      arr.push(1 - b, 1)
      return arr
    }
    const uStops = makeStops(su, bevelA)
    const wStops = makeStops(sw, bevelZ)
    const aMid = (aStart + aEnd) * 0.5
    const aHalf = (aEnd - aStart) * 0.5
    const zMid = (z0 + z1) * 0.5
    const zHalf = (z1 - z0) * 0.5
    const uvScale = 0.72

    // 内弧腹面 (v = -1, トンネル内側を向く面)
    const evalSoffit = (u: number, w: number): [number, number, number, number] => {
      const eu = 1 - Math.abs(u)
      const ew = 1 - Math.abs(w)
      const rim = Math.min(Math.min(1, eu / bevelA), Math.min(1, ew / bevelZ))
      const ang = aMid - u * aHalf
      const z = zMid + w * zHalf
      const n1 = noise2(ang * 9.5 + seed * 7.1, z * 5.2 - seed * 3.3)
      const n2 = noise2(ang * 21.0 - seed, z * 12.0 + seed * 2.1)
      const inner = smoothstep(0.55, 1.0, rim)
      // 面取りは半径方向外側（+r）へ引き込み、中央の石肌はわずかに不規則なノミ跡凹凸
      const rOff = (1 - rim) * bevDepth - inner * (0.006 + 0.008 * (0.6 * n1 + 0.4 * n2))
      const rad = rIn + rOff
      const x = rad * Math.cos(ang)
      const y = WALL_TOP + rad * Math.sin(ang)
      // 目地溝と石の陰影AO＋奥へ行くほど少し湿って暗い
      const dampZ = 1 - smoothstep(0.0, 0.55, z)
      const ao = (0.76 + 0.24 * rim) * (0.92 + 0.1 * n1) * (1 - dampZ * 0.16)
      return [x, y, z, ao]
    }

    // 腹面メッシュ（法線が中心＝内側を向くように巻き順を合わせる）
    // u増加で時計回り（接線 +t）、w増加で +Z。(+t) × (+Z) = 外向き半径(+r) → flip=true で内向き(-r)
    const cols = uStops.length
    const rows = wStops.length
    const baseIdx = this.pos.length / 3
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const u = uStops[i], w = wStops[j]
        const [x, y, z, ao] = evalSoffit(u, w)
        const ang = aMid - u * aHalf
        const mossN = smoothstep(0.38, 0.85, noise2(ang * 3.2 + 1.5, z * 2.4 - 0.7) * 0.5 + 0.5)
        const moss = 0.12 * mossN * smoothstep(0.15, 1.05, z)
        const r = base.r * ao * (1 - moss) + 0.16 * ao * moss
        const g = base.g * ao * (1 - moss) + 0.22 * ao * moss
        const b = base.b * ao * (1 - moss) + 0.11 * ao * moss
        this.pushVertex(x, y, z, (ang * rIn) * uvScale, z * uvScale, r, g, b)
      }
    }
    // 腹面メッシュ：u増加で時計回り（頂上で+X）、w増加で+Z。(+X)×(+Z)=-Y（内向き！）なので (a,b,c) が内向き
    for (let j = 0; j < rows - 1; j++) {
      for (let i = 0; i < cols - 1; i++) {
        const a = baseIdx + j * cols + i
        const b = a + 1
        const c = a + cols
        const d = c + 1
        this.idx.push(a, b, c, b, d, c)
      }
    }

    // 前後端面（目地溝の厚み：w = -1 と w = +1、rIn+bevDepth → rOut へ立ち上げる）
    const addRimFace = (wSide: -1 | 1) => {
      const z = zMid + wSide * zHalf
      const idx0 = this.pos.length / 3
      const ao = 0.62
      for (let i = 0; i < cols; i++) {
        const ang = aMid - uStops[i] * aHalf
        const ca = Math.cos(ang), sa = Math.sin(ang)
        const r0 = rIn + bevDepth
        this.pushVertex(r0 * ca, WALL_TOP + r0 * sa, z, (ang * r0) * uvScale, r0 * uvScale, base.r * ao, base.g * ao, base.b * ao)
        this.pushVertex(rOut * ca, WALL_TOP + rOut * sa, z, (ang * rOut) * uvScale, rOut * uvScale, base.r * ao, base.g * ao, base.b * ao)
      }
      for (let i = 0; i < cols - 1; i++) {
        const a = idx0 + i * 2
        if (wSide > 0) this.idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3)
        else this.idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
      }
    }
    addRimFace(-1)
    addRimFace(1)
  }

  /** 側壁内面の切石ブロック（トンネル内側を向いた面取り＋割肌付き切石） */
  addInnerWallStone(opts: {
    side: -1 | 1
    y0: number
    y1: number
    z0: number
    z1: number
    xFace: number
    color: string
    seed: number
  }) {
    const { side, y0, y1, z0, z1, xFace, color, seed } = opts
    const base = this.c.set(color).clone()
    const bevY = 0.14, bevZ = 0.14, bevDepth = 0.014
    const makeStops = (n: number, b: number) => {
      const arr = [-1, -1 + b]
      const inner = Math.max(1, n - 2)
      for (let i = 1; i < inner; i++) arr.push(-1 + b + (2 * (1 - b) * i) / inner)
      arr.push(1 - b, 1)
      return arr
    }
    const zStops = makeStops(5, bevZ)
    const yStops = makeStops(4, bevY)
    const zMid = (z0 + z1) * 0.5, zHalf = (z1 - z0) * 0.5
    const yMid = (y0 + y1) * 0.5, yHalf = (y1 - y0) * 0.5
    const uvScale = 0.72

    const cols = zStops.length, rows = yStops.length
    const baseIdx = this.pos.length / 3
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const wz = zStops[i], wy = yStops[j]
        const rim = Math.min(Math.min(1, (1 - Math.abs(wz)) / bevZ), Math.min(1, (1 - Math.abs(wy)) / bevY))
        const z = zMid + wz * zHalf
        const y = yMid + wy * yHalf
        const n1 = noise2(z * 5.2 + seed * 4.3, y * 5.2 - seed * 2.7)
        const n2 = noise2(z * 13.0 - seed, y * 13.0 + seed)
        const inner = smoothstep(0.55, 1.0, rim)
        // 内向き（-side 方向）への割肌凹凸と、面取りの外側引き込み
        const x = xFace + side * ((1 - rim) * bevDepth - inner * (0.005 + 0.008 * (0.6 * n1 + 0.4 * n2)))
        const damp = 1 - smoothstep(0.1, 1.15, y)
        const ao = (0.76 + 0.24 * rim) * (0.92 + 0.1 * n1) * (1 - damp * 0.28)
        this.pushVertex(x, y, z, z * uvScale, y * uvScale, base.r * ao, base.g * ao, base.b * ao)
      }
    }
    for (let j = 0; j < rows - 1; j++) {
      for (let i = 0; i < cols - 1; i++) {
        const a = baseIdx + j * cols + i
        const b = a + 1
        const c = a + cols
        const d = c + 1
        // side=+1(右壁)は法線 -X（(+Z)×(+Y)=-X なので flip=false）、side=-1(左壁)は法線 +X（flip=true）
        if (side > 0) this.idx.push(a, b, c, b, d, c)
        else this.idx.push(a, c, b, b, c, d)
      }
    }
  }

  /** アーチ目地奥の暗いモルタル芯（石同士の隙間からの光漏れを防ぐ） */
  addArchMortarCore(rIn: number, rOut: number, z0: number, z1: number, segs: number) {
    const base = this.c.set('#3d3c36').clone()
    const baseIdx = this.pos.length / 3
    for (let i = 0; i <= segs; i++) {
      const ang = Math.PI - (Math.PI * i) / segs
      const ca = Math.cos(ang), sa = Math.sin(ang)
      const x0 = rIn * ca, y0 = WALL_TOP + rIn * sa
      const x1 = rOut * ca, y1 = WALL_TOP + rOut * sa
      this.pushVertex(x0, y0, z1, x0 * 0.5, y0 * 0.5, base.r, base.g, base.b)
      this.pushVertex(x1, y1, z1, x1 * 0.5, y1 * 0.5, base.r, base.g, base.b)
    }
    for (let i = 0; i < segs; i++) {
      const a = baseIdx + i * 2
      this.idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3)
    }
    // 内弧の厚み
    const inIdx = this.pos.length / 3
    for (let i = 0; i <= segs; i++) {
      const ang = Math.PI - (Math.PI * i) / segs
      const x = rIn * Math.cos(ang), y = WALL_TOP + rIn * Math.sin(ang)
      this.pushVertex(x, y, z0, z0 * 0.5, y * 0.5, base.r * 0.85, base.g * 0.85, base.b * 0.85)
      this.pushVertex(x, y, z1, z1 * 0.5, y * 0.5, base.r * 0.85, base.g * 0.85, base.b * 0.85)
    }
    for (let i = 0; i < segs; i++) {
      const a = inIdx + i * 2
      // (+X)×(+Z)=-Y（内向き）なので (a, a+2, a+1) が内向き
      this.idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3)
    }
  }

  finish() {
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3))
    g.setAttribute('color', new Float32BufferAttribute(this.col, 3))
    g.setAttribute('uv', new Float32BufferAttribute(this.uv, 2))
    g.setIndex(this.idx)
    g.computeVertexNormals()
    g.computeBoundingSphere()
    return g
  }
}

/** 坑門の切石アーチ環・要石・起拱帯石・側壁隅石・銘板額縁・外側ピラスターを生成 */
export function buildPortalStoneTrim(): BufferGeometry {
  const b = new StoneMeshBuilder()
  const r = rng(841)
  // 後ろの切石積み壁（mats.portal）と完全に同じ石材ファミリーに馴染む明度・色味
  const palette = ['#cac6b8', '#bebaa9', '#b1aea0', '#d3cec1', '#b8b4a6']
  const pickStone = () => palette[Math.floor(r() * palette.length)]

  // -------------------------------------------------------------------------
  // 1. アーチ環の迫石（ヴーソワール 15 個）＋ 中央の大型要石（キーストーン）
  //    ＋ 坑門厚み（z = 0.0 .. 1.20）を貫通する本物の切石アーチ巻立て 3 リング（破り目地）
  //    ＋ 本坑コンクリート覆工（z = 0.0）との構造打ち継ぎ目地
  // -------------------------------------------------------------------------
  const N = 15
  const archRIn = TUNNEL_HALF - 0.010
  const jointRad = 0.0065 // 実物の目地幅（約 15 mm）
  const zRing1Back = 0.80 // 見付け迫石の奥行き（手前 49 cm が 1 石として奥へ貫通）

  // 目地の奥を埋める暗いモルタル芯（前面目地〜坑門奥 z=0.0 まで連続）
  b.addArchMortarCore(archRIn + 0.016, TUNNEL_HALF + 0.42, -0.02, 1.255, 36)

  for (let i = 0; i < N; i++) {
    const isKey = i === 7
    const aStart = (i * Math.PI) / N + (isKey ? jointRad * 0.5 : jointRad)
    const aEnd = ((i + 1) * Math.PI) / N - (isKey ? jointRad * 0.5 : jointRad)
    const rIn = isKey ? archRIn - 0.036 : archRIn
    // 長短交互の切石迫石（要石は銘板額縁の下まで堂々と立ち上がる）
    const rOut = isKey ? TUNNEL_HALF + 0.59 : TUNNEL_HALF + (i % 2 === 0 ? 0.43 : 0.54)
    // 面壁 z=1.20 から気品ある 9cm 張り出し（要石は 15.5cm）
    const zFront = isKey ? 1.355 : 1.29 + (r() - 0.5) * 0.018
    const stoneCol = isKey ? '#d2cdc0' : pickStone()

    b.addCarvedStone({
      map: (u, v, w) => {
        const tA = (u + 1) * 0.5
        const tR = (v + 1) * 0.5
        const tZ = (w + 1) * 0.5
        const spread = isKey ? 1 + tR * 0.13 : 1
        const aMid = (aStart + aEnd) * 0.5
        const aHalf = (aEnd - aStart) * 0.5 * spread
        // u 増加で時計回り（左→右）にし、(+u)×(+v)=+Z（手前外向き）を維持
        const ang = aMid - (tA * 2 - 1) * aHalf
        const rad = rIn + (rOut - rIn) * tR
        return [rad * Math.cos(ang), WALL_TOP + rad * Math.sin(ang), zRing1Back + (zFront - zRing1Back) * tZ]
      },
      su: isKey ? 9 : 7,
      sv: isKey ? 9 : 7,
      sw: 3,
      baseColor: stoneCol,
      seed: 100 + i * 17.3,
      relief: isKey ? 0.036 : 0.026,
      bevelU: isKey ? 0.14 : 0.16,
      bevelV: isKey ? 0.12 : 0.14,
      bevelDepth: isKey ? 0.028 : 0.022,
      chip: isKey ? 0.3 : 0.55,
      rough: 1.15,
    })
  }

  // 第 2・第 3 巻立てリング（坑門の厚み z=0.0..0.785 を構成する本物の切石アーチ腹面・破り目地）
  const vaultRings: [number, number, number][] = [
    [0.405, 0.786, 0.5], // 第 2 リング：半石ずらし（破り目地）
    [0.015, 0.391, 0.0], // 第 3 リング：本坑コンクリート覆工との接合リング
  ]
  for (const [ringIdx, [rz0, rz1, phase]] of vaultRings.entries()) {
    const step = Math.PI / N
    const count = phase > 0 ? N + 1 : N
    for (let i = 0; i < count; i++) {
      const rawA0 = (i - phase) * step
      const rawA1 = (i + 1 - phase) * step
      const a0 = Math.max(0.004, rawA0 + jointRad)
      const a1 = Math.min(Math.PI - 0.004, rawA1 - jointRad)
      if (a1 - a0 < 0.03) continue
      b.addVaultStone({
        aStart: a0,
        aEnd: a1,
        rIn: archRIn + (r() - 0.5) * 0.008,
        rOut: TUNNEL_HALF + 0.12,
        z0: rz0,
        z1: rz1,
        color: pickStone(),
        seed: 220 + ringIdx * 40 + i * 11.3,
      })
    }
  }

  // 本坑コンクリート覆工（z = 0.0 / s = S_PORTAL）との構造打ち継ぎ目地（暗い目地溝＋止水目地）
  b.addArchMortarCore(TUNNEL_HALF + 0.002, TUNNEL_HALF + 0.09, -0.04, 0.018, 36)

  // -------------------------------------------------------------------------
  // 2. 左右の起拱帯石（インポスト：シャープな多段モールディング）と
  //    側壁ピラスター（基壇石 ＋ 隅石交互積み 5 段 ＋ モルタル目地芯）
  // -------------------------------------------------------------------------
  for (const side of [-1, 1] as const) {
    // 2a. 起拱帯石（WALL_TOP = 2.05 付近）
    const impIn = TUNNEL_HALF - 0.018
    const impOut = TUNNEL_HALF + 0.60
    const x0 = side < 0 ? -impOut : impIn
    const x1 = side < 0 ? -impIn : impOut
    b.addMoldedCourse({
      x0,
      x1,
      zBack: 1.05,
      profile: [
        [WALL_TOP - 0.19, 1.29, 0.0],
        [WALL_TOP - 0.16, 1.32, 0.014],
        [WALL_TOP - 0.13, 1.305, 0.008],
        [WALL_TOP - 0.08, 1.365, 0.038],
        [WALL_TOP - 0.02, 1.38, 0.045],
        [WALL_TOP + 0.015, 1.32, 0.015], // 上端水切り斜め勾配
      ],
      color: '#b6b2a4',
      seed: side < 0 ? 310 : 320,
      segX: 7,
    })

    // 2b. 側壁の基壇石（プレインス：地面〜y=0.35）
    const plinthIn = TUNNEL_HALF - 0.012
    const plinthOut = TUNNEL_HALF + 0.58
    const px0 = side < 0 ? -plinthOut : plinthIn
    const px1 = side < 0 ? -plinthIn : plinthOut
    b.addMoldedCourse({
      x0: px0,
      x1: px1,
      zBack: 1.05,
      profile: [
        [-0.22, 1.35, 0.018],
        [0.26, 1.35, 0.018],
        [0.34, 1.295, 0.0], // 水切り斜め面取り
      ],
      color: '#9c998c',
      seed: side < 0 ? 330 : 340,
      segX: 6,
    })

    // 2c. 側壁目地奥のモルタル芯（前面〜坑門奥 z=0.0、起拱線 WALL_TOP まで完全に塞いで隙間からの光漏れを防ぐ）
    const yStart = 0.345
    const yEnd = WALL_TOP - 0.195
    b.addBoxStone(
      side * (TUNNEL_HALF + 0.21),
      (yStart + WALL_TOP + 0.06) * 0.5,
      -0.02,
      1.255,
      0.41,
      WALL_TOP + 0.06 - yStart,
      '#46453e',
      350 + side,
      { su: 2, sv: 2, sw: 1, relief: 0, bevel: 0.005, bevelDepth: 0, chip: 0, rough: 0 },
    )

    // 2d. 側壁の切石積み（隅石交互積み 5 段：手前は奥行き z=0.80..1.29 まで一体の切石）
    const courses = 5
    const stepH = (yEnd - yStart) / courses
    const jointY = 0.014

    for (let i = 0; i < courses; i++) {
      const cy = yStart + (i + 0.5) * stepH
      const h = stepH - jointY
      // 長短交互に壁へ噛み込む隅石（クイーン）
      const w = i % 2 === 0 ? 0.55 : 0.43
      const cx = side * (TUNNEL_HALF - 0.010 + w * 0.5)
      const zFront = 1.29 + (r() - 0.5) * 0.016
      b.addBoxStone(cx, cy, 0.80, zFront, w, h, pickStone(), 400 + (side + 2) * 50 + i * 13, {
        su: 7,
        sv: 6,
        sw: 3,
        relief: 0.026,
        bevel: 0.030,
        bevelDepth: 0.022,
        chip: 0.5,
        rough: 1.15,
      })
      // 坑門開口の側壁内面（奥へ続く切石段積み 2 列：破り目地で本坑覆工 z=0.0 まで連続）
      const splitZ = i % 2 === 0 ? 0.36 : 0.48
      b.addInnerWallStone({
        side,
        y0: cy - h * 0.5,
        y1: cy + h * 0.5,
        z0: splitZ + 0.008,
        z1: 0.786,
        xFace: side * (TUNNEL_HALF - 0.010),
        color: pickStone(),
        seed: 460 + (side + 2) * 30 + i * 7,
      })
      b.addInnerWallStone({
        side,
        y0: cy - h * 0.5,
        y1: cy + h * 0.5,
        z0: 0.014,
        z1: splitZ - 0.008,
        xFace: side * (TUNNEL_HALF - 0.010),
        color: pickStone(),
        seed: 480 + (side + 2) * 30 + i * 7,
      })
    }
    // 起拱帯石のすぐ下の内側面切石（y = yEnd..WALL_TOP, z = 0.014..1.05）
    b.addInnerWallStone({
      side,
      y0: yEnd + 0.006,
      y1: WALL_TOP - 0.008,
      z0: 0.42,
      z1: 1.05,
      xFace: side * (TUNNEL_HALF - 0.010),
      color: '#b6b2a4',
      seed: 491 + side,
    })
    b.addInnerWallStone({
      side,
      y0: yEnd + 0.006,
      y1: WALL_TOP - 0.008,
      z0: 0.014,
      z1: 0.405,
      xFace: side * (TUNNEL_HALF - 0.010),
      color: '#aba798',
      seed: 495 + side,
    })
    // 坑門内の石造歩道縁石（トンネル内縁石 CURB_Y=0.25 と滑らかに連続）
    for (let ci = 0; ci < 3; ci++) {
      const cz0 = 0.015 + ci * 0.405
      const cz1 = cz0 + 0.39
      b.addBoxStone(
        side * (TUNNEL_HALF - 0.135),
        0.06,
        cz0,
        cz1,
        0.29,
        0.38,
        '#959285',
        498 + side * 10 + ci,
        { su: 3, sv: 3, sw: 3, relief: 0.008, bevel: 0.02, bevelDepth: 0.012, chip: 0.25, rough: 0.6 },
      )
    }
  }

  // -------------------------------------------------------------------------
  // 3. 銘板（「沼尻隧道」）の石造額縁
  //    銘板平面は z = 1.425, 幅 2.40, 高さ 0.75, 中心 y = PORTAL_NAME_Y (5.18)
  // -------------------------------------------------------------------------
  const frameW = 2.42
  const frameH = 0.76
  const ny = PORTAL_NAME_Y
  // 銘板の裏受け石（z = 1.15 .. 1.412）
  b.addBoxStone(0, ny, 1.15, 1.412, frameW + 0.06, frameH + 0.06, '#7b776c', 501, {
    su: 3,
    sv: 3,
    sw: 1,
    relief: 0,
    bevel: 0.015,
    bevelDepth: 0.008,
    chip: 0,
    rough: 0.2,
  })
  // 左右の額縁縦石
  for (const side of [-1, 1]) {
    b.addBoxStone(side * (frameW * 0.5 + 0.11), ny, 1.15, 1.485, 0.22, frameH + 0.02, '#aba696', 510 + side, {
      su: 4,
      sv: 6,
      sw: 2,
      relief: 0.012,
      bevel: 0.026,
      bevelDepth: 0.018,
      chip: 0.3,
    })
  }
  // 下枠（台石モールディング）
  b.addMoldedCourse({
    x0: -(frameW * 0.5 + 0.24),
    x1: frameW * 0.5 + 0.24,
    zBack: 1.15,
    profile: [
      [ny - frameH * 0.5 - 0.15, 1.455, 0.0],
      [ny - frameH * 0.5 - 0.09, 1.515, 0.024],
      [ny - frameH * 0.5 - 0.01, 1.495, 0.014],
    ],
    color: '#b2ad9e',
    seed: 520,
    segX: 10,
  })
  // 上枠（水切り庇付き笠石）
  b.addMoldedCourse({
    x0: -(frameW * 0.5 + 0.28),
    x1: frameW * 0.5 + 0.28,
    zBack: 1.15,
    profile: [
      [ny + frameH * 0.5 + 0.01, 1.485, 0.01],
      [ny + frameH * 0.5 + 0.08, 1.545, 0.032],
      [ny + frameH * 0.5 + 0.17, 1.555, 0.038],
      [ny + frameH * 0.5 + 0.23, 1.45, 0.0],
    ],
    color: '#b8b3a4',
    seed: 530,
    segX: 10,
  })

  // -------------------------------------------------------------------------
  // 4. 坑門左右の外側大ピラスター（x = ±5.12）と上端パラペット笠石
  // -------------------------------------------------------------------------
  for (const side of [-1, 1]) {
    const px = side * 5.12
    b.addMoldedCourse({
      x0: px - 0.60,
      x1: px + 0.60,
      zBack: 1.1,
      profile: [
        [-0.25, 1.72, 0.02],
        [0.82, 1.72, 0.02],
        [0.98, 1.58, -0.04],
      ],
      color: '#9c998c',
      seed: side < 0 ? 600 : 610,
      segX: 6,
    })
    const pCourses = 11
    const py0 = 1.0
    const py1 = 8.76
    const pStep = (py1 - py0) / pCourses
    for (let i = 0; i < pCourses; i++) {
      const cy = py0 + (i + 0.5) * pStep
      const w = i % 2 === 0 ? 0.92 : 0.84
      b.addBoxStone(px, cy, 1.08, 1.56 + (r() - 0.5) * 0.018, w, pStep - 0.016, pickStone(), 650 + (side + 2) * 30 + i * 7, {
        su: 5,
        sv: 4,
        sw: 2,
        relief: 0.018,
        bevel: 0.034,
        bevelDepth: 0.022,
        chip: 0.35,
      })
    }
    b.addMoldedCourse({
      x0: px - 0.62,
      x1: px + 0.62,
      zBack: 1.08,
      profile: [
        [8.78, 1.62, 0.0],
        [8.94, 1.74, 0.035],
        [9.18, 1.76, 0.045],
        [9.25, 1.64, 0.0],
      ],
      color: '#b5b1a3',
      seed: side < 0 ? 620 : 630,
      segX: 6,
    })
  }

  const capBlocks = 10
  const capTotalW = 11.4
  const capW = capTotalW / capBlocks
  for (let i = 0; i < capBlocks; i++) {
    const cx = -capTotalW * 0.5 + (i + 0.5) * capW
    b.addBoxStone(cx, 8.98, 1.08, 1.48, capW - 0.018, 0.17, pickStone(), 700 + i * 9, {
      su: 4,
      sv: 3,
      sw: 2,
      relief: 0.012,
      bevel: 0.022,
      bevelDepth: 0.015,
      chip: 0.25,
    })
    b.addBoxStone(cx, 9.35, 0.98, 1.72, capW - 0.02, 0.4, pickStone(), 750 + i * 11, {
      su: 4,
      sv: 3,
      sw: 2,
      relief: 0.016,
      bevel: 0.03,
      bevelDepth: 0.02,
      chip: 0.3,
    })
  }

  return b.finish()
}

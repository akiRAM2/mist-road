import {
  BoxGeometry, BufferGeometry, CanvasTexture, Color, CylinderGeometry, Euler,
  Float32BufferAttribute, Matrix4, Quaternion, SphereGeometry, SRGBColorSpace, Vector3,
} from 'three'
import { WALL_TOP, PHONE_OFFSET, TUNNEL_HALF, S_COLLAPSE, S_PORTAL, frameAt, rng, toWorld } from '../shared/constants'

type V = [number, number, number]
const UP = new Vector3(0, 1, 0)
const box = new BoxGeometry()
const rod = new CylinderGeometry(1, 1, 1, 6, 1, true)
const globe = new SphereGeometry(1, 9, 6)

/** 固定小物は色・変形を頂点に焼き、見どころ単位で一括描画。 */
export class Batch {
  private vertices: number[] = []
  private colors: number[] = []
  private uv: number[] = []
  private triangles: number[] = []
  private basis = new Matrix4()
  private v = new Vector3()
  private col = new Color()

  setFrame(s: number, x = 0, y = 0, yaw = 0, pitch = 0, roll = 0) {
    this.basis.makeRotationFromEuler(new Euler(pitch, frameAt(s).yaw + yaw, roll, 'YXZ'))
    this.basis.setPosition(...toWorld(x, s, y))
  }
  place(x:number,y:number,z:number,yaw=0){
    this.basis.makeRotationY(yaw).setPosition(x,y,z)
  }
  private vertex(x: number, y: number, z: number, color: string) {
    const p = this.v.set(x, y, z).applyMatrix4(this.basis)
    this.vertices.push(p.x, p.y, p.z)
    const c = this.col.set(color)
    this.colors.push(c.r, c.g, c.b)
    // 同じ汚れを全ての小物に繰り返さないようワールド座標で投影
    this.uv.push((y + 0.4 * x - z * 0.2) * 0.63, (x + z * 0.73) * 0.42)
  }
  quad(a: V, b: V, c: V, d: V, color: string, darker = color) {
    const i = this.vertices.length / 3
    this.vertex(...a, color)
    this.vertex(...b, color)
    this.vertex(...c, darker)
    this.vertex(...d, darker)
    this.triangles.push(i, i+1, i+2, i, i+2, i+3)
  }
  private add(geo: BufferGeometry, center: V, size: V, color: string, q: Quaternion) {
    const index = geo.index!
    const pos = geo.attributes.position
    const offset = this.vertices.length / 3
    const transform = new Matrix4().compose(new Vector3(...center), q, new Vector3(...size))
    for (let i = 0; i < pos.count; i++) {
      const p = this.v.fromBufferAttribute(pos, i).applyMatrix4(transform)
      this.vertex(p.x, p.y, p.z, color)
    }
    for (let i = 0; i < index.count; i++) this.triangles.push(index.getX(i) + offset)
  }
  block(center: V, size: V, color: string, angle: V = [0,0,0]) {
    this.add(box, center, size, color, new Quaternion().setFromEuler(new Euler(...angle)))
  }
  oval(center: V, size: V, color: string, angle: V = [0,0,0]) {
    this.add(globe, center, size, color, new Quaternion().setFromEuler(new Euler(...angle)))
  }
  line(a: V, b: V, radius: number, color: string) {
    const start = new Vector3(...a)
    const delta = new Vector3(...b).sub(start)
    const center = start.addScaledVector(delta, 0.5).toArray()
    this.add(rod, center, [radius, delta.length(), radius], color, new Quaternion().setFromUnitVectors(UP, delta.normalize()))
  }
  curve(points: V[], radius: number, color: string) {
    for (let i = 1; i < points.length; i++) this.line(points[i-1], points[i], radius, color)
  }
  finish() {
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(this.vertices, 3))
    g.setAttribute('color', new Float32BufferAttribute(this.colors, 3))
    g.setAttribute('uv', new Float32BufferAttribute(this.uv, 2))
    g.setIndex(this.triangles)
    g.computeVertexNormals()
    g.computeBoundingSphere()
    return g
  }
}

const rust = '#874932'
const iron = '#443934'
const galv = '#7d8284'
const black = '#252323'
const brass = '#c4985d'
// 紙垂の色は shide.ts

/** 注連縄、麻房、両脇の蔦（切石アーチ・要石・帯石・ピラスター・額縁は portalTrim.ts でポリゴン造形）。坑門の見付けは z=1.2。 */
export function portalDetail() {
  const g = new Batch()
  g.setFrame(S_PORTAL)
  const r = rng(841)
  // 注連縄（アーチ環の少し手前 z=1.58 に掛ける）
  const rope = (x: number) => 2.83 + x*x*.092
  for(let f=0;f<2;f++){
    const points: V[]=[]
    for(let i=0;i<=56;i++){
      const x=(i/28-1)*(TUNNEL_HALF+.26)
      points.push([x,rope(x)+0.022*Math.cos(i*1.8+f*Math.PI),1.58+0.022*Math.sin(i*1.8+f*Math.PI)])
    }
    g.curve(points,0.03,f===0?'#8b6742':'#bba072')
  }
  for (const x of [-1.85,-1.35,-.64,.12,.76,1.36,1.96]) {
    const y=rope(x)
    const n = x === 1.36 ? 1 : 4
    const skew = r()*0.09-0.055
    // 紙垂そのものは shide.ts（風で揺れる VAT）
    void n; void skew
    for(let j=0;j<5;j++) g.line([x-0.16,y,1.6],[x-0.16+(r()-0.5)*0.15,y-0.21-r()*0.18,1.58+r()*0.15],0.011,brass)
  }
  // 両脇の濃い蔦とアーチを回る細い蔓
  for(let i=0;i<69;i++){
    const side = r()<0.5?-1:1
    let x = (i<24 ? 0.75+r()*4.75 : 2.64+r()*4.82)*side
    let y = 9.68-Math.max(Math.abs(x)-5.5,0)*0.94
    const depth = 1.9-Math.max(Math.abs(x)-5.7,0)*0.25
    const count = Math.floor(3+r()*(Math.abs(x)>2.66?36:15))
    let a: V=[x,y,depth]
    for(let j=0;j<count;j++){
      x+=r()*0.17-0.085
      y-=0.11+r()*0.16
      const z=depth+0.08*Math.sin(j*0.55+i)
      const b: V=[x,y,z]
      const dx=0.022*(1-j/count)
      g.quad([a[0]-dx,a[1],a[2]],[a[0]+dx,a[1],a[2]],[x+dx,y,z],[x-dx,y,z],'#493e28')
      for (const k of [-1,1]) {
        const w = 0.045+r()*0.125
        const h = w*(1.1+r())
        const leaf = r()<0.5?'#52632d':'#364926'
        g.quad(b,[x+k*w*1.2,y+w*0.4,z+w*0.5],[x+k*w*1.65,y-h,z+w],[x+k*w*0.13,y-h*0.7,z+w*0.92],leaf,'#79804a')
      }
      a=b
    }
  }
  return g.finish()
}

export const PHONE_S = 70
/** 受話器を吊るコードの先（電話ボックスの座標系） */
export const HANDSET_AT: [number, number, number] = [-0.09, 0.57, 0.24]

/**
 * 閉じた赤い路側電話の箱。扉の下のすき間からコードが出て、受話器が膝の高さまで垂れ下がっている。
 * paint は塗装面（専用の塗装・錆テクスチャ）、parts は金具・コード・受話器（頂点色）。
 */
export function phoneDetail(){
  const paint = new Batch(), parts = new Batch()
  for (const b of [paint, parts]) b.setFrame(PHONE_S,-PHONE_OFFSET,0,Math.PI/2)
  const red = '#ffffff'
  // 壁付けの鋼板製の箱（実物どおり、背板・側板・天板・底板を板厚 1.2 mm 相当で組んだ中空の箱）。
  // 奥行 z は壁から手前。壁面は z = -0.1。箱の前面（開口）は z = 0.15
  const W = .56, H = .84, Y = 1.32, Zb = -.085, Zf = .15, t = .014
  const zc = (Zb + Zf) / 2, D = Zf - Zb
  paint.block([0, Y, Zb + t / 2], [W, H, t], red) // 背板
  paint.block([-W / 2 + t / 2, Y, zc], [t, H, D], red) // 左側板
  paint.block([W / 2 - t / 2, Y, zc], [t, H, D], red) // 右側板
  paint.block([0, Y - H / 2 + t / 2, zc], [W, t, D], red) // 底板
  paint.block([0, Y + H / 2 - t / 2, zc], [W, t, D], red) // 天板
  // 前面の開口を囲む折り返しのふち（扉のパッキンが当たる面）
  for (const [x, y, w, h] of [[0, Y + H / 2 - .02, W, .04], [0, Y - H / 2 + .02, W, .04], [-W / 2 + .02, Y, .04, H], [W / 2 - .02, Y, .04, H]] as const) paint.block([x, y, Zf - .006], [w, h, .012], red)
  // 雨よけのひさし（前へ 7 cm 張り出し、手前へ下がる）と、その左右の三角の耳
  paint.block([0, Y + H / 2 + .03, zc + .03], [W + .06, .012, D + .1], red, [.16, 0, 0])
  for (const x of [-W / 2 - .025, W / 2 + .025]) paint.block([x, Y + H / 2 + .012, zc + .03], [.008, .04, D + .08], red, [.16, 0, 0])
  // 扉：左の縦長ちょうつがいを軸に約 22° 開いている。周囲を内側へ折り返した鋼板
  const ang = .38, hx = -W / 2, hz = Zf + .012, dw = W - .01, dh = H - .02
  const dc: V = [hx + Math.cos(ang) * dw / 2, Y, hz + Math.sin(ang) * dw / 2]
  const along = (u: number, v: number, w = 0): V => [hx + Math.cos(ang) * u - Math.sin(ang) * w, Y + v, hz + Math.sin(ang) * u + Math.cos(ang) * w]
  paint.block(dc, [dw, dh, .012], red, [0, -ang, 0])
  for (const [u, v, w, h] of [[dw / 2, dh / 2 - .012, dw, .024], [dw / 2, -dh / 2 + .012, dw, .024], [dw - .012, 0, .024, dh]] as const) paint.block(along(u, v, -.016), [w, h, .028], red, [0, -ang, 0])
  // 扉裏のパッキン（黒いゴム）と、扉裏に貼った使い方の札
  parts.block(along(dw / 2, 0, -.008), [dw - .05, dh - .05, .004], black, [0, -ang, 0])
  parts.block(along(dw / 2, .12, -.012), [.3, .22, .003], '#cfc6ad', [0, -ang, 0])
  // ちょうつがい 3 枚（軸の筒と、箱側・扉側の羽根）
  for (const y of [-.32, 0, .32]) {
    parts.line([hx - .006, Y + y - .045, hz], [hx - .006, Y + y + .045, hz], .007, iron)
    parts.block([hx + .012, Y + y, hz - .004], [.024, .08, .003], iron)
  }
  // 扉の表：ハンドル（ひねり式のレバー）、鍵穴、表示窓（「非常電話」の白地、風化して読めない）
  parts.block(along(dw - .07, 0, .02), [.028, .12, .026], iron, [0, -ang, 0])
  parts.block(along(dw - .07, -.05, .035), [.08, .02, .016], iron, [0, -ang, 0])
  parts.oval(along(dw - .07, -.1, .012), [.013, .013, .006], '#1a1a1a', [Math.PI / 2, 0, 0])
  parts.block(along(dw / 2, .26, .008), [.32, .1, .004], '#cfc6ad', [0, -ang, 0])
  parts.block(along(dw / 2, .26, .011), [.27, .014, .002], '#7d2a1e', [0, -ang, 0])
  // 箱の中：電話機の取付板、受話器掛け（受話器は外れて垂れている）、ダイヤルの無い押しボタン
  parts.block([0, Y + .05, Zb + .02], [.4, .5, .01], '#3a3c3b')
  parts.block([.02, Y + .12, Zb + .06], [.22, .26, .07], '#2c2d2c')
  parts.block([.02, Y + .26, Zb + .1], [.16, .03, .03], black)
  for (const [x, y] of [[-.03, Y + .05], [.04, Y + .05], [-.03, Y + .01], [.04, Y + .01]]) parts.block([x, y, Zb + .097], [.035, .025, .006], '#8c8a80')
  // 底の水抜き穴
  parts.oval([.18, Y - H / 2 + .002, zc], [.012, .003, .012], '#0e0e0e')
  // 壁への取付：箱の裏に横 2 本の溝形鋼レール、両端をアンカーボルトで壁に留める
  for (const y of [Y + .26, Y - .26]) {
    parts.block([0, y, Zb - .009], [W + .14, .042, .018], '#5c6062')
    for (const x of [-(W + .1) / 2, (W + .1) / 2]) {
      parts.block([x, y, Zb - .0], [.03, .03, .012], galv)
      parts.oval([x, y, Zb + .008], [.011, .011, .006], galv)
    }
  }
  // 上を通る左壁電線管 (y=2.16) からの T 字分岐ボックスと立ち下げ保護金属管（ひさしを貫いて天板のグランドへ）
  parts.block([-0.14, 2.16, -0.04], [0.09, 0.09, 0.07], '#646967')
  parts.line([-0.14, 2.16, -0.04], [-0.14, Y + H / 2 + .02, -0.04], 0.016, '#5c6264')
  parts.block([-0.14, 1.98, -0.06], [0.06, 0.03, 0.05], '#4a3b2c')
  parts.block([-0.14, Y + H / 2 + .01, -0.04], [0.045, 0.03, 0.045], '#697072')
  // 扉の下のすき間から出たカールコードと、垂れ下がった受話器
  const cord: V[] = []
  const top: V = [-0.06,0.93,0.24]
  for (let i = 0; i <= 64; i++) {
    const t = i / 64
    const y = top[1] - t * 0.36
    const a = t * Math.PI * 2 * 11
    cord.push([top[0] - 0.03 * t + Math.cos(a) * 0.011, y, top[2] + 0.05 * Math.sin(t * Math.PI) + Math.sin(a) * 0.011])
  }
  parts.curve(cord, 0.0035, black)
  // 受話器本体は handset.glb（Tunnel.tsx の Handset）。コードの先 HANDSET_AT に吊る
  return { paint: paint.finish(), parts: parts.finish() }
}

/** 破断した鉄筋、裂けて落ちた配線、バリケードの支柱 */
export function collapseDetail() {
  const g = new Batch()
  const r = rng(627)
  g.setFrame(S_COLLAPSE-2.4)
  for(const x of [-1.49,1.49]){
    for(const k of [-1,1]) g.line([x,0.92,0],[x,-0.18,k*0.32],0.036,iron)
    g.line([x,0.18,-0.24],[x,0.18,0.24],0.024,rust)
  }
  g.block([0,0.99,-0.04],[0.075,1.72,0.068],iron)
  g.block([0,1.55,-0.014],[1.18,0.9,0.026],rust,[0.04,0,0.03])
  g.setFrame(S_COLLAPSE+0.4)
  for(let i=0;i<25;i++){
    const x=(r()-.5)*1.66*TUNNEL_HALF
    const y=WALL_TOP+.09+Math.sqrt(TUNNEL_HALF**2-x*x)
    const d=0.28+r()*1.86
    const z=-r()*2
    g.curve([[x,y,z],[x+0.16,y-d*0.7,z+0.48],[x+r()-0.5,y-d,z+r()*0.94]],0.014+r()*0.015,r()<0.5?rust:iron)
  }
  for(const k of [-1,1]) {
    g.curve([[k*2.1,2.73,-0.72],[k*1.76,2.72,0.35],[k*1.43,2.07,0.44],[k*1.26,1.92,0.56]],0.063,iron)
    g.block([k*1.91,0.84,-0.95],[2.82,0.38,2.44],'#a59478',[0.39,-k*0.28,k*0.79])
  }
  g.curve([[-1.75,3.4,0.12],[-1.56,2.13,0.42],[-1.17,1.64,0.47],[-.8,1.59,0.55],[-0.42,1.86,0.5],[0.52,2.84,0.41],[1.72,3.38,0.18]],0.025,black)
  return g.finish()
}

export function warningTexture(){
  const c=document.createElement('canvas')
  c.width=192
  c.height=512
  const ctx=c.getContext('2d')!
  ctx.fillStyle='#cac0a1'
  ctx.fillRect(0,0,192,512)
  ctx.fillStyle='#5c170f'
  ctx.font='bold 138px "Yu Mincho", serif'
  ctx.textAlign='center'
  const r=rng(312)
  for(let i=0;i<3;i++){
    ctx.save()
    ctx.translate(96+(r()-0.5)*21,141+i*155)
    ctx.rotate(r()*0.38-0.19)
    ctx.fillText('でるな'[i],0,0)
    ctx.restore()
  }
  for(let i=0;i<3800;i++){
    ctx.fillStyle=r()<0.5?'rgba(27,17,7,0.15)':'rgba(206,197,159,0.5)'
    ctx.fillRect(r()*192,r()*512,r()*7,r()*4)
  }
  const t=new CanvasTexture(c)
  t.colorSpace=SRGBColorSpace
  return t
}

/**
 * 坑内防水プルボックス・アーチ横渡し管・左壁ジョイントボックス・照明管サドル、
 * およびプルボックス上面のケーブルグランドから連続して天井付近を這う幹線ケーブル 4 本。
 * 壁の途中から唐突に出現する配線は一切作らず、坑外分電盤からの金属管と物理的に連続させる。
 */
export function cableDetail() {
  const b = new Batch()
  const r = rng(733)
  const boxS = S_PORTAL + 0.52
  const galv = '#697072'

  // 1. 坑内防水型プルボックス（右側壁・起拱線直下 s = S_PORTAL + 0.52）
  b.setFrame(boxS)
  // 筐体・蓋・アンカーベース・4隅ボルト・銘板・入口コネクタ・上面ケーブルグランド4個・奥面コネクタ
  b.block([TUNNEL_HALF - 0.055, 1.86, 0], [.11, .32, .36], '#666b66')
  b.block([TUNNEL_HALF - 0.114, 1.86, 0], [.014, .28, .32], '#747a74')
  b.block([TUNNEL_HALF - 0.008, 1.86, 0], [.016, .38, .42], '#4b4f4d')
  for (const [dy, dz] of [[-.115, -.135], [.115, -.135], [-.115, .135], [.115, .135]]) {
    b.block([TUNNEL_HALF - 0.124, 1.86 + dy, dz], [.012, .016, .016], '#454846')
  }
  b.block([TUNNEL_HALF - 0.122, 1.91, 0], [.004, .05, .11], '#c2b13a')
  // 坑口側からの厚鋼管ねじ込みコネクタ（+z が手前＝坑口側）
  b.block([TUNNEL_HALF - 0.05, 1.82, .195], [.06, .06, .04], galv)
  // 奥面（-z が奥）の右照明管コネクタ
  b.block([TUNNEL_HALF - 0.05, 2.00, -.195], [.05, .05, .04], galv)
  // 上面の防水ケーブルグランド 4 個（幹線ケーブル 4 本の発進点）
  for (let k = 0; k < 4; k++) {
    const gz = .11 - k * .072
    b.line([TUNNEL_HALF - 0.05, 2.02, gz], [TUNNEL_HALF - 0.05, 2.07, gz], .018, galv)
  }
  // 上面奥側の横渡し電線管コネクタ
  b.line([TUNNEL_HALF - 0.045, 2.02, -.12], [TUNNEL_HALF - 0.045, 2.09, -.12], .024, galv)

  // 2. 左側壁の防水ジョイントボックス（s = S_PORTAL + 0.56, y = 2.16）
  b.setFrame(S_PORTAL + 0.56)
  b.block([-TUNNEL_HALF + 0.045, 2.16, 0], [.09, .16, .16], '#666b66')
  b.block([-TUNNEL_HALF + 0.094, 2.16, 0], [.012, .13, .13], '#747a74')
  b.block([-TUNNEL_HALF + 0.045, 2.25, 0], [.045, .035, .045], galv) // 上面横渡し管コネクタ
  b.block([-TUNNEL_HALF + 0.045, 2.16, -.095], [.045, .045, .035], galv) // 奥面左照明管コネクタ

  // ワールド座標で坑内曲線を描画
  b.place(0, 0, 0)
  const at = (ang: number, inset: number, s: number, drop: number): V => {
    const a = Math.PI * ang
    const R = TUNNEL_HALF - inset
    return toWorld(Math.cos(a) * R, s, WALL_TOP + Math.sin(a) * R - drop)
  }

  // 3. 坑内プルボックス → 左壁ジョイントボックスへのアーチ横渡し厚鋼電線管（覆工曲面に沿ってサドル固定）
  const crossS = S_PORTAL + 0.56
  const crossPts: V[] = [toWorld(TUNNEL_HALF - 0.045, boxS + 0.12, 2.06)]
  const crossSteps = 22
  for (let i = 0; i <= crossSteps; i++) {
    const t = i / crossSteps
    const a = 0.02 + (Math.PI - 0.04) * t
    const R = TUNNEL_HALF - 0.036
    crossPts.push(toWorld(Math.cos(a) * R, crossS, WALL_TOP + Math.sin(a) * R))
  }
  crossPts.push(toWorld(-TUNNEL_HALF + 0.045, crossS, 2.16))
  b.curve(crossPts, .018, '#5f6567')
  // 横渡し管のサドルバンド（アーチに沿って 7 箇所固定）
  for (let i = 2; i <= crossSteps - 2; i += 3) {
    const a = 0.02 + (Math.PI - 0.04) * (i / crossSteps)
    const R = TUNNEL_HALF - 0.02
    const p0 = toWorld(Math.cos(a) * (R - 0.03), crossS, WALL_TOP + Math.sin(a) * (R - 0.03))
    const p1 = toWorld(Math.cos(a) * (R + 0.02), crossS, WALL_TOP + Math.sin(a) * (R + 0.02))
    b.line(p0, p1, .014, '#4a3b2c')
  }

  // 4. 幹線ケーブル 4 本：プルボックス上面の防水ケーブルグランドからアーチに沿って立ち上がり、奥へ連続
  const cables = [
    { ang: .262, rad: .018, color: '#141413' },
    { ang: .292, rad: .013, color: '#1d1b19' },
    { ang: .318, rad: .021, color: '#121212' },
    { ang: .345, rad: .011, color: '#2a2620' },
  ]
  const s0 = S_PORTAL + 1.2, s1 = S_COLLAPSE - 2.5, span = 2.4
  const loose = S_COLLAPSE - 24
  for (const [k, c] of cables.entries()) {
    const pts: V[] = []
    const inset = .045 + k * .012
    const glandS = boxS - 0.11 + k * 0.072
    // 立ち上がり区間：プルボックス上面グランド (ang ≈ 0) → 覆工アーチ沿い → (ang = c.ang, s = s0)
    const riseSteps = 10
    for (let j = 0; j < riseSteps; j++) {
      const t = j / riseSteps
      const ease = t * t * (3 - 2 * t)
      const a = Math.PI * c.ang * ease
      const s = glandS + (s0 - glandS) * t
      const R = TUNNEL_HALF - inset
      pts.push(toWorld(Math.cos(a) * R, s, WALL_TOP + Math.sin(a) * R))
    }
    // 水平・たわみ区間：s0 → s1
    for (let s = s0; s < s1; s += span) {
      const sag = .035 + r() * .07 + (k === 2 && Math.abs(s - loose) < span * 1.6 ? .55 : 0)
      for (let j = 0; j < 6; j++) {
        const t = j / 6
        pts.push(at(c.ang, inset, s + t * span, sag * 4 * t * (1 - t)))
      }
    }
    b.curve(pts, c.rad, c.color)
  }
  // 立ち上がり区間の固定サドル（アーチ途中 2 箇所）
  for (const frac of [0.38, 0.72]) {
    const rs = boxS + (s0 - boxS) * frac
    const angLo = 0.255 * frac * frac * (3 - 2 * frac)
    const angHi = 0.352 * frac * frac * (3 - 2 * frac)
    b.line(at(angLo, .02, rs, 0), at(angHi, .02, rs, 0), .009, '#4a3b2c')
    b.line(at(angLo, .02, rs, 0), at(angLo, -.01, rs, 0), .007, '#4a3b2c')
    b.line(at(angHi, .02, rs, 0), at(angHi, -.01, rs, 0), .007, '#4a3b2c')
  }
  // 留め金具（2 本ずつまとめるバンド、2.4 m 間隔）
  for (let s = s0; s < s1; s += span) {
    if (Math.abs(s - loose) < span * .6) continue
    for (const [lo, hi] of [[.255, .3], [.31, .352]]) {
      b.line(at(lo, .02, s, 0), at(hi, .02, s, 0), .008, '#4a3b2c')
      b.line(at(lo, .02, s, 0), at(lo, -.01, s, 0), .006, '#4a3b2c')
      b.line(at(hi, .02, s, 0), at(hi, -.01, s, 0), .006, '#4a3b2c')
    }
  }
  // 左右照明用電線管（conduitL, conduitR）を覆工壁へ固定するサドルバンド（1.8 m 間隔）
  for (let s = S_PORTAL + 1.2; s < S_COLLAPSE - 1.5; s += 1.8) {
    for (const side of [-1, 1]) {
      const pIn = toWorld(side * (TUNNEL_HALF - 0.048), s, 2.16)
      const pWall = toWorld(side * (TUNNEL_HALF + 0.01), s, 2.16)
      b.line(pIn, pWall, .012, '#4a3b2c')
    }
  }
  return b.finish()
}

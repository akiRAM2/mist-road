import { CatmullRomCurve3, BufferGeometry, Float32BufferAttribute, Vector3 } from 'three'
import { frameAt, hillHeight, rng, toLocal, toWorld } from '../shared/constants'

export type TreeKind = 'willow' | 'cypress' | 'snag'
const TAU = Math.PI*2
const V = (x=0,y=0,z=0) => new Vector3(x,y,z)
const polar = (origin: Vector3, a: number, d: number, dy: number) =>
  V(Math.cos(a)*d,dy,Math.sin(a)*d).add(origin)

class Surface {
  p: number[] = []
  uv: number[] = []
  idx: number[] = []

  add(v: Vector3, u: number, t: number) {
    this.p.push(v.x,v.y,v.z)
    this.uv.push(u,t)
  }

  quad(offset: number, step: number) {
    this.idx.push(offset,offset+1,offset+step,offset+1,offset+1+step,offset+step)
  }

  cuts: [number,number][] = []
  limb(controls: Vector3[], widths: number[], sides: number, r: () => number, cut = false, smooth = true) {
    // 太い枝は曲線の途中にも断面を入れ、枝分かれの点は必ず通す。
    const steps = smooth && sides>=6 ? 2 : 1
    const path = steps===1 ? controls : new CatmullRomCurve3(controls).getPoints((controls.length-1)*steps)
    const radii = path.map((_,i)=>(widths[Math.floor(i/steps)]+widths[Math.ceil(i/steps)])*.5)
    const scale = cut ? .45 : radii[0] > .25 ? 2.5 : 1.5
    const axis = V(1,0,0)
    const twist = r()*TAU
    let height = r()
    for (let j=0; j<path.length; j++) {
      const p = path[j]
      const tangent = path[Math.min(path.length-1,j+1)].clone().sub(path[Math.max(0,j-1)]).normalize()
      if (!j && Math.abs(axis.dot(tangent))>.92) axis.set(0,0,1)
      const across = V().crossVectors(tangent,axis).normalize()
      axis.crossVectors(across,tangent)
      if (j) height += p.distanceTo(path[j-1]) / scale
      const base = this.p.length/3
      for (let i=0; i<=sides; i++) {
        const a = TAU*i/sides
        const ridges = Math.sin(a*5 + twist + height*.62) * (sides>=12 ? .16 : .04)
        const radius = radii[j] * (1 + ridges + .08*Math.cos(3*a-height*.87))
        const vertex = p.clone().addScaledVector(axis,Math.cos(a)*radius).addScaledVector(across,Math.sin(a)*radius)
        this.add(vertex,(i/sides)*(sides>=12 ? 2 : sides<6 ? .35 : 1),height)
        if (j && i<sides) this.quad(base+i-sides-1,sides+1)
      }
      if (cut && (j===0 || j===path.length-1)) {
        // 断面は別の頂点にして法線を切り、年輪を明るくする。
        const center=this.p.length/3
        this.add(p,.5,.5)
        for(let i=0;i<=sides;i++){
          const u=(base+i)*3, a=TAU*i/sides
          this.add(V(this.p[u],this.p[u+1],this.p[u+2]),.5+.13*Math.cos(a),.5+.13*Math.sin(a))
          if(i<sides) this.idx.push(center,center+i+(j?1:2),center+i+(j?2:1))
        }
        this.cuts.push([center,sides+2])
      }
    }
  }

  finish() {
    if (!this.idx.length) return null
    const g = new BufferGeometry()
    g.setIndex(this.idx)
    g.setAttribute('position', new Float32BufferAttribute(this.p,3))
    g.setAttribute('uv', new Float32BufferAttribute(this.uv,2))
    g.computeVertexNormals()
    g.computeBoundingSphere()
    return g
  }
}

// 樹皮と葉をそれぞれ一つの indexed mesh に直接書き出す。
/**
 * 立ち枯れ。霧を背に黒く抜けたときに形が読めるよう、シルエット優先で組む。
 * 傾いてねじれた幹、裂けて折れた梢、水に張り出す板根、節くれた太枝が 3 段に分かれて細い小枝で終わる。
 * 何本かの枝は途中で折れて切り口を見せる。
 */
function buildSnag(seed: number, compact: boolean) {
  const r = rng(seed), bark = new Surface()
  const smooth=(p:Vector3[],w:number[],sides:number,n:number,cut=false)=>{
    const pts=new CatmullRomCurve3(p,false,'centripetal').getPoints(n)
    const ws=pts.map((_,i)=>{const t=i/n*(w.length-1),k=Math.min(w.length-2,Math.floor(t));return w[k]+(w[k+1]-w[k])*(t-k)})
    bark.limb(pts,ws,sides,r,cut,false)
  }
  const h = 5.2+r()*2.6
  const leanA = r()*TAU, lean = .35+r()*.9
  const trunk: Vector3[] = []
  const tw: number[] = []
  const N = 9
  for (let i=0;i<=N;i++){
    const t=i/N
    // 根元は真っすぐ、上に行くほど傾いて、節ごとに少し折れ曲がる
    const off=lean*t*t*1.4, wob=(r()-.5)*.32*t
    trunk.push(V(Math.cos(leanA)*off+wob,-.4+t*(h+.4),Math.sin(leanA)*off+(r()-.5)*.32*t))
    tw.push(.34*(1-t*.72)*(1+.6*Math.max(0,.15-t)*6)*(i===N?.82:1))
  }
  // 梢は裂けて折れている：切り口で止め、脇から細い裂け木を立てる
  smooth(trunk,tw,compact?7:10,compact?14:26,true)
  const top=trunk[N], below=trunk[N-1]
  for(let k=0;k<(compact?1:2);k++){
    const a=r()*TAU
    smooth([top.clone().lerp(below,.25),polar(top,a,.05,.22+r()*.2),polar(top,a+.3,.08,.42+r()*.35)],[.07,.035,.004],4,4)
  }
  // 板根：水際の泥に張り出して潜る
  const roots = compact ? 4 : 6
  for (let j=0;j<roots;j++){
    const a=(j+r()*.5)*TAU/roots, d=.55+r()*.55
    smooth([V(0,1.05,0),polar(V(),a,.2,.62),polar(V(),a+.08,d*.5,.2),polar(V(),a-.08,d*.85,-.02),polar(V(),a,d,-.32)],
      [.13,.2,.17,.09,.03],compact?5:8,compact?8:14)
  }
  // 節くれた枝。dir は方位と仰角。depth が増えるほど細く短くなる
  const grow=(start:Vector3,az:number,el:number,len:number,rad:number,depth:number)=>{
    const segs=depth<2?4:3
    const pts=[start.clone()], ws=[rad]
    let a=az, e=el, p=start.clone()
    const broken = depth>0 && depth<3 && r()<.22
    const L = broken ? len*(.25+r()*.3) : len
    for(let i=1;i<=segs;i++){
      // 節ごとに向きを急に変える（なめらかにしないことで枯れ枝らしいジグザグになる）
      a+=(r()-.5)*.9; e+=(r()-.5)*.7+(depth>=2?.08:-.05)
      e=Math.max(-.5,Math.min(1.35,e))
      p=p.clone().add(V(Math.cos(a)*Math.cos(e),Math.sin(e),Math.sin(a)*Math.cos(e)).multiplyScalar(L/segs))
      pts.push(p); ws.push(rad*(1-i/segs*(broken?.35:.92))+.002)
    }
    const sides = depth===0?(compact?5:7):depth===1?(compact?4:5):depth===2?4:3
    if (depth===0) smooth(pts,ws,sides,compact?8:12,broken)
    else bark.limb(pts,ws,sides,r,broken,false)
    if (broken || depth>= (compact?2:3)) return
    const kids = depth===0 ? 3+Math.floor(r()*2) : depth===1 ? 2+Math.floor(r()*2) : 2
    for(let k=0;k<kids;k++){
      const at=1+Math.floor(r()*(segs-1))+(k===kids-1?segs-1-Math.floor(r()*1):0)
      const q=pts[Math.min(segs,at)]
      grow(q,a+(r()-.5)*2.2,e+(r()-.3)*.9,len*(.42+r()*.28),Math.max(.006,ws[Math.min(segs,at)]*.6),depth+1)
    }
  }
  const limbs = compact ? 4 : 5+Math.floor(r()*2)
  for(let i=0;i<limbs;i++){
    const t=.42+.5*(i/limbs)+(r()-.5)*.08
    const at=Math.min(N-1,Math.max(2,Math.round(t*N)))
    const az=leanA+(i/limbs)*TAU*.85+(r()-.5)*.8
    grow(trunk[at],az,.25+r()*.8,1.8+r()*1.7*(1-t*.35),tw[at]*.5,0)
  }
  // 低い位置の折れた枝の跡（短い切り株）
  if(!compact) for(let i=0;i<3;i++){
    const at=1+Math.floor(r()*3), a=r()*TAU
    bark.limb([trunk[at],polar(trunk[at],a,.18+r()*.15,.04+r()*.1)],[tw[at]*.3,tw[at]*.24],5,r,true,false)
  }
  return { bark: bark.finish(), foliage: null }
}

export function buildTree(kind: TreeKind, seed: number, compact=false) {
  if (kind === 'snag') return buildSnag(seed, compact)
  const r = rng(seed)
  const bark = new Surface(), leaves = new Surface()
  const willow = kind === 'willow', snag = (kind as TreeKind) === 'snag'

  const limb=(p:Vector3[],w:number[],s:number)=>bark.limb(p,w,s,r,false,!compact || willow)
  // 根は曲がりがきついので、先に細かく分割してから管にする（折れ線の角を出さない）
  const smoothLimb=(p:Vector3[],w:number[],s:number,n:number)=>{
    const pts=new CatmullRomCurve3(p,false,'centripetal').getPoints(n)
    const ws=pts.map((_,i)=>{const t=i/n*(w.length-1),k=Math.min(w.length-2,Math.floor(t));return w[k]+(w[k+1]-w[k])*(t-k)})
    bark.limb(pts,ws,s,r,false,false)
  }
  const shape=rng(seed+4562)

  function drape(p: Vector3, a: number, length: number, width: number) {
    // 垂れ枝の付け根は外へ弧を描き、先端に向けてねじれる。
    const cell = Math.floor(r()*3)
    const base = leaves.p.length/3
    const bend = r()*.84+.28
    const twist = (r()-.5)*1.55
    const yaw = a+Math.PI/2+(r()-.5)*2.1
    for (const [i,t] of [0,.13,.47,1].entries()) {
      const center = polar(p,a,Math.sqrt(t)*bend,-length*t)
      for (const dir of [-1,1]) {
        const v = polar(center,yaw+twist*t,dir*width*(.49-.14*t),0)
        leaves.add(v,(cell+.5+dir*.49)/3,1-t)
      }
      if (i) leaves.quad(base+i*2-2,2)
    }
  }

  const h = willow ? 3.25+r()*.54 : snag ? 5+r()*2 : 7+r()*3
  const lean = willow ? .83+r()*.44 : (r()-.5)*1.2
  const kink = r()-.5
  const trunk = [
    V(0,-.45,0), V(), V(-.06,.49,.03), V(lean*.16,h*.36,kink*.8),
    V(lean*.58,h*.61,kink), V(lean*.64,h*.78,-kink*.23), V(lean,h,-kink), V(lean+.18,h+.35,-kink),
  ]
  const thick = willow ? 1 : snag ? .52 : .86
  limb(trunk,[.96,.78,.52,.43,.4,.36,.28,.02].map(n=>n*thick),willow ? (compact ? 12 : 18) : (compact ? 8 : 10))
  if (!snag) for (let j=0; j<(willow ? 8 : 5); j++) {
    // 板根。幹から盛り上がって離れ、うねりながら地面へ潜る。断面を増やして角を消す。
    const a = (j+r()*.48)*TAU/(willow ? 8 : 5)
    const d = 1.15+r()*.82
    const wob=(r()-.5)*.5
    const buttress=[trunk[3],polar(V(),a,.34,.52),polar(V(),a-.15+wob*.3,d*.42,.3),polar(V(),a-.2,d*.6,.17),
      polar(V(),a+.11+wob,d*.8,.08+r()*.12),polar(V(),a+wob*.6,d,-.06),polar(V(),a+wob,d*1.12,-.24)]
    smoothLimb(buttress,
      [.15,.27,.22,.17,.1,.05,.015],compact ? 7 : 11,compact ? 12 : 20)
    // 細い側根。板根の中心線から生やし（付け根の切り口は板根の中に隠れる）、先端は水面（y=0）の下 .16 まで潜らせる
    if(!compact) { const spine=new CatmullRomCurve3(buttress,false,'centripetal'); for(let k=0;k<2;k++){
      const sa=a+(k?1:-1)*(.35+r()*.5), start=spine.getPoint((2.2+r()*1.3)/6)
      smoothLimb([start,polar(start,sa,.35+r()*.3,.06-start.y),polar(start,sa+(r()-.5)*.6,.7+r()*.5,-.16-start.y)],[.05,.03,.008],6,8)
    } }
  }
  const n = willow ? 8 : snag ? 4 : 6
  for (let i=0; i<n; i++) {
    const a = (i+r()*.72-.36)*TAU/n
    const joint=4+i%3
    const base=trunk[joint].clone().lerp(trunk[joint-1],shape()*.68)
    const length = willow ? (i===0 ? 5.35 : 2.5+r()*1.75) : 1.15+r()*1.9
    const rise = willow ? i===0 ? 3.55 : 1.6+r()*2.5 : 1+r()*1.8
    const sweep = (shape()-.5)*.84
    const sag = willow ? .23+shape()*.67 : -.35*shape()
    const path = [
      base,polar(base,a-sweep*.43,length*.128,rise*.31),
      polar(base,a+sweep*.09,length*.34,rise*.62),
      polar(base,a+sweep*.41,length*.58,rise*.87),
      polar(base,a+sweep*.46,length*.81,rise),
      polar(base,a+sweep*.67,length,rise-sag),
    ]
    const girth=thick*(.72+.38*shape())*Math.min(1.2,length/2.8)
    limb(path,[.24,.171,.123,.081,.043,.006].map(v=>v*girth),willow? (compact ? 6 : 7) : (compact ? 4 : 5))
    const hang = (point: Vector3, yaw: number, size: number) => {
      if (snag) return
      // 道の中央は頭上を空け、水際では水面に触れるまで垂らす。
      const clearance = point.x > 2.3 ? 3.05 : .08
      const len = willow ? Math.min(point.y-clearance,(2.6+r()*3.8)*size) : 1.55+r()*1.65
      if (len>.55) drape(point,yaw,len,(1.05+r()*.85)*size)
    }
    hang(path[5],a,1)
    hang(path[4],a+.7,.9)
    const forks = willow ? 4 : 2
    for (let f=0; f<forks; f++) {
      const node=2+f%3
      const start=path[node]
      const b = a+(f%2 ? 1 : -1)*(.4+r()*1.13)
      const d = .9+r()*1.65
      const up = .45+r()*1.25
      const turn=(shape()-.5)*.48
      const elbow=polar(start,b+turn,d*.64,up*.84)
      const end=polar(start,b,d,up*(snag?1.25:.88)-(willow?shape()*.66:0))
      const collar=girth*(.088-.016*(node-2))
      limb([start,polar(start,b+(a-b)*.39,d*.29,up*.47),elbow,end],
        [collar,collar*.67,collar*.35,.004],4)
      if(snag && !compact){
        const tip=polar(elbow,b+1.04,.32+shape()*.65,.25+shape()*.5)
        limb([elbow,polar(elbow,b+.88,.23,.15),tip],[.014,.008,.001],3)
      }
      hang(end,b,1)
      if (willow) {
        hang(elbow,b+.75,.85)
        const twig = polar(elbow,b+1.1,.45+r()*.9,shape()*.9-.56)
        limb([elbow,elbow.clone().lerp(twig,.45).add(V(.05,.14,0)),twig],[collar*.32,.011,.003],3)
        hang(twig,b+1.12,.77)
      }
    }
  }
  return { bark: bark.finish(), foliage: leaves.finish() }
}

/** 荷台の折れ枝。端を揃えず、下の枝に沿って積み重ねる。 */
export function brushwood(){
  const r=rng(396), wood=new Surface()
  for(let j=0;j<10;j++){
    const x=(j%5-2)*.225+(r()-.5)*.105
    const y=.724+.104*Math.floor(j/5)
    const fork=j%2===0?1:-1
    const w=.026+r()*.031
    const length=1.12+.62*r()
    const z=1.39-r()*.24
    const knots=Array.from({length:7},(_,k)=>{
      const t=k/6
      return V(x+.09*Math.sin(j*3+t*4)+(r()-.5)*.062,
        y+.055*Math.sin(t*5+j)+.04*r()+t*t*(.09+r()*.19),z-t*length)
    })
    wood.limb(knots,[1,.87,.85,.68,.49,.34,.19].map(v=>v*w),7,r,true)
    for(let k=1;k<6;k+=2){
      const base=knots[k], dir=k===3?-fork:fork
      const reach=(.14+.19*r())*dir, rise=.16+r()*.28
      const elbow=base.clone().add(V(reach*.61,rise*.46,-.1))
      const tip=base.clone().add(V(reach,rise,-.19*r()))
      wood.limb([base,base.clone().add(V(reach*.21,rise*.19,-.064)),elbow,tip],[w*.51,w*.32,w*.17,.003],5,r,true)
      if(r()<.66)wood.limb([elbow,elbow.clone().add(V(-reach*.17,.06,.012)),elbow.clone().add(V(-reach*.23,.17,.072))],[.009,.006,.001],4,r)
    }
  }
  const g=wood.finish()!
  const colors=new Float32BufferAttribute(new Float32Array(wood.p.length).fill(.64),3)
  for(const [start,count] of wood.cuts)for(let j=0;j<count;j++)colors.setXYZ(start+j,2.4,1.91,1.18)
  g.setAttribute('color',colors)
  return g
}

export type TreeInstance = {
  kind: TreeKind
  variant: number
  x: number
  z: number
  y: number
  yaw: number
  scale: number
  /** 軽量設定でも間引かない（スタート背後の目隠しなど） */
  keep?: boolean
}

/** 軽トラのすぐ後ろにあった立ち枯れ。奥行きを出すため約 7 m 奥に描く [lat, s] */
const CAR_SNAG = { from: [5.9, 29.5], to: [12.4, 31.4] } as const

/**
 * 描画用の配置。間隔判定や広葉樹（Broadleaf）の配置は layoutTrees() の元の位置で決まるので、
 * CAR_SNAG を動かしても、ほかの植物の位置は変わらない。
 */
export function placedTrees(): TreeInstance[] {
  const [fx,,fz] = toWorld(...CAR_SNAG.from), [x,,z] = toWorld(...CAR_SNAG.to)
  return layoutTrees().map(t => t.kind==='snag' && Math.hypot(t.x-fx,t.z-fz)<.01 ? {...t,x,z} : t)
}

/** スタート背後の柳 [lat, s, scale, turn, variant] */
export const START_BACK_WILLOWS: [number, number, number, number, number][] = [
  [-2.3, -3.3, 1.05, .4, 0],
  [1.3, -3.9, 1.1, 2.2, 1],
  [3.9, -2.4, .95, -1.3, 0],
  [-4.8, -2.2, 1.0, 3.6, 1],
  [0, -6.2, 1.15, 1.1, 0],
]

export function layoutTrees(): TreeInstance[] {
  const list: TreeInstance[] = []
  const r = rng(721)
  function plant(kind: TreeKind, lat: number, s: number, scale: number, turn: number, variant = 0) {
    const [x,,z] = toWorld(lat,s)
    if (Math.abs(toLocal(x,z).lat)<4 || hillHeight(x,z)>0) return
    if (list.some(t=>Math.hypot(x-t.x,z-t.z)<2.65)) return
    list.push({kind,variant,x,z,y:0,scale,yaw:frameAt(s).yaw+turn})
  }
  plant('willow',-5.2,10.6,1.06,.06)
  plant('willow',6.55,9.8,.93,.07,1)
  plant('willow',-5.95,19.6,1.08,-.51,1)
  plant('willow',6.7,22.1,1.03,-.42)
  plant('willow',-5.38,30.5,1.15,.32)
  plant('willow',5.16,40.9,.97,Math.PI+.23,1)
  plant('willow',-5.4,44.7,.94,1.99,1)
  plant('snag',4.5,16.4,.77,.6)
  plant('snag',5.9,29.5,.83,2)
  plant('cypress',-4.6,2.1,1.13,1)
  // 立ち枯れ：道の両側の水際から沼の中に点々と（手前から奥まで見えるように）
  for (const [lat,s,sc,v] of [[-6.3,6.8,.7,1],[5.6,12.2,.62,1],[-6.6,14.2,.82,0],[4.9,24.6,.74,1],[-6.1,26.4,.66,0],[7.4,33.8,.88,1],[-6.9,37.6,.79,1],[4.6,45.6,.68,0],[-7.8,8.9,.9,0],[8.2,19.1,.8,0],[-3.9,33.4,.78,1],[4.6,35.2,.7,0],[-4.2,42.6,.86,0]] as const)
    plant('snag',lat,s,sc,r()*TAU,v)
  for (let i=0;i<58;i++) {
    const lat = (i%2 ? 1 : -1)*(8+r()*17)
    const s = 1+r()*45
    const [x,,z] = toWorld(lat,s)
    if (Math.abs(x+.4-(4.8-z)*.34)<4) continue
    { const dead=r()<.45; plant(dead ? 'snag' : 'cypress',lat,s,.72+r()*.88,r()*TAU,dead && r()<.5 ? 1 : 0) }
  }
  // 道の手前からも見える稜線だけに配置。
  for (let i=0;i<11;i++) {
    const [x,,z] = toWorld((i-5)*3,51+r()*6)
    const y = hillHeight(x,z)
    if (y>2) list.push({kind:i%3 ? 'cypress':'snag',variant:0,x,z,y:y-.3,scale:.8+r()*.45,yaw:r()*TAU})
  }
  // スタート背後：倒木の山の向こうを柳の幕でふさぐ。間引きの順番を変えないよう最後に足す（道の上にも立てるので plant の道幅判定を通さない）
  for (const [lat,s,scale,turn,variant] of START_BACK_WILLOWS) {
    const [x,,z] = toWorld(lat,s)
    list.push({kind:'willow',variant,x,z,y:0,scale,yaw:frameAt(s).yaw+turn,keep:true})
  }
  return list
}


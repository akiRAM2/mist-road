import {
  Matrix4, PerspectiveCamera, Plane, SRGBColorSpace, Vector3, Vector4, WebGLRenderTarget,
  type Camera, type Light, type LightShadow, type Scene, type WebGLRenderer, type Object3D, type Mesh, type Material,
} from 'three'
import { WATER_Y } from '../shared/constants'
import { air, boot } from './volume'
import { compact } from '../shared/quality'
import { allReady, programsOf, type Program } from '../shared/warm'

/** 鏡像で同じシェーダーになる組の目印（材質と、インスタンス・頂点色・点/線などシェーダーを変える物の種類） */
function variant(o:Object3D,m:Material){
  const r=o as unknown as {isInstancedMesh?:boolean;instanceColor?:unknown;isBatchedMesh?:boolean;isSkinnedMesh?:boolean;isPoints?:boolean;isLine?:boolean;geometry?:{attributes:Record<string,unknown>;morphAttributes:Record<string,unknown>}}
  const g=r.geometry
  return m.uuid+'|'+(r.isInstancedMesh?(r.instanceColor?'I':'i'):'')+(r.isBatchedMesh?'b':'')+(r.isSkinnedMesh?'s':'')+(r.isPoints?'p':r.isLine?'l':'')
    +(g?.attributes.color?'c':'')+(g?.attributes.tangent?'t':'')+(g&&Object.keys(g.morphAttributes).length?'m':'')
}

// 低頻度で反射だけを撮る。間のフレームは撮影時の行列で水面を再投影する。
// 波紋・フレネル・ライトの水面ハイライトは主画面の解像度で毎フレーム計算する。
export class PlanarWater {
  private target = new WebGLRenderTarget(1,1,{colorSpace:SRGBColorSpace,stencilBuffer:false})
  private eye = new PerspectiveCamera()
  private forward = new Vector3()
  private plane = new Plane()
  private clip = new Vector4()
  private corner = new Vector4()
  private up = new Vector3(0,1,0)
  private hidden: Object3D[]=[]
  /** 鏡像でのシェーダーの準備状況：0 未着手、1 コンパイル中、2 準備済み（未使用）、3 使用済み。
   *  同じ材質でも InstancedMesh などでは別のシェーダーになるので、材質と物の種類の組で数える */
  private matState=new Map<string,number>()
  /** 鏡像用にコンパイル中のシェーダー。リンクし終えたら準備済み（2）にする */
  private compiling:{keys:string[];programs:Set<Program>}[]=[]
  private keyCache=new WeakMap<Object3D,{material:unknown;keys:string[]}>()
  private keysOf(o:Object3D,material:unknown,mats:Material[]){
    let c=this.keyCache.get(o)
    if(!c||c.material!==material){ c={material,keys:mats.map(m=>variant(o,m))}; this.keyCache.set(o,c) }
    return c.keys
  }
  private last=-10
  private disabled=false
  private budget=0
  private samples=0
  private slow=false
  readonly stats={width:0,height:0,hz:0,updates:0,waiting:0}
  readonly uniforms={
    uReflection:{value:this.target.texture},
    uReflectionVP:{value:new Matrix4()},
    uReflectionPower:{value:0},
  }
  dispose(){this.target.dispose()}

  update(renderer:WebGLRenderer,scene:Scene,source:Camera,time:number,dt:number){
    if(this.disabled || !(source as PerspectiveCamera).isPerspectiveCamera)return
    if(dt>0 && dt<.5){
      this.budget+=dt
      this.samples++
      if(this.budget>=1.5){
        if(this.samples/this.budget<28)this.slow=true
        if(this.samples/this.budget>42)this.slow=false
        this.budget=this.samples=0
      }
    }
    const small=compact||renderer.xr.isPresenting
    const rate=this.slow?7:small?12:24
    if(time-this.last<1/rate-.002)return
    const eye=this.eye
    source.getWorldPosition(eye.position)
    source.getWorldDirection(this.forward)
    if(eye.position.y<=WATER_Y+.03 || this.forward.y>.83){
      this.uniforms.uReflectionPower.value=0
      return
    }
    this.last=time
    const shape=(source as PerspectiveCamera).aspect
    const span=this.slow?112:small?160:320
    const short=Math.max(64,Math.round(span*Math.min(shape,1/shape)/4)*4)
    const w=shape>=1?span:short,h=shape>=1?short:span
    if(w!==this.target.width||h!==this.target.height)this.target.setSize(w,h)
    eye.position.y=2*WATER_Y-eye.position.y
    this.forward.y*=-1
    eye.up.setFromMatrixColumn(source.matrixWorld,1).normalize()
    eye.up.y*=-1
    eye.lookAt(this.forward.add(eye.position))
    eye.near=(source as PerspectiveCamera).near
    eye.far=(source as PerspectiveCamera).far
    eye.updateMatrixWorld()
    // 周辺の余白は首振り時に更新待ちで映り込みが切れるのを防ぐ。
    const projection=eye.projectionMatrix.copy(source.projectionMatrix)
    const m=projection.elements
    m[0]*=.88; m[5]*=.88
    // 水面を斜めの近クリップ面にする。沼底・トンネル下の面は鏡に入れない。
    const plane=this.plane.set(this.up,-WATER_Y-.004).applyMatrix4(eye.matrixWorldInverse)
    const c=this.clip.set(plane.normal.x,plane.normal.y,plane.normal.z,plane.constant)
    const q=this.corner.set((Math.sign(c.x)+m[8])/m[0],(Math.sign(c.y)+m[9])/m[5],-1,(1+m[10])/m[14])
    const denominator=c.dot(q)
    if(denominator<.001){this.uniforms.uReflectionPower.value=0;return}
    c.multiplyScalar(2/denominator)
    m[2]=c.x; m[6]=c.y; m[10]=1+c.z; m[14]=c.w
    eye.projectionMatrixInverse.copy(projection).invert()
    this.uniforms.uReflectionVP.value.multiplyMatrices(projection,eye.matrixWorldInverse)
    const saved=renderer.getRenderTarget()
    const face=renderer.getActiveCubeFace(), level=renderer.getActiveMipmapLevel()
    const xr=renderer.xr.enabled, shadows=renderer.shadowMap.autoUpdate
    const needs=renderer.shadowMap.needsUpdate
    try {
      // 水面自身と水面直上の細片を除外。光源やホストのシャドウマップは複製しない。
      // 初回はワールドが表示され、主画面が深度テクスチャを作ってから鏡像を準備・描画する。
      if(boot.revealedAt<0)return // ワールドを表示するまでは鏡像を作らない
      if(this.compiling.length)this.compiling=this.compiling.filter(job=>{
        if(!allReady(job.programs))return true
        for(const k of job.keys)if((this.matState.get(k)??0)<2)this.matState.set(k,2)
        return false
      })
      this.stats.waiting=this.compiling.length
      let pendingShadow=false, hasShadowLight=false
      let compileSlots=16, firstUse=4, gated=false
      const toCompile:Object3D[]=[]
      scene.traverseVisible(o=>{
        const light=o as Light & {shadow?:LightShadow}
        if(renderer.shadowMap.enabled&&light.isLight&&light.castShadow){
          hasShadowLight=true
          if(light.shadow&&!light.shadow.map)pendingShadow=true
        }
        if(o.userData.swampSkipReflection){
          this.hidden.push(o)
          o.visible=false
          return
        }
        // 鏡像で初めて使う材質は、並列コンパイルが済むまで鏡像から外し、済んだものも 1 フレームに数個ずつ加える
        // （鏡像は出力の色空間とトーンマッピングが主画面と違い、別のシェーダーになるため。一度に使うと数秒固まる）
        const r=o as Mesh
        if(!r.material||!(r.isMesh||(o as unknown as {isPoints?:boolean}).isPoints||(o as unknown as {isLine?:boolean}).isLine))return
        const mats=(Array.isArray(r.material)?r.material:[r.material]) as Material[]
        let st=3
        const keys=this.keysOf(o,r.material,mats)
        for(const k of keys)st=Math.min(st,this.matState.get(k)??0)
        if(st===3)return
        if(st===0&&compileSlots>0){ compileSlots--; for(const k of keys)if(!this.matState.has(k))this.matState.set(k,1); toCompile.push(o) }
        else if(st===2&&firstUse>0){ firstUse--; for(const k of keys)this.matState.set(k,3); return }
        this.hidden.push(o)
        o.visible=false
        gated=true
      })
      if(pendingShadow||!hasShadowLight)return
      renderer.xr.enabled=false
      renderer.shadowMap.autoUpdate=false
      renderer.shadowMap.needsUpdate=false
      renderer.setRenderTarget(this.target)
      if(toCompile.length&&typeof renderer.compile==='function'){
        for(const o of toCompile){
          const mats=(Array.isArray((o as Mesh).material)?(o as Mesh).material:[(o as Mesh).material]) as Material[]
          o.visible=true
          // 作成だけここで行い（リンクは裏で並列）、完了は作ったシェーダーそのもので確かめる（compileAsync の完了通知は当てにならない）
          try { renderer.compile(o,eye,scene); this.compiling.push({keys:this.keysOf(o,(o as Mesh).material,mats),programs:programsOf(renderer,o)}) }
          finally { o.visible=false }
        }
      } else for(const o of toCompile){ for(const m of ((Array.isArray((o as Mesh).material)?(o as Mesh).material:[(o as Mesh).material]) as Material[]))this.matState.set(variant(o,m),2) }
      if(gated)this.last=-10 // 準備中は毎フレーム更新して早くそろえる
      renderer.state.buffers.depth.setMask(true)
      if(!renderer.autoClear)renderer.clear()
      air.uMirrorPass.value=1
      try { renderer.render(scene,eye) } finally { air.uMirrorPass.value=0 }
      this.uniforms.uReflectionPower.value=1
      Object.assign(this.stats,{width:w,height:h,hz:rate,updates:this.stats.updates+1})
    }catch(error){
      this.disabled=true
      this.uniforms.uReflectionPower.value=0
      console.warn('水面の平面反射を停止し、波紋と直接光を継続します',error)
    }finally{
      for(const o of this.hidden)o.visible=true
      this.hidden.length=0
      renderer.setRenderTarget(saved,face,level)
      renderer.xr.enabled=xr
      renderer.shadowMap.autoUpdate=shadows
      renderer.shadowMap.needsUpdate=needs
    }
  }
}

import { DataTexture, LinearFilter, RGBAFormat, Vector2 } from 'three'
import { bankHeight, roadHeight, LANE_HALF, ROAD_HALF, rng, S_PORTAL, toLocal } from '../shared/constants'

// 10.24m 四方のみをワールド固定の8cm格子で解く。足元の水深は道路と同じ関数から求める。
const N=128, cell=.08, count=N*N
export const waterField={
  uWave:{value:new DataTexture(new Uint8Array(4*count).fill(128),N,N,RGBAFormat)},
  uWaveOrigin:{value:new Vector2()},
}
waterField.uWave.value.magFilter=waterField.uWave.value.minFilter=LinearFilter
waterField.uWave.value.needsUpdate=true

export function isWet(x:number,z:number){
  const {s,lat}=toLocal(x,z)
  if(s>S_PORTAL && Math.abs(lat)>LANE_HALF)return false
  if(lat < -ROAD_HALF)return bankHeight(lat,s)<0
  return lat>ROAD_HALF || roadHeight(lat,s)<0
}
export class Ripples {
  height=new Float32Array(count)
  velocity=new Float32Array(count)
  // 足跡から巻き上がる泥。波と同じ格子を使い、水滴では舞い上げない。
  private silt=new Float32Array(count)
  private nextSilt=new Float32Array(count)
  private origin=new Vector2(1000,1000)
  private last=new Vector2(1000,1000)
  private walk=0
  private foot=1
  private drop=0
  private time=0
  private r=rng(673)
  private move(x:number,z:number){
    const ox=Math.round(x/cell)-N/2,oz=Math.round(z/cell)-N/2
    const dx=ox-this.origin.x, dz=oz-this.origin.y
    if(Math.abs(dx)<12&&Math.abs(dz)<12)return
    for(const a of [this.height,this.velocity,this.silt]){
      if(Math.abs(dx)>=N||Math.abs(dz)>=N){a.fill(0);continue}
      const shift=dz*N+dx
      a.copyWithin(Math.max(-shift,0),Math.max(shift,0),count+Math.min(shift,0))
      if(dz>0)a.fill(0,(N-dz)*N)
      if(dz<0)a.fill(0,0,-dz*N)
      for(let j=0;j<count;j+=N){
        if(dx>0)a.fill(0,j+N-dx,j+N)
        if(dx<0)a.fill(0,j,j-dx)
      }
    }
    this.origin.set(ox,oz)
    waterField.uWaveOrigin.value.copy(this.origin).multiplyScalar(cell)
  }
  disturb(x:number,z:number,force:number){
    const px=Math.round(x/cell-this.origin.x),pz=Math.round(z/cell-this.origin.y)
    if(px<2||px>=N-2||pz<2||pz>=N-2)return
    const i=pz*N+px
    if(force>.5){
      for(let dz=-2;dz<=2;dz++)for(let dx=-2;dx<=2;dx++){
        const j=i+dx+dz*N
        this.silt[j]=Math.max(this.silt[j],Math.max(0,1-(dx*dx+dz*dz)*.175))
      }
    }
    this.velocity[i]-=force
    for(const d of [-1,1,N,-N])this.velocity[i+d]-=force*.38
  }
  private step(){
    const a=this.height,v=this.velocity,b=this.silt,next=this.nextSilt
    for(let i=N+1;i<count-N-1;i++){
      const x=i%N
      if(x===0||x===N-1)continue
      // CFL 安定条件を満たす5点ラプラシアン、端で吸収
      const damp=(x<6||x>N-7||i<6*N||i>count-6*N)?.78:.964
      // 30 Hzで拡散・沈降。東向きの弱い流れを少し加える。
      next[i]=x<2||x>N-3?0:.81*b[i]+.052*b[i-1]+.034*b[i+1]+.043*(b[i-N]+b[i+N])
      v[i]=damp*(v[i]+.33*(a[i-1]+a[i+1]+a[i+N]+a[i-N]-4*a[i]))
    }
    this.silt=next
    this.nextSilt=b
    for(let i=0;i<count;i++)a[i]=(a[i]+v[i])*.995
  }
  update(x:number,y:number,z:number,dt:number){
    this.move(x,z)
    const dx=x-this.last.x,dz=z-this.last.y,d=Math.hypot(dx,dz)
    if(d<1&&y<2.05)this.walk+=d
    if(this.walk>.58&&d>.001){
      this.walk=0
      const px=x+dz/d*this.foot*.12,pz=z-dx/d*this.foot*.12
      if(isWet(px,pz))this.disturb(px,pz,.92)
      this.foot*=-1
    }
    this.last.set(x,z)
    this.drop-=dt
    if(this.drop<0){
      // しずくは 1 滴ずつ、間をあけて落とす（続けて落とすとアメンボの跡のように見える）
      this.drop=7+this.r()*9
      const px=x+(this.r()-.5)*8,pz=z+(this.r()-.5)*8
      if(isWet(px,pz))this.disturb(px,pz,.19)
    }
    this.time+=Math.min(dt,.1)
    if(this.time<1/30)return
    while(this.time>=1/30){this.step();this.time-=1/30}
    const a=this.height, tex=waterField.uWave.value
    const out=tex.image.data as Uint8Array
    const encode=(v:number)=>Math.max(0,Math.min(255,Math.round(128+v*200)))
    for(let i=N;i<count-N;i++){
      out[i*4]=encode(a[i-1]-a[i+1])
      out[i*4+1]=encode(a[i-N]-a[i+N])
      out[i*4+2]=encode(a[i])
      out[i*4+3]=128+Math.min(127,Math.round(this.silt[i]*430))
    }
    tex.needsUpdate=true
  }
}

export const waveShader=`
uniform sampler2D uWave;
uniform vec2 uWaveOrigin;
vec4 waveAt(vec2 point){
  vec2 uv=(point-uWaveOrigin)/10.24+.00390625;
  float edge=max(abs(uv.x-.5),abs(uv.y-.5));
  return (texture2D(uWave,uv)-.50196)*(1.-smoothstep(.39,.5,edge));
}`

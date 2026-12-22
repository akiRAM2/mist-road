import { useDetail } from '../shared/quality'
import { useMemo } from 'react'
import { CanvasTexture, DoubleSide, MeshStandardMaterial, SRGBColorSpace } from 'three'
import { TUNNEL_HALF, frameAt, rng, toWorld } from '../shared/constants'
import { clipToWater, makeRetroMaterial, grimed } from '../rendering/materials'
import { Batch } from '../tunnel/tunnelDetails'

type V=[number,number,number]
const stop=119
function bikeFrame(){
  const b=new Batch()
  b.setFrame(24,2.55,-.139,1.18,.52,-.088)
  return b
}
function bicycle(){
  const b=bikeFrame()
  const steel='#908572', tyre='#292625', rust='#994a21', paint='#8a2118'
  const wheel=(x:number)=>{
    const point=(a:number,t:number):V=>[x+t*Math.sin(a),t*Math.cos(a),.005]
    for(let i=0;i<32;i++){
      const a=i*Math.PI/16,d=(i+1)*Math.PI/16
      b.line(point(a,.32),point(d,.32),.023,tyre)
      b.line(point(a,.29),point(d,.29),.012,i%5?steel:rust)
      if(i%2===0)b.line([x,0,0],point(a,.29),.0025,steel)
      if(i<8||i>23)b.line(point(a,.352),point(d,.352),.018,steel)
    }
    b.line([x,0,-.05],[x,0,.05],.028,rust)
  }
  wheel(-.53);wheel(.53)
  b.curve([[-.53,0,0],[-.15,.46,0],[0,-.042,0],[-.53,0,0]],.016,steel)
  b.curve([[.53,0,0],[.37,.51,0],[.34,.66,0]],.025,paint)
  b.curve([[.415,.38,0],[.12,.016,0],[0,-.042,0],[-.19,.57,0]],.028,paint)
  b.curve([[.38,.49,0],[.085,.166,0],[-.076,.148,0]],.018,paint)
  b.oval([-.21,.58,0],[.143,.045,.074],tyre)
  b.curve([[.25,.65,-.26],[.395,.68,-.185],[.39,.66,.18],[.25,.65,.26]],.015,steel)
  b.line([-.51,0,0],[-.58,.39,0],.009,steel)
  b.block([-.5,.39,0],[.4,.031,.17],steel)
  b.oval([-.73,.37,0],[.04,.04,.062],paint)
  b.oval([0,-.04,0],[.082,.082,.016],rust)
  b.line([0,-.04,.03],[.09,-.18,.04],.012,steel)
  b.block([.09,-.18,.073],[.076,.025,.104],tyre)
  for(let i=0;i<=6;i++){
    const t=i/6
    b.curve([[.49+.27*t,.67,-.15],[.52+.22*t,.43,-.127],[.52+.22*t,.43,.127],[.49+.27*t,.67,.15]],.006,steel)
  }
  for(let i=0;i<=4;i++){
    const h=.43+.06*i
    b.curve([[.49,h,-.15],[.76,h,-.15],[.76,h,.15],[.49,h,.15],[.49,h,-.15]],.006,rust)
  }
  // 空の籠。古い針金だけが外側に折れ曲がっている。
  b.curve([[.67,.67,.15],[.76,.72,.17],[.78,.61,.21],[.81,.57,.22]],.004,rust)
  return b.finish()
}

function prints(){
  const canvas=document.createElement('canvas')
  canvas.width=896;canvas.height=512
  const c=canvas.getContext('2d')!
  const r=rng(414)
  for(const [x,y,angle,side] of [[134,335,-.8,1],[390,251,-.22,1],[538,191,.25,-1],[778,108,.51,1]]){
    c.save();c.translate(x,y);c.rotate(angle);c.scale(side,1)
    c.fillStyle='#412419'
    const dab=(x:number,y:number,w:number,h:number,rot:number)=>{
      c.beginPath();c.ellipse(x,y,w,h,rot,0,Math.PI*2);c.fill()
    }
    dab(0,0,24,22,-.24)
    dab(10,17,13,16,.65)
    dab(-14,12,9,17,-.15)
    for(const [i,h] of [30,44,48,41].entries()){
      const x=(i-1.5)*13
      dab(x*1.24,-22-h*.46,4.6,h*.5,x*.013)
      dab(x*1.5,-25-h,4.9,6.6,x*.014)
    }
    dab(-34,-4,7,23,-.92)
    c.globalAlpha=.3
    for(let j=0;j<90;j++)c.fillRect(r()*43-22,r()*32-7,.3+r()*1.9,r()**3*172)
    c.restore()
  }
  c.globalCompositeOperation='destination-out'
  for(let i=0;i<30000;i++)c.fillRect(r()*896,r()*512,r()*4,r()*6)
  const map=new CanvasTexture(canvas)
  map.colorSpace=SRGBColorSpace
  return map
}
export function SunkenBicycle(){
  const bike=useMemo(bicycle,[])
  const metal=useMemo(()=>clipToWater(grimed(new MeshStandardMaterial({vertexColors:true,color:"#af967d",roughness:.72,side:DoubleSide})),1,'cycle'),[])
  const lens=useMemo(()=>{
    const b=bikeFrame()
    b.oval([-.762,.376,-.012],[.012,.03,.041],'#d21c08',[0,-.42,0])
    return {geometry:b.finish(),material:clipToWater(makeRetroMaterial({retro:.94,vertexColors:true,returnGain:4.3}),1,'cycle-lens')}
  },[])
  const ref=useDetail(24,2.55,18)
  return <group name="sunken-bicycle" ref={ref}>
    <mesh material={metal} geometry={bike} receiveShadow castShadow/>
    <mesh {...lens}/>
  </group>
}
export function Missing({side}:{side:1|-1}){
  const print=useMemo(()=>clipToWater(new MeshStandardMaterial({map:prints(),transparent:true,opacity:.84,depthWrite:false}),1,'handprints'),[])
  return <>
    {side===1&&<mesh material={print} position={toWorld(.105-TUNNEL_HALF,stop,1.49)} rotation={[0,frameAt(stop).yaw+Math.PI/2,0]}>
      <planeGeometry args={[1.93,1.19]}/>
    </mesh>}
  </>
}

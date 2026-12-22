import { weatheredMetalTexture } from '../rendering/textures'
import { useDetail } from '../shared/quality'
import { useMemo } from 'react'
import { DoubleSide, MeshStandardMaterial } from 'three'
import { roadHeight } from '../shared/constants'
import { appendCacheKey, clipToWater, makeRetroMaterial } from '../rendering/materials'
import { Batch } from './tunnelDetails'

// 鋼管の脚と反射シートを別々にまとめ、三台とも二回で描く。
function build() {
  const steel = new Batch(), foil = new Batch()
  const paint = '#c05518', edge = '#dd742b', dark = '#191615', rust = '#633622'
  for (const [s,lat,yaw,fallen] of [[43.37,-1.66,.29,0],[45.44,1.37,-.59,0],[41.44,-1.71,-.74,1]]) {
    const floor = roadHeight(lat,s)
    const slope = (roadHeight(lat+.72,s)-roadHeight(lat-.72,s))/1.44
    const spread = fallen ? .108 : .29
    // 倒れた一台は四隅を轍の高さに合わせる。
    const pitch = fallen ? -1.69 : (lat<0 ? -.028 : -.026)
    for (const batch of [steel,foil]) {
      batch.setFrame(s,lat,floor + (fallen ? .124 : -.019),yaw,pitch,fallen ? .24 : slope*Math.cos(yaw))
    }
    steel.block([0,.901,0],[1.78,.041,.043],edge)
    for (const sign of [-1,1]) {
      const x = sign*.852
      steel.block([x,.876,0],[.057,.085,.084],paint)
      steel.line([x-.034,.872,0],[x+.034,.872,0],.013,rust)
      steel.block([sign*.574,.84,.018],[.044,.14,.02],edge)
      steel.oval([sign*.574,.789,.041],[.011,.011,.006],'#998572')
      for(const dir of [-1,1]) {
        const z=dir*spread
        const tilt = -dir*Math.atan((spread-.024)/.86)
        const angle: [number,number,number] = [tilt,0,0]
        steel.block([x,.446,(z+dir*.024)/2],[.036,Math.hypot(.872,spread-.024),.034],paint,angle)
        steel.block([x,.026,z],[.042,.057,.041],dark,angle)
      }
      steel.block([x,.357,0],[.019,.021,spread*1.24+.037],paint)
      steel.block([0,.113,sign*spread*.89],[1.721,.031,.028],paint)
    }
    steel.block([0,.686,0],[1.536,.231,.033],paint)
    // 黒い斜線は光を返さない。色の境目で面を分け、表裏とも同じ縞にする。
    for (const side of [-1,1]) {
      const z = side*.0175
      // 黄黒のトラ柄。45度・等幅の帯を板の左右端で切り取り、左右対称に並べる。
      const X=.749, y0=.588, y1=.783, h=y1-y0, w=.13
      const clip=(poly:[number,number][], x:number, keepRight:boolean)=>{
        const out:[number,number][]=[]
        for(let k=0;k<poly.length;k++){
          const a=poly[k], b=poly[(k+1)%poly.length]
          const ina=keepRight ? a[0]>=x : a[0]<=x, inb=keepRight ? b[0]>=x : b[0]<=x
          if(ina) out.push(a)
          if(ina!==inb){const t=(x-a[0])/(b[0]-a[0]); out.push([x,a[1]+(b[1]-a[1])*t])}
        }
        return out
      }
      for (let k=-9;k<=8;k++) {
        const a=k*w-h/2
        let poly:[number,number][]=[[a,y0],[a+w,y0],[a+w+h,y1],[a+h,y1]]
        poly=clip(clip(poly,-X,true),X,false)
        if(poly.length<3) continue
        const yellow=((k%2)+2)%2===0
        const batch=yellow ? foil : steel
        for(let j=1;j+1<poly.length;j++){
          const p0=poly[0], p1=poly[j], p2=poly[j+1]
          batch.quad([p0[0],p0[1],z],[p1[0],p1[1],z],[p2[0],p2[1],z],[p2[0],p2[1],z],yellow?'#e8b81c':'#121110')
        }
      }
      for (const x of [-.724,.724]) steel.oval([x,.685,z],[.009,.009,.004],rust)
    }
  }
  return [steel,foil].map((batch,i)=>{
    const props={vertexColors:true,side:DoubleSide,map:weatheredMetalTexture(),bumpMap:weatheredMetalTexture(),bumpScale:.5}
    const mat=clipToWater(i ? makeRetroMaterial({...props,retro:.96,roughness:.5,returnGain:2.6})
      : new MeshStandardMaterial({...props,roughness:.68,metalness:.25}),1,'barricade-'+i)
    const prev=mat.onBeforeCompile
    mat.onBeforeCompile=(shader,renderer)=>{
      prev.call(mat,shader,renderer)
      shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',`
        #include <color_fragment>
        vec2 panel=vec2(vWp.x+.63*vWp.z,vWp.y+.19*vWp.z);
        float chip=texture2D(uMist,panel*vec2(2.4,6.5)).g;
        float patina=texture2D(uMist,panel*vec2(1.53,.48)).r;
        float mud=1.-smoothstep(.01,.42,vWp.y+.27*(patina-.5));
        diffuseColor.rgb*=mix(vec3(1.),vec3(.19,.10,.065),
          clamp(.83*mud+.65*smoothstep(.63,.8,chip+.39*(patina-.5)),0.,1.));
      `)
    }
    return {geometry:batch.finish(), material:appendCacheKey(mat,'barrier')}
  })
}

export function Barriers() {
  const parts=useMemo(build,[])
  const ref=useDetail(43,0,27)
  return <group name="road-closed" ref={ref}>{parts.map((part,i)=>
    <mesh key={i} {...part} castShadow receiveShadow/>)}</group>
}

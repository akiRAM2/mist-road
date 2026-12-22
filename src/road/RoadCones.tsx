import { weatheredMetalTexture } from '../rendering/textures'
import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import {
  BufferGeometry, Color, DoubleSide, Float32BufferAttribute, InstancedMesh,
  MeshStandardMaterial, Object3D, type Matrix4,
} from 'three'
import { footprintHeight, frameAt, roadHeight, toWorld } from '../shared/constants'
import { appendCacheKey, clipToWater, makeRetroMaterial } from '../rendering/materials'

// 距離、横位置、向き、傾き（度）。横倒しは底板の縁と口が地面に触れるように置く。
const sites = [
  [12.8, 1.05, .32, -5], [14.46, 1.15, -1.44, 102],
  [16.8, -1.93, .8, 4], [21.4, 1.1, -1.05, 14],
  [25.25, -.95, -2.39, 103], [25.9, .55, 2.11, 28],
  [34.8, -2.06, 1.53, 102],
  [43.4, 1.36, .26, 5], [44.18, 2.16, 1.22, 23], [45.45, -1.48, .4, -4],
  [49.25, -.84, -1.33, 103],
  [60.1, 1.37, .54, 2], [62.45, -.78, -1.25, 103],
  [73.75, -1.42, 1.24, 102], [77.36, -.95, -.46, 6],
  [82.31, 1.29, .78, 29], [83.45, 1.55, -.54, 101],
  [102, -1.54, -.31, -2], [110.24, 1.22, 2.54, 103],
  [130.24, -1.53, 1.51, 103], [134.8, 1.51, -.35, 3],
  [141.61, -1.21, -1.45, 6], [142.7, 1.28, -1.11, 103], [143.72, 1.51, .42, 9],
]
export function conePoses(){
  const o = new Object3D()
  return sites.map(([s,lat,angle,tilt])=>{
    const floor=tilt>90?roadHeight(lat,s):footprintHeight(lat,s,.16)
    let pitch=tilt*Math.PI/180
    if(tilt>90){
      const tip=roadHeight(lat+.69*Math.sin(angle),s-.69*Math.cos(angle))
      pitch=Math.PI/2+Math.asin((.157+floor-tip)/.655)
    }
    const lift=.19*Math.abs(Math.sin(pitch))-(tilt>90?.048*Math.cos(pitch):0)
    o.position.set(...toWorld(lat,s,floor+lift-.016))
    o.rotation.set(pitch,frameAt(s).yaw+angle,0,'YXZ')
    o.updateMatrix()
    return o.matrix.clone()
  })
}
const poses = conePoses

// 高さ 70cm。面取りしたゴム台座、退色した樹脂、巻き返した中空の口。
// 同じ断面から帯を別に切り出すため樹脂の上に重なる面はない。
function shell(tape:boolean){
  const p:number[]=[],rgb:number[]=[],idx:number[]=[]
  const count=24
  function strip(profile:[number,number,string][],square=false){
    let prev=-1
    for(const [y,r,color] of profile){
      const start=p.length/3, c=new Color(color)
      for(let j=0;j<count;j++){
        const a=2*Math.PI*j/count
        const x=Math.sin(a),z=Math.cos(a)
        const rad=square?r/Math.max(Math.abs(x),Math.abs(z),.753*(Math.abs(x)+Math.abs(z))):r
        p.push(rad*x,y,rad*z)
        rgb.push(c.r,c.g,c.b)
        if(prev<0)continue
        const k=(j+1)%count
        idx.push(prev+j,prev+k,start+j, start+j,prev+k,start+k)
      }
      prev=start
    }
  }
  const red='#942812',lip='#af371d',rubber='#282322'
  const R=(y:number)=>.147-(y-.08)*.188
  if(!tape){
    strip([[0,.018,'#0e0b09'],[0,.181,rubber],[.009,.19,rubber],[.044,.19,'#322d28'],
      [.052,.181,'#423931'],[.052,.049,'#231f1c']],true)
    strip([[.051,.165,'#401d10'],[.058,.161,'#7d2910'],[.066,.16,lip],[.073,.149,red],[.08,.147,red]])
    strip([[.64,R(.64),red],[.661,.039,red],[.689,.039,red],[.695,.042,lip],[.7,.038,lip],
      [.7,.028,'#80220d'],[.691,.026,'#44160c'],[.59,.03,'#140c08'],[.57,.001,'#090503']])
  }
  for(const [a,b,band] of [[.08,.226,0],[.226,.326,1],[.326,.418,0],[.418,.516,1],[.516,.64,0]]){
    if(!!band!==tape)continue
    const color=tape?'#edece4':red
    strip([[a,R(a),color],[b,R(b),color]])
  }
  const geo=new BufferGeometry()
  geo.setAttribute('position',new Float32BufferAttribute(p,3))
  geo.setAttribute('color',new Float32BufferAttribute(rgb,3))
  geo.setIndex(idx)
  geo.computeVertexNormals()
  return geo
}

function Row({geo,mat,matrices,shadow}:{
  geo:BufferGeometry; mat:MeshStandardMaterial; matrices:Matrix4[]; shadow:boolean
}){
  const ref=useRef<InstancedMesh>(null)
  const last=useRef(Infinity)
  useFrame(({camera})=>{
    const mesh=ref.current!
    const z=camera.matrixWorld.elements[14]
    if(Math.abs(z-last.current)<3)return
    last.current=z
    let count=0
    for(const m of matrices){
      if(Math.abs(m.elements[14]-z)<43)mesh.setMatrixAt(count++,m)
    }
    mesh.count=count
    mesh.instanceMatrix.needsUpdate=true
    mesh.computeBoundingSphere()
  })
  return <instancedMesh ref={ref} args={[geo,mat,matrices.length]} castShadow={shadow} receiveShadow={shadow}/>
}
export function RoadCones(){
  const batches=useMemo(()=>{
    const matrices=poses()
    return [false,true].map(tape=>{
      const geo=shell(tape)
      const raw=tape
        ? makeRetroMaterial({retro:.965,roughness:.305,metalness:.105,vertexColors:true})
        : new MeshStandardMaterial({roughness:.69,vertexColors:true,side:DoubleSide,map:weatheredMetalTexture(),bumpMap:weatheredMetalTexture(),bumpScale:.4})
      const mat=clipToWater(raw,1,tape?'cone-ring':'cone-shell')
      const prev=mat.onBeforeCompile
      mat.onBeforeCompile=(shader,renderer)=>{
        prev.call(mat,shader,renderer)
        // 視点と離れた街灯からの光は弱め、手にあるライトの戻りを残す。
        if(tape){
          const sample='getSpotLightInfo( spotLight, geometryPosition, directLight );'
          shader.fragmentShader=shader.fragmentShader.replace(sample,sample+`
            // 近距離は元の色と汚れが残るように抑え、遠くほど白帯の輝きを強くする。
            directLight.color*=mix(.09,mix(.78,1.06,smoothstep(2.4,4.9,length(vViewPosition))),
              smoothstep(.918,.996,dot(retroDir,directLight.direction)));
          `)
        }
        shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',`
          #include <color_fragment>
          vec2 coord=vec2(vWp.x+vWp.z*.82,abs(vWp.y)+vWp.z*.13);
          vec2 stain=texture2D(uMist,coord*vec2(1.26,.61)).rg;
          float sludge=1.-smoothstep(.085,.29,abs(vWp.y)+.18*(stain.y-.5));
          float wear=smoothstep(.54,.72,stain.r+.25*(stain.y-.5));
          float cut=smoothstep(.66,.83,texture2D(uMist,coord*vec2(1.8,6.2)).g+.12*wear);
          diffuseColor.rgb*=1.-.59*cut;
          ${tape?'diffuseColor.rgb*=1.-.37*max(wear,cut)*(1.-smoothstep(2.,5.,length(vViewPosition)));':''}
          diffuseColor.rgb*=mix(vec3(1.),vec3(.18,.135,.08),clamp(.83*sludge+.68*wear,0.,1.));
          `)
      }

      return {geo,mat:appendCacheKey(mat,tape?'cone-ring':'cone-shell'),matrices}
    })
  },[])
  return <>{batches.map(({geo,mat,matrices},i)=>
    <Row key={i} geo={geo} mat={mat} matrices={matrices} shadow/>)}</>
}

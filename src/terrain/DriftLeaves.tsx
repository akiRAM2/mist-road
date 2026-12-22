import { useLayoutEffect, useMemo, useRef } from 'react'
import { BufferGeometry, Color, Float32BufferAttribute, InstancedMesh, MeshLambertMaterial, Object3D } from 'three'
import { bankHeight, hillHeight, LANE_HALF, rng, ROAD_HALF, roadHeight, S_COLLAPSE, S_PORTAL, toLocal, toWorld, WATER_Y } from '../shared/constants'
import { compact, useNearby } from '../shared/quality'
import { appendCacheKey, worldPatch } from '../rendering/materials'
import { waterWindGLSL } from '../rendering/wind'

// 主脈を折り目にした一枚の葉。両端を水面からわずかに浮かせる。
function leafGeometry(){
  const p:number[]=[], uv:number[]=[], indices:number[]=[]
  for(const [row,[t,width,h]] of [[0,.03,.002],[.19,.77,.0005],[.42,1,0],[.74,.64,.001],[1,.015,.005]].entries()){
    for(const k of [-1,0,1]){
      p.push(t-.5,h+Math.abs(k)*width*.0026,(k*width*(k<0 ? .48 : .52)+t*t*.14))
      uv.push(t,k)
    }
    if(row)for(let a=row*3-3;a<row*3-1;a++)indices.push(a,a+1,a+3,a+3,a+1,a+4)
  }
  const g=new BufferGeometry()
  g.setAttribute('position',new Float32BufferAttribute(p,3))
  g.setAttribute('uv',new Float32BufferAttribute(uv,2))
  g.setIndex(indices)
  g.computeVertexNormals()
  return g
}

function deadLeaf(){
  const mat=worldPatch(new MeshLambertMaterial(),{key:'debris'})
  const patch=mat.onBeforeCompile
  mat.onBeforeCompile=(shader,renderer)=>{
    patch.call(mat,shader,renderer)
    shader.vertexShader=waterWindGLSL+'varying vec3 vLeaf;\n'+shader.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      vec2 origin=instanceMatrix[3].xz;
      float seed=fract(dot(origin,vec2(13.071,7.437)));
      vLeaf=vec3(uv,seed);
      float drift=uAir.x*.61+dot(origin,vec2(.84,.27))+seed*2.;
      transformed.xz+=vec2(.18*sin(drift),.26*cos(.74*drift));
      transformed.z+=(seed-.5)*uv.x*uv.x*.62;
      transformed.y+=windHeight(origin)+.0016*uv.y*sin(drift);
    `)
    shader.fragmentShader='varying vec3 vLeaf;\n'+shader.fragmentShader.replace('#include <color_fragment>',`
      #include <color_fragment>
      vec2 mottling=texture2D(uMist,vLeaf.xy*vec2(.23,.034)+vLeaf.z*vec2(.81,.69)).rg;
      float detail=1.-smoothstep(.16,.55,fwidth(vLeaf.y));
      float vein=1.-smoothstep(.008,.11,abs(vLeaf.y));
      float rib=abs(fract(vLeaf.x*(6.+3.*vLeaf.z)-.82*abs(vLeaf.y)+.13*mottling.y)-.5);
      vein+=.49*(1.-smoothstep(.02,.122,rib))*(1.-abs(vLeaf.y));
      float edge=smoothstep(.52,1.,abs(vLeaf.y)+.28*(mottling.y-.5));
      float stain=smoothstep(.43,.71,mottling.x+.21*(mottling.y-.5));
      diffuseColor.rgb*=mix(vec3(1.),vec3(.31,.20,.11),.58*stain+.4*edge);
      diffuseColor.rgb*=.82+.33*mottling.y+.41*vein*detail;
    `)
  }
  return appendCacheKey(mat,'drift-leaf')
}

const nearBank=870, offshore=410, inTunnel=230
const count=nearBank+offshore+inTunnel
const colors=['#a16b33','#946234','#b08949','#80623b','#714931','#8c7944','#785332','#b49858']

export function DriftLeaves(){
  const ref=useRef<InstancedMesh>(null)
  useNearby(()=>[ref.current],compact?16:24,2,true)
  const geo=useMemo(leafGeometry,[])
  const mat=useMemo(deadLeaf,[])
  useLayoutEffect(()=>{
    const mesh=ref.current!
    const r=rng(8317),o=new Object3D(),c=new Color()
    let i=0
    // 水際には吹き寄せと単独の葉を混ぜる。奥の沼と隧道内は密度を下げる。
    for(const [area,n] of [nearBank,offshore,inTunnel].entries()){
      const end=i+n
      for(let tries=0;i<end&&tries<n*16;tries++){
        const tunnel=area===2
        const s0=tunnel?S_PORTAL+1+r()*(S_COLLAPSE-S_PORTAL-6):1+r()*(S_PORTAL-2.8)
        const lat0=tunnel?(r()-.35)*2.7:area===0 ? .55+r()*5.45:(r()<.3?-1:1)*(5.8+r()*9)
        const group=r()<.34?2+Math.floor(r()*4):1
        const yaw=r()*Math.PI*2
        for(let k=0;k<group&&i<end;k++){
          const s=s0+(k?r()-.5:0),lat=lat0+(k?(r()-.5)*.58:0)
          const [x,,z]=toWorld(lat,s)
          const local=toLocal(x,z)
          if(Math.abs(local.s-s)>2.5||tunnel&&Math.abs(local.lat)>LANE_HALF-.13)continue
          const ground=local.lat< -ROAD_HALF?bankHeight(local.lat,local.s):
            local.lat>ROAD_HALF?-.25:roadHeight(local.lat,local.s)
          if(ground>WATER_Y-.014||(!tunnel&&hillHeight(x,z)>-.2))continue
          const length=.065+.094*r()**1.3
          o.position.set(x,WATER_Y+.004+r()*.001,z)
          o.rotation.y=yaw+(r()-.5)*2.7
          o.scale.set(length,1,length*(.17+.31*r()))
          o.updateMatrix()
          mesh.setMatrixAt(i,o.matrix)
          mesh.setColorAt(i++,c.set(colors[Math.floor(r()*colors.length)]).multiplyScalar(.57+.66*r()))
        }
      }
    }
    mesh.count=i
    mesh.instanceMatrix.needsUpdate=true
    if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true
    mesh.computeBoundingSphere()
  },[])
  return <instancedMesh name="swamp-drift-leaves" ref={ref} args={[geo,mat,count]} userData={{swampSkipReflection:true}} receiveShadow renderOrder={3}/>
}

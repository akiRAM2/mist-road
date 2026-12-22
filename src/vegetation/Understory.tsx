import { compact, useNearby } from '../shared/quality'
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useLoader } from '@react-three/fiber'
import { useXRift } from '@xrift/world-components'
import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, FileLoader, InstancedMesh, InterleavedBuffer,
  InterleavedBufferAttribute, MeshStandardMaterial, Object3D, RepeatWrapping, SRGBColorSpace, TextureLoader,
} from 'three'
import { S_PORTAL, bankHeight, frameAt, hillHeight, rng, toWorld } from '../shared/constants'
import { worldPatch } from '../rendering/materials'
import { rockGeometry, rockMaterial } from '../terrain/rocks'
import { surface, neutral, soil } from '../rendering/weathering'

function unpack(data: ArrayBuffer){
  let offset=0
  return [0,1,2].map(()=>{
    const [n,count]=new Uint32Array(data,offset,2)
    offset+=8
    const v=new InterleavedBuffer(new Float32Array(data,offset,n*8),8)
    offset+=n*32
    const g=new BufferGeometry()
    g.setAttribute('position',new InterleavedBufferAttribute(v,3,0))
    g.setAttribute('normal',new InterleavedBufferAttribute(v,3,3))
    g.setAttribute('uv',new InterleavedBufferAttribute(v,2,6))
    g.setIndex(new BufferAttribute(new Uint16Array(new Uint32Array(data,offset,count)),1))
    offset+=count*4
    return g
  })
}

export function WeatherMap(){
  const { baseUrl }=useXRift()
  const [map,peat,normal,soilMap,soilNormal,g2Map,g2Normal]=useLoader(TextureLoader,['weathering','peat','peat-normal','soil','soil-normal','ground2','ground2-normal'].map(n=>baseUrl+n+'.webp'))
  useLayoutEffect(()=>{
    map.colorSpace=SRGBColorSpace
    map.anisotropy=4
    map.needsUpdate=true
    peat.colorSpace=SRGBColorSpace
    soilMap.colorSpace=SRGBColorSpace
    for(const t of [soilMap,soilNormal]){t.anisotropy=8;t.needsUpdate=true}
    soil.uSoil.value=soilMap
    g2Map.colorSpace=SRGBColorSpace
    for(const t of [g2Map,g2Normal]){t.anisotropy=8;t.needsUpdate=true}
    soil.uGround2.value=g2Map
    soil.uGround2Normal.value=g2Normal
    soil.uSoilNormal.value=soilNormal
    for(const t of [peat,normal]){
      t.wrapS=t.wrapT=RepeatWrapping
      t.anisotropy=4
      t.needsUpdate=true
    }
    soil.uPeat.value=peat
    soil.uPeatNormal.value=normal
    surface.value=map
    return ()=>{if(surface.value===map)surface.value=neutral}
  },[g2Map,g2Normal,map,normal,peat,soilMap,soilNormal])
  return null
}

export function Understory(){
  const {baseUrl}=useXRift()
  const data=useLoader(FileLoader,baseUrl+'understory.bin',l=>l.setResponseType('arraybuffer'))
  const textures=useLoader(TextureLoader,['bracken','rush','stone'].map(n=>baseUrl+n+'.webp'))
  const refs=useRef<InstancedMesh[]>([])
  useNearby(()=>refs.current,18,3)
  // 後ろの 2 つは坑門の両脇の土砂斜面に茂らせる草（石積みの縁と斜面の継ぎ目を隠す）
  const PORTAL=compact?[26,40]:[44,70]
  const counts=compact?[66+PORTAL[0],180+PORTAL[1],24]:[106+PORTAL[0],268+PORTAL[1],39]
  const assets=useMemo(()=>{
    const geometry=unpack(data as ArrayBuffer)
    return geometry.map((geo,i)=>{
      const map=textures[i]
      map.flipY=false
      map.colorSpace=SRGBColorSpace
      map.needsUpdate=true
      const mat=worldPatch(new MeshStandardMaterial({
        map,side:DoubleSide,roughness:.72,alphaTest:i<2?.37:0,
        bumpMap:i===2?map:null,bumpScale:.026
      }),{clip:1,key:'bank-plants'})
      return {geo,mat}
    })
  },[data,textures])
  // 岩は 4 通りの形を作り、配置を順に振り分ける
  const rocks=useMemo(()=>{
    const mat=rockMaterial()
    return [11,23,37,52].map(seed=>({geo:rockGeometry(seed,compact?14:22),mat}))
  },[])
  useEffect(()=>()=>{assets.forEach(a=>{a.geo.dispose();a.mat.dispose()});rocks.forEach(a=>a.geo.dispose());rocks[0].mat.dispose()},[assets,rocks])
  const rockRefs=useRef<InstancedMesh[]>([])
  useNearby(()=>rockRefs.current,18,3)
  useLayoutEffect(()=>{
    const r=rng(589),o=new Object3D(),c=new Color()
    const total=[0,1,2].map(i=>i<2?refs.current[i].count:counts[2])
    rockRefs.current.forEach(m=>{m.count=0})
    total.forEach((n,i)=>{
      const m0=refs.current[i]
      for(let j=0;j<n;j++){
        const m=i<2?m0:rockRefs.current[j%4]
        const k=i<2?j:m.count++
        if(i<2&&j>=n-PORTAL[i]){
          // 坑門の脇：壁の足元と斜面の下半分に密に、上ほどまばらに
          const pf=frameAt(S_PORTAL)
          const side=r()<.5?-1:1
          const l=side*(3.4+Math.pow(r(),1.4)*(side>0?9:8.5))
          const zf=-.2+Math.pow(r(),1.6)*6.5
          const x=pf.x+pf.rx*l-pf.tx*zf, z=pf.z+pf.rz*l-pf.tz*zf
          const y=hillHeight(x,z)
          const size=(i===0?.9+r()*1.4:1.1+r()*1.7)*(y<.2?1.15:1)
          o.position.set(x,Math.max(y,-.05)-.03,z)
          o.rotation.set(.22*r()-.11,r()*6.283,.22*r()-.11)
          o.scale.set(size,size*(.85+.5*r()),size)
          o.updateMatrix(); m.setMatrixAt(k,o.matrix)
          c.setRGB(.55+r()*.35,.6+r()*.3,.5+r()*.3); m.setColorAt(k,c)
          continue
        }
        const pool=j%5===0
        const s=pool?12+r()*32:-1.5+r()*46.5
        let lat=pool?4.8+r()*4:-2.84-r()*(i===1?.75:2.4)
        if(s>39&&s<42&&lat<0)lat=-2.9-r()*.34
        if(s>6&&s<10&&lat<0)lat-=1.1
        const size=[.62+r()*1.55,.85+r()*1.68,.13+r()*.54][i]
        o.position.set(...toWorld(lat,s,pool?-.04:bankHeight(lat,s)-.015))
        o.rotation.set(.14*r(),r()*6.283,.18*r()-.12)
        o.scale.set(size,size*(.74+.5*r()),size)
        if(i===2)o.scale.multiplyScalar(.85)
        o.updateMatrix()
        m.setMatrixAt(k,o.matrix)
        c.setRGB(.63+r()*.4,.64+r()*.32,.55+r()*.33)
        m.setColorAt(k,i===2?c.lerp(new Color(1,1,1),.6):c)
      }
    })
    for(const m of [...refs.current,...rockRefs.current]){
      m.instanceMatrix.needsUpdate=true
      if(m.instanceColor)m.instanceColor.needsUpdate=true
      m.computeBoundingSphere()
    }
  },[assets,rocks])
  return <>{assets.slice(0,2).map(({geo,mat},i)=><instancedMesh userData={{swampSkipReflection:compact}} key={i} ref={m=>{if(m)refs.current[i]=m}} args={[geo,mat,counts[i]]} receiveShadow />)}
    {rocks.map(({geo,mat},i)=><instancedMesh userData={{swampSkipReflection:compact}} key={'rock'+i} ref={m=>{if(m)rockRefs.current[i]=m}} args={[geo,mat,Math.ceil(counts[2]/4)]} receiveShadow />)}</>
}

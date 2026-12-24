import { useMemo } from 'react'
import { BufferGeometry, Color, DoubleSide, Float32BufferAttribute, MeshLambertMaterial } from 'three'
import { frameAt, rng, S_PORTAL, toLocal, toWorld } from '../shared/constants'
import { treeTextures } from '../rendering/treeTextures'
import { appendCacheKey, worldPatch } from '../rendering/materials'
import { willowGLSL } from '../rendering/wind'

// 沈んだ軽トラ（Props.tsx の TRUCK、横 1.75・道のり 29）を道のり 20〜24 から見たとき、すぐ後ろに垂れる幕は
// 視線の方向へ 5〜10 m 奥へ下げて、車と柳の間に奥行きを出す
const CAR=toWorld(1.75,29)
const CAR_VIEWS=[toWorld(0,20),toWorld(-.65,24)].map(v=>{const dx=CAR[0]-v[0],dz=CAR[2]-v[2],l=Math.hypot(dx,dz);return {x:v[0],z:v[2],dx:dx/l,dz:dz/l,l}})
function behindCar(x:number,z:number):[number,number]{
  if(toLocal(x,z).lat<1.5)return [x,z]
  for(const v of CAR_VIEWS){
    const ox=x-v.x,oz=z-v.z
    const along=ox*v.dx+oz*v.dz, side=ox*v.dz-oz*v.dx
    if(along<v.l-1||along>v.l+8||Math.abs(side)>.58*along)continue
    const h=Math.sin(x*12.9898+z*78.233)*43758.5453
    const push=5+5*(h-Math.floor(h))
    return [x+v.dx*push,z+v.dz*push]
  }
  return [x,z]
}

// 連続したアーチの内側に房を垂らす。半透明を重ねず、切り抜いた葉の奥に隣の枝を透かす。
function curtains(){
  const r=rng(776),p:number[]=[],uv:number[]=[],idx:number[]=[],rgb:number[]=[]
  const col=new Color()
  function hang(x:number,y:number,z:number,a:number,w:number,h:number,far=false){
    ;[x,z]=behindCar(x,z)
    const count=p.length/3,cell=Math.floor(3*r())
    const bend=r()-.5, twist=r()-.5
    const loc=toLocal(x,z)
    if(loc.s>45.6 && Math.abs(loc.lat)<8)return
    if(loc.s>36.3&&loc.s<43&&loc.lat<-.3&&loc.lat>-5.2)h=Math.min(h,y-2.25)
    if(Math.abs(loc.lat)<2.38 && loc.s>0&&loc.s<46) return
    if(Math.abs(loc.lat)<3.6) h=Math.min(h,y-2.9)
    if(Math.hypot(x+2.25,z-.6)<1.7)h=Math.min(h,y-5.85)
    // 銘板正面だけは、門を見上げた瞬間に視線が通る隙間を残す。
    if(loc.s>38&&loc.s<47&&Math.abs(loc.lat)<1.6)return
    if(h<.6)return
    col.setHSL(.20+r()*.06,.12+r()*.20,(far?.07:.11)+r()*.06)
    for(const [i,t] of [0,.18,.58,1].entries()){
      const yaw=a+t*twist
      for(const k of [-1,1]){
        const off=k*w*(.51-.105*t)
        const dx=off*Math.cos(yaw)+bend*t, dz=off*Math.sin(yaw)+.28*Math.sin(t*3.14)
        p.push(x+dx,y-h*t,z+dz)
        uv.push((cell+.5+.49*k)/3,1-t)
        rgb.push(col.r,col.g,col.b)
      }
      const n=count+i*2
      if(i)idx.push(n-2,n-1,n,n,n-1,n+1)
    }
  }
  // 各カーブ内側の幕が、進むにつれて少しずつ開く。
  for(let s=1;s<S_PORTAL-2;s+=1.2+r()*.88){
    for(const k of [-1,1]){
      const f=frameAt(s)
      for(let i=2;i<6;i++){
        const lat=k*(i+.63+r()*.76)
        const [x,,z]=toWorld(lat,s+r()-.5)
        const y=5.6+r()*1.96
        const edge=i>=3
        const bottom=edge?.08+r()*1.92:3.35+r()*1.7
        hang(x,y,z,-f.yaw+(r()-.5)*2.75,1.24+r()*1.01,y-bottom)
      }
    }
  }
  // ほぼ水面に届く枝の塊。路面や写真を撮る立ち位置を避ける。
  for(const [lat,s] of [[3.49,12.8],[-3.57,16],[3.7,24],[-3.38,32.8],[3.56,35.3],[-3.1,43.1]]){
    for(let j=0;j<7;j++){
      const [x,,z]=toWorld(lat+(r()-.5)*1.33,s+(r()-.5)*1.69)
      hang(x,5.58,z,-frameAt(s).yaw+r()-.5,1.2+r(),3.63+r()*1.94)
    }
  }
  for(let j=0;j<185;j++){
    const s=r()*47, lat=(j%2?1:-1)*(6+r()*10)
    const [x,,z]=toWorld(lat,s)
    if(z< -34)continue
    hang(x,6.5+r()*3,z,Math.PI*r(),3+r()*3,6+r()*3,true)
  }
  for(let i=0;i<84;i++){
    const a=i*2.4
    hang(23*Math.cos(a),7.1,-12+30*Math.sin(a),a+1.57,5.5,8.8+r()*1.8,true)
  }
  const g=new BufferGeometry()
  for(const [name,a,stride] of [['position',p,3],['color',rgb,3],['uv',uv,2]] as const)
    g.setAttribute(name,new Float32BufferAttribute(a,stride))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

// 低い樹冠の裏。頂点の高さ・枝先の奥行きは左右別々に変える。
function crown(){
  const p:number[]=[],idx:number[]=[],uv:number[]=[],r=rng(153)
  for(let j=0;j<=36;j++){
    for(let i=0;i<=22;i++){
      const x=(i-11)*2.6, z=18-j*1.68
      const {lat,s}=toLocal(x,z)
      const h=6.55+Math.sin(x*.63+z*.46)*.68+r()*1.23
      p.push(x,h+Math.min(5,Math.max(0,s-40))-Math.min(3.9,Math.abs(lat)*.25),z)
      uv.push(x*.21,z*.17)
      const n=j*23+i
      if(i&&j)idx.push(n-24,n-23,n,n,n-1,n-24)
    }
  }
  const g=new BufferGeometry()
  g.setAttribute('position',new Float32BufferAttribute(p,3))
  g.setAttribute('uv',new Float32BufferAttribute(uv,2))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

export function Canopy(){
  const {leaves,map}=treeTextures()
  const geo=useMemo(curtains,[])
  const top=useMemo(crown,[])
  const mats=useMemo(()=>{
    const leaf=worldPatch(new MeshLambertMaterial({map:leaves,side:DoubleSide,alphaTest:.36,vertexColors:true}),{key:'canopy'})
    const prev=leaf.onBeforeCompile
    leaf.onBeforeCompile=(shader,renderer)=>{
      prev.call(leaf,shader,renderer)
      shader.vertexShader=willowGLSL+shader.vertexShader.replace('#include <begin_vertex>',`
        #include <begin_vertex>
        transformed+=willowWind(position,1.-uv.y);`)
    }
    const roof=worldPatch(new MeshLambertMaterial({map,color:'#090e08',side:DoubleSide}),{key:'crown'})
    // 道幅に沿って樹冠を切り抜く。粗いグリッドの縁を空に出さない。
    const base=roof.onBeforeCompile
    roof.onBeforeCompile=(shader,renderer)=>{
      base.call(roof,shader,renderer)
      shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`
        float edge=texture2D(uDarkMap,(vWp.xz-uDarkBounds.xy)/uDarkBounds.zw).b;
        vec2 clusters=texture2D(uMist,vWp.xz*.105).rg;
        float twig=texture2D(uMist,vWp.xz*vec2(.84,.41)).g;
        if(edge+.75*(clusters.r-.5)+.52*(clusters.g-.5)+.51*(twig-.5)<.57)discard;
        #include <map_fragment>`)
    }
    return {leaf:appendCacheKey(leaf,'canopy-wind'),roof:appendCacheKey(roof,'canopy-roof')}
  },[leaves,map])
  return <>
    <mesh geometry={top} material={mats.roof} renderOrder={2} raycast={()=>null}/>
    <mesh geometry={geo} material={mats.leaf} renderOrder={1} raycast={()=>null}/>
  </>
}

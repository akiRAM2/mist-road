import { weatheredWoodTexture } from '../rendering/textures'
import { useDetail } from '../shared/quality'
import { SIGN_FONT } from '../shared/fonts'
import { brushwood } from '../vegetation/treeGeometry'
import { treeTextures } from '../rendering/treeTextures'
import { useMemo } from 'react'
import { CanvasTexture, DoubleSide, MeshStandardMaterial, SRGBColorSpace } from 'three'
import { rng, footprintHeight } from '../shared/constants'
import { clipToWater, grimed } from '../rendering/materials'
import { Batch } from '../tunnel/tunnelDetails'
import { crateGeometry } from '../start/crate'

const rubber='#151618',paint='#aaa698',iron='#43382f',patina='#845036'
function van(){
  const b=new Batch()
  const r=rng(479)
  b.place(0,0,0)
  b.block([0,.47,-.07],[1.36,.45,3.25],iron)
  b.block([0,.81,-1.13],[1.44,.63,1.16],paint)
  b.block([0,1.64,-1.09],[1.49,.072,1.16],paint)
  b.block([0,1.11,-.522],[1.4,.14,.065],paint)
  b.block([0,1.36,-.525],[1.28,.425,.025],rubber)
  b.block([0,1.36,-.501],[1.19,.365,.012],'#364043')
  b.block([0,1.345,-1.646],[1.33,.55,.028],'#253033',[-.18,0,0])
  b.block([0,.4,1.56],[1.48,.13,.1],rubber)
  b.block([0,.74,1.497],[1.42,.31,.052],paint)
  b.block([0,.87,1.531],[.156,.052,.014],rubber)
  b.block([0,.575,1.549],[.38,.19,.024],iron)
  b.block([0,.576,1.566],[.34,.165,.012],'#b19851')
  for(let j=0;j<8;j++)b.block([-.117+j*.033,.55,1.573],[.014,.041+.023*r(),.005],iron)
  for(let j=0;j<10;j++){
    b.block([0,.65,-.42+j*.21],[1.315,.021,.078],patina)
  }
  for(const k of [-1,1]){
    b.block([.681*k,1.355,-.54],[.105,.57,.096],paint)
    b.block([.67*k,1.345,-1.644],[.078,.583,.08],paint,[-.18,0,0])
    b.block([.724*k,1.35,-1.09],[.012,.46,.9],'#242b2a')
    b.block([.73*k,1.35,-1.36],[.019,.5,.035],paint)
    b.block([.74*k,.98,-.77],[.024,.046,.14],rubber)
    b.line([k*.71,1.18,-1.49],[k*.87,1.3,-1.45],.023,iron)
    b.block([k*.87,1.34,-1.46],[.144,.2,.059],rubber,[0,-k*.4,.05])
    b.block([k*.68,.765,.46],[.065,.33,1.98],paint)
    b.block([k*.68,.947,.46],[.082,.044,2.01],iron)
    for(let j=0;j<4;j++)b.block([k*.718,.771,-.426+j*.59],[.016,.3,.043],iron)
    b.block([k*.619,.77,1.538],[.067,.28,.054],iron)
    b.block([k*.537,.535,1.525],[.265,.145,.073],rubber)
    b.block([k*.476,.54,1.569],[.114,.088,.029],'#a47548')
    b.block([k*.588,.54,1.569],[.105,.088,.029],'#c62413')
    b.block([k*.403,.654,1.56],[.1,.064,.045],patina)
    b.block([k*.702,1.66,-1.08],[.055,.025,1.21],iron)
    b.block([k*.676,.927,1.479],[.102,.05,.078],patina)
    for(const z of [-1.11,.87]){
      b.oval([k*.64,.32,z],[.15,.33,.33],rubber)
      b.oval([k*.774,.32,z],[.041,.179,.179],iron)
    }
  }
  b.line([-.68,1.68,-.6],[-.56,2.04,-.82],.007,iron)
  return b.finish()
}


function stencil(){
  const c=document.createElement('canvas')
  c.width=512;c.height=160
  const ctx=c.getContext('2d')!
  ctx.font='80px '+SIGN_FONT
  ctx.fillStyle='#d5c4a3'
  ctx.textAlign='center'
  ctx.fillText('沼 尻 林 業',256,105)
  const r=rng(377)
  ctx.globalCompositeOperation='destination-out'
  for(let i=0;i<1800;i++)ctx.fillRect(r()*512,r()*160,r()*6,r()*4)
  const map=new CanvasTexture(c)
  map.colorSpace=SRGBColorSpace
  return map
}
export function Wreck({side}:{side:1|-1}){
  const geo=useMemo(van,[])
  const detail=useDetail(29,1.75,16)
  const sticks=useMemo(brushwood,[])
  const bark=useMemo(()=>{
    const {map,normalMap}=treeTextures()
    return clipToWater(new MeshStandardMaterial({map,normalMap,vertexColors:true,roughness:.84}),side,'p-cargo')
  },[side])
  const paintMat=useMemo(()=>clipToWater(grimed(new MeshStandardMaterial({vertexColors:true,side:DoubleSide,metalness:.22,roughness:.47})),side,'p-truck'),[side])
  const label=useMemo(()=>clipToWater(new MeshStandardMaterial({map:stencil(),alphaTest:.42}),side,'lettering'),[side])
  return <>
    <group ref={detail}><mesh name="brushwood" geometry={sticks} material={bark} castShadow={side>0} receiveShadow={side>0}/></group>
    <mesh geometry={geo} material={paintMat} castShadow={side>0} receiveShadow={side>0}/>
    <mesh material={label} position={[0,.745,1.528]}><planeGeometry args={[.78,.22]}/></mesh>
  </>
}

export function Crate({side}:{side:1|-1}){
  const g=useMemo(crateGeometry,[])
  const mats=useMemo(()=>({
    wood:clipToWater(new MeshStandardMaterial({vertexColors:true,map:weatheredWoodTexture(),bumpMap:weatheredWoodTexture(),bumpScale:2,roughness:.92}),side,'p-crate'),
    iron:clipToWater(grimed(new MeshStandardMaterial({color:'#5a3a28',roughness:.7,metalness:.5})),side,'p-crate-iron'),
  }),[side])
  return <group position={[-2.05,footprintHeight(-2.05,7.4,.42),1.6]} rotation={[0,.1,0]}>
    <mesh geometry={g.wood} material={mats.wood} castShadow={side>0} receiveShadow={side>0}/>
    <mesh geometry={g.iron} material={mats.iron} castShadow={side>0}/>
  </group>
}

export function StoneFace({side}:{side:1|-1}){
  const geo=useMemo(()=>{
    const g=new Batch()
    g.place(0,0,0)
    for (const k of [-1,1]){
      g.oval([k*.122,.861,.013],[.024,.047,.029],'#867f71')
      g.curve([[k*.017,.882,.125],[k*.042,.877,.122],[k*.071,.888,.11]],.004,'#302c25')
      g.curve([[k*.009,.919,.125],[k*.04,.922,.122],[k*.075,.914,.102]],.006,'#afa089')
      g.oval([k*.029,.555,.175],[.028,.067,.028],'#9a9583')
      g.line([k*.113,.45,.067],[k*.037,.519,.165],.041,'#7a766d')
    }
    g.oval([0,.86,.128],[.014,.021,.012],'#a39c8d')
    g.curve([[-.025,.834,.12],[0,.828,.123],[.025,.834,.12]],.003,'#474036')
    g.oval([0,.934,.123],[.01,.01,.01],'#ab9769')
    g.oval([0,1.005,0],[.134,.055,.143],'#882120')
    g.oval([0,1.04,0],[.047,.031,.053],'#741a19')
    return g.finish()
  },[])
  const mat=useMemo(()=>clipToWater(grimed(new MeshStandardMaterial({vertexColors:true,roughness:.86})),side,'p-stone'),[side])
  return <mesh material={mat} geometry={geo}/>
}

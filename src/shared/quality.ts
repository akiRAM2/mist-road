import { useFrame } from '@react-three/fiber'
import { useLayoutEffect, useMemo, useRef } from 'react'
import {toWorld} from './constants'
import type { Group, InstancedMesh } from 'three'

// XRift ホストの DPR や描画サイズには触れない。画面回転で品質を切り替えない。
export const compact = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches

// インスタンスの全体境界だけでは、森が画面外でも全株が描画される。
// 元の行列と色を保持し、距離か向きが変わった時だけ可視分を先頭に詰める。
export function useNearby(getMeshes:()=>Array<InstancedMesh|null>,reach:number,padding:number,enabled=compact){
  const cache=useMemo(()=>new WeakMap<InstancedMesh,{
    matrices: Float32Array; colors: Float32Array|null; x:number; z:number; dx:number; dz:number
  }>(),[])
  useFrame(({camera})=>{
    if(!enabled)return
    const e=camera.matrixWorld.elements
    const x=e[12],z=e[14],dx=-e[8],dz=-e[10]
    for(const m of getMeshes()){
      if(!m)continue
      let data=cache.get(m)
      if(!data){
        data={matrices:Float32Array.from(m.instanceMatrix.array.subarray(0,m.count*16)),
          colors:m.instanceColor?Float32Array.from(m.instanceColor.array):null,
          x:Infinity,z:Infinity,dx:0,dz:0}
        cache.set(m,data)
      }
      if(Math.abs(x-data.x)+Math.abs(z-data.z)<.92&&Math.abs(dx-data.dx)+Math.abs(dz-data.dz)<.12)continue
      data.x=x; data.z=z; data.dx=dx; data.dz=dz
      const {matrices,colors}=data
      let n=0
      for(let k=0;k<matrices.length;k+=16){
        const px=matrices[k+12]-x,pz=matrices[k+14]-z
        if(px*px+pz*pz>reach*reach || (Math.abs(e[9])<.65 && dx*px+dz*pz < -padding))continue
        const offset=k/16*3
        for(let a=0;a<16;a++)m.instanceMatrix.array[n*16+a]=matrices[k+a]
        if(colors&&m.instanceColor)for(let a=0;a<3;a++)m.instanceColor.array[n*3+a]=colors[offset+a]
        n++
      }
      m.count=n
      m.instanceMatrix.needsUpdate=true
      if(m.instanceColor)m.instanceColor.needsUpdate=true
      // 初期状態の全体境界を保持し、視野外から戻る際の欠落を防ぐ。
    }
  })
}
// タッチ端末では霧に隠れた小道具を影・鏡面のパスからも外す。
export function useDetail(s:number,lat:number,reach:number){
  const ref=useRef<Group>(null)
  const [x,,z]=useMemo(()=>toWorld(lat,s),[lat,s])
  // 遠くで隠れたまま始まる部品も、起動後にシェーダーを先に準備する（World.tsx の lazyWarm）
  useLayoutEffect(()=>{ if(ref.current) ref.current.userData.lazyWarm=true },[])
  useFrame(({camera})=>{
    if(!compact || !ref.current)return
    const e=camera.matrixWorld.elements
    ref.current.visible=(e[12]-x)**2+(e[14]-z)**2<reach*reach
  })
  return ref
}

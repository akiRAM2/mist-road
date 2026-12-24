import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import {toWorld} from './constants'
import { boot } from '../rendering/volume'
import type { Group, InstancedMesh } from 'three'

// XRift ホストの DPR や描画サイズには触れない。画面回転で品質を切り替えない。
export const compact = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches

/** 計測のときに止めるための口 */
export const slowScreen={enabled:true}
/**
 * PC で描画が追いつかないとき（内蔵 GPU のノートPCなど）だけ、描画の細かさを下げる。十分速い PC では何もしない。
 * 重さのほとんどは画素ごとの計算なので、細かさを下げた分だけ速くなる。
 * 下げても速くならないとき（CPU 側の遅さや、省電力機能の 30 fps 制限）は元に戻し、以後は触らない。
 */
export function useSlowScreen(){
  const setDpr=useThree(s=>s.setDpr)
  const st=useRef({base:0,scale:1,acc:0,frames:0,cool:0,before:0,last:1,done:false})
  useEffect(()=>()=>{ if(st.current.scale<1)setDpr(st.current.base) },[setDpr])
  useFrame(({gl},dt)=>{
    const d=st.current
    if(compact||!slowScreen.enabled||d.done||boot.settledAt<0||boot.warmedAt<0||gl.xr.isPresenting)return
    if(dt>.5){ d.acc=d.frames=0; return } // 別のタブから戻ったときなど
    if((d.cool-=dt)>0)return
    d.acc+=dt; d.frames++
    if(d.acc<2.5)return
    const fps=d.frames/d.acc
    d.acc=d.frames=0
    if(!d.base)d.base=gl.getPixelRatio()
    if(d.before){
      const helped=fps>d.before*1.1
      d.before=0
      if(!helped){ d.scale=d.last; d.done=true; setDpr(d.base*d.last); return }
    }
    if(fps>=45||d.scale<=SLOW_FLOOR)return
    d.before=fps; d.last=d.scale
    d.scale=Math.max(SLOW_FLOOR,Math.min(d.scale-.1,Math.round(d.scale*Math.sqrt(fps/52)*20)/20))
    d.cool=1
    setDpr(d.base*d.scale)
  })
}
/** 描画の細かさの下限（縦横それぞれの倍率） */
const SLOW_FLOOR=.65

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

import { SwitchFade } from '../shared/dimming'
import { DataTexture, LinearFilter, RepeatWrapping, RGBAFormat, Vector4 } from 'three'
import { beams, lamp } from './beams'
import { PALETTE, rng, smoothstep, S_PORTAL, toLocal } from '../shared/constants'

// タイル状の多重ノイズを1回作り、密度と湿りのマスクに共用する。
function makeNoise() {
  const n = 256, r = rng(812)
  const data = new Uint8Array(n*n*4)
  const layers = [4,8,16,32,64,128].map(k => {
    const a = Float32Array.from({length:k*k}, r)
    return (x:number,y:number) => {
      const u=x*k/n, v=y*k/n, i=u|0, j=v|0
      const s=smoothstep(0,1,u-i), t=smoothstep(0,1,v-j)
      const row=(l:number)=>a[l*k+i]*(1-s)+a[l*k+(i+1)%k]*s
      return row(j)*(1-t)+row((j+1)%k)*t
    }
  })
  for(let j=0;j<n;j++) for(let i=0;i<n;i++){
    const o=(j*n+i)*4
    const f=layers.map(noise=>noise(i,j))
    data[o]=255*(.37*f[0]+.25*f[1]+.17*f[2]+.12*f[3]+.06*f[4]+.03*f[5])
    data[o+1]=255*(.55*f[2]+.35*f[3]+.1*f[4])
    data[o+2]=255*r()
    // A: 歩いても揺れない大きな霧の塊用。細かいオクターブを入れない（粗い刻みで標本してもちらつかない）
    data[o+3]=255*(.47*f[0]+.33*f[1]+.2*f[2])
  }
  const t = new DataTexture(data,n,n,RGBAFormat)
  t.wrapS=t.wrapT=RepeatWrapping
  t.magFilter=t.minFilter=LinearFilter
  t.needsUpdate=true
  return t
}

export const backup={value:false}
/** 入室時の準備が終わってワールドを表示した時刻（performance.now）。表示前は -1 */
export const boot={revealedAt:-1,
  /** 表示後の裏の準備（隧道・遠くの小物）まで終わった時刻。オープニングはこれを待って黒い画面を開ける */
  settledAt:-1,
  /** ウォームアップ（下見）が終わった時刻。オープニングはこれを待つ（最長 20 秒）。終わる前は -1 */
  warmedAt:-1}
const backupFade=new SwitchFade()
export const air = {
  uViewer:{value:new Vector4()},
  uMist: {value:makeNoise()},
  // time, moon visibility at camera, lamp power
  uAir: {value:new Vector4()},
  uTorchA: {value:new Vector4()},
  uTorchB: {value:new Vector4()},
  uAxisA: {value:beams[0].dir},
  uAxisB: {value:beams[1].dir},
  /** 水面の鏡像を描いている間だけ 1 */
  uMirrorPass: {value:0},
  uMistSky: {value:PALETTE.mistSky},
  uMistGlow: {value:PALETTE.mistGlow},
  uMistIndoor: {value:PALETTE.mistIndoor},
  uShadowFloor: {value:PALETTE.shadowFloor},
  /** 懐中電灯の漏れ光：明るさ、光が届く端と中心の cos、距離の減衰 */
  uLeak: {value:new Vector4(.32,.2,.95,.05)},
}
export function updateAir(x:number,z:number,t:number,dt:number) {
  const {s}=toLocal(x,z)
  air.uAir.value.set(t,1-smoothstep(S_PORTAL-1,S_PORTAL+9,s),lamp.power,backupFade.step(backup.value,dt))
  for(const i of [0,1]){
    const {pos,power}=beams[i]
    ;(i===0?air.uTorchA:air.uTorchB).value.set(pos.x,pos.y,pos.z,power)
  }
}

// 各視線を最初の交点で止める。霧の奥の光源で手前の物を白くしない。
// 画面の深度をコピーしないので、左右の眼ごとに同じ手順で計算できる。
export const mistGLSL = /* glsl */ `
uniform sampler2D uMist;
uniform vec4 uAir, uTorchA, uTorchB;
uniform vec3 uAxisA, uAxisB;
uniform vec4 uLeak;
uniform vec3 uMistSky, uMistGlow, uMistIndoor, uShadowFloor;
float torchScatter(vec3 p, vec4 src, vec3 axis){
  vec3 v=p-src.xyz;
  float d2=dot(v,v);
  float cone=smoothstep(.9276,.9972,dot(v,axis)*inversesqrt(d2+.0001));
  return src.w*cone*(.22+.78*cone)/(1.+.075*d2)*smoothstep(.08,1.8,d2);
}
// 光の筋の外へ漏れる光と照り返し。壁・柵・木・地面が同じ光を受けるので、筋の外でも形と距離がつながって見える
float spillFrom(vec4 src, vec3 axis, vec3 p, vec3 n){
  vec3 v=src.xyz-p;
  float d2=dot(v,v);
  v*=inversesqrt(d2+.0001);
  float wide=smoothstep(uLeak.y,uLeak.z,-dot(v,axis));
  return src.w*wide*wide*max(0.,(dot(n,v)+.2)/1.2)/(1.+uLeak.w*d2);
}
vec3 torchSpill(vec3 p, vec3 n){
  return uLeak.x*vec3(1.,.81,.68)*(spillFrom(uTorchA,uAxisA,p,n)+spillFrom(uTorchB,uAxisB,p,n));
}
vec3 inMist(vec3 base, vec3 worldPos){
  vec3 ray=worldPos-cameraPosition;
  float dist=max(length(ray),.001);
  ray/=dist;
  float span=min(dist,31.);
  // 刻みはカメラから同じ距離に置き、手元ほど細かくする（境目 = 31 u (.25+.75u)）。
  // 世界に固定した面に合わせると、原点から遠い坑内では隣の画素どうしで読む深さがずれ、懐中電灯の霧に斜めの縞が出る。
  // 手元が粗いと、歩くたびに光の筋の明るさが揺れる。測り方は checks/stripe。
  float reached=0.;
  float jitter=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.005837))));
  float transmittance=1.;
  vec3 scatter=vec3(0.);
  float phase=max(dot(vec3(ray.x,abs(ray.y),ray.z),vec3(.313,.239,-.904)),0.);
  vec3 sky=uMistSky+uMistGlow*pow(phase,12.);
  vec3 ambient=mix(uMistIndoor,sky,uAir.y);
  // 水面を横切る低い霧と、少し遅れて流れる上層。座標はカメラに追従させない。
  vec2 drift=-uAir.x*vec2(.019,.007);
  vec2 curl=.021*vec2(sin(uAir.x*.44),cos(uAir.x*.31));
  float backCone=uAir.w*smoothstep(.94,.997,-(mat3(viewMatrix)*ray).z);
  for(int i=0;i<MIST_STEPS;++i){
    float u=float(i+1)/float(MIST_STEPS);
    float lo=reached, hi=min(31.*u*(.25+.75*u),span);
    reached=hi;
    float len=hi-lo;
    if(len<=0.)break;
    float depth=mix(lo,hi,.47+.06*jitter);
    vec3 p=cameraPosition+ray*depth;
    p.y=abs(p.y);
    float high=smoothstep(.08,2.4,p.y);
    // 霧の塊は低周波のA成分だけで決める（細かい模様は粗い刻みでは折り返して歩行中にちらつく）
    vec2 n=texture2D(uMist,p.xz*.059+vec2(.057,-.103)*p.y+drift*(1.-high*.46)+curl*high).ra;
    float low=1.-smoothstep(.04,1.4,p.y+(n.y-.5)*1.5);
    float tendril=smoothstep(.34,.7,n.y+.3*(n.x-.5));
    // 坑内は沼の低い霧が入り込む程度に薄くする（壁の質感を霧で塗りつぶさない）
    float density=(.009+.026*uAir.y+low*(.035+.084*tendril)*mix(.3,1.,uAir.y))*(.3+1.6*smoothstep(.25,.75,n.y*.6+n.x*.4));
    density*=1.-.72*smoothstep(2.8,9.,p.y);
    float weight=transmittance*(1.-exp(-density*len));
    transmittance-=weight;
    float beam=torchScatter(p,uTorchA,uAxisA)+torchScatter(p,uTorchB,uAxisB);
    vec3 toLamp=p-vec3(-2.25,5.4,.6);
    float sodium=uAir.z*smoothstep(.55,.97,-toLamp.y*inversesqrt(.1+dot(toLamp,toLamp)))/(1.+.28*dot(toLamp,toLamp));
    beam+=backCone/(1.+.075*depth*depth);
    // 光の筋の色はほぼ無彩色にする（暖色だと坑内の霧だけ茶色く、青緑だと霧だけ青く浮く）
    scatter+=weight*(ambient*(.91+.49*low*tendril)+vec3(.098,.105,.097)*beam+vec3(.53,.31,.13)*sodium);
  }
  // 屋外だけ影の底を足す（坑内は暗いまま）
  return base*transmittance+scatter+uShadowFloor*uAir.y;
}
`

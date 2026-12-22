// node art/meow.mjs — synthesize a single call and bake a damp tunnel tail.
import { spawnSync } from 'node:child_process'
const rate = 44100, tau = 2*Math.PI
const audio = new Float32Array(Math.round(3.36*rate))
let seed = 53321
const noise = () => (seed = Math.imul(seed,1664525)+1013904223>>>0)/2147483648-1
function curve(t, points) {
  for(let j=2;j<points.length;j+=2) if(t<points[j]) {
    const u=(t-points[j-2])/(points[j]-points[j-2])
    return points[j-1]+(points[j+1]-points[j-1])*u*u*(3-2*u)
  }
  return points.at(-1)
}
let phase=0, breath=0, jitter=0
for(let i=0;i<rate*1.04;i++){
  const t=i/rate
  const env=curve(t,[0,0,.056,.21,.12,.32,.169,.24,.245,.62,.35,.76,.415,.7,.51,.78,.66,.63,.84,.37,.955,.08,1.03,0])
  const f=.84*curve(t,[0,384,.112,426,.179,442,.264,688,.356,781,.424,749,.575,707,.69,655,.849,453,1.04,305])
  jitter=.992*jitter+.008*noise()
  phase+=tau*f*(1+.012*Math.sin(tau*(5.4*t+1.55*t*t))+.004*Math.sin(152*t)+jitter*.105)/rate
  const open=curve(t,[0,0,.18,.025,.3,.8,.416,1,.65,.87,.91,.22,.99,0])
  const round=curve(t,[0,0,.44,.08,.83,1])
  let y=0
  for(let k=1;k<=17;k++){
    const band=(center,width)=>Math.exp(-.5*((k*f-center)/width)**2)
    const gain=.15+1.83*band(355+open*902,279)+(1.03+1.15*open)*band(3150-1060*open-1140*round,417)
      +(.39+open*.55)*band(4110-410*round,580)+.22*band(5980,660)
    y+=Math.sin(k*phase+.22*k*k)*gain/(k**(1.31-.56*open))
  }
  breath=.57*breath+.43*noise()
  audio[i]=env*(.45*(1-open)*(1-round)*Math.sin(phase*.5)+y*(1+(.035+.15*round)*Math.sin(phase*.5)+.034*noise())+.089*breath)
}
// Close hard reflections followed by diffuse decays. Low-pass each round trip.
const wet=new Float32Array(audio.length)
for(const [ms,g] of [[14,.32],[28,-.23],[46,.25],[71,.17],[93,-.13],[137,.105]]){
  const d=Math.round(ms*.001*rate)
  for(let i=d;i<wet.length;i++)wet[i]+=audio[i-d]*g
}
for(const d of [1777,1999,2203,2423,2789,3001,3209,3547,4091,4451,5081,5693]){
  const buf=new Float32Array(d), fb=10**(-3*d/(rate*2.14))
  let lp=0
  for(let i=0;i<audio.length;i++){
    const j=i%d, v=buf[j]
    lp+=.58*(v-lp)
    buf[j]=audio[i]+lp*fb
    wet[i]+=.116*v
  }
}
for(const d of [683,389,179,101]){
  const buf=new Float32Array(d)
  for(let i=0;i<wet.length;i++){
    const j=i%d, v=wet[i]+.62*buf[j]
    wet[i]=buf[j]-.62*v
    buf[j]=v
  }
}
let peak=0
for(let i=0;i<audio.length;i++){
  audio[i]=Math.tanh((audio[i]+.83*wet[i])*.96)*Math.min(1,(audio.length-i)/3200)
  peak=Math.max(peak,Math.abs(audio[i]))
}
const result=spawnSync('ffmpeg',['-loglevel','error','-y','-f','f32le','-ar',String(rate),'-ac','1','-i','pipe:0','-c:a','libvorbis','-q:a','5','public/se11_meow.ogg'],{input:Buffer.from(audio.map(x=>x*.77/peak).buffer)})
if(result.status!==0)throw Error(result.error||result.stderr.toString())

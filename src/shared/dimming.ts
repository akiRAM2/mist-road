// 補間はフレーム数ではなく秒単位。低FPSや復帰直後に一段で暗転させない。
export const reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
const fadeTime = .12
function ease(t:number){
  const u=Math.max(0,Math.min(t,1))
  return u*u*(3-2*u)
}

export class SwitchFade {
  private level=0
  step(on:boolean,dt:number){
    const delta=Math.min(.04,Math.max(0,dt))/fadeTime
    this.level=Math.max(0,Math.min(1,this.level+(on?delta:-delta)))
    return ease(this.level)
  }
}

// 一回の電圧低下につき一往復だけ。下限と休止時間を設けて連続点滅をなくす。
export class VoltageDip {
  private elapsed=0
  private hold=0
  private floor=.68
  private remaining:number
  constructor(delay:number){ this.remaining=delay }

  step(dt:number){
    if(reduceMotion)return 1
    const step=Math.min(.04,Math.max(0,dt))
    if(this.remaining>0){
      this.remaining-=step
      if(this.remaining>0)return 1
      this.elapsed=0
      this.hold=.16+Math.random()*.24
      this.floor=.62+Math.random()*.12
    }
    this.elapsed+=step
    const t=this.elapsed
    const down=ease(t/fadeTime)
    const up=ease((t-fadeTime-this.hold)/fadeTime)
    if(up>=1)this.remaining=10+Math.random()*17
    return 1-(1-this.floor)*down*(1-up)
  }
}

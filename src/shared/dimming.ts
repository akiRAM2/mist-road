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

// 接触不良の懐中電灯：約 1 分に 1 回、2〜3 回続けて不ぞろいに暗くなる。
// 点滅は 1 秒に 3 回までに抑える（暗くなる間隔は .42 秒以上）。
export class ContactFlicker {
  private rest:number
  private dips:{at:number,hold:number,floor:number}[]=[]
  private elapsed=0
  private end=0
  constructor(delay:number){ this.rest=delay }

  step(dt:number){
    if(reduceMotion)return 1
    const step=Math.min(.04,Math.max(0,dt))
    if(this.rest>0){
      this.rest-=step
      if(this.rest>0)return 1
      this.elapsed=0
      this.dips=[]
      let at=0
      const count=Math.random()<.5?2:3
      for(let i=0;i<count;i++){
        const hold=.05+Math.random()*.13
        this.dips.push({at,hold,floor:.22+Math.random()*.36})
        this.end=at+hold+.2
        at=this.end+.17+Math.random()*.22
      }
    }
    this.elapsed+=step
    if(this.elapsed>=this.end){ this.rest=48+Math.random()*24; return 1 }
    let level=1
    for(const {at,hold,floor} of this.dips){
      const t=this.elapsed-at
      if(t>0)level=Math.min(level,1-(1-floor)*ease(t/.08)*(1-ease((t-.08-hold)/.12)))
    }
    return level
  }
}

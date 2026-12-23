import { FileLoader } from 'three'

/**
 * 生成した効果音（public/ 直下の se*.ogg）を Web Audio で鳴らす共通処理。
 * AudioContext はユーザー操作のあとに作る。読み込みに失敗した音は鳴らさずに続行する。
 */

export const SFX = {
  title: ['bgm_title'],
  swampAmb: ['se01_swamp_amb'],
  tunnelAmb: ['se02_tunnel_amb'],
  stepWater: ['se03_step_water_1', 'se03_step_water_2', 'se03_step_water_3', 'se03_step_water_4', 'se03_step_water_5', 'se03_step_water_6', 'se03_step_water_7', 'se03_step_water_8'],
  stepRoad: ['se04_step_road_1', 'se04_step_road_2', 'se04_step_road_3', 'se04_step_road_4', 'se04_step_road_5', 'se04_step_road_6', 'se04_step_road_7', 'se04_step_road_8'],
  stepTunnel: ['se05_step_tunnel_1', 'se05_step_tunnel_2', 'se05_step_tunnel_3', 'se05_step_tunnel_4', 'se05_step_tunnel_5', 'se05_step_tunnel_6', 'se05_step_tunnel_7', 'se05_step_tunnel_8'],
  // 隧道の中の足音は響きを焼き込んである（実行時に畳み込みをしない）
  stepWaterTunnel: ['se03_step_water_tunnel_1', 'se03_step_water_tunnel_2', 'se03_step_water_tunnel_3', 'se03_step_water_tunnel_4', 'se03_step_water_tunnel_5', 'se03_step_water_tunnel_6'],
  collapse: ['se06_collapse_1', 'se06_collapse_2', 'se06_collapse_3'],
  creak: ['se07_creak_1', 'se07_creak_2', 'se07_creak_3'],
  click: ['se08_click_1', 'se08_click_2', 'se08_click_3', 'se08_click_4'],
  plunge: ['se09_plunge_1', 'se09_plunge_2', 'se09_plunge_3'],
  meow: ['se11_meow'],
  birds: ['se12_birds_1', 'se12_birds_2'],
  owl: ['se13_owl_1', 'se13_owl_2', 'se13_owl_3', 'se13_owl_4'],
  bubble: ['se10_bubble_1', 'se10_bubble_2', 'se10_bubble_3'],
} as const
export type SfxGroup = keyof typeof SFX

let ctx: AudioContext | null = null
let out: GainNode | null = null
let base = ''
const buffers = new Map<string, AudioBuffer | null>()
const pending = new Map<string, Promise<AudioBuffer | null>>()

export function setSfxBase(url: string) {
  base = url
}

/** 共有の AudioContext を作るだけ（鳴らさない）。作るのに 0.1 秒ほど止まるので、準備中に済ませておく */
export function prepareAudio(): boolean {
  if (typeof window === 'undefined') return false
  if (!ctx) {
    const Ctor =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) return false
    // iPhone の消音スイッチ（マナーモード）中も鳴らす（iOS 17 以降の Safari）
    const session = (navigator as unknown as { audioSession?: { type: string } }).audioSession
    if (session) try { session.type = 'playback' } catch { /* 未対応 */ }
    ctx = new Ctor()
    out = ctx.createGain()
    out.connect(ctx.destination)
  }
  return true
}

/** 共有の AudioContext。ユーザー操作の中から最初に呼ぶこと。 */
export function audio(): { ctx: AudioContext; out: GainNode } | null {
  if (!prepareAudio() || !ctx) return null
  if (ctx.state !== 'running') unlock(ctx)
  return { ctx, out: out! }
}

/** iOS Safari はユーザー操作の中で resume と無音の再生をしないと音が出ない */
function unlock(c: AudioContext) {
  void c.resume().catch(() => {})
  try {
    const src = c.createBufferSource()
    src.buffer = c.createBuffer(1, 1, 22050)
    src.connect(c.destination)
    src.start(0)
  } catch { /* 無視 */ }
}

/** Ogg Vorbis を再生できない端末（古い iOS Safari）では AAC 版を読む */
const ext = typeof document !== 'undefined' && !document.createElement('audio').canPlayType('audio/ogg; codecs="vorbis"') ? 'm4a' : 'ogg'

export function closeAudio() {
  void ctx?.close()
  ctx = null
  out = null
  buffers.clear()
  pending.clear()
}

function load(name: string): Promise<AudioBuffer | null> {
  const a = audio()
  if (!a) return Promise.resolve(null)
  let p = pending.get(name)
  if (!p) {
    const loader = new FileLoader()
    loader.setResponseType('arraybuffer')
    p = loader
      .loadAsync(`${base}${name}.${ext}`)
      .then((data) => a.ctx.decodeAudioData(data as ArrayBuffer))
      .catch(() => null)
      .then((b) => {
        if (a.ctx !== ctx) return null
        if (!b) pending.delete(name)
        buffers.set(name, b)
        return b
      })
    pending.set(name, p)
  }
  return p
}

/** グループ内の全バリエーションを先読みする */
export function preload(...groups: SfxGroup[]) {
  return Promise.all(groups.flatMap((g) => SFX[g].map(load)))
}

const last = new Map<SfxGroup, number>()
/** 直前と同じ音が続かないように、グループからランダムに 1 本選ぶ */
function pick(group: SfxGroup): AudioBuffer | null {
  const names = SFX[group]
  const ready = names.map((n, i) => [buffers.get(n), i] as const).filter(([b]) => b)
  if (!ready.length) {
    void preload(group)
    return null
  }
  let choice = ready[Math.floor(Math.random() * ready.length)]
  if (ready.length > 1 && choice[1] === last.get(group)) choice = ready[(ready.indexOf(choice) + 1) % ready.length]
  last.set(group, choice[1])
  return choice[0]!
}

export type PlayOptions = {
  gain?: number
  /** ピッチの揺らぎ幅（0.06 なら ±6%） */
  detune?: number
  /** 指定するとその位置から鳴る（ワールド座標） */
  at?: [number, number, number]
  /** 位置音の基準距離（m） */
  ref?: number
  /** 出力先（省略時は全体の出力） */
  dest?: AudioNode
  delay?: number
}

/** 1 回鳴らす。音がまだ読み込まれていなければ false */
export function play(group: SfxGroup, o: PlayOptions = {}): boolean {
  const a = audio()
  const buf = a && pick(group)
  if (!a || !buf) return false
  const { ctx } = a
  const src = ctx.createBufferSource()
  src.buffer = buf
  src.playbackRate.value = 1 + (Math.random() * 2 - 1) * (o.detune ?? 0)
  const g = ctx.createGain()
  g.gain.value = o.gain ?? 1
  let node: AudioNode = src.connect(g)
  if (o.at) {
    const p = ctx.createPanner()
    p.panningModel = 'HRTF'
    p.distanceModel = 'inverse'
    p.refDistance = o.ref ?? 2
    p.rolloffFactor = 1
    p.positionX.value = o.at[0]
    p.positionY.value = o.at[1]
    p.positionZ.value = o.at[2]
    node = node.connect(p)
  }
  node.connect(o.dest ?? a.out)
  src.start(ctx.currentTime + (o.delay ?? 0))
  src.onended = () => g.disconnect()
  return true
}

/** ループ再生。返り値の gain で音量を操作する */
export async function loop(group: SfxGroup, dest?: AudioNode) {
  const a = audio()
  if (!a) return null
  const buf = (await preload(group))[0]
  if (!buf || ctx !== a.ctx) return null
  const src = a.ctx.createBufferSource()
  src.buffer = buf
  src.loop = true
  const g = a.ctx.createGain()
  g.gain.value = 0
  src.connect(g).connect(dest ?? a.out)
  // 毎回同じ位置から始まらないように
  src.start(0, Math.random() * buf.duration)
  return g
}

/** 聞き手（カメラ）の位置と向きを合わせる */
export function updateListener(e: ArrayLike<number>) {
  if (!ctx) return
  const l = ctx.listener
  const t = ctx.currentTime
  if (l.positionX) {
    l.positionX.setTargetAtTime(e[12], t, 0.02)
    l.positionY.setTargetAtTime(e[13], t, 0.02)
    l.positionZ.setTargetAtTime(e[14], t, 0.02)
    l.forwardX.setTargetAtTime(-e[8], t, 0.02)
    l.forwardY.setTargetAtTime(-e[9], t, 0.02)
    l.forwardZ.setTargetAtTime(-e[10], t, 0.02)
    l.upX.setTargetAtTime(e[4], t, 0.02)
    l.upY.setTargetAtTime(e[5], t, 0.02)
    l.upZ.setTargetAtTime(e[6], t, 0.02)
  } else {
    l.setPosition(e[12], e[13], e[14])
    l.setOrientation(-e[8], -e[9], -e[10], e[4], e[5], e[6])
  }
}

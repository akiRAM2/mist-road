import { audio, preload, setSfxBase } from './sfx'

// 曲は 45 秒で一周し、前後に 0.25 秒の重なりがある（art/title_music.mjs と値をそろえる）
const MARGIN = .25, LOOP = 45
const LEVEL = .75
const FADE_IN = 1.5
const EVENTS = ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'click', 'keydown'] as const

/**
 * タイトル画面の間だけ流す曲。準備が何秒かかっても切れ目なく回り続ける。
 * すぐに鳴らそうとし、ブラウザが操作前の音を止めている場合は、最初の操作で鳴り始める。
 * 返り値を呼ぶと、指定した秒数で小さくなって止まる。
 */
export function startTitleMusic(baseUrl: string): (fade: number) => void {
  let ended = false
  let voice: { ctx: AudioContext; src: AudioBufferSourceNode; gain: GainNode } | null = null
  const unlisten = () => { for (const e of EVENTS) window.removeEventListener(e, resume, true) }
  // audio() は、止められている AudioContext をユーザー操作の中で再開する
  const resume = () => { if (audio()?.ctx.state === 'running') unlisten() }

  setSfxBase(baseUrl)
  for (const e of EVENTS) window.addEventListener(e, resume, { passive: true, capture: true })
  const a = audio()
  if (a) void preload('title').then(([buffer]) => {
    if (ended || !buffer || a.ctx.state === 'closed') return
    const src = a.ctx.createBufferSource(), gain = a.ctx.createGain()
    src.buffer = buffer
    src.loop = true
    src.loopStart = MARGIN
    src.loopEnd = MARGIN + LOOP
    const now = a.ctx.currentTime
    gain.gain.setValueAtTime(0, now)
    gain.gain.linearRampToValueAtTime(LEVEL, now + FADE_IN)
    src.connect(gain).connect(a.out)
    src.start(0, MARGIN)
    voice = { ctx: a.ctx, src, gain }
  })

  return fade => {
    if (ended) return
    ended = true
    unlisten()
    if (!voice) return
    const { ctx, src, gain } = voice
    const end = () => { try { src.stop() } catch { /* 停止済み */ } src.disconnect(); gain.disconnect() }
    // 一度も鳴らせなかったときは、あとで急に鳴り出さないようにすぐ外す
    if (fade <= 0 || ctx.state !== 'running') return end()
    const now = ctx.currentTime
    gain.gain.cancelScheduledValues(now)
    gain.gain.setValueAtTime(gain.gain.value, now)
    gain.gain.setTargetAtTime(0, now, fade / 4)
    window.setTimeout(end, fade * 1500)
  }
}

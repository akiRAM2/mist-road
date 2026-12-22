import { audio, play } from './sfx'

/**
 * スイッチの「カチッ」という音。生成した効果音（se08_click_*）を鳴らし、
 * まだ読み込まれていなければ Web Audio で合成した音で代用する。
 * ユーザー操作（クリック／タップ／トリガー）の中から呼ぶこと。
 */
export function playSwitchClick(turningOn: boolean) {
  try {
    if (play('click', { gain: turningOn ? 0.75 : 0.65, detune: 0.03 })) return
    const ctx = audio()?.ctx
    if (!ctx) return

    const now = ctx.currentTime
    const gain = ctx.createGain()
    gain.connect(ctx.destination)

    // 短いインパルス（プラスチックのクリック）
    const length = Math.floor(ctx.sampleRate * 0.045)
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < length; i++) {
      const t = i / length
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 3.2)
    }
    const noise = ctx.createBufferSource()
    noise.buffer = buffer
    const noiseFilter = ctx.createBiquadFilter()
    noiseFilter.type = 'bandpass'
    noiseFilter.frequency.value = turningOn ? 2600 : 2100
    noiseFilter.Q.value = 1.1
    const noiseGain = ctx.createGain()
    noiseGain.gain.value = 0.16
    noise.connect(noiseFilter).connect(noiseGain).connect(gain)
    noise.start(now)

    // 低い「コツ」という胴鳴り
    const osc = ctx.createOscillator()
    osc.type = 'triangle'
    osc.frequency.setValueAtTime(turningOn ? 420 : 340, now)
    osc.frequency.exponentialRampToValueAtTime(120, now + 0.05)
    const oscGain = ctx.createGain()
    oscGain.gain.setValueAtTime(0.05, now)
    oscGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.06)
    osc.connect(oscGain).connect(gain)
    osc.start(now)
    osc.stop(now + 0.08)

    window.setTimeout(() => gain.disconnect(), 300)
  } catch {
    // 音が出せない環境でも動作は継続する
  }
}

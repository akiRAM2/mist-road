import { useEffect, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { useUsers, useViewpoint, useXRift } from '@xrift/world-components'
import {
  ROAD_HALF,
  S_COLLAPSE,
  S_PORTAL,
  TUNNEL_HALF,
  WATER_Y,
  bankHeight,
  roadHeight,
  smoothstep,
  toLocal,
  toWorld,
} from '../shared/constants'
import { audio, closeAudio, loop, play, preload, setSfxBase, updateListener } from './sfx'

type Tick = (x: number, y: number, z: number, dt: number) => void

/** 足もとが水の中か（外は路面・土手・沼、坑内は冠水区間） */
function inWater(lat: number, s: number) {
  if (s > S_PORTAL) return roadHeight(lat, s) < WATER_Y - 0.004
  if (lat > ROAD_HALF) return true
  const ground = lat < -ROAD_HALF ? bankHeight(lat, s) : roadHeight(lat, s)
  return ground < WATER_Y - 0.004
}

/**
 * 沼の環境音と効果音。
 * - 外の湿地とトンネル内の環境音ループを、坑門の前後でクロスフェードする。
 * - 歩くと足もとに応じて水・濡れた路面・坑内の足音が鳴る。
 * - 不定期に遠くで何かが水に入る音、近くの泥の泡立ち。
 * - 崩落地点に近づくと一度だけ土砂が崩れ、看板の柵がときどききしむ。
 * ブラウザの制約で、最初のクリック / キー / タップのあとに鳴り始める。
 */
export function Ambience({ volume = 1 }: { volume?: number }) {
  const { baseUrl } = useXRift()
  const { getLocalMovement } = useUsers()
  const { getViewpoint } = useViewpoint()
  const tick = useRef<Tick | null>(null)
  setSfxBase(baseUrl)

  useFrame(({ camera }, dt) => {
    const e = camera.matrixWorld.elements
    updateListener(e)
    const feet = getViewpoint() === 'third-person' ? getLocalMovement()?.position : null
    if (feet) tick.current?.(feet.x, feet.y + 1.5, feet.z, dt)
    else tick.current?.(e[12], e[13], e[14], dt)
  })

  useEffect(() => {
    if (typeof window === 'undefined') return
    let started = false
    let stopped = false
    const timers = new Set<number>()
    const later = (fn: () => void, ms: number) => {
      const id = window.setTimeout(() => {
        timers.delete(id)
        if (!stopped) fn()
      }, ms)
      timers.add(id)
    }
    const rand = (a: number, b: number) => a + Math.random() * (b - a)

    const start = () => {
      if (started || stopped) return
      const a = audio()
      if (!a) return
      started = true
      const ac = a.ctx
      const master = ac.createGain()
      master.gain.value = 0
      master.gain.linearRampToValueAtTime(0.9 * volume, ac.currentTime + 4)
      master.connect(a.out)

      void preload('owl', 'click', 'stepWater', 'stepRoad', 'stepTunnel', 'stepWaterTunnel', 'collapse', 'creak', 'plunge', 'bubble', 'meow', 'birds')

      // 環境音ループ（外の湿地 / 坑内）
      let swamp: GainNode | null = null
      let tunnel: GainNode | null = null
      // 沼の環境音（虫・蛙）は足元の高さから聞こえるよう、聞き手のまわり 4 か所の低い位置に置いた HRTF パンナーへ分ける
      const groundPan = [0, 1, 2, 3].map(() => {
        const p = ac.createPanner()
        p.panningModel = 'HRTF'
        p.distanceModel = 'inverse'
        p.refDistance = 1.5
        p.rolloffFactor = 1
        p.connect(master)
        return p
      })
      const swampBus = ac.createGain()
      swampBus.gain.value = 1.1
      for (const p of groundPan) swampBus.connect(p)
      void loop('swampAmb', swampBus).then((g) => (swamp = g))
      // 梢を渡る風：ノイズを帯域で絞り、強さと高さをゆっくり揺らして、頭上 10 m あたりの左右 2 か所から鳴らす
      const windPan = [-1, 1].map(() => {
        const p = ac.createPanner()
        p.panningModel = 'HRTF'
        p.distanceModel = 'inverse'
        p.refDistance = 6
        p.connect(master)
        return p
      })
      const wind = ac.createGain()
      wind.gain.value = 0
      {
        const len = ac.sampleRate * 6, buf = ac.createBuffer(1, len, ac.sampleRate), d = buf.getChannelData(0)
        let b = 0
        for (let i = 0; i < len; i++) { b = b * .985 + (Math.random() * 2 - 1) * .15; d[i] = b }
        // つなぎ目をなめらかに
        for (let i = 0; i < 2000; i++) { const t = i / 2000; d[len - 2000 + i] = d[len - 2000 + i] * (1 - t) + d[i] * t }
        windPan.forEach((p, k) => {
          const src = ac.createBufferSource()
          src.buffer = buf
          src.loop = true
          const bp = ac.createBiquadFilter()
          bp.type = 'bandpass'
          bp.frequency.value = 420 + k * 160
          bp.Q.value = .7
          const lfo = ac.createOscillator(), lfoG = ac.createGain()
          lfo.frequency.value = .07 + k * .03
          lfoG.gain.value = 180
          lfo.connect(lfoG).connect(bp.frequency)
          const sw = ac.createGain()
          sw.gain.value = .42
          const lfo2 = ac.createOscillator(), lfo2G = ac.createGain()
          lfo2.frequency.value = .045 + k * .021
          lfo2G.gain.value = .24
          lfo2.connect(lfo2G).connect(sw.gain)
          src.connect(bp).connect(sw).connect(wind)
          wind.connect(p)
          src.start(0, Math.random() * 5)
          lfo.start(); lfo2.start()
        })
      }
      void loop('tunnelAmb', master).then((g) => (tunnel = g))

      // 電話と自転車は一度だけ。変調した倍音の余韻を残す。
      function ring(time: number, hz: number, level: number) {
        const pan = ac.createStereoPanner()
        pan.pan.value = hz > 1000 ? .58 : -.58
        pan.connect(master)
        for (const f of [1, 1.031, 2.62]) {
          const osc = ac.createOscillator()
          osc.frequency.value = hz * f
          const g = ac.createGain()
          g.gain.setValueAtTime(0.0001, time)
          g.gain.exponentialRampToValueAtTime(level / f, time + 0.006)
          g.gain.exponentialRampToValueAtTime(0.0001, time + 1.43)
          osc.connect(g).connect(pan)
          osc.start(time)
          osc.stop(time + 1.46)
        }
      }

      let s = 0
      let lat = 0
      let feet: [number, number, number] = [0, 0, 0]

      // 遠くで何かが水に入る（外の沼だけ）
      const plunge = () => {
        if (s < S_PORTAL + 8) {
          const ps = Math.min(S_PORTAL - 3, Math.max(2, s + rand(-6, 16)))
          const side = Math.random() < 0.5 ? -1 : 1
          play('plunge', { at: toWorld(side * rand(9, 18), ps, 0), ref: 5, gain: 0.85, detune: 0.06, dest: master })
        }
        later(plunge, rand(35000, 80000))
      }
      later(plunge, rand(20000, 35000))

      // まれに、木立の枝がきしんで鳥がまとめて飛び立つ（外だけ）
      // 聞き手から水平に 5〜10 m 離れた、ランダムな方向の点（高さは足元から h m）
      const around = (h: number): [number, number, number] => {
        const a = Math.random() * Math.PI * 2, d = rand(5, 10)
        return [feet[0] + Math.cos(a) * d, feet[1] + h, feet[2] + Math.sin(a) * d]
      }
      // まれに、木立の枝がきしんで鳥がまとめて飛び立つ（外だけ。頭上 5 m ほどの梢）
      const birds = () => {
        if (s < S_PORTAL - 2) play('birds', { at: around(1.6 + rand(4.5, 5.5)), ref: 3, gain: 0.9, detune: 0.04, dest: master })
        later(birds, rand(70000, 160000))
      }
      later(birds, rand(40000, 70000))

      // 外にいるあいだ、遠くの木立でフクロウが静かに鳴く（20〜35 m 先、高さ 8 m ほど）
      const owl = () => {
        if (s < S_PORTAL - 2) {
          const a = Math.random() * Math.PI * 2, d = rand(20, 35)
          play('owl', { at: [feet[0] + Math.cos(a) * d, feet[1] + rand(7, 10), feet[2] + Math.sin(a) * d], ref: 8, gain: 0.55, detune: 0.03, dest: master })
        }
        later(owl, rand(45000, 100000))
      }
      later(owl, rand(12000, 25000))

      // 枯れ枝がパキッと折れて、葉を擦りながら落ちる（外だけ。高さ 2 m ほど）。音は合成して 3 種類作っておく
      const snaps = [0, 1, 2].map(k => {
        const sr = ac.sampleRate, len = Math.floor(sr * 1.7), buf = ac.createBuffer(1, len, sr), d = buf.getChannelData(0)
        const R = (n: number) => { const x = Math.sin(n * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x) }
        let seed = 1 + k * 977
        const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 * 2 - 1 }
        // 折れる瞬間：とがった破裂と、続く細かい繊維の裂ける音
        const crackN = Math.floor(sr * .03)
        let prev = 0
        for (let i = 0; i < crackN; i++) { const n = rnd(); d[i] += (n - prev) * Math.exp(-i / (sr * .004)) * .9; prev = n }
        for (let c = 0; c < 7; c++) {
          const at = Math.floor(sr * (.012 + R(c) * .11)), n = Math.floor(sr * .004)
          for (let i = 0; i < n; i++) d[at + i] += rnd() * Math.exp(-i / (sr * .0008)) * (.5 - c * .05)
        }
        // 落ちながら葉や小枝をこする音
        const fall0 = Math.floor(sr * .15), fallN = Math.floor(sr * (.55 + k * .12))
        let lp = 0
        for (let i = 0; i < fallN; i++) {
          lp = lp * .7 + rnd() * .3
          const env = Math.sin(Math.PI * i / fallN) ** 1.5 * (.6 + .4 * Math.sin(i / sr * 37 + k))
          d[fall0 + i] += (rnd() * .5 - lp) * env * .16
        }
        // 地面に当たる鈍い音と、跳ねる小枝
        const hit = fall0 + fallN - Math.floor(sr * .05)
        for (let i = 0; i < sr * .25; i++) { const t = i / sr; d[hit + i] += (Math.sin(2 * Math.PI * (70 + 40 * Math.exp(-t * 30)) * t) * .5 + rnd() * .25) * Math.exp(-t * 18) * .55 }
        for (let c = 0; c < 3; c++) {
          const at = hit + Math.floor(sr * (.09 + c * .07 + R(c + 9) * .04)), n = Math.floor(sr * .006)
          for (let i = 0; i < n && at + i < len; i++) d[at + i] += rnd() * Math.exp(-i / (sr * .0012)) * .22 / (c + 1)
        }
        return buf
      })
      const branch = () => {
        if (s < S_PORTAL - 2) {
          const src = ac.createBufferSource()
          src.buffer = snaps[Math.floor(Math.random() * snaps.length)]
          src.playbackRate.value = rand(.9, 1.1)
          const g = ac.createGain()
          g.gain.value = rand(.5, .8)
          const p = ac.createPanner()
          p.panningModel = 'HRTF'
          p.distanceModel = 'inverse'
          p.refDistance = 3
          const [px, py, pz] = around(2)
          p.positionX.value = px; p.positionY.value = py; p.positionZ.value = pz
          src.connect(g).connect(p).connect(master)
          src.start()
          src.onended = () => g.disconnect()
        }
        later(branch, rand(45000, 110000))
      }
      later(branch, rand(25000, 45000))

      // 近くの泥の泡立ち（外の沼、坑内の冠水区間）
      const bubble = () => {
        if (s < S_PORTAL - 2) {
          const side = Math.random() < 0.5 ? -1 : 1
          play('bubble', { at: toWorld(side * rand(3.5, 7), s + rand(-3, 6), 0), ref: 1.5, gain: 0.5, detune: 0.08, dest: master })
        } else if (s > 68 && s < 102) {
          play('bubble', { at: toWorld(rand(-1.5, 1.5), s + rand(-2, 5), 0), ref: 1.2, gain: 0.4, detune: 0.08, dest: master })
        }
        later(bubble, rand(14000, 34000))
      }
      later(bubble, rand(8000, 16000))

      // 崩落地点の柵と看板のきしみ
      const creak = () => {
        if (s > S_COLLAPSE - 18)
          play('creak', { at: toWorld(rand(-1, 1), S_COLLAPSE - 2.4, 1.2), ref: 2, gain: 0.55, detune: 0.05, dest: master })
        later(creak, rand(7000, 16000))
      }
      later(creak, 6000)

      let phone = false
      let bicycle = false
      let collapsed = false
      let collapseAt = -1e9
      let walked = 0
      let prev: [number, number] | null = null
      let stride = 0.72

      tick.current = (x, y, z, dt) => {
        const now = ac.currentTime
        const loc = toLocal(x, z)
        s = loc.s
        lat = loc.lat
        feet = [x, y - 1.5, z]
        windPan.forEach((p, i) => {
          p.positionX.setTargetAtTime(x + (i ? 4 : -4), now, .05)
          p.positionY.setTargetAtTime(feet[1] + 10, now, .05)
          p.positionZ.setTargetAtTime(z + (i ? 2 : -3), now, .05)
        })
        groundPan.forEach((p, i) => {
          const a = i * Math.PI / 2 + .6
          p.positionX.setTargetAtTime(x + Math.cos(a) * 2.2, now, .05)
          p.positionY.setTargetAtTime(feet[1] + .1, now, .05)
          p.positionZ.setTargetAtTime(z + Math.sin(a) * 2.2, now, .05)
        })

        // 坑門の前後で環境音を入れ替える
        const inside = smoothstep(S_PORTAL - 3, S_PORTAL + 6, s)
        swamp?.gain.setTargetAtTime(0.62 * (1 - inside) + 0.05 * inside, now, 0.4)
        tunnel?.gain.setTargetAtTime(0.7 * inside, now, 0.4)
        wind.gain.setTargetAtTime(0.065 * (1 - inside), now, 0.6)

        if (!phone && s > 62 && s < 70) {
          phone = true
          for (let i = 0; i < 8; i++) ring(now + (i < 4 ? 0 : 1.22) + i * 0.075, i % 2 ? 783 : 663, 0.02)
        }
        if (!bicycle && s > 20 && s < 24) {
          bicycle = true
          ring(now, 1267, 0.038)
          ring(now + 0.141, 1194, 0.027)
        }

        // 崩落: 近づくと一度だけ。引き返して時間がたてばまた起きる。
        if (!collapsed && s > S_COLLAPSE - 9) {
          collapsed = play('collapse', { at: toWorld(0, S_COLLAPSE + 3, 3), ref: 4, gain: 1, dest: master })
          if (collapsed) collapseAt = now
        }
        if (collapsed && s < S_COLLAPSE - 40 && now - collapseAt > 120) collapsed = false

        // 足音: 水平移動の距離で刻む。ワープや停止中は鳴らさない。
        if (prev) {
          const d = Math.hypot(x - prev[0], z - prev[1])
          const speed = d / Math.max(dt, 1e-3)
          if (d > 2 || speed < 0.35) walked = Math.min(walked, stride * 0.6)
          else walked += d
        }
        prev = [x, z]
        if (walked >= stride) {
          walked = 0
          stride = rand(0.66, 0.78)
          const water = inWater(lat, s)
          const tunnelFloor = s > S_PORTAL && Math.abs(lat) < TUNNEL_HALF + 0.5
          const group = water ? (tunnelFloor ? 'stepWaterTunnel' : 'stepWater') : tunnelFloor ? 'stepTunnel' : 'stepRoad'
          // 隧道の中は響きの尾が重なるので、立体音響（HRTF）を通さず軽く鳴らす
          play(group, { at: tunnelFloor ? undefined : feet, ref: 1.2, gain: (water ? 0.5 : tunnelFloor ? 0.36 : 0.4) * rand(0.8, 1.05), detune: 0.05, dest: master })
        }
      }
    }

    // iOS は touchend / click / pointerup の中でしか音を解禁しない。操作 UI が伝播を止めても拾えるよう capture で聞く
    const events = ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'click', 'keydown'] as const
    const onGesture = () => { start(); audio() }
    for (const e of events) window.addEventListener(e, onGesture, { passive: true, capture: true })

    return () => {
      tick.current = null
      stopped = true
      for (const e of events) window.removeEventListener(e, onGesture, true)
      for (const id of timers) window.clearTimeout(id)
      closeAudio()
    }
  }, [volume])
  return null
}

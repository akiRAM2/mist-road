import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  BufferAttribute, BufferGeometry, CanvasTexture, LinearFilter, LinearMipmapLinearFilter,
  NoColorSpace, ShaderMaterial,
} from 'three'
import { useXRift } from '@xrift/world-components'
import { loadFonts } from '../shared/fonts'
import { boot } from '../rendering/volume'
import { startTitleMusic } from '../audio/titleMusic'

const TITLE = 'MIST ROAD'
const FONT = '"Shippori Mincho B1", "Yu Mincho", serif'
/** 文字の大きさ（em）に対する字間と、単語の間 */
const TRACKING = .92
const WORD_GAP = 1.15

/** 演出の時間割（秒）。文字を出し切ったあとは、ワールドの準備が終わるまで（最長 MAX_WAIT）そのまま待つ */
const T = { black: .4, textIn: 2.2, hold: 2.4, textOut: 1.5, gap: .25, reveal: 3 }
const MAX_WAIT = 20

const ease = (t: number) => { const x = Math.min(Math.max(t, 0), 1); return x * x * (3 - 2 * x) }

/** 1 文字 1 枚の板。横位置だけを別に持ち、字間をシェーダーで動かせるようにする。幅は全体で -1〜1 に正規化 */
function buildTitle() {
  const em = 176, cell = 256, cols = 4
  const glyphs = [...TITLE].filter(c => c !== ' ')
  const canvas = document.createElement('canvas')
  canvas.width = cell * cols
  canvas.height = cell * Math.ceil(glyphs.length / cols)
  const g = canvas.getContext('2d')!
  g.font = `700 ${em}px ${FONT}`
  g.fillStyle = '#fff'
  g.textAlign = 'left'
  g.textBaseline = 'alphabetic'
  // 送り幅ではなく字の見た目の幅で並べ、字間を目で見てそろえる
  const placed: { x: number; k: number }[] = []
  let pen = 0, k = 0
  for (const c of TITLE) {
    if (c === ' ') { pen += WORD_GAP * em; continue }
    const m = g.measureText(c)
    const w = m.actualBoundingBoxLeft + m.actualBoundingBoxRight
    const cx = (k % cols + .5) * cell, cy = (Math.floor(k / cols) + .5) * cell
    g.fillText(c, cx - w / 2 + m.actualBoundingBoxLeft, cy + em * .36)
    placed.push({ x: pen + w / 2, k })
    pen += w + TRACKING * em
    k++
  }
  const total = pen - TRACKING * em, half = total / 2
  const corner: number[] = [], offset: number[] = [], uv: number[] = [], index: number[] = []
  for (const { x, k } of placed) {
    const base = corner.length / 3, r = cell / 2 / half
    const u = k % cols / cols, v = 1 - Math.floor(k / cols) * cell / canvas.height
    const du = 1 / cols, dv = cell / canvas.height
    for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      corner.push((a * 2 - 1) * r, (b * 2 - 1) * r, 0)
      offset.push((x - half) / half)
      uv.push(u + a * du, v - (1 - b) * dv)
    }
    index.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(corner), 3))
  geometry.setAttribute('offset', new BufferAttribute(new Float32Array(offset), 1))
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2))
  geometry.setIndex(index)
  const map = new CanvasTexture(canvas)
  map.colorSpace = NoColorSpace
  map.minFilter = LinearMipmapLinearFilter
  map.magFilter = LinearFilter
  map.anisotropy = 4
  return { geometry, map }
}

const overlay = { transparent: true, depthTest: false, depthWrite: false, toneMapped: false, fog: false } as const
const noRaycast = () => null

/**
 * 入室時のオープニング。黒い画面に字間の広い白文字で「MIST ROAD」と出し、消えてからワールドを見せる。
 * 画面に重ねる HTML は使わず、最後に描く板で覆う（VR でも両眼に正しく出る）。
 * 黒い間もワールドは後ろで描かれているので、準備（boot.settledAt と boot.warmedAt）をこの裏で済ませられる。
 */
export function Opening({ onShown, onOpen }: {
  /** 文字が出切ったとき（ここから重い準備を始めてよい） */
  onShown?: () => void
  /** 文字を消し始めるとき（画面はまだ黒い） */
  onOpen?: () => void
}) {
  const { baseUrl } = useXRift()
  const gl = useThree(s => s.gl)
  const [done, setDone] = useState(false)
  const [title, setTitle] = useState<ReturnType<typeof buildTitle> | null>(null)
  const clock = useRef({ phase: 'in' as 'in' | 'hold' | 'out', t: 0, waited: 0, calm: 0, settled: 0 })

  // 曲は入室してすぐ始め、文字を消し始めるときに小さくする
  const endMusic = useRef<((fade: number) => void) | null>(null)
  useEffect(() => {
    const end = endMusic.current = startTitleMusic(baseUrl)
    return () => end(0)
  }, [baseUrl])

  useEffect(() => {
    let alive = true
    let made: ReturnType<typeof buildTitle> | null = null
    loadFonts(baseUrl).then(() => {
      if (!alive) return
      made = buildTitle()
      setTitle(made)
    })
    return () => { alive = false; made?.geometry.dispose(); made?.map.dispose() }
  }, [baseUrl])

  const { screen, black, white } = useMemo(() => {
    // 画面全体を覆う三角形 1 枚（投影を通さないので視野角・縦横・両眼によらず必ず覆う）
    const screen = new BufferGeometry()
    screen.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
    const black = new ShaderMaterial({
      ...overlay,
      uniforms: { uAlpha: { value: 1 } },
      vertexShader: 'void main(){ gl_Position=vec4(position.xy,0.,1.); }',
      fragmentShader: 'uniform float uAlpha; void main(){ gl_FragColor=vec4(0.,0.,0.,uAlpha); }',
    })
    const white = new ShaderMaterial({
      ...overlay,
      uniforms: { uMap: { value: null }, uAlpha: { value: 0 }, uTrack: { value: 1 }, uMaxHalf: { value: 10 } },
      // 視点から見た角度で大きさを決める。横長の画面は幅の 6 割弱、縦長のスマホは幅の 8 割強、VR は左右 21 度まで
      vertexShader: /* glsl */ `
        attribute float offset;
        uniform float uTrack, uMaxHalf;
        varying vec2 vUv;
        void main(){
          vUv=uv;
          float w=1./projectionMatrix[0][0], h=1./projectionMatrix[1][1];
          float fill=mix(.84,.56,smoothstep(.6,1.6,w/h));
          float k=min(w*fill,uMaxHalf);
          // 画面の中心から上へ、上端までの 36%（VR は約 11 度まで）ずらす
          float up=min(h*.36,uMaxHalf*.5);
          gl_Position=projectionMatrix*vec4((position.x+offset*uTrack)*k*4.,(position.y*k+up)*4.,-4.,1.);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap; uniform float uAlpha; varying vec2 vUv;
        void main(){ gl_FragColor=vec4(vec3(.93),texture2D(uMap,vUv).a*uAlpha); }`,
    })
    return { screen, black, white }
  }, [])
  useEffect(() => () => { screen.dispose(); black.dispose(); white.dispose() }, [screen, black, white])

  useFrame((_, dt) => {
    if (done) return
    const c = clock.current
    c.waited += Math.min(dt, 5)
    if (!title) return
    // 濃さを変えている間は、画面が一瞬止まっても飛ばないように 1 コマで進む時間を抑える
    c.t += Math.min(dt, c.phase === 'hold' ? 1 : .05)
    white.uniforms.uMap.value = title.map
    white.uniforms.uMaxHalf.value = gl.xr.isPresenting ? .38 : 10
    // 字間は出ている間じゅう、ごくゆっくり開き続ける
    white.uniforms.uTrack.value = 1 - .05 * Math.exp(-c.waited * .16)
    if (c.phase === 'in') {
      white.uniforms.uAlpha.value = ease((c.t - T.black) / T.textIn)
      if (c.t >= T.black + T.textIn) { c.phase = 'hold'; c.t = 0; onShown?.() }
      return
    }
    if (c.phase === 'hold') {
      // 準備が終わり、コマ送りが落ち着いてから幕を開ける（落ち着かない端末でも準備後 3 秒で開ける）
      const ready = boot.settledAt >= 0 && boot.warmedAt >= 0
      c.settled += ready ? Math.min(dt, 1) : 0
      c.calm = ready && dt < .045 ? c.calm + 1 : 0
      if (c.t >= T.hold && (c.calm >= 20 || c.settled > 3 || c.waited > MAX_WAIT)) { c.phase = 'out'; c.t = 0; endMusic.current?.(T.textOut + T.gap + T.reveal * .5); onOpen?.() }
      return
    }
    white.uniforms.uAlpha.value = 1 - ease(c.t / T.textOut)
    black.uniforms.uAlpha.value = 1 - ease((c.t - T.textOut - T.gap) / T.reveal)
    if (c.t >= T.textOut + T.gap + T.reveal) setDone(true)
  })

  if (done) return null
  return (
    <group name="opening" userData={{ swampSkipReflection: true }}>
      <mesh geometry={screen} material={black} frustumCulled={false} renderOrder={100000} raycast={noRaycast} />
      {title && <mesh geometry={title.geometry} material={white} frustumCulled={false} renderOrder={100001} raycast={noRaycast} />}
    </group>
  )
}

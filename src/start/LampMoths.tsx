import { useMemo } from 'react'
import { useFrame } from '@react-three/fiber'
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, CanvasTexture, DoubleSide, InstancedBufferAttribute,
  InstancedBufferGeometry, ShaderMaterial,
} from 'three'
import { rng } from '../shared/constants'
import { lamp } from '../rendering/beams'
import { LAMP_TUBE } from './lampParts'

/** 群れの中心：防犯灯の発光管のすぐ下 */
const LIGHT: [number, number, number] = [LAMP_TUBE[0], LAMP_TUBE[1] - .07, 0]

/** 蛾の羽（左右対称の前翅と後翅、翅脈と目玉模様）。白黒のマスクで、色はシェーダ側で付ける。 */
function wingTexture() {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const g = c.getContext('2d')!
  g.translate(64, 64)
  for (const s of [-1, 1]) {
    g.save()
    g.scale(s, 1)
    // 前翅
    g.fillStyle = '#fff'
    g.beginPath()
    g.moveTo(2, -6)
    g.bezierCurveTo(30, -40, 58, -38, 60, -18)
    g.bezierCurveTo(60, -4, 36, 6, 4, 4)
    g.fill()
    // 後翅
    g.beginPath()
    g.moveTo(3, 2)
    g.bezierCurveTo(30, 4, 44, 22, 36, 34)
    g.bezierCurveTo(26, 44, 8, 26, 2, 10)
    g.fill()
    // 翅脈と模様は少し暗く
    g.strokeStyle = 'rgba(0,0,0,.35)'
    g.lineWidth = 1
    for (let k = 0; k < 5; k++) {
      g.beginPath(); g.moveTo(4, -2); g.quadraticCurveTo(24, -16 - k * 3, 40 + k * 4, -30 + k * 6); g.stroke()
    }
    g.fillStyle = 'rgba(0,0,0,.45)'
    g.beginPath(); g.arc(38, -16, 5, 0, Math.PI * 2); g.fill()
    g.fillStyle = 'rgba(255,255,255,1)'
    g.beginPath(); g.arc(38, -16, 2, 0, Math.PI * 2); g.fill()
    g.restore()
  }
  // 胴
  g.fillStyle = 'rgba(0,0,0,.55)'
  g.beginPath(); g.ellipse(0, 4, 4, 18, 0, 0, Math.PI * 2); g.fill()
  const t = new CanvasTexture(c)
  return t
}

/**
 * 街灯に群がる虫。細かい羽虫の群れは点で、光の近くほど濃く速く飛ぶ。
 * 大きな蛾は数匹だけ羽ばたきながら灯具のまわりを旋回し、時々カバーにぶつかって離れる。
 * 動きはすべて頂点シェーダで計算するので CPU 負荷はない。電圧が落ちると群れは散る。
 */
export function LampMoths({ midges = 320, moths = 7 }: { midges?: number; moths?: number }) {
  const { swarm, wings } = useMemo(() => {
    const r = rng(2903)
    // 羽虫
    const g = new BufferGeometry()
    const seed = new Float32Array(midges * 4)
    for (let i = 0; i < midges; i++) seed.set([r(), r(), r(), r()], i * 4)
    g.setAttribute('position', new BufferAttribute(new Float32Array(midges * 3), 3))
    g.setAttribute('aSeed', new BufferAttribute(seed, 4))
    g.boundingSphere = null
    const swarm = {
      geo: g,
      mat: new ShaderMaterial({
        transparent: true, depthWrite: false, blending: AdditiveBlending,
        uniforms: { uTime: { value: 0 }, uPower: { value: 1 }, uLight: { value: LIGHT } },
        vertexShader: /* glsl */`
          attribute vec4 aSeed;
          uniform float uTime, uPower;
          uniform vec3 uLight;
          varying float vB;
          void main() {
            float t = uTime * (1.4 + aSeed.w * 2.2);
            // 光源からの距離。大半は 0.15〜0.9 m、一部は遠くをさまよう
            float rad = mix(.15, .9, pow(aSeed.x, 1.6)) + step(.88, aSeed.y) * 1.6 * aSeed.z;
            rad *= mix(2.2, 1., uPower);
            float a = t + aSeed.y * 40.;
            vec3 p = uLight + vec3(
              cos(a) * rad + sin(t * 3.7 + aSeed.z * 20.) * .08,
              sin(t * .9 + aSeed.x * 30.) * rad * .55 - .12 + sin(t * 5.1 + aSeed.y * 9.) * .05,
              sin(a * 1.13) * rad + cos(t * 4.3 + aSeed.w * 17.) * .08);
            vec4 mv = modelViewMatrix * vec4(p, 1.);
            gl_Position = projectionMatrix * mv;
            float d = distance(p, uLight);
            vB = uPower * (.25 + 1.6 / (1. + d * d * 6.)) * (.6 + .4 * sin(t * 13. + aSeed.z * 50.));
            gl_PointSize = clamp(.012 * projectionMatrix[1][1] * 600. / -mv.z, 1., 6.);
          }`,
        fragmentShader: /* glsl */`
          varying float vB;
          void main() {
            vec2 q = gl_PointCoord - .5;
            float a = 1. - smoothstep(.15, .5, length(q));
            gl_FragColor = vec4(vec3(1., .86, .62) * vB * a, 1.);
          }`,
      }),
    }
    // 蛾（羽 1 枚の板を、胴を軸に左右で羽ばたかせる）
    const quad = new BufferGeometry()
    quad.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3))
    quad.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2))
    quad.setIndex([0, 1, 2, 0, 2, 3])
    const ig = new InstancedBufferGeometry()
    ig.index = quad.index
    ig.setAttribute('position', quad.attributes.position)
    ig.setAttribute('uv', quad.attributes.uv)
    const ms = new Float32Array(moths * 4)
    for (let i = 0; i < moths; i++) ms.set([r(), r(), r(), r()], i * 4)
    ig.setAttribute('aSeed', new InstancedBufferAttribute(ms, 4))
    ig.instanceCount = moths
    const wings = {
      geo: ig,
      mat: new ShaderMaterial({
        side: DoubleSide, transparent: false, alphaTest: .5,
        uniforms: { uTime: { value: 0 }, uPower: { value: 1 }, uLight: { value: LIGHT }, uMap: { value: wingTexture() } },
        vertexShader: /* glsl */`
          attribute vec4 aSeed;
          uniform float uTime, uPower;
          uniform vec3 uLight;
          varying vec2 vUv;
          varying float vLit;
          void main() {
            float t = uTime * (.9 + aSeed.x * .6) + aSeed.y * 30.;
            // 灯具の下を楕円に旋回し、ときどきカバーへ突っ込む
            float dive = pow(max(0., sin(t * .7 + aSeed.z * 6.)), 12.);
            float rad = mix(.35 + aSeed.w * .4, .06, dive);
            vec3 c = uLight + vec3(cos(t) * rad, -.18 + sin(t * 1.7) * .12 + dive * .14, sin(t * 1.3) * rad * .8);
            vec3 vel = normalize(vec3(-sin(t), .2 * cos(t * 1.7), cos(t * 1.3) * .8) + 1e-4);
            // 体の向き：進行方向を前、上はほぼ上
            vec3 fwd = vel, up = vec3(0., 1., 0.);
            vec3 side = normalize(cross(up, fwd));
            up = cross(fwd, side);
            float flap = sin(uTime * (28. + aSeed.z * 10.) + aSeed.w * 6.) * .9;
            float span = .022 + aSeed.x * .012;
            // 左右の羽を胴の軸で折る（x の符号で側を決める）
            float sx = position.x;
            float ang = flap * sign(sx);
            vec3 local = side * position.x * span * cos(ang) + up * abs(position.x) * span * sin(ang) + fwd * position.y * span;
            vec4 mv = modelViewMatrix * vec4(c + local, 1.);
            gl_Position = projectionMatrix * mv;
            vUv = uv;
            vLit = uPower * (.35 + 1.4 / (1. + dot(c - uLight, c - uLight) * 8.));
          }`,
        fragmentShader: /* glsl */`
          uniform sampler2D uMap;
          varying vec2 vUv;
          varying float vLit;
          void main() {
            vec4 m = texture2D(uMap, vUv);
            if (m.a < .5) discard;
            // 下から照らされて半透明に光る淡い茶色の羽
            vec3 col = vec3(.62, .52, .38) * m.r * vLit;
            gl_FragColor = vec4(col, 1.);
          }`,
      }),
    }
    return { swarm, wings }
  }, [midges, moths])

  useFrame(({ clock }) => {
    const t = clock.elapsedTime
    for (const m of [swarm.mat, wings.mat]) {
      m.uniforms.uTime.value = t
      m.uniforms.uPower.value = lamp.power
    }
  })
  return (
    <group name="lamp-insects">
      <points geometry={swarm.geo} material={swarm.mat} frustumCulled={false} />
      <mesh geometry={wings.geo} material={wings.mat} frustumCulled={false} />
    </group>
  )
}

import { useMemo } from 'react'
import { useFrame } from '@react-three/fiber'
import { Color, InstancedBufferAttribute, InstancedBufferGeometry, NormalBlending, PlaneGeometry, ShaderMaterial, Vector3 } from 'three'
import { S_PORTAL, TUNNEL_HALF, frameAt, rng } from '../shared/constants'
import { air } from '../rendering/volume'

/**
 * 坑口から外へ、ゆっくり這い出してくる薄い煙。
 * 坑内の奥で生まれた板が道沿いに外へ流れ、坑口を出たところで広がりながら上へ逃げて消える。
 * 普段はほとんど見えない灰色で、懐中電灯の光の筋に入ったときだけ淡く浮かぶ。色は坑口の外の霧に合わせる。
 */
export function PortalSmoke({ count = 34 }: { count?: number }) {
  const geo = useMemo(() => {
    const r = rng(9091)
    const base = new PlaneGeometry(1, 1)
    const g = new InstancedBufferGeometry()
    g.index = base.index
    g.setAttribute('position', base.attributes.position)
    g.setAttribute('uv', base.attributes.uv)
    const off = new Float32Array(count * 4)
    for (let i = 0; i < count; i++) off.set([i / count + r() * .02, r(), r(), r()], i * 4)
    g.setAttribute('aOff', new InstancedBufferAttribute(off, 4))
    g.instanceCount = count
    return g
  }, [count])
  const mat = useMemo(() => {
    // 坑口の中心と、外へ向かう方向（道のりが減る向き）
    const f = frameAt(S_PORTAL)
    const mouth = new Vector3(f.x, 0, f.z)
    const out = new Vector3(-f.tx, 0, -f.tz)
    const side = new Vector3(f.rx, 0, f.rz)
    return new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: NormalBlending,
      uniforms: {
        ...air, uTime: { value: 0 },
        uMouth: { value: mouth }, uOut: { value: out }, uSide: { value: side }, uHalf: { value: TUNNEL_HALF },
        uColor: { value: new Color('#59615f') }, uLit: { value: new Color('#c0c6be') },
      },
      vertexShader: /* glsl */`
        attribute vec4 aOff;
        uniform float uTime, uHalf;
        uniform vec3 uMouth, uOut, uSide;
        varying vec2 vUv;
        varying vec3 vWp;
        varying float vFade;
        varying float vSeed;
        void main() {
          // 一枚あたり 26 秒で坑内 5 m から坑口外 4 m まで流れる
          float life = fract(aOff.x + uTime / 26.);
          float along = mix(-5., 4.2, life);
          float outside = smoothstep(-.5, 3.5, along);
          float lat = (aOff.y - .5) * 2. * (uHalf - .5) * (1. + outside * .8) + sin(uTime * .21 + aOff.z * 6.) * .25;
          float size = mix(1.4, 3.4, life) * (.8 + aOff.w * .5);
          vec3 c = uMouth + uOut * along + uSide * lat;
          c.y = .35 + aOff.z * 1.1 + outside * outside * 1.3 + size * .2;
          vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 wp = c + right * position.x * size + vec3(0., 1., 0.) * position.y * size * .55;
          float d = distance(cameraPosition, c);
          vFade = smoothstep(0., .12, life) * (1. - smoothstep(.62, 1., life)) * smoothstep(.8, 3., d);
          vUv = uv;
          vWp = wp;
          vSeed = aOff.w;
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.);
        }`,
      fragmentShader: /* glsl */`
        uniform sampler2D uMist;
        uniform vec4 uTorchA, uTorchB;
        uniform vec3 uAxisA, uAxisB;
        uniform float uTime;
        uniform vec3 uColor, uLit;
        varying vec2 vUv;
        varying vec3 vWp;
        varying float vFade;
        varying float vSeed;
        float beam(vec4 t, vec3 axis) {
          vec3 d = vWp - t.xyz; float l = length(d);
          return t.w * smoothstep(.914, .9916, dot(d / max(l, .001), axis)) / (1. + l * l * .05);
        }
        void main() {
          vec2 q = vUv - .5;
          float edge = 1. - smoothstep(.1, .5, length(q * vec2(1., 1.4)));
          vec2 flow = vec2(vSeed * 3.1, uTime * .011) + q * .35;
          float n = texture2D(uMist, flow).r * .55 + texture2D(uMist, flow * 2.7 + vec2(0., -uTime * .02)).g * .45;
          float a = edge * smoothstep(.3, .78, n) * vFade * .22;
          float lit = beam(uTorchA, uAxisA) + beam(uTorchB, uAxisB);
          vec3 col = mix(uColor, uLit, clamp(lit * .8, 0., 1.));
          a *= .6 + clamp(lit, 0., 1.6) * 1.6;
          gl_FragColor = vec4(col, a);
        }`,
    })
  }, [])
  useFrame(({ clock }) => { mat.uniforms.uTime.value = clock.elapsedTime })
  return <mesh geometry={geo} material={mat} frustumCulled={false} renderOrder={4} />
}

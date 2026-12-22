import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import {
  Color, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, NormalBlending, PlaneGeometry, ShaderMaterial,
} from 'three'
import { rng } from '../shared/constants'
import { air } from '../rendering/volume'

/**
 * 夜霧のちぎれ。地面すれすれに漂う大きな板を、カメラのまわりに循環させて並べる。
 * 普段はほのかな青灰色で、懐中電灯の光の中に入ると白く浮かぶ。
 * 近づくと薄くなり、板の切れ目や地面との交線が見えないようにする。
 * 半透明の重なりが重い端末では、ディザで抜くモードに切り替える（並べ替え不要・深度書き込みあり）。
 */
export function FogWisps({ count = 46, dither = false }: { count?: number; dither?: boolean }) {
  const ref = useRef<Mesh>(null)
  const geo = useMemo(() => {
    const r = rng(404)
    const base = new PlaneGeometry(1, 1)
    const g = new InstancedBufferGeometry()
    g.index = base.index
    g.setAttribute('position', base.attributes.position)
    g.setAttribute('uv', base.attributes.uv)
    const off = new Float32Array(count * 4)
    for (let i = 0; i < count; i++) off.set([r(), r(), r(), r()], i * 4)
    g.setAttribute('aOff', new InstancedBufferAttribute(off, 4))
    g.instanceCount = count
    return g
  }, [count])
  const mat = useMemo(() => new ShaderMaterial({
    transparent: !dither,
    depthWrite: dither,
    blending: NormalBlending,
    uniforms: { ...air, uTime: { value: 0 }, uColor: { value: new Color('#121a1d') }, uLit: { value: new Color('#7c8274') } },
    defines: dither ? { DITHER: 1 } : {},
    vertexShader: /* glsl */`
      attribute vec4 aOff;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vWp;
      varying float vFade;
      varying float vSeed;
      void main() {
        vec3 cam = cameraPosition;
        vec2 box = vec2(34.);
        vec2 p = aOff.xz * box + vec2(uTime * (.12 + aOff.w * .1), uTime * .05);
        vec3 c;
        c.xz = cam.xz + mod(p - cam.xz + box * .5, box) - box * .5;
        float size = 3.5 + aOff.w * 4.5;
        c.y = .35 + aOff.y * 1.4 + size * .18;
        // 板の向きは世界に固定する（カメラの方へ回すと、首を振ったときに霧が視界についてくるように見える）。
        // 真横から見て線にならないよう、向きが浅いほど薄くする。
        float yaw = aOff.w * 6.2832 + aOff.x * 3.1;
        vec3 right = vec3(cos(yaw), 0., sin(yaw));
        vec3 nrm = vec3(-right.z, 0., right.x);
        vec3 up = vec3(0., 1., 0.);
        vec3 wp = c + right * position.x * size + up * position.y * size * .45;
        float d = distance(cam.xz, c.xz);
        vec3 toC = normalize(vec3(c.x - cam.x, 0., c.z - cam.z) + 1e-4);
        float facing = smoothstep(.05, .6, abs(dot(nrm, toC)));
        // 近づいたときの消え方をゆっくりにする（2〜6 m で急に消えると、歩くたびに霧が出入りして見える）
        vFade = smoothstep(1., 10., d) * (1. - smoothstep(10., 16.5, d)) * facing;
        vUv = uv;
        vWp = wp;
        vSeed = aOff.w;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.);
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uMist;
      uniform vec4 uAir, uTorchA, uTorchB;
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
        float edge = 1. - smoothstep(.12, .5, length(q * vec2(1., 1.6)));
        vec2 flow = vWp.xz * .045 + vec2(uTime * .006, vSeed);
        float n = texture2D(uMist, flow + q * .18).r * .6 + texture2D(uMist, flow * 2.3 - uTime * .004).g * .4;
        float a = edge * smoothstep(.32, .75, n) * vFade * .26;
        // 坑内では外の霧を出さない
        a *= uAir.y;
        float lit = beam(uTorchA, uAxisA) + beam(uTorchB, uAxisB);
        vec3 col = mix(uColor * (.45 + .5 * uAir.y), uLit, clamp(lit * .8, 0., 1.));
        a *= .55 + clamp(lit, 0., 1.6) * 1.4;
        #ifdef DITHER
          float bayer = fract(dot(gl_FragCoord.xy, vec2(.5, .25)) + fract(gl_FragCoord.y * .5) * .5);
          if (a * 3. < bayer) discard;
          gl_FragColor = vec4(col, 1.);
        #else
          gl_FragColor = vec4(col, a);
        #endif
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }), [dither])
  useFrame(({ clock }) => { mat.uniforms.uTime.value = clock.elapsedTime })
  return <mesh ref={ref} geometry={geo} material={mat} frustumCulled={false} renderOrder={4} />
}

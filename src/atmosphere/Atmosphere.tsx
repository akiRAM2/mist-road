import { useUsers, useViewpoint } from '@xrift/world-components'
import { useEffect, useMemo } from 'react'
import { useFrame } from '@react-three/fiber'
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  ShaderMaterial,
  Vector3,
} from 'three'
import { LAMP_POS, PALETTE, rng } from '../shared/constants'
import { LAMP_TUBE } from '../start/lampParts'
import { air, backup, updateAir } from '../rendering/volume'
import { beams, lamp } from '../rendering/beams'
import { HORIZON, MOON_DIR } from './Sky'

/** 霧・環境光・月明かり */
export function Lighting() {
  return (
    <>
      <fogExp2 attach="fog" args={[HORIZON.getHex(), 0.042]} />
      <ambientLight intensity={0.040} color={PALETTE.ambient} />
      <hemisphereLight args={[PALETTE.hemiSky, PALETTE.hemiGround, 0.085]} />
      {/* 雲越しの月明かり（ごく弱い） */}
      <directionalLight
        position={MOON_DIR.clone().multiplyScalar(50).toArray()}
        intensity={0.068}
        color={PALETTE.moon}
      />
    </>
  )
}

export function GroundMist() {
  const {getLocalMovement}=useUsers()
  const {getViewpoint}=useViewpoint()
  useEffect(()=>()=>{backup.value=false},[])
  useFrame(({ camera, clock },dt) => {
    const e = camera.matrixWorld.elements
    const third=getViewpoint()==='third-person'
    const feet=getLocalMovement()?.position
    const x=third && feet?feet.x:e[12], z=third && feet?feet.z:e[14]
    air.uViewer.value.set(x,third && feet?feet.y+1:e[13],z,third?1:0)
    updateAir(x,z,clock.elapsedTime,dt)
  })
  return null
}

/**
 * 空気中の水滴・胞子。普段はほぼ見えず、懐中電灯の光の筋に入ったときだけ光る。
 * 粒子はカメラの周りにラップして並ぶので、どこまで歩いても同じ密度。
 */
export function Motes({ count = 540 }: { count?: number }) {
  const geo = useMemo(() => {
    const r = rng(99)
    const pos = new Float32Array(count * 3)
    const rnd = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      pos[i * 3] = r()
      pos[i * 3 + 1] = r()
      pos[i * 3 + 2] = r()
      rnd[i] = r()
    }
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(pos, 3))
    g.setAttribute('aRand', new BufferAttribute(rnd, 1))
    return g
  }, [count])

  const mat = useMemo(
    () =>
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uCam: { value: new Vector3() },
          uB0Pos: { value: beams[0].pos },
          uB0Dir: { value: beams[0].dir },
          uB0: { value: 0 },
          uB1Pos: { value: beams[1].pos },
          uB1Dir: { value: beams[1].dir },
          uB1: { value: 0 },
          uLamp: { value: new Vector3(LAMP_POS[0] + LAMP_TUBE[0], LAMP_TUBE[1], LAMP_POS[2]) },
          uLampI: { value: 1 },
          uColor: { value: new Color('#ffeedd') },
          uScale: { value: 1 },
        },
        vertexShader: /* glsl */ `
          attribute float aRand;
          uniform float uTime;
          uniform vec3 uCam;
          uniform vec3 uB0Pos; uniform vec3 uB0Dir; uniform float uB0;
          uniform vec3 uB1Pos; uniform vec3 uB1Dir; uniform float uB1;
          uniform vec3 uLamp; uniform float uLampI;
          uniform float uScale;
          varying float vBright;

          float beam(vec3 p, vec3 lp, vec3 ld, float power) {
            vec3 d = p - lp;
            float dist = length(d);
            float c = dot(d / max(dist, 0.001), ld);
            float cone = smoothstep(0.949, 0.9966, c);
            return power * cone / (1.0 + dist * dist * 0.035) * smoothstep(0.25, 1.0, dist);
          }

          void main() {
            vec3 box = vec3(16.0, 4.5, 16.0);
            vec3 p = position * box;
            // ゆっくり漂う
            p += vec3(
              sin(uTime * 0.21 + aRand * 31.0) * 0.35,
              uTime * (0.02 + aRand * 0.03),
              cos(uTime * 0.17 + aRand * 17.0) * 0.35
            );
            vec3 wp;
            wp.xz = uCam.xz + mod(p.xz - uCam.xz + box.xz * 0.5, box.xz) - box.xz * 0.5;
            wp.y = mod(p.y, box.y) + 0.05;

            float b = beam(wp, uB0Pos, uB0Dir, uB0) + beam(wp, uB1Pos, uB1Dir, uB1);
            float ld = distance(wp, uLamp);
            b += uLampI * 0.35 * (1.0-smoothstep(0.5,7.0,ld));
            // ちらちら瞬く
            b *= 0.55 + 0.45 * sin(uTime * (1.5 + aRand * 3.0) + aRand * 40.0);
            vBright = b*.29;

            vec4 mv = viewMatrix * vec4(wp, 1.0);
            gl_Position = projectionMatrix * mv;
            float size = (0.005 + aRand * 0.007) * uScale;
            gl_PointSize = b > 0.01 ? min(size * projectionMatrix[1][1] * 700.0 / -mv.z, 9.0 * uScale) : 0.0;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 uColor;
          varying float vBright;
          void main() {
            vec2 c = gl_PointCoord - 0.5;
            float a = 1.-smoothstep(0.1, 0.5, length(c));
            gl_FragColor = vec4(uColor * vBright * a * 0.9, 1.0);
          }
        `,
      }),
    [],
  )

  useFrame(({ camera, gl }, dt) => {
    const u = mat.uniforms
    u.uTime.value += dt
    camera.getWorldPosition(u.uCam.value)
    u.uB0.value = beams[0].power
    u.uB1.value = beams[1].power
    u.uLampI.value = lamp.power
    // 画面の高さに合わせて点の大きさを揃える
    u.uScale.value = gl.domElement.height / 900
  })

  return <points userData={{swampSkipReflection:true}} geometry={geo} material={mat} frustumCulled={false} renderOrder={8} />
}


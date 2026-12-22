import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { BackSide, BufferGeometry, CylinderGeometry, DoubleSide, Mesh, MeshBasicMaterial, PlaneGeometry, ShaderMaterial, Vector3 } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { PALETTE, rng } from '../shared/constants'
import { air, mistGLSL } from '../rendering/volume'
import { mistBandTexture, treeCardTexture, treelineTexture } from '../rendering/textures'

export const MOON_DIR = new Vector3(0.34, 0.26, -1).normalize()
export const HORIZON = PALETTE.fog

/**
 * 遠景の林と霧の帯にも、空と同じ手前の霧（懐中電灯・街灯の散乱込み）をかける。
 * かけないと、光の筋で空側の霧だけが明るくなり、木のシルエットだけが真っ黒に切り抜かれて浮く。
 */
function withNearMist(m: MeshBasicMaterial, key: string, extra?: (shader: { fragmentShader: string; uniforms: Record<string, unknown> }) => void) {
  m.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, air)
    shader.vertexShader = 'varying vec3 vMistWp;\n' + shader.vertexShader.replace(
      '#include <project_vertex>',
      '#include <project_vertex>\n vMistWp = (modelMatrix * vec4(transformed, 1.0)).xyz;',
    )
    shader.fragmentShader = 'varying vec3 vMistWp;\n#define MIST_STEPS 4\n' + mistGLSL + shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      'outgoingLight = inMist(outgoingLight, vMistWp);\n#include <opaque_fragment>',
    )
    extra?.(shader)
  }
  m.customProgramCacheKey = () => 'nearMist-' + key
  return m
}

/**
 * 雲のかかった夜空。上下対称に描くので、水面越しには空の映り込みとして見える。
 * カメラに追従させて、常に背景として出す。
 */
export function Sky() {
  const ref = useRef<Mesh>(null)
  const mat = useMemo(
    () =>
      new ShaderMaterial({
        side: BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          ...air,
          uTime: { value: 0 },
          uMoon: { value: MOON_DIR },
          // 手前の森や霧より確実に暗くならない、自然で深い夜空の輝度
          uHorizon: { value: PALETTE.skyHorizon.clone() },
          uZenith: { value: PALETTE.skyZenith.clone() },
        },
        vertexShader: /* glsl */ `
          varying vec3 vDir;
          void main() {
            vDir = normalize((modelMatrix * vec4(position, 0.0)).xyz);
            vec4 p = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
            gl_Position = p.xyww;
          }
        `,
        fragmentShader: /* glsl */ `
          #define MIST_STEPS 7
          ${mistGLSL}
          uniform float uTime;
          uniform vec3 uMoon;
          uniform vec3 uHorizon;
          uniform vec3 uZenith;
          varying vec3 vDir;

          float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float noise(vec2 p) {
            vec2 i = floor(p); vec2 f = fract(p);
            vec2 u = f * f * (3.0 - 2.0 * f);
            return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
          }
          vec3 hash3(vec3 p) {
            p = fract(p * vec3(.1031, .1030, .0973));
            p += dot(p, p.yxz + 33.33);
            return fract((p.xxy + p.yxx) * p.zyx);
          }
          // 方向ベクトルを3次元の格子に割り、まばらなセルにだけ星を置く。
          float stars(vec3 d, float scale, float density, float size) {
            vec3 p = d * scale;
            vec3 i = floor(p);
            vec3 r = hash3(i);
            if (r.x > density) return 0.0;
            vec3 c = i + .25 + .5 * hash3(i + 17.0);
            float dist = length(p - c);
            float tw = .65 + .35 * sin(uTime * (1.3 + 2.7 * r.y) + r.z * 40.0);
            return smoothstep(size, 0.0, dist) * (.25 + .75 * r.z * r.z) * tw;
          }
          float fbm(vec2 p) {
            float v = 0.0; float a = 0.5;
            for (int i = 0; i < 5; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; }
            return v;
          }

          void main() {
            vec3 d = normalize(vDir);
            bool below = d.y < 0.0;
            // 水面下は上空を反転した映り込み
            vec3 m = vec3(d.x, abs(d.y), d.z);
            float h = m.y;
            vec3 col = mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.55));

            // 雲
            vec2 uv = m.xz / (h + 0.18) * 1.6 + vec2(uTime * 0.004, uTime * 0.0015);
            float c = fbm(uv);
            float cloud = smoothstep(0.42, 0.78, c);
            float md = max(dot(m, uMoon), 0.0);
            // 厚い雲は夜空に馴染む暗い藍灰。水面の空も同じ明度。
            vec3 cloudCol = vec3(.0024,.0036,.0048) + vec3(.004,.0055,.0065)*pow(md,9.);
            // 星は雲の切れ間だけ。地平線近くは霞で消える。
            float st = stars(m, 160.0, .045, .32) * 1.0 + stars(m, 360.0, .06, .36) * .45;
            st *= (1.0 - .92 * cloud) * smoothstep(.04, .3, h);
            col += vec3(.82, .88, 1.0) * st * .58;
            col=mix(col,cloudCol,(.18+.52*cloud)*smoothstep(.0,.17,h));
            // 物理整合：夜空は手前の霧の奥にあるため、地平線付近ほど手前の霧散乱をそのまま通す（近い木より空が暗くなる逆転を防ぐ）
            col = mix(col, inMist(col, cameraPosition+d*72.), mix(1.0, .38, smoothstep(.04, .48, h)));
            if (below) col *= mix(1.,.41,smoothstep(.0,.09,h));
            gl_FragColor = vec4(col, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `,
      }),
    [],
  )

  useFrame(({ camera }, dt) => {
    mat.uniforms.uTime.value += dt
    ref.current?.position.copy(camera.position)
  })

  return (
    <mesh ref={ref} material={mat} renderOrder={1} frustumCulled={false}>
      <sphereGeometry args={[200, 32, 16]} />
    </mesh>
  )
}

/** 遠くの林のシルエット（水面への映り込みも込み） */
export function Treeline() {
  const mat = useMemo(
    () =>
      new MeshBasicMaterial({
        map: treelineTexture(),
        color: '#060a0b',
        opacity: 0.78,
        transparent: true,
        alphaTest: 0.05,
        side: BackSide,
        fog: false,
        depthWrite: false,
      }),
    [],
  )
  useMemo(()=>withNearMist(mat,'treeline',shader=>{
    shader.uniforms.uHaze=air.uMist
    shader.fragmentShader='uniform sampler2D uHaze;\n'+shader.fragmentShader.replace(
      '#include <map_fragment>',`#include <map_fragment>
        float bank=texture2D(uHaze,vMapUv*vec2(1.7,1.2)).r;
        diffuseColor.a*=smoothstep(.01,.23,abs(vMapUv.y-.5)+bank*.21);
      `)
  }),[mat])
  return (
    <mesh position={[0, 0, -60]} material={mat} renderOrder={-9}>
      <cylinderGeometry args={[150, 150, 60, 48, 1, true]} />
    </mesh>
  )
}


/**
 * 地平線の切れ目を隠す遠景。水面の果ての上に低くかかる霧の帯と、その奥に立つ木のシルエットのカード。
 * 霧の帯はカードの根元と、水面・地形の終わる線を覆う。
 */
export function HorizonVeil() {
  const { band, cards, cardMat, bandMat } = useMemo(() => {
    const bandMat = withNearMist(new MeshBasicMaterial({ map: mistBandTexture(), color: '#0d1516', transparent: true, depthWrite: false, side: BackSide, fog: false }), 'band')
    const cardMat = withNearMist(new MeshBasicMaterial({ map: treeCardTexture(), color: '#050809', transparent: true, alphaTest: .35, side: DoubleSide, fog: false }), 'cards')
    // カード：中心 (0, -60) から半径 92〜122 m の輪に、高さ 9〜19 m の木を並べる（道の奥＝トンネルの山側は除く）
    const r = rng(907)
    const geos: BufferGeometry[] = []
    for (let i = 0; i < 150; i++) {
      const a = r() * Math.PI * 2
      const R = 92 + r() * 30
      const x = Math.cos(a) * R, z = -60 + Math.sin(a) * R
      const h = 9 + r() * 10, w = h * (.55 + r() * .35)
      const g = new PlaneGeometry(w, h).translate(0, h / 2 - 1.2, 0)
      // 中心を向ける
      g.rotateY(Math.atan2(-x, -(z + 60)))
      // 左右反転のばらつき
      if (r() < .5) { const uv = g.attributes.uv; for (let k = 0; k < uv.count; k++) uv.setX(k, 1 - uv.getX(k)) }
      geos.push(g.translate(x, 0, z))
    }
    const cards = mergeGeometries(geos)!
    const band = new CylinderGeometry(86, 86, 16, 64, 1, true).translate(0, 6, -60)
    return { band, cards, cardMat, bandMat }
  }, [])
  return (
    <group>
      <mesh geometry={cards} material={cardMat} renderOrder={-8} />
      <mesh geometry={band} material={bandMat} renderOrder={20} />
    </group>
  )
}

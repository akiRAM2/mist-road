import { scatterSilt } from './silt'
import { waterWindGLSL } from './wind'
import { compact } from '../shared/quality'
import { waveShader, waterField } from './waves'
import { surface, weather, weatherKey, soil } from './weathering'
import { air, mistGLSL } from './volume'
import { chopNormal, weatheredMetalTexture } from './textures'
import {
  DataTexture,
  LinearFilter,
  Material,
  MeshStandardMaterial,
  RGBAFormat,
  ShaderChunk,
  UnsignedByteType,
  Vector4,
  type MeshStandardMaterialParameters,
} from 'three'
import { bankHeight, roadHeight, ROAD_HALF, S_PORTAL, TUNNEL_HALF, WATER_Y, smoothstep, toLocal } from '../shared/constants'

// ---------------------------------------------------------------------------
// トンネルの中の「暗さ」マップ
// 空からの環境光（hemisphere / ambient）はトンネルの中に届かないので、
// ワールドの XZ → 暗さ のテクスチャを作り、環境光だけを弱める。
// ---------------------------------------------------------------------------

const DARK_BOUNDS = new Vector4(-45, -165, 90, 210) // minX, minZ, sizeX, sizeZ
let darkTex: DataTexture | null = null

function darkMap() {
  if (darkTex) return darkTex
  const W = 224
  const H = 512
  const data = new Uint8Array(W * H * 4)
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const x = DARK_BOUNDS.x + ((i + 0.5) / W) * DARK_BOUNDS.z
      const z = DARK_BOUNDS.y + ((j + 0.5) / H) * DARK_BOUNDS.w
      const { s, lat } = toLocal(x, z)
      let v = 1
      if (s > S_PORTAL - 1 && Math.abs(lat) < TUNNEL_HALF + 0.8) {
        v = 1 - 0.97 * smoothstep(S_PORTAL - 1, S_PORTAL + 9, s)
      }
      const k = (j * W + i) * 4
      data[k] = Math.round(v * 255)
      const bed=lat < -ROAD_HALF ? bankHeight(lat,s) : lat>ROAD_HALF ? -.25 : roadHeight(lat,s)
      data[k+1]=Math.round(255*Math.min(1,Math.max(0,-bed/.13)))
      // 柳の葉を垂らしてよい所（道の上は頭上を開ける）。スタート背後の倒木の山より奥は道の上でも垂らす
      data[k+2]=Math.round(255*Math.max(smoothstep(1.8,3.95,Math.abs(lat)),smoothstep(-1.5,-2.6,s)))
      // 浅瀬の精度を残し、路肩の先は深い沼へ連続的に沈める。
      const depth=lat>ROAD_HALF
        ? -roadHeight(ROAD_HALF,s)+.56*(lat-ROAD_HALF)
        : -bed
      data[k+3]=Math.round(255*Math.sqrt(Math.max(0,Math.min(1,depth/.88))))
    }
  }
  const t = new DataTexture(data, W, H, RGBAFormat, UnsignedByteType)
  t.magFilter = LinearFilter
  t.minFilter = LinearFilter
  t.needsUpdate = true
  darkTex = t
  return t
}

type PatchOptions = {
  /** 1: 水面より上だけ / -1: 水面より下だけ / 0: 切らない */
  clip?: 1 | -1 | 0
  key?: string
}

/**
 * ワールド用の共通シェーダーパッチ。
 * - 水面で切る（鏡像の映り込み用）
 * - トンネル内では環境光を消す
 */
export function appendCacheKey<T extends Material>(material: T, tag: string): T {
  const prevKey = material.customProgramCacheKey.bind(material)
  material.customProgramCacheKey = () => `${prevKey()}|${tag}`
  return material
}

export function worldPatch<T extends Material>(material: T, { clip = 0, key = '' }: PatchOptions = {}): T {
  const prev = material.onBeforeCompile
  const hasCustomKey = material.customProgramCacheKey !== Material.prototype.customProgramCacheKey
  const prevKey = hasCustomKey
    ? material.customProgramCacheKey.bind(material)
    : prev !== Material.prototype.onBeforeCompile
      ? () => prev.toString()
      : () => ''
  material.onBeforeCompile = (shader, renderer) => {
    // 再帰反射材にも配光マップ、減衰と影を共通で適用する。
    shader.fragmentShader=shader.fragmentShader
      .replace(
        '#include <lights_fragment_begin>',
        // 月明かり（平行光）もトンネルの中には届かない
        'float dk = texture2D(uDarkMap, (vWp.xz - uDarkBounds.xy) / uDarkBounds.zw).r; dk*=mix(uAir.y,1.,step(.15,uAir.y));\n' +
          ShaderChunk.lights_fragment_begin.replace(
            'getSpotLightInfo( spotLight, geometryPosition, directLight );',
            'getSpotLightInfo( spotLight, geometryPosition, directLight );\n directLight.color /= 1. + max(max(directLight.color.r,directLight.color.g),directLight.color.b)/12.;',
          ).replace(
            'getDirectionalLightInfo( directionalLight, directLight );',
            'getDirectionalLightInfo( directionalLight, directLight );\n directLight.color *= dk;',
          ),
      )
    prev?.call(material, shader, renderer)
    const isRetro=!!shader.uniforms.uReturnGain
    Object.assign(shader.uniforms, air, soil)
    shader.uniforms.uSurface = surface
    shader.uniforms.uClipSide = { value: clip }
    shader.uniforms.uWaterY = { value: WATER_Y }
    shader.uniforms.uDarkMap = { value: darkMap() }
    shader.uniforms.uDarkBounds = { value: DARK_BOUNDS }
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', 'varying vec3 vWp;\nvoid main() {')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec4 wpTmp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wpTmp = instanceMatrix * wpTmp;
        #endif
        vWp = (modelMatrix * wpTmp).xyz;`,
      )
    if(key==='water'||key==='road-wet'){
      Object.assign(shader.uniforms, waterField)
      shader.uniforms.uChop={value:chopNormal()}
    }
    if(key==='water'){
      shader.vertexShader=waterWindGLSL+shader.vertexShader.replace('#include <begin_vertex>',`
        #include <begin_vertex>
        // 水平に寝かせたPlaneのローカルZがワールドの高さ。
        transformed.z+=windHeight((modelMatrix*vec4(position,1.)).xz);
      `)
    }
    shader.fragmentShader = '#define MIST_STEPS ' + (compact ? (key==='canopy'||key==='fronds'?3:4) : clip<0?5:8) + '\n' + mistGLSL + shader.fragmentShader
      .replace('#include <fog_fragment>', '')
      .replace('#include <opaque_fragment>', `
        if(uAir.w>.001){
          vec3 vv = normalize(vViewPosition);
          float cone = smoothstep(.94,.997,vv.z);
          outgoingLight+=uAir.w*diffuseColor.rgb*vec3(1.,.89,.7)*max(0.,dot(normal,vv))*cone*26./(6.+dot(vViewPosition,vViewPosition))
            ${isRetro?'*returnGain(1.,cone*26./(6.+dot(vViewPosition,vViewPosition)))':''};
        }
        ${key==='water'?'/* water optics */':'outgoingLight += diffuseColor.rgb*torchSpill(vWp, inverseTransformDirection(normal, viewMatrix));\n        outgoingLight = inMist(outgoingLight, vWp);'}
        #include <opaque_fragment>`)
      .replace(
        'void main() {',
        'varying vec3 vWp;\nuniform float uClipSide;\nuniform float uWaterY;\nuniform sampler2D uDarkMap;\nuniform vec4 uDarkBounds;\nvoid main() {',
      )
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
        if ((vWp.y - uWaterY) * uClipSide < 0.0) discard;`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        {
          reflectedLight.indirectDiffuse *= dk;
          #if defined(RE_IndirectSpecular)
            reflectedLight.indirectSpecular *= dk;
          #endif
        }`,
      )
    if(['fronds','canopy','crown','bark','bank-plants'].includes(key) && clip>=0){
      shader.fragmentShader='uniform vec4 uViewer;\n'+shader.fragmentShader.replace(
        '#include <alphatest_fragment>',`
        #include <alphatest_fragment>
        // 三人称ではカメラとアバターの間の枝葉だけをディザで抜く。
        vec3 axis=uViewer.xyz-cameraPosition;
        float along=clamp(dot(vWp-cameraPosition,axis)/max(.001,dot(axis,axis)),0.,1.);
        float gap=distance(vWp,cameraPosition+axis*along);
        float cover=mix(smoothstep(.23,.66,distance(vWp,cameraPosition)),smoothstep(.95,1.68,gap),uViewer.w);
        if(cover<1. && cover<fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.005837)))))discard;
        `)
    }
    if(key==='road-wet')shader.fragmentShader=waveShader+'uniform sampler2D uChop;\n'+shader.fragmentShader
    if(key==='water')shader.fragmentShader=waveShader+`
      varying vec2 vSlope;
      uniform sampler2D uReflection;
      uniform mat4 uReflectionVP;
      uniform float uReflectionPower;
      uniform sampler2D uChop;
    `+shader.fragmentShader
      .replace('#include <normal_fragment_maps>', `
        // 2m単位のさざ波に、向き・周期・速度の違う第二波を重ねる。
        vec2 surfaceP=vWp.xz;
        mat2 rot=mat2(.8,.6,-.6,.8);
        mat2 rot2=mat2(.34,-.94,.94,.34);
        float t=uAir.x;
        // 大きな低周波ノイズで座標をゆがめ、2〜3 mごとの繰り返しを崩す。
        vec2 warp=(texture2D(uMist,surfaceP*.041+vec2(.37,.11)).rg-.5)*2.6;
        vec2 wp=surfaceP+warp*vec2(.38,.22);
        vec2 capillary=texture2D(normalMap,wp*.5-t*vec2(.052,.021)).rg*2.-1.;
        vec2 crossWave=texture2D(normalMap,rot*wp*.327-t*vec2(.018,-.035)).rg*2.-1.;
        // 性格の違う不規則な小波を、場所ごとに割合を変えて混ぜる。
        vec2 chopA=(texture2D(uChop,rot2*wp*.43+t*vec2(.027,-.019)).rg*2.-1.)*rot2;
        vec2 chopB=texture2D(uChop,wp*vec2(.128,.178)-t*vec2(.009,.013)).rg*2.-1.;
        float blendM=smoothstep(.32,.68,texture2D(uMist,surfaceP*.023+vec2(.62,.29)).g);
        float calm=.55+.9*texture2D(uMist,surfaceP*.057+vec2(.13,.71)).r;
        capillary=mix(capillary,chopA,.35+.5*blendM)*calm;
        crossWave=mix(crossWave,chopB,.6-.4*blendM);
        float distFade=1.-smoothstep(8.,34.,length(vViewPosition));
        vec2 wind=vSlope+(capillary*.083+(crossWave*rot)*.056)*mix(.35,1.,uAir.y)*distFade;
        vec4 wave=waveAt(surfaceP);
        vec2 slope=wind+wave.xy*.93;
        normal=normalize(normal+mat3(viewMatrix)*vec3(slope.x,0.,slope.y));
        float fresnel=pow(1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.),3.);
        float glint=length(wave.xy);
        float farShore=smoothstep(17.,54.,length(vViewPosition));
        vec4 bed=texture2D(uDarkMap,(surfaceP-uDarkBounds.xy)/uDarkBounds.zw);
        float border=smoothstep(.015,.48,bed.g);
        vec4 clipWater=uReflectionVP*vec4(vWp,1.);
        vec2 reflectedUV=.5+.5*clipWater.xy/max(clipWater.w,.001);
        vec3 rippleN=normal*mat3(viewMatrix);
        vec2 offset=(mat3(viewMatrix)*vec3(rippleN.x,0.,rippleN.z)).xy;
        reflectedUV+=vec2(-offset.x,offset.y)*vec2(.045,.105)*(1.-.65*farShore);
        float edgeFade=1.-smoothstep(.45,.5,max(abs(reflectedUV.x-.5),abs(reflectedUV.y-.5)));
        // 影の底は inMist が最後に足すので、映り込みに入っている分は引く（二重に足すと水面だけ青く浮く）
        vec3 reflected=max(texture2D(uReflection,clamp(reflectedUV,.002,.998)).rgb-uShadowFloor*uAir.y,0.);
        float shine=mix(.32,.85,fresnel)*mix(.73,1.,border)*edgeFade*uReflectionPower;
      `).replace('/* water optics */',`
        ${scatterSilt}
        outgoingLight+=vec3(.006,.014,.017)*farShore*(.22+texture2D(uMist,vWp.xz*.018).r)*uAir.y;
        outgoingLight+=vec3(.19,.33,.38)*glint*(.22+uAir.y);
        outgoingLight=inMist(outgoingLight*(1.-shine*.44),vWp)+reflected*shine;
      `)
    shader.fragmentShader=weather(shader.fragmentShader,key)
  }
  // シェーダーの分岐に実際に影響する要素だけをキャッシュキーに含め、同一シェーダーの重複コンパイルを防ぐ
  const mistSteps = compact ? (key === 'canopy' || key === 'fronds' ? 3 : 4) : clip < 0 ? 5 : 8
  const dither = ['fronds', 'canopy', 'crown', 'bark', 'bank-plants'].includes(key) && clip >= 0 ? 'd' : ''
  const special = key === 'water' || key === 'road-wet' ? key : ''
  const wpKey = `wp${clip}|m${mistSteps}|${dither}|${special}|${weatherKey(key)}`
  material.customProgramCacheKey = () => `${prevKey()}|${wpKey}`
  return material
}

/** テクスチャのない部品に汚れ・錆・傷のテクスチャと凹凸を付ける（無地のモデルを残さない） */
export function grimed<T extends MeshStandardMaterial>(m: T, bump = .7): T {
  if (!m.map) { m.map = weatheredMetalTexture(); if (!m.bumpMap) { m.bumpMap = m.map; m.bumpScale = bump } }
  return m
}

/** 互換: 水面で切る + トンネルの暗さ */
export function clipToWater<T extends Material>(material: T, side: 1 | -1, key = ''): T {
  return worldPatch(material, { clip: side, key })
}

export type RetroOptions = MeshStandardMaterialParameters & {
  /** 法線を視線方向へ寄せる量（0-1） */
  retro?: number
  /** 弱い入射光に対する再帰反射の追加倍率 */
  returnGain?: number
  /** color_fragment で定義した反射シート部分のマスク */
  tapeMask?: boolean
}

/**
 * 法線を観測者の方向へ寄せる「疑似・再帰反射」マテリアル。
 * 光源が視点の近く（手に持った懐中電灯）にあるほど強く光って見える。
 */
export function makeRetroMaterial({ retro = 0.9, returnGain = 6.5, tapeMask = false, ...params }: RetroOptions) {
  const mat = new MeshStandardMaterial({ roughness: 0.35, metalness: 0.1, ...params })
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uReturnGain={value:returnGain}
    shader.uniforms.uRetro = { value: retro }
    shader.uniforms.uObserver = air.uViewer
    Object.assign(shader.uniforms,{uMirrorPass:air.uMirrorPass,uRTorchA:air.uTorchA,uRTorchB:air.uTorchB,uRAxisA:air.uAxisA,uRAxisB:air.uAxisB})
    shader.vertexShader = 'varying vec3 vDirtP;\n' + shader.vertexShader.replace('#include <project_vertex>',
      `#include <project_vertex>
       vDirtP = (modelMatrix * vec4(transformed, 1.)).xyz;`)
    shader.fragmentShader =
      `uniform float uRetro, uReturnGain, uMirrorPass;
       uniform vec4 uObserver, uRTorchA, uRTorchB;
       uniform vec3 uRAxisA, uRAxisB;
       varying vec3 vDirtP;
       // 水面の鏡像の中の反射材：懐中電灯→水面→反射材→水面→目。鏡像の世界では「水面で折り返した懐中電灯」が
       // 鏡像の目のすぐそばにあるので、同じ再帰反射が起きる。水面の反射率（フレネル）を 1 回ぶん掛けて弱める
       // （目へ戻る 2 回目は水面のシェーダーが掛ける）。浅い角度ほど水面がよく反射するので強くなる。
       float mirrorReturn(vec4 torch, vec3 axis){
         vec3 mt=vec3(torch.x,-torch.y,torch.z), ma=vec3(axis.x,-axis.y,axis.z);
         vec3 toP=vDirtP-mt; float d=length(toP);
         float cone=smoothstep(.9,.9828,dot(toP/d,ma));
         float align=smoothstep(.9,.996,dot(normalize(cameraPosition-vDirtP),-toP/d));
         float F=.02+.98*pow(1.-clamp(abs(toP.y)/d,0.,1.),5.);
         return torch.w*cone*align*F/(1.+d*d*.03);
       }
       float dirtHash(vec3 p){ p=fract(p*.3183099+.1); p*=17.; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
       float dirtNoise(vec3 p){
         vec3 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
         return mix(mix(mix(dirtHash(i),dirtHash(i+vec3(1,0,0)),f.x),mix(dirtHash(i+vec3(0,1,0)),dirtHash(i+vec3(1,1,0)),f.x),f.y),
                    mix(mix(dirtHash(i+vec3(0,0,1)),dirtHash(i+vec3(1,0,1)),f.x),mix(dirtHash(i+vec3(0,1,1)),dirtHash(i+vec3(1,1,1)),f.x),f.y),f.z);
       }
       // 反射材の汚れ。泥の染み・すす・細かい擦り傷で、反射色が一色に飛ばないようにする。
       float retroDirt(vec3 p){
         float blot=dirtNoise(p*vec3(6.,9.,6.))*.6+dirtNoise(p*19.)*.4;
         float streak=dirtNoise(vec3(p.x*34.,p.y*2.2,p.z*34.));
         float speck=step(.83,dirtHash(floor(p*140.)));
         return clamp(smoothstep(.45,.85,blot)*.55+smoothstep(.6,.95,streak)*.3+speck*.25,0.,.72);
       }
       // 近距離ではハイライトを圧縮し、暗い反射材に届く弱い光ほど強く戻す。
       float returnGain(float alignment,float incident){
         float a=smoothstep(.905,.998,alignment); float core=1.+.38*smoothstep(.962,.999,alignment); return 1.+uReturnGain*a*core/(1.+1.05*incident);
       }
      ` +
      shader.fragmentShader.replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
         // 反射を返す先（観測者）。一人称・VR はカメラ、三人称はカメラではなくアバターの頭。
         // 三人称でも手元のライトで照らしたときの光り方を一人称とそろえる。
         vec3 retroDir = normalize(vViewPosition);
         if (uObserver.w > .5) {
           vec3 head = (viewMatrix * vec4(uObserver.xyz + vec3(0., .55, 0.), 1.)).xyz;
           retroDir = normalize(head + vViewPosition);
         }
         normal = normalize(mix(normal, retroDir, uRetro${tapeMask ? "*tape" : ""}));`,
      ).replace('#include <color_fragment>',`#include <color_fragment>
         diffuseColor.rgb *= mix(vec3(1.), vec3(.34,.27,.18), retroDirt(vDirtP));`)
       .replace('#include <emissivemap_fragment>',`#include <emissivemap_fragment>
         if(uMirrorPass>.5) totalEmissiveRadiance+=diffuseColor.rgb*vec3(1.,.89,.72)*uReturnGain*.35*(mirrorReturn(uRTorchA,uRAxisA)+.4*mirrorReturn(uRTorchB,uRAxisB))${tapeMask ? '*tape' : ''};`).replace('#include <lights_fragment_begin>',ShaderChunk.lights_fragment_begin)
       .replace('#undef SPOT_LIGHT_MAP_INDEX',`#undef SPOT_LIGHT_MAP_INDEX
         // 配光を掛けた後のスポット光だけを増幅。環境光と月光はそのまま。
         directLight.color*=${tapeMask ? "mix(1., " : ""}returnGain(dot(retroDir,directLight.direction),
            max(directLight.color.r,max(directLight.color.g,directLight.color.b)))${tapeMask ? ", tape)" : ""};`)
  }
  mat.customProgramCacheKey = () => `swamp-retro-${tapeMask ? 1 : 0}`
  return mat
}

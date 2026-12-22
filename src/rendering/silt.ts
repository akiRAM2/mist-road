// 泥底は実際の冠水路。視線が水に入る位置を逆算し、屈折で土と落葉のUVをずらす。
// 画面のカラーや深度のコピーは不要。視点ごとに計算する。
export const refractBed=/* glsl */`
  float submersion=max(0.,-vWp.y);
  vec3 incident=normalize(vWp-cameraPosition);
  vec2 waterEntry=vWp.xz-incident.xz*submersion/max(.12,-incident.y);
  vec2 surfaceSlope=waveAt(waterEntry).xy*.93;
  mat2 eddy=mat2(.34,-.94,.94,.34);
  vec2 driftUV=waterEntry+(texture2D(uMist,waterEntry*.041+vec2(.37,.11)).rg-.5)*vec2(.988,.572);
  vec2 bend=(texture2D(uChop,eddy*driftUV*.43+uAir.x*vec2(.027,-.019)).rg-.5)*eddy*.16;
  vec3 through=refract(incident,normalize(vec3(bend.x+surfaceSlope.x,1.,bend.y+surfaceSlope.y)),.751);
  vec2 bedPoint=waterEntry+through.xz*submersion/max(.32,-through.y);
  projectUV+=clamp(bedPoint-vWp.xz,vec2(-.25),vec2(.25));
`

// スポット光の配光・影を反映済みの照度から、泥粒子による散乱を近似する。
// 実際の水深はuDarkMap.aに平方根で格納。角度の浅い視線では水面反射が勝つ。
export const scatterSilt=/* glsl */`
  float metres=max(0.,bed.a*bed.a*.88+vWp.y);
  float incidence=clamp(dot(normal,normalize(vViewPosition)),0.,1.);
  vec3 insideRay=refract(normalize(vWp-cameraPosition),rippleN,.751);
  float path=metres/max(.45,-insideRay.y);
  vec2 column=surfaceP+insideRay.xz*min(.16,path*.48);
  vec2 current=vec2(.014,.005)*t;
  vec2 cloud=texture2D(uMist,(column-current+warp*.22)*.081).rg;
  vec2 grains=texture2D(uMist,(rot*column-current*.54+cloud*.22)*.32).gb;
  float stirred=smoothstep(.008,.42,wave.w);
  float clay=smoothstep(.23,.8,cloud.r*.64+cloud.g*.36+.08*warp.x);
  float density=4.6+5.6*clay+2.9*(grains.x-.5)+stirred*13.;
  float absorb=1.-exp(-density*path);
  float shallows=smoothstep(.001,.024,metres);
  float cover=mix(absorb,1.,smoothstep(.105,.25,metres*(.78+.48*cloud.g)));
  diffuseColor.a=shallows*mix(cover,1.,.52*fresnel);

  // ライトの軸から外れると暗いオリーブ色へ。泥の密な筋と微小な浮遊物を残す。
  float lux=PI*reflectedLight.directDiffuse.r/max(.0001,diffuseColor.r);
  float headlamp=uAir.w*smoothstep(.94,.997,normalize(vViewPosition).z)
      *incidence*26./(6.+dot(vViewPosition,vViewPosition));
  lux+=headlamp*PI;
  // 濁った光の縁を広げる。影の中に入る光はわずかに制限する。
  float halo=torchScatter(vWp,uTorchA,uAxisA)+.51*torchScatter(vWp,uTorchB,uAxisB);
  float lit=lux/(1.+.5*lux)+halo*(.095+.58*smoothstep(.012,.35,lux));
  vec3 ochre=mix(vec3(.069,.072,.035),vec3(.104,.083,.058),clay);
  ochre=mix(ochre,vec3(.139,.125,.091),.44*stirred+.34*smoothstep(.61,2.,lit));
  float fleck=smoothstep(.84,.985,grains.y)-smoothstep(.86,.98,1.-grains.y);
  float grain=1.+.23*(grains.x-.5)+.22*(cloud.g-.5)+.26*fleck*(1.-smoothstep(2.5,7.,length(vViewPosition)));
  vec3 body=ochre*grain*lit*(.57+.43*absorb)*(1.-.78*fresnel);
  // 水中の柔らかい光に、細波の斜面で揺れる短い光の筋を重ねる。
  vec2 look=(cameraPosition.xz-surfaceP)/max(.15,length(cameraPosition.xz-surfaceP));
  float ridge=smoothstep(.031,.129,dot(slope,look)+.016*(cloud.g-.5));
  float silver=ridge*(.26+.74*(1.-incidence))*lit*distFade;
  outgoingLight+=body+silver*vec3(.066,.069,.065);
`

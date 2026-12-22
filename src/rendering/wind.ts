// 葉の房は根元を固定し、先端ほど遅れてしなる。世界座標の風を共有する。
export const willowGLSL = /* glsl */ `
uniform vec4 uAir;
vec3 willowWind(vec3 p,float tip) {
  float t=uAir.x;
  float gust=.62+.32*sin(t*.67-dot(p.xz,vec2(.29,.11)));
  float lag=tip*.93+.16*p.y;
  float swing=sin(1.39*t-dot(p.xz,vec2(.54,.21))-lag);
  float flutter=sin(t*2.29+p.z*.82+p.x*.27-lag*2.);
  float bend=tip*(.34+.66*tip);
  float dx=bend*(.065+gust*(.207*swing+.042*flutter));
  return vec3(dx,.18*dx*dx,dx*.39+.042*bend*flutter);
}
`

// 風によるうねり。水面下の深さと屋外光を使って岸辺・隧道内の振幅を抑える。
export const waterWindGLSL = /* glsl */ `
uniform vec4 uAir;
uniform sampler2D uDarkMap;
uniform vec4 uDarkBounds;
varying vec2 vSlope;
float windHeight(vec2 p){
  vec2 bed=texture2D(uDarkMap,(p-uDarkBounds.xy)/uDarkBounds.zw).rg;
  float t=uAir.x;
  vec2 a=vec2(3.87,1.62),b=vec2(2.15,-4.69);
  vec2 phase=vec2(dot(a,p),dot(b,p))-vec2(2.33,2.87)*t;
  float breeze=.71+.26*sin(.67*t-dot(p,vec2(.29,.11)));
  float power=breeze*mix(.24,1.,bed.r)*smoothstep(.01,.55,bed.g);
  float distanceXZ=length(p-cameraPosition.xz);
  float nearWeight=1.-smoothstep(5.,10.,distanceXZ);
  vec2 amp=vec2(.008,.0045)*power*nearWeight;
  vec2 deriv=cos(phase)*amp;
  vSlope=-a*deriv.x-b*deriv.y;
  return dot(sin(phase),amp);
}
`

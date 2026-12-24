import { refractBed } from './silt'
import { DataTexture, type Texture } from 'three'

export const neutral = new DataTexture(Uint8Array.of(45,45,45,255),1,1)
neutral.needsUpdate=true
export const surface = { value: neutral as Texture }

const flat = new DataTexture(Uint8Array.of(128,128,255,255),1,1)
flat.needsUpdate=true
export const soil={uPeat:{value:neutral as Texture},uPeatNormal:{value:flat as Texture},uSoil:{value:neutral as Texture},uSoilNormal:{value:flat as Texture},uGround2:{value:neutral as Texture},uGround2Normal:{value:flat as Texture}}
const regions:Record<string,string>={
  'road-dry':'road','road-wet':'road',mud:'loam',hill:'loam','p-truck':'steel','p-rust':'steel',
  'p-galv':'steel',pole:'stone','p-stone':'stone','t-lining':'wall','t-portal':'stone',
  't-rock':'stone','t-slab':'stone','p-wood':'wood','p-white':'steel',
}

export function weatherKey(key:string){
  const r=regions[key]
  if(!r)return ''
  if(key==='t-portal')return 'portal'
  if(key==='road-wet')return 'road-wet'
  // 電柱だけ艶を一段落とすので、他の stone とシェーダーを分ける
  if(key==='pole')return 'pole'
  return r
}

// 象限境界の内側だけを使う。異なる倍率とオフセットを連続マスクで混ぜる。
export function weather(shader:string,key:string){
  const region=regions[key]
  if(!region)return shader
  const road=region==='road', wall=region==='wall', stone=region==='stone'
  const loam=region==='loam', wood=region==='wood'
  const uv=key==='t-portal'?'vMapUv*vec2(5.26,11.76)':road||loam?'vWp.xz':wall?'vec2(vMapUv.y*10.,vMapUv.x*4.)':
    'vec2(vWp.x+.71*vWp.z,abs(vWp.y)+.35*vWp.z)'
  const tile=road||loam?'0.,0.':stone||wall||wood?'.5,.5':'.5,0.'
  const scale=road||loam?'2.4':wall?'.69':stone?'1.29':wood?'5.4':'3.69'
  return `const bool everySoil=false; // true にすると省略なしで全部読む（見た目が同じことの確認用）
    uniform sampler2D uSurface; uniform sampler2D uPeat, uPeatNormal, uSoil, uSoilNormal, uGround2, uGround2Normal;
    // 土 4 種のアトラス（0 乾いた土 1 泥 2 落ち葉 3 苔）。象限の縁がにじまないよう内側だけを、連続した微分で引く
    vec2 soilAt(int q, vec2 p){ vec2 o=vec2(float(q-q/2*2),1.-float(q/2))*.5; return o+.004+fract(p)*.492; }
    vec4 soilTap(sampler2D t,int q,vec2 p,vec2 gx,vec2 gy){ return textureGrad(t,soilAt(q,p),gx*.492,gy*.492); }
    // リピート消し：三角格子の各頂点でタイルを乱数で回転・平行移動し、頂点の重みで混ぜる（確率的タイリング）
    // sin を使わない整数格子向けハッシュ（iPhone の GPU は大きな引数の sin の精度が落ち、どのタイルも同じ向きになってリピートが戻る）
    vec2 soilHash(vec2 p){ vec3 p3=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); p3+=dot(p3,p3.yzx+33.33); return fract((p3.xx+p3.yz)*p3.zy); }
    void soilCells(vec2 p,out vec2 v1,out vec2 v2,out vec2 v3,out vec3 w){
      vec2 sk=vec2(p.x-.57735*p.y,1.1547*p.y)*1.7, b=floor(sk), f=fract(sk);
      if(f.x+f.y<1.){ w=vec3(1.-f.x-f.y,f.x,f.y); v1=b; } else { w=vec3(f.x+f.y-1.,1.-f.y,1.-f.x); v1=b+1.; }
      v2=b+vec2(1.,0.); v3=b+vec2(0.,1.);
      w=w*w*w; w/=w.x+w.y+w.z;
    }
    mat2 soilRot(vec2 h){ float a=h.x*6.2832; return mat2(cos(a),sin(a),-sin(a),cos(a)); }
    vec4 soilTapS(sampler2D t,int q,vec2 p,vec2 gx,vec2 gy){
      vec2 v1,v2,v3; vec3 w; soilCells(p,v1,v2,v3,w);
      vec2 h1=soilHash(v1), h2=soilHash(v2), h3=soilHash(v3);
      mat2 r1=soilRot(h1), r2=soilRot(h2), r3=soilRot(h3);
      return soilTap(t,q,r1*p+h1.yx,r1*gx,r1*gy)*w.x+soilTap(t,q,r2*p+h2.yx,r2*gx,r2*gy)*w.y+soilTap(t,q,r3*p+h3.yx,r3*gx,r3*gy)*w.z;
    }
    // 法線は回した分を戻してから混ぜる（光の向きがタイルごとに狂わないように）
    vec3 soilNormS(int q,vec2 p,vec2 gx,vec2 gy){
      vec2 v1,v2,v3; vec3 w; soilCells(p,v1,v2,v3,w);
      vec2 h1=soilHash(v1), h2=soilHash(v2), h3=soilHash(v3);
      mat2 r1=soilRot(h1), r2=soilRot(h2), r3=soilRot(h3);
      vec3 n1=soilTap(uSoilNormal,q,r1*p+h1.yx,r1*gx,r1*gy).xyz*2.-1.; n1.xy=n1.xy*r1;
      vec3 n2=soilTap(uSoilNormal,q,r2*p+h2.yx,r2*gx,r2*gy).xyz*2.-1.; n2.xy=n2.xy*r2;
      vec3 n3=soilTap(uSoilNormal,q,r3*p+h3.yx,r3*gx,r3*gy).xyz*2.-1.; n3.xy=n3.xy*r3;
      return n1*w.x+n2*w.y+n3*w.z;
    }
    vec3 atlasNormS(sampler2D t,int q,vec2 p,vec2 gx,vec2 gy){
      vec2 v1,v2,v3; vec3 w; soilCells(p,v1,v2,v3,w);
      vec2 h1=soilHash(v1+7.), h2=soilHash(v2+7.), h3=soilHash(v3+7.);
      mat2 r1=soilRot(h1), r2=soilRot(h2), r3=soilRot(h3);
      vec3 n1=soilTap(t,q,r1*p+h1.yx,r1*gx,r1*gy).xyz*2.-1.; n1.xy=n1.xy*r1;
      vec3 n2=soilTap(t,q,r2*p+h2.yx,r2*gx,r2*gy).xyz*2.-1.; n2.xy=n2.xy*r2;
      vec3 n3=soilTap(t,q,r3*p+h3.yx,r3*gx,r3*gy).xyz*2.-1.; n3.xy=n3.xy*r3;
      return n1*w.x+n2*w.y+n3*w.z;
    }
    // 繰り返しテクスチャ 1 枚を三角格子ごとに回して混ぜる（泥炭の下地用）
    vec4 tapRotS(sampler2D t,vec2 p){
      vec2 v1,v2,v3; vec3 w; soilCells(p*.8,v1,v2,v3,w);
      vec2 h1=soilHash(v1+3.), h2=soilHash(v2+3.), h3=soilHash(v3+3.);
      vec2 gx=dFdx(p), gy=dFdy(p);
      mat2 r1=soilRot(h1), r2=soilRot(h2), r3=soilRot(h3);
      return textureGrad(t,r1*p+h1,r1*gx,r1*gy)*w.x+textureGrad(t,r2*p+h2,r2*gx,r2*gy)*w.y+textureGrad(t,r3*p+h3,r3*gx,r3*gy)*w.z;
    }
    // 滑らかな有機的ハイト場（uMist の連続 fBm を使い、等高線を出さず軽量かつ高速コンパイルで濡れた襞を作る）
    float gutField(sampler2D mist, vec2 p){
      vec2 w1=texture2D(mist,p*.075+vec2(.13,.29)).rg-.5;
      vec2 q=p+w1*1.55;
      vec2 m=texture2D(mist,q*.125+vec2(.41,.07)).rg-.5;
      // ゼロ交差1回だけを広い丸み(sqrt(v*v+k))で柔らかい谷にし、多重の等高線リングを完全に防ぐ
      float l1=smoothstep(.08,.48,sqrt(m.x*m.x+.058));
      float l2=smoothstep(.10,.48,sqrt(m.y*m.y+.078));
      float swell=texture2D(mist,q*.095+vec2(.73,.51)).r;
      return l1*.52+l2*.28+swell*.20;
    }
    vec3 atlasFold(vec2 at){
      vec2 fold=1.-abs(fract(at*.5)*2.-1.);
      return texture2D(uSurface,vec2(${tile})+.009+fold*.482).rgb;
    }
    ${wall||stone?`// 鏡映の折り返し線で斜めの筋が山形に折れないよう、縦方向は半周期ずらした 2 枚を折り目の手前で入れ替える
    vec3 atlas(vec2 at){
      float f=fract(at.y*.5);
      float d=min(min(f,abs(f-.5)),1.-f);
      return mix(atlasFold(at+vec2(.37,.5)),atlasFold(at),smoothstep(.03,.11,d));
    }`:'vec3 atlas(vec2 at){ return atlasFold(at); }'}
    `+shader.replace('#include <map_fragment>',`
    #include <map_fragment>
    vec2 projectUV=${uv};
    ${wall?`// 歩道の上面では壁の垂れ筋を床へ続けない（向きを 90° 回してトンネル沿いの流れ跡にする）
    float floorW=step(.72,dot(normalize(vNormal),normalize((viewMatrix*vec4(0.,1.,0.,0.)).xyz)));
    projectUV=mix(projectUV,projectUV.yx*vec2(1.7,.6)+vec2(.31,.17),floorW);`:''}
    ${key==='road-wet'?refractBed:''}
    vec2 flow=texture2D(uMist,projectUV*.037).rg;
    vec2 warp=flow-.5;
    vec2 st=projectUV*${scale}+.22*warp;
    mat2 turn=${wall||wood?'mat2(.998,.06,-.06,.998)':'mat2(.96,.28,-.28,.96)'};
    vec2 alt=turn*st*1.327+vec2(.43,1.17)-warp*.32;
    ${road||loam?`vec3 grain;{ vec2 v1,v2,v3; vec3 w; soilCells(st*.7,v1,v2,v3,w); vec2 h1=soilHash(v1+11.),h2=soilHash(v2+11.),h3=soilHash(v3+11.);
      grain=atlas(soilRot(h1)*st+h1*4.)*w.x+atlas(soilRot(h2)*st+h2*4.)*w.y+atlas(soilRot(h3)*st+h3*4.)*w.z; }`:'vec3 grain=mix(atlas(st),atlas(alt),smoothstep(.28,.68,flow.x));'}

    float damp=smoothstep(.29,.68,flow.x*.55+flow.y*.45);
    float relief=dot(grain,vec3(.28,.54,.18));
    ${road||loam?`
      vec2 earthUV=projectUV*1.152+warp*.18;
      vec3 peat=tapRotS(uPeat,earthUV).rgb;
      vec2 scatter=mat2(.8,.6,-.6,.8)*projectUV*.651+vec2(.34,.71)-warp*.17;
      float blend=.2+.5*smoothstep(.28,.72,.6*flow.y+.4*flow.x);
      vec3 dirt=mix(peat,texture2D(uPeat,scatter).rgb,blend);
      // 3 枚目を別の回転と倍率で重ね、ゆっくり変わるマスクで混ぜてタイルの周期を消す
      vec2 third=mat2(-.5,.87,-.87,-.5)*projectUV*.83+vec2(.11,.57)+warp*.21;
      float mix3=smoothstep(.36,.64,texture2D(uMist,projectUV*.0131+vec2(.3,.8)).r);
      dirt=mix(dirt,texture2D(uPeat,third).rgb,mix3*.75);
      // 数メートル単位のむら：乾いた明るい落ち葉だまり、湿って黒い窪み、苔の島
      float macro=texture2D(uMist,projectUV*.0217+vec2(.71,.13)).r;
      float macro2=texture2D(uMist,projectUV*.0093+vec2(.17,.41)).g;
      dirt*=.7+.55*smoothstep(.2,.8,macro);
      dirt=mix(dirt,dirt*vec3(.55,.5,.44),smoothstep(.55,.8,macro2)*.7);
      ${loam?`float mossy=smoothstep(.58,.74,texture2D(uMist,projectUV*.047+vec2(.52,.29)).r*.65+macro2*.45);
      dirt=mix(dirt,vec3(.075,.095,.04)*(.8+.5*grain.g),mossy*.8);`:''}
      // 泥炭の法線もタイルを回して混ぜる（1 枚のまま引くと、懐中電灯の斜めの光で同じ凹凸が並んで見える）
      vec3 groundNormal;{ vec2 v1,v2,v3; vec3 w; vec2 p=earthUV; soilCells(p*.8,v1,v2,v3,w);
        vec2 h1=soilHash(v1+3.), h2=soilHash(v2+3.), h3=soilHash(v3+3.); vec2 gx=dFdx(p), gy=dFdy(p);
        mat2 r1=soilRot(h1), r2=soilRot(h2), r3=soilRot(h3);
        vec3 n1=textureGrad(uPeatNormal,r1*p+h1,r1*gx,r1*gy).xyz*2.-1.; n1.xy=n1.xy*r1;
        vec3 n2=textureGrad(uPeatNormal,r2*p+h2,r2*gx,r2*gy).xyz*2.-1.; n2.xy=n2.xy*r2;
        vec3 n3=textureGrad(uPeatNormal,r3*p+h3,r3*gx,r3*gy).xyz*2.-1.; n3.xy=n3.xy*r3;
        groundNormal=n1*w.x+n2*w.y+n3*w.z; }
      vec2 gravel=texture2D(uMist,projectUV*.31).rg;
      float rut=0.;
      float puddle=0.;
      float verge=1.;
      float groove=0.;
      ${road?`
        float s=vMapUv.y*11.2;
        float lat=(vMapUv.x-.5)*5.6;
        float path=lat+1.01+.18*sin(s*.43)+.085*sin(s*1.12);
        float t=abs(path)-.715+(gravel.y-.5)*.104;
        rut=1.-smoothstep(.074,.242,abs(t)+.13*(gravel.x-.5));
        groove=(1.-smoothstep(.095,.18,abs(t)))*smoothstep(.34,.66,flow.y)
          *smoothstep(.42,.88,sin(s*31.+abs(t)*17.+flow.x*5.2+gravel.x*4.4))*smoothstep(.35,.72,gravel.y);
        verge=smoothstep(.8,1.92,abs(path)+.49*(flow.g-.52));
        // 轍の底にたまった水たまり。途切れ途切れに、縁は泥でぼかす
        puddle=(1.-smoothstep(.03,.115,abs(t)+.05*(gravel.x-.5)))
          *smoothstep(.5,.6,texture2D(uMist,vec2(s*.071,lat*.021)+vec2(.31,.63)).r*.75+texture2D(uMist,vec2(s*.23,lat*.05)+vec2(.7,.1)).g*.25+.08*(flow.x-.5));
      `:''}
      float wetness=1.-smoothstep(-.046,.117,vWp.y+(gravel.y-.5)*.043);
      puddle*=1.-wetness;
      {
        // 土のバリエーション：乾いた砂利土・湿った泥・落ち葉だまり・苔を、場所の条件とゆっくり変わるむらで混ぜる
        vec2 sp=projectUV*.62+warp*.12;
        vec2 gx=dFdx(sp), gy=dFdy(sp);
        // 大きなむら（20〜30 m）と、数 m の斑を重ねる：同じ柄が一面に続かないように
        float n0=texture2D(uMist,projectUV*.051+vec2(.13,.77)).r*.45+texture2D(uMist,projectUV*.19+vec2(.42,.08)).g*.55;
        float n1=texture2D(uMist,projectUV*.033+vec2(.61,.29)).g*.45+texture2D(uMist,projectUV*.15+vec2(.07,.51)).r*.55;
        vec4 w=vec4(
          // 基調は道の真ん中の乾いた砂利まじりの土（全体をこれに）。他の土は小さな斑として混ぜるだけ
          1.25+.4*smoothstep(.48,.66,n0)*(1.-wetness)+.3*rut*(1.-wetness),
          .05+1.8*wetness+.5*rut*smoothstep(.4,.7,n1)+1.1*smoothstep(.66,.76,1.-n0*.6-n1*.4),
          .02+1.1*smoothstep(.62,.74,n1)+.4*verge*smoothstep(.5,.7,n1)+.6*smoothstep(.7,.85,macro),
          (${loam?'1.':'(.4+.6*verge)'}*1.2*smoothstep(.66,.78,n0*.4+n1*.6))*(1.-wetness*.7));
        // 混ぜる割合が必ず 0 になる土は読まない（見た目は同じ）。.9*明るさ+.35 が最大でも届かないかを、
        // 画像ごとの明るさの上限（soil.webp を測った値に余裕を足したもの）で先に判定する
        vec4 reach=w+vec4(1.13,.69,1.13,.93);
        float floorW=max(max(w.x,w.y),max(w.z+.225,w.w+.09));
        vec3 c0=vec3(0.),c1=vec3(0.),c2=vec3(0.),c3=vec3(0.);
        if(everySoil||reach.x>floorW)c0=soilTapS(uSoil,0,sp,gx,gy).rgb;
        if(everySoil||reach.y>floorW)c1=soilTapS(uSoil,1,sp,gx,gy).rgb;
        if(everySoil||reach.z>floorW)c2=soilTapS(uSoil,2,sp,gx,gy).rgb;
        if(everySoil||reach.w>floorW)c3=soilTapS(uSoil,3,sp,gx,gy).rgb;
        // 明るさを高さとみなして境目を食い込ませる（落ち葉は上に乗る）
        vec4 hgt=vec4(dot(c0,vec3(.33)),dot(c1,vec3(.33))*.6,dot(c2,vec3(.33))+.25,dot(c3,vec3(.33))+.1);
        vec4 k=w+hgt*.9; float top=max(max(k.x,k.y),max(k.z,k.w));
        vec4 b=max(k-top+.35,0.); b/=b.x+b.y+b.z+b.w;
        vec3 soilC=c0*b.x+c1*b.y+c2*b.z+c3*b.w;
        // 効いていない種類と 22 m より先の法線は読まない
        float lodS=smoothstep(22.,15.,distance(cameraPosition,vWp));
        vec3 soilN=vec3(0.,0.,1.);
        if(lodS>0.){ soilN=vec3(0.);
          if(b.x>.01) soilN+=soilNormS(0,sp,gx,gy)*b.x; if(b.y>.01) soilN+=soilNormS(1,sp,gx,gy)*b.y;
          if(b.z>.01) soilN+=soilNormS(2,sp,gx,gy)*b.z; if(b.w>.01) soilN+=soilNormS(3,sp,gx,gy)*b.w;
          soilN=normalize(mix(vec3(0.,0.,1.),soilN,lodS)); }
        dirt=mix(dirt,soilC*1.05,.82);
        groundNormal=mix(groundNormal,vec3(soilN.x,-soilN.y,soilN.z),.85);
        // 2 組目の地面（Poly Haven の泥と落ち葉・森の泥・林床・砂利道）を別の倍率と回転で、別のむらに沿って重ねてフェードさせる
        vec2 sp2=mat2(.6,.8,-.8,.6)*projectUV*.27+warp*.3+vec2(.37,.11);
        vec2 gx2=dFdx(sp2), gy2=dFdy(sp2);
        float m0=texture2D(uMist,projectUV*.024+vec2(.55,.33)).r*.6+texture2D(uMist,projectUV*.083+vec2(.19,.92)).g*.4;
        float m1=texture2D(uMist,projectUV*.017+vec2(.08,.66)).g*.55+texture2D(uMist,projectUV*.12+vec2(.83,.44)).r*.45;
        vec4 w2=vec4(
          .2+1.2*smoothstep(.45,.7,m1)*(1.-wetness*.5),
          .1+1.6*wetness+.7*rut+.6*smoothstep(.6,.8,1.-m0),
          .05+.8*smoothstep(.6,.8,m0)*${loam?'1.3':'(.3+.7*verge)'},
          ${road?'.6+.9*(1.-verge)':'.05'});
        // 距離で間引く（テクスチャの LOD）：近景は全部、40 m より先は読まずに大きなむらだけ残す。法線は 16 m まで
        float camD=distance(cameraPosition,vWp);
        float lod2=smoothstep(42.,32.,camD), lodN=smoothstep(17.,11.,camD);
        vec3 d0=vec3(.5), d1=vec3(.5), d2=vec3(.5), d3=vec3(.5);
        if(lod2>0.){
          // 1 組目と同じく、割合が必ず 0 になる種類は読まない（ground2.webp の明るさの上限から）
          vec4 reach2=w2+vec4(.84,.7,.82,.77); float floor2=max(max(w2.x,w2.y),max(w2.z,w2.w));
          d0=d1=d2=d3=vec3(0.);
          if(everySoil||reach2.x>floor2)d0=soilTapS(uGround2,0,sp2,gx2,gy2).rgb;
          if(everySoil||reach2.y>floor2)d1=soilTapS(uGround2,1,sp2,gx2,gy2).rgb;
          if(everySoil||reach2.z>floor2)d2=soilTapS(uGround2,2,sp2,gx2,gy2).rgb;
          if(everySoil||reach2.w>floor2)d3=soilTapS(uGround2,3,sp2,gx2,gy2).rgb;
        }
        vec4 k2=w2+vec4(dot(d0,vec3(.33)),dot(d1,vec3(.33))*.7,dot(d2,vec3(.33)),dot(d3,vec3(.33)))*.8;
        float top2=max(max(k2.x,k2.y),max(k2.z,k2.w));
        vec4 b2=max(k2-top2+.3,0.); b2/=b2.x+b2.y+b2.z+b2.w;
        vec3 g2C=d0*b2.x+d1*b2.y+d2*b2.z+d3*b2.w;
        vec3 g2N=vec3(0.,0.,1.);
        if(lodN>0.){ g2N=vec3(0.);
          if(b2.x>.01) g2N+=atlasNormS(uGround2Normal,0,sp2,gx2,gy2)*b2.x; if(b2.y>.01) g2N+=atlasNormS(uGround2Normal,1,sp2,gx2,gy2)*b2.y;
          if(b2.z>.01) g2N+=atlasNormS(uGround2Normal,2,sp2,gx2,gy2)*b2.z; if(b2.w>.01) g2N+=atlasNormS(uGround2Normal,3,sp2,gx2,gy2)*b2.w; }
        // 重ねる量も 10 m 単位でゆっくり変え、境目は広くぼかす
        float cover2=smoothstep(.3,.7,texture2D(uMist,projectUV*.0141+vec2(.27,.38)).r*.7+texture2D(uMist,projectUV*.061+vec2(.6,.2)).g*.3)*.5+.12;
        // 色は今の土の明るさに寄せて馴染ませる
        g2C*=dot(dirt,vec3(.33))/max(.04,dot(g2C,vec3(.33)))*.55+.45;
        dirt=mix(dirt,g2C,cover2*lod2);
        groundNormal=normalize(mix(groundNormal,vec3(g2N.x,-g2N.y,g2N.z),cover2*.8*lodN));

      }
      float detritus=clamp(.18+verge*.12+(flow.x-.5)*.5-rut*.58,0.,1.);
      vec3 mud=mix(dirt*vec3(.87,.82,.74),grain*.93,detritus);
      mud*=1.-.44*rut-.33*groove;
      mud=mix(mud,mud*vec3(.37,.46,.38),wetness);
      diffuseColor.rgb=mud*(.64+.54*flow.x);
      ${loam?`
      // 土手のリピート感を壊す多層の色パッチ・明暗差・高低連動（電柱足元 1〜4m 圏内でも多彩な色と明暗差が出るよう中〜小スケールを重視）
      vec2 bWarp=(texture2D(uMist,projectUV*.14+vec2(.19,.47)).rg-.5)*1.15
        +(texture2D(uMist,projectUV*.42+vec2(.63,.11)).rg-.5)*.38;
      vec2 bp=projectUV+bWarp;
      vec2 pA=texture2D(uMist,bp*.24+vec2(.31,.77)).rg;
      vec2 pB=texture2D(uMist,bp*.58+vec2(.73,.21)).rg;
      vec2 pC=texture2D(uMist,bp*1.35+vec2(.11,.59)).rg;
      float elev=smoothstep(-.02,.36,vWp.y);
      // 1. 深い湿った黒泥・腐葉土（低い窪みや木陰）
      float darkMudM=smoothstep(.36,.72,(1.-elev)*.58+pA.x*.52+pB.y*.42-.16);
      // 2. 苔・湿地コケ（深緑と明るい黄緑の二層）
      float mossM=smoothstep(.48,.80,pA.y*.54+pB.x*.46+pC.x*.24-.18)*(1.-wetness*.45)*(1.-darkMudM*.5);
      // 3. 湿り気を帯びた赤茶・焦げ茶の粘土泥
      float ochreM=smoothstep(.48,.80,elev*.48+pB.y*.54+(1.-pA.x)*.36-.22);
      // 4. 乾いた灰褐色の砂利・小石混じり
      float gravelM=smoothstep(.54,.84,elev*.50+pC.y*.46+pA.x*.36-.22)*(1.-darkMudM*.78);
      // 5. 落ち葉・朽ち葉の赤茶吹きだまり
      float leafM=smoothstep(.50,.82,(1.-pA.y)*.48+pB.x*.48+pC.x*.28-.18);
      float microGrain=.72+.56*pC.x;
      vec3 colDarkMud=vec3(.020,.015,.011)*microGrain;
      vec3 colMoss=mix(vec3(.022,.054,.016),vec3(.068,.108,.026),smoothstep(.30,.75,pC.y*elev+.28))*microGrain;
      vec3 colOchre=vec3(.135,.074,.034)*microGrain;
      vec3 colGravel=vec3(.138,.128,.110)*(.80+.40*grain.r);
      vec3 colLeaf=mix(vec3(.105,.042,.018),vec3(.145,.072,.026),pC.y)*microGrain;
      diffuseColor.rgb=mix(diffuseColor.rgb,colOchre,ochreM*.62);
      diffuseColor.rgb=mix(diffuseColor.rgb,colGravel,gravelM*.55);
      diffuseColor.rgb=mix(diffuseColor.rgb,colLeaf,leafM*.58);
      diffuseColor.rgb=mix(diffuseColor.rgb,colMoss,mossM*.70);
      diffuseColor.rgb=mix(diffuseColor.rgb,colDarkMud,darkMudM*.86);
      // 電柱根元の湿り影と周辺の明暗コントラスト
      float poleD=distance(vWp.xz,vec2(-3.35,.6));
      float poleAO=1.-.54*(1.-smoothstep(.16,.88,poleD));
      // くっきりした明暗うねり＋高低による陰影差（窪みは暗く湿り、凸部は明るく乾く）
      float contrastWave=.42+1.02*smoothstep(.16,.84,pA.x*.50+pB.x*.34+pC.y*.16);
      float elevLight=.54+.76*elev;
      diffuseColor.rgb*=contrastWave*elevLight*poleAO;
      float loamMudBoost=clamp(darkMudM*.85+(1.-elev)*.42-gravelM*.45-mossM*.35,0.,1.);
      `:'float loamMudBoost=0.;'}
      // -----------------------------------------------------------------------
      // 足元の「濡れた泥」用 Roughness 低下ノイズマップ（マクロ泥だまり＋メゾ艶パッチ＋ミクロ泥粒）
      // -----------------------------------------------------------------------
      vec2 mWarp=(texture2D(uMist,projectUV*.17+vec2(.41,.19)).rg-.5)*.95;
      vec2 mp=projectUV+mWarp;
      vec2 mnLo=texture2D(uMist,mp*.28+vec2(.13,.67)).rg;
      vec2 mnMid=texture2D(uMist,mp*.86+vec2(.57,.23)).rg;
      vec2 mnHi=texture2D(uMist,projectUV*2.35+vec2(.29,.81)).rg;
      vec2 mnFine=texture2D(uMist,projectUV*5.8+mnMid*.35).rg;
      // 不規則な濡れ泥パッチ（低地・轍・泥だまりほど広く強く、高所でも湿った斑点が残る）
      float elevWet=1.-smoothstep(-.01,.28,vWp.y);
      float mudField=mnLo.x*.42+mnMid.y*.36+mnHi.x*.22;
      float mudSheen=smoothstep(.26,.72,mudField+elevWet*.24+rut*.28+loamMudBoost*.32);
      // 細かい泥の粒・水膜のムラ（Roughness を局所的にガクッと落として、ぬるっとした泥の反射を作る）
      float microGloss=smoothstep(.34,.76,mnHi.y*.55+mnFine.x*.45+mudSheen*.25);
      // 泥表面の薄い水膜スポット（ごく低い Roughness で光を鋭く返す）
      float mudFilm=smoothstep(.58,.86,mnLo.y*.45+mnMid.x*.40+mnHi.x*.15+elevWet*.22+rut*.25+loamMudBoost*.28);
      // 物理的な濡れ暗化：濡れた泥パッチほどアルベドが深く暗くしっとり沈む
      float wetDark=clamp(mudSheen*.55+mudFilm*.45,0.,1.);
      diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(.44,.40,.36)+vec3(.004,.003,.002),wetDark*.72);
      ${road||loam?'diffuseColor.rgb=clamp((diffuseColor.rgb-.045)*1.28+.045,0.,1.);':''}
      // 濡れた内臓のような層：等高線リングは作らず、大きくうねる柔らかな襞とぼかした艶で気色悪さを出す。
      // 色は赤くせず下の土に溶け込ませ、境界は広いフェザーでぼかす
      float fleshAmt=.85${road?'+.32*smoothstep(47.5,51.,s)':''};
      // スタート地点のまわりはうねりを抑える
      fleshAmt-=.55*(1.-smoothstep(5.,15.,distance(vWp.xz,vec2(-.4,4.8))));
      float fn=texture2D(uMist,projectUV*.065+vec2(.23,.61)).r*.76+texture2D(uMist,projectUV*.16+vec2(.8,.2)).g*.24;
      float fBias=fn+(fleshAmt-.5)*.54;
      // 湿り（艶）は広くじわっと滲み出させ、立体的なうねりは中心側へさらに滑らかに立ち上げる
      float fleshWet=smoothstep(.18,.74,fBias)*(1.-wetness*.55);
      float fleshRaw=smoothstep(.26,.82,fBias)*(1.-wetness*.6);
      float flesh=fleshRaw*fleshRaw*(3.-2.*fleshRaw);
      vec2 gp=projectUV*1.32;
      // 広めのぼかし幅(ge)の3点差分で法線と明暗を滑らかにぼかし、コンパイル負荷も最小に抑える
      float ge=.12;
      float hC=gutField(uMist,gp);
      float hPx=gutField(uMist,gp+vec2(ge,0.));
      float hPz=gutField(uMist,gp+vec2(0.,ge));
      float hBlur=(hC+hPx+hPz)*.3333;
      vec2 gutGrad=vec2(hPx-hC,hPz-hC)/ge;
      // 遠景でちらつかないようピクセル幅に応じて法線の傾きを柔らかく減衰
      float gFade=1.-smoothstep(.06,.26,length(fwidth(gp)));
      vec2 gutTilt=clamp(-gutGrad*.45,vec2(-.38),vec2(.38))*gFade;
      float tube=smoothstep(.22,.84,hBlur);
      float crease=1.-smoothstep(.14,.64,hBlur);
      vec2 mSoft=texture2D(uMist,gp*.14+vec2(.27,.59)).rg;
      // 色は赤くしない：下の土を少し湿らせて暗くし、ごくわずかに有機的な暗褐〜鈍い紫味を帯びる程度
      vec3 gut=diffuseColor.rgb*mix(vec3(.73,.67,.65),vec3(.65,.61,.59),mSoft.r);
      vec3 meat=gut*(.76+.38*tube);
      meat=mix(meat,meat*vec3(1.05,1.01,.92),smoothstep(.58,.88,mSoft.g)*tube*.24);
      meat=mix(meat,meat*.72,crease*crease*.7);
      meat*=.92+.16*flow.x;
      diffuseColor.rgb=mix(diffuseColor.rgb,meat,fleshWet*.82);
      // 水たまり：濁った水越しに暗く沈んだ底
      diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(.3,.29,.26)+vec3(.01,.009,.007),puddle*.92);
      relief=dot(mud,vec3(.27,.56,.17))+.024*gravel.y+.035*(mnHi.x-.5)+.02*(mnFine.y-.5);
      float lowWet=clamp(wetness+rut*.8,0.,1.);
      damp=clamp(.1*damp+.72*wetness+.36*rut+.06*groove+(mudSheen*.2+mudFilm*.16)*(.35+.65*lowWet),0.,1.);
      damp=max(damp,puddle);
      relief+=flesh*tube*.04;
      ${key==='road-wet'?`
        // 往路で青みと細部が失われる。復路の透過率は水面のシェーダーで計算。
        // 路肩の終端が斜視で直線にならないよう、濁りに沈める。
        float bankEdge=smoothstep(.81,1.,vMapUv.x+(.09*(flow.y-.5)+.045*(gravel.x-.5))*(1.-smoothstep(.9,1.,vMapUv.x)));
        diffuseColor.a=(1.-bankEdge)*(1.-smoothstep(.118,.22,submersion));
        diffuseColor.rgb*=exp(-vec3(3.2,2.4,6.7)*submersion);
        damp*=1.-.7*smoothstep(.0,.042,submersion);
      `:''}
    `:wall||stone?`
      float tide=1.-smoothstep(.32,.94,abs(vWp.y)+.23*flow.g+.17*relief);
      diffuseColor.rgb*=mix(vec3(.46,.61,.42),vec3(1.),1.-tide);
      diffuseColor.rgb*=.18+grain*5.85;
      diffuseColor.rgb*=1.-.58*damp;
    `:wood?`
      float ring=texture2D(uMist,projectUV*vec2(.037,.72)).g;
      diffuseColor.rgb*=(.37+grain*5.)*(.5+ring);
    `:`
      diffuseColor.rgb*=.13+grain*1.28;
      diffuseColor.rgb*=.45+.55*smoothstep(.08,.56,abs(vWp.y)+.13*flow.x);
    `}
    `).replace('#include <roughnessmap_fragment>',`
    #include <roughnessmap_fragment>
    ${road||loam?`
      // ノイズテクスチャ駆動の濡れ泥 Roughness：乾いた土(.82〜.92)と濡れた泥(.14〜.38)・薄い水膜(.06〜.14)が細かく入り混じる
      float baseRough=clamp(.92-.6*damp-.08*microGloss*lowWet+relief*.18,.14,.96);
      baseRough=mix(baseRough,.08+.08*mnFine.y,mudFilm*.75*smoothstep(.15,.6,lowWet));
      roughnessFactor=mix(mix(baseRough,.3+.18*crease,fleshWet*.75),.032,puddle);
    `:
        wall||stone?key==='pole'?'roughnessFactor=.733+.12*relief;':'roughnessFactor=.67-.37*damp+.12*relief;':'roughnessFactor*=.94-.24*damp;'}
    `).replace('#include <normal_fragment_maps>',`
    #include <normal_fragment_maps>
    // 局所的な凹凸を照らす。ミップが進んだ遠景では消える。
    ${road||loam?'normal=normalize(normal+mat3(viewMatrix)*vec3(groundNormal.x,0.,groundNormal.y)*(.95-.35*damp)*(1.-puddle)*(1.-mudFilm*.55)*(1.-.62*flesh));normal=normalize(normal+mat3(viewMatrix)*vec3(gutTilt.x,0.,gutTilt.y)*flesh);':''}
    vec2 slope=vec2(dFdx(relief),dFdy(relief));
    normal=normalize(normal+vec3(clamp(slope*${road||loam?'(1.-puddle)*(1.-mudFilm*.55)*(1.-.65*flesh)':'1.'}* ${road?'2.9':'1.35'},vec2(${road?'-.45':'-.36'}),vec2(${road?'.45':'.36'})),0.));
    `)
}

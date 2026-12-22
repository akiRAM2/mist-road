import fs from 'node:fs'
const dir='broadleaf/jacaranda_tree/', g=JSON.parse(fs.readFileSync(dir+'jacaranda_tree_1k.gltf')), bytes=fs.readFileSync(dir+'jacaranda_tree.bin')
const read=i=>{const a=g.accessors[i],v=g.bufferViews[a.bufferView];const T=({5123:Uint16Array,5125:Uint32Array,5126:Float32Array})[a.componentType];return new T(bytes.buffer,bytes.byteOffset+(v.byteOffset||0)+(a.byteOffset||0),a.count*({SCALAR:1,VEC3:3,VEC2:2,VEC4:4})[a.type])}
const p=g.meshes[0].primitives[2]
console.log(Object.keys(p.attributes))
const idx=read(p.indices), n=g.accessors[p.attributes.POSITION].count
const par=new Int32Array(n).map((_,i)=>i); const f=x=>{while(par[x]!==x){par[x]=par[par[x]];x=par[x]}return x}
for(let i=0;i<idx.length;i+=3){const a=f(idx[i]),b=f(idx[i+1]),c=f(idx[i+2]);par[b]=a;par[f(c)]=a}
const cnt=new Map();for(let i=0;i<n;i++){const r=f(i);cnt.set(r,(cnt.get(r)||0)+1)}
const hist=new Map();for(const v of cnt.values())hist.set(v,(hist.get(v)||0)+1)
console.log('components',cnt.size,[...hist].sort((a,b)=>b[1]-a[1]).slice(0,6))
const uv=read(p.attributes.TEXCOORD_0);let mn=[9,9],mx=[-9,-9];for(let i=0;i<n;i++){for(let k=0;k<2;k++){mn[k]=Math.min(mn[k],uv[i*2+k]);mx[k]=Math.max(mx[k],uv[i*2+k])}}console.log('uv',mn,mx)

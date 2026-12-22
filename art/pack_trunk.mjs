// node pack_trunk.mjs（art/ で実行）。Poly Haven「Dead Tree Trunk 02」（CC0, Jenelle van Heerden / Rico Cilliers）の 1k glTF を
// 軽量化して public/fallen_trunk.bin（頂点数, 索引数, 頂点[pos3 norm3 uv2], 索引）とテクスチャ 3 枚にする
import fs from 'node:fs'
import sharp from 'sharp'
import {MeshoptSimplifier as simplify} from 'meshoptimizer'
await simplify.ready
const dir='fallen_tree/', id='dead_tree_trunk_02'
const gltf=JSON.parse(fs.readFileSync(dir+id+'_1k.gltf'))
const bytes=fs.readFileSync(dir+id+'.bin')
const p=gltf.meshes[0].primitives[0]
const read=i=>{
  const a=gltf.accessors[i], v=gltf.bufferViews[a.bufferView]
  const type=({5123:Uint16Array,5125:Uint32Array,5126:Float32Array})[a.componentType]
  return new type(bytes.buffer,bytes.byteOffset+(v.byteOffset||0)+(a.byteOffset||0),a.count*({SCALAR:1,VEC3:3,VEC2:2})[a.type])
}
const pos=read(p.attributes.POSITION),norm=read(p.attributes.NORMAL),uv=read(p.attributes.TEXCOORD_0)
const src=Uint32Array.from(read(p.indices))
const budget=+(process.env.TRIS||14000)
const [idx,err]=simplify.simplifyWithAttributes(src,pos,3,uv,2,[.5,.5],null,budget*3,.01,[])
const [remap,count]=simplify.compactMesh(idx)
const verts=new Float32Array(count*8)
remap.forEach((out,i)=>{
  if(out>=count)return
  verts.set(pos.subarray(i*3,i*3+3),out*8)
  verts.set(norm.subarray(i*3,i*3+3),out*8+3)
  verts.set(uv.subarray(i*2,i*2+2),out*8+6)
})
let mn=[1e9,1e9,1e9],mx=[-1e9,-1e9,-1e9]
for(let i=0;i<count;i++)for(let k=0;k<3;k++){mn[k]=Math.min(mn[k],verts[i*8+k]);mx[k]=Math.max(mx[k],verts[i*8+k])}
fs.writeFileSync('../public/fallen_trunk.bin',Buffer.concat([Buffer.from(Uint32Array.of(count,idx.length).buffer),Buffer.from(verts.buffer),Buffer.from(idx.buffer)]))
await sharp(dir+'textures/'+id+'_diff_1k.jpg').webp({quality:84}).toFile('../public/fallen_trunk.webp')
await sharp(dir+'textures/'+id+'_nor_gl_1k.jpg').webp({quality:90}).toFile('../public/fallen_trunk_n.webp')
await sharp(dir+'textures/'+id+'_arm_1k.jpg').resize(512).webp({quality:85}).toFile('../public/fallen_trunk_arm.webp')
console.log('tris',src.length/3,'->',idx.length/3,'verts',count,'err',err,'min',mn.map(v=>v.toFixed(2)),'max',mx.map(v=>v.toFixed(2)))

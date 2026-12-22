// node pack.mjs  (art/ で実行。Poly Haven 1k glTF + Diffuse, Alpha)
import fs from 'node:fs'
import sharp from 'sharp'
import {MeshoptSimplifier as simplify} from 'meshoptimizer'
await simplify.ready
const packed=[]
for(const [id,index,budget,name] of [['fern_02',2,420,'bracken'],['grass_medium_01',3,128,'rush'],['rock_moss_set_01',2,520,'stone']]){
  const gltf=JSON.parse(fs.readFileSync(id+'.gltf'))
  const bytes=fs.readFileSync(id+'.bin')
  const p=gltf.meshes[index].primitives[0]
  const read=i=>{
    const a=gltf.accessors[i], v=gltf.bufferViews[a.bufferView]
    const type=({5123:Uint16Array,5125:Uint32Array,5126:Float32Array})[a.componentType]
    return new type(bytes.buffer,bytes.byteOffset+(v.byteOffset||0)+(a.byteOffset||0),a.count*({SCALAR:1,VEC3:3,VEC2:2})[a.type])
  }
  const pos=read(p.attributes.POSITION),norm=read(p.attributes.NORMAL),uv=read(p.attributes.TEXCOORD_0)
  const [idx]=simplify.simplifyWithAttributes(Uint32Array.from(read(p.indices)),pos,3,uv,2,[.08,.08],null,budget*3,.025,['Permissive'])
  const [remap,count]=simplify.compactMesh(idx)
  const verts=new Float32Array(count*8)
  remap.forEach((out,i)=>{
    if(out>=count)return
    verts.set(pos.subarray(i*3,i*3+3),out*8)
    verts.set(norm.subarray(i*3,i*3+3),out*8+3)
    verts.set(uv.subarray(i*2,i*2+2),out*8+6)
  })
  packed.push(Buffer.from(Uint32Array.of(count,idx.length).buffer),Buffer.from(verts.buffer),Buffer.from(idx.buffer))
  const rgb=sharp(id+'_diff_1k.jpg')
  if(name!=='stone')rgb.joinChannel(await sharp(id+'_alpha_1k.jpg').greyscale().raw().toBuffer(),{raw:{width:1024,height:1024,channels:1}})
  const output=await sharp(await rgb.png().toBuffer()).resize(name==='rush'?512:768).webp({quality:83,alphaQuality:78}).toFile('../public/'+name+'.webp')
  console.log(name,idx.length/3,count,output)
}
fs.writeFileSync('../public/understory.bin',Buffer.concat(packed))


import {
  CanvasTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping,
  SRGBColorSpace,
} from 'three'
import { rng } from '../shared/constants'

// 細長い裂け目が蛇行する樹皮。溝から色と法線を生成する。
function bark() {
  const w = 256, h = 512
  const rng1 = rng(471)
  const noise = Float32Array.from({ length: 65536 }, () => rng1() - .5)
  const sample = (x: number, y: number, nx: number, ny: number) => {
    x *= nx
    y *= ny
    const i = Math.floor(x), j = Math.floor(y)
    const fx = x - i, fy = y - j
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy)
    const row = (k: number) => {
      const offset = (k & (ny - 1)) << 8
      return noise[offset + (i & (nx - 1))] * (1 - u) + noise[offset + ((i + 1) & (nx - 1))] * u
    }
    return row(j) * (1 - v) + row(j + 1) * v
  }
  const height = new Float32Array(w*h)
  const diffuse = new Uint8ClampedArray(4*w*h)
  const normal = new Uint8ClampedArray(4*w*h)
  for (let i = 0; i < w*h; i++) {
    const x = (i % w) / w, y = Math.floor(i / w) / h
    const u = x + .045 * sample(x,y,8,4) + .009 * sample(x,y,32,16)
    const grain = sample(u,y,128,64) * .15 + (rng1() - .5) * .12
    const grooves = Math.abs(sample(u,y,32,8) + .33 * sample(u,y,64,32))
    const rise = Math.min(1, grooves * 6) * .48 + sample(u,y,16,4) * .45 + grain
    const m = Math.max(0, sample(x,y,8,8) - grain)
    const k = 38 + rise * 86 + grain * 76
    diffuse.set([k + m * 25, k * .87 + m * 66, k * .71 + m * 19, 255], i*4)
    height[i] = rise
  }
  for (let i = 0; i < w*h; i++) {
    const x = (height[i % w ? i-1 : i+w-1] - height[(i+1) % w ? i+1 : i-w+1]) * 1.9
    const y = (height[(i-w+w*h) % (w*h)] - height[(i+w) % (w*h)]) * 1.6
    const f = 127 / Math.sqrt(x*x + y*y + 1)
    normal.set([128+x*f,128+y*f,128+f,255], i*4)
  }
  const texture = (data: Uint8ClampedArray) => {
    const t = new DataTexture(new Uint8Array(data.buffer),w,h)
    t.wrapS = t.wrapT = RepeatWrapping
    t.magFilter = LinearFilter
    t.minFilter = LinearMipmapLinearFilter
    t.generateMipmaps = true
    t.needsUpdate = true
    return t
  }
  const map = texture(diffuse)
  map.colorSpace = SRGBColorSpace
  return { map, normalMap: texture(normal) }
}

// 葉一枚ずつの左右の明度差と葉先の反り。3 種の房を 1 枚に収録。
function fronds() {
  const r = rng(125)
  const canvas = document.createElement('canvas')
  canvas.width = 1152
  canvas.height = 1024
  const c = canvas.getContext('2d')!
  for (let cell = 0; cell < 3; cell++) {
    const center = cell*384 + 192
    const count = [12,8,17][cell]
    for (let j = 0; j < count; j++) {
      const dx = (r() - .5)*280
      const len = (j ? .34 + r()*.59 : .95) * 1024
      const a = r()*6.28
      const x = (y: number) => center + dx*(1-Math.exp(-y*.016)) + 9*Math.sin(y*.018+a) + 6*Math.sin(y*.041+a)
      c.beginPath()
      c.moveTo(center,0)
      for (let y = 0; y < len; y+=6) c.lineTo(x(y),y)
      c.strokeStyle = '#615b35'
      c.lineWidth = 2+r()*2
      c.stroke()
      let side = 1
      for (let y = r()*16; y < len; y+=8+r()*10) {
        side *= -1
        const bright = (.64+r()*.5) * (.76+.33*y/len)
        const k = 90+r()*70
        c.save()
        c.translate(x(y),y)
        c.scale(side,1)
        c.rotate(-(.14+r()*.81))
        const l = 22+r()*34, w = 3+r()*5
        c.fillStyle = `rgb(${k*bright*.87},${k*bright},${k*bright*.53})`
        c.beginPath()
        c.moveTo(0,0)
        c.quadraticCurveTo(w*2,l*.25,-w*.4,l)
        c.quadraticCurveTo(-w,l*.41,0,0)
        c.fill()
        c.fillStyle = 'rgba(18,33,17,.30)'
        c.beginPath()
        c.moveTo(0,0)
        c.quadraticCurveTo(w*.65,l*.3,-w*.4,l)
        c.quadraticCurveTo(-w,l*.41,0,0)
        c.fill()
        c.restore()
      }
    }
  }
  const map = new CanvasTexture(canvas)
  map.colorSpace = SRGBColorSpace
  return map
}
let cache: (ReturnType<typeof bark> & { leaves: CanvasTexture }) | undefined
export function treeTextures() {
  return cache ??= { ...bark(), leaves: fronds() }
}

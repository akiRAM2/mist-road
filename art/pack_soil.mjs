// art/soil_atlas.png（2x2 の土 4 種）を public/soil.webp と、明るさを高さとみなした法線 public/soil-normal.webp にする
import sharp from 'sharp'
const N = 1024, Q = N / 2
const src = sharp('soil_atlas.png').resize(N, N)
await src.clone().webp({ quality: 84 }).toFile('../public/soil.webp')
const { data } = await src.clone().greyscale().blur(1.1).raw().toBuffer({ resolveWithObject: true })
const out = Buffer.alloc(N * N * 3)
// 象限ごとに端を巻き戻して（タイルとして）勾配を取る
const h = (x, y) => {
  const qx = Math.floor(x / Q) * Q, qy = Math.floor(y / Q) * Q
  return data[(qy + ((y - qy) % Q + Q) % Q) * N + qx + ((x - qx) % Q + Q) % Q] / 255
}
const strength = [3, 4, 9, 5] // 乾いた土・泥・落ち葉・苔（落ち葉は重なりの段差を強く）
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
  const qx = Math.floor(x / Q) * Q, qy = Math.floor(y / Q) * Q
  const wrap = (xx, yy) => h(qx + ((xx - qx) % Q + Q) % Q, qy + ((yy - qy) % Q + Q) % Q)
  const k = strength[(y < Q ? 0 : 2) + (x < Q ? 0 : 1)]
  const dx = (wrap(x + 1, y) - wrap(x - 1, y)) * k, dy = (wrap(x, y + 1) - wrap(x, y - 1)) * k
  const l = Math.hypot(dx, dy, 1)
  const i = (y * N + x) * 3
  out[i] = Math.round((-dx / l * .5 + .5) * 255)
  out[i + 1] = Math.round((dy / l * .5 + .5) * 255)
  out[i + 2] = Math.round((1 / l * .5 + .5) * 255)
}
await sharp(out, { raw: { width: N, height: N, channels: 3 } }).webp({ quality: 90 }).toFile('../public/soil-normal.webp')
console.log('ok')

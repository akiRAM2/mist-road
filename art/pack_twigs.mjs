// node pack_twigs.mjs（art/ で実行）。checks/twigbake.mjs で真上から焼いた Poly Haven「Dry Branches Medium 01」（CC0, Rico Cilliers）の 3 本を
// 1 枚のアトラスにまとめ、地面に落ちる柔らかい接地影を下に敷いて public/twigs.webp にする
import sharp from 'sharp'
const rows = []
for (let i = 0; i < 3; i++) {
  const src = sharp(`twigs/row${i}.png`).ensureAlpha()
  const { data, info } = await src.raw().toBuffer({ resolveWithObject: true })
  // 影：アルファをぼかし、少しずらして黒で
  const a = Buffer.alloc(info.width * info.height)
  for (let p = 0; p < a.length; p++) a[p] = data[p * 4 + 3]
  const blur = await sharp(a, { raw: { width: info.width, height: info.height, channels: 1 } }).blur(9).raw().toBuffer()
  const sh = Buffer.alloc(info.width * info.height * 4)
  for (let p = 0; p < a.length; p++) { const q = p + 8 * info.width + 6; if (q >= a.length) continue; sh[q * 4] = 14; sh[q * 4 + 1] = 11; sh[q * 4 + 2] = 8; sh[q * 4 + 3] = Math.min(255, blur[p] * .75) }
  const shadow = await sharp(sh, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer()
  const twig = await sharp(`twigs/row${i}.png`).modulate({ brightness: .82 }).png().toBuffer()
  rows.push(await sharp({ create: { width: info.width, height: info.height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: shadow }, { input: twig }]).png().toBuffer())
}
const atlas = await sharp({ create: { width: 2048, height: 2049, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
  .composite(rows.map((input, i) => ({ input, left: 0, top: i * 683 }))).png().toBuffer()
await sharp(atlas).resize(1024, 1024).webp({ quality: 86, alphaQuality: 90 }).toFile('../public/twigs.webp')
console.log('ok')

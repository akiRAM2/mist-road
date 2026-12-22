// art/ground2/ の Poly Haven 地面テクスチャ 4 種（CC0）を 2x2 アトラスにして public/ground2.webp と public/ground2-normal.webp にする
// 0 泥と落ち葉（Brown Mud Leaves 01）1 森の泥（Mud Forest）2 林床（Forest Ground 04）3 砂利道（Gravel Road）
import sharp from 'sharp'
const ids = ['brown_mud_leaves_01', 'mud_forest', 'forest_ground_04', 'gravel_road'], Q = 1024
for (const [kind, out, q] of [['diff', 'ground2', 82], ['nor_gl', 'ground2-normal', 76]]) {
  const tiles = await Promise.all(ids.map(id => sharp(`ground2/${id}_${kind}_1k.jpg`).resize(Q, Q).toBuffer()))
  await sharp({ create: { width: Q * 2, height: Q * 2, channels: 3, background: '#000' } })
    .composite(tiles.map((input, i) => ({ input, left: (i % 2) * Q, top: Math.floor(i / 2) * Q })))
    .webp({ quality: q }).toFile(`../public/${out}.webp`)
}

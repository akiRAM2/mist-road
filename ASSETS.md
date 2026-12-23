# 素材の出どころとライセンス

`public/` にある素材の一覧です。リポジトリの [MIT License](LICENSE) はコードを対象とし、素材には下記の条件が適用されます。

## Poly Haven（CC0）

[Poly Haven のライセンス](https://polyhaven.com/license)。加工に使ったスクリプトは `art/` にあります。

| ファイル | 元の素材 | 作者 | 加工 |
| --- | --- | --- | --- |
| `bracken.webp`、`understory.bin` | [Fern 02](https://polyhaven.com/a/fern_02) | Rob Tuytel, Rico Cilliers | `pack.mjs` |
| `rush.webp`、`understory.bin` | [Grass Medium 01](https://polyhaven.com/a/grass_medium_01) | Rob Tuytel, Rico Cilliers | `pack.mjs` |
| `stone.webp`、`understory.bin` | [Rock Moss Set 01](https://polyhaven.com/a/rock_moss_set_01) | Kless Gyzen | `pack.mjs` |
| `peat.webp`、`peat-normal.webp` | [Brown Mud 03](https://polyhaven.com/a/brown_mud_03) | Rob Tuytel | WebP に変換 |
| `ground2.webp`、`ground2-normal.webp` | [Brown Mud Leaves 01](https://polyhaven.com/a/brown_mud_leaves_01) | Rob Tuytel | `pack_ground2.mjs` |
| 〃 | [Mud Forest](https://polyhaven.com/a/mud_forest) | eye-candy.xyz | 〃 |
| 〃 | [Forest Ground 04](https://polyhaven.com/a/forest_ground_04) | Rob Tuytel, Rico Cilliers | 〃 |
| 〃 | [Gravel Road](https://polyhaven.com/a/gravel_road) | Amal Kumar | 〃 |
| `fallen_trunk*` | [Dead Tree Trunk 02](https://polyhaven.com/a/dead_tree_trunk_02) | Jenelle van Heerden, Rico Cilliers | `pack_trunk.mjs` |
| `broadleaf*` | [Jacaranda Tree](https://polyhaven.com/a/jacaranda_tree) | Rob Tuytel, Rico Cilliers | `pack_broadleaf.mjs` |
| `shrub.webp`、`broadleaf.bin` | [Shrub 02](https://polyhaven.com/a/shrub_02) | Rico Cilliers | `pack_broadleaf.mjs` |
| `twigs.webp` | [Dry Branches Medium 01](https://polyhaven.com/a/dry_branches_medium_01) | Rico Cilliers | 真上から描画し `pack_twigs.mjs` |

## フォント（SIL Open Font License 1.1）

必要な文字だけを抜き出した WOFF2 です。再配布するときは、著作権表示と全文を収めた [`public/OFL.txt`](public/OFL.txt) を必ず同梱してください。

| ファイル | 書体 |
| --- | --- |
| `font_shipporiantiqueb1.woff2` | [Shippori Antique B1](https://github.com/fontdasu/ShipporiAntique)（FONTDASU） |
| `font_shipporiminchob1b.woff2` | Shippori Mincho B1（FONTDASU） |
| `font_delagothicone.woff2` | Dela Gothic One（artakana） |

## モデル

| ファイル | 内容 | 出どころ |
| --- | --- | --- |
| `flashlight.glb` | 懐中電灯 | akiRAM（[MIT](art/flashlight_src/Resources/LICENSE)） |
| `van.glb` | 錆びた軽トラック | Tripo で生成 |
| `maneki_tripo.glb` | 招き猫 | Tripo で生成 |
| `jizo_tripo.glb`、`jizo_tape.webp` | 地蔵と、反射帯のマスク | Tripo で生成。マスクは `art/jizo/make_tape_mask.cjs` |
| `handset.glb` | 非常電話の受話器 | Antigravity で書いたスクリプト `art/handset/build_handset.mjs` |

## 画像

| ファイル | 内容 | 出どころ |
| --- | --- | --- |
| `weathering.webp` | コンクリート・錆・落ち葉 | OpenAI の画像生成（[指示文](art/PROMPT.md)） |
| `soil.webp`、`soil-normal.webp` | 土4種 | OpenAI の画像生成。`art/pack_soil.mjs` で加工 |
| `flashlight_cookie.webp` | 懐中電灯の光の模様 | `scripts/make-cookie.mjs` で計算して生成 |
| `sign_flood.webp` | 「冠水注意」の標識 | Codex で制作（作者の記憶による。制作記録は残っていない） |
| `thumbnail.png` | サムネイル | このワールドの画面 |

このほかの看板や塗装などのテクスチャは、`src/` のコードが実行時に描きます。

## 音楽

| ファイル | 内容 | 出どころ |
| --- | --- | --- |
| `bgm_title` | タイトル画面（ロード中）の曲 | `art/title_music.mjs` で合成。外部の音源は使っていない |

## 効果音（SE）

`se01`〜`se10` と `se13` は、Stability AI の音声生成モデル [Stable Audio 3 medium](https://huggingface.co/stabilityai/stable-audio-3-medium) の出力です。KanaWorks_AI の Audio Studio MCP を使って手元の PC で生成し、切り出しと音量の調整をしました。

| ファイル | 内容 | 出どころ |
| --- | --- | --- |
| `se01_swamp_amb` | 夜の沼の環境音 | Stable Audio 3 |
| `se02_tunnel_amb` | 隧道の環境音 | Stable Audio 3 |
| `se03_step_water_*` | 水の中の足音 | Stable Audio 3 |
| `se04_step_road_*` | 泥と砂利の足音 | Stable Audio 3 |
| `se03_step_water_tunnel_*` | 隧道の中の水の足音（響き付き） | Stable Audio 3 の足音に、`art/tunnelverb.py` で合成した隧道の響きを焼き込み |
| `se05_step_tunnel_*` | 隧道の足音（響き付き） | Stable Audio 3 の足音に、`art/tunnelverb.py` で合成した隧道の響きを焼き込み |
| `se06_collapse_*` | 土砂の崩れる音 | Stable Audio 3 |
| `se07_creak_*` | 金属のきしみ | Stable Audio 3 |
| `se08_click_*` | 懐中電灯のスイッチ | Stable Audio 3 |
| `se09_plunge_*` | 何かが水に入る音 | Stable Audio 3 |
| `se10_bubble_*` | 泥の泡立ち | Stable Audio 3 |
| `se11_meow` | 猫の声 | `art/meow.mjs` で合成 |
| `se12_birds_*` | 枝のきしみと鳥の羽音 | `art/birds.mjs` で合成 |
| `se13_owl_*` | 遠くのフクロウの声 | Stable Audio 3 |

モデルは [Stability AI Community License](https://stability.ai/community-license-agreement) で提供されています。同ライセンスは、出力を基盤となる生成 AI モデルの作成や改良に使うことを禁じています。モデル自体はこのリポジトリに含みません。

同じ名前の `.ogg` と `.m4a` は、同じ音の形式違いです。

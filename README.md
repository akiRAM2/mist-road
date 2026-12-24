# MIST ROAD — 沼の一本道

懐中電灯を持って、夜の沼を抜ける一本道から沼尻隧道の崩落地点まで歩く [XRift](https://xrift.net) のワールドです。React Three Fiber と Three.js で作っています。

- **ワールドに入る**：[XRift で MIST ROAD を開く](https://app.xrift.net/world/494b3023-fafe-40d7-bf52-0df1cd3379f9)
- **制作の記事**：[XRiftワールド「MIST ROAD」を作るときのこだわり](https://note.com/akiram_vr/n/n74a3008f2992)（note）

![柳の下のカーブ。奥でコーンの反射帯が光っている](docs/bend.jpg)

| 沼尻隧道の坑門 | 反射ベストを掛けたお地蔵さま |
| --- | --- |
| ![注連縄の掛かった坑門](docs/gate.jpg) | ![懐中電灯に照らされた地蔵](docs/shrine.jpg) |

## 操作

スタート地点の街灯の下に、懐中電灯が2本あります。PC では G キーで持つ・置く、持っている間はクリックで点灯を切り替えます。

## ローカルで動かす

Node.js 20.19 以上、または 22.12 以上が必要です。

```powershell
npm ci
npm run dev
```

`http://127.0.0.1:5193/` を開き、画面をクリックして WASD とマウスで移動します。確認用に次の指定ができます。

| URL | 内容 |
| --- | --- |
| `?torch` | 懐中電灯を持った状態で始める。F キーで点灯を切り替える |
| `?spawn=x,y,z,角度` | 開始位置と向き（度）を指定する |
| `?opening` / `?noopening` | オープニングを必ず出す／必ず省く |
| `?third` | 三人称視点を模擬する |

`npm run build` は、型チェック、ビルド、出力の検査（`scripts/release.mjs`）を続けて行います。

## コードの読み方

[`src/World.tsx`](src/World.tsx) がすべての部品を組み立てています。位置はほとんど「道のり `s` と横位置 `lat`」で決めていて、変換は [`src/shared/constants.ts`](src/shared/constants.ts) にあります。

| フォルダ | 内容 |
| --- | --- |
| `src/shared` | 道筋・地形の高さ・色、端末ごとの品質、フォント、シェーダーの事前準備 |
| `src/rendering` | 材質とシェーダー。再帰反射、霧、水面の反射と波紋、濁り、汚れ、風 |
| `src/terrain` | 路面、沼、水面、落ち葉、岩 |
| `src/vegetation` | 柳、枯れ木、広葉樹、下草 |
| `src/atmosphere` | 光源、空、漂う霧 |
| `src/start` | スタート地点。オープニング、街灯と電柱、木箱、懐中電灯、背後の崩落 |
| `src/road` | 隧道までの道。ロードコーン、標識、沈んだ軽トラックと自転車、地蔵 |
| `src/tunnel` | 沼尻隧道。坑門、覆工、設備、バリケード、招き猫 |
| `src/audio` | 環境音、足音、効果音 |
| `public` | 配信する素材。Windows から XRift へ送るとサブフォルダの素材が 404 になることがあるため、平らに置く |
| `art` | 素材を加工・生成したスクリプト |

シェーダーや描画の技術は、下の[索引](#シェーダーと描画技術の索引)から該当ファイルをたどれます。仕組みの説明は [技術メモ](docs/TECHNICAL_NOTES.md) にあります。

## シェーダーと描画技術の索引

`コード中の名前` でファイル内を検索すると、該当箇所に着きます。多くは Three.js の標準材質に `onBeforeCompile` で GLSL を足したもので、画面全体にかけるポストエフェクトは使っていません。

### 光と反射材

| 技術 | 何をするか | 場所 |
| --- | --- | --- |
| 再帰反射 | 懐中電灯の光を、照らした人の方へ強く返す。汚れによるむらも付ける | [`materials.ts`](src/rendering/materials.ts) の `makeRetroMaterial` |
| 部分的な再帰反射 | 1 つの材質のうち、反射テープやレンズの部分だけを光らせる（`tapeMask`） | [`Jizo.tsx`](src/road/Jizo.tsx)（ベスト）、[`Props.tsx`](src/road/Props.tsx) の `vanMaterial`、[`StreetLamp.tsx`](src/start/StreetLamp.tsx) の `yellowOnlyRetro` |
| 反射材の光のにじみ | 反射材の位置に加算合成の板を置き、ブルームのように見せる | [`RetroBloom.tsx`](src/rendering/RetroBloom.tsx) の `RetroBloom` |
| 照射面の光のにじみ | 懐中電灯が当たった場所を調べ、そこに淡いにじみを出す | [`RetroBloom.tsx`](src/rendering/RetroBloom.tsx) の `TorchHitBloom` |
| 招き猫の光る目 | 懐中電灯・目・見る人がほぼ一直線に並ぶと、目とにじみが光る | [`ManekiNeko.tsx`](src/tunnel/ManekiNeko.tsx) の `eyeMaterial`、`halo` |
| 懐中電灯の配光 | 光の模様の画像をスポットライトに投影する | [`Flashlight.tsx`](src/start/Flashlight.tsx) の `cookie` |
| 懐中電灯の漏れ光 | 光の筋の外側にも弱い光を足す | [`volume.ts`](src/rendering/volume.ts) の `torchSpill` |
| 街灯の漏れ光 | ライトを増やさず、灯具の下の電柱だけを明るくする | [`StreetLamp.tsx`](src/start/StreetLamp.tsx) の `lampSpill` |
| ちらつき | 街灯の電圧低下と、懐中電灯の接触不良を再現する | [`dimming.ts`](src/shared/dimming.ts) の `VoltageDip`、`ContactFlicker` |
| 隧道の暗さ | 位置ごとの暗さを書いたテクスチャで、坑内の環境光と月明かりを弱める | [`materials.ts`](src/rendering/materials.ts) の `darkMap`、`worldPatch` |

### 霧と空

| 技術 | 何をするか | 場所 |
| --- | --- | --- |
| 地表の霧と光の筋 | 視線に沿って霧の濃さと光の散乱を足し合わせる。各材質の中で計算する | [`volume.ts`](src/rendering/volume.ts) の `mistGLSL`、`inMist` |
| 漂う霧 | 向きを世界に固定した半透明の板を、カメラの周囲で循環させる | [`FogWisps.tsx`](src/atmosphere/FogWisps.tsx) |
| 坑口の煙 | 坑内から外へ流れ、広がって消える | [`PortalSmoke.tsx`](src/atmosphere/PortalSmoke.tsx) |
| 空気中の粒子 | 懐中電灯や街灯の光に入った粒だけが光る | [`Atmosphere.tsx`](src/atmosphere/Atmosphere.tsx) の `Motes` |
| 夜空 | 雲と、またたく星を計算で描く | [`Sky.tsx`](src/atmosphere/Sky.tsx) の `Sky` |
| 遠景の霧 | 遠くの林にも手前の霧を重ね、輪郭だけが黒く浮くのを防ぐ | [`Sky.tsx`](src/atmosphere/Sky.tsx) の `withNearMist` |

### 水面

| 技術 | 何をするか | 場所 |
| --- | --- | --- |
| 平面反射 | 水面下に反転したカメラで低解像度の鏡像を撮り、水面に映す | [`planar.ts`](src/rendering/planar.ts) の `PlanarWater` |
| 水面の見た目 | さざ波、フレネル反射、鏡像のゆがみを合成する | [`materials.ts`](src/rendering/materials.ts) の `worldPatch`（`key==='water'` の分岐） |
| 足元の波紋 | 128×128 の格子で波を計算し、テクスチャで水面に渡す | [`waves.ts`](src/rendering/waves.ts) の `Ripples`、`waveShader` |
| 水底の屈折 | 水に入る視線の曲がりに合わせて、沈んだ路面の模様をずらす | [`silt.ts`](src/rendering/silt.ts) の `refractBed` |
| 濁りと泥の舞い上がり | 水深と泥の量から、水の色と透け方を決める | [`silt.ts`](src/rendering/silt.ts) の `scatterSilt` |
| 風のうねり | 水面の頂点を上下させる。浮いた落ち葉も同じ波に乗る | [`wind.ts`](src/rendering/wind.ts) の `waterWindGLSL`、[`DriftLeaves.tsx`](src/terrain/DriftLeaves.tsx) |

### 地面・岩・汚れ

| 技術 | 何をするか | 場所 |
| --- | --- | --- |
| 確率的タイリング | テクスチャを場所ごとに回転・移動して混ぜ、繰り返しを隠す | [`weathering.ts`](src/rendering/weathering.ts) の `soilCells`、`soilTapS` |
| 土の混合と濡れ | 乾いた土・泥・落ち葉・苔を混ぜ、轍、水たまり、濡れた艶を付ける | [`weathering.ts`](src/rendering/weathering.ts) の `weather` |
| 地面のデカール | 泥の染み、苔、小枝などを地面に重ねる | [`GroundDecals.tsx`](src/terrain/GroundDecals.tsx)、[`TwigDecals.tsx`](src/terrain/TwigDecals.tsx) |
| 岩の質感 | 3 方向から模様を投影し（トライプラナー）、ひび、苔、水際の濡れを付ける | [`rocks.ts`](src/terrain/rocks.ts) の `rockMaterial` |
| 隧道の壁 | しみ、白い析出物、漏水の筋、奥ほど濃くなる苔を重ねる | [`Tunnel.tsx`](src/tunnel/Tunnel.tsx) の `weatherLining` |
| ガードレールの汚れ | 上向きの面に土を積もらせ、泥の筋と錆を垂らす | [`StartBack.tsx`](src/start/StartBack.tsx) の `railMaterial`、`postMaterial` |

### 草木と動き

| 技術 | 何をするか | 場所 |
| --- | --- | --- |
| 柳の風揺れ | 根元を固定し、葉の先ほど遅れて大きく揺らす | [`wind.ts`](src/rendering/wind.ts) の `willowGLSL`、[`Trees.tsx`](src/vegetation/Trees.tsx)、[`Canopy.tsx`](src/vegetation/Canopy.tsx) |
| 枝葉のディザ抜き | 視界をふさぐ枝葉を網点状に抜く。三人称ではカメラとアバターの間が対象 | [`materials.ts`](src/rendering/materials.ts) の `worldPatch`（`cover` の計算） |
| 草の揺れ（VAT） | 頂点の動きをテクスチャに記録し、シェーダーで再生する | [`PoleGrass.tsx`](src/vegetation/PoleGrass.tsx) の `buildGrassVat` |
| 紙垂の揺れ（VAT） | 起動時に振り子の動きを計算してテクスチャに記録し、再生する | [`shide.ts`](src/tunnel/shide.ts) |
| 街灯の虫 | 羽虫と蛾の動きを頂点シェーダーで計算する | [`LampMoths.tsx`](src/start/LampMoths.tsx) |

### 負荷を抑える仕組み

| 技術 | 何をするか | 場所 |
| --- | --- | --- |
| シェーダーの事前準備 | オープニングの裏でコンパイルと試し描きを済ませ、歩行中の停止を防ぐ | [`warmTour.ts`](src/shared/warmTour.ts)、[`shadowWarm.ts`](src/shared/shadowWarm.ts) |
| 遠くの物の間引き | 距離と向きに応じて、描く草木や小物を減らす | [`quality.ts`](src/shared/quality.ts) の `useNearby`、`useDetail` |
| 遅い PC での解像度の自動調整 | 45 fps を下回る PC でだけ、描画の解像度を縦横 0.65 倍まで下げる。速くならなければ戻す | [`quality.ts`](src/shared/quality.ts) の `useSlowScreen` |
| 使わない土の読み飛ばし | 混ぜる割合が必ず 0 になる土のテクスチャを読まない。見た目は変わらない | [`weathering.ts`](src/rendering/weathering.ts) の `reach`、`reach2` |
| 描く順番と水中の路面の削減 | 計算の重い地面と空を後に描き、隠れる画素の計算を省く。濁って見えない深さの路面は描かない | [`Swamp.tsx`](src/terrain/Swamp.tsx) の `renderOrder`、`slice`、[`Sky.tsx`](src/atmosphere/Sky.tsx) |

## クレジット

- **効果音**：環境音・足音・崩落音などは、Stability AI の Stable Audio 3 で生成しました。猫の声と鳥の羽音はコードで合成しています。
- **地面・草木・岩・倒木**：[Poly Haven](https://polyhaven.com/)（CC0）
- **フォント**：Shippori Antique B1、Shippori Mincho B1（FONTDASU）、Dela Gothic One（artakana）。SIL Open Font License 1.1
- **モデル**：懐中電灯は akiRAM。軽トラック・招き猫・地蔵は Tripo で生成しました。

ファイルごとの作者・入手元・条件は [ASSETS.md](ASSETS.md) にあります。

## ライセンス

コードは [MIT License](LICENSE) です。`public/` の素材には、[ASSETS.md](ASSETS.md) に書いた条件が適用されます。

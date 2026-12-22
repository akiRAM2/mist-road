# 技術メモ

## 再帰反射

[`rendering/materials.ts`](../src/rendering/materials.ts) の `makeRetroMaterial` は、光が来た方向へ返る反射材を近似します。スポット光の配光と、光源・視線の角度から明るさを決めるので、懐中電灯を持つ人からだけ反射帯が強く光ります。月明かりと環境光は増幅しません。ガラスビーズの光学計算はしていません。

三人称視点ではカメラと頭の位置がずれるため、頭の位置を基準に計算します。光のにじみは [`rendering/RetroBloom.tsx`](../src/rendering/RetroBloom.tsx) が描きます。

## 水面

- **反射**（[`planar.ts`](../src/rendering/planar.ts)）：水面下に反転したカメラを置き、低い頻度で撮ります。間のフレームは撮影時の行列で再投影し、波でずらします。長辺と更新頻度の上限は PC が 320 px・24 Hz、スマホが 160 px・12 Hz。重いときは 112 px・7 Hz まで下げます。
- **波紋**（[`waves.ts`](../src/rendering/waves.ts)）：足元の約 10 m 四方を 128×128 の格子で、毎秒 30 回計算します。端末ごとの計算で、ほかの参加者とは同期しません。
- **濁り**（[`silt.ts`](../src/rendering/silt.ts)）：水中を光が通る長さと濁りから、底の見え方を決めます。踏み込むと泥が舞い、広がって沈みます。

## 霧

[`volume.ts`](../src/rendering/volume.ts) が、地表に溜まる霧を視線に沿って積算します。標本は世界に固定した面の上に置き、歩いても霧が視界についてこないようにしています。

## 地面

[`weathering.ts`](../src/rendering/weathering.ts) が複数の土の層を混ぜます。同じ模様の繰り返しが見えないように、確率的タイリングとデカールを重ねています。

## 歩行中に止まらないための準備

初めて映る部品のシェーダーをその場で準備すると、画面が止まります。オープニングの黒い画面の裏で、[`shared/warmTour.ts`](../src/shared/warmTour.ts) が先の区間のシェーダーと当たり判定用の索引を用意します。

## 音

[`audio/sfx.ts`](../src/audio/sfx.ts) が読み込みと再生、[`audio/Ambience.tsx`](../src/audio/Ambience.tsx) が鳴らし分けを受け持ちます。足音は水・土・隧道で変わります。Ogg Vorbis を再生できない端末では、同じ名前の `.m4a` を読みます。

## 素材を追加するとき

- `public/` の直下に置き、`useXRift().baseUrl` を付けて読み込みます。
- 看板などに新しい漢字を使ったら、`art/fonts/subset.sh` でフォントのサブセットを作り直します。元の TTF を `art/fonts/` に置く必要があります。

# MIST ROAD — 沼の一本道

懐中電灯を持って、夜の沼を抜ける一本道から沼尻隧道の崩落地点まで歩く [XRift](https://xrift.net) のワールドです。React Three Fiber と Three.js で作っています。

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

描画の工夫は [技術メモ](docs/TECHNICAL_NOTES.md) にまとめています。

## クレジット

- **効果音**：環境音・足音・崩落音などは、Stability AI の Stable Audio 3 で生成しました。猫の声と鳥の羽音はコードで合成しています。
- **地面・草木・岩・倒木**：[Poly Haven](https://polyhaven.com/)（CC0）
- **フォント**：Shippori Antique B1、Shippori Mincho B1（FONTDASU）、Dela Gothic One（artakana）。SIL Open Font License 1.1
- **モデル**：懐中電灯は akiRAM。軽トラック・招き猫・地蔵は Tripo で生成しました。

ファイルごとの作者・入手元・条件は [ASSETS.md](ASSETS.md) にあります。

## ライセンス

コードは [MIT License](LICENSE) です。`public/` の素材には、[ASSETS.md](ASSETS.md) に書いた条件が適用されます。

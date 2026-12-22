# 地蔵（Tripo）

- 2026-12-22 Tripo Studio（H3.5, HD Model, テキスト入力）で生成。Polycount 3000（実 2986 三角形）、PBR、Remove Lighting オン、1K テクスチャで GLB 書き出し。
- プロンプト: 灰色の花崗岩の道端の地蔵（高さ約 90 cm、自然石の台座、合掌、赤い前掛け）、肩に橙の反射ベスト（銀の反射帯 2 本）、苔・泥・雨だれ。
- public/jizo_tripo.glb はこの GLB そのまま。public/jizo_tape.webp はベースカラーから作った反射帯のマスク
  （橙の領域を 27px で閉じた内側にある、彩度の低い明るい画素）。src/components/Jizo.tsx がこれで銀帯だけを再帰反射にする。

## 2026-12-22 差し替え（いま使っているもの）

- jizo_tripo.glb は作り直した Tripo モデル（2886 三角形、1K テクスチャ、蛍光の黄緑のベスト）。上の記述は旧版 jizo_tripo_trial_text.glb のもの。
- 反射帯のマスクは `node art/jizo/make_tape_mask.cjs` で作る。黄緑の布を 51px で閉じた内側の無彩色の灰色を拾い、REMOVE / ADD で手直し。確認用は tape_preview.png。
- 差し替え前の public のファイルと Props.tsx は backup_2026-12-22 に控えてある。

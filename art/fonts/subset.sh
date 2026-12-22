#!/bin/sh
# ソース中の文字を集め直してフォントを作り直す
cd "$(dirname "$0")/../.."
node -e "
const fs=require('fs'),path=require('path');let t=fs.readFileSync('art/fonts/chars.txt','utf8');
for(const f of fs.readdirSync('src',{recursive:true}))if(/\.tsx?$/.test(f)&&!f.startsWith('unused'))t+=fs.readFileSync(path.join('src',f),'utf8');
const s=[...new Set([...t].filter(c=>c.codePointAt(0)>=0x20&&c.codePointAt(0)<0x7f||c.codePointAt(0)>=0x3000))].join('');
fs.writeFileSync('art/fonts/chars.txt',s);console.log(s.length)"
cd art/fonts
for f in ShipporiAntiqueB1-Regular ShipporiMinchoB1-Bold DelaGothicOne-Regular; do
  uv tool run --from fonttools --with brotli pyftsubset $f.ttf --text-file=chars.txt --flavor=woff2 --output-file=../../public/font_$(echo $f | tr 'A-Z' 'a-z' | sed 's/-regular//;s/-bold/b/').woff2
done

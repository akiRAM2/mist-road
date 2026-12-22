// 公開チャンクとアセットの参照が本番出力に存在することを検証する。
import fs from 'node:fs'
import assert from 'node:assert/strict'
const entry=fs.readFileSync('dist/remoteEntry.js','utf8')
assert(!entry.includes('${__federation_expose_'),'未解決の federation 参照')
const file=entry.match(/__federation_import\(["']\.\/([^"']+)["']\)/)?.[1]
assert(file,'./World の公開チャンクがありません')
const src=fs.readFileSync('dist/'+file,'utf8')
assert.match(src,/export\s*\{[^}]*\bWorld\b/)
for(const asset of fs.readdirSync('public')){
  assert(fs.existsSync('dist/'+asset),asset)
  assert(fs.statSync('public/'+asset).isFile(),asset)
}
console.log('World entry OK:',file)

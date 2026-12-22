import { FileLoader } from 'three'
/**
 * 看板・缶の文字に使うフリーフォント（いずれも SIL Open Font License 1.1）。
 * public 直下に使う文字だけへ絞った woff2 を置き、テクスチャを描く前に読み込む。
 * - しっぽりアンチックB1：古い金属活字系のゴシック。道路標識・案内板・ステンシル
 * - しっぽり明朝B1 Bold：坑門の銘板
 * - Dela Gothic One：缶のロゴなど太い見出し
 */
export const SIGN_FONT = '"Shippori Antique B1", "Yu Gothic", sans-serif'
export const PLAQUE_FONT = '"Shippori Mincho B1", "Yu Mincho", serif'
export const DISPLAY_FONT = '"Dela Gothic One", "Yu Gothic", sans-serif'

let ready: Promise<void> | null = null

export function loadFonts(baseUrl: string) {
  if (ready) return ready
  // 本番ホストの CSP（font-src）は自前ドメインのフォント URL を拒否するので、
  // バイト列を FileLoader（connect-src は許可）で取ってきて FontFace に直接渡す
  const loader = new FileLoader().setResponseType('arraybuffer')
  const face = (family: string, file: string, desc?: FontFaceDescriptors) =>
    loader.loadAsync(`${baseUrl}${file}`)
      .then(data => new FontFace(family, data as ArrayBuffer, desc).load())
      .then(l => { document.fonts.add(l) })
      .catch(error => console.warn('フォントを読み込めませんでした', file, error))
  ready = Promise.all([
    face('Shippori Antique B1', 'font_shipporiantiqueb1.woff2'),
    face('Shippori Mincho B1', 'font_shipporiminchob1b.woff2', { weight: '700' }),
    face('Dela Gothic One', 'font_delagothicone.woff2'),
  ]).then(() => undefined)
  return ready
}

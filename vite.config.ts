import react from '@vitejs/plugin-react'
import path from 'path'
import { defineConfig } from 'vite'
import dts from 'vite-plugin-dts'
import federation from '@originjs/vite-plugin-federation'
import { xriftDev } from '@xrift/sdk/vite'

export default defineConfig({
  plugins: [
    react(),
    xriftDev(),
    {
      name: 'dev-allow-grab-key',
      apply: 'serve',
      // この版の DevEnvironment では PhysicsPlayer が G キーも capture で止める。
      // 開発時に限り、移動キーの処理から G を除いて標準の GrabInputHandler に渡す。
      transform(code, id) {
        if (!id.includes('@xrift_world-components_dev.js') || !code.includes('pressedKeysRef')) return
        return code.replace(/if \(event.key === "Escape"\)(?=\s*return;\s*(?:const code = event.code|pressedKeysRef))/g,
          'if (event.key === "Escape" || event.code === "KeyG")')
      },
    },
    dts({
      insertTypesEntry: true,
    }),
    federation({
      name: 'xrift_swamp_road_world',
      filename: 'remoteEntry.js',
      exposes: {
        './World': './src/index.tsx',
      },
      // shared は必ずホストが提供する実体を使う。requiredVersion に狭い範囲を
      // 書くと、ホスト更新時にワールド同梱の __federation_shared_*.js へ
      // フォールバックするが、その共有チャンクは配信されないため壊れる。
      shared: {
        react: { singleton: true, requiredVersion: '*' },
        'react-dom': { singleton: true, requiredVersion: '*' },
        'react-dom/client': { singleton: true },
        'react/jsx-runtime': { singleton: true },
        three: { singleton: true, requiredVersion: '*' },
        'three/addons/loaders/DRACOLoader.js': { singleton: true, version: '0.0.0' },
        'three/addons/loaders/KTX2Loader.js': { singleton: true, version: '0.0.0' },
        '@react-three/fiber': { singleton: true, requiredVersion: '*' },
        '@react-three/rapier': { singleton: true, requiredVersion: '*' },
        '@react-three/drei': { singleton: true, requiredVersion: '*' },
        '@react-three/uikit': { singleton: true, requiredVersion: '*' },
        '@pmndrs/uikit': { singleton: true, requiredVersion: '*' },
        '@xrift/world-components': { singleton: true, requiredVersion: '*' },
      },
    }),
  ],
  build: {
    target: 'esnext',
    minify: false,
    cssCodeSplit: true, // 本番の remoteEntry.js からプレビュー用 CSS を読ませない（CSP 回避）
    assetsDir: '',
    // 本番には remoteEntry だけを出す。index.html（dev.tsx → DevEnvironment / XR エミュレーター）まで
    // ビルドすると localStorage や window.open を含むチャンクが dist に入り、セキュリティチェックで弾かれる
    rollupOptions: {
      // federation はこの名前でチャンクを探して remoteEntry の参照を解決する。
      input: { __federation_expose_World: path.resolve(__dirname, './src/index.tsx') },
      preserveEntrySignatures: 'strict',
    },
  },
  resolve: {
    // three や React を二重に持たないようにする
    dedupe: [
      'react',
      'react-dom',
      'three',
      '@react-three/fiber',
      '@react-three/drei',
      '@react-three/rapier',
      '@xrift/world-components',
    ],
    alias: {
      '~': path.resolve(__dirname, './src'),
    },
  },
  define: {
    global: 'globalThis',
  },
})

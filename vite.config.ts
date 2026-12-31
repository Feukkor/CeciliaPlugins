import { ceciliaPlugin } from '@acidify/cecilia-plugin-sdk/vite'
import { defineConfig } from 'vite'

export default defineConfig(({ mode }) => ({
  plugins: [ceciliaPlugin({ entry: 'src/renderer.tsx', zip: mode !== 'development' })],
  build: {
    outDir: 'dist', emptyOutDir: false,
    rolldownOptions: {
      output: {
        banner: '/*! Mediabunny 1.66.8 (c) Vanilagy and contributors | https://mozilla.org/MPL/2.0/ | Source: https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.8.tgz */',
      },
    },
  },
}))

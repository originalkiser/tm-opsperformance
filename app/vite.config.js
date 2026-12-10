import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { securityHeadersPlugin } from './scripts/securityHeadersPlugin.js'
import { guideDataPlugin } from './scripts/guideDataPlugin.js'
import { writeFileSync, mkdirSync } from 'fs'

const buildId = Date.now().toString()

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    guideDataPlugin(),
    securityHeadersPlugin(loadEnv(mode, process.cwd(), 'VITE_').VITE_SUPABASE_URL),
    {
      name: 'write-version-json',
      transformIndexHtml() {
        return [{ tag: 'meta', attrs: { name: 'tm-build', content: buildId } }]
      },
      closeBundle() {
        mkdirSync('dist', { recursive: true })
        writeFileSync('dist/version.json', JSON.stringify({ v: buildId }))
      },
    },
  ],
  base: '/tm-opsperformance/',
  define: {
    __BUILD_ID__: JSON.stringify(buildId),
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          recharts: ['recharts'],
        },
      },
    },
  },
}))

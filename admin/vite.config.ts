import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'node:path'

export default defineConfig({
  root: resolve('admin'),
  publicDir: resolve('public'),
  plugins: [vue()],
  build: {
    copyPublicDir: false,
    target: ['es2022','safari16.4'],
    outDir: resolve('data/local-admin/ui'),
    emptyOutDir: true,
  },
})

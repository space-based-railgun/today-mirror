import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    build: { minify: true },
    // chokidar 为 ESM-only 包，不外置、直接打进主进程产物；其余依赖仍外置
    plugins: [externalizeDepsPlugin({ exclude: ['chokidar'] })]
  },
  preload: {
    plugins: [externalizeDepsPlugin()]
  },
  renderer: {
    build: { minify: true },
    plugins: [react()]
  }
})

import {build} from 'vite'
import {fileURLToPath} from 'node:url'
const file=p=>fileURLToPath(new URL('../'+p,import.meta.url))
await build({
  configFile:false, publicDir:false,
  resolve:{alias:{electron:file('src/main/background/platform.ts')}},
  ssr:{noExternal:true},
  build:{ssr:file('src/main/background/worker.ts'),target:'node22',minify:true,
    outDir:file('out/main'),emptyOutDir:false,
    rollupOptions:{output:{format:'cjs',codeSplitting:false,entryFileNames:'background.cjs'}}}
})

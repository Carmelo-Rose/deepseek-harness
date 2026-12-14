/** Emit static preview assets beside BC's Arco build without modifying a DSH package. */
import { build } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve, join } from 'node:path'
import { writeFile, access } from 'node:fs/promises'
const bc = resolve(process.argv[2] || '../baoluo-console')
await access(join(bc,'console/app/main.py'))
const outDir = join(bc,'console/web/release-viewer')
await build({
  configFile:false, root:import.meta.dirname, publicDir:false, plugins:[react()],
  define:{'process.env.NODE_ENV':'"production"'},
  resolve:{dedupe:['react','react-dom'],alias:{'@deepseek-ai/dsh-client-ui-primitives':join(import.meta.dirname,'bc-primitives.js')}},
  build:{outDir,emptyOutDir:false,cssCodeSplit:false,minify:'esbuild',
    rollupOptions:{input:join(import.meta.dirname,'bc-viewer.jsx'),output:{inlineDynamicImports:true,entryFileNames:'viewer.js',assetFileNames:'viewer.[ext]'}}},
})
await writeFile(join(outDir,'index.html'), `<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>DSH 公告预览</title><link rel="stylesheet" href="./viewer.css"><style>
*{box-sizing:border-box}body{margin:0;background:#f6f8fc;font:14px var(--dsw-font-family);color:#1a2233}body[data-ds-dark-theme]{background:#24252b;color:white}
button{cursor:pointer;font:inherit}.after{position:absolute;inset:0;display:grid;place-content:center;text-align:center;line-height:2}.after button{border:1px solid #bbc6da;border-radius:8px;background:white;padding:8px 16px}
</style><body><div id="viewer"></div><script type="module" src="./viewer.js"></script></body></html>`)

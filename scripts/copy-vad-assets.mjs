/**
 * Copia o modelo do Silero VAD e o seu AudioWorklet para `src/renderer/public/vad/`.
 *
 * O `@ricky0123/vad-web` carrega-os por URL em runtime, a partir de um prefixo
 * comum. Como a HUD corre sob `default-src 'self'`, têm de ser servidos pela
 * própria app em vez do CDN que o pacote usa por omissão.
 *
 * O WASM do onnxruntime vai para `src/renderer/src/vendor/ort/` e não para
 * `public/`: o onnxruntime importa dinamicamente o seu glue .mjs, e o dev
 * server do Vite recusa servir módulos a partir de `public/`. De dentro de
 * `src/` o `microphone.ts` importa-os com `?url` e o bundler trata do resto.
 * (O `exports` do pacote não deixa importar `./dist/*` diretamente.)
 *
 * Corre automaticamente antes de `dev` e de `build`.
 */
import { copyFileSync, mkdirSync, existsSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PUBLIC_OUT = join(ROOT, 'src/renderer/public/vad')
const VENDOR_OUT = join(ROOT, 'src/renderer/src/vendor/ort')

const ASSETS = [
  // Carregados por URL a partir de um prefixo comum (fetch / addModule).
  ['node_modules/@ricky0123/vad-web/dist/silero_vad_v5.onnx', PUBLIC_OUT],
  ['node_modules/@ricky0123/vad-web/dist/vad.worklet.bundle.min.js', PUBLIC_OUT],
  // Importados com ?url a partir do código.
  ['node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm', VENDOR_OUT],
  ['node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs', VENDOR_OUT]
]

mkdirSync(PUBLIC_OUT, { recursive: true })
mkdirSync(VENDOR_OUT, { recursive: true })

let copied = 0
const missing = []

for (const [from, outDir] of ASSETS) {
  const src = join(ROOT, from)
  if (!existsSync(src)) {
    missing.push(from)
    continue
  }
  copyFileSync(src, join(outDir, basename(from)))
  copied++
}

if (missing.length) {
  console.warn(`[vad] não encontrados (o VAD pode falhar):\n  ${missing.join('\n  ')}`)
}
console.log(`[vad] ${copied} assets copiados`)

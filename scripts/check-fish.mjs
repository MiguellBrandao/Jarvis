/**
 * Sintetiza uma frase com a tua voz clonada e grava um mp3.
 *
 * Isola o TTS do resto do pipeline: se isto der um ficheiro que se ouve, o
 * problema de "não fala" está no microfone, no STT ou no LLM — não na voz.
 *
 *   npm run check:fish
 *   npm run check:fish -- "outra frase qualquer"
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const CONFIG = join(homedir(), 'Library/Application Support/jarvis/config.json')

/** Mesma regra do `src/main/config.ts`: shell ganha ao `.env`. */
function loadDotEnv() {
  const path = join(ROOT, '.env')
  if (!existsSync(path)) return

  for (const rawLine of readFileSync(path, 'utf8').split('\n')) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue

    const eq = line.indexOf('=')
    if (eq === -1) continue

    const key = line.slice(0, eq).replace(/^export\s+/, '').trim()
    if (!key || key in process.env) continue

    let value = line.slice(eq + 1).trim()
    if (value.length >= 2 && /^(".*"|'.*')$/s.test(value)) value = value.slice(1, -1)
    process.env[key] = value
  }
}

loadDotEnv()

const config = existsSync(CONFIG) ? JSON.parse(readFileSync(CONFIG, 'utf8')) : {}
const apiKey = process.env.FISH_API_KEY || config.fish?.apiKey
const referenceId = process.env.FISH_REFERENCE_ID || config.fish?.referenceId
const model = process.env.FISH_MODEL || config.fish?.model || 's2.1-pro'

if (!apiKey) {
  console.error('Sem FISH_API_KEY (nem no .env nem no config.json).')
  process.exit(1)
}

const text =
  process.argv[2] ||
  'Olá Miguel. Se estás a ouvir isto com a minha voz, o pipeline de fala está a funcionar.'

console.log(`modelo:     ${model}`)
console.log(`voz:        ${referenceId || '(default da Fish — não é a tua)'}`)
console.log(`texto:      ${text}`)

const started = Date.now()

const response = await fetch('https://api.fish.audio/v1/tts', {
  method: 'POST',
  headers: {
    authorization: `Bearer ${apiKey}`,
    'content-type': 'application/json',
    model
  },
  body: JSON.stringify({
    text,
    ...(referenceId ? { reference_id: referenceId } : {}),
    format: 'mp3',
    mp3_bitrate: 128,
    latency: 'balanced',
    normalize: true
  })
})

if (!response.ok) {
  console.error(`\n✗ HTTP ${response.status}\n${await response.text()}`)
  process.exit(1)
}

const audio = Buffer.from(await response.arrayBuffer())
const out = join(tmpdir(), 'jarvis-voz.mp3')
writeFileSync(out, audio)

console.log(`\n✓ ${audio.length} bytes em ${Date.now() - started} ms`)
console.log(`  ${out}`)
console.log(`\n  afplay ${out}`)

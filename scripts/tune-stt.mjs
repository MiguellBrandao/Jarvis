/**
 * Compara configurações do whisper contra gravações reais.
 *
 *   npm run tune:stt                      # a sessão mais recente
 *   npm run tune:stt -- <pasta>           # uma sessão específica
 *
 * Liga a gravação no menu da tray ("Gravar para afinação"), usa o Jarvis uns
 * minutos incluindo os casos que falham, e corre isto. Imprime a transcrição
 * de cada configuração lado a lado para se poder julgar qual acerta.
 *
 * Não há pontuação automática porque não há verdade de referência: só tu sabes
 * o que disseste. Se preencheres o campo `esperado` numa linha do sessao.jsonl,
 * ele é mostrado no topo para comparares.
 */
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { connect } from 'node:net'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const BIN = join(ROOT, 'resources/whisper/whisper-server')
const MODEL = join(ROOT, 'resources/whisper/ggml-large-v3-turbo.bin')

/**
 * O `prompt` do whisper enviesa a descodificação. Dar-lhe português e o
 * contexto do assistente é o lever mais barato contra trocas como
 * "ótimo" → "Atim".
 */
const PROMPT =
  'Conversa em português de Portugal com um assistente de voz chamado Jarvis. ' +
  'Respostas curtas: sim, não, ótimo, obrigado, exato, claro, espera, continua.'

/** As configurações a comparar. `null` no audio_ctx = o adaptativo da app. */
const VARIANTS = [
  { label: 'atual', params: {} },
  { label: '+ prompt', params: { prompt: PROMPT } },
  { label: '+ beam 5', params: { beam_size: 5, best_of: 5 } },
  { label: '+ prompt + beam 5', params: { prompt: PROMPT, beam_size: 5, best_of: 5 } },
  { label: '+ prompt, ctx completo', params: { prompt: PROMPT, audio_ctx: 0 } },
  {
    label: '+ prompt + beam + fallback',
    params: { prompt: PROMPT, beam_size: 5, best_of: 5, temperature_inc: 0.2 }
  }
]

/** Mesma regra do `src/main/services/audioWindow.ts`. */
function audioContextFor(seconds) {
  return Math.min(1500, Math.max(512, Math.ceil(seconds * 50 * 1.4) + 160))
}

function latestSession() {
  const root = join(homedir(), 'Library/Application Support/jarvis/gravacoes')
  if (!existsSync(root)) return null
  const sessions = readdirSync(root).sort()
  return sessions.length ? join(root, sessions.at(-1)) : null
}

async function waitForPort(port) {
  for (let i = 0; i < 400; i++) {
    const ok = await new Promise((resolve) => {
      const socket = connect({ port, host: '127.0.0.1' })
      socket.once('connect', () => (socket.destroy(), resolve(true)))
      socket.once('error', () => (socket.destroy(), resolve(false)))
    })
    if (ok) return
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error('o whisper-server não arrancou')
}

// --- entrada ---

const dir = process.argv[2] || latestSession()
if (!dir || !existsSync(join(dir, 'sessao.jsonl'))) {
  console.error(
    'Sem gravações. Liga "Gravar para afinação" no menu da tray, fala com o\n' +
      'Jarvis incluindo os casos que falham, e corre isto outra vez.'
  )
  process.exit(1)
}

if (!existsSync(BIN) || !existsSync(MODEL)) {
  console.error(`Falta o whisper: corre \`npm run setup:whisper\`.`)
  process.exit(1)
}

const entries = readFileSync(join(dir, 'sessao.jsonl'), 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((line) => JSON.parse(line))

console.log(`${entries.length} gravações em ${dir}\n`)

const port = 20000 + Math.floor(Math.random() * 20000)
const child = spawn(BIN, ['-m', MODEL, '--host', '127.0.0.1', '--port', String(port), '-nt'], {
  stdio: ['ignore', 'ignore', 'ignore']
})

try {
  await waitForPort(port)

  for (const entry of entries) {
    const file = join(dir, entry.file)
    if (!existsSync(file)) continue

    const seconds = entry.durationMs / 1000
    console.log(`── ${entry.file}  ${seconds.toFixed(1)}s  [${entry.kind}]`)
    if (entry.esperado) console.log(`   esperado: ${entry.esperado}`)
    if (entry.kind !== 'utterance') {
      console.log(`   (o VAD ${entry.kind === 'misfire' ? 'descartou' : 'nunca reconheceu'}` +
        `, prob máx ${entry.maxSpeechProb?.toFixed(2) ?? '?'})`)
    }

    const audio = readFileSync(file)

    for (const variant of VARIANTS) {
      const form = new FormData()
      form.append('file', new Blob([new Uint8Array(audio)], { type: 'audio/wav' }), entry.file)
      form.append('response_format', 'text')
      form.append('language', 'pt')
      form.append('temperature', '0')
      form.append('audio_ctx', String(audioContextFor(seconds)))
      for (const [key, value] of Object.entries(variant.params)) {
        form.set(key, String(value))
      }

      const started = Date.now()
      const response = await fetch(`http://127.0.0.1:${port}/inference`, {
        method: 'POST',
        body: form
      })
      const text = response.ok ? (await response.text()).trim() : `ERRO ${response.status}`

      console.log(
        `   ${variant.label.padEnd(28)} ${String(Date.now() - started).padStart(5)}ms  ${text}`
      )
    }
    console.log()
  }
} finally {
  child.kill('SIGTERM')
}

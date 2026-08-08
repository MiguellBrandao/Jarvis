import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import type { RecordingKind } from '../shared/pipeline.js'
import { log, logError } from './log.js'

/**
 * Guarda em disco o áudio que entra no pipeline, com o que aconteceu a cada
 * bocado.
 *
 * Existe porque afinar o VAD e o STT contra áudio gerado pelo `say` do macOS é
 * enganador: é limpo, tem sempre a mesma voz, e nunca reproduz os dois casos
 * que interessam — a palavra curta que o VAD não apanha e a que o Whisper
 * troca. Com gravações reais, cada ajuste passa a ser verificável.
 *
 * Liga-se no menu da tray ou com `JARVIS_RECORD=1`.
 */

export interface RecordingEntry {
  kind: RecordingKind
  durationMs: number
  /** Confiança máxima do Silero neste bocado. Zero quando não é conhecida. */
  maxSpeechProb: number
  /** Null quando o áudio nunca chegou a ser transcrito (misfire, near-miss). */
  transcript: string | null
  sttMs?: number
  audioCtx?: number
}

/**
 * A gravação pára sozinha ao fim disto. Um interruptor de depuração que fica
 * ligado para sempre é um problema: enche o disco devagar e, sobretudo, ninguém
 * quer um microfone a escrever para disco sem se lembrar disso.
 */
const MAX_RECORDINGS = 40
const MAX_SESSION_MS = 20 * 60_000

let dir: string | null = null
let counter = 0
let sessionStart = 0
let onLimit: (() => void) | null = null

/** Chamado quando os limites são atingidos, para desligar a flag na config. */
export function setLimitHandler(handler: () => void): void {
  onLimit = handler
}

/** Recomeça a contagem — chamado quando a gravação é ligada de novo. */
export function resetSession(): void {
  dir = null
  counter = 0
  sessionStart = 0
}

function sessionDir(): string {
  if (dir) return dir

  sessionStart = Date.now()

  // Uma pasta por sessão: comparar antes/depois de um ajuste é olhar para
  // duas pastas, não filtrar uma lista.
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  dir = join(app.getPath('userData'), 'gravacoes', stamp)
  mkdirSync(dir, { recursive: true })
  log(`gravação ligada: ${dir}`)
  log(`pára sozinha ao fim de ${MAX_RECORDINGS} gravações ou ${MAX_SESSION_MS / 60_000} min`)
  return dir
}

/** Pasta raiz das gravações, exista ou não. */
export function recordingsRoot(): string {
  return join(app.getPath('userData'), 'gravacoes')
}

export function record(wav: Uint8Array, entry: RecordingEntry): void {
  try {
    const base = sessionDir()
    const id = String(++counter).padStart(3, '0')
    const name = `${id}-${entry.kind}`

    writeFileSync(join(base, `${name}.wav`), wav)
    appendFileSync(
      join(base, 'sessao.jsonl'),
      JSON.stringify({ id, file: `${name}.wav`, at: new Date().toISOString(), ...entry }) + '\n',
      'utf8'
    )

    log(
      `gravado ${name}.wav (${(entry.durationMs / 1000).toFixed(1)}s` +
        (entry.maxSpeechProb ? `, prob ${entry.maxSpeechProb.toFixed(2)}` : '') +
        `)${entry.transcript === null ? '' : ` → ${JSON.stringify(entry.transcript)}`}`
    )

    if (counter >= MAX_RECORDINGS || Date.now() - sessionStart > MAX_SESSION_MS) {
      log(`gravação desligada automaticamente (${counter} gravações). Corre \`npm run tune:stt\`.`)
      onLimit?.()
    }
  } catch (error) {
    // Falhar a gravar nunca pode partir uma conversa.
    logError('não consegui gravar o utterance:', error)
  }
}

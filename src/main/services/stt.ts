import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { cpus, tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { app } from 'electron'
import { is } from '@electron-toolkit/utils'
import type { JarvisConfig } from '../config.js'
import { generate } from './gemini.js'

const execFileAsync = promisify(execFile)

export type SttProviderName = 'whisper.cpp' | 'gemini'

export interface SttProvider {
  readonly name: SttProviderName
  /** `wav` é WAV PCM 16-bit mono a 16 kHz. */
  transcribe(wav: Uint8Array, language: string, signal: AbortSignal): Promise<string>
}

function resourcePath(...parts: string[]): string {
  return is.dev
    ? join(app.getAppPath(), 'resources', ...parts)
    : join(process.resourcesPath, ...parts)
}

const whisperBinary = (): string => resourcePath('whisper', 'whisper-cli')
const whisperModel = (): string => resourcePath('whisper', 'ggml-large-v3-turbo.bin')

export function isWhisperInstalled(): boolean {
  return existsSync(whisperBinary()) && existsSync(whisperModel())
}

/**
 * whisper.cpp local. Sem custo, sem rede, e é onde o português de Portugal fica
 * melhor servido. Instala-se com `npm run setup:whisper`.
 */
class WhisperCppProvider implements SttProvider {
  readonly name = 'whisper.cpp' as const

  async transcribe(wav: Uint8Array, language: string, signal: AbortSignal): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'jarvis-stt-'))
    const input = join(dir, 'utterance.wav')

    try {
      await writeFile(input, wav)

      // -nt tira os timestamps, -otxt escreve <input>.txt.
      await execFileAsync(
        whisperBinary(),
        [
          '-m', whisperModel(),
          '-f', input,
          '-l', language,
          '-nt',
          '-otxt',
          '--no-prints',
          '-t', String(threadCount())
        ],
        { signal, maxBuffer: 8 * 1024 * 1024 }
      )

      return (await readFile(`${input}.txt`, 'utf8')).trim()
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {})
    }
  }
}

/**
 * Metade dos cores. Num Apple Silicon a outra metade são cores de eficiência —
 * incluí-los não acelera a inferência e rouba responsividade ao resto do sistema.
 */
function threadCount(): number {
  return Math.max(2, Math.min(8, Math.ceil((cpus().length || 4) / 2)))
}

/**
 * Fallback sem instalação nenhuma. Não é um modelo ASR dedicado e não bate o
 * Whisper em WER, mas põe o pipeline a funcionar com a chave que já é precisa
 * para o LLM.
 */
class GeminiSttProvider implements SttProvider {
  readonly name = 'gemini' as const

  constructor(private readonly config: JarvisConfig) {}

  async transcribe(wav: Uint8Array, language: string, signal: AbortSignal): Promise<string> {
    const text = await generate({
      apiKey: this.config.gemini.apiKey,
      model: this.config.gemini.model,
      signal,
      parts: [
        {
          text:
            `Transcreve este áudio literalmente, em ${language}. ` +
            `Devolve só a transcrição, sem aspas, sem comentários e sem pontuação inventada. ` +
            `Se não houver fala percetível, devolve uma string vazia.`
        },
        { inlineData: { mimeType: 'audio/wav', data: Buffer.from(wav).toString('base64') } }
      ]
    })

    return text
  }
}

export function createSttProvider(config: JarvisConfig): SttProvider | null {
  const wanted = config.stt.provider

  if (wanted === 'whisper.cpp') {
    return isWhisperInstalled() ? new WhisperCppProvider() : null
  }
  if (wanted === 'gemini') {
    return config.gemini.apiKey ? new GeminiSttProvider(config) : null
  }

  if (isWhisperInstalled()) return new WhisperCppProvider()
  if (config.gemini.apiKey) return new GeminiSttProvider(config)
  return null
}

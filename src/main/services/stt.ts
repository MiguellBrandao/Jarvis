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
import { getWhisperServer } from './whisperServer.js'

const execFileAsync = promisify(execFile)

export type SttProviderName = 'whisper.cpp' | 'gemini'

export interface SttProvider {
  readonly name: SttProviderName
  /** `wav` é WAV PCM 16-bit mono a 16 kHz. */
  transcribe(
    wav: Uint8Array,
    language: string,
    prompt: string,
    signal: AbortSignal
  ): Promise<string>
  /**
   * Prepara o que for preciso antes da primeira frase. Chamado quando o
   * microfone abre — é a única altura em que há tempo de sobra.
   */
  warmup?(): Promise<void>
}

function resourcePath(...parts: string[]): string {
  return is.dev
    ? join(app.getAppPath(), 'resources', ...parts)
    : join(process.resourcesPath, ...parts)
}

const whisperBinary = (): string => resourcePath('whisper', 'whisper-cli')
const whisperServerBinary = (): string => resourcePath('whisper', 'whisper-server')
const whisperModel = (): string => resourcePath('whisper', 'ggml-large-v3-turbo.bin')

export function isWhisperInstalled(): boolean {
  return existsSync(whisperModel()) && (existsSync(whisperServerBinary()) || existsSync(whisperBinary()))
}

/**
 * Preferido: mantém o modelo em memória entre frases. O `whisper-cli` fica como
 * alternativa para instalações antigas, que não trazem o binário do servidor.
 */
class WhisperServerProvider implements SttProvider {
  readonly name = 'whisper.cpp' as const

  transcribe(
    wav: Uint8Array,
    language: string,
    prompt: string,
    signal: AbortSignal
  ): Promise<string> {
    return getWhisperServer(whisperServerBinary(), whisperModel()).transcribe(
      wav,
      language,
      prompt,
      signal
    )
  }

  /**
   * Carregar 1,6 GB demora ~1,2 s (mais, se o ficheiro não estiver em cache).
   * Feito à primeira frase, esse tempo aparece todo na primeira resposta;
   * feito quando o microfone abre, acontece enquanto a pessoa pensa no que
   * vai dizer.
   */
  warmup(): Promise<void> {
    return getWhisperServer(whisperServerBinary(), whisperModel()).warmup()
  }
}

/**
 * Alternativa sem servidor. Correto, mas recarrega o modelo de 1,6 GB a cada
 * frase — ~1,8 s contra ~0,9 s do servidor.
 */
class WhisperCppProvider implements SttProvider {
  readonly name = 'whisper.cpp' as const

  async transcribe(
    wav: Uint8Array,
    language: string,
    prompt: string,
    signal: AbortSignal
  ): Promise<string> {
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
          ...(prompt ? ['--prompt', prompt] : []),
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

  async transcribe(
    wav: Uint8Array,
    language: string,
    _prompt: string,
    signal: AbortSignal
  ): Promise<string> {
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
    return whisperProvider()
  }
  if (wanted === 'gemini') {
    return config.gemini.apiKey ? new GeminiSttProvider(config) : null
  }

  return whisperProvider() ?? (config.gemini.apiKey ? new GeminiSttProvider(config) : null)
}

function whisperProvider(): SttProvider | null {
  if (!existsSync(whisperModel())) return null
  if (existsSync(whisperServerBinary())) return new WhisperServerProvider()
  if (existsSync(whisperBinary())) return new WhisperCppProvider()
  return null
}

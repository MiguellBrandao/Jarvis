import type { OrbState } from '../../shared/orb.js'
import type { ConfigStatus, PipelineEvent } from '../../shared/pipeline.js'
import { loadConfig } from '../config.js'
import { streamGenerate, type GeminiTurn } from '../services/gemini.js'
import { createSttProvider, isWhisperInstalled } from '../services/stt.js'
import { createTtsProvider } from '../services/tts.js'
import { SentenceChunker } from './sentenceChunker.js'

/** Quantos turnos de conversa manter no contexto. */
const HISTORY_TURNS = 12

/**
 * Sintetiza no máximo esta quantidade de frases em paralelo. Mais do que isto
 * gasta créditos em frases que um barge-in pode descartar, e não acelera nada
 * porque a reprodução é sequencial de qualquer forma.
 */
const TTS_LOOKAHEAD = 2

type Emit = (event: PipelineEvent) => void

export class Orchestrator {
  private state: OrbState = 'idle'
  private history: GeminiTurn[] = []
  private turnId = 0
  private abort: AbortController | null = null
  /** Se este turno chegou a mandar áudio, o fim do turno é decidido pelo renderer. */
  private emittedAudio = false

  constructor(private readonly emit: Emit) {}

  getState(): OrbState {
    return this.state
  }

  status(): ConfigStatus {
    const config = loadConfig()
    const stt = createSttProvider(config)

    const missing: string[] = []
    if (!config.gemini.apiKey) missing.push('a API key do Gemini')
    if (!config.fish.apiKey) missing.push('a API key da Fish Audio')
    else if (!config.fish.referenceId) missing.push('o reference_id da tua voz clonada')

    return {
      hasGeminiKey: Boolean(config.gemini.apiKey),
      hasFishKey: Boolean(config.fish.apiKey),
      hasFishVoice: Boolean(config.fish.referenceId),
      sttProvider: stt?.name ?? 'nenhum',
      geminiModel: config.gemini.model,
      missing: missing.length ? `Falta configurar ${missing.join(' e ')}.` : null
    }
  }

  /** Interrompe o turno em curso. Usado pelo barge-in e ao esconder o orb. */
  cancel(): void {
    if (!this.abort) return
    this.abort.abort()
    this.abort = null
    this.emit({ type: 'abort', turnId: this.turnId })
    this.setState('idle')
  }

  /** Ponto de entrada: o renderer entrega um utterance fechado pelo VAD. */
  async handleUtterance(wav: Uint8Array): Promise<void> {
    // Um utterance novo cancela sempre o anterior — é isto que faz o barge-in
    // funcionar sem código dedicado.
    if (this.abort) this.cancel()

    const turnId = ++this.turnId
    const controller = new AbortController()
    this.abort = controller
    this.emittedAudio = false

    try {
      await this.runTurn(wav, turnId, controller.signal)
    } catch (error) {
      if (controller.signal.aborted) return
      this.fail(error)
    } finally {
      if (this.abort === controller) {
        this.abort = null
        // Se houve áudio, quem sabe quando a resposta acaba é o renderer — o
        // main já entregou os bytes mas a reprodução ainda vai a meio. Forçar
        // 'idle' aqui apagava o orb com o Jarvis ainda a falar.
        if (this.state !== 'error' && !this.emittedAudio) this.setState('idle')
      }
    }
  }

  /** Chamado pelo renderer quando a fila de reprodução esvazia. */
  notifyPlaybackFinished(): void {
    if (this.state === 'speaking') this.setState('idle')
  }

  private async runTurn(wav: Uint8Array, turnId: number, signal: AbortSignal): Promise<void> {
    const config = loadConfig()

    const stt = createSttProvider(config)
    if (!stt) {
      throw new Error(
        isWhisperInstalled()
          ? 'Nenhum STT disponível.'
          : 'Sem STT: instala o whisper.cpp (`npm run setup:whisper`) ou define a API key do Gemini.'
      )
    }
    if (!config.gemini.apiKey) throw new Error('Falta a API key do Gemini.')

    const tts = createTtsProvider(config)
    if (!tts) {
      // Sem TTS ainda dá para validar o STT e o LLM: a transcrição e a resposta
      // aparecem em texto. Avisa uma vez e continua.
      this.emit({
        type: 'error',
        message: 'Sem TTS: define a API key da Fish Audio para ouvires a resposta.',
        fatal: false
      })
    }

    // --- ouvir ---
    this.setState('thinking')
    const transcript = await stt.transcribe(wav, config.language, signal)
    if (signal.aborted) return

    if (!transcript.trim()) {
      // O VAD disparou com ruído. Voltar ao início sem incomodar o utilizador.
      this.setState('idle')
      return
    }
    this.emit({ type: 'transcript', text: transcript })

    // --- pensar, e sintetizar à medida que as frases fecham ---
    this.history.push({ role: 'user', parts: [{ text: transcript }] })

    const chunker = new SentenceChunker()
    const pending: Promise<void>[] = []
    let spoken = 0
    let reply = ''
    let index = 0
    let started = false

    const speak = async (sentence: string): Promise<void> => {
      if (!tts) return
      const position = index++

      // Trava o lookahead: espera que a fila esvazie antes de sintetizar mais.
      while (index - spoken > TTS_LOOKAHEAD && !signal.aborted) {
        await new Promise((r) => setTimeout(r, 40))
      }
      if (signal.aborted) return

      const audio = await tts.synthesize(sentence, signal)
      spoken++
      if (signal.aborted) return

      if (!started) {
        started = true
        this.setState('speaking')
      }
      this.emittedAudio = true
      this.emit({ type: 'audio', index: position, turnId, data: audio })
    }

    for await (const delta of streamGenerate({
      apiKey: config.gemini.apiKey,
      model: config.gemini.model,
      systemPrompt: config.systemPrompt,
      history: this.history.slice(-HISTORY_TURNS),
      signal
    })) {
      reply += delta
      this.emit({ type: 'reply-delta', text: delta })
      for (const sentence of chunker.push(delta)) pending.push(speak(sentence))
    }

    const tail = chunker.flush()
    if (tail) pending.push(speak(tail))

    await Promise.all(pending)
    if (signal.aborted) return

    this.history.push({ role: 'model', parts: [{ text: reply }] })
    this.emit({ type: 'reply-done', text: reply })
    this.emit({ type: 'audio-done', turnId })
  }

  private fail(error: unknown): void {
    const message = error instanceof Error ? error.message : String(error)
    console.error('[jarvis]', message)
    this.setState('error')
    this.emit({ type: 'error', message, fatal: false })
  }

  private setState(state: OrbState): void {
    if (this.state === state) return
    this.state = state
    this.emit({ type: 'state', state })
  }

  clearHistory(): void {
    this.history = []
  }
}

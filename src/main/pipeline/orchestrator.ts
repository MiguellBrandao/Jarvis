import type { OrbState } from '../../shared/orb.js'
import type { AudioConfig, ConfigStatus, PipelineEvent } from '../../shared/pipeline.js'
import { loadConfig, SYSTEM_PROMPT } from '../config.js'
import { streamGenerate, type GeminiTurn } from '../services/gemini.js'
import { createSttProvider, isWhisperInstalled } from '../services/stt.js'
import { createTtsProvider } from '../services/tts.js'
import { SpokenError, speechFor } from '../errors.js'
import { log, logError, mark, since } from '../log.js'
import { wavSeconds } from '../services/audioWindow.js'
import { isCaptureMode } from '../devCapture.js'
import { isSelfTestMode } from '../devSelfTest.js'
import { SentenceChunker } from './sentenceChunker.js'
import { matchWakeWord } from './wakeWord.js'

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

  /**
   * Transcrição começada antes de o VAD confirmar o fim da frase.
   *
   * O VAD espera `redemptionMs` de silêncio para ter a certeza de que a pessoa
   * acabou de falar. Essa espera era tempo morto; agora é durante ela que o
   * whisper trabalha. Quando o utterance chega, a transcrição está feita ou
   * quase — e se a pessoa retomar a fala, deita-se fora.
   */
  private prefetch: { id: number; promise: Promise<string>; abort: AbortController } | null = null

  /** O prefetch adotado pelo turno que está prestes a correr. */
  private pendingPrefetch: { id: number; promise: Promise<string> } | null = null

  private warmedUp = false
  private lastSpokenError = ''
  private lastSpokenErrorAt = 0

  constructor(private readonly emit: Emit) {}

  getState(): OrbState {
    return this.state
  }

  audioConfig(): AudioConfig {
    const { vad } = loadConfig()
    return {
      micEnabled: !isCaptureMode() && !isSelfTestMode(),
      redemptionMs: vad.redemptionMs,
      prefetchStt: vad.prefetchStt,
      positiveThreshold: vad.positiveThreshold,
      negativeThreshold: vad.negativeThreshold,
      minSpeechMs: vad.minSpeechMs,
      wakeEnabled: this.wakeAvailable()
    }
  }

  /**
   * A ativação por voz exige transcrição local.
   *
   * Com o Gemini como STT, ouvir escondido passaria a mandar tudo o que dizes
   * ao dia inteiro para a Google à espera de uma palavra — o oposto do que se
   * pretende. Nesse caso fica desligada, sem discussão.
   */
  private wakeAvailable(): boolean {
    const config = loadConfig()
    if (!config.wake.enabled || !config.wake.word) return false
    return createSttProvider(config)?.name === 'whisper.cpp'
  }

  /**
   * Áudio ouvido com o orb escondido. Transcreve-se localmente só para saber se
   * foi dita a palavra de ativação; se não foi, é deitado fora sem sair daqui.
   */
  async handleWakeUtterance(wav: Uint8Array): Promise<void> {
    if (!this.wakeAvailable()) return

    const config = loadConfig()
    const seconds = wavSeconds(wav)
    if (seconds * 1000 > config.wake.maxUtteranceMs) return

    const stt = createSttProvider(config)
    if (!stt) return

    let heard: string
    try {
      mark('wake')
      heard = await stt.transcribe(wav, config.language, config.stt.prompt, AbortSignal.timeout(10_000))
    } catch (error) {
      logError('ativação por voz falhou:', error)
      return
    }

    const match = matchWakeWord(heard, config.wake.word)
    if (!match) return

    log(`ativação em ${since('wake')}ms: ${JSON.stringify(heard)}`)
    this.onWake?.(match.rest)
  }

  /** Ligado pelo main para mostrar o orb quando a palavra é reconhecida. */
  onWake: ((command: string) => void) | null = null

  /**
   * Prepara o STT antes de haver frases para transcrever. Chamado quando o
   * microfone abre.
   */
  async warmup(): Promise<void> {
    const provider = createSttProvider(loadConfig())
    if (!provider?.warmup) return

    // Chamado de dois sítios (o renderer quando o microfone abre, e o
    // self-test): o servidor por baixo já é idempotente, isto só evita
    // anunciar o mesmo arranque duas vezes.
    const first = !this.warmedUp
    this.warmedUp = true
    if (first) mark('warmup')

    try {
      await provider.warmup()
      if (first) log(`stt pronto em ${since('warmup')}ms`)
    } catch (error) {
      this.warmedUp = false
      logError('warmup do stt falhou:', error)
    }
  }

  /**
   * O renderer viu o silêncio começar. Arranca já a transcrição, sem esperar
   * pela confirmação do VAD.
   */
  startPrefetch(id: number, wav: Uint8Array): void {
    this.discardPrefetch()

    const config = loadConfig()
    const stt = createSttProvider(config)
    if (!stt) return

    const abort = new AbortController()
    mark(`prefetch:${id}`)

    const promise = stt.transcribe(wav, config.language, config.stt.prompt, abort.signal)
    // Sem isto, uma rejeição de um prefetch descartado subia como unhandled.
    promise.catch(() => {})

    this.prefetch = { id, promise, abort }
  }

  /** A pessoa retomou a fala: o que estava a ser transcrito já não serve. */
  discardPrefetch(): void {
    this.prefetch?.abort.abort()
    this.prefetch = null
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
    this.discardPrefetch()
    if (!this.abort) return
    this.abort.abort()
    this.abort = null
    this.emit({ type: 'abort', turnId: this.turnId })
    this.setState('idle')
  }

  /** Ponto de entrada: o renderer entrega um utterance fechado pelo VAD. */
  async handleUtterance(wav: Uint8Array, prefetchId?: number): Promise<void> {
    // Colhe o prefetch antes do cancel() — o cancel limpa-o.
    const prefetch =
      prefetchId !== undefined && this.prefetch?.id === prefetchId ? this.prefetch : null
    this.prefetch = null
    if (!prefetch) this.discardPrefetch()
    this.pendingPrefetch = prefetch

    // Um utterance novo cancela sempre o anterior — é isto que faz o barge-in
    // funcionar sem código dedicado.
    if (this.abort) this.cancel()

    const turnId = ++this.turnId
    const controller = new AbortController()
    this.abort = controller
    this.emittedAudio = false
    mark('turno')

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

  /** Responde a um comando que veio agarrado à palavra de ativação. */
  async handleCommand(text: string): Promise<void> {
    if (this.abort) this.cancel()

    const turnId = ++this.turnId
    const controller = new AbortController()
    this.abort = controller
    this.emittedAudio = false
    mark('turno')

    this.setState('thinking')
    log(`turno ${turnId}: por ativação → ${JSON.stringify(text)}`)

    try {
      await this.respondTo(text, turnId, controller.signal)
    } catch (error) {
      if (controller.signal.aborted) return
      this.fail(error)
    } finally {
      if (this.abort === controller) {
        this.abort = null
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
      throw new SpokenError(
        isWhisperInstalled()
          ? 'Nenhum STT disponível.'
          : 'Sem STT: instala o whisper.cpp (`npm run setup:whisper`) ou define a API key do Gemini.',
        'Não tenho como te transcrever. Falta instalar o reconhecimento de voz, ou a chave do Gemini.'
      )
    }
    if (!config.gemini.apiKey) {
      throw new SpokenError(
        'Falta a API key do Gemini.',
        'Falta a chave do Gemini. Abre a configuração no menu da barra e adiciona-a.'
      )
    }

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
    // 44 bytes de cabeçalho WAV, 2 por amostra a 16 kHz.
    const seconds = ((wav.length - 44) / 2 / 16_000).toFixed(1)
    log(`turno ${turnId}: ${wav.length} bytes (${seconds}s) → ${stt.name}`)

    // Se a transcrição já arrancou durante o silêncio, aproveita-a: nessa
    // altura o whisper já teve `redemptionMs` para trabalhar.
    const prefetch = this.pendingPrefetch
    this.pendingPrefetch = null

    mark('stt')
    let transcript: string
    if (prefetch) {
      transcript = await prefetch.promise
      log(
        `turno ${turnId}: stt ${since('stt')}ms (adiantado ${since(`prefetch:${prefetch.id}`)}ms)` +
          ` → ${JSON.stringify(transcript)}`
      )
    } else {
      transcript = await stt.transcribe(wav, config.language, config.stt.prompt, signal)
      log(`turno ${turnId}: stt ${since('stt')}ms → ${JSON.stringify(transcript)}`)
    }
    if (signal.aborted) return

    if (!transcript.trim()) {
      // O VAD disparou com ruído. Voltar ao início sem incomodar o utilizador.
      log(`turno ${turnId}: transcrição vazia, ignorado`)
      this.setState('idle')
      return
    }
    await this.respondTo(transcript, turnId, signal)
  }

  /**
   * Gera e diz a resposta a um texto já transcrito.
   *
   * Separado do `runTurn` porque uma ativação por voz pode trazer a pergunta
   * agarrada — "Jarvis, que horas são?" — e nessa altura o áudio já foi
   * transcrito uma vez. Transcrevê-lo outra vez era pagar duas vezes o mesmo.
   */
  private async respondTo(transcript: string, turnId: number, signal: AbortSignal): Promise<void> {
    const config = loadConfig()
    const tts = createTtsProvider(config)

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

      mark(`tts:${position}`)
      const audio = await tts.synthesize(sentence, signal)
      log(
        `turno ${turnId}: tts frase ${position} ${since(`tts:${position}`)}ms ` +
          `${audio.length}b ${JSON.stringify(sentence.slice(0, 40))}`
      )
      spoken++
      if (signal.aborted) return

      if (!started) {
        started = true
        this.setState('speaking')
      }
      this.emittedAudio = true
      this.emit({ type: 'audio', index: position, turnId, data: audio, text: sentence })
    }

    mark('llm')
    for await (const delta of streamGenerate({
      apiKey: config.gemini.apiKey,
      model: config.gemini.model,
      systemPrompt: SYSTEM_PROMPT,
      history: this.history.slice(-HISTORY_TURNS),
      thinking: config.gemini.thinking,
      signal
    })) {
      if (!reply) log(`turno ${turnId}: llm primeiro delta ${since('llm')}ms`)
      reply += delta
      for (const sentence of chunker.push(delta)) pending.push(speak(sentence))
    }

    const tail = chunker.flush()
    if (tail) pending.push(speak(tail))

    await Promise.all(pending)
    if (signal.aborted) return

    this.history.push({ role: 'model', parts: [{ text: reply }] })
    // Só quando não houve voz. Com áudio, a legenda é montada frase a frase à
    // medida que cada uma toca — mandar aqui o texto completo era uma corrida
    // contra a reprodução, e a resposta saía com frases repetidas.
    if (!this.emittedAudio) this.emit({ type: 'reply-done', text: reply })
    this.emit({ type: 'audio-done', turnId })
    log(`turno ${turnId}: concluído em ${since('turno')}ms`)
  }

  private fail(error: unknown): void {
    const message = error instanceof Error ? error.message : String(error)
    logError(message)
    if (error instanceof Error && error.stack) logError(error.stack)
    this.setState('error')
    this.emit({ type: 'error', message, fatal: false })

    const speech = speechFor(error)
    if (speech) void this.speakError(speech)
  }

  /**
   * Diz o erro em voz alta.
   *
   * Não é o mesmo caminho que uma resposta normal: usa um turno próprio, para
   * não se misturar com o que estava a ser dito, e não entra no histórico da
   * conversa. Se o TTS for justamente o que está avariado, fica só o texto na
   * HUD — não há nada a fazer quanto a isso.
   */
  private async speakError(speech: string): Promise<void> {
    // Repetir o mesmo aviso a cada tentativa seria mais irritante do que útil.
    if (this.lastSpokenError === speech && Date.now() - this.lastSpokenErrorAt < 60_000) return

    const tts = createTtsProvider(loadConfig())
    if (!tts) return

    this.lastSpokenError = speech
    this.lastSpokenErrorAt = Date.now()

    try {
      const audio = await tts.synthesize(speech, AbortSignal.timeout(15_000))
      log(`erro dito em voz alta: ${JSON.stringify(speech)}`)
      const turnId = ++this.turnId
      this.setState('speaking')
      this.emittedAudio = true
      this.emit({ type: 'audio', index: 0, turnId, data: audio, text: speech })
      this.emit({ type: 'audio-done', turnId })
    } catch (error) {
      logError('não consegui dizer o erro em voz alta:', error)
    }
  }

  private setState(state: OrbState): void {
    if (this.state === state) return
    this.state = state
    this.emit({ type: 'state', state })
  }

}

import type { OrbState } from '../../shared/orb.js'
import type { AudioConfig, ConfigStatus, PipelineEvent } from '../../shared/pipeline.js'
import { loadConfig } from '../config.js'
import { sttPromptFor, systemPromptFor } from '../prompts.js'
import { appsInstaladas, executar, ferramentasPara } from '../actions/index.js'
import { aTocar } from '../actions/spotify.js'
import { streamGenerate, type GeminiTurn } from '../services/gemini.js'
import { createSttProvider, isWhisperInstalled } from '../services/stt.js'
import { createTtsProvider } from '../services/tts.js'
import { SpokenError, speechFor } from '../errors.js'
import { log, logError, mark, since } from '../log.js'
import { isCaptureMode } from '../devCapture.js'
import { isSelfTestMode } from '../devSelfTest.js'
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
      minSpeechMs: vad.minSpeechMs
    }
  }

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

    const promise = stt.transcribe(wav, config.language, sttPromptFor(config.language), abort.signal)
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

    // A faixa a tocar não depende da transcrição, por isso é pedida já e só
    // esperada na altura de montar o prompt: o osascript (~50 ms) corre durante
    // o STT em vez de somar a ele. Com o Spotify fechado devolve null e não
    // aparece no prompt.
    // Idem para a lista de apps: vai nas declarações das ferramentas, e ler o
    // disco não depende do que foi dito. Em cache por um minuto.
    const apps = appsInstaladas().catch(() => [] as string[])

    const musica = aTocar().catch((error: unknown) => {
      // Uma falha aqui é quase sempre a permissão de Automação por conceder.
      // Não é motivo para deitar o turno abaixo — perde-se o contexto da música.
      logError('não consegui ler o Spotify:', error)
      return null
    })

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
      transcript = await stt.transcribe(wav, config.language, sttPromptFor(config.language), signal)
      log(`turno ${turnId}: stt ${since('stt')}ms → ${JSON.stringify(transcript)}`)
    }
    if (signal.aborted) return

    if (!transcript.trim()) {
      // O VAD disparou com ruído. Voltar ao início sem incomodar o utilizador.
      log(`turno ${turnId}: transcrição vazia, ignorado`)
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
    for await (const evento of streamGenerate({
      apiKey: config.gemini.apiKey,
      model: config.gemini.model,
      // Construído a cada turno: leva a data, a hora e o que está a tocar.
      systemPrompt: systemPromptFor(config.language, new Date(), await musica),
      history: this.history.slice(-HISTORY_TURNS),
      thinking: config.gemini.thinking,
      tools: ferramentasPara(await apps),
      signal
    })) {
      if (!reply) log(`turno ${turnId}: llm primeiro delta ${since('llm')}ms`)

      // Uma chamada de ferramenta traz consigo o que dizer, no campo `resposta`.
      // Executamos primeiro e falamos depois — dizer "já está" antes de estar
      // seria mentira em qualquer caso em que a ação falhasse.
      let delta: string
      if (evento.tipo === 'chamada') {
        const dito = await this.agir(turnId, evento.nome, evento.args)
        // Um pedido pode trazer duas ferramentas ("abre o X e fecha o Y"), e
        // cada uma traz a sua confirmação. Sem o espaço colavam-se numa palavra.
        delta = reply && !/\s$/.test(reply) ? ` ${dito}` : dito
      } else {
        delta = evento.texto
      }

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

  /**
   * Executa uma ferramenta e devolve o que dizer em voz alta.
   *
   * O histórico fica com a confirmação falada como se fosse uma resposta normal,
   * em vez do par `functionCall`/`functionResponse` que a API prevê. É
   * deliberado: o que importa aos turnos seguintes é o que foi dito — é isso que
   * a regra de não repetir "senhor" lê — e assim evita-se a segunda ida à rede.
   */
  private async agir(
    turnId: number,
    nome: string,
    args: Record<string, unknown>
  ): Promise<string> {
    mark(`acao:${turnId}`)
    const { fala } = await executar(nome, args)
    log(`turno ${turnId}: ação ${nome} em ${since(`acao:${turnId}`)}ms`)
    return fala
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

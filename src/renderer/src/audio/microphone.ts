import { MicVAD } from '@ricky0123/vad-web'
// O bundler é que resolve estes dois: o onnxruntime faz `import()` dinâmico do
// glue .mjs, e o dev server do Vite recusa-se a servir módulos a partir de
// `public/`. Com `?url` os ficheiros passam a assets normais, o que funciona
// tanto em dev como no build.
import ortWasmUrl from '../vendor/ort/ort-wasm-simd-threaded.wasm?url'
import ortMjsUrl from '../vendor/ort/ort-wasm-simd-threaded.mjs?url'
import { UTTERANCE_SAMPLE_RATE, type AudioConfig } from '../../../shared/pipeline.js'
import { encodeWav } from './wav.js'

/**
 * O modelo Silero e o AudioWorklet, servidos pela própria app (ver
 * `scripts/copy-vad-assets.mjs`). Ao contrário do WASM, estes são carregados
 * por `fetch` e `audioWorklet.addModule`, que funcionam a partir de `public/`.
 * Os defaults do pacote apontam para um CDN, que a CSP da HUD bloqueia.
 */
const ASSET_BASE = '/vad/'

/** O modelo v5 processa blocos de 512 amostras — 32 ms a 16 kHz. */
const FRAME_SAMPLES = 512
const FRAME_MS = (FRAME_SAMPLES / UTTERANCE_SAMPLE_RATE) * 1000

/**
 * Áudio guardado antes do início da fala, para não cortar a primeira sílaba.
 *
 * Era 250 ms, e não chegava: o Silero precisa de vários frames de probabilidade
 * a subir antes de declarar fala, e esses frames **já são fala** — saem do
 * mesmo buffer. Medido em 13 utterances reais, o silêncio que sobrava à frente
 * nunca passou de 190 ms e em 4 delas era zero, ou seja o início da palavra
 * tinha sido comido.
 *
 * É essa a causa dos erros que pareciam ser do modelo. Cortar 120 ms ao início
 * de gravações que transcreviam bem reproduz os erros exatos que se viam:
 * "ótimo" passa a "Atimo.", e "Olá Jarvis tudo bem" passa a "Lá já ar viu-se
 * tudo bem". Não é o Whisper a ouvir mal — é a primeira sílaba nunca lhe chegar.
 *
 * 600 ms dão 18 frames de folga. Não custa latência: o `audio_ctx` já está no
 * mínimo (512) para tudo abaixo de ~9 s, por isso mais meio segundo de áudio
 * não muda o tempo de transcrição.
 */
const PRE_SPEECH_PAD_MS = 600
const PRE_ROLL_FRAMES = Math.ceil(PRE_SPEECH_PAD_MS / FRAME_MS)

/** Fala mínima antes de valer a pena adiantar a transcrição. */
const MIN_PREFETCH_MS = 300

/** Teto de segurança para o buffer, caso o VAD nunca feche a frase. */
const MAX_UTTERANCE_MS = 60_000

export interface MicrophoneHandlers {
  onSpeechStart: () => void
  /**
   * O silêncio começou, mas o VAD ainda não o confirmou. É a janela em que a
   * transcrição pode correr de graça — se a fala retomar, `onPrefetchDiscard`
   * vem a seguir.
   */
  onPrefetch: (id: number, wav: Uint8Array) => void
  onPrefetchDiscard: () => void
  /** WAV PCM 16-bit mono a 16 kHz, pronto a enviar ao main. */
  onUtterance: (wav: Uint8Array, prefetchId: number | null) => void
  /** Fala demasiado curta para ser considerada — um estalido, uma porta. */
  onMisfire: () => void
}

export interface Microphone {
  readonly analyser: AnalyserNode
  /** Deixa de escutar sem largar o dispositivo. */
  pause: () => void
  resume: () => void
  /** Aplica config nova sem reabrir o microfone (ligar a gravação, por exemplo). */
  setConfig: (next: AudioConfig) => void
  destroy: () => void
}

function concat(frames: Float32Array[]): Float32Array {
  let length = 0
  for (const frame of frames) length += frame.length

  const out = new Float32Array(length)
  let offset = 0
  for (const frame of frames) {
    out.set(frame, offset)
    offset += frame.length
  }
  return out
}

export async function startMicrophone(
  handlers: MicrophoneHandlers,
  initial: AudioConfig
): Promise<Microphone> {
  // Lida a cada frame, para alterações na tray valerem sem reabrir o microfone.
  let config = initial

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      // O cancelamento de eco é o que impede a resposta do Jarvis de disparar
      // o barge-in contra si própria.
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1
    }
  })

  // Grafo próprio para o orb. O MicVAD tem o seu AudioContext interno e não
  // expõe nenhum nó, por isso ligamos um segundo ao mesmo stream.
  const context = new AudioContext()
  const analyser = context.createAnalyser()
  analyser.fftSize = 2048
  analyser.smoothingTimeConstant = 0.6
  context.createMediaStreamSource(stream).connect(analyser)

  // --- captura paralela ---
  // O vad-web só entrega o áudio no fim da frase, mas para adiantar a
  // transcrição precisamos dele antes disso. Acumulamos os mesmos frames por
  // nossa conta, com pre-roll para não cortar a primeira sílaba.
  const preRoll: Float32Array[] = []
  let captured: Float32Array[] = []
  let capturing = false
  let prefetchId: number | null = null
  let nextPrefetchId = 1

  const maxFrames = Math.ceil(MAX_UTTERANCE_MS / FRAME_MS)
  const minPrefetchFrames = Math.ceil(MIN_PREFETCH_MS / FRAME_MS)

  const vad = await MicVAD.new({
    // O ciclo de vida do stream é nosso, não do VAD: pausar não pode largar o
    // dispositivo, senão o macOS reabre o microfone (e o indicador) a cada turno.
    getStream: async () => stream,
    pauseStream: async () => {},
    resumeStream: async () => stream,

    baseAssetPath: ASSET_BASE,
    // O `onnxWASMBasePath` está tipado como prefixo mas é atribuído tal e qual
    // a `ort.env.wasm.wasmPaths`, que também aceita overrides por ficheiro —
    // que é o que precisamos, porque as URLs do Vite levam hash e não partilham
    // um prefixo comum.
    onnxWASMBasePath: { wasm: ortWasmUrl, mjs: ortMjsUrl } as unknown as string,
    // Um só thread evita depender de SharedArrayBuffer (que exige headers de
    // cross-origin isolation). O Silero é minúsculo; não se perde nada.
    ortConfig: (ort) => {
      ort.env.wasm.numThreads = 1
    },
    model: 'v5',
    startOnLoad: false,

    redemptionMs: config.redemptionMs,
    minSpeechMs: config.minSpeechMs,
    preSpeechPadMs: PRE_SPEECH_PAD_MS,
    positiveSpeechThreshold: config.positiveThreshold,
    negativeSpeechThreshold: config.negativeThreshold,

    onFrameProcessed: ({ isSpeech }, frame) => {
      if (!capturing) {
        preRoll.push(frame)
        if (preRoll.length > PRE_ROLL_FRAMES) preRoll.shift()
        return
      }

      if (captured.length < maxFrames) captured.push(frame)
      if (!config.prefetchStt) return

      if (isSpeech < config.negativeThreshold) {
        // Primeiro frame de silêncio: a partir daqui o VAD vai contar
        // `redemptionMs` antes de decidir. Aproveitamos essa espera.
        if (prefetchId === null && captured.length >= minPrefetchFrames) {
          prefetchId = nextPrefetchId++
          handlers.onPrefetch(prefetchId, encodeWav(concat(captured), UTTERANCE_SAMPLE_RATE))
        }
      } else if (prefetchId !== null) {
        // Afinal era uma pausa. O que estava a ser transcrito já não serve.
        prefetchId = null
        handlers.onPrefetchDiscard()
      }
    },

    onSpeechStart: () => {
      capturing = true
      captured = preRoll.slice()
      prefetchId = null
      handlers.onSpeechStart()
    },

    onVADMisfire: () => {
      capturing = false
      captured = []
      if (prefetchId !== null) {
        prefetchId = null
        handlers.onPrefetchDiscard()
      }
      handlers.onMisfire()
    },

    onSpeechEnd: (audio: Float32Array) => {
      capturing = false
      captured = []
      const id = prefetchId
      prefetchId = null
      handlers.onUtterance(encodeWav(audio, UTTERANCE_SAMPLE_RATE), id)
    }
  })

  await vad.start()

  return {
    analyser,
    pause: () => void vad.pause(),
    resume: () => void vad.start(),
    setConfig: (next) => {
      config = next
      vad.setOptions({
        redemptionMs: next.redemptionMs,
        minSpeechMs: next.minSpeechMs,
        positiveSpeechThreshold: next.positiveThreshold,
        negativeSpeechThreshold: next.negativeThreshold
      })
    },
    destroy: () => {
      void vad.destroy()
      void context.close()
      for (const track of stream.getTracks()) track.stop()
    }
  }
}

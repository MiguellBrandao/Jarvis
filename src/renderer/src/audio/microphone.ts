import { MicVAD } from '@ricky0123/vad-web'
// O bundler é que resolve estes dois: o onnxruntime faz `import()` dinâmico do
// glue .mjs, e o dev server do Vite recusa-se a servir módulos a partir de
// `public/`. Com `?url` os ficheiros passam a assets normais, o que funciona
// tanto em dev como no build.
import ortWasmUrl from '../vendor/ort/ort-wasm-simd-threaded.wasm?url'
import ortMjsUrl from '../vendor/ort/ort-wasm-simd-threaded.mjs?url'
import {
  UTTERANCE_SAMPLE_RATE,
  type AudioConfig,
  type RecordingMeta
} from '../../../shared/pipeline.js'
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

/** Áudio guardado antes do início da fala, para não cortar a primeira sílaba. */
const PRE_SPEECH_PAD_MS = 250
const PRE_ROLL_FRAMES = Math.ceil(PRE_SPEECH_PAD_MS / FRAME_MS)

/** Fala mínima antes de valer a pena adiantar a transcrição. */
const MIN_PREFETCH_MS = 300

/** Atividade mais curta do que isto não vale a pena guardar — é um estalido. */
const MIN_ACTIVITY_MS = 200

/**
 * Margem sobre o `redemptionMs` antes de fechar a janela de atividade. Garante
 * que o VAD já decidiu quando decidimos se houve near-miss — senão marcávamos
 * como "não reconhecida" fala que o VAD ia aceitar um instante depois.
 */
const ACTIVITY_CLOSE_MARGIN_MS = 250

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
  /**
   * Áudio que vale a pena guardar em disco (só quando a gravação está ligada).
   * `near-miss` é o caso valioso: houve som parecido com fala que o VAD nunca
   * reconheceu — é o "não me ouviu" visto de dentro.
   */
  onRecording: (wav: Uint8Array, meta: RecordingMeta) => void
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
  // O vad-web só entrega o áudio no fim da frase, e nunca o entrega quando
  // decide que não houve fala nenhuma. Como precisamos dele nos dois casos
  // (adiantar a transcrição, e perceber o que ficou por reconhecer),
  // acumulamos os mesmos frames por nossa conta.
  const preRoll: Float32Array[] = []
  let activity: Float32Array[] = []
  let tracking = false
  let maxProb = 0
  let silentFrames = 0
  /** O VAD reconheceu fala dentro desta janela de atividade? */
  let vadAccepted = false
  let prefetchId: number | null = null
  let nextPrefetchId = 1

  const maxFrames = Math.ceil(MAX_UTTERANCE_MS / FRAME_MS)
  const minPrefetchFrames = Math.ceil(MIN_PREFETCH_MS / FRAME_MS)
  const minActivityFrames = Math.ceil(MIN_ACTIVITY_MS / FRAME_MS)
  let closeFrames = Math.ceil((config.redemptionMs + ACTIVITY_CLOSE_MARGIN_MS) / FRAME_MS)

  const resetTracking = (): void => {
    tracking = false
    activity = []
    preRoll.length = 0
    maxProb = 0
    silentFrames = 0
    vadAccepted = false
  }

  const emitRecording = (kind: RecordingMeta['kind']): void => {
    if (!config.record || activity.length < minActivityFrames) return
    handlers.onRecording(encodeWav(concat(activity), UTTERANCE_SAMPLE_RATE), {
      kind,
      durationMs: Math.round(activity.length * FRAME_MS),
      maxSpeechProb: maxProb
    })
  }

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
      // --- fora de uma janela de atividade ---
      if (!tracking) {
        preRoll.push(frame)
        if (preRoll.length > PRE_ROLL_FRAMES) preRoll.shift()

        // O limiar aqui é mais baixo do que o do VAD de propósito: queremos
        // apanhar também o som que ele vai acabar por rejeitar.
        if (isSpeech >= config.nearMissThreshold) {
          tracking = true
          activity = preRoll.slice()
          maxProb = isSpeech
          silentFrames = 0
          vadAccepted = false
        }
        return
      }

      // --- dentro de uma janela de atividade ---
      if (activity.length < maxFrames) activity.push(frame)
      if (isSpeech > maxProb) maxProb = isSpeech

      if (isSpeech < config.nearMissThreshold) {
        silentFrames++
        if (silentFrames >= closeFrames) {
          // Se o VAD nunca aceitou isto como fala, é o caso que interessa
          // guardar: houve som, e não aconteceu nada.
          if (!vadAccepted) emitRecording('near-miss')
          resetTracking()
          return
        }
      } else {
        silentFrames = 0
      }

      if (!vadAccepted || !config.prefetchStt) return

      if (isSpeech < config.negativeThreshold) {
        // Primeiro frame de silêncio: a partir daqui o VAD vai contar
        // `redemptionMs` antes de decidir. Aproveitamos essa espera.
        if (prefetchId === null && activity.length >= minPrefetchFrames) {
          prefetchId = nextPrefetchId++
          handlers.onPrefetch(prefetchId, encodeWav(concat(activity), UTTERANCE_SAMPLE_RATE))
        }
      } else if (prefetchId !== null) {
        // Afinal era uma pausa. O que estava a ser transcrito já não serve.
        prefetchId = null
        handlers.onPrefetchDiscard()
      }
    },

    onSpeechStart: () => {
      vadAccepted = true
      prefetchId = null
      handlers.onSpeechStart()
    },

    onVADMisfire: () => {
      emitRecording('misfire')
      if (prefetchId !== null) {
        prefetchId = null
        handlers.onPrefetchDiscard()
      }
      resetTracking()
      handlers.onMisfire()
    },

    onSpeechEnd: (audio: Float32Array) => {
      const id = prefetchId
      resetTracking()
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
      closeFrames = Math.ceil((next.redemptionMs + ACTIVITY_CLOSE_MARGIN_MS) / FRAME_MS)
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

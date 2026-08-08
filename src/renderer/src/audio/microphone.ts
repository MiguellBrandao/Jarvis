import { MicVAD } from '@ricky0123/vad-web'
// O bundler é que resolve estes dois: o onnxruntime faz `import()` dinâmico do
// glue .mjs, e o dev server do Vite recusa-se a servir módulos a partir de
// `public/`. Com `?url` os ficheiros passam a assets normais, o que funciona
// tanto em dev como no build.
import ortWasmUrl from '../vendor/ort/ort-wasm-simd-threaded.wasm?url'
import ortMjsUrl from '../vendor/ort/ort-wasm-simd-threaded.mjs?url'
import { UTTERANCE_SAMPLE_RATE } from '../../../shared/pipeline.js'
import { encodeWav } from './wav.js'

/**
 * O modelo Silero e o AudioWorklet, servidos pela própria app (ver
 * `scripts/copy-vad-assets.mjs`). Ao contrário do WASM, estes são carregados
 * por `fetch` e `audioWorklet.addModule`, que funcionam a partir de `public/`.
 * Os defaults do pacote apontam para um CDN, que a CSP da HUD bloqueia.
 */
const ASSET_BASE = '/vad/'

/**
 * Silêncio necessário para fechar o utterance. É o maior custo fixo de latência
 * de todo o pipeline: baixar torna o Jarvis mais rápido a responder e mais
 * propenso a cortar quem faz pausas a pensar.
 */
const REDEMPTION_MS = 380

export interface MicrophoneHandlers {
  onSpeechStart: () => void
  /** WAV PCM 16-bit mono a 16 kHz, pronto a enviar ao main. */
  onUtterance: (wav: Uint8Array) => void
  /** Fala demasiado curta para ser considerada — um estalido, uma porta. */
  onMisfire: () => void
}

export interface Microphone {
  readonly analyser: AnalyserNode
  /** Deixa de escutar sem largar o dispositivo. */
  pause: () => void
  resume: () => void
  destroy: () => void
}

export async function startMicrophone(handlers: MicrophoneHandlers): Promise<Microphone> {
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

    redemptionMs: REDEMPTION_MS,
    minSpeechMs: 160,
    preSpeechPadMs: 250,
    positiveSpeechThreshold: 0.55,
    negativeSpeechThreshold: 0.4,

    onSpeechStart: handlers.onSpeechStart,
    onVADMisfire: handlers.onMisfire,
    onSpeechEnd: (audio: Float32Array) => {
      handlers.onUtterance(encodeWav(audio, UTTERANCE_SAMPLE_RATE))
    }
  })

  await vad.start()

  return {
    analyser,
    pause: () => void vad.pause(),
    resume: () => void vad.start(),
    destroy: () => {
      void vad.destroy()
      void context.close()
      for (const track of stream.getTracks()) track.stop()
    }
  }
}

import type { OrbState } from './orb.js'

/** Áudio do utterance entregue ao main: WAV PCM 16-bit mono. */
export const UTTERANCE_SAMPLE_RATE = 16_000

/** Formato em que o TTS devolve áudio ao renderer. */
export const TTS_AUDIO_MIME = 'audio/mpeg'

/**
 * Eventos do orquestrador (main → renderer).
 *
 * O renderer não sabe nada sobre STT, LLM ou TTS: recebe estado, texto e bytes
 * de áudio. Toda a rede e todos os segredos ficam do lado do main.
 */
export type PipelineEvent =
  | { type: 'state'; state: OrbState }
  /** O que o utilizador disse, já transcrito. */
  | { type: 'transcript'; text: string }
  /**
   * Resposta completa em texto. **Só é emitida quando o turno não produziu
   * áudio** — sem TTS, é a única forma de ver o que ele respondeu. Havendo voz,
   * a legenda vem frase a frase com os eventos `audio`.
   */
  | { type: 'reply-done'; text: string }
  /**
   * Áudio de uma frase, com o texto que lhe corresponde. `index` mantém a ordem
   * de reprodução mesmo que as sínteses terminem fora de ordem.
   *
   * O texto viaja com o áudio de propósito: a legenda só deve aparecer quando
   * a frase começa mesmo a ser dita, não quando o modelo a escreveu.
   */
  | { type: 'audio'; index: number; turnId: number; data: Uint8Array; text: string }
  /** Não há mais áudio a caminho para este turno. */
  | { type: 'audio-done'; turnId: number }
  /** Cancelar tudo o que estiver na fila (barge-in ou erro). */
  | { type: 'abort'; turnId: number }
  | { type: 'error'; message: string; fatal: boolean }

/** Definições do microfone que o renderer precisa de conhecer. */
export interface AudioConfig {
  /**
   * Falso nos modos de captura e de self-test, que injetam áudio por conta
   * própria. Com o microfone vivo, o som da sala e a própria resposta do Jarvis
   * entravam pelo pipeline e produziam turnos fantasma no meio das medições.
   */
  micEnabled: boolean
  redemptionMs: number
  prefetchStt: boolean
  positiveThreshold: number
  negativeThreshold: number
  minSpeechMs: number
  /**
   * Continuar a ouvir com o orb escondido, à espera da palavra de ativação.
   * O áudio vai por um canal próprio e nunca chega ao Gemini nem ao TTS.
   */
  wakeEnabled: boolean
}

/** Estado da configuração, para o renderer poder avisar o que falta. */
export interface ConfigStatus {
  hasGeminiKey: boolean
  hasFishKey: boolean
  hasFishVoice: boolean
  sttProvider: 'whisper.cpp' | 'gemini' | 'nenhum'
  geminiModel: string
  /** Descrição legível do que falta configurar, ou null se estiver tudo pronto. */
  missing: string | null
}

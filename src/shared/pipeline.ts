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
  /** Pedaço de texto da resposta, à medida que o LLM o vai gerando. */
  | { type: 'reply-delta'; text: string }
  /** Resposta completa — o texto acima já foi todo entregue. */
  | { type: 'reply-done'; text: string }
  /**
   * Áudio de uma frase. `index` mantém a ordem de reprodução mesmo que as
   * sínteses terminem fora de ordem.
   */
  | { type: 'audio'; index: number; turnId: number; data: Uint8Array }
  /** Não há mais áudio a caminho para este turno. */
  | { type: 'audio-done'; turnId: number }
  /** Cancelar tudo o que estiver na fila (barge-in ou erro). */
  | { type: 'abort'; turnId: number }
  | { type: 'error'; message: string; fatal: boolean }

/** Definições do microfone que o renderer precisa de conhecer. */
export interface AudioConfig {
  redemptionMs: number
  prefetchStt: boolean
  /** Guardar áudio em disco para afinar o VAD e o STT contra casos reais. */
  record: boolean
  nearMissThreshold: number
  positiveThreshold: number
  negativeThreshold: number
  minSpeechMs: number
}

/**
 * Porque é que um bocado de áudio foi guardado.
 *
 * `near-miss` é o caso mais valioso: houve som com alguma probabilidade de ser
 * fala, mas o VAD nunca a reconheceu — é o "não me ouviu" visto de dentro.
 */
export type RecordingKind = 'utterance' | 'misfire' | 'near-miss'

export interface RecordingMeta {
  kind: RecordingKind
  durationMs: number
  maxSpeechProb: number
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

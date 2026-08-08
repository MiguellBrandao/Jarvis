/**
 * Quanto da janela do encoder do Whisper vale a pena processar.
 *
 * Sem dependências de propósito: o runner de testes do Node faz type stripping
 * e não resolve imports com extensão `.js`, por isso a lógica testável vive
 * separada da gestão do processo.
 */

/** O encoder trabalha sobre 30 s (1500 frames), mesmo para uma frase de um segundo. */
const FRAMES_PER_SECOND = 1500 / 30
const MAX_AUDIO_CTX = 1500

/**
 * Piso verificado no M4, quatro frases curtas em pt-PT comparadas contra 768,
 * 1024 e a janela completa: três transcreveram exatamente igual em todos os
 * valores, e a quarta saiu mal em todos — incluindo com a janela completa.
 * Numa delas o contexto completo é que errou. A 512 é ~3× mais rápido
 * (~950 ms → ~330 ms), sem custo de qualidade observável.
 */
const MIN_AUDIO_CTX = 512

/**
 * Margem sobre a duração real. Generosa de propósito: encurtar a janela demais
 * não degrada suavemente. Medido, 12 s de áudio com 512 frames fez o modelo
 * entrar em ciclos de repetição ("por... por... por...") *e* demorar 5789 ms,
 * contra 833 ms e transcrição correta com 1024.
 */
const HEADROOM = 1.4
const FLOOR_FRAMES = 160

/** Duração de um WAV nosso: 44 bytes de cabeçalho, 16-bit mono a 16 kHz. */
export function wavSeconds(wav: Uint8Array): number {
  return Math.max(0, (wav.length - 44) / 2 / 16_000)
}

export function audioContextFor(seconds: number): number {
  const needed = Math.ceil(seconds * FRAMES_PER_SECOND * HEADROOM) + FLOOR_FRAMES
  return Math.min(MAX_AUDIO_CTX, Math.max(MIN_AUDIO_CTX, needed))
}

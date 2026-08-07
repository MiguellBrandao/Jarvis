/**
 * Estados do orb — partilhados entre main e renderer.
 * O orb é a UI toda: tem de comunicar o estado do pipeline sem texto.
 */
export const ORB_STATES = ['idle', 'listening', 'thinking', 'speaking', 'error'] as const

export type OrbState = (typeof ORB_STATES)[number]

/** Índice numérico enviado ao shader como uniform `uState`. */
export const ORB_STATE_INDEX: Record<OrbState, number> = {
  idle: 0,
  listening: 1,
  thinking: 2,
  speaking: 3,
  error: 4
}

export const ORB_STATE_LABEL: Record<OrbState, string> = {
  idle: 'Em espera',
  listening: 'A ouvir',
  thinking: 'A pensar',
  speaking: 'A responder',
  error: 'Erro'
}

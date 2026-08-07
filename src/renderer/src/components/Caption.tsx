import type { OrbState } from '../../../shared/orb.js'

/**
 * A "pill" por baixo do orb: transcrição do utilizador e resposta do Jarvis.
 * Na fase 0 mostra texto de exemplo por estado — serve para avaliar a
 * legibilidade por cima de fundos claros e escuros.
 */
const PLACEHOLDER: Record<OrbState, { role?: 'user' | 'jarvis'; text: string } | null> = {
  idle: null,
  listening: { role: 'user', text: 'a ouvir…' },
  thinking: { role: 'user', text: 'que tempo faz amanhã em Lisboa?' },
  speaking: { role: 'jarvis', text: 'Amanhã em Lisboa: 24 graus e céu limpo.' },
  error: { role: 'jarvis', text: 'Não consegui ligar-me. Verifica a rede.' }
}

export function Caption({ state }: { state: OrbState }): React.JSX.Element | null {
  const caption = PLACEHOLDER[state]
  if (!caption) return null

  return (
    <div className={`caption caption--${caption.role ?? 'jarvis'}`} key={state}>
      {caption.text}
    </div>
  )
}

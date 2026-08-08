import type { OrbState } from '../../../shared/orb.js'

interface CaptionProps {
  state: OrbState
  transcript: string
  reply: string
}

/**
 * A "pill" por baixo do orb. Mostra o que o utilizador disse enquanto o Jarvis
 * pensa, e a resposta à medida que ela é gerada.
 */
export function Caption({ state, transcript, reply }: CaptionProps): React.JSX.Element | null {
  if (state === 'listening') {
    return <div className="caption caption--user">a ouvir…</div>
  }

  // Durante a fala mostramos a resposta; a pensar, mostramos o que foi ouvido.
  const text = state === 'speaking' || reply ? reply : transcript
  if (!text) return null

  return (
    <div className={`caption caption--${reply ? 'jarvis' : 'user'}`}>{text}</div>
  )
}

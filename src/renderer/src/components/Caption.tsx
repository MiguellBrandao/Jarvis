import type { OrbState } from '../../../shared/orb.js'

interface CaptionProps {
  state: OrbState
  transcript: string
  reply: string
}

/**
 * Legenda por baixo do orb: o que disseste, e o que ele está a dizer.
 *
 * As duas linhas coexistem de propósito — ver a transcrição ao lado da resposta
 * é a única forma de perceber se ele respondeu mal por não ter percebido a
 * pergunta ou por ter percebido e respondido mal.
 *
 * A resposta é montada frase a frase pela fila de reprodução, no instante em
 * que cada uma começa a ser dita.
 */
export function Caption({ state, transcript, reply }: CaptionProps): React.JSX.Element | null {
  if (state === 'listening') {
    return (
      <div className="caption">
        <p className="caption__line caption__line--user caption__line--pending">a ouvir…</p>
      </div>
    )
  }

  if (!transcript && !reply) return null

  return (
    <div className="caption">
      {transcript && <p className="caption__line caption__line--user">{transcript}</p>}
      {reply && <p className="caption__line caption__line--jarvis">{reply}</p>}
    </div>
  )
}

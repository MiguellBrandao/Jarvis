import type { ConfigStatus } from '../../../shared/pipeline.js'

interface SetupNoticeProps {
  status: ConfigStatus | null
  error: string | null
  micReady: boolean
}

/**
 * Aviso do que falta para o pipeline funcionar. Sem isto, uma chave em falta
 * manifestar-se-ia como um orb que não faz nada — o pior modo de falha possível
 * numa interface sem texto.
 */
export function SetupNotice({
  status,
  error,
  micReady
}: SetupNoticeProps): React.JSX.Element | null {
  const problem = error ?? status?.missing ?? (micReady ? null : 'A ligar o microfone…')
  if (!problem) return null

  const actionable = Boolean(status?.missing) && !error

  return (
    <div className="notice" data-interactive>
      <p className="notice__text">{problem}</p>
      {actionable && (
        <button className="notice__action" onClick={() => void window.jarvis.openConfig()}>
          Abrir config.json
        </button>
      )}
      {status && !status.missing && (
        <p className="notice__meta">
          STT: {status.sttProvider} · {status.geminiModel}
        </p>
      )}
    </div>
  )
}

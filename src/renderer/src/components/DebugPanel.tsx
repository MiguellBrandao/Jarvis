import { useState } from 'react'
import { ORB_STATE_LABEL, ORB_STATES, type OrbState } from '../../../shared/orb.js'

interface DebugPanelProps {
  state: OrbState
  onState: (state: OrbState) => void
  /** null = usar a simulação; número = valor forçado pelo slider. */
  manualAmplitude: number | null
  onManualAmplitude: (value: number | null) => void
}

/**
 * Controlos da fase 0. Enquanto não há pipeline de áudio, é isto que permite
 * ver e afinar cada estado do orb. Sai quando a fase 1 entrar.
 */
export function DebugPanel({
  state,
  onState,
  manualAmplitude,
  onManualAmplitude
}: DebugPanelProps): React.JSX.Element {
  const [open, setOpen] = useState(true)

  if (!open) {
    return (
      <div className="debug debug--collapsed" data-interactive>
        <button className="debug__toggle" onClick={() => setOpen(true)}>
          debug
        </button>
      </div>
    )
  }

  return (
    <div className="debug" data-interactive>
      <div className="debug__row debug__row--header">
        <span className="debug__title">Fase 0 · debug</span>
        <button className="debug__toggle" onClick={() => setOpen(false)}>
          esconder
        </button>
      </div>

      <div className="debug__states">
        {ORB_STATES.map((s) => (
          <button
            key={s}
            className={`debug__state${s === state ? ' is-active' : ''}`}
            onClick={() => onState(s)}
          >
            {ORB_STATE_LABEL[s]}
          </button>
        ))}
      </div>

      <div className="debug__row">
        <label className="debug__label" htmlFor="amp">
          amplitude
        </label>
        <input
          id="amp"
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={manualAmplitude ?? 0}
          disabled={manualAmplitude === null}
          onChange={(e) => onManualAmplitude(Number(e.target.value))}
        />
        <button
          className={`debug__toggle${manualAmplitude === null ? ' is-active' : ''}`}
          onClick={() => onManualAmplitude(manualAmplitude === null ? 0.5 : null)}
        >
          {manualAmplitude === null ? 'auto' : 'manual'}
        </button>
      </div>

      <p className="debug__hint">
        <kbd>⌥</kbd>
        <kbd>Space</kbd> mostra/esconde · <kbd>Esc</kbd> fecha · o resto vive na menu bar
      </p>
    </div>
  )
}

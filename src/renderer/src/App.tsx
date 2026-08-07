import { useEffect, useMemo, useState } from 'react'
import type { OrbState } from '../../shared/orb.js'
import { SimulatedLevelSource } from './audio/levels.js'
import { Caption } from './components/Caption.js'
import { DebugPanel } from './components/DebugPanel.js'
import { useInteractiveZones } from './hooks/useInteractiveZones.js'
import { OrbCanvas } from './orb/OrbCanvas.js'

export function App(): React.JSX.Element {
  const [state, setState] = useState<OrbState>('idle')
  const [manualAmplitude, setManualAmplitude] = useState<number | null>(null)

  const levels = useMemo(() => new SimulatedLevelSource(), [])
  levels.manual = manualAmplitude

  useInteractiveZones()

  // Estado vindo do main: atalho global, menu da tray e, na fase 1, o pipeline.
  useEffect(() => window.jarvis.onState(setState), [])

  return (
    <div className="app">
      <div className="orb-wrap">
        <OrbCanvas state={state} levels={levels} />
        {/*
          Hit-test do orb: o canvas tem pointer-events none, por isso é este
          círculo que decide onde a janela deixa de ser click-through.
          É também o handle para arrastar a HUD.
        */}
        <div className="orb-hit" data-interactive />
      </div>

      <Caption state={state} />

      <DebugPanel
        state={state}
        onState={(next) => {
          setState(next)
          window.jarvis.setState(next)
        }}
        manualAmplitude={manualAmplitude}
        onManualAmplitude={setManualAmplitude}
      />
    </div>
  )
}

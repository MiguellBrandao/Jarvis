import { useEffect } from 'react'
import { Caption } from './components/Caption.js'
import { SetupNotice } from './components/SetupNotice.js'
import { useInteractiveZones } from './hooks/useInteractiveZones.js'
import { useJarvis } from './hooks/useJarvis.js'
import { OrbCanvas } from './orb/OrbCanvas.js'

export function App(): React.JSX.Element {
  const jarvis = useJarvis()

  useInteractiveZones()

  // O orb só aparece quando é invocado, e nessa altura já queremos o microfone
  // aberto. `start()` é idempotente.
  useEffect(() => {
    jarvis.start()
  }, [jarvis.start])

  return (
    <div className="app">
      <div className="orb-wrap">
        <OrbCanvas state={jarvis.state} levels={jarvis.levels} />
        {/*
          Hit-test do orb: o canvas tem pointer-events none, por isso é este
          círculo que decide onde a janela deixa de ser click-through.
          É também o handle para arrastar a HUD.
        */}
        <div className="orb-hit" data-interactive onClick={jarvis.start} />
      </div>

      <Caption
        state={jarvis.state}
        transcript={jarvis.conversation.transcript}
        reply={jarvis.conversation.reply}
      />

      <SetupNotice status={jarvis.status} error={jarvis.error} micReady={jarvis.micReady} />
    </div>
  )
}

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
      {/*
        Nada aqui é interativo: a HUD inteira deixa passar os cliques para a
        app por baixo, exceto o aviso de configuração. Um orb de 400 px no meio
        do ecrã a engolir cliques era pior do que a comodidade de o arrastar.
      */}
      <div className="orb-wrap">
        <OrbCanvas state={jarvis.state} levels={jarvis.levels} />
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

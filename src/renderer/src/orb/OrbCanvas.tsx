import { useEffect, useMemo } from 'react'
import { Canvas, useThree } from '@react-three/fiber'
import type { OrbState } from '../../../shared/orb.js'
import type { LevelSource } from '../audio/levels.js'
import { Orb } from './Orb.js'
import { ORB_THEME } from './theme.js'

/** fps em repouso. Compositar WebGL transparente a 60 fps para sempre come bateria. */
const IDLE_FPS = 30

/** Em `frameloop="demand"` nada é renderizado sem um `invalidate()`. */
function IdleTicker(): null {
  const invalidate = useThree((s) => s.invalidate)

  useEffect(() => {
    const id = setInterval(invalidate, 1000 / IDLE_FPS)
    return () => clearInterval(id)
  }, [invalidate])

  return null
}

interface OrbCanvasProps {
  state: OrbState
  levels: LevelSource
}

export function OrbCanvas({ state, levels }: OrbCanvasProps): React.JSX.Element {
  const idle = state === 'idle' || state === 'error'
  const theme = ORB_THEME[state]

  // O halo é um radial-gradient em CSS em vez de bloom no EffectComposer:
  // o pós-processamento com fundo transparente é frágil (tende a devolver um
  // retângulo preto), e isto custa praticamente nada.
  const glowStyle = useMemo(
    () => ({
      background: `radial-gradient(circle at 50% 50%,
        rgba(${theme.glow}, ${theme.glowStrength}) 0%,
        rgba(${theme.glow}, ${theme.glowStrength * 0.32}) 30%,
        rgba(${theme.glow}, 0) 62%)`
    }),
    [theme]
  )

  // O halo e o canvas são irmãos de propósito. Aninhado, o halo herdava o
  // tamanho do canvas e deixava de haver brilho à volta da esfera.
  return (
    <>
      <div className="orb-glow" style={glowStyle} />
      <div className="orb-stage">
        <Canvas
          className="orb-canvas"
          frameloop={idle ? 'demand' : 'always'}
          dpr={[1, 2]}
          camera={{ position: [0, 0, 3.05], fov: 45 }}
          gl={{ alpha: true, antialias: true, powerPreference: 'low-power' }}
          onCreated={({ gl }) => gl.setClearAlpha(0)}
      >
          {idle && <IdleTicker />}
          <Orb state={state} levels={levels} />
        </Canvas>
      </div>
    </>
  )
}

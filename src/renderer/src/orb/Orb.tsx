import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { Color, MathUtils, type Mesh } from 'three'
import type { OrbState } from '../../../shared/orb.js'
import type { LevelSource } from '../audio/levels.js'
import { orbFragmentShader, orbVertexShader } from './shaders.js'
import { ORB_THEME } from './theme.js'

/**
 * Subdivisões do icosaedro. Cada vértice faz 3 amostras de ruído (a própria e
 * duas tangentes, para recalcular a normal), cada uma com 3 oitavas — por isso
 * o custo cresce depressa. 20 dá ~26k vértices, mais que suficiente para um orb
 * de ~300 px e confortável no GPU de um M4.
 */
const DETAIL = 20

/** Velocidade de convergência das transições entre estados (maior = mais rápido). */
const SHAPE_LAMBDA = 3.5
const COLOR_LAMBDA = 3.0
/** A amplitude sobe depressa e desce devagar — sem isto o orb tremia. */
const AMP_ATTACK_LAMBDA = 26
const AMP_RELEASE_LAMBDA = 9

interface OrbProps {
  state: OrbState
  levels: LevelSource
}

export function Orb({ state, levels }: OrbProps): React.JSX.Element {
  const mesh = useRef<Mesh>(null)

  // Fase acumulada do ruído (ver comentário no vertex shader) e tempo total.
  const clock = useRef({ noisePhase: 0, elapsed: 0 })

  const uniforms = useMemo(() => {
    const theme = ORB_THEME.idle
    return {
      uTime: { value: 0 },
      uAmplitude: { value: 0 },
      uBands: { value: [0, 0, 0] as [number, number, number] },
      uNoiseScale: { value: theme.noiseScale },
      uDisplace: { value: theme.displace },
      uSpike: { value: theme.spike },
      uTurbulence: { value: theme.turbulence },
      uColorA: { value: new Color(theme.colorA) },
      uColorB: { value: new Color(theme.colorB) },
      uColorRim: { value: new Color(theme.colorRim) },
      uFresnelPower: { value: theme.fresnelPower },
      uRimStrength: { value: theme.rimStrength },
      uOpacity: { value: theme.opacity }
    }
  }, [])

  // Alvos reutilizados para não alocar uma Color por frame.
  const targets = useMemo(
    () => ({ a: new Color(), b: new Color(), rim: new Color() }),
    []
  )

  // Valores que são interpolados mas não vivem em uniforms.
  const motion = useRef({ rotation: 0, scale: ORB_THEME.idle.scale, noiseSpeed: 0 })

  useFrame((_, rawDelta) => {
    // Um frame perdido (janela escondida, GC) não pode dar um salto no tempo.
    const dt = Math.min(rawDelta, 1 / 20)
    const theme = ORB_THEME[state]
    const u = uniforms
    const m = motion.current

    clock.current.elapsed += dt
    m.noiseSpeed = MathUtils.damp(m.noiseSpeed, theme.noiseSpeed, SHAPE_LAMBDA, dt)
    clock.current.noisePhase += dt * m.noiseSpeed
    u.uTime.value = clock.current.noisePhase

    // --- níveis de áudio ---
    const { amplitude, bands } = levels.sample(state, clock.current.elapsed)
    const ampLambda = amplitude > u.uAmplitude.value ? AMP_ATTACK_LAMBDA : AMP_RELEASE_LAMBDA
    u.uAmplitude.value = MathUtils.damp(u.uAmplitude.value, amplitude, ampLambda, dt)
    for (let i = 0; i < 3; i++) {
      const lambda = bands[i] > u.uBands.value[i] ? AMP_ATTACK_LAMBDA : AMP_RELEASE_LAMBDA
      u.uBands.value[i] = MathUtils.damp(u.uBands.value[i], bands[i], lambda, dt)
    }

    // --- forma ---
    u.uNoiseScale.value = MathUtils.damp(u.uNoiseScale.value, theme.noiseScale, SHAPE_LAMBDA, dt)
    u.uDisplace.value = MathUtils.damp(u.uDisplace.value, theme.displace, SHAPE_LAMBDA, dt)
    u.uSpike.value = MathUtils.damp(u.uSpike.value, theme.spike, SHAPE_LAMBDA, dt)
    u.uTurbulence.value = MathUtils.damp(u.uTurbulence.value, theme.turbulence, SHAPE_LAMBDA, dt)

    // --- cor ---
    const t = 1 - Math.exp(-COLOR_LAMBDA * dt) // equivalente a damp, para Color.lerp
    u.uColorA.value.lerp(targets.a.set(theme.colorA), t)
    u.uColorB.value.lerp(targets.b.set(theme.colorB), t)
    u.uColorRim.value.lerp(targets.rim.set(theme.colorRim), t)
    u.uFresnelPower.value = MathUtils.damp(u.uFresnelPower.value, theme.fresnelPower, COLOR_LAMBDA, dt)
    u.uRimStrength.value = MathUtils.damp(u.uRimStrength.value, theme.rimStrength, COLOR_LAMBDA, dt)
    u.uOpacity.value = MathUtils.damp(u.uOpacity.value, theme.opacity, COLOR_LAMBDA, dt)

    // --- movimento ---
    if (!mesh.current) return
    m.rotation += dt * theme.rotationSpeed
    mesh.current.rotation.y = m.rotation
    mesh.current.rotation.x = Math.sin(m.rotation * 0.4) * 0.15

    const breathe = 1 + theme.breathe * Math.sin(clock.current.elapsed * theme.breatheRate * Math.PI * 2)
    const target = theme.scale * breathe * (1 + u.uAmplitude.value * 0.06)
    m.scale = MathUtils.damp(m.scale, target, 12, dt)
    mesh.current.scale.setScalar(m.scale)
  })

  return (
    <mesh ref={mesh}>
      <icosahedronGeometry args={[1, DETAIL]} />
      <shaderMaterial
        vertexShader={orbVertexShader}
        fragmentShader={orbFragmentShader}
        uniforms={uniforms}
        transparent
        depthWrite={false}
      />
    </mesh>
  )
}

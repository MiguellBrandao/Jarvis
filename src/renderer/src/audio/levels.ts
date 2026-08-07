import type { OrbState } from '../../../shared/orb.js'

export interface AudioLevels {
  /** RMS normalizado, 0..1. */
  amplitude: number
  /** Energia por banda: graves, médios, agudos. Cada uma 0..1. */
  bands: [number, number, number]
}

/**
 * Fonte de níveis para o orb.
 *
 * Na fase 1 entra aqui uma implementação suportada por um `AnalyserNode` —
 * o mesmo nó serve o microfone (estado `listening`) e a reprodução do TTS
 * (estado `speaking`), que é o que permite um só shader reagir aos dois.
 */
export interface LevelSource {
  sample(state: OrbState, timeSeconds: number): AudioLevels
}

const SILENT: AudioLevels = { amplitude: 0, bands: [0, 0, 0] }

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x)

const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = clamp01((x - edge0) / (edge1 - edge0))
  return t * t * (3 - 2 * t)
}

function bandsFrom(amplitude: number, t: number): [number, number, number] {
  return [
    clamp01(amplitude * (0.75 + 0.25 * Math.sin(t * 2.3))),
    clamp01(amplitude * (0.6 + 0.4 * Math.sin(t * 5.1 + 1.0))),
    // Os agudos sobem mais depressa e caem mais depressa — é o que dá o efeito
    // de picos nas consoantes.
    clamp01(Math.pow(amplitude, 1.7) * (0.35 + 0.65 * Math.abs(Math.sin(t * 9.4 + 0.3))))
  ]
}

/**
 * Fonte sintética para a fase 0: ainda não há áudio, mas o orb precisa de se
 * mexer de forma plausível para se poder avaliar o visual. Aproxima envelopes
 * de fala — sílabas rápidas dentro de frases separadas por pausas.
 */
export class SimulatedLevelSource implements LevelSource {
  /** Se definido, ignora a simulação e usa este valor (slider de debug). */
  manual: number | null = null

  sample(state: OrbState, t: number): AudioLevels {
    if (this.manual !== null) {
      const amplitude = clamp01(this.manual)
      return { amplitude, bands: bandsFrom(amplitude, t) }
    }

    let amplitude: number

    if (state === 'speaking') {
      const syllable = Math.pow(Math.abs(Math.sin(t * Math.PI * 4.6)), 1.4)
      const phrase = smoothstep(0, 0.55, Math.sin(t * 0.55) + 0.35)
      const jitter = 0.7 + 0.3 * Math.sin(t * 11.3 + 2.1)
      amplitude = syllable * phrase * jitter
    } else if (state === 'listening') {
      // A voz do utilizador: mais irregular e um pouco mais baixa.
      const syllable = Math.pow(Math.abs(Math.sin(t * Math.PI * 3.4 + 0.7)), 1.8)
      const phrase = smoothstep(0, 0.5, Math.sin(t * 0.42 + 1.9) + 0.15)
      const jitter = 0.65 + 0.35 * Math.sin(t * 7.7)
      amplitude = 0.78 * syllable * phrase * jitter
    } else {
      return SILENT
    }

    amplitude = clamp01(amplitude)
    return { amplitude, bands: bandsFrom(amplitude, t) }
  }
}

import type { OrbState } from '../../../shared/orb.js'
import { SimulatedLevelSource, type AudioLevels, type LevelSource } from './levels.js'

const SILENT: AudioLevels = { amplitude: 0, bands: [0, 0, 0] }

/** Fronteiras das bandas em Hz: graves | médios | agudos. */
const BAND_EDGES = [250, 2000]

/**
 * Ganho aplicado ao RMS antes de saturar. A fala normal fica por volta de
 * 0.05–0.15 de RMS, o que sem isto quase não mexia o orb.
 */
const GAIN = 6

/**
 * Níveis reais, lidos de um `AnalyserNode`.
 *
 * O microfone e a reprodução do TTS registam analisadores diferentes aqui, e o
 * estado do orb decide qual é lido. É isto que faz o mesmo shader reagir tanto
 * à voz do utilizador como à resposta do Jarvis.
 */
export class AnalyserLevelSource implements LevelSource {
  /**
   * Substitui os níveis reais por envelopes sintéticos. Serve o utilitário de
   * captura (`JARVIS_CAPTURE_DIR`), que precisa do orb em movimento sem haver
   * microfone nem resposta a tocar.
   */
  simulate = false

  private mic: AnalyserNode | null = null
  private playback: AnalyserNode | null = null
  private readonly simulated = new SimulatedLevelSource()

  private readonly time = new Float32Array(2048)
  private readonly freq = new Uint8Array(1024)

  setMic(node: AnalyserNode | null): void {
    this.mic = node
  }

  setPlayback(node: AnalyserNode | null): void {
    this.playback = node
  }

  sample(state: OrbState, timeSeconds: number): AudioLevels {
    if (this.simulate) return this.simulated.sample(state, timeSeconds)

    const node =
      state === 'listening' ? this.mic : state === 'speaking' ? this.playback : null
    if (!node) return SILENT

    const timeData = this.time.subarray(0, node.fftSize)
    node.getFloatTimeDomainData(timeData);

    let sum = 0
    for (let i = 0; i < timeData.length; i++) sum += timeData[i]! * timeData[i]!
    const amplitude = Math.min(1, Math.sqrt(sum / timeData.length) * GAIN)

    return { amplitude, bands: this.readBands(node, amplitude) }
  }

  private readBands(node: AnalyserNode, amplitude: number): [number, number, number] {
    const bins = node.frequencyBinCount
    const freqData = this.freq.subarray(0, bins)
    node.getByteFrequencyData(freqData)

    // Hz por bin = (sampleRate / 2) / bins
    const hzPerBin = node.context.sampleRate / 2 / bins
    const cuts = BAND_EDGES.map((hz) => Math.min(bins, Math.round(hz / hzPerBin)))

    const mean = (from: number, to: number): number => {
      if (to <= from) return 0
      let total = 0
      for (let i = from; i < to; i++) total += freqData[i]!
      return total / (to - from) / 255
    }

    return [
      mean(0, cuts[0]!),
      mean(cuts[0]!, cuts[1]!),
      // Os agudos são fracos em energia mas é onde vivem as consoantes; sem
      // este reforço os picos que dão vida ao orb não apareciam.
      Math.min(1, mean(cuts[1]!, bins) * 1.6 * (0.4 + amplitude))
    ]
  }
}

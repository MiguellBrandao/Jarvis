/**
 * Fila de reprodução das frases sintetizadas.
 *
 * O TTS devolve as frases fora de ordem — a frase 2 pode ficar pronta antes da
 * 1, porque as sínteses correm em paralelo. A fila reordena por índice e só
 * toca a frase N depois da N-1, para a resposta não sair baralhada.
 */
export class PlaybackQueue {
  private readonly context: AudioContext
  readonly analyser: AnalyserNode

  private readonly ready = new Map<number, { buffer: AudioBuffer; text: string }>()
  private next = 0
  private playing: AudioBufferSourceNode | null = null
  private turnId = -1
  /** O main já disse que não vem mais áudio para este turno. */
  private complete = false

  /**
   * @param onSentence chamado no instante em que uma frase começa a ser dita —
   *   é assim que a legenda fica em sincronia com a voz em vez de aparecer
   *   quando o modelo escreveu o texto.
   */
  constructor(
    private readonly onSentence: (text: string) => void,
    private readonly onDrained: () => void
  ) {
    this.context = new AudioContext()
    this.analyser = this.context.createAnalyser()
    this.analyser.fftSize = 2048
    this.analyser.smoothingTimeConstant = 0.75
    this.analyser.connect(this.context.destination)
  }

  /** O AudioContext arranca suspenso até haver um gesto do utilizador. */
  async resume(): Promise<void> {
    if (this.context.state === 'suspended') await this.context.resume()
  }

  async enqueue(turnId: number, index: number, mp3: Uint8Array, text: string): Promise<void> {
    if (turnId !== this.turnId) {
      // Turno novo: descarta o que sobrou do anterior.
      this.reset()
      this.turnId = turnId
    }

    // `decodeAudioData` fica com o ArrayBuffer, por isso copiamos — o
    // Uint8Array veio do IPC e pode estar numa view partilhada.
    const bytes = mp3.slice().buffer as ArrayBuffer
    const buffer = await this.context.decodeAudioData(bytes)

    this.ready.set(index, { buffer, text })
    this.pump()
  }

  markComplete(turnId: number): void {
    if (turnId !== this.turnId) return
    this.complete = true
    this.checkDrained()
  }

  /** Corta tudo imediatamente — barge-in ou erro. */
  reset(): void {
    this.playing?.stop()
    this.playing = null
    this.ready.clear()
    this.next = 0
    this.complete = false
  }

  private pump(): void {
    if (this.playing) return

    const entry = this.ready.get(this.next)
    if (!entry) return

    this.ready.delete(this.next)
    this.next++

    const source = this.context.createBufferSource()
    source.buffer = entry.buffer
    source.connect(this.analyser)
    source.onended = () => {
      if (this.playing !== source) return
      this.playing = null
      this.pump()
      this.checkDrained()
    }

    this.playing = source
    source.start()
    this.onSentence(entry.text)
  }

  private checkDrained(): void {
    if (this.complete && !this.playing && this.ready.size === 0) {
      this.complete = false
      this.onDrained()
    }
  }
}

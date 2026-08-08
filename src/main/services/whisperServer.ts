import { spawn, type ChildProcess } from 'node:child_process'
import { createServer } from 'node:net'
import { connect } from 'node:net'
import { log, logError } from '../log.js'
import { audioContextFor, wavSeconds } from './audioWindow.js'

/**
 * Servidor persistente do whisper.cpp.
 *
 * O `whisper-cli` recarrega o modelo de 1,6 GB a cada invocação, o que medido
 * no M4 custava ~1,8 s por frase — quase toda em carregamento, não em
 * inferência. Com o modelo já em memória a mesma transcrição desce para ~0,9 s.
 *
 * O processo arranca à primeira transcrição (não no arranque da app, para não
 * pagar 1,6 GB de RAM a quem nunca fale) e vive até a app sair.
 */

/** Tempo máximo à espera que o servidor aceite ligações. */
const STARTUP_TIMEOUT_MS = 60_000

let instance: WhisperServer | null = null

export function getWhisperServer(binary: string, model: string): WhisperServer {
  instance ??= new WhisperServer(binary, model)
  return instance
}

/** Termina o servidor, se estiver a correr. Ligar ao `will-quit` da app. */
export function stopWhisperServer(): void {
  instance?.stop()
  instance = null
}

/** Pede ao SO uma porta livre. */
async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      const port = typeof address === 'object' && address ? address.port : 0
      probe.close(() => (port ? resolve(port) : reject(new Error('sem portas livres'))))
    })
  })
}

/** Espera que a porta aceite ligações — é o único sinal fiável de "pronto". */
async function waitForPort(port: number, deadline: number): Promise<void> {
  for (;;) {
    const ok = await new Promise<boolean>((resolve) => {
      const socket = connect({ port, host: '127.0.0.1' })
      socket.once('connect', () => {
        socket.destroy()
        resolve(true)
      })
      socket.once('error', () => {
        socket.destroy()
        resolve(false)
      })
    })

    if (ok) return
    if (Date.now() > deadline) throw new Error('o whisper-server não arrancou a tempo')
    await new Promise((r) => setTimeout(r, 200))
  }
}

class WhisperServer {
  private child: ChildProcess | null = null
  private starting: Promise<number> | null = null

  private readonly binary: string
  private readonly model: string

  // Campos explícitos em vez de parameter properties: o runner de testes do
  // Node faz type stripping e não suporta essa sintaxe.
  constructor(binary: string, model: string) {
    this.binary = binary
    this.model = model
  }

  private async start(): Promise<number> {
    const port = await freePort()

    const child = spawn(
      this.binary,
      [
        '-m', this.model,
        '--host', '127.0.0.1',
        '--port', String(port),
        // O whisper-server não aceita --no-prints (só o whisper-cli aceita);
        // passá-lo fazia o processo sair de imediato com "unknown argument".
        '-nt'
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    )

    this.child = child

    // O whisper escreve o banner de arranque para stderr, por isso isto não é
    // canal de erro — mas tem de ser lido. Sem isto, um argumento inválido
    // matava o servidor em silêncio e a única pista era um timeout de 60 s.
    child.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString().trim()
      if (text) log(`whisper-server: ${text.split('\n').at(-1)}`)
    })

    child.on('exit', (code, signal) => {
      // Um servidor que morre tem de invalidar o arranque, senão a próxima
      // transcrição ficava a falar para uma porta fechada.
      if (this.child === child) {
        this.child = null
        this.starting = null
      }
      if (code !== 0 && signal !== 'SIGTERM') {
        logError(`whisper-server saiu com code=${code} signal=${signal}`)
      }
    })

    const started = Date.now()
    const died = new Promise<never>((_, reject) => {
      child.once('exit', (code) =>
        reject(new Error(`o whisper-server saiu durante o arranque (code=${code})`))
      )
    })

    await Promise.race([waitForPort(port, started + STARTUP_TIMEOUT_MS), died])

    log(`whisper-server pronto na porta ${port} em ${Date.now() - started}ms`)
    return port
  }

  private ensure(): Promise<number> {
    this.starting ??= this.start().catch((error: unknown) => {
      this.starting = null
      this.child?.kill()
      this.child = null
      throw error
    })
    return this.starting
  }

  /** Arranca o servidor sem transcrever nada. */
  async warmup(): Promise<void> {
    await this.ensure()
  }

  async transcribe(
    wav: Uint8Array,
    language: string,
    prompt: string,
    signal: AbortSignal
  ): Promise<string> {
    const port = await this.ensure()

    const form = new FormData()
    // A cópia garante um ArrayBuffer simples por baixo: o Uint8Array que vem do
    // IPC pode ser uma view sobre um buffer partilhado, que o Blob não aceita.
    form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'utterance.wav')
    form.append('response_format', 'text')
    form.append('language', language)
    form.append('temperature', '0')
    form.append('audio_ctx', String(audioContextFor(wavSeconds(wav))))
    if (prompt) form.append('prompt', prompt)

    const response = await fetch(`http://127.0.0.1:${port}/inference`, {
      method: 'POST',
      body: form,
      signal
    })

    if (!response.ok) {
      throw new Error(`whisper-server devolveu ${response.status}: ${await response.text()}`)
    }

    return (await response.text()).trim()
  }

  stop(): void {
    this.child?.kill('SIGTERM')
    this.child = null
    this.starting = null
  }
}

export type { WhisperServer }

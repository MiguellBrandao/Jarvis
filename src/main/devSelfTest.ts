import { readFileSync } from 'node:fs'
import { app, type BrowserWindow } from 'electron'
import type { PipelineEvent } from '../shared/pipeline.js'
import { loadConfig } from './config.js'
import type { Orchestrator } from './pipeline/orchestrator.js'
import { log, logError } from './log.js'

/**
 * `JARVIS_SELFTEST_WAKE=1` injeta o WAV pelo canal da ativação por voz, com o
 * orb escondido, em vez do caminho normal. Serve para verificar que a palavra é
 * reconhecida e que o comando agarrado a ela é respondido.
 */
const WAKE = process.env['JARVIS_SELFTEST_WAKE'] === '1'

/**
 * Corre o pipeline inteiro a partir de um WAV, sem microfone.
 *
 *   JARVIS_SELFTEST=/tmp/pergunta.wav npm run dev
 *
 * O WAV é injetado no renderer e enviado por `window.jarvis.sendUtterance`, ou
 * seja, atravessa o contextBridge e o IPC tal como um utterance a sério. Testar
 * chamando o orquestrador diretamente saltaria justamente a fronteira onde as
 * mensagens se perdem em silêncio.
 *
 * Gera um WAV compatível com:
 *   say -o /tmp/pergunta.wav --data-format=LEI16@16000 "que horas são?"
 */
const TIMEOUT_MS = 90_000

/**
 * Quantas vezes repetir o turno. A primeira inclui o arranque do whisper-server
 * (~800 ms) e o handshake TLS; só a partir da segunda se vê a latência real do
 * dia-a-dia.
 *
 *   JARVIS_SELFTEST_RUNS=3 JARVIS_SELFTEST=/tmp/x.wav npm run dev
 */
const RUNS = Number(process.env['JARVIS_SELFTEST_RUNS'] ?? 1) || 1

export function isSelfTestMode(): boolean {
  return Boolean(process.env['JARVIS_SELFTEST'])
}

export function isolateSelfTestInstance(): void {
  app.setPath('userData', app.getPath('userData') + '-selftest')
}

let finish: ((ok: boolean) => void) | null = null

/**
 * Encaminha os eventos do orquestrador para o self-test decidir quando parar.
 *
 * Qualquer erro é falha, mesmo os que produzem áudio: um aviso dito em voz alta
 * também emite `audio-done`, e sem isto um turno que rebentou passava por bom.
 */
export function observeSelfTest(event: PipelineEvent): void {
  if (!finish) return
  if (event.type === 'error') finish(false)
  else if (event.type === 'audio-done') finish(true)
}

export async function runSelfTest(
  win: BrowserWindow,
  orchestrator: Orchestrator
): Promise<void> {
  const path = process.env['JARVIS_SELFTEST']!

  let wav: Buffer
  try {
    wav = readFileSync(path)
  } catch (error) {
    logError(`self-test: não consegui ler ${path}:`, error)
    app.exit(1)
    return
  }

  log(
    `self-test: ${wav.length} bytes de ${path}, ${RUNS} volta(s), ` +
      `redemption ${loadConfig().vad.redemptionMs}ms, prefetch ${loadConfig().vad.prefetchStt}`
  )

  const { vad } = loadConfig()

  // Na app a sério, o modelo carrega enquanto a pessoa decide o que dizer.
  // Sem esperar aqui, a primeira volta media o carregamento em vez do pipeline.
  await orchestrator.warmup()

  // Reproduz a sequência real: o silêncio começa, a transcrição arranca, e só
  // `redemptionMs` depois é que o VAD confirma o fim da frase. Sem isto o
  // self-test media um caminho que já não é o que a app percorre.
  const send = `
    (async () => {
      const binary = atob(${JSON.stringify(wav.toString('base64'))})
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)

      if (${WAKE ? 'true' : 'false'}) {
        window.jarvis.sendWakeUtterance(bytes)
        return
      }

      const prefetch = ${vad.prefetchStt ? 'true' : 'false'}
      let id = null
      if (prefetch) {
        id = Date.now() % 100000
        window.jarvis.prefetchStt(id, bytes)
        await new Promise((r) => setTimeout(r, ${vad.redemptionMs}))
      }
      window.jarvis.sendUtterance(bytes, id)
    })()
  `

  let ok = true

  for (let run = 1; run <= RUNS && ok; run++) {
    const done = new Promise<boolean>((resolve) => {
      finish = resolve
      setTimeout(() => resolve(false), TIMEOUT_MS)
    })

    await win.webContents.executeJavaScript(send)
    ok = await done
    finish = null

    if (ok) {
      // O `audio-done` diz que o main entregou os bytes, não que a reprodução
      // começou — a descodificação ainda leva uns milissegundos.
      await new Promise((r) => setTimeout(r, 600))

      // A legenda é montada pela fila de reprodução, no instante em que cada
      // frase começa a ser dita. Lê-la do DOM prova esse caminho — o texto só
      // lá está se o áudio chegou mesmo a tocar.
      const caption = await win.webContents.executeJavaScript(
        `[...document.querySelectorAll('.caption__line')].map((n) => n.textContent).join(' | ')`
      )
      log(`legenda: ${JSON.stringify(caption)}`)
    }

    // Deixa a reprodução acabar antes do turno seguinte, senão o barge-in
    // cancelava o turno anterior e as medições ficavam sem sentido.
    if (ok && run < RUNS) await new Promise((r) => setTimeout(r, 1500))
  }

  log(ok ? 'self-test: pipeline completo ✓' : 'self-test: FALHOU (ver acima) ✗')

  // Em caso de erro, o Jarvis ainda está a sintetizar o aviso falado; sair já
  // cortava-o a meio e escondia se ele chegou sequer a ser dito.
  setTimeout(() => app.exit(ok ? 0 : 1), ok ? 250 : 3000)
}

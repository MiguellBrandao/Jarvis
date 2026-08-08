import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, type BrowserWindow } from 'electron'
import { ORB_STATES } from '../shared/orb.js'

/**
 * Utilitário de dev para afinar o orb sem ter de olhar para o ecrã.
 *
 *   JARVIS_CAPTURE_DIR=/tmp/orb npm run dev
 *
 * Percorre os cinco estados, fotografa cada um sobre fundo escuro e sobre fundo
 * claro (a HUD flutua sobre conteúdo arbitrário, por isso tem de se ler nos
 * dois), grava os PNGs e sai.
 */
const BACKDROPS = { dark: '#101014', light: '#e9e9f0' } as const

/** Tempo para as transições de estado convergirem antes de fotografar. */
const SETTLE_MS = 1300

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export function isCaptureMode(): boolean {
  return Boolean(process.env['JARVIS_CAPTURE_DIR'])
}

/**
 * Isola a instância de captura da que o utilizador possa ter aberta: userData
 * próprio e sem participar no single-instance lock. Sem isto, uma captura
 * lançada com o Jarvis já aberto saía em silêncio com código 0 — que parece
 * sucesso e não produz imagem nenhuma.
 *
 * Tem de correr antes do `app.whenReady()`.
 */
export function isolateCaptureInstance(): void {
  app.setPath('userData', join(app.getPath('temp'), 'jarvis-capture'))
}

export async function runCapture(win: BrowserWindow): Promise<void> {
  const dir = process.env['JARVIS_CAPTURE_DIR']!
  mkdirSync(dir, { recursive: true })

  // Sem microfone nem resposta a tocar os níveis seriam zero e o orb ficava
  // parado; a simulação devolve envelopes de fala plausíveis.
  await win.webContents.executeJavaScript('window.__jarvisSimulate?.(true)')

  for (const state of ORB_STATES) {
    win.webContents.send('orb:state', state)
    await sleep(SETTLE_MS)

    for (const [name, color] of Object.entries(BACKDROPS)) {
      // O fundo real é transparente; pintamo-lo só para a fotografia.
      await win.webContents.executeJavaScript(
        `document.body.style.background = ${JSON.stringify(color)}`
      )
      await sleep(150)

      const image = await win.webContents.capturePage()
      writeFileSync(join(dir, `${state}-${name}.png`), image.toPNG())
    }
  }

  await win.webContents.executeJavaScript(
    "document.body.style.background = 'transparent'; window.__jarvisSimulate?.(false)"
  )
  console.log(`[jarvis] capturas em ${dir}`)
  app.quit()
}

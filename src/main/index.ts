import { app, globalShortcut, ipcMain, shell } from 'electron'
import { electronApp, is, optimizer } from '@electron-toolkit/utils'
import { ORB_STATES, type OrbState } from '../shared/orb.js'
import { ensureConfigFile, getConfigPath, loadConfig, updateConfig } from './config.js'
import { Orchestrator } from './pipeline/orchestrator.js'
import {
  createOrbWindow,
  getWindow,
  hideOrb,
  setInteractive,
  setOrbState,
  showOrb
} from './window.js'
import { HOTKEY, registerShortcuts, syncEscapeWithWindow, unregisterShortcuts } from './shortcuts.js'
import { createTray, refreshTrayMenu } from './tray.js'
import { isCaptureMode, isolateCaptureInstance, runCapture } from './devCapture.js'
import { asBytes, logError } from './log.js'
import { record, setLimitHandler } from './recorder.js'
import type { RecordingMeta } from '../shared/pipeline.js'
import { stopWhisperServer } from './services/whisperServer.js'
import {
  isSelfTestMode,
  isolateSelfTestInstance,
  observeSelfTest,
  runSelfTest
} from './devSelfTest.js'

// Só uma instância — um segundo arranque limita-se a mostrar o orb existente.
// `app.quit()` é assíncrono e não interrompe este módulo, por isso o resto tem
// de ficar mesmo dentro do else: caso contrário a segunda instância ainda
// chegava a criar janela e tray antes de sair.
if (isCaptureMode()) {
  // A captura corre em paralelo com uma instância normal, sem lhe tocar.
  isolateCaptureInstance()
  main()
} else if (isSelfTestMode()) {
  isolateSelfTestInstance()
  main()
} else if (!app.requestSingleInstanceLock()) {
  app.exit(0)
} else {
  main()
}

function main(): void {
  app.on('second-instance', () => setOrbState('idle'))

  // Uma app de menu bar não sai quando a janela fecha.
  app.on('window-all-closed', () => {})
  app.on('will-quit', () => {
    unregisterShortcuts()
    stopWhisperServer()
  })

  app.whenReady().then(() => {
    electronApp.setAppUserModelId('com.miguelbrandao.jarvis')

    // App só de menu bar: sem ícone no Dock e sem entrada no ⌘Tab.
    // (Em produção o `LSUIElement` do Info.plist faz o mesmo desde o arranque.)
    if (process.platform === 'darwin') app.dock?.hide()

    app.on('browser-window-created', (_, window) => {
      optimizer.watchWindowShortcuts(window)
    })

    ensureConfigFile()

    const win = createOrbWindow()

    if (is.dev) {
      win.webContents.on('console-message', (event) => {
        console.log(`[renderer:${event.level}] ${event.message}`)
      })
    }

    // O estado do pipeline viaja dentro do próprio evento; o canal `orb:state`
    // fica reservado ao estado que vem da janela (atalho, tray, captura).
    const orchestrator = new Orchestrator((event) => {
      observeSelfTest(event)
      if (win.isDestroyed()) return
      win.webContents.send('pipeline:event', event)
    })

    const tray = createTray({
      clearHistory: () => orchestrator.clearHistory(),
      audioConfigChanged: () => {
        if (!win.isDestroyed()) {
          win.webContents.send('pipeline:audio-config-changed', orchestrator.audioConfig())
        }
      }
    })
    registerShortcuts({
      onVisibilityChange: (visible) => {
        // Esconder o orb a meio de uma resposta cala o Jarvis.
        if (!visible) orchestrator.cancel()
        refreshTrayMenu()
      }
    })
    setLimitHandler(() => {
      updateConfig({ debug: { recordUtterances: false } })
      refreshTrayMenu()
      if (!win.isDestroyed()) {
        win.webContents.send('pipeline:audio-config-changed', orchestrator.audioConfig())
      }
    })

    registerIpc(orchestrator)

    if (is.dev) {
      const status = orchestrator.status()
      console.log(
        `[jarvis] tray=${!tray.isDestroyed()} atalho=${globalShortcut.isRegistered(HOTKEY)} (${HOTKEY})`
      )
      // Só a presença das chaves, nunca o valor.
      console.log(
        `[jarvis] gemini=${status.hasGeminiKey ? 'ok' : 'em falta'} (${status.geminiModel})` +
          ` fish=${status.hasFishKey ? 'ok' : 'em falta'}` +
          ` voz=${status.hasFishVoice ? 'ok' : 'default'}` +
          ` stt=${status.sttProvider}`
      )
      const { vad } = loadConfig()
      console.log(
        `[jarvis] vad: limiar ${vad.positiveThreshold}/${vad.negativeThreshold},` +
          ` min ${vad.minSpeechMs}ms, redemption ${vad.redemptionMs}ms`
      )

      // Em dev abrimos logo o orb — poupa carregar no atalho a cada reload.
      win.webContents.once('did-finish-load', () => {
        showOrb('idle')
        refreshTrayMenu()
        if (isCaptureMode()) void runCapture(win)
        else if (isSelfTestMode()) void runSelfTest(win, orchestrator)
      })
    }
  })
}

function registerIpc(orchestrator: Orchestrator): void {
  /**
   * Click-through: o renderer avisa quando o rato entra/sai de uma zona
   * marcada com [data-interactive]. Sem isto, o quadrado inteiro da janela
   * apanhava os cliques destinados à app por baixo.
   */
  ipcMain.on('orb:set-interactive', (_event, interactive: unknown) => {
    setInteractive(interactive === true)
  })

  ipcMain.on('orb:hide', () => {
    orchestrator.cancel()
    hideOrb()
    syncEscapeWithWindow()
    refreshTrayMenu()
  })

  ipcMain.on('orb:set-state', (_event, state: unknown) => {
    if (typeof state === 'string' && (ORB_STATES as readonly string[]).includes(state)) {
      setOrbState(state as OrbState)
    }
  })

  ipcMain.handle('orb:is-visible', () => getWindow()?.isVisible() ?? false)

  ipcMain.on('pipeline:utterance', (_event, payload: unknown, prefetchId: unknown) => {
    const wav = asBytes(payload)
    if (!wav) {
      logError(
        `utterance ignorado: esperava bytes, veio ${Object.prototype.toString.call(payload)}`
      )
      return
    }
    void orchestrator.handleUtterance(
      wav,
      typeof prefetchId === 'number' ? prefetchId : undefined
    )
  })

  ipcMain.on('pipeline:prefetch', (_event, id: unknown, payload: unknown) => {
    const wav = asBytes(payload)
    if (!wav || typeof id !== 'number') return
    orchestrator.startPrefetch(id, wav)
  })

  ipcMain.on('pipeline:discard-prefetch', () => orchestrator.discardPrefetch())

  ipcMain.on('pipeline:warmup', () => void orchestrator.warmup())

  ipcMain.on('pipeline:record', (_event, payload: unknown, meta: unknown) => {
    const wav = asBytes(payload)
    if (!wav || typeof meta !== 'object' || meta === null) return
    const { kind, durationMs, maxSpeechProb } = meta as RecordingMeta
    record(wav, { kind, durationMs, maxSpeechProb, transcript: null })
  })

  ipcMain.handle('pipeline:audio-config', () => orchestrator.audioConfig())

  ipcMain.on('pipeline:cancel', () => orchestrator.cancel())

  ipcMain.on('pipeline:playback-finished', () => orchestrator.notifyPlaybackFinished())

  ipcMain.handle('pipeline:status', () => orchestrator.status())

  ipcMain.handle('pipeline:open-config', async () => {
    await shell.openPath(getConfigPath())
  })
}

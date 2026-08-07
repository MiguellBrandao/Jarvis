import { app, globalShortcut, ipcMain } from 'electron'
import { electronApp, is, optimizer } from '@electron-toolkit/utils'
import { ORB_STATES, type OrbState } from '../shared/orb.js'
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
import { isCaptureMode, runCapture } from './devCapture.js'

// Só uma instância — um segundo arranque limita-se a mostrar o orb existente.
// `app.quit()` é assíncrono e não interrompe este módulo, por isso o resto tem
// de ficar mesmo dentro do else: caso contrário a segunda instância ainda
// chegava a criar janela e tray antes de sair.
if (!app.requestSingleInstanceLock()) {
  app.exit(0)
} else {
  main()
}

function main(): void {
  app.on('second-instance', () => setOrbState('idle'))

  // Uma app de menu bar não sai quando a janela fecha.
  app.on('window-all-closed', () => {})
  app.on('will-quit', unregisterShortcuts)

  app.whenReady().then(() => {
    electronApp.setAppUserModelId('com.miguelbrandao.jarvis')

    // App só de menu bar: sem ícone no Dock e sem entrada no ⌘Tab.
    // (Em produção o `LSUIElement` do Info.plist faz o mesmo desde o arranque.)
    if (process.platform === 'darwin') app.dock?.hide()

    app.on('browser-window-created', (_, window) => {
      optimizer.watchWindowShortcuts(window)
    })

    const win = createOrbWindow()
    const tray = createTray()
    registerShortcuts({ onVisibilityChange: () => refreshTrayMenu() })
    registerIpc()

    if (is.dev) {
      console.log(
        `[jarvis] tray=${!tray.isDestroyed()} atalho=${globalShortcut.isRegistered(HOTKEY)} (${HOTKEY})`
      )

      // Em dev abrimos logo o orb — poupa carregar no atalho a cada reload.
      win.webContents.once('did-finish-load', () => {
        showOrb('idle')
        refreshTrayMenu()
        if (isCaptureMode()) void runCapture(win)
      })
    }
  })
}

function registerIpc(): void {
  /**
   * Click-through: o renderer avisa quando o rato entra/sai de uma zona
   * marcada com [data-interactive]. Sem isto, o quadrado inteiro da janela
   * apanhava os cliques destinados à app por baixo.
   */
  ipcMain.on('orb:set-interactive', (_event, interactive: unknown) => {
    setInteractive(interactive === true)
  })

  ipcMain.on('orb:hide', () => {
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
}

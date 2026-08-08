import { join } from 'node:path'
import { app, Menu, nativeImage, shell, Tray } from 'electron'
import { is } from '@electron-toolkit/utils'
import { getConfigPath } from './config.js'
import { getWindow, toggleOrb } from './window.js'
import { HOTKEY_LABEL } from './shortcuts.js'

export interface TrayActions {
  clearHistory: () => void
}

let tray: Tray | null = null
let actions: TrayActions | null = null

/**
 * Em dev os recursos vivem em `resources/`; na app empacotada vão parar a
 * `process.resourcesPath` via `extraResources` do electron-builder.
 */
function resourcePath(...parts: string[]): string {
  return is.dev
    ? join(app.getAppPath(), 'resources', ...parts)
    : join(process.resourcesPath, ...parts)
}

export function createTray(trayActions: TrayActions): Tray {
  actions = trayActions

  const icon = nativeImage.createFromPath(resourcePath('trayTemplate.png'))
  // Faz o macOS recolorir o ícone conforme o tema da menu bar.
  icon.setTemplateImage(true)

  tray = new Tray(icon)
  tray.setToolTip('Jarvis')
  refreshTrayMenu()

  return tray
}

export function refreshTrayMenu(): void {
  if (!tray) return

  const visible = getWindow()?.isVisible() ?? false

  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: visible ? 'Esconder o Jarvis' : 'Mostrar o Jarvis',
        accelerator: HOTKEY_LABEL,
        click: () => {
          toggleOrb()
          refreshTrayMenu()
        }
      },
      { type: 'separator' },
      { label: 'Limpar a conversa', click: () => actions?.clearHistory() },
      { label: 'Abrir config.json…', click: () => void shell.openPath(getConfigPath()) },
      { type: 'separator' },
      { label: 'Sair', accelerator: 'Command+Q', click: () => app.quit() }
    ])
  )
}

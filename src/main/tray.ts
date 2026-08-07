import { join } from 'node:path'
import { app, Menu, nativeImage, Tray } from 'electron'
import { is } from '@electron-toolkit/utils'
import { ORB_STATE_LABEL, ORB_STATES } from '../shared/orb.js'
import { getWindow, setOrbState, toggleOrb } from './window.js'
import { HOTKEY_LABEL } from './shortcuts.js'

let tray: Tray | null = null

/**
 * Em dev os recursos vivem em `resources/`; na app empacotada vão parar a
 * `process.resourcesPath` via `extraResources` do electron-builder.
 */
function resourcePath(...parts: string[]): string {
  return is.dev
    ? join(app.getAppPath(), 'resources', ...parts)
    : join(process.resourcesPath, ...parts)
}

export function createTray(): Tray {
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
      {
        label: 'Estado do orb (debug)',
        submenu: ORB_STATES.map((state) => ({
          label: ORB_STATE_LABEL[state],
          click: () => setOrbState(state)
        }))
      },
      { type: 'separator' },
      { label: 'Definições…', enabled: false },
      { label: 'Histórico…', enabled: false },
      { type: 'separator' },
      { label: 'Sair', accelerator: 'Command+Q', click: () => app.quit() }
    ])
  )
}

import { join } from 'node:path'
import { app, Menu, nativeImage, shell, Tray } from 'electron'
import { is } from '@electron-toolkit/utils'
import { getConfigPath, loadConfig, updateConfig } from './config.js'
import { recordingsRoot, resetSession } from './recorder.js'
import { mkdirSync } from 'node:fs'
import { getWindow, toggleOrb } from './window.js'
import { HOTKEY_LABEL } from './shortcuts.js'

export interface TrayActions {
  clearHistory: () => void
  /** Reenvia a config de áudio ao renderer depois de a alterar. */
  audioConfigChanged: () => void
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
  refreshTrayMenu()

  return tray
}

export function refreshTrayMenu(): void {
  if (!tray) return

  const visible = getWindow()?.isVisible() ?? false
  const recording = loadConfig().debug.recordUtterances

  // Um ponto ao lado do ícone: enquanto o microfone estiver a escrever para
  // disco, isso tem de ser visível sem abrir menu nenhum.
  tray.setTitle(recording ? ' ●' : '')
  tray.setToolTip(recording ? 'Jarvis — a gravar para afinação' : 'Jarvis')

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
      {
        // Grava o que o microfone apanha, incluindo o que o VAD rejeita, para
        // se poder afinar contra casos reais em vez de áudio sintético.
        label: 'Gravar para afinação',
        type: 'checkbox',
        checked: loadConfig().debug.recordUtterances,
        click: (item) => {
          updateConfig({ debug: { recordUtterances: item.checked } })
          if (item.checked) resetSession()
          actions?.audioConfigChanged()
          refreshTrayMenu()
        }
      },
      {
        label: 'Abrir gravações…',
        click: () => {
          mkdirSync(recordingsRoot(), { recursive: true })
          void shell.openPath(recordingsRoot())
        }
      },
      { label: 'Abrir config.json…', click: () => void shell.openPath(getConfigPath()) },
      { type: 'separator' },
      { label: 'Sair', accelerator: 'Command+Q', click: () => app.quit() }
    ])
  )
}

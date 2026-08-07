import { contextBridge, ipcRenderer } from 'electron'
import type { OrbState } from '../shared/orb.js'

const api = {
  /** Liga/desliga o click-through da janela. */
  setInteractive: (interactive: boolean): void => {
    ipcRenderer.send('orb:set-interactive', interactive)
  },

  hide: (): void => {
    ipcRenderer.send('orb:hide')
  },

  setState: (state: OrbState): void => {
    ipcRenderer.send('orb:set-state', state)
  },

  isVisible: (): Promise<boolean> => ipcRenderer.invoke('orb:is-visible'),

  /** Subscreve mudanças de estado vindas do main (atalho, tray, pipeline). */
  onState: (listener: (state: OrbState) => void): (() => void) => {
    const handler = (_event: unknown, state: OrbState): void => listener(state)
    ipcRenderer.on('orb:state', handler)
    return () => ipcRenderer.off('orb:state', handler)
  }
}

export type JarvisApi = typeof api

contextBridge.exposeInMainWorld('jarvis', api)

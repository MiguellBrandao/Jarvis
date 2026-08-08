import { contextBridge, ipcRenderer } from 'electron'
import type { OrbState } from '../shared/orb.js'
import type { AudioConfig, ConfigStatus, PipelineEvent } from '../shared/pipeline.js'

const api = {
  // --- janela ---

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

  /**
   * Subscreve a visibilidade da janela. Escondido, o microfone pára — senão o
   * Jarvis continuava a ouvir e a responder sem estar à vista.
   */
  onVisibility: (listener: (visible: boolean) => void): (() => void) => {
    const handler = (_event: unknown, visible: boolean): void => listener(visible)
    ipcRenderer.on('orb:visibility', handler)
    return () => ipcRenderer.off('orb:visibility', handler)
  },

  /** Subscreve mudanças de estado vindas do main (atalho, tray). */
  onState: (listener: (state: OrbState) => void): (() => void) => {
    const handler = (_event: unknown, state: OrbState): void => listener(state)
    ipcRenderer.on('orb:state', handler)
    return () => ipcRenderer.off('orb:state', handler)
  },

  // --- pipeline de voz ---

  /**
   * Entrega um utterance fechado pelo VAD. WAV PCM 16-bit mono a 16 kHz.
   * `prefetchId` identifica uma transcrição já iniciada durante o silêncio.
   */
  sendUtterance: (wav: Uint8Array, prefetchId: number | null): void => {
    ipcRenderer.send('pipeline:utterance', wav, prefetchId)
  },

  /**
   * Áudio ouvido com o orb escondido. Vai por um canal próprio: é transcrito
   * localmente só para procurar a palavra de ativação e nunca chega ao Gemini
   * nem ao TTS.
   */
  sendWakeUtterance: (wav: Uint8Array): void => {
    ipcRenderer.send('pipeline:wake-utterance', wav)
  },

  /** O silêncio começou: adianta a transcrição sem esperar pela confirmação. */
  prefetchStt: (id: number, wav: Uint8Array): void => {
    ipcRenderer.send('pipeline:prefetch', id, wav)
  },

  /** A fala retomou: deita fora a transcrição adiantada. */
  discardPrefetch: (): void => {
    ipcRenderer.send('pipeline:discard-prefetch')
  },

  getAudioConfig: (): Promise<AudioConfig> => ipcRenderer.invoke('pipeline:audio-config'),

  /** A config de áudio mudou (alternada no menu da tray, por exemplo). */
  onAudioConfig: (listener: (config: AudioConfig) => void): (() => void) => {
    const handler = (_event: unknown, config: AudioConfig): void => listener(config)
    ipcRenderer.on('pipeline:audio-config-changed', handler)
    return () => ipcRenderer.off('pipeline:audio-config-changed', handler)
  },

  /** O microfone abriu: prepara o STT enquanto ainda não há nada para transcrever. */
  warmup: (): void => {
    ipcRenderer.send('pipeline:warmup')
  },

  /** Interrompe o turno em curso (barge-in). */
  cancel: (): void => {
    ipcRenderer.send('pipeline:cancel')
  },

  /** A fila de reprodução esvaziou — o main pode dar o turno por terminado. */
  playbackFinished: (): void => {
    ipcRenderer.send('pipeline:playback-finished')
  },

  getStatus: (): Promise<ConfigStatus> => ipcRenderer.invoke('pipeline:status'),

  openConfig: (): Promise<void> => ipcRenderer.invoke('pipeline:open-config'),

  onPipelineEvent: (listener: (event: PipelineEvent) => void): (() => void) => {
    const handler = (_event: unknown, payload: PipelineEvent): void => listener(payload)
    ipcRenderer.on('pipeline:event', handler)
    return () => ipcRenderer.off('pipeline:event', handler)
  }
}

export type JarvisApi = typeof api

contextBridge.exposeInMainWorld('jarvis', api)

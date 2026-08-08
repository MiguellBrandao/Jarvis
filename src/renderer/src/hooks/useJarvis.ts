import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { OrbState } from '../../../shared/orb.js'
import type { ConfigStatus } from '../../../shared/pipeline.js'
import { AnalyserLevelSource } from '../audio/analyserLevels.js'
import { startMicrophone, type Microphone } from '../audio/microphone.js'
import { PlaybackQueue } from '../audio/playback.js'

export interface Conversation {
  transcript: string
  reply: string
}

export interface JarvisSession {
  state: OrbState
  levels: AnalyserLevelSource
  conversation: Conversation
  status: ConfigStatus | null
  error: string | null
  micReady: boolean
  /** Liga o microfone. Precisa de um gesto do utilizador para o AudioContext arrancar. */
  start: () => void
}

export function useJarvis(): JarvisSession {
  const [state, setState] = useState<OrbState>('idle')
  const [conversation, setConversation] = useState<Conversation>({ transcript: '', reply: '' })
  const [status, setStatus] = useState<ConfigStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [micReady, setMicReady] = useState(false)

  const levels = useMemo(() => new AnalyserLevelSource(), [])
  const mic = useRef<Microphone | null>(null)
  const playback = useRef<PlaybackQueue | null>(null)
  const starting = useRef(false)

  // O estado do orb durante a fala é do renderer: só ele sabe quando a fila de
  // reprodução esvazia. O resto vem do orquestrador.
  const stateRef = useRef<OrbState>('idle')
  const apply = useCallback((next: OrbState) => {
    stateRef.current = next
    setState(next)
  }, [])

  useEffect(() => {
    void window.jarvis.getStatus().then(setStatus)
  }, [])

  // Estado vindo da janela: atalho global, menu da tray, utilitário de captura.
  useEffect(() => window.jarvis.onState(apply), [apply])

  // A tray pode ligar a gravação com o microfone já aberto.
  useEffect(() => window.jarvis.onAudioConfig((next) => mic.current?.setConfig(next)), [])

  // Gancho para o utilitário de captura (`JARVIS_CAPTURE_DIR`) pôr o orb em
  // movimento sem haver microfone nem áudio a tocar.
  useEffect(() => {
    Object.assign(window, {
      __jarvisSimulate: (on: boolean) => {
        levels.simulate = on
      }
    })
  }, [levels])

  useEffect(() => {
    const queue = new PlaybackQueue(() => {
      window.jarvis.playbackFinished()
      apply('idle')
    })
    playback.current = queue
    levels.setPlayback(queue.analyser)

    return window.jarvis.onPipelineEvent((event) => {
      switch (event.type) {
        case 'state':
          apply(event.state)
          break

        case 'transcript':
          setConversation({ transcript: event.text, reply: '' })
          setError(null)
          break

        case 'reply-delta':
          setConversation((c) => ({ ...c, reply: c.reply + event.text }))
          break

        case 'audio':
          void queue.enqueue(event.turnId, event.index, event.data).catch((e: unknown) => {
            setError(e instanceof Error ? e.message : String(e))
          })
          break

        case 'audio-done':
          queue.markComplete(event.turnId)
          break

        case 'abort':
          queue.reset()
          break

        case 'error':
          setError(event.message)
          break
      }
    })
  }, [apply, levels])

  const start = useCallback(() => {
    if (mic.current || starting.current) return
    starting.current = true

    void (async () => {
      try {
        await playback.current?.resume()

        const audio = await window.jarvis.getAudioConfig()

        mic.current = await startMicrophone(
          {
            onSpeechStart: () => {
              // Falar por cima do Jarvis interrompe-o: a fila cala-se já, e o
              // utterance que aí vem cancela o turno no main.
              if (stateRef.current === 'speaking') {
                playback.current?.reset()
                window.jarvis.cancel()
              }
              apply('listening')
            },
            onMisfire: () => {
              if (stateRef.current === 'listening') apply('idle')
            },
            onPrefetch: (id, wav) => window.jarvis.prefetchStt(id, wav),
            onPrefetchDiscard: () => window.jarvis.discardPrefetch(),
            onRecording: (wav, meta) => window.jarvis.record(wav, meta),
            onUtterance: (wav, prefetchId) => {
              // O par deste log é o `turno N: ... bytes` do main. Se este
              // aparecer sozinho, a mensagem perdeu-se na fronteira IPC.
              console.log(`[jarvis] utterance ${wav.length} bytes → main`)
              window.jarvis.sendUtterance(wav, prefetchId)
            }
          },
          audio
        )

        levels.setMic(mic.current.analyser)
        setMicReady(true)
        setError(null)
        // Carregar o modelo agora, enquanto ainda não há nada a transcrever.
        window.jarvis.warmup()
      } catch (e: unknown) {
        const message = e instanceof Error ? e.message : String(e)
        setError(
          message.includes('Permission') || message.includes('denied')
            ? 'Acesso ao microfone recusado. Ativa o Jarvis em Definições › Privacidade › Microfone.'
            : `Não foi possível abrir o microfone: ${message}`
        )
        apply('error')
      } finally {
        starting.current = false
      }
    })()
  }, [apply, levels])

  useEffect(() => () => mic.current?.destroy(), [])

  return { state, levels, conversation, status, error, micReady, start }
}

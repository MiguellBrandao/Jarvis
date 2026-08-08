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
  /**
   * A resposta vai sendo montada frase a frase. Vive numa ref, e não dentro do
   * updater do estado, porque acumular lá dentro não é idempotente: o React
   * invoca os updaters duas vezes em StrictMode e o texto saía duplicado.
   */
  const replyRef = useRef('')
  const mic = useRef<Microphone | null>(null)
  const playback = useRef<PlaybackQueue | null>(null)
  const starting = useRef(false)
  /**
   * A janela está à vista? Escondido, o microfone pára — senão o Jarvis ouvia e
   * respondia sem estar visível. Vive numa ref porque o microfone pode acabar
   * de arrancar depois de a visibilidade já ter mudado.
   */
  const visible = useRef(true)
  /** A ativação por voz está disponível? Decide se o microfone pára ao esconder. */
  const wakeEnabled = useRef(false)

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

  useEffect(() => {
    // O microfone é criado antes de a janela ser mostrada, por isso o estado
    // inicial tem de ser perguntado em vez de assumido.
    void window.jarvis.isVisible().then((shown) => {
      visible.current = shown
      if (!shown) mic.current?.pause()
    })

    return window.jarvis.onVisibility((shown) => {
      visible.current = shown
      if (shown) {
        mic.current?.resume()
        return
      }

      playback.current?.reset()
      replyRef.current = ''
      setConversation({ transcript: '', reply: '' })
      // Escondido, o microfone só continua se houver ativação por voz — e nessa
      // altura o que ouve vai por um canal que nunca sai da máquina.
      if (!wakeEnabled.current) mic.current?.pause()
    })
  }, [])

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
    const queue = new PlaybackQueue(
      // A legenda acompanha a voz: cada frase aparece quando começa a ser dita.
      (text) => {
        replyRef.current = replyRef.current ? `${replyRef.current} ${text}` : text
        setConversation((c) => ({ ...c, reply: replyRef.current }))
      },
      () => {
        window.jarvis.playbackFinished()
        apply('idle')
      }
    )
    playback.current = queue
    levels.setPlayback(queue.analyser)

    return window.jarvis.onPipelineEvent((event) => {
      switch (event.type) {
        case 'state':
          apply(event.state)
          break

        case 'transcript':
          replyRef.current = ''
          setConversation({ transcript: event.text, reply: '' })
          setError(null)
          break

        case 'audio':
          void queue
            .enqueue(event.turnId, event.index, event.data, event.text)
            .catch((e: unknown) => {
              setError(e instanceof Error ? e.message : String(e))
            })
          break

        case 'reply-done':
          // Só chega quando não houve voz — ver o comentário no tipo do evento.
          replyRef.current = event.text
          setConversation((c) => ({ ...c, reply: event.text }))
          break

        case 'audio-done':
          queue.markComplete(event.turnId)
          break

        case 'abort':
          queue.reset()
          replyRef.current = ''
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
        wakeEnabled.current = audio.wakeEnabled
        if (!audio.micEnabled) {
          // Modo de captura: não há microfone, e portanto nada por que esperar.
          setMicReady(true)
          return
        }

        mic.current = await startMicrophone(
          {
            onSpeechStart: () => {
              // Escondido, estamos só à espera da palavra de ativação: nada de
              // mudar o estado do orb nem de interromper o que quer que seja.
              if (!visible.current) return

              // Falar por cima do Jarvis interrompe-o: a fila cala-se já, e o
              // utterance que aí vem cancela o turno no main.
              if (stateRef.current === 'speaking') {
                playback.current?.reset()
                window.jarvis.cancel()
              }
              apply('listening')
            },
            onMisfire: () => {
              if (visible.current && stateRef.current === 'listening') apply('idle')
            },
            // Adiantar a transcrição só faz sentido quando há um turno à espera
            // dela; escondido, seria trabalho para deitar fora.
            onPrefetch: (id, wav) => {
              if (visible.current) window.jarvis.prefetchStt(id, wav)
            },
            onPrefetchDiscard: () => window.jarvis.discardPrefetch(),
            onUtterance: (wav, prefetchId) => {
              if (!visible.current) {
                window.jarvis.sendWakeUtterance(wav)
                return
              }
              // O par deste log é o `turno N: ... bytes` do main. Se este
              // aparecer sozinho, a mensagem perdeu-se na fronteira IPC.
              console.log(`[jarvis] utterance ${wav.length} bytes → main`)
              window.jarvis.sendUtterance(wav, prefetchId)
            }
          },
          audio
        )

        // Pode ter sido escondido enquanto o microfone arrancava.
        if (!visible.current && !wakeEnabled.current) mic.current.pause()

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

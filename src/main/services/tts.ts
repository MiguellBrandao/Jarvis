import type { JarvisConfig } from '../config.js'

export interface TtsProvider {
  readonly name: string
  /** Sintetiza uma frase e devolve o áudio completo (MP3). */
  synthesize(text: string, signal: AbortSignal): Promise<Uint8Array>
}

/**
 * Fish Audio S2.
 *
 * Sintetiza uma frase por pedido em vez de streamar bytes: com o chunker a
 * cortar por frase, a latência percebida é o tempo da *primeira* frase, e essa
 * é curta por construção (ver o system prompt). Passar a consumir o stream em
 * PCM daria mais uns ~100 ms, mas obriga a gerir a fila de reprodução ao nível
 * do sample — fica para quando isto estiver a doer.
 */
class FishAudioProvider implements TtsProvider {
  readonly name = 'fish.audio'

  constructor(private readonly config: JarvisConfig) {}

  async synthesize(text: string, signal: AbortSignal): Promise<Uint8Array> {
    const { apiKey, referenceId, model } = this.config.fish

    const response = await fetch('https://api.fish.audio/v1/tts', {
      method: 'POST',
      signal,
      headers: {
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
        model
      },
      body: JSON.stringify({
        text,
        // Sem reference_id a Fish usa a voz default — útil para testar o
        // pipeline antes de haver um clone.
        ...(referenceId ? { reference_id: referenceId } : {}),
        format: 'mp3',
        mp3_bitrate: 128,
        latency: 'balanced',
        normalize: true
      })
    })

    if (!response.ok) {
      const body = await response.text().catch(() => '')
      if (response.status === 401 || response.status === 403) {
        throw new Error('A Fish Audio recusou a API key.')
      }
      if (response.status === 402) {
        // O crédito da API da Fish é comprado à parte do crédito da plataforma.
        // Ter o free tier do site não dá acesso nenhum à API.
        throw new Error(
          `O modelo "${model}" da Fish Audio exige saldo de API, que é comprado à ` +
            'parte do crédito da plataforma. Ou usas "s2.1-pro-free", que gera sem ' +
            'saldo, ou carregas em fish.audio/app/developers.'
        )
      }
      if (response.status === 429) {
        throw new Error('Rate limit da Fish Audio atingido.')
      }
      throw new Error(`Fish Audio devolveu ${response.status}. ${body}`)
    }

    return new Uint8Array(await response.arrayBuffer())
  }
}

export function createTtsProvider(config: JarvisConfig): TtsProvider | null {
  return config.fish.apiKey ? new FishAudioProvider(config) : null
}

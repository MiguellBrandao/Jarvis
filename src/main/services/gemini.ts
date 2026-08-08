const BASE = 'https://generativelanguage.googleapis.com/v1beta'

export interface GeminiPart {
  text?: string
  inlineData?: { mimeType: string; data: string }
}

export interface GeminiTurn {
  role: 'user' | 'model'
  parts: GeminiPart[]
}

interface GeminiResponse {
  candidates?: { content?: { parts?: { text?: string }[] } }[]
  error?: { message?: string; status?: string }
}

function collectText(payload: GeminiResponse): string {
  return (payload.candidates?.[0]?.content?.parts ?? [])
    .map((part) => part.text ?? '')
    .join('')
}

async function failure(response: Response, model: string): Promise<Error> {
  const body = await response.text().catch(() => '')
  if (response.status === 404) {
    return new Error(
      `O modelo "${model}" não existe ou não está disponível para esta chave. ` +
        `Corre \`npm run check:gemini\` para ver a lista real — os IDs não são ` +
        `óbvios (a geração 3 é "gemini-3-flash-preview", não "gemini-3-flash").`
    )
  }
  if (response.status === 429) {
    return new Error('Limite de pedidos do Gemini atingido (free tier: ~5–15/min).')
  }
  if (response.status === 400 || response.status === 403) {
    return new Error(`Gemini recusou o pedido (${response.status}). Verifica a API key. ${body}`)
  }
  return new Error(`Gemini devolveu ${response.status}. ${body}`)
}

/**
 * Gera texto em streaming. Devolve os deltas à medida que chegam — é o que
 * permite ao orquestrador começar a sintetizar a primeira frase antes de o
 * modelo ter acabado de responder.
 */
export async function* streamGenerate(options: {
  apiKey: string
  model: string
  systemPrompt: string
  history: GeminiTurn[]
  signal: AbortSignal
}): AsyncGenerator<string> {
  const { apiKey, model, systemPrompt, history, signal } = options

  const response = await fetch(`${BASE}/models/${model}:streamGenerateContent?alt=sse`, {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      contents: history,
      systemInstruction: { parts: [{ text: systemPrompt }] },
      generationConfig: { temperature: 0.7, maxOutputTokens: 1024 }
    })
  })

  if (!response.ok || !response.body) throw await failure(response, model)

  // SSE: eventos separados por linha em branco, cada um com linhas `data: ...`.
  const decoder = new TextDecoder()
  let buffer = ''

  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true })

    let split: number
    while ((split = buffer.indexOf('\n\n')) !== -1) {
      const event = buffer.slice(0, split)
      buffer = buffer.slice(split + 2)

      for (const line of event.split('\n')) {
        if (!line.startsWith('data:')) continue
        const payload = line.slice(5).trim()
        if (!payload || payload === '[DONE]') continue

        try {
          const text = collectText(JSON.parse(payload) as GeminiResponse)
          if (text) yield text
        } catch {
          // Um evento truncado no fim do stream não deve deitar o turno abaixo.
        }
      }
    }
  }
}

/** Uma chamada não-streaming — usada pelo STT via Gemini. */
export async function generate(options: {
  apiKey: string
  model: string
  parts: GeminiPart[]
  signal?: AbortSignal
}): Promise<string> {
  const { apiKey, model, parts, signal } = options

  const response = await fetch(`${BASE}/models/${model}:generateContent`, {
    method: 'POST',
    signal: signal ?? null,
    headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      contents: [{ role: 'user', parts }],
      generationConfig: { temperature: 0 }
    })
  })

  if (!response.ok) throw await failure(response, model)

  const payload = (await response.json()) as GeminiResponse
  if (payload.error) throw new Error(payload.error.message ?? 'erro do Gemini')

  return collectText(payload).trim()
}

import { SpokenError } from '../errors.js'
import { log } from '../log.js'
import { SseParser } from './sse.js'

const BASE = 'https://generativelanguage.googleapis.com/v1beta'

/**
 * Preço do gemini-2.5-flash em USD por milhão de tokens (Julho 2026).
 * Só serve para dar noção de grandeza no log — o free tier não cobra nada.
 */
const USD_PER_M_INPUT = 0.3
const USD_PER_M_OUTPUT = 2.5

function formatCost(input: number, output: number): string {
  const usd = (input * USD_PER_M_INPUT + output * USD_PER_M_OUTPUT) / 1_000_000
  return `$${usd.toFixed(6)}`
}

export interface GeminiPart {
  text?: string
  inlineData?: { mimeType: string; data: string }
}

export interface GeminiTurn {
  role: 'user' | 'model'
  parts: GeminiPart[]
}

interface GeminiResponse {
  candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[]
  usageMetadata?: {
    promptTokenCount?: number
    candidatesTokenCount?: number
    thoughtsTokenCount?: number
  }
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
    return new SpokenError(
      `O modelo "${model}" não existe ou não está disponível para esta chave. ` +
        `Corre \`npm run check:gemini\` para ver a lista real — os IDs não são ` +
        `óbvios (a geração 3 é "gemini-3-flash-preview", não "gemini-3-flash").`,
      `O modelo ${model} não existe. Corre o comando check gemini para veres quais é que a tua chave alcança.`
    )
  }
  if (response.status === 429) {
    return new SpokenError(
      'Limite de pedidos do Gemini atingido (free tier: ~5–15/min).',
      'Atingi o limite de pedidos do Gemini. Espera um bocado e tenta outra vez.'
    )
  }
  if (response.status === 400 || response.status === 403) {
    if (body.includes('thinking') || body.includes('thinkingConfig')) {
      return new Error(
        `O modelo "${model}" não aceita thinkingConfig. Põe gemini.thinking a true na config. ${body}`
      )
    }
    return new SpokenError(
      `Gemini recusou o pedido (${response.status}). Verifica a API key. ${body}`,
      'O Gemini recusou o pedido. Verifica a chave de API na configuração.'
    )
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
  thinking: boolean
  signal: AbortSignal
}): AsyncGenerator<string> {
  const { apiKey, model, systemPrompt, history, thinking, signal } = options

  const response = await fetch(`${BASE}/models/${model}:streamGenerateContent?alt=sse`, {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      contents: history,
      systemInstruction: { parts: [{ text: systemPrompt }] },
      generationConfig: {
        temperature: 0.7,
        maxOutputTokens: 1024,
        // Só enviado quando queremos desligar: nem todos os modelos aceitam o
        // campo, e omiti-lo deixa cada um com o seu comportamento normal.
        ...(thinking ? {} : { thinkingConfig: { thinkingBudget: 0 } })
      }
    })
  })

  if (!response.ok || !response.body) throw await failure(response, model)

  const parser = new SseParser()
  const decoder = new TextDecoder()

  let emitted = false
  let finishReason: string | undefined
  let usage: GeminiResponse['usageMetadata']

  const handle = (payload: string): string | null => {
    if (!payload || payload === '[DONE]') return null
    try {
      const parsed = JSON.parse(payload) as GeminiResponse
      finishReason = parsed.candidates?.[0]?.finishReason ?? finishReason
      usage = parsed.usageMetadata ?? usage
      return collectText(parsed) || null
    } catch {
      // Um evento truncado no fim do stream não deve deitar o turno abaixo.
      return null
    }
  }

  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    for (const payload of parser.push(decoder.decode(chunk, { stream: true }))) {
      const text = handle(payload)
      if (text) {
        emitted = true
        yield text
      }
    }
  }

  const tail = parser.flush()
  if (tail !== null) {
    const text = handle(tail)
    if (text) {
      emitted = true
      yield text
    }
  }

  if (usage) {
    const input = usage.promptTokenCount ?? 0
    const output = usage.candidatesTokenCount ?? 0
    const thoughts = usage.thoughtsTokenCount ?? 0
    log(
      `gemini: ${input} in + ${output} out` +
        (thoughts ? ` + ${thoughts} de raciocínio` : '') +
        ` ≈ ${formatCost(input, output + thoughts)}`
    )
  }

  // Um stream que não produz texto nenhum não pode passar por sucesso: era
  // exatamente assim que o turno terminava em silêncio quando o parser de SSE
  // não reconhecia o separador CRLF.
  if (!emitted) {
    throw new Error(
      `O ${model} não devolveu texto` +
        (finishReason ? ` (finishReason: ${finishReason}).` : '.') +
        (finishReason === 'MAX_TOKENS'
          ? ' Os modelos com raciocínio gastam o orçamento a pensar — sobe o maxOutputTokens.'
          : '')
    )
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

/**
 * Logging do pipeline.
 *
 * Um assistente de voz falha em silêncio com uma facilidade desconfortável: a
 * interface não tem texto, e um turno que morre a meio é indistinguível de um
 * turno que nunca começou. Cada etapa regista o tempo que levou.
 */

const started = new Map<string, number>()

export function log(...parts: unknown[]): void {
  console.log('[jarvis]', ...parts)
}

export function logError(...parts: unknown[]): void {
  console.error('[jarvis]', ...parts)
}

/** Marca o início de uma etapa. */
export function mark(key: string): void {
  started.set(key, Date.now())
}

/** Milissegundos desde o `mark` correspondente. */
export function since(key: string): number {
  const at = started.get(key)
  return at === undefined ? 0 : Date.now() - at
}

/**
 * Aceita o que quer que o IPC tenha entregue e devolve bytes.
 *
 * A serialização do Electron pode devolver `Uint8Array`, `Buffer` ou
 * `ArrayBuffer` conforme o caminho — um `instanceof Uint8Array` sozinho deixava
 * cair o utterance sem deixar rasto.
 */
export function asBytes(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  }
  return null
}

/**
 * Parser de Server-Sent Events.
 *
 * Existe em ficheiro próprio para ser testável. A primeira versão vivia inline
 * no cliente do Gemini e procurava `\n\n` como separador de eventos — mas a API
 * do Google responde com **CRLF**, por isso nunca havia match e o stream inteiro
 * era descartado em silêncio. Não havia erro: o modelo respondia, o parser não
 * via nada, e o turno terminava com uma resposta vazia como se fosse sucesso.
 */
/**
 * Fim de evento: uma linha em branco, em qualquer das três convenções que a
 * especificação admite. Procurar só o separador *completo* é essencial — um
 * `\r` sozinho no fim do buffer pode ser o início de um `\r\n\r\n` que ainda
 * não chegou, e consumi-lo já partiria o evento em dois.
 */
const EVENT_END = /\r\n\r\n|\n\n|\r\r/

export class SseParser {
  private buffer = ''

  /**
   * Alimenta um pedaço do stream e devolve o campo `data` de cada evento
   * completo. Eventos com várias linhas `data:` vêm concatenados com `\n`,
   * como manda a especificação.
   */
  push(chunk: string): string[] {
    // O buffer fica em bruto de propósito. Normalizar por chunk não funciona:
    // a rede entrega o `\r` e o `\n` em pedaços diferentes com frequência, e
    // nessa altura já não há `\r\n` para substituir.
    this.buffer += chunk

    const events: string[] = []
    let match: RegExpExecArray | null

    while ((match = EVENT_END.exec(this.buffer)) !== null) {
      const raw = this.buffer.slice(0, match.index)
      this.buffer = this.buffer.slice(match.index + match[0].length)

      const data = extractData(raw)
      if (data !== null) events.push(data)
    }

    return events
  }

  /**
   * Devolve o último evento se o stream acabar sem linha em branco final.
   * Alguns servidores fecham a ligação logo a seguir ao último `data:`.
   */
  flush(): string | null {
    const raw = this.buffer
    this.buffer = ''
    return raw.trim() ? extractData(raw) : null
  }
}

function extractData(rawEvent: string): string | null {
  const parts: string[] = []

  for (const line of rawEvent.split(/\r\n|\n|\r/)) {
    if (!line.startsWith('data:')) continue
    // Um único espaço a seguir aos dois pontos é separador, não conteúdo.
    parts.push(line.slice(5).replace(/^ /, ''))
  }

  return parts.length ? parts.join('\n') : null
}

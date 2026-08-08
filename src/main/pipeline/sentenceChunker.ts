/**
 * Corta o texto do LLM em frases, à medida que ele chega.
 *
 * É a peça que torna o pipeline utilizável: sem ela, esperávamos pela resposta
 * completa antes de sintetizar seja o que for. Com ela, a primeira frase vai
 * para o TTS enquanto o modelo ainda está a escrever a segunda, e a latência
 * percebida passa a ser só a da primeira frase.
 */

/** Acima disto cortamos mesmo sem pontuação — o TTS não pode ficar à espera. */
const MAX_CHARS = 180

/**
 * Só serve para não emitir fragmentos vazios.
 *
 * Deliberadamente minúsculo: frases curtas são exatamente o que queremos cortar
 * primeiro. "Sim." sintetiza-se em ~200 ms e a resposta começa a ouvir-se logo;
 * agrupá-la com a frase seguinte adiava o áudio em segundos e deitava fora a
 * razão de existir deste ficheiro.
 */
const MIN_CHARS = 2

const TERMINATORS = new Set(['.', '!', '?', '…', ':', ';', '\n'])

/**
 * Um ponto a seguir a estes não termina frase. Lista curta de propósito: falhar
 * um corte custa uma frase mais longa, cortar a meio de "Dr. Silva" custa uma
 * pausa audível no sítio errado.
 */
const ABBREVIATIONS = [
  'sr', 'sra', 'dr', 'dra', 'prof', 'eng', 'av', 'ex', 'etc', 'p.ex', 'nº', 'no'
]

function endsWithAbbreviation(text: string): boolean {
  const match = /([\p{L}.]+)\.$/u.exec(text.trimEnd())
  if (!match) return false
  return ABBREVIATIONS.includes(match[1]!.toLowerCase().replace(/\.$/, ''))
}

export class SentenceChunker {
  private buffer = ''

  /** Alimenta um delta do LLM e devolve as frases que ficaram completas. */
  push(delta: string): string[] {
    this.buffer += delta
    const out: string[] = []

    let cut: number | null
    while ((cut = this.findCut()) !== null) {
      const sentence = this.buffer.slice(0, cut).trim()
      this.buffer = this.buffer.slice(cut)
      if (sentence) out.push(sentence)
    }

    return out
  }

  /** Devolve o que sobrou. Chamar quando o LLM terminar. */
  flush(): string | null {
    const rest = this.buffer.trim()
    this.buffer = ''
    return rest || null
  }

  reset(): void {
    this.buffer = ''
  }

  /**
   * Índice logo a seguir ao fim da primeira frase completa, ou null.
   *
   * Precisa de um caractere de lookahead depois do terminador. O texto chega
   * token a token, e no instante em que o '.' entra ainda não se sabe se vem
   * um dígito (`3.5`), mais um ponto (`...`) ou aspas de fecho (`."`) — cortar
   * já partia todos esses casos ao meio. O que sobrar no fim sai pelo `flush()`.
   */
  private findCut(): number | null {
    for (let i = 0; i < this.buffer.length; i++) {
      const char = this.buffer[i]!
      if (!TERMINATORS.has(char)) continue

      const head = this.buffer.slice(0, i + 1)
      const trimmed = head.trim()
      if (trimmed.length < MIN_CHARS) continue
      // "1." ou "3." não são frases — são numeração ou um decimal a meio.
      if (!/\p{L}/u.test(trimmed)) continue

      // Um separador entre dígitos não termina frase: "3.5", "22:40", "1.500".
      // O caso das horas passou a ser comum desde que o Jarvis sabe a hora —
      // sem isto, "São 22:40" era dito como "São 22:" e depois "40".
      if (char === '.' || char === ':') {
        const next = this.buffer[i + 1]
        if (next === undefined) return null // à espera de lookahead
        if (/\d/.test(next) && /\d$/.test(head.slice(0, -1))) continue
        if (char === '.' && endsWithAbbreviation(head)) continue
      }

      // Absorve pontuação de fecho colada ao terminador: `!?`, `."`, `.)`, `...`
      let end = i + 1
      while (end < this.buffer.length && /["'»”’)\]!?.…]/.test(this.buffer[end]!)) end++

      // Se a absorção chegou ao fim do buffer, ainda pode vir mais pontuação.
      if (end >= this.buffer.length) return null

      return end
    }

    if (this.buffer.length >= MAX_CHARS) {
      // Sem pontuação à vista: corta no último espaço antes do limite, para não
      // partir uma palavra a meio.
      const space = this.buffer.lastIndexOf(' ', MAX_CHARS)
      return space > MIN_CHARS ? space + 1 : MAX_CHARS
    }

    return null
  }
}
